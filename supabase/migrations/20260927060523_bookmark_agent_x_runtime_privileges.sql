-- Supabase default privileges grant ALL to service_role on newly created tables.
-- Explicitly narrow the runtime store to its declared read/insert/update operations.
revoke all on table public.bookmark_pilot_agent_threads, public.bookmark_pilot_agent_runs,
  public.bookmark_pilot_agent_messages, public.bookmark_pilot_agent_events from service_role;
grant select, insert, update on table public.bookmark_pilot_agent_threads, public.bookmark_pilot_agent_runs,
  public.bookmark_pilot_agent_messages, public.bookmark_pilot_agent_events to service_role;
