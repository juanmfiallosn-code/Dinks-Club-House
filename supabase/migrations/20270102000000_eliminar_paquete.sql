-- =====================================================================
-- Dinks Club House — Eliminar un paquete de "Clases por agendar"
--
-- Ejecutar DESPUÉS de 20270101000000_clases.sql, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
--   * Quita las clases que faltan por agendar: el cliente ya no puede usarlas.
--   * Las clases ya agendadas y el historial de pagos no se tocan.
--   * No devuelve dinero.
-- =====================================================================

alter table public.paquetes_clases add column if not exists cancelado_en timestamptz;
alter table public.paquetes_clases add column if not exists cancelado_por uuid
  references auth.users (id) on delete set null;

create or replace function public.admin_eliminar_paquete(p_paquete_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_admin();
  -- Con el plazo vencido, las listas lo ocultan y `agendar_clase` lo rechaza.
  update public.paquetes_clases q
     set cancelado_en = now(),
         cancelado_por = auth.uid(),
         vence = (now() at time zone
           (select a.zona_horaria from public.ajustes a where a.id = 1))::date - 1
   where q.id = p_paquete_id and q.pagado_en is not null and q.cancelado_en is null;
  return found;
end;
$$;

revoke execute on function public.admin_eliminar_paquete(bigint) from public, anon, authenticated;
grant execute on function public.admin_eliminar_paquete(bigint) to authenticated;

notify pgrst, 'reload schema';

select 'Eliminar paquetes listo' as resultado;
