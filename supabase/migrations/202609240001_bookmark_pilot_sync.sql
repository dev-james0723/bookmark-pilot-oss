create table if not exists public.bookmark_pilot_x_connection (
  id text primary key,
  user_id text not null,
  username text not null,
  token_envelope text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.bookmark_pilot_sync_state (
  id text primary key,
  cursor text,
  bootstrap_complete boolean not null default false,
  last_started_at timestamptz,
  last_completed_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  synced_count integer not null default 0
);

create table if not exists public.bookmark_pilot_bookmarks (
  id text primary key,
  source_url text not null,
  author text not null default '',
  title text not null default '',
  text text not null default '',
  topics text[] not null default '{}',
  projects text[] not null default '{}',
  reading_state text not null default 'unread',
  notes text not null default '',
  manual_classification boolean not null default false,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  published_at timestamptz,
  coverage text not null default 'post-only',
  content_hash text not null,
  raw_links jsonb not null default '[]'::jsonb,
  analysis_status text not null default 'pending'
);

create index if not exists bookmark_pilot_bookmarks_first_seen_idx
  on public.bookmark_pilot_bookmarks (first_seen_at desc);

create index if not exists bookmark_pilot_bookmarks_published_idx
  on public.bookmark_pilot_bookmarks (published_at desc);

alter table public.bookmark_pilot_x_connection enable row level security;
alter table public.bookmark_pilot_sync_state enable row level security;
alter table public.bookmark_pilot_bookmarks enable row level security;

revoke all on public.bookmark_pilot_x_connection from anon, authenticated;
revoke all on public.bookmark_pilot_sync_state from anon, authenticated;
revoke all on public.bookmark_pilot_bookmarks from anon, authenticated;
