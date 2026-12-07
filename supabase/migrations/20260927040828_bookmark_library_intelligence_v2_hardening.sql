alter function public.bookmark_pilot_parse_timestamp(text)
  set search_path = public, pg_catalog;

create index if not exists bookmark_pilot_actions_bookmark_idx
  on public.bookmark_pilot_actions(bookmark_id);

create index if not exists bookmark_pilot_daily_picks_bookmark_idx
  on public.bookmark_pilot_daily_picks(bookmark_id);

create index if not exists bookmark_pilot_decisions_bookmark_idx
  on public.bookmark_pilot_decisions(bookmark_id);
