-- =====================================================================
-- Dinks Club House — Clases de pádel
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
--   * tarifas_clases: precio y duración por número de personas y de clases.
--   * paquetes_clases: cada compra. Pagada, vale 30 días (columna `vence`).
--   * Cada clase es una fila de `reservas` con es_clase = true, así ocupa su
--     cancha y respeta cierres y traslapes. La primera guarda el cobro de todo
--     el paquete (`monto`); las demás llevan monto null.
--   * Un solo entrenador: dos clases nunca se traslapan, aunque sean en canchas
--     distintas (restricción `sin_traslapes_clases`).
--   * El cliente elige al comprar una o más fechas; las que falten las agenda
--     después con `agendar_clase`.
--   * Las clases no suman pelotas ni se pagan con un juego gratis.
-- =====================================================================

-- 1. TABLAS
create table if not exists public.tarifas_clases (
  personas smallint not null check (personas between 1 and 4),
  clases smallint not null check (clases between 1 and 20),
  precio numeric(10, 2) not null check (precio > 0),
  duracion_min smallint not null check (duracion_min > 0 and duracion_min % 30 = 0),
  primary key (personas, clases)
);
insert into public.tarifas_clases (personas, clases, precio, duracion_min) values
  (1, 1, 950, 60),
  (2, 2, 2200, 60), (2, 4, 4500, 60), (2, 6, 6500, 60), (2, 8, 8000, 60),
  (3, 2, 3800, 90), (3, 4, 7600, 90), (3, 6, 11000, 90),
  (4, 2, 4300, 90), (4, 4, 8600, 90)
on conflict (personas, clases) do nothing;

create table if not exists public.paquetes_clases (
  id bigint generated always as identity primary key,
  usuario_id uuid references auth.users (id) on delete set null,
  personas smallint not null,
  clases smallint not null,
  precio numeric(10, 2) not null,
  duracion_min smallint not null,
  pagado_en timestamptz,
  vence date,                -- último día para tomar las clases
  creado_en timestamptz not null default now()
);
create index if not exists paquetes_clases_usuario_idx on public.paquetes_clases (usuario_id, creado_en);

alter table public.ajustes add column if not exists clases_apertura time not null default '06:00';
alter table public.ajustes add column if not exists clases_cierre time not null default '22:00';
alter table public.ajustes add column if not exists dias_vigencia_clases smallint not null default 30;

-- Canchas donde se dan clases: pádel 3 y 4.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'canchas' and column_name = 'da_clases') then
    alter table public.canchas add column da_clases boolean not null default false;
    update public.canchas set da_clases = true where tipo = 'padel' and numero in (3, 4);
  end if;
end;
$$;

alter table public.reservas add column if not exists es_clase boolean not null default false;
alter table public.reservas add column if not exists paquete_id bigint
  references public.paquetes_clases (id) on delete set null;
create index if not exists reservas_paquete_idx on public.reservas (paquete_id) where paquete_id is not null;

alter table public.reservas drop constraint if exists reservas_paquete_check;
alter table public.reservas add constraint reservas_paquete_check
  check (paquete_id is null or es_clase);

alter table public.reservas drop constraint if exists sin_traslapes_clases;
alter table public.reservas add constraint sin_traslapes_clases exclude using gist (
  tsrange(fecha + hora_inicio, fecha + hora_fin, '[)') with &&
) where (es_clase and estado in ('retenido', 'confirmado'));

alter table public.tarifas_clases enable row level security;
alter table public.paquetes_clases enable row level security;
revoke all on public.tarifas_clases, public.paquetes_clases from anon, authenticated;
grant select on public.tarifas_clases to anon, authenticated;
grant insert, update, delete on public.tarifas_clases to authenticated;
grant select on public.paquetes_clases to authenticated;
drop policy if exists "tarifas_clases: lectura pública" on public.tarifas_clases;
create policy "tarifas_clases: lectura pública" on public.tarifas_clases
  for select to anon, authenticated using (true);
drop policy if exists "tarifas_clases: admin escribe" on public.tarifas_clases;
create policy "tarifas_clases: admin escribe" on public.tarifas_clases
  for all to authenticated using ((select public.es_admin())) with check ((select public.es_admin()));
drop policy if exists "paquetes_clases: usuario lee los suyos" on public.paquetes_clases;
create policy "paquetes_clases: usuario lee los suyos" on public.paquetes_clases
  for select to authenticated using (usuario_id = (select auth.uid()) or (select public.es_admin()));

-- 2. HORAS LIBRES
-- Cancha libre para una clase, o null si no hay cancha o entrenador.
create or replace function public._cancha_para_clase(p_fecha date, p_inicio time, p_fin time)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  with activas as (
    select r.cancha_id, r.es_clase
      from public.reservas r
     where r.fecha = p_fecha
       and r.hora_inicio < p_fin and r.hora_fin > p_inicio
       and (r.estado = 'confirmado' or (r.estado = 'retenido' and r.reservado_hasta > now()))
  )
  select c.id
    from public.canchas c
   where c.activa and c.da_clases
     and not exists (select 1 from activas a where a.es_clase or a.cancha_id = c.id)
     and not exists (
       select 1 from public.cierres x
        where p_fecha between x.fecha_inicio and x.fecha_fin
          and (x.canchas is null or c.id = any (x.canchas))
          and (x.hora_inicio is null or (p_inicio < x.hora_fin and p_fin > x.hora_inicio)))
   order by c.numero
   limit 1;
$$;

-- Horas de inicio de un día: van seguidas desde la apertura. Sin datos personales.
create or replace function public.disponibilidad_clases(p_fecha date, p_duracion integer)
returns table (hora text, libre boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with dia as (
    select extract(epoch from greatest(h.apertura, a.clases_apertura))::integer / 60 as abre,
           extract(epoch from least(h.cierre, a.clases_cierre))::integer / 60 as cierra,
           now() at time zone a.zona_horaria as ahora
      from public.horarios h cross join public.ajustes a
     where a.id = 1 and h.dia_semana = extract(dow from p_fecha)
  ), turnos as (
    select time '00:00' + make_interval(mins => m) as ini, dia.ahora
      from dia, generate_series(dia.abre, dia.cierra - p_duracion, p_duracion) m
     where p_duracion in (select t.duracion_min from public.tarifas_clases t)
  )
  select to_char(t.ini, 'HH24:MI'),
         p_fecha + t.ini > t.ahora
         and public._cancha_para_clase(p_fecha, t.ini, t.ini + make_interval(mins => p_duracion)) is not null
    from turnos t
   order by t.ini;
$$;

-- 3. COMPRAR Y AGENDAR
-- Valida una fecha y hora y guarda la clase. Interna.
create or replace function public._guardar_clase(
  p_paquete public.paquetes_clases,
  p_fecha date,
  p_hora time,
  p_limite date,
  p_estado text,
  p_hasta timestamptz,
  p_monto numeric,
  p_origen text
)
returns public.reservas
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahora timestamp;
  v_cancha bigint;
  v_fila public.reservas;
begin
  select now() at time zone a.zona_horaria into v_ahora from public.ajustes a where a.id = 1;
  if p_fecha is null or p_hora is null then
    raise exception 'CLASE_INVALIDA' using errcode = '22023';
  end if;
  if p_fecha + p_hora <= v_ahora then
    raise exception 'HORARIO_PASADO' using errcode = '22023';
  end if;
  if p_fecha > p_limite then
    raise exception 'CLASE_FUERA_DE_PLAZO' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.disponibilidad_clases(p_fecha, p_paquete.duracion_min) d
     where d.hora = to_char(p_hora, 'HH24:MI') and p_hora = d.hora::time
  ) then
    raise exception 'HORARIO_FUERA_DE_SERVICIO' using errcode = '22023';
  end if;

  v_cancha := public._cancha_para_clase(
    p_fecha, p_hora, p_hora + make_interval(mins => p_paquete.duracion_min));
  if v_cancha is null then
    raise exception 'HORARIO_NO_DISPONIBLE' using errcode = 'P0001';
  end if;

  begin
    insert into public.reservas (
      cancha_id, fecha, hora_inicio, hora_fin, tipo, estado, origen, es_clase, paquete_id,
      usuario_id, reservado_hasta, monto, nombre_cliente, telefono_cliente
    )
    select v_cancha, p_fecha, p_hora, p_hora + make_interval(mins => p_paquete.duracion_min),
           'reserva', p_estado, p_origen, true, p_paquete.id,
           p_paquete.usuario_id, p_hasta, p_monto, p.nombre, p.telefono
      from (select 1) as uno
      left join public.perfiles p on p.id = p_paquete.usuario_id
    returning * into v_fila;
  exception
    when exclusion_violation then
      raise exception 'HORARIO_NO_DISPONIBLE' using errcode = 'P0001';
  end;
  return v_fila;
end;
$$;

-- p_sesiones: [{"fecha": "2027-01-10", "hora": "08:00"}, …], de 1 a p_clases.
create or replace function public.crear_retencion_clases(
  p_personas integer,
  p_clases integer,
  p_sesiones jsonb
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
  v_tarifa public.tarifas_clases;
  v_paquete public.paquetes_clases;
  v_limite date;
  v_hora integer;
  v_dia integer;
  v_sesion record;
  v_fila public.reservas;
  v_primera public.reservas;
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
  select * into v_tarifa from public.tarifas_clases t
   where t.personas = p_personas and t.clases = p_clases;
  if not found
     or jsonb_typeof(p_sesiones) is distinct from 'array'
     or jsonb_array_length(p_sesiones) not between 1 and p_clases then
    raise exception 'CLASE_INVALIDA' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  if (select count(*) from public.reservas r
       where r.usuario_id = v_uid and r.estado = 'retenido'
         and r.monto is not null and r.reservado_hasta > now())
     >= v_aj.max_retenciones_por_usuario then
    raise exception 'LIMITE_RETENCIONES' using errcode = 'P0001';
  end if;

  -- Apartar y soltar sin pagar deja sin entrenador a los demás.
  if not public.es_admin() then
    select count(*) filter (where q.creado_en > now() - interval '1 hour'), count(*)
      into v_hora, v_dia
      from public.paquetes_clases q
     where q.usuario_id = v_uid and q.pagado_en is null
       and q.creado_en > now() - interval '1 day';
    if v_hora >= 5 or v_dia >= 12 then
      raise exception 'DEMASIADOS_APARTADOS' using errcode = 'P0001';
    end if;
  end if;

  insert into public.paquetes_clases (usuario_id, personas, clases, precio, duracion_min)
  values (v_uid, v_tarifa.personas, v_tarifa.clases, v_tarifa.precio, v_tarifa.duracion_min)
  returning * into v_paquete;

  v_limite := (now() at time zone v_aj.zona_horaria)::date + v_aj.dias_vigencia_clases;
  -- En orden de fecha: dos compras simultáneas no se bloquean entre sí.
  for v_sesion in
    select s.fecha, s.hora from jsonb_to_recordset(p_sesiones) as s(fecha date, hora time)
     order by s.fecha, s.hora
  loop
    v_fila := public._guardar_clase(
      v_paquete, v_sesion.fecha, v_sesion.hora, v_limite, 'retenido',
      now() + make_interval(mins => v_aj.minutos_retencion),
      case when v_primera.id is null then v_paquete.precio end, 'web');
    if v_primera.id is null then v_primera := v_fila; end if;
  end loop;

  return query
    select v_primera.id::bigint, v_primera.codigo, v_primera.reservado_hasta, v_primera.monto, now();
end;
$$;

-- Agenda una clase que falta de un paquete pagado. La usa el cliente dueño del
-- paquete o el administrador en su nombre.
create or replace function public.agendar_clase(p_paquete_id bigint, p_fecha date, p_hora time)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paquete public.paquetes_clases;
  v_admin boolean := public.es_admin();
  v_fila public.reservas;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUERIDA' using errcode = '28000';
  end if;
  select * into v_paquete from public.paquetes_clases q
   where q.id = p_paquete_id and (q.usuario_id = auth.uid() or v_admin)
     for update;
  if not found or v_paquete.pagado_en is null then
    raise exception 'CLASE_INVALIDA' using errcode = '22023';
  end if;
  if (select count(*) from public.reservas r
       where r.paquete_id = v_paquete.id and r.estado = 'confirmado') >= v_paquete.clases then
    raise exception 'CLASES_COMPLETAS' using errcode = 'P0001';
  end if;
  v_fila := public._guardar_clase(
    v_paquete, p_fecha, p_hora, v_paquete.vence, 'confirmado', null, null,
    case when v_paquete.usuario_id = auth.uid() then 'web' else 'admin' end);
  return v_fila.id;
end;
$$;

-- Paquetes pagados con clases por agendar, para el panel.
create or replace function public.admin_paquetes_clases()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_admin();
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.vence, x.id)
      from (
        select q.id, q.personas, q.clases, q.duracion_min, q.vence,
               p.nombre, p.telefono, u.email, n.agendadas
          from public.paquetes_clases q
          left join public.perfiles p on p.id = q.usuario_id
          left join auth.users u on u.id = q.usuario_id
          cross join lateral (
            select count(*) as agendadas from public.reservas r
             where r.paquete_id = q.id and r.estado = 'confirmado') n
         where q.pagado_en is not null and n.agendadas < q.clases
           and q.vence >= (now() at time zone
                 (select a.zona_horaria from public.ajustes a where a.id = 1))::date
         order by q.vence, q.id
         limit 200
      ) x
  ), '[]'::jsonb);
end;
$$;

-- 4. LAS DEMÁS CLASES SIGUEN A LA PRIMERA (la que lleva el cobro)
create or replace function public._sincronizar_paquete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahora timestamp;
  v_dias integer;
  v_otra record;
begin
  if new.estado = 'retenido' then
    update public.reservas r set reservado_hasta = new.reservado_hasta
     where r.paquete_id = new.paquete_id and r.monto is null and r.estado = 'retenido';
  elsif new.estado in ('expirado', 'cancelado') and old.estado = 'retenido' then
    update public.reservas r set estado = new.estado
     where r.paquete_id = new.paquete_id and r.monto is null and r.estado = 'retenido';
  elsif new.estado = 'confirmado' and old.estado <> 'confirmado' then
    select now() at time zone a.zona_horaria, a.dias_vigencia_clases into v_ahora, v_dias
      from public.ajustes a where a.id = 1;
    update public.paquetes_clases q
       set pagado_en = coalesce(q.pagado_en, now()),
           vence = coalesce(q.vence, v_ahora::date + v_dias)
     where q.id = new.paquete_id;

    for v_otra in
      select r.id, r.fecha, r.cancha_id from public.reservas r
       where r.paquete_id = new.paquete_id and r.monto is null
         and r.estado in ('retenido', 'expirado')
         and r.fecha + r.hora_inicio > v_ahora
       order by r.fecha, r.hora_inicio
    loop
      update public.reservas r set estado = 'expirado'
       where r.estado = 'retenido' and r.reservado_hasta <= now()
         and r.fecha = v_otra.fecha and r.id <> v_otra.id
         and r.paquete_id is distinct from new.paquete_id
         and (r.cancha_id = v_otra.cancha_id or r.es_clase);
      begin
        update public.reservas r set estado = 'confirmado', reservado_hasta = null
         where r.id = v_otra.id;
      exception
        when exclusion_violation then
          -- Pagó tarde y otra persona tomó esa hora: la clase queda por agendar.
          update public.reservas r set estado = 'expirado' where r.id = v_otra.id;
      end;
    end loop;
  end if;
  return null;
end;
$$;

-- El nombre va antes que `reservas_avisar_club` en orden alfabético: así el
-- correo ya encuentra confirmadas todas las clases.
drop trigger if exists reservas_a_sincronizar_paquete on public.reservas;
create trigger reservas_a_sincronizar_paquete
  after update on public.reservas
  for each row
  when (new.paquete_id is not null and new.monto is not null
        and (old.estado is distinct from new.estado
             or old.reservado_hasta is distinct from new.reservado_hasta))
  execute function public._sincronizar_paquete();

-- La primera clase guarda el saldo: borrarla lo haría desaparecer.
create or replace function public._proteger_saldo_clase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public._saldo_reserva(old) > 0 then
    raise exception 'CLASE_CON_SALDO' using errcode = 'P0001';
  end if;
  return old;
end;
$$;

drop trigger if exists reservas_proteger_saldo_clase on public.reservas;
create trigger reservas_proteger_saldo_clase
  before delete on public.reservas
  for each row when (old.paquete_id is not null and old.estado = 'confirmado')
  execute function public._proteger_saldo_clase();

-- 5. FUNCIONES QUE YA EXISTÍAN, adaptadas a las clases
-- Una retención vencida de otra clase tampoco debe bloquear al entrenador.
create or replace function public._reservas_antes_de_guardar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.actualizado_en := now();
  if new.estado in ('retenido', 'confirmado') and pg_trigger_depth() = 1 then
    update public.reservas r
       set estado = 'expirado'
     where r.estado = 'retenido'
       and r.reservado_hasta <= now()
       and (r.cancha_id = new.cancha_id or (r.es_clase and new.es_clase))
       and r.fecha = new.fecha
       and r.id is distinct from new.id;
  end if;
  return new;
end;
$$;

-- Un paquete cuenta como un solo apartado.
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
  v_ultima_hora integer;
  v_ultimo_dia integer;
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
     and r.monto is not null -- un paquete de clases cuenta una vez
     and r.reservado_hasta > now();
  if v_activas >= v_aj.max_retenciones_por_usuario then
    raise exception 'LIMITE_RETENCIONES' using errcode = 'P0001';
  end if;

  -- Apartar y soltar sin pagar bloquea canchas a los demás: máximo 10 por hora
  -- y 25 por día. Los horarios confirmados y los administradores no cuentan.
  if not public.es_admin() then
    select count(*) filter (where r.creado_en > now() - interval '1 hour'), count(*)
      into v_ultima_hora, v_ultimo_dia
      from public.reservas r
     where r.usuario_id = v_uid
       and r.origen = 'web'
       and r.estado <> 'confirmado'
       and not r.es_clase -- las clases tienen su propio límite
       and r.creado_en > now() - interval '1 day';
    if v_ultima_hora >= 10 or v_ultimo_dia >= 25 then
      raise exception 'DEMASIADOS_APARTADOS' using errcode = 'P0001';
    end if;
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

create or replace function public._acreditar_pelota(
  p_usuario uuid,
  p_reserva_id bigint,
  p_motivo text,
  p_admin uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_filas integer;
begin
  -- Las clases no suman pelotas.
  if exists (select 1 from public.reservas r where r.id = p_reserva_id and r.es_clase) then
    return false;
  end if;

  insert into public.movimientos_pelotas (usuario_id, delta, motivo, reserva_id, admin_id)
  values (p_usuario, 1, p_motivo, p_reserva_id, p_admin)
  on conflict do nothing;
  get diagnostics v_filas = row_count;

  if v_filas = 0 then
    return false; -- esa reserva ya había sumado su pelota
  end if;

  insert into public.perfiles (id, pelotas) values (p_usuario, 1)
  on conflict (id) do update set pelotas = public.perfiles.pelotas + 1;
  return true;
end;
$$;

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

  if v_res.es_clase then
    raise exception 'RESERVA_INVALIDA' using errcode = '22023';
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

create or replace function public.admin_escanear_qr(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario uuid;
  v_tz text;
  v_hoy date;
  v_res public.reservas;
  v_accion text;
  v_sumada boolean := false;
begin
  perform public._exigir_admin();

  select id into v_usuario from public.perfiles where qr_token = p_token;
  if v_usuario is null then
    raise exception 'QR_INVALIDO' using errcode = 'P0002';
  end if;

  -- Serializa por cliente: dos escaneos simultáneos no suman dos pelotas.
  perform pg_advisory_xact_lock(hashtextextended('escaneo:' || v_usuario::text, 0));

  select zona_horaria into v_tz from public.ajustes where id = 1;
  v_hoy := (now() at time zone v_tz)::date;

  -- Primera reserva confirmada de hoy que aún no tiene asistencia.
  select * into v_res
    from public.reservas r
   where r.usuario_id = v_usuario
     and r.fecha = v_hoy
     and r.estado = 'confirmado'
     and r.asistencia_en is null
   order by r.hora_inicio
   limit 1
   for update;

  if found then
    update public.reservas set asistencia_en = now() where id = v_res.id;
    if v_res.es_clase then
      v_accion := 'asistencia_clase';
    elsif v_res.pagado_con_pelotas then
      v_accion := 'asistencia_gratis';
    else
      v_sumada := public._acreditar_pelota(v_usuario, v_res.id, 'reserva', auth.uid());
      v_accion := 'asistencia';
    end if;
  elsif exists (
    select 1 from public.movimientos_pelotas m
     where m.usuario_id = v_usuario
       and m.motivo = 'escaneo'
       and (m.creado_en at time zone v_tz)::date = v_hoy
  ) or exists (
    select 1 from public.reservas r
     where r.usuario_id = v_usuario
       and r.fecha = v_hoy
       and r.estado = 'confirmado'
       and r.asistencia_en is not null
       and not r.es_clase
  ) then
    -- Ya sumó su pelota hoy (por un escaneo de visita o por su reserva de hoy).
    v_accion := 'ya_sumada_hoy';
  elsif exists (
    select 1 from public.reservas r
     where r.usuario_id = v_usuario
       and r.fecha = v_hoy
       and r.estado = 'confirmado'
       and r.es_clase
  ) then
    v_accion := 'clase_ya_registrada';
  else
    v_sumada := public._acreditar_pelota(v_usuario, null, 'escaneo', auth.uid());
    v_accion := 'visita';
  end if;

  return public._resumen_cliente(v_usuario)
         || jsonb_build_object('accion', v_accion, 'pelota_sumada', v_sumada);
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
               'clase', r.es_clase,
               'pagada', r.pagado_en is not null or r.paquete_id is not null,
               'gratis', r.pagado_con_pelotas,
               'saldo', public._saldo_reserva(r),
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

create or replace function public.preparar_pago(
  p_codigo uuid,
  p_usuario uuid,
  p_prueba boolean,
  p_mitad boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_res public.reservas;
  v_datos jsonb;
begin
  -- `is not false`: ante la duda (null) se trata como modo de prueba.
  if p_prueba is not false
     and not exists (select 1 from public.admins a where a.usuario_id = p_usuario) then
    raise exception 'PAGO_NO_DISPONIBLE' using errcode = '42501';
  end if;

  select * into v_res
    from public.reservas r
   where r.codigo = p_codigo and r.usuario_id = p_usuario;
  if not found then
    raise exception 'RESERVA_INVALIDA' using errcode = '22023';
  end if;
  if v_res.estado <> 'retenido' or v_res.reservado_hasta <= now() then
    raise exception 'RETENCION_VENCIDA' using errcode = 'P0001';
  end if;
  if v_res.monto is null or v_res.monto <= 0 then
    raise exception 'RESERVA_INVALIDA' using errcode = '22023';
  end if;

  if v_res.pago_iniciado_en is not null
     and v_res.pago_mitad is distinct from coalesce(p_mitad, false) then
    raise exception 'PAGO_OPCION_DISTINTA' using errcode = 'P0001';
  end if;

  select jsonb_build_object(
           'monto', public._monto_a_cobrar(v_res.monto, p_mitad),
           'mitad', coalesce(p_mitad, false),
           'tipo', c.tipo,
           -- La Edge Function arma "Padel cancha <esto> - fecha hora" en el recibo.
           'cancha', c.numero || coalesce((
             select ' (' || case when q.clases = 1 then '1 clase' else q.clases || ' clases' end
                    || ', ' || q.personas || case when q.personas = 1 then ' persona)' else ' personas)' end
               from public.paquetes_clases q where q.id = v_res.paquete_id), ''),
           'fecha', v_res.fecha,
           'hora', to_char(v_res.hora_inicio, 'HH24:MI'),
           'nombre', p.nombre,
           'email', u.email,
           'pago_url', v_res.pago_url
         )
    into v_datos
    from public.canchas c
    join auth.users u on u.id = p_usuario
    left join public.perfiles p on p.id = p_usuario
   where c.id = v_res.cancha_id;
  return v_datos;
end;
$$;

-- 6. CORREO AL CLUB: uno por compra (con todas las fechas) y uno por cada clase
--    que el cliente agenda después.
create or replace function public._avisar_reserva_confirmada()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nombre text;
  v_telefono text;
  v_correo text;
  v_cancha text;
  v_cuando text;
  v_pago text;
  v_saldo numeric;
  v_paquete public.paquetes_clases;
  v_fechas text;
  v_agendadas integer;
begin
  -- Todo va protegido: un problema con el correo no puede deshacer un pago.
  begin
    select p.nombre, p.telefono, u.email into v_nombre, v_telefono, v_correo
      from auth.users u left join public.perfiles p on p.id = u.id
     where u.id = new.usuario_id;
    v_nombre := coalesce(nullif(btrim(new.nombre_cliente), ''), v_nombre, 'Sin nombre');
    v_telefono := coalesce(nullif(btrim(new.telefono_cliente), ''), v_telefono, 'Sin teléfono');

    select 'Cancha ' || c.numero || ' · '
           || case when c.tipo = 'pickleball' then 'Pickleball' else 'Pádel' end
      into v_cancha
      from public.canchas c where c.id = new.cancha_id;

    v_cuando := (array['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])
                  [extract(dow from new.fecha)::int + 1]
                || ' ' || to_char(new.fecha, 'DD/MM/YYYY') || ', '
                || to_char(new.hora_inicio, 'HH24:MI') || ' a ' || to_char(new.hora_fin, 'HH24:MI');

    v_saldo := public._saldo_reserva(new);
    v_pago := case
      when new.pagado_con_pelotas then 'Juego gratis (canjeó sus pelotas)'
      when v_saldo > 0 then
        'Pagó la mitad: L ' || to_char(new.monto_pagado, 'FM999,990.00')
        || '. Falta cobrar en el club: L ' || to_char(v_saldo, 'FM999,990.00')
      else 'Pagado completo: L ' || to_char(coalesce(new.monto_pagado, new.monto), 'FM999,990.00')
    end;

    if new.paquete_id is not null then
      select * into v_paquete from public.paquetes_clases q where q.id = new.paquete_id;
      select string_agg(
               (array['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])
                 [extract(dow from r.fecha)::int + 1]
               || ' ' || to_char(r.fecha, 'DD/MM/YYYY') || ', ' || to_char(r.hora_inicio, 'HH24:MI')
               || ' a ' || to_char(r.hora_fin, 'HH24:MI') || ', cancha ' || c.numero,
               '<br>' order by r.fecha, r.hora_inicio),
             count(*)
        into v_fechas, v_agendadas
        from public.reservas r join public.canchas c on c.id = r.cancha_id
       where r.paquete_id = new.paquete_id and r.estado = 'confirmado';

      perform public._enviar_correo_club(
        case when tg_op = 'INSERT' then 'Clase agendada: ' else 'Nueva compra de clases: ' end || v_cuando,
        case when tg_op = 'INSERT'
          then '<h2>Un cliente agendó una clase de su paquete</h2><p><strong>'
               || public._escapar_html(v_cuando) || '</strong><br>'
               || public._escapar_html(v_cancha) || '</p>'
          else '<h2>Nueva compra de clases de pádel</h2>' end
        || '<p><strong>Paquete:</strong> ' || v_paquete.clases
        || case when v_paquete.clases = 1 then ' clase' else ' clases' end || ' para ' || v_paquete.personas
        || case when v_paquete.personas = 1 then ' persona' else ' personas' end || '</p>'
        || '<p><strong>Clases agendadas (' || v_agendadas || ' de ' || v_paquete.clases || '):</strong><br>'
        || v_fechas || '</p>'
        || case when v_agendadas < v_paquete.clases then
             '<p>El cliente puede agendar las que faltan hasta el '
             || to_char(v_paquete.vence, 'DD/MM/YYYY') || '.</p>' else '' end
        || '<p><strong>Cliente:</strong> ' || public._escapar_html(v_nombre)
        || '<br><strong>Teléfono:</strong> ' || public._escapar_html(v_telefono)
        || '<br><strong>Correo:</strong> ' || public._escapar_html(coalesce(v_correo, 'Sin correo')) || '</p>'
        || case when tg_op = 'INSERT' then '' else
             '<p><strong>Pago:</strong> ' || public._escapar_html(v_pago) || '</p>' end
        || '<p>Dinks Club House</p>');
      return null;
    end if;

    perform public._enviar_correo_club(
      'Nueva reserva: ' || v_cancha || ', ' || v_cuando,
      '<h2>Nueva reserva en línea</h2>'
      || '<p><strong>' || public._escapar_html(v_cancha) || '</strong><br>'
      || public._escapar_html(v_cuando) || '</p>'
      || '<p><strong>Cliente:</strong> ' || public._escapar_html(v_nombre)
      || '<br><strong>Teléfono:</strong> ' || public._escapar_html(v_telefono)
      || '<br><strong>Correo:</strong> ' || public._escapar_html(coalesce(v_correo, 'Sin correo')) || '</p>'
      || '<p><strong>Pago:</strong> ' || public._escapar_html(v_pago) || '</p>'
      || '<p>Dinks Club House</p>'
    );
  exception
    when others then
      raise warning 'No se pudo enviar el aviso de la reserva %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists reservas_avisar_club on public.reservas;
create trigger reservas_avisar_club
  after update on public.reservas
  for each row
  when (new.origen = 'web' and new.estado = 'confirmado'
        and old.estado is distinct from 'confirmado'
        and (new.paquete_id is null or new.monto is not null))
  execute function public._avisar_reserva_confirmada();

drop trigger if exists reservas_avisar_clase_agendada on public.reservas;
create trigger reservas_avisar_clase_agendada
  after insert on public.reservas
  for each row
  when (new.origen = 'web' and new.estado = 'confirmado' and new.paquete_id is not null)
  execute function public._avisar_reserva_confirmada();

-- 7. PERMISOS
revoke execute on function
  public._cancha_para_clase(date, time, time),
  public.disponibilidad_clases(date, integer),
  public._guardar_clase(public.paquetes_clases, date, time, date, text, timestamptz, numeric, text),
  public.crear_retencion_clases(integer, integer, jsonb),
  public.agendar_clase(bigint, date, time),
  public.admin_paquetes_clases(),
  public._sincronizar_paquete(),
  public._proteger_saldo_clase()
from public, anon, authenticated;
grant execute on function public.disponibilidad_clases(date, integer) to anon, authenticated;
grant execute on function
  public.crear_retencion_clases(integer, integer, jsonb),
  public.agendar_clase(bigint, date, time),
  public.admin_paquetes_clases()
to authenticated;

notify pgrst, 'reload schema';

select 'Clases de pádel listas' as resultado;
