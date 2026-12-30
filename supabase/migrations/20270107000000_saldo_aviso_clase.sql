-- =====================================================================
-- Dinks Club House — Saldo pendiente en el aviso "Clase agendada" del club
--
-- Ejecutar DESPUÉS de 20270105000000_diseno_correos.sql, en Supabase →
-- SQL Editor. Es idempotente. Solo reemplaza la función del aviso al club:
-- si el cliente aún debe parte del paquete, el correo dice cuánto cobrar.
-- =====================================================================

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
          public._correo_datos(case
              when tg_op = 'UPDATE' then v_pago
              when public._saldo_total(new) > 0 then jsonb_build_array(
                jsonb_build_array('saldo', 'Cobrar en el club', public._lempiras(public._saldo_total(new))))
              else '[]'::jsonb end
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

revoke all on function public._avisar_reserva_confirmada()
  from public, anon, authenticated, service_role;

select 'Saldo en el aviso de clases listo' as resultado;
