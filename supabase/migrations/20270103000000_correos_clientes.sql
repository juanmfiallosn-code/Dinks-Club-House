-- =====================================================================
-- Dinks Club House — Correos al cliente: confirmación y recordatorios
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
-- Usa la misma clave de Resend que ya está en Vault (`resend_api_key`).
--
--   * Confirmación: al confirmarse una reserva web, una compra de clases (con
--     todas sus fechas), un juego gratis o una clase agendada después.
--   * Recordatorio: el día anterior, desde las 10:00 a. m. (hora del club). Un
--     solo correo por cliente con todo lo que tiene al día siguiente. No se
--     envía si la reserva se hizo ese mismo día: ya recibió la confirmación.
--   * Clases por agendar: cuando faltan 7 días y cuando faltan 2 para el plazo.
--   * Un fallo del correo nunca afecta una reserva ni un pago.
--
-- Probar (llega al correo del club):  select public.probar_correos_cliente();
-- Ver los envíos:  select created, status_code, content
--                    from net._http_response order by id desc limit 5;
-- =====================================================================

-- Fecha para la que ya se envió recordatorio: si el club mueve la reserva a
-- otro día, se vuelve a recordar.
alter table public.reservas add column if not exists recordada_para date;
alter table public.paquetes_clases add column if not exists avisos_plazo smallint not null default 0;

-- 1. ARMAR Y ENVIAR
create or replace function public._cuando(p_fecha date, p_inicio time, p_fin time)
returns text
language sql
immutable
set search_path = ''
as $$
  select (array['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])
           [extract(dow from p_fecha)::int + 1]
         || ' ' || to_char(p_fecha, 'DD/MM/YYYY') || ', '
         || to_char(p_inicio, 'HH24:MI') || ' a ' || to_char(p_fin, 'HH24:MI');
$$;

-- p_cuerpo es HTML ya escapado. p_nombre se escapa aquí.
create or replace function public._correo_cliente(
  p_para text, p_nombre text, p_asunto text, p_titulo text, p_cuerpo text
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'from', 'Dinks Club House <reservas@dinksclubhouse.com>',
    'to', jsonb_build_array(p_para),
    'subject', regexp_replace(p_asunto, '[[:cntrl:]]+', ' ', 'g'),
    'html',
      '<div style="background:#f3f4f6;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#111827">'
      || '<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden">'
      || '<div style="background:#083da6;color:#ffffff;padding:18px 24px;font-size:18px;font-weight:bold">Dinks Club House</div>'
      || '<div style="padding:24px;font-size:16px;line-height:1.5">'
      || '<h1 style="margin:0 0 12px;font-size:22px">' || p_titulo || '</h1>'
      || '<p style="margin:0 0 16px">Hola'
      || coalesce(' ' || nullif(public._escapar_html(split_part(btrim(coalesce(p_nombre, '')), ' ', 1)), ''), '')
      || ':</p>' || p_cuerpo
      || '<p style="margin:16px 0"><strong>Dónde:</strong> Brisas de Altamira, contiguo a la gasolinera Uno, Comayagua. '
      || '<a href="https://www.google.com/maps?cid=977355446049932821" style="color:#083da6">Ver en el mapa</a></p>'
      || '<p style="margin:0 0 20px">Muestra tu código QR al llegar. Lo encuentras en Mi cuenta.</p>'
      || '<p style="margin:0"><a href="https://dinksclubhouse.com/" style="display:inline-block;background:#a3e635;color:#111827;'
      || 'padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">Ir a la página</a></p>'
      || '</div><div style="padding:16px 24px;border-top:1px solid #e5e7eb;font-size:13px;color:#4b5563">'
      || '¿Necesitas ayuda o un cambio? <a href="https://wa.me/50432017050" style="color:#083da6">Escríbenos por WhatsApp</a>: +504 3201-7050. '
      || 'No respondas a este correo.</div></div></div>'
  );
$$;

-- Envía de 1 a 100 correos en una sola llamada, para no pasar el límite de
-- peticiones por segundo de Resend.
create or replace function public._enviar_correos(p_correos jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clave text;
begin
  select btrim(s.decrypted_secret) into v_clave
    from vault.decrypted_secrets s where s.name = 'resend_api_key';
  if coalesce(v_clave, '') = '' then
    raise exception 'Falta el secreto resend_api_key en Vault';
  end if;
  return net.http_post(
    url := 'https://api.resend.com/emails/batch',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_clave,
      'Content-Type', 'application/json',
      -- Una dirección inválida no detiene los demás correos.
      'x-batch-validation', 'permissive'),
    body := p_correos,
    timeout_milliseconds := 10000
  );
end;
$$;

-- Saldo por cobrar en el club; en una clase, el de todo su paquete.
create or replace function public._saldo_total(p_reserva public.reservas)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_reserva.paquete_id is null then public._saldo_reserva(p_reserva)
    else (select coalesce(sum(public._saldo_reserva(r)), 0) from public.reservas r
           where r.paquete_id = p_reserva.paquete_id and r.estado = 'confirmado') end;
$$;

-- 2. CONFIRMACIÓN
create or replace function public._avisar_cliente_confirmada()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_correo text;
  v_nombre text;
  v_paquete public.paquetes_clases;
  v_lista text;
  v_agendadas integer;
  v_saldo numeric;
  v_titulo text;
  v_cuerpo text;
begin
  -- Todo va protegido: un problema con el correo no puede deshacer un pago.
  begin
    select u.email, p.nombre into v_correo, v_nombre
      from auth.users u left join public.perfiles p on p.id = u.id
     where u.id = new.usuario_id;
    if v_correo is null then
      return null;
    end if;

    if new.paquete_id is not null and tg_op = 'UPDATE' then
      v_titulo := 'Tus clases están confirmadas';
      select string_agg('<li>' || public._cuando(r.fecha, r.hora_inicio, r.hora_fin)
                        || ' · Cancha ' || c.numero || '</li>', '' order by r.fecha, r.hora_inicio)
        into v_lista
        from public.reservas r join public.canchas c on c.id = r.cancha_id
       where r.paquete_id = new.paquete_id and r.estado = 'confirmado';
    else
      v_titulo := case when new.paquete_id is not null then 'Tu clase quedó agendada'
                       else 'Tu reserva está confirmada' end;
      select '<li>' || public._cuando(new.fecha, new.hora_inicio, new.hora_fin) || ' · Cancha ' || c.numero
             || ' · ' || case when c.tipo = 'pickleball' then 'Pickleball' else 'Pádel' end || '</li>'
        into v_lista from public.canchas c where c.id = new.cancha_id;
    end if;
    v_cuerpo := '<ul style="margin:0 0 16px;padding-left:20px;font-weight:bold">' || v_lista || '</ul>';

    if new.paquete_id is not null then
      select * into v_paquete from public.paquetes_clases q where q.id = new.paquete_id;
      select count(*) into v_agendadas from public.reservas r
       where r.paquete_id = new.paquete_id and r.estado = 'confirmado';
      if v_agendadas < v_paquete.clases then
        v_cuerpo := v_cuerpo || '<p style="margin:0 0 16px">'
          || case when v_paquete.clases - v_agendadas = 1 then 'Te falta 1 clase'
                  else 'Te faltan ' || (v_paquete.clases - v_agendadas) || ' clases' end
          || ' por agendar. Elige la fecha en Mi cuenta antes del '
          || to_char(v_paquete.vence + 1, 'DD/MM/YYYY') || '.</p>';
      end if;
    end if;

    v_saldo := public._saldo_total(new);
    v_cuerpo := v_cuerpo || case
      when new.pagado_con_pelotas then '<p style="margin:0">Usaste tu juego gratis: no debes nada.</p>'
      when v_saldo > 0 then '<p style="margin:0"><strong>Te falta pagar L '
        || to_char(v_saldo, 'FM999,990.00') || ' en el club.</strong></p>'
      when tg_op = 'UPDATE' then '<p style="margin:0">Pagaste L '
        || to_char(coalesce(new.monto_pagado, new.monto), 'FM999,990.00') || '. No debes nada.</p>'
      else '' end;

    perform public._enviar_correos(jsonb_build_array(public._correo_cliente(
      v_correo, v_nombre,
      v_titulo || ': ' || public._cuando(new.fecha, new.hora_inicio, new.hora_fin),
      v_titulo, v_cuerpo)));
  exception
    when others then
      raise warning 'No se pudo enviar la confirmación de la reserva %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

-- Va después de `reservas_a_sincronizar_paquete` (orden alfabético), así ya
-- están confirmadas todas las clases del paquete.
drop trigger if exists reservas_avisar_cliente on public.reservas;
create trigger reservas_avisar_cliente
  after update on public.reservas
  for each row
  when (new.origen = 'web' and new.usuario_id is not null and new.estado = 'confirmado'
        and old.estado is distinct from 'confirmado'
        and (new.paquete_id is null or new.monto is not null))
  execute function public._avisar_cliente_confirmada();

-- Una clase que agenda el cliente, o el club en su nombre.
drop trigger if exists reservas_avisar_cliente_clase on public.reservas;
create trigger reservas_avisar_cliente_clase
  after insert on public.reservas
  for each row
  when (new.usuario_id is not null and new.estado = 'confirmado' and new.paquete_id is not null)
  execute function public._avisar_cliente_confirmada();

-- 3. RECORDATORIOS (los llama pg_cron cada hora)
create or replace function public.enviar_recordatorios()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_ahora timestamp;
  v_hoy date;
  v_reservas bigint[];
  v_paquetes bigint[];
  v_correos jsonb := '[]'::jsonb;
  v_mas jsonb;
begin
  select a.zona_horaria into v_tz from public.ajustes a where a.id = 1;
  v_ahora := now() at time zone v_tz;
  v_hoy := v_ahora::date;
  -- Solo de día. Si un intento falla, el de la hora siguiente lo cubre.
  if extract(hour from v_ahora) not between 10 and 19 then
    return 0;
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended('enviar_recordatorios', 0)) then
    return 0;
  end if;

  -- a) Reservas y clases de mañana, un correo por cliente (hasta 100 por vez).
  with filas as (
    select r.id, r.usuario_id, r.paquete_id, r.fecha, r.hora_inicio, r.hora_fin, r.es_clase,
           c.numero, c.tipo, u.email, p.nombre, public._saldo_total(r) as saldo
      from public.reservas r
      join public.canchas c on c.id = r.cancha_id
      join auth.users u on u.id = r.usuario_id
      left join public.perfiles p on p.id = r.usuario_id
     where r.estado = 'confirmado' and r.tipo is distinct from 'bloqueo'
       and r.fecha = v_hoy + 1
       and r.recordada_para is distinct from r.fecha
       and (coalesce(r.pagado_en, r.creado_en) at time zone v_tz)::date < v_hoy
       and u.email is not null
  ), clientes as (
    select f.usuario_id, min(f.email) as email, min(f.nombre) as nombre,
           array_agg(f.id::bigint) as ids, min(f.fecha) as fecha, min(f.hora_inicio) as primera,
           string_agg('<li>' || public._cuando(f.fecha, f.hora_inicio, f.hora_fin)
             || ' · ' || case when f.es_clase then 'Clase de pádel'
                              when f.tipo = 'pickleball' then 'Pickleball' else 'Pádel' end
             || ', cancha ' || f.numero || '</li>', '' order by f.hora_inicio) as lista,
           -- El saldo de un paquete se cuenta una vez aunque tenga dos clases mañana.
           (select coalesce(sum(s.saldo), 0) from (
              select distinct on (coalesce('p' || g.paquete_id, 'r' || g.id)) g.saldo
                from filas g where g.usuario_id = f.usuario_id) s) as saldo
      from filas f
     group by f.usuario_id
     order by min(f.hora_inicio), f.usuario_id
     limit 100
  )
  select coalesce(jsonb_agg(public._correo_cliente(
           k.email, k.nombre,
           'Recordatorio: te esperamos mañana a las ' || to_char(k.primera, 'HH24:MI'),
           'Te esperamos mañana',
           '<ul style="margin:0 0 16px;padding-left:20px;font-weight:bold">' || k.lista || '</ul>'
           || case when k.saldo > 0 then '<p style="margin:0"><strong>Te falta pagar L '
                || to_char(k.saldo, 'FM999,990.00') || ' en el club.</strong></p>' else '' end
         )), '[]'::jsonb),
         (select array_agg(x) from clientes k2, unnest(k2.ids) x)
    into v_correos, v_reservas
    from clientes k;

  -- b) Paquetes con clases por agendar y el plazo cerca (7 y 2 días).
  with cerca as (
    select q.id, q.clases, q.vence, n.agendadas, u.email, p.nombre
      from public.paquetes_clases q
      join auth.users u on u.id = q.usuario_id
      left join public.perfiles p on p.id = q.usuario_id
      cross join lateral (
        select count(*)::integer as agendadas from public.reservas r
         where r.paquete_id = q.id and r.estado = 'confirmado') n
     where q.pagado_en is not null and n.agendadas < q.clases and u.email is not null
       and ((q.avisos_plazo < 1 and q.vence between v_hoy and v_hoy + 7)
            or (q.avisos_plazo < 2 and q.vence between v_hoy and v_hoy + 2))
     order by q.vence, q.id
     limit greatest(100 - jsonb_array_length(v_correos), 0)
  )
  select coalesce(jsonb_agg(public._correo_cliente(
           k.email, k.nombre,
           'Agenda tus clases de pádel antes de que venzan',
           case when k.clases - k.agendadas = 1 then 'Te falta 1 clase por agendar'
                else 'Te faltan ' || (k.clases - k.agendadas) || ' clases por agendar' end,
           '<p style="margin:0">Ya están pagadas. Puedes tomarlas hasta el <strong>'
           || to_char(k.vence, 'DD/MM/YYYY')
           || '</strong>. Entra a Mi cuenta y toca “Agendar clase” para elegir la fecha y la hora.</p>'
         )), '[]'::jsonb), array_agg(k.id)
    into v_mas, v_paquetes
    from cerca k;
  v_correos := v_correos || v_mas;

  if jsonb_array_length(v_correos) = 0 then
    return 0;
  end if;

  -- Si el envío falla con error, no se marca nada y se intenta otra vez.
  perform public._enviar_correos(v_correos);
  update public.reservas r set recordada_para = r.fecha where r.id = any (v_reservas);
  update public.paquetes_clases q
     set avisos_plazo = case when q.vence <= v_hoy + 2 then 2 else 1 end
   where q.id = any (v_paquetes);
  return jsonb_array_length(v_correos);
end;
$$;

do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('enviar-recordatorios', '7 * * * *', 'select public.enviar_recordatorios()');
exception
  when others then
    raise exception 'No se pudo programar el recordatorio (%). Activa pg_cron en Database → Extensions y vuelve a ejecutar este archivo.', sqlerrm;
end;
$$;

-- 4. PRUEBA: solo desde el SQL Editor. Llega al correo del club, no a clientes.
create or replace function public.probar_correos_cliente()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_para text;
  v_manana date := (now() at time zone 'America/Tegucigalpa')::date + 1;
  v_lista text;
begin
  select btrim(split_part(s.decrypted_secret, ',', 1)) into v_para
    from vault.decrypted_secrets s where s.name = 'correo_avisos';
  if coalesce(v_para, '') = '' then
    raise exception 'Falta el secreto correo_avisos en Vault';
  end if;
  v_lista := '<ul style="margin:0 0 16px;padding-left:20px;font-weight:bold"><li>'
    || public._cuando(v_manana, '18:00', '19:30') || ' · Cancha 1 · Pádel</li></ul>'
    || '<p style="margin:0"><strong>Te falta pagar L 550.00 en el club.</strong></p>';
  perform public._enviar_correos(jsonb_build_array(
    public._correo_cliente(v_para, 'Cliente', '[Prueba] Tu reserva está confirmada', 'Tu reserva está confirmada', v_lista),
    public._correo_cliente(v_para, 'Cliente', '[Prueba] Recordatorio: te esperamos mañana', 'Te esperamos mañana', v_lista)));
  return 'Dos correos de prueba enviados al correo del club. Revisa también el spam.';
end;
$$;

-- 5. PERMISOS: nada de esto se puede llamar desde la página.
revoke execute on function
  public._cuando(date, time, time),
  public._correo_cliente(text, text, text, text, text),
  public._enviar_correos(jsonb),
  public._saldo_total(public.reservas),
  public._avisar_cliente_confirmada(),
  public.enviar_recordatorios(),
  public.probar_correos_cliente()
from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

select 'Correos a clientes listos' as resultado;
