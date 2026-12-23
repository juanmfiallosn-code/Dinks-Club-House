-- =====================================================================
-- Dinks Club House — Cerrar el club por días u horas
--
-- Ejecutar DESPUÉS de las migraciones anteriores, en Supabase → SQL Editor.
-- Es idempotente: se puede ejecutar más de una vez.
--
--   * Un cierre impide reservas NUEVAS en línea. No toca las que ya existen ni
--     las que alguien está pagando en ese momento.
--   * El administrador puede seguir creando reservas a mano (p. ej. un torneo).
--   * El motivo es público: se muestra en la página de horarios.
-- =====================================================================

create table if not exists public.cierres (
  id bigint generated always as identity primary key,
  fecha_inicio date not null,
  fecha_fin date not null,
  hora_inicio time,          -- null (junto con hora_fin) = todo el día
  hora_fin time,
  canchas bigint[],          -- null = todas
  motivo text check (char_length(motivo) between 1 and 60),
  creado_por uuid references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  check (fecha_fin between fecha_inicio and fecha_inicio + 366),
  check ((hora_inicio is null) = (hora_fin is null)),
  check (hora_fin > hora_inicio),
  check (cardinality(canchas) > 0)
);
create index if not exists cierres_fecha_idx on public.cierres (fecha_fin);

alter table public.cierres enable row level security;
revoke all on public.cierres from anon, authenticated;
grant select (id, fecha_inicio, fecha_fin, hora_inicio, hora_fin, canchas, motivo)
  on public.cierres to anon, authenticated;
drop policy if exists "cierres: lectura pública" on public.cierres;
create policy "cierres: lectura pública" on public.cierres
  for select to anon, authenticated using (true);

-- 1. BLOQUEO EN EL SERVIDOR: ninguna reserva web nueva dentro de un cierre.
create or replace function public._reservas_respetar_cierre()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.origen = 'web' and exists (
    select 1 from public.cierres c
     where new.fecha between c.fecha_inicio and c.fecha_fin
       and (c.canchas is null or new.cancha_id = any (c.canchas))
       and (c.hora_inicio is null
            or (new.hora_inicio < c.hora_fin and new.hora_fin > c.hora_inicio))
  ) then
    raise exception 'CLUB_CERRADO' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists reservas_respetar_cierre on public.reservas;
create trigger reservas_respetar_cierre
  before insert on public.reservas
  for each row execute function public._reservas_respetar_cierre();

-- 2. AVISO EN TIEMPO REAL: sin fecha, para que toda página abierta recargue.
create or replace function public._avisar_cierre()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.send('{}'::jsonb, 'cambio', 'disponibilidad', false);
  exception
    when others then null;
  end;
  return null;
end;
$$;

drop trigger if exists cierres_avisar on public.cierres;
create trigger cierres_avisar
  after insert or update or delete on public.cierres
  for each statement execute function public._avisar_cierre();

-- 3. RESERVAS QUE YA EXISTEN dentro de un cierre (las que hay que avisar).
create or replace function public._reservas_en_cierre(
  p_fecha_inicio date,
  p_fecha_fin date,
  p_hora_inicio time,
  p_hora_fin time,
  p_canchas bigint[]
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.fecha, x.hora_inicio, x.cancha_id), '[]'::jsonb)
    from (
      select r.id, r.cancha_id, r.fecha, r.estado,
             to_char(r.hora_inicio, 'HH24:MI') as hora_inicio,
             to_char(r.hora_fin, 'HH24:MI') as hora_fin,
             coalesce(r.nombre_cliente, p.nombre) as nombre,
             coalesce(r.telefono_cliente, p.telefono) as telefono,
             u.email
        from public.reservas r
        left join public.perfiles p on p.id = r.usuario_id
        left join auth.users u on u.id = r.usuario_id
       where r.fecha between p_fecha_inicio and p_fecha_fin
         and r.fecha + r.hora_fin
             > now() at time zone (select a.zona_horaria from public.ajustes a where a.id = 1)
         and r.tipo is distinct from 'bloqueo'
         and (r.estado = 'confirmado' or (r.estado = 'retenido' and r.reservado_hasta > now()))
         and (p_canchas is null or r.cancha_id = any (p_canchas))
         and (p_hora_inicio is null
              or (r.hora_inicio < p_hora_fin and r.hora_fin > p_hora_inicio))
       order by r.fecha, r.hora_inicio, r.cancha_id
       limit 200
    ) x;
$$;

-- 4. RPC DE ADMINISTRADOR
create or replace function public.admin_revisar_cierre(
  p_fecha_inicio date,
  p_fecha_fin date,
  p_hora_inicio time default null,
  p_hora_fin time default null,
  p_canchas bigint[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_admin();
  return public._reservas_en_cierre(
    p_fecha_inicio, p_fecha_fin, p_hora_inicio, p_hora_fin, p_canchas);
end;
$$;

-- Cierres vigentes y futuros, con las reservas que quedaron dentro.
create or replace function public.admin_cierres()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id,
             'fecha_inicio', c.fecha_inicio,
             'fecha_fin', c.fecha_fin,
             'hora_inicio', to_char(c.hora_inicio, 'HH24:MI'),
             'hora_fin', to_char(c.hora_fin, 'HH24:MI'),
             'canchas', c.canchas,
             'motivo', c.motivo,
             'reservas', public._reservas_en_cierre(
               c.fecha_inicio, c.fecha_fin, c.hora_inicio, c.hora_fin, c.canchas)
           ) order by c.fecha_inicio, c.hora_inicio nulls first, c.id)
      from public.cierres c
     where c.fecha_fin >= (now() at time zone
             (select a.zona_horaria from public.ajustes a where a.id = 1))::date
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_crear_cierre(
  p_fecha_inicio date,
  p_fecha_fin date,
  p_hora_inicio time default null,
  p_hora_fin time default null,
  p_canchas bigint[] default null,
  p_motivo text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hoy date;
  v_id bigint;
begin
  perform public._exigir_admin();
  select (now() at time zone a.zona_horaria)::date into v_hoy
    from public.ajustes a where a.id = 1;

  if p_fecha_inicio is null or p_fecha_fin is null
     or p_fecha_fin < p_fecha_inicio or p_fecha_fin < v_hoy
     or p_fecha_fin > p_fecha_inicio + 366
     or (p_hora_inicio is null) <> (p_hora_fin is null)
     or p_hora_fin <= p_hora_inicio
     or cardinality(p_canchas) = 0
     or exists (select 1 from unnest(p_canchas) as x(id)
                 where not exists (select 1 from public.canchas c where c.id = x.id)) then
    raise exception 'CIERRE_INVALIDO' using errcode = '22023';
  end if;

  insert into public.cierres
    (fecha_inicio, fecha_fin, hora_inicio, hora_fin, canchas, motivo, creado_por)
  values
    (p_fecha_inicio, p_fecha_fin, p_hora_inicio, p_hora_fin, p_canchas,
     nullif(left(btrim(p_motivo), 60), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.admin_quitar_cierre(p_cierre_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_admin();
  delete from public.cierres where id = p_cierre_id;
  return found;
end;
$$;

-- 5. PERMISOS
revoke execute on function
  public._reservas_respetar_cierre(),
  public._avisar_cierre(),
  public._reservas_en_cierre(date, date, time, time, bigint[]),
  public.admin_revisar_cierre(date, date, time, time, bigint[]),
  public.admin_cierres(),
  public.admin_crear_cierre(date, date, time, time, bigint[], text),
  public.admin_quitar_cierre(bigint)
from public, anon, authenticated;
grant execute on function
  public.admin_revisar_cierre(date, date, time, time, bigint[]),
  public.admin_cierres(),
  public.admin_crear_cierre(date, date, time, time, bigint[], text),
  public.admin_quitar_cierre(bigint)
to authenticated;

select 'Cierres listos' as resultado;
