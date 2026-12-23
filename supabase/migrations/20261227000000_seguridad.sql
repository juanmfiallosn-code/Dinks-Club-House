-- =====================================================================
-- Dinks Club House — Refuerzos de seguridad
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
--   1. crear_retencion: límite de horarios apartados sin pagar (10 por hora y
--      25 por día) para que nadie acapare canchas.
--   2. confirmar_pago: no acredita más dinero del que se pidió cobrar.
-- =====================================================================

create index if not exists reservas_usuario_creado_idx
  on public.reservas (usuario_id, creado_en);

-- 1. LÍMITE DE APARTADOS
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

-- 2. MONTO ACREDITADO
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
  elsif v_res.monto is not null
        and (p_monto is null
             or p_monto < public._monto_a_cobrar(v_res.monto, v_res.pago_mitad)) then
    v_resultado := 'monto_insuficiente';
  else
    begin
      -- Aunque la retención haya vencido, si el horario sigue libre se confirma.
      update public.reservas
         set estado = 'confirmado', reservado_hasta = null, pagado_en = now(),
             -- El monto viene en el aviso; nunca se acredita más de lo que se
             -- pidió cobrar, o alguien podría borrar su saldo pendiente.
             monto_pagado = least(p_monto, public._monto_a_cobrar(v_res.monto, v_res.pago_mitad))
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

-- 3. PERMISOS
revoke execute on function
  public.crear_retencion(bigint, date, time),
  public.confirmar_pago(uuid, text, numeric, boolean, jsonb)
from public, anon, authenticated;
grant execute on function public.crear_retencion(bigint, date, time) to authenticated;
grant execute on function
  public.confirmar_pago(uuid, text, numeric, boolean, jsonb)
to service_role;

select 'Refuerzos de seguridad listos' as resultado;
