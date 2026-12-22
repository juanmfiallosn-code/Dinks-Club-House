-- =====================================================================
-- Dinks Club House: pelota automática al escanear el QR y disponibilidad
-- en tiempo real.
--
-- 1. `admin_escanear_qr`: al escanear el QR de un cliente,
--    - si tiene una reserva confirmada hoy sin asistencia, marca la
--      asistencia y suma la pelota de esa reserva (una sola por reserva: si
--      ya la sumó al pagar en línea, no suma otra; un juego gratis no suma);
--    - si no tiene reserva hoy, suma 1 pelota de visita, máximo una por día.
--    Escanear dos veces el mismo QR no suma pelotas de más.
-- 2. Cada cambio en `reservas` envía un aviso Realtime (Broadcast) al canal
--    público `disponibilidad` con solo la fecha y la cancha, sin datos
--    personales. La página recarga la cuadrícula al recibirlo.
--
-- Requiere las migraciones anteriores. Idempotente.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. MOTIVO "escaneo" EN EL HISTORIAL DE PELOTAS
-- ---------------------------------------------------------------------
alter table public.movimientos_pelotas drop constraint if exists movimientos_pelotas_motivo_check;
alter table public.movimientos_pelotas add constraint movimientos_pelotas_motivo_check
  check (motivo in ('reserva', 'manual', 'canje', 'escaneo'));

-- ---------------------------------------------------------------------
-- 2. ESCANEO DEL QR CON PELOTA AUTOMÁTICA
-- ---------------------------------------------------------------------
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
    if v_res.pagado_con_pelotas then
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
  ) then
    -- Ya sumó su pelota hoy (por un escaneo de visita o por su reserva de hoy).
    v_accion := 'ya_sumada_hoy';
  else
    v_sumada := public._acreditar_pelota(v_usuario, null, 'escaneo', auth.uid());
    v_accion := 'visita';
  end if;

  return public._resumen_cliente(v_usuario)
         || jsonb_build_object('accion', v_accion, 'pelota_sumada', v_sumada);
end;
$$;

revoke execute on function public.admin_escanear_qr(uuid) from public, anon, authenticated;
grant execute on function public.admin_escanear_qr(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. AVISO EN TIEMPO REAL DE CAMBIOS DE DISPONIBILIDAD
-- ---------------------------------------------------------------------
create or replace function public._avisar_disponibilidad()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Un fallo de Realtime nunca debe impedir guardar una reserva.
  begin
    if tg_op <> 'DELETE' then
      perform realtime.send(
        jsonb_build_object('fecha', new.fecha, 'cancha_id', new.cancha_id),
        'cambio', 'disponibilidad', false);
    end if;
    if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.fecha is distinct from new.fecha) then
      perform realtime.send(
        jsonb_build_object('fecha', old.fecha, 'cancha_id', old.cancha_id),
        'cambio', 'disponibilidad', false);
    end if;
  exception
    when others then null;
  end;
  return null;
end;
$$;

revoke execute on function public._avisar_disponibilidad() from public, anon, authenticated;

drop trigger if exists reservas_avisar_disponibilidad on public.reservas;
create trigger reservas_avisar_disponibilidad
  after insert or update or delete on public.reservas
  for each row execute function public._avisar_disponibilidad();

select 'Escaneo con pelota automática y tiempo real listos' as resultado;
