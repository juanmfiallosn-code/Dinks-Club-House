-- =====================================================================
-- Dinks Club House — Pagos en línea con PixelPay (Hosted Payment)
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
--   * Al abrir el pago, el horario queda apartado 15 minutos (una sola vez).
--   * Modo de prueba: las llaves de prueba de PixelPay son públicas, así que
--     un pago de prueba solo vale para reservas de un administrador.
-- =====================================================================

alter table public.ajustes add column if not exists minutos_pago integer not null default 15;
alter table public.ajustes drop constraint if exists ajustes_minutos_pago_check;
alter table public.ajustes add constraint ajustes_minutos_pago_check
  check (minutos_pago between 5 and 60);

-- Link de cobro de PixelPay. Se guarda para que tocar "Pagar" dos veces abra
-- el mismo cobro y no cree dos.
alter table public.reservas add column if not exists pago_url text;
alter table public.reservas add column if not exists pago_iniciado_en timestamptz;

-- 1. Datos para crear el cobro. Valida dueño, vigencia y modo de prueba.
create or replace function public.preparar_pago(
  p_codigo uuid,
  p_usuario uuid,
  p_prueba boolean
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

  select jsonb_build_object(
           'monto', v_res.monto,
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

-- 2. Guarda el link y extiende el apartado. Solo la primera vez: repetir el
--    clic no alarga más el tiempo ni cambia el link.
create or replace function public.registrar_pago_iniciado(
  p_codigo uuid,
  p_usuario uuid,
  p_url text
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

  if v_res.pago_iniciado_en is null then
    select a.minutos_pago into v_minutos from public.ajustes a where a.id = 1;
    update public.reservas r
       set pago_url = p_url,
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

-- 3. Pago de prueba: solo confirma reservas de un administrador.
create or replace function public.confirmar_pago_prueba(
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
begin
  if not exists (
    select 1
      from public.reservas r
      join public.admins a on a.usuario_id = r.usuario_id
     where r.codigo = p_codigo
  ) then
    return 'prueba_no_permitida';
  end if;
  return public.confirmar_pago(
    p_codigo,
    'PRUEBA-' || p_transaccion_id,
    p_monto,
    p_aprobado,
    coalesce(p_payload, '{}'::jsonb) || '{"modo_prueba": true}'::jsonb
  );
end;
$$;

-- Solo las Edge Functions (service_role) pueden usarlas.
revoke execute on function
  public.preparar_pago(uuid, uuid, boolean),
  public.registrar_pago_iniciado(uuid, uuid, text),
  public.confirmar_pago_prueba(uuid, text, numeric, boolean, jsonb)
from public, anon, authenticated;
grant execute on function
  public.preparar_pago(uuid, uuid, boolean),
  public.registrar_pago_iniciado(uuid, uuid, text),
  public.confirmar_pago_prueba(uuid, text, numeric, boolean, jsonb)
to service_role;

select 'Pagos con PixelPay listos' as resultado;
