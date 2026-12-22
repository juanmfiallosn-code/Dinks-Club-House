-- =====================================================================
-- Dinks Club House — Pagar la mitad en línea y el resto en el club
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
--   * `reservas.monto` sigue siendo el precio total de la cancha.
--   * `monto_pagado` es lo cobrado en línea. La diferencia se paga en el club
--     y el administrador la marca como cobrada.
--   * Compatible con la versión anterior de pixelpay-crear-pago, que cobra
--     siempre el total.
-- =====================================================================

alter table public.reservas add column if not exists pago_mitad boolean not null default false;
alter table public.reservas add column if not exists monto_pagado numeric(10, 2);
alter table public.reservas add column if not exists saldo_cobrado_en timestamptz;

-- Los pagos anteriores fueron por el total.
update public.reservas
   set monto_pagado = monto
 where pagado_en is not null and monto_pagado is null and not pago_mitad;

-- Cuánto se cobra en línea.
create or replace function public._monto_a_cobrar(p_monto numeric, p_mitad boolean)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_mitad then round(p_monto / 2, 2) else p_monto end;
$$;

-- Cuánto falta por pagar en el club.
create or replace function public._saldo_reserva(p_reserva public.reservas)
returns numeric
language sql
stable
set search_path = ''
as $$
  select case
           when p_reserva.pagado_en is null or p_reserva.saldo_cobrado_en is not null then 0
           else greatest(coalesce(p_reserva.monto - p_reserva.monto_pagado, 0), 0)
         end;
$$;

-- 1. PAGO EN LÍNEA: total o mitad. Una vez creado el cobro no se puede cambiar
--    de opción, para que no existan dos cobros abiertos de la misma reserva.
drop function if exists public.preparar_pago(uuid, uuid, boolean);
drop function if exists public.registrar_pago_iniciado(uuid, uuid, text);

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
           'cancha', c.numero,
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

create or replace function public.registrar_pago_iniciado(
  p_codigo uuid,
  p_usuario uuid,
  p_url text,
  p_mitad boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservas;
  v_minutos integer;
begin
  select * into v_res
    from public.reservas r
   where r.codigo = p_codigo and r.usuario_id = p_usuario
     for update;
  if not found then
    raise exception 'RESERVA_INVALIDA' using errcode = '22023';
  end if;
  if v_res.estado <> 'retenido' or v_res.reservado_hasta <= now() then
    raise exception 'RETENCION_VENCIDA' using errcode = 'P0001';
  end if;

  if v_res.pago_iniciado_en is not null
     and v_res.pago_mitad is distinct from coalesce(p_mitad, false) then
    raise exception 'PAGO_OPCION_DISTINTA' using errcode = 'P0001';
  end if;

  if v_res.pago_iniciado_en is null then
    select a.minutos_pago into v_minutos from public.ajustes a where a.id = 1;
    update public.reservas r
       set pago_url = p_url,
           pago_mitad = coalesce(p_mitad, false),
           pago_iniciado_en = now(),
           reservado_hasta = greatest(
             r.reservado_hasta, now() + make_interval(mins => coalesce(v_minutos, 15)))
     where r.id = v_res.id
     returning * into v_res;
  end if;

  return jsonb_build_object(
    'url', v_res.pago_url,
    'reservado_hasta', v_res.reservado_hasta,
    'ahora', now()
  );
end;
$$;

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
             monto_pagado = p_monto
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

-- 2. PANEL: el resumen del cliente incluye el saldo de cada reserva.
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

-- El administrador cobró la otra mitad en el club.
create or replace function public.admin_registrar_saldo(p_reserva_id bigint)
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
  if not found or v_res.estado <> 'confirmado' or v_res.pagado_en is null then
    raise exception 'RESERVA_INVALIDA' using errcode = 'P0002';
  end if;
  if public._saldo_reserva(v_res) > 0 then
    update public.reservas set saldo_cobrado_en = now() where id = p_reserva_id;
  end if;
  return public._resumen_cliente(v_res.usuario_id);
end;
$$;

-- 3. PERMISOS
revoke execute on function
  public._monto_a_cobrar(numeric, boolean),
  public._saldo_reserva(public.reservas),
  public.preparar_pago(uuid, uuid, boolean, boolean),
  public.registrar_pago_iniciado(uuid, uuid, text, boolean),
  public.confirmar_pago(uuid, text, numeric, boolean, jsonb),
  public._resumen_cliente(uuid),
  public.admin_registrar_saldo(bigint)
from public, anon, authenticated;
grant execute on function
  public.preparar_pago(uuid, uuid, boolean, boolean),
  public.registrar_pago_iniciado(uuid, uuid, text, boolean),
  public.confirmar_pago(uuid, text, numeric, boolean, jsonb)
to service_role;
grant execute on function public.admin_registrar_saldo(bigint) to authenticated;

select 'Pago de la mitad listo' as resultado;
