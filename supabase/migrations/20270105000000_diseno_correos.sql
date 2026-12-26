-- =====================================================================
-- Dinks Club House — Diseño de los correos (cliente y club)
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente. Incluye todo lo de 20270103000000_correos_clientes.sql, así
-- que funciona aunque aquel archivo no se haya ejecutado.
--
-- Las imágenes están en https://dinksclubhouse.com/assets/correo/ y deben
-- seguir publicadas: los correos ya enviados las cargan desde ahí.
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
-- Marco de todos los correos. p_titulo se escapa aquí; p_cuerpo y p_pie son
-- HTML ya escapado. Tablas y estilos en línea: es lo que entienden Gmail y Outlook.
create or replace function public._plantilla_correo(
  p_titulo text, p_cuerpo text, p_pie text, p_foto boolean
)
returns text
language sql
immutable
set search_path = ''
as $$
  select '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">'
    || '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    || '<body style="margin:0;padding:0;background:#f0f1f3">'
    || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f0f1f3"><tr><td align="center" style="padding:24px 12px">'
    || '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#111827">'
    || '<tr><td align="center" bgcolor="#083da6" style="background:#083da6;padding:28px 24px">'
    || '<img src="https://dinksclubhouse.com/assets/correo/logo.png" width="150" alt="Dinks Club House" style="display:block;border:0;width:150px;height:auto;color:#ffffff;font-size:20px;font-weight:bold"></td></tr>'
    || case when p_foto then '<tr><td><img src="https://dinksclubhouse.com/assets/correo/foto.jpg" width="600" alt="" style="display:block;border:0;width:100%;height:auto"></td></tr>' else '' end
    || '<tr><td align="center" style="padding:40px 28px 16px;font-size:16px;line-height:1.6">'
    || '<h1 style="margin:0 0 20px;font-size:26px;line-height:1.3;font-weight:bold">' || public._escapar_html(p_titulo) || '</h1>'
    || p_cuerpo || '</td></tr>'
    || '<tr><td align="center" style="padding:24px 28px 32px;border-top:1px solid #e5e7eb;font-size:13px;line-height:1.6;color:#4b5563">'
    || p_pie || '</td></tr></table></td></tr></table></body></html>';
$$;

-- Datos en dos columnas: ícono, etiqueta y valor. p_datos: [[ícono, etiqueta, valor], ...]
create or replace function public._correo_datos(p_datos jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0">'
    || string_agg(f.html, '' order by f.fila) || '</table>'
    from (
      select (d.n - 1) / 2 as fila,
             '<tr>' || string_agg(
               '<td align="center" valign="top" '
               || case when d.n = jsonb_array_length(p_datos) and d.n % 2 = 1
                       then 'colspan="2"' else 'width="50%"' end
               || ' style="padding:0 6px 32px">'
               || '<img src="https://dinksclubhouse.com/assets/correo/' || (d.x ->> 0)
               || '.png" width="36" height="36" alt="" style="display:block;border:0;margin:0 auto 10px">'
               || '<div style="font-size:15px;font-weight:bold;margin:0 0 10px">' || public._escapar_html(d.x ->> 1) || '</div>'
               || '<div style="background:#f0f1f3;padding:12px 8px;font-size:15px;line-height:1.5;word-break:break-word">'
               || public._escapar_html(d.x ->> 2) || '</div></td>', '' order by d.n) || '</tr>' as html
        from jsonb_array_elements(p_datos) with ordinality d(x, n)
       group by (d.n - 1) / 2
    ) f;
$$;

-- Una fecha dentro de una lista (clases, reservas de mañana).
create or replace function public._correo_fila(p_fecha date, p_inicio time, p_fin time, p_detalle text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '<div style="background:#f0f1f3;padding:14px 12px;margin:0 6px 12px;font-size:15px;line-height:1.6"><strong>'
    || split_part(public._cuando(p_fecha, p_inicio, p_fin), ', ', 1) || '</strong><br>'
    || split_part(public._cuando(p_fecha, p_inicio, p_fin), ', ', 2) || ' · '
    || public._escapar_html(p_detalle) || '</div>';
$$;

create or replace function public._lempiras(p_monto numeric)
returns text
language sql
immutable
set search_path = ''
as $$ select 'L ' || to_char(p_monto, 'FM999,990.00'); $$;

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
    'html', public._plantilla_correo(
      p_titulo,
      '<p style="margin:0 0 8px">Hola'
      || coalesce(' ' || nullif(public._escapar_html(split_part(btrim(coalesce(p_nombre, '')), ' ', 1)), ''), '')
      || ':</p>' || p_cuerpo
      || public._correo_datos(jsonb_build_array(jsonb_build_array('lugar', 'Dónde',
           'Brisas de Altamira, contiguo a la gasolinera Uno, Comayagua')))
      || '<p style="margin:0 0 28px"><a href="https://www.google.com/maps?cid=977355446049932821" style="color:#083da6;font-weight:bold">Ver en el mapa</a></p>'
      || '<p style="margin:0 0 28px">Muestra tu código QR al llegar. Lo encuentras en Mi cuenta.</p>'
      || '<p style="margin:0 0 24px"><a href="https://dinksclubhouse.com/" style="display:inline-block;background:#a3e635;color:#111827;'
      || 'padding:14px 28px;border-radius:10px;text-decoration:none;font-weight:bold">Ir a la página</a></p>',
      '¿Necesitas ayuda o un cambio?<br><a href="https://wa.me/50432017050" style="color:#083da6">Escríbenos por WhatsApp</a>: +504 3201-7050<br>No respondas a este correo.',
      true)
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
  v_datos jsonb := '[]'::jsonb;
  v_nota text := '';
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
      select string_agg(public._correo_fila(r.fecha, r.hora_inicio, r.hora_fin, 'Cancha ' || c.numero),
                        '' order by r.fecha, r.hora_inicio)
        into v_lista
        from public.reservas r join public.canchas c on c.id = r.cancha_id
       where r.paquete_id = new.paquete_id and r.estado = 'confirmado';
    else
      v_titulo := case when new.paquete_id is not null then 'Tu clase quedó agendada'
                       else 'Tu reserva está confirmada' end;
      select jsonb_build_array(
               jsonb_build_array('fecha', 'Fecha', split_part(public._cuando(new.fecha, new.hora_inicio, new.hora_fin), ', ', 1)),
               jsonb_build_array('hora', 'Horario', split_part(public._cuando(new.fecha, new.hora_inicio, new.hora_fin), ', ', 2)),
               jsonb_build_array('cancha', 'Cancha', 'Cancha ' || c.numero || ' · '
                 || case when c.tipo = 'pickleball' then 'Pickleball' else 'Pádel' end))
        into v_datos from public.canchas c where c.id = new.cancha_id;
    end if;
    if new.paquete_id is not null then
      select * into v_paquete from public.paquetes_clases q where q.id = new.paquete_id;
      select count(*) into v_agendadas from public.reservas r
       where r.paquete_id = new.paquete_id and r.estado = 'confirmado';
      if v_agendadas < v_paquete.clases then
        v_nota := '<p style="margin:0 0 28px">'
          || case when v_paquete.clases - v_agendadas = 1 then 'Te falta 1 clase'
                  else 'Te faltan ' || (v_paquete.clases - v_agendadas) || ' clases' end
          || ' por agendar. Elige la fecha en Mi cuenta antes del '
          || to_char(v_paquete.vence + 1, 'DD/MM/YYYY') || '.</p>';
      end if;
    end if;

    -- Pago: en una clase agendada después solo se muestra si falta saldo.
    v_saldo := public._saldo_total(new);
    if new.pagado_con_pelotas then
      v_datos := v_datos || jsonb_build_array(jsonb_build_array('pago', 'Pago', 'Juego gratis'));
    else
      if tg_op = 'UPDATE' then
        v_datos := v_datos || jsonb_build_array(jsonb_build_array('pago', 'Pagaste en línea',
          public._lempiras(coalesce(new.monto_pagado, new.monto))));
      end if;
      if v_saldo > 0 then
        v_datos := v_datos || jsonb_build_array(jsonb_build_array('saldo', 'Pagas en el club',
          public._lempiras(v_saldo)));
      end if;
    end if;
    v_cuerpo := '<p style="margin:0 0 24px">Estos son los detalles.</p>'
      || coalesce(v_lista, '') || public._correo_datos(v_datos) || v_nota;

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
           string_agg(public._correo_fila(f.fecha, f.hora_inicio, f.hora_fin,
             case when f.es_clase then 'Clase de pádel'
                  when f.tipo = 'pickleball' then 'Pickleball' else 'Pádel' end
             || ', cancha ' || f.numero), '' order by f.hora_inicio) as lista,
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
           '<p style="margin:0 0 24px">Esto es lo que tienes reservado.</p>' || k.lista
           || case when k.saldo > 0 then public._correo_datos(jsonb_build_array(
                jsonb_build_array('saldo', 'Pagas en el club', public._lempiras(k.saldo)))) else '' end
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
           '<p style="margin:0 0 28px">Ya están pagadas. Puedes tomarlas hasta el <strong>'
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

-- 4. AVISO AL CLUB
create or replace function public._correo_club(p_titulo text, p_intro text, p_cuerpo text)
returns text
language sql
immutable
set search_path = ''
as $$
  select public._plantilla_correo(p_titulo,
    '<p style="margin:0 0 24px">' || public._escapar_html(p_intro) || '</p>' || p_cuerpo,
    'Aviso automático de dinksclubhouse.com', false);
$$;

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
  v_saldo numeric;
  v_paquete public.paquetes_clases;
  v_fechas text;
  v_agendadas integer;
  v_pago jsonb;
  v_cliente jsonb;
  v_fila_correo text;
begin
  -- Todo va protegido: un problema con el correo no puede deshacer un pago.
  begin
    select p.nombre, p.telefono, u.email into v_nombre, v_telefono, v_correo
      from auth.users u left join public.perfiles p on p.id = u.id
     where u.id = new.usuario_id;
    v_cliente := jsonb_build_array(
      jsonb_build_array('persona', 'Cliente', coalesce(nullif(btrim(new.nombre_cliente), ''), v_nombre, 'Sin nombre')),
      jsonb_build_array('telefono', 'Teléfono', coalesce(nullif(btrim(new.telefono_cliente), ''), v_telefono, 'Sin teléfono')));
    -- Aparte, para que ocupe todo el ancho: los correos largos se partían.
    v_fila_correo := public._correo_datos(jsonb_build_array(
      jsonb_build_array('correo', 'Correo', coalesce(v_correo, 'Sin correo'))));

    select 'Cancha ' || c.numero || ' · '
           || case when c.tipo = 'pickleball' then 'Pickleball' else 'Pádel' end
      into v_cancha
      from public.canchas c where c.id = new.cancha_id;
    v_cuando := public._cuando(new.fecha, new.hora_inicio, new.hora_fin);

    v_saldo := public._saldo_reserva(new);
    v_pago := case
      when new.pagado_con_pelotas then
        jsonb_build_array(jsonb_build_array('pago', 'Pago', 'Juego gratis (canjeó sus pelotas)'))
      when v_saldo > 0 then jsonb_build_array(
        jsonb_build_array('pago', 'Pagó la mitad', public._lempiras(new.monto_pagado)),
        jsonb_build_array('saldo', 'Cobrar en el club', public._lempiras(v_saldo)))
      else jsonb_build_array(jsonb_build_array('pago', 'Pagado completo',
        public._lempiras(coalesce(new.monto_pagado, new.monto))))
    end;

    if new.paquete_id is not null then
      select * into v_paquete from public.paquetes_clases q where q.id = new.paquete_id;
      select string_agg(public._correo_fila(r.fecha, r.hora_inicio, r.hora_fin, 'Cancha ' || c.numero),
                        '' order by r.fecha, r.hora_inicio),
             count(*)
        into v_fechas, v_agendadas
        from public.reservas r join public.canchas c on c.id = r.cancha_id
       where r.paquete_id = new.paquete_id and r.estado = 'confirmado';

      perform public._enviar_correo_club(
        case when tg_op = 'INSERT' then 'Clase agendada: ' else 'Nueva compra de clases: ' end || v_cuando,
        public._correo_club(
          case when tg_op = 'INSERT' then 'Clase agendada' else 'Nueva compra de clases' end,
          case when tg_op = 'INSERT' then 'Un cliente agendó una clase de su paquete: ' || v_cuando || ', ' || v_cancha || '.'
               else 'Un cliente compró clases de pádel en línea.' end,
          public._correo_datos(case when tg_op = 'INSERT' then '[]'::jsonb else v_pago end
            || jsonb_build_array(
              jsonb_build_array('cancha', 'Paquete', v_paquete.clases
                || case when v_paquete.clases = 1 then ' clase' else ' clases' end || ' para ' || v_paquete.personas
                || case when v_paquete.personas = 1 then ' persona' else ' personas' end))
            || v_cliente)
          || v_fila_correo
          || '<p style="margin:0 0 16px"><strong>Clases agendadas: ' || v_agendadas || ' de ' || v_paquete.clases || '</strong></p>'
          || v_fechas
          || case when v_agendadas < v_paquete.clases then
               '<p style="margin:16px 0 24px">El cliente puede agendar las que faltan hasta el '
               || to_char(v_paquete.vence, 'DD/MM/YYYY') || '.</p>' else '' end));
      return null;
    end if;

    perform public._enviar_correo_club(
      'Nueva reserva: ' || v_cancha || ', ' || v_cuando,
      public._correo_club('Nueva reserva en línea', 'Un cliente reservó en la página. Estos son los detalles.',
        public._correo_datos(jsonb_build_array(
          jsonb_build_array('fecha', 'Fecha', split_part(v_cuando, ', ', 1)),
          jsonb_build_array('hora', 'Horario', split_part(v_cuando, ', ', 2)),
          jsonb_build_array('cancha', 'Cancha', v_cancha)) || v_pago || v_cliente)
        || v_fila_correo));
  exception
    when others then
      raise warning 'No se pudo enviar el aviso de la reserva %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create or replace function public.probar_aviso_reserva()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cuando text := public._cuando((now() at time zone 'America/Tegucigalpa')::date + 1, '18:00', '19:30');
begin
  perform public._enviar_correo_club('[Prueba] Nueva reserva: Cancha 1 · Pádel, ' || v_cuando,
    public._correo_club('Nueva reserva en línea', 'Este es un correo de prueba, no una reserva real.',
      public._correo_datos(jsonb_build_array(
        jsonb_build_array('fecha', 'Fecha', split_part(v_cuando, ', ', 1)),
        jsonb_build_array('hora', 'Horario', split_part(v_cuando, ', ', 2)),
        jsonb_build_array('cancha', 'Cancha', 'Cancha 1 · Pádel'),
        jsonb_build_array('pago', 'Pagó la mitad', 'L 550.00'),
        jsonb_build_array('saldo', 'Cobrar en el club', 'L 550.00'),
        jsonb_build_array('persona', 'Cliente', 'Cliente de prueba'),
        jsonb_build_array('telefono', 'Teléfono', '0000-0000')))
      || public._correo_datos(jsonb_build_array(
        jsonb_build_array('correo', 'Correo', 'cliente@example.com')))));
  return 'Correo de prueba enviado al correo del club. Revisa también el spam.';
end;
$$;

-- 5. PRUEBA: solo desde el SQL Editor. Llega al correo del club, no a clientes.
create or replace function public.probar_correos_cliente()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_para text;
  v_manana date := (now() at time zone 'America/Tegucigalpa')::date + 1;
  v_datos text;
  v_fila text;
begin
  select btrim(split_part(s.decrypted_secret, ',', 1)) into v_para
    from vault.decrypted_secrets s where s.name = 'correo_avisos';
  if coalesce(v_para, '') = '' then
    raise exception 'Falta el secreto correo_avisos en Vault';
  end if;
  v_datos := '<p style="margin:0 0 24px">Estos son los detalles.</p>' || public._correo_datos(jsonb_build_array(
    jsonb_build_array('fecha', 'Fecha', split_part(public._cuando(v_manana, '18:00', '19:30'), ', ', 1)),
    jsonb_build_array('hora', 'Horario', '18:00 a 19:30'),
    jsonb_build_array('cancha', 'Cancha', 'Cancha 1 · Pádel'),
    jsonb_build_array('pago', 'Pagaste en línea', 'L 550.00'),
    jsonb_build_array('saldo', 'Pagas en el club', 'L 550.00')));
  v_fila := '<p style="margin:0 0 24px">Esto es lo que tienes reservado.</p>'
    || public._correo_fila(v_manana, '18:00', '19:30', 'Pádel, cancha 1');
  perform public._enviar_correos(jsonb_build_array(
    public._correo_cliente(v_para, 'Cliente', '[Prueba] Tu reserva está confirmada', 'Tu reserva está confirmada', v_datos),
    public._correo_cliente(v_para, 'Cliente', '[Prueba] Recordatorio: te esperamos mañana', 'Te esperamos mañana', v_fila)));
  perform public.probar_aviso_reserva();
  return 'Tres correos de prueba enviados al correo del club: dos del cliente y uno del club. Revisa también el spam.';
end;
$$;

-- 6. PERMISOS: nada de esto se puede llamar desde la página.
revoke execute on function
  public._cuando(date, time, time),
  public._plantilla_correo(text, text, text, boolean),
  public._correo_datos(jsonb),
  public._correo_fila(date, time, time, text),
  public._lempiras(numeric),
  public._correo_club(text, text, text),
  public._avisar_reserva_confirmada(),
  public.probar_aviso_reserva(),
  public._correo_cliente(text, text, text, text, text),
  public._enviar_correos(jsonb),
  public._saldo_total(public.reservas),
  public._avisar_cliente_confirmada(),
  public.enviar_recordatorios(),
  public.probar_correos_cliente()
from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

select 'Diseño de correos listo' as resultado;
