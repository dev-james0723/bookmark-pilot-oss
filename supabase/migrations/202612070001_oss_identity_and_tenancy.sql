-- Additive Open Source Identity, Workspace, Provider Account & Decoupled Instagram Grants Migration
-- Preserves all legacy bookmark_pilot_x_connection records for zero-downtime private overlay compatibility.
-- Enables standalone (no social accounts), X-only, Instagram-only, dual-platform, and multi-tenant operation.

begin;

create table if not exists public.bp_installations (
  id text primary key check (id ~ '^ins_[a-z0-9]{16,40}$'),
  auth_mode text not null default 'local' check (auth_mode in ('local', 'x_oauth', 'multi_user')),
  multi_user_enabled boolean not null default false,
  display_name text not null default 'Personal Library',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bp_users (
  id text primary key check (id ~ '^[a-zA-Z0-9_-]{3,80}$'),
  handle text not null unique check (handle ~ '^[a-zA-Z0-9_.-]{1,64}$'),
  display_name text not null check (length(trim(display_name)) between 1 and 64),
  auth_method text not null default 'local' check (auth_method in ('local', 'x_oauth', 'oidc')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bp_workspaces (
  id text primary key check (id ~ '^ws_[a-zA-Z0-9_-]{4,64}$'),
  name text not null check (length(trim(name)) between 1 and 80),
  owner_user_id text not null references public.bp_users(id) on delete restrict,
  isolation_mode text not null default 'single_user' check (isolation_mode in ('single_user', 'multi_tenant')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bp_workspace_members (
  workspace_id text not null references public.bp_workspaces(id) on delete cascade,
  user_id text not null references public.bp_users(id) on delete cascade,
  role text not null check (role in ('owner', 'member', 'viewer')),
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.bp_provider_accounts (
  id text primary key check (id ~ '^acct_[a-z0-9]{16,40}$'),
  workspace_id text not null references public.bp_workspaces(id) on delete cascade,
  user_id text not null references public.bp_users(id) on delete cascade,
  provider text not null check (provider in ('x', 'instagram', 'threads', 'web', 'local')),
  external_account_id text not null check (length(trim(external_account_id)) between 1 and 120),
  handle text not null default '',
  status text not null default 'connected' check (status in ('connected', 'disconnected', 'revoked', 'challenge_paused')),
  encrypted_credentials text,
  sync_cursor text,
  last_success_at timestamptz,
  last_error text,
  connected_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (workspace_id, provider, external_account_id)
);

-- Decoupled Instagram source grants: keyed by (workspace_id, account), NOT coupled to bookmark_pilot_x_connection.
create table if not exists public.bp_instagram_source_grants_v2 (
  id text primary key check (id ~ '^grant_[a-z0-9]{16,40}$'),
  workspace_id text not null references public.bp_workspaces(id) on delete cascade,
  owner_user_id text not null references public.bp_users(id) on delete cascade,
  account text not null check (account ~ '^[a-z0-9_.]{1,30}$'),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  source_method text not null default 'instagrapi_local' check (source_method in ('meta_export', 'share_capture', 'instagram_graph_api', 'instagrapi_local')),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '90 days'),
  revoked_at timestamptz,
  last_received_at timestamptz,
  last_saved_revision bigint,
  unique (workspace_id, account)
);

-- Enable Row Level Security and revoke public/anon access on all tenant tables.
alter table public.bp_installations enable row level security;
alter table public.bp_users enable row level security;
alter table public.bp_workspaces enable row level security;
alter table public.bp_workspace_members enable row level security;
alter table public.bp_provider_accounts enable row level security;
alter table public.bp_instagram_source_grants_v2 enable row level security;

revoke all on public.bp_installations, public.bp_users, public.bp_workspaces,
  public.bp_workspace_members, public.bp_provider_accounts, public.bp_instagram_source_grants_v2
  from public, anon, authenticated;

grant select, insert, update, delete on public.bp_installations, public.bp_users, public.bp_workspaces,
  public.bp_workspace_members, public.bp_provider_accounts, public.bp_instagram_source_grants_v2
  to service_role;

-- Tenant-scoped RLS policies for authenticated JWT sessions when multi-user mode is enabled
create policy bp_workspace_members_self_read on public.bp_workspace_members
  for select using (
    user_id = current_setting('app.current_user_id', true)
  );

create policy bp_workspaces_member_read on public.bp_workspaces
  for select using (
    exists (
      select 1 from public.bp_workspace_members m
      where m.workspace_id = bp_workspaces.id and m.user_id = current_setting('app.current_user_id', true)
    )
  );

create policy bp_provider_accounts_read on public.bp_provider_accounts
  for select using (
    exists (
      select 1 from public.bp_workspace_members m
      where m.workspace_id = bp_provider_accounts.workspace_id
        and m.user_id = current_setting('app.current_user_id', true)
        and (m.role = 'owner' or bp_provider_accounts.user_id = current_setting('app.current_user_id', true))
    )
  );

create policy bp_provider_accounts_write on public.bp_provider_accounts
  for all using (
    exists (
      select 1 from public.bp_workspace_members m
      where m.workspace_id = bp_provider_accounts.workspace_id
        and m.user_id = current_setting('app.current_user_id', true)
        and (m.role = 'owner' or (m.role = 'member' and bp_provider_accounts.user_id = current_setting('app.current_user_id', true)))
    )
  ) with check (
    exists (
      select 1 from public.bp_workspace_members m
      where m.workspace_id = bp_provider_accounts.workspace_id
        and m.user_id = current_setting('app.current_user_id', true)
        and (m.role = 'owner' or (m.role = 'member' and bp_provider_accounts.user_id = current_setting('app.current_user_id', true)))
    )
  );

create policy bp_instagram_grants_v2_owner_isolation on public.bp_instagram_source_grants_v2
  for all using (
    owner_user_id = current_setting('app.current_user_id', true)
    and exists (
      select 1 from public.bp_workspace_members m
      where m.workspace_id = bp_instagram_source_grants_v2.workspace_id
        and m.user_id = current_setting('app.current_user_id', true)
        and m.role = 'owner'
    )
  ) with check (
    owner_user_id = current_setting('app.current_user_id', true)
    and exists (
      select 1 from public.bp_workspace_members m
      where m.workspace_id = bp_instagram_source_grants_v2.workspace_id
        and m.user_id = current_setting('app.current_user_id', true)
        and m.role = 'owner'
    )
  );

commit;
