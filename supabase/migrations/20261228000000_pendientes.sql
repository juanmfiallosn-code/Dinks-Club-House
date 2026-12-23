-- =====================================================================
-- Dinks Club House — Pendientes del panel de administrador
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
--   * admin_pendientes: reservas con saldo por cobrar y pagos en línea que no
--     confirmaron una reserva, de cualquier fecha.
--   * admin_resolver_pago: marca uno de esos pagos como resuelto. No devuelve
--     dinero: el reembolso se hace en PixelPay o con el banco.
-- =====================================================================

alter table public.pagos add column if not exists resuelto_en timestamptz;
alter table public.pagos add column if not exists resuelto_por uuid
  references auth.users (id) on delete set null;

-- Pagos recibidos que necesitan que alguien los revise.
create or replace function public._pago_por_revisar(p_pago public.pagos)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_pago.resuelto_en is null
     and p_pago.transaccion_id not like 'PRUEBA-%'
     and p_pago.estado in ('conflicto_reembolsar', 'pago_duplicado_revisar',
                           'monto_insuficiente', 'referencia_desconocida');
$$;

create or replace function public.admin_pendientes()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_saldos jsonb;
  v_pagos jsonb;
begin
  perform public._exigir_admin();

  select coalesce(jsonb_agg(to_jsonb(s) order by s.fecha, s.hora_inicio), '[]'::jsonb)
    into v_saldos
    from (
      select r.id, r.cancha_id, r.fecha,
             to_char(r.hora_inicio, 'HH24:MI') as hora_inicio,
             to_char(r.hora_fin, 'HH24:MI') as hora_fin,
             coalesce(r.nombre_cliente, p.nombre) as nombre,
             coalesce(r.telefono_cliente, p.telefono) as telefono,
             u.email,
             public._saldo_reserva(r) as saldo
        from public.reservas r
        left join public.perfiles p on p.id = r.usuario_id
        left join auth.users u on u.id = r.usuario_id
       where r.estado = 'confirmado' and public._saldo_reserva(r) > 0
       order by r.fecha, r.hora_inicio
       limit 200
    ) s;

  select coalesce(jsonb_agg(to_jsonb(g) order by g.recibido_en), '[]'::jsonb)
    into v_pagos
    from (
      select pg.id, pg.estado, pg.monto, pg.recibido_en, pg.transaccion_id,
             r.cancha_id, r.fecha,
             to_char(r.hora_inicio, 'HH24:MI') as hora_inicio,
             to_char(r.hora_fin, 'HH24:MI') as hora_fin,
             coalesce(r.nombre_cliente, p.nombre) as nombre,
             coalesce(r.telefono_cliente, p.telefono) as telefono,
             u.email
        from public.pagos pg
        left join public.reservas r on r.id = pg.reserva_id
        left join public.perfiles p on p.id = r.usuario_id
        left join auth.users u on u.id = r.usuario_id
       where public._pago_por_revisar(pg)
       order by pg.recibido_en
       limit 200
    ) g;

  return jsonb_build_object('saldos', v_saldos, 'pagos', v_pagos);
end;
$$;

create or replace function public.admin_resolver_pago(p_pago_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_admin();
  update public.pagos pg
     set resuelto_en = now(), resuelto_por = auth.uid()
   where pg.id = p_pago_id and public._pago_por_revisar(pg);
  return found;
end;
$$;

revoke execute on function
  public._pago_por_revisar(public.pagos),
  public.admin_pendientes(),
  public.admin_resolver_pago(bigint)
from public, anon, authenticated;
grant execute on function
  public.admin_pendientes(),
  public.admin_resolver_pago(bigint)
to authenticated;

select 'Pendientes listos' as resultado;
