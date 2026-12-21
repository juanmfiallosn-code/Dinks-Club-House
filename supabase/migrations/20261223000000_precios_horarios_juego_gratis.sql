-- =====================================================================
-- Dinks Club House: precio y duración por deporte, horario por día y
-- juego gratis canjeado por el propio cliente con sus pelotas.
--
-- - Pádel: L 1,100 por turno de 1 h 30 min.
-- - Pickleball: L 650 por turno de 1 h.
-- - Lunes a sábado: 6:00 a 23:30. Domingo: 10:00 a 21:30.
-- - Los turnos web empiezan en la apertura y van seguidos (sin traslapes
--   ni huecos sueltos). El admin puede crear reservas a cualquier media hora.
-- - Con 10 pelotas, el cliente aparta un horario y lo confirma gratis con la
--   RPC `canjear_juego_gratis`. Un juego gratis no suma pelota.
--
-- Requiere 20261220000000_reservas_pagos_lealtad.sql. Idempotente: se puede
-- ejecutar varias veces sin perder datos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. PRECIO Y DURACIÓN POR DEPORTE
-- ---------------------------------------------------------------------
alter table public.ajustes add column if not exists precio_padel numeric(10, 2) not null default 1100;
alter table public.ajustes add column if not exists precio_pickleball numeric(10, 2) not null default 650;
alter table public.ajustes add column if not exists duracion_padel_min smallint not null default 90;
alter table public.ajustes add column if not exists duracion_pickleball_min smallint not null default 60;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ajustes_duraciones_validas') then
    alter table public.ajustes add constraint ajustes_duraciones_validas check (
      duracion_padel_min > 0 and duracion_padel_min % 30 = 0
      and duracion_pickleball_min > 0 and duracion_pickleball_min % 30 = 0
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. HORARIO POR DÍA (0 = domingo … 6 = sábado, como extract(dow))
-- ---------------------------------------------------------------------
create table if not exists public.horarios (
  dia_semana smallint primary key check (dia_semana between 0 and 6),
  apertura time not null,
  cierre time not null,
  check (cierre > apertura),
  check (extract(minute from apertura) in (0, 30) and extract(minute from cierre) in (0, 30))
);

insert into public.horarios (dia_semana, apertura, cierre) values
  (0, '10:00', '21:30'),
  (1, '06:00', '23:30'),
  (2, '06:00', '23:30'),
  (3, '06:00', '23:30'),
  (4, '06:00', '23:30'),
  (5, '06:00', '23:30'),
  (6, '06:00', '23:30')
on conflict (dia_semana) do nothing;

alter table public.horarios enable row level security;
revoke all on public.horarios from anon, authenticated;
grant select on public.horarios to anon, authenticated;
grant insert, update, delete on public.horarios to authenticated;

drop policy if exists "horarios: lectura pública" on public.horarios;
create policy "horarios: lectura pública" on public.horarios
  for select to anon, authenticated using (true);
drop policy if exists "horarios: admin edita" on public.horarios;
create policy "horarios: admin edita" on public.horarios
  for all to authenticated
  using ((select public.es_admin()))
  with check ((select public.es_admin()));

-- ---------------------------------------------------------------------
-- 3. RESERVAS PAGADAS CON PELOTAS
-- ---------------------------------------------------------------------
alter table public.reservas add column if not exists pagado_con_pelotas boolean not null default false;

-- ---------------------------------------------------------------------
-- 4. RETENCIÓN CON DURACIÓN, PRECIO Y HORARIO SEGÚN DEPORTE Y DÍA
-- ---------------------------------------------------------------------
create or replace function public.crear_retencion(
  p_cancha_id bigint,
  p_fecha date,
  p_hora_inicio time
)
returns table (
  reserva_id bigint,
  codigo uuid,
  reservado_hasta timestamptz,
  monto numeric,
  ahora timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_aj public.ajustes;
  v_tipo text;
  v_horario public.horarios;
  v_duracion integer;
  v_precio numeric;
  v_inicio integer;
  v_apertura integer;
  v_cierre integer;
  v_local timestamp;
  v_activas integer;
  v_fila public.reservas;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUERIDA' using errcode = '28000';
  end if;

  if not exists (
    select 1 from auth.users u where u.id = v_uid and u.email_confirmed_at is not null
  ) then
    raise exception 'EMAIL_NO_VERIFICADO' using errcode = '28000';
  end if;

  select * into v_aj from public.ajustes where id = 1;

  select c.tipo into v_tipo from public.canchas c where c.id = p_cancha_id and c.activa;
  if v_tipo is null then
    raise exception 'CANCHA_INVALIDA' using errcode = '22023';
  end if;

  if v_tipo = 'padel' then
    v_duracion := v_aj.duracion_padel_min;
    v_precio := v_aj.precio_padel;
  else
    v_duracion := v_aj.duracion_pickleball_min;
    v_precio := v_aj.precio_pickleball;
  end if;

  select * into v_horario from public.horarios where dia_semana = extract(dow from p_fecha);
  if not found then
    raise exception 'HORARIO_FUERA_DE_SERVICIO' using errcode = '22023';
  end if;

  -- Minutos desde la medianoche. El turno debe caer en la cuadrícula del día:
  -- empieza en la apertura y cada turno sigue al anterior.
  v_inicio := extract(epoch from p_hora_inicio)::integer / 60;
  v_apertura := extract(epoch from v_horario.apertura)::integer / 60;
  v_cierre := extract(epoch from v_horario.cierre)::integer / 60;
  if extract(second from p_hora_inicio) <> 0
     or v_inicio < v_apertura
     or v_inicio + v_duracion > v_cierre
     or (v_inicio - v_apertura) % v_duracion <> 0 then
    raise exception 'HORARIO_FUERA_DE_SERVICIO' using errcode = '22023';
  end if;

  v_local := now() at time zone v_aj.zona_horaria;
  if p_fecha + p_hora_inicio <= v_local then
    raise exception 'HORARIO_PASADO' using errcode = '22023';
  end if;
  if p_fecha > v_local::date + v_aj.dias_maximos_anticipacion then
    raise exception 'FECHA_MUY_LEJANA' using errcode = '22023';
  end if;

  -- Serializa por usuario para que el límite de retenciones no se pueda saltar
  -- con clics simultáneos.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select count(*) into v_activas
    from public.reservas r
   where r.usuario_id = v_uid
     and r.estado = 'retenido'
     and r.reservado_hasta > now();
  if v_activas >= v_aj.max_retenciones_por_usuario then
    raise exception 'LIMITE_RETENCIONES' using errcode = 'P0001';
  end if;

  begin
    insert into public.reservas (
      cancha_id, fecha, hora_inicio, hora_fin, tipo, estado, origen,
      usuario_id, reservado_hasta, monto, nombre_cliente, telefono_cliente
    )
    select p_cancha_id, p_fecha, p_hora_inicio,
           p_hora_inicio + make_interval(mins => v_duracion),
           'reserva', 'retenido', 'web', v_uid,
           now() + make_interval(mins => v_aj.minutos_retencion),
           v_precio, p.nombre, p.telefono
      from (select 1) as uno
      left join public.perfiles p on p.id = v_uid
    returning * into v_fila;
  exception
    when exclusion_violation then
      raise exception 'HORARIO_NO_DISPONIBLE' using errcode = 'P0001';
  end;

  return query
    select v_fila.id::bigint, v_fila.codigo, v_fila.reservado_hasta, v_fila.monto, now();
end;
$$;

-- ---------------------------------------------------------------------
-- 5. JUEGO GRATIS: el cliente confirma su retención con sus pelotas
-- ---------------------------------------------------------------------
create or replace function public.canjear_juego_gratis(p_codigo uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_meta integer;
  v_res public.reservas;
  v_nuevo integer;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUERIDA' using errcode = '28000';
  end if;

  select pelotas_por_premio into v_meta from public.ajustes where id = 1;

  select * into v_res
    from public.reservas
   where codigo = p_codigo
     and usuario_id = v_uid
   for update;
  if not found or v_res.estado <> 'retenido' or v_res.reservado_hasta <= now() then
    raise exception 'RETENCION_VENCIDA' using errcode = 'P0001';
  end if;

  -- Resta las pelotas solo si alcanzan (atómico).
  update public.perfiles
     set pelotas = pelotas - v_meta
   where id = v_uid
     and pelotas >= v_meta
  returning pelotas into v_nuevo;
  if v_nuevo is null then
    raise exception 'PELOTAS_INSUFICIENTES' using errcode = 'P0001';
  end if;

  insert into public.movimientos_pelotas (usuario_id, delta, motivo, reserva_id)
  values (v_uid, -v_meta, 'canje', v_res.id);

  update public.reservas
     set estado = 'confirmado',
         reservado_hasta = null,
         monto = 0,
         pagado_con_pelotas = true
   where id = v_res.id;

  return true;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. PAGOS: un pago de Ficohsa sobre un juego ya canjeado se revisa a mano
-- ---------------------------------------------------------------------
create or replace function public.confirmar_pago(
  p_codigo uuid,
  p_transaccion_id text,
  p_monto numeric,
  p_aprobado boolean,
  p_payload jsonb default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservas;
  v_resultado text;
begin
  if p_transaccion_id is null or length(p_transaccion_id) = 0 then
    raise exception 'TRANSACCION_REQUERIDA' using errcode = '22023';
  end if;

  -- Idempotencia: la misma transacción nunca se procesa dos veces.
  insert into public.pagos (referencia, transaccion_id, monto, estado, payload)
  values (p_codigo, p_transaccion_id, p_monto, 'recibido', p_payload)
  on conflict (transaccion_id) do nothing;
  if not found then
    return 'duplicado';
  end if;

  select * into v_res from public.reservas where codigo = p_codigo for update;

  if not found then
    v_resultado := 'referencia_desconocida';
  elsif not p_aprobado then
    v_resultado := 'rechazado';
  elsif v_res.estado = 'confirmado'
        and (v_res.pagado_en is not null or v_res.pagado_con_pelotas) then
    v_resultado := 'pago_duplicado_revisar';
  elsif v_res.monto is not null and (p_monto is null or p_monto < v_res.monto) then
    v_resultado := 'monto_insuficiente';
  else
    begin
      -- Aunque la retención haya vencido, si el horario sigue libre se confirma.
      update public.reservas
         set estado = 'confirmado', reservado_hasta = null, pagado_en = now()
       where id = v_res.id;
      v_resultado := 'confirmada';
    exception
      when exclusion_violation then
        -- Alguien más tomó el horario después de vencer la retención.
        v_resultado := 'conflicto_reembolsar';
    end;

    if v_resultado = 'confirmada' and v_res.usuario_id is not null then
      perform public._acreditar_pelota(v_res.usuario_id, v_res.id, 'reserva', null);
    end if;
  end if;

  update public.pagos
     set estado = v_resultado, reserva_id = v_res.id
   where transaccion_id = p_transaccion_id;

  return v_resultado;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. ADMIN: la asistencia a un juego gratis no suma pelota
-- ---------------------------------------------------------------------
create or replace function public.admin_registrar_asistencia(p_reserva_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservas;
begin
  perform public._exigir_admin();
  select * into v_res from public.reservas where id = p_reserva_id for update;
  if not found or v_res.usuario_id is null or v_res.estado <> 'confirmado' then
    raise exception 'RESERVA_INVALIDA' using errcode = 'P0002';
  end if;

  update public.reservas
     set asistencia_en = coalesce(asistencia_en, now())
   where id = p_reserva_id;

  if not v_res.pagado_con_pelotas then
    perform public._acreditar_pelota(v_res.usuario_id, v_res.id, 'reserva', auth.uid());
  end if;
  return public._resumen_cliente(v_res.usuario_id);
end;
$$;

create or replace function public._resumen_cliente(p_usuario uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with aj as (select * from public.ajustes where id = 1),
  hoy as (select (now() at time zone (select zona_horaria from aj))::date as d)
  select jsonb_build_object(
    'usuario_id', p.id,
    'nombre', p.nombre,
    'telefono', p.telefono,
    'email', u.email,
    'pelotas', p.pelotas,
    'pelotas_por_premio', (select pelotas_por_premio from aj),
    'premios_disponibles', p.pelotas / (select pelotas_por_premio from aj),
    'reservas_hoy', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id,
               'cancha_numero', c.numero,
               'cancha_tipo', c.tipo,
               'hora_inicio', to_char(r.hora_inicio, 'HH24:MI'),
               'hora_fin', to_char(r.hora_fin, 'HH24:MI'),
               'estado', r.estado,
               'pagada', r.pagado_en is not null,
               'gratis', r.pagado_con_pelotas,
               'asistencia', r.asistencia_en is not null,
               'pelota_acreditada', exists (
                 select 1 from public.movimientos_pelotas m
                  where m.reserva_id = r.id and m.motivo = 'reserva')
             ) order by r.hora_inicio)
        from public.reservas r
        join public.canchas c on c.id = r.cancha_id
       where r.usuario_id = p.id
         and r.fecha = (select d from hoy)
         and r.estado = 'confirmado'
    ), '[]'::jsonb)
  )
  from public.perfiles p
  join auth.users u on u.id = p.id
  where p.id = p_usuario;
$$;

-- ---------------------------------------------------------------------
-- 8. PERMISOS DE FUNCIONES
-- ---------------------------------------------------------------------
revoke execute on function
  public.crear_retencion(bigint, date, time),
  public.canjear_juego_gratis(uuid),
  public.confirmar_pago(uuid, text, numeric, boolean, jsonb),
  public.admin_registrar_asistencia(bigint),
  public._resumen_cliente(uuid)
from public, anon, authenticated;

grant execute on function
  public.crear_retencion(bigint, date, time),
  public.canjear_juego_gratis(uuid),
  public.admin_registrar_asistencia(bigint)
to authenticated;

grant execute on function public.confirmar_pago(uuid, text, numeric, boolean, jsonb) to service_role;

select 'Precios, horarios y juego gratis listos' as resultado;
