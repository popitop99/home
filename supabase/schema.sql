-- Ejecutar una vez en el SQL Editor del proyecto Supabase.
-- Las tablas no son accesibles desde navegadores. La Edge Function es la única API.
create table if not exists public.encasa_groups (
  id uuid primary key default gen_random_uuid(),
  revision bigint not null default 0,
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  member_accounts uuid[] not null default '{}',
  invite_codes text[] not null default '{}',
  updated_at timestamptz not null default now()
);
create index if not exists encasa_groups_accounts_idx on public.encasa_groups using gin(member_accounts);
create index if not exists encasa_groups_invites_idx on public.encasa_groups using gin(invite_codes);
create table if not exists public.encasa_drafts (
  id uuid primary key default gen_random_uuid(),
  gid uuid not null references public.encasa_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  revision bigint not null,
  payload jsonb not null,
  expires_at timestamptz not null default now()+interval '30 minutes'
);
create index if not exists encasa_drafts_expiry_idx on public.encasa_drafts(expires_at);
alter table public.encasa_groups enable row level security;
alter table public.encasa_drafts enable row level security;
revoke all on public.encasa_groups, public.encasa_drafts from public, anon, authenticated;
grant select,insert,update,delete on public.encasa_groups, public.encasa_drafts to service_role;
create index if not exists encasa_drafts_gid_idx on public.encasa_drafts(gid);
create index if not exists encasa_drafts_user_idx on public.encasa_drafts(user_id);
