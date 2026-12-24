-- =====================================================================
-- Dinks Club House — La pelota del pago de la mitad se suma en el club
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
--   * Pago completo en línea: suma 1 pelota al confirmarse, como antes.
--   * Pago de la mitad: no suma al pagar. La suma `admin_escanear_qr` cuando
--     el club escanea el QR del cliente el día de la reserva.
--   * Las pelotas ya sumadas no se tocan ni se suman dos veces.
-- =====================================================================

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

    -- Con la mitad pagada, la pelota se suma en el club al escanear el QR.
    if v_resultado = 'confirmada' and v_res.usuario_id is not null
       and not v_res.pago_mitad then
      perform public._acreditar_pelota(v_res.usuario_id, v_res.id, 'reserva', null);
    end if;
  end if;

  update public.pagos
     set estado = v_resultado, reserva_id = v_res.id
   where transaccion_id = p_transaccion_id;

  return v_resultado;
end;
$$;

revoke execute on function
  public.confirmar_pago(uuid, text, numeric, boolean, jsonb)
from public, anon, authenticated;
grant execute on function
  public.confirmar_pago(uuid, text, numeric, boolean, jsonb)
to service_role;

select 'Pelota del pago de la mitad lista' as resultado;
