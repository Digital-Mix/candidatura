-- Execute no SQL Editor do Supabase.
create table if not exists public.curriculos (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  dados jsonb not null,
  atualizado_em timestamptz not null default now()
);
alter table public.curriculos enable row level security;
revoke all on public.curriculos from anon;
grant select, insert, update on public.curriculos to authenticated;

-- Só a própria usuária, e só com a verificação em duas etapas concluída (aal2).
drop policy if exists "dona com 2fa" on public.curriculos;
create policy "dona com 2fa" on public.curriculos for all to authenticated
  using ((select auth.uid()) = user_id and (select auth.jwt() ->> 'aal') = 'aal2')
  with check ((select auth.uid()) = user_id and (select auth.jwt() ->> 'aal') = 'aal2');
