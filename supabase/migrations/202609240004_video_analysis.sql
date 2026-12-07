create table if not exists public.bookmark_pilot_video_analysis (
  bookmark_id text primary key
    references public.bookmark_pilot_bookmarks(id) on delete cascade,
  media_key text not null,
  media_type text not null check (media_type = 'video'),
  duration_ms bigint,
  preview_url text,
  video_content_hash text not null,
  status text not null default 'pending'
    check (status in ('pending','processing','complete','failed','unavailable')),
  attempt_count integer not null default 0,
  worker_id text,
  lease_expires_at timestamptz,
  last_error text,
  summary_zh_hant text,
  key_points jsonb not null default '[]'::jsonb,
  visual_highlights jsonb not null default '[]'::jsonb,
  spoken_highlights jsonb not null default '[]'::jsonb,
  why_useful text,
  relevant_projects text[] not null default '{}',
  confidence real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  transcript_source text check (
    transcript_source is null or transcript_source in ('native_captions','whisper','none')
  ),
  analysis_limitations text,
  analysis_model text,
  frame_count integer,
  analyzed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bookmark_pilot_video_analysis_queue_idx
  on public.bookmark_pilot_video_analysis (status, lease_expires_at, created_at);

alter table public.bookmark_pilot_video_analysis enable row level security;
revoke all on public.bookmark_pilot_video_analysis from anon, authenticated;

-- Atomically lease the oldest claimable video job to one worker. SKIP LOCKED
-- lets concurrent workers claim different rows instead of blocking or
-- double-claiming; expired processing leases (or a processing row with no lease)
-- become claimable again.
create or replace function public.bookmark_pilot_claim_video_analysis(
  p_worker_id text,
  p_lease_seconds integer default 1800
)
returns setof public.bookmark_pilot_video_analysis
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_worker_id is null or length(p_worker_id) = 0 then
    raise exception 'worker-id-required';
  end if;

  return query
  with next_job as (
    select c.bookmark_id
    from public.bookmark_pilot_video_analysis c
    where c.status = 'pending'
       or (c.status = 'processing'
           and (c.lease_expires_at is null or c.lease_expires_at <= now()))
    order by c.created_at asc, c.bookmark_id asc
    limit 1
    for update skip locked
  )
  update public.bookmark_pilot_video_analysis v
  set status = 'processing',
      worker_id = p_worker_id,
      lease_expires_at = now()
        + make_interval(secs => greatest(60, coalesce(p_lease_seconds, 1800))),
      attempt_count = v.attempt_count + 1,
      last_error = null,
      updated_at = now()
  from next_job
  where v.bookmark_id = next_job.bookmark_id
  returning v.*;
end;
$$;

revoke all on function public.bookmark_pilot_claim_video_analysis(text, integer)
  from public, anon, authenticated;
grant execute on function public.bookmark_pilot_claim_video_analysis(text, integer)
  to service_role;
