-- Local rollout candidate. X owner identity is enforced at the private store boundary.
-- Browser roles have no grants/policies; service_role is confined to the existing store function.
create table public.bookmark_pilot_agent_threads (
  id uuid primary key, owner_id text not null, title text not null check (length(title) <= 180),
  metadata jsonb not null default '{}', created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), archived_at timestamptz,
  unique (id, owner_id)
);
create table public.bookmark_pilot_agent_runs (
  id uuid primary key, owner_id text not null, thread_id uuid not null,
  request_id uuid not null, request_hash text not null,
  status text not null default 'queued' check (status in ('queued','running','completed','needs_approval','unavailable','failed','cancelled')),
  trace_id text not null unique check (trace_id ~ '^ax_[a-f0-9]{32}$'),
  workload text, provider text, model text, started_at timestamptz, finished_at timestamptz,
  cancelled_at timestamptz, error_code text, safe_summary jsonb not null default '{}',
  created_at timestamptz not null default now(), unique (owner_id, request_id), unique (id, owner_id),
  foreign key (thread_id, owner_id) references public.bookmark_pilot_agent_threads(id, owner_id)
);
create unique index bookmark_pilot_agent_one_active_thread on public.bookmark_pilot_agent_runs (thread_id)
  where status in ('queued','running');
create table public.bookmark_pilot_agent_messages (
  id uuid primary key default gen_random_uuid(), owner_id text not null, thread_id uuid not null, run_id uuid not null,
  role text not null check (role in ('user','assistant')), body jsonb not null,
  modality text not null default 'text' check (modality = 'text'), created_at timestamptz not null default now(),
  unique (run_id, role), foreign key (thread_id, owner_id) references public.bookmark_pilot_agent_threads(id, owner_id),
  foreign key (run_id, owner_id) references public.bookmark_pilot_agent_runs(id, owner_id),
  check (octet_length(body::text) <= 80000)
);
create table public.bookmark_pilot_agent_events (
  id uuid primary key default gen_random_uuid(), owner_id text not null, run_id uuid not null,
  seq integer not null, event_type text not null, payload jsonb not null default '{}',
  operation_key text unique, input_hash text, operation_state text check (operation_state in ('reserved','verified','unknown')),
  created_at timestamptz not null default now(), unique (run_id, seq),
  foreign key (run_id, owner_id) references public.bookmark_pilot_agent_runs(id, owner_id),
  check (octet_length(payload::text) <= 16000)
);
create index bookmark_pilot_agent_threads_owner_updated on public.bookmark_pilot_agent_threads (owner_id, updated_at desc);
create index bookmark_pilot_agent_runs_thread on public.bookmark_pilot_agent_runs (thread_id, owner_id, created_at desc);
create index bookmark_pilot_agent_messages_thread on public.bookmark_pilot_agent_messages (thread_id, owner_id, created_at desc);
create index bookmark_pilot_agent_messages_run_owner on public.bookmark_pilot_agent_messages (run_id, owner_id);
create index bookmark_pilot_agent_events_run_owner on public.bookmark_pilot_agent_events (run_id, owner_id);
create index bookmark_pilot_agent_messages_owner on public.bookmark_pilot_agent_messages (owner_id);
create index bookmark_pilot_agent_events_owner on public.bookmark_pilot_agent_events (owner_id);

alter table public.bookmark_pilot_agent_threads enable row level security;
alter table public.bookmark_pilot_agent_runs enable row level security;
alter table public.bookmark_pilot_agent_messages enable row level security;
alter table public.bookmark_pilot_agent_events enable row level security;
revoke all on table public.bookmark_pilot_agent_threads, public.bookmark_pilot_agent_runs,
  public.bookmark_pilot_agent_messages, public.bookmark_pilot_agent_events from public, anon, authenticated;
grant select, insert, update on table public.bookmark_pilot_agent_threads, public.bookmark_pilot_agent_runs,
  public.bookmark_pilot_agent_messages, public.bookmark_pilot_agent_events to service_role;
create policy agent_threads_private_store on public.bookmark_pilot_agent_threads to service_role using (true) with check (true);
create policy agent_runs_private_store on public.bookmark_pilot_agent_runs to service_role using (true) with check (true);
create policy agent_messages_private_store on public.bookmark_pilot_agent_messages to service_role using (true) with check (true);
create policy agent_events_private_store on public.bookmark_pilot_agent_events to service_role using (true) with check (true);
