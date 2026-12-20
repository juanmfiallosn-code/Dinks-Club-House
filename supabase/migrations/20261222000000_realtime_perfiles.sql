-- Realtime para `perfiles`: el usuario ve sus pelotas al instante cuando el
-- admin suma o canjea, sin recargar la página.
-- Realtime respeta RLS: cada usuario solo recibe cambios de su propia fila
-- (política "perfiles: usuario lee el suyo"). Idempotente.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'perfiles'
  ) then
    alter publication supabase_realtime add table public.perfiles;
  end if;
end;
$$;

select 'Realtime activo para perfiles' as resultado;
