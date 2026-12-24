-- =====================================================================
-- Dinks Club House — Correo al club por cada reserva en línea
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
-- La clave y el correo NO van en este archivo. Se guardan cifrados en
-- Supabase → Integrations → Vault, con estos nombres exactos:
--   resend_api_key   clave de Resend con permiso "Sending access"
--   correo_avisos    correo del dueño (varios separados por coma)
--
--   * Avisa al confirmarse una reserva web: pago completo, mitad o juego gratis.
--   * No avisa por las que crea el administrador a mano.
--   * El envío es asíncrono (pg_net) y un fallo nunca afecta la reserva.
--
-- Probar:            select public.probar_aviso_reserva();
-- Ver los envíos:    select created, status_code, content
--                      from net._http_response order by id desc limit 5;
-- =====================================================================

create extension if not exists pg_net with schema extensions;

create or replace function public._escapar_html(p_texto text)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(replace(replace(replace(replace(coalesce(p_texto, ''),
    '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;');
$$;

create or replace function public._enviar_correo_club(p_asunto text, p_html text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clave text;
  v_para text;
begin
  select btrim(s.decrypted_secret) into v_clave
    from vault.decrypted_secrets s where s.name = 'resend_api_key';
  select s.decrypted_secret into v_para
    from vault.decrypted_secrets s where s.name = 'correo_avisos';
  if coalesce(v_clave, '') = '' then
    raise exception 'Falta el secreto resend_api_key en Vault';
  end if;
  if coalesce(btrim(v_para), '') = '' then
    raise exception 'Falta el secreto correo_avisos en Vault';
  end if;

  return net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_clave,
      'Content-Type', 'application/json'),
    body := jsonb_build_object(
      'from', 'Dinks Club House <reservas@dinksclubhouse.com>',
      'to', (select jsonb_agg(btrim(x)) from unnest(string_to_array(v_para, ',')) x
              where btrim(x) <> ''),
      'subject', regexp_replace(p_asunto, '[[:cntrl:]]+', ' ', 'g'),
      'html', p_html),
    timeout_milliseconds := 10000
  );
end;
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
  v_pago text;
  v_saldo numeric;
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
        and old.estado is distinct from 'confirmado')
  execute function public._avisar_reserva_confirmada();

-- Solo desde el SQL Editor: manda un correo de prueba con la configuración real.
create or replace function public.probar_aviso_reserva()
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._enviar_correo_club(
    'Prueba: avisos de reservas',
    '<h2>Los avisos funcionan</h2><p>Recibirás un correo como este cada vez que alguien reserve en dinksclubhouse.com.</p><p>Dinks Club House</p>'
  );
  return 'Correo de prueba enviado a Resend. Revisa el correo (y el spam) en un minuto.';
end;
$$;

revoke execute on function
  public._escapar_html(text),
  public._enviar_correo_club(text, text),
  public._avisar_reserva_confirmada(),
  public.probar_aviso_reserva()
from public, anon, authenticated, service_role;

select 'Avisos de reservas listos' as resultado;
