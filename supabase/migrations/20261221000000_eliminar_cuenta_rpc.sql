-- =====================================================================
-- Dinks Club House — Eliminar cuenta sin Edge Function
--
-- Cómo usar: Supabase → SQL Editor → New query → pegar todo → Run.
-- Requiere haber ejecutado antes 20261220000000_reservas_pagos_lealtad.sql.
-- Es idempotente.
--
-- El usuario solo puede borrar SU propia cuenta (auth.uid()); no recibe ningún
-- id como parámetro. Antes de borrar, se eliminan sus datos personales.
-- =====================================================================

create or replace function public.eliminar_mi_cuenta(p_confirmacion text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'AUTH_REQUERIDA' using errcode = '28000';
  end if;
  if p_confirmacion is distinct from 'ELIMINAR' then
    raise exception 'CONFIRMACION_REQUERIDA' using errcode = '22023';
  end if;

  -- Quita nombre/teléfono de sus reservas, cancela retenciones y borra el perfil
  perform public.anonimizar_usuario(v_uid);

  -- Borra la cuenta. En cascada: perfil, rol admin, movimientos de pelotas,
  -- sesiones e identidades (Google/Apple). Sus reservas quedan sin usuario.
  delete from auth.users where id = v_uid;
  return true;
end;
$$;

revoke execute on function public.eliminar_mi_cuenta(text) from public, anon, authenticated;
grant execute on function public.eliminar_mi_cuenta(text) to authenticated;

select 'Función eliminar_mi_cuenta lista' as resultado;
