-- Durable, untrusted observed clicks. Verification comes ONLY from official X reads
-- with per-account provenance and a fresh last_seen_at after the observation.
BEGIN;
CREATE TABLE IF NOT EXISTS public.bookmark_pilot_instant_events (
  post_id text PRIMARY KEY CHECK (post_id ~ '^[0-9]{1,25}$'),
  source text NOT NULL CHECK (source IN ('mac_browser','ios_share')),
  first_observed_at timestamptz NOT NULL DEFAULT now(),
  last_observed_at timestamptz NOT NULL DEFAULT now(),
  observations integer NOT NULL DEFAULT 1 CHECK (observations BETWEEN 1 AND 1000000)
);
CREATE INDEX IF NOT EXISTS bookmark_pilot_instant_events_observed_idx
  ON public.bookmark_pilot_instant_events(last_observed_at DESC);
ALTER TABLE public.bookmark_pilot_instant_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bookmark_pilot_instant_events FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_capture_x_event(
  p_post_id text,p_source text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF p_post_id IS NULL OR p_post_id !~ '^[0-9]{1,25}$' OR
     p_source NOT IN ('mac_browser','ios_share') THEN RETURN false; END IF;
  INSERT INTO public.bookmark_pilot_instant_events(post_id,source)
    VALUES(p_post_id,p_source)
  ON CONFLICT(post_id) DO UPDATE SET
    last_observed_at=now(),source=EXCLUDED.source,
    observations=LEAST(public.bookmark_pilot_instant_events.observations+1,1000000);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_list_verified_x_events(
 p_after timestamptz DEFAULT NULL,p_after_id text DEFAULT NULL,p_after_account text DEFAULT NULL,p_max integer DEFAULT 30
) RETURNS TABLE(post_id text,account_id text,verified_at timestamptz,source text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF p_max IS NULL OR p_max NOT BETWEEN 1 AND 50 OR
    (p_after IS NULL AND (p_after_id IS NOT NULL OR p_after_account IS NOT NULL)) OR
    (p_after IS NOT NULL AND (p_after_id IS NULL OR p_after_id !~ '^[0-9]{1,25}$' OR p_after_account IS NULL OR p_after_account !~ '^[0-9]{1,25}$'))
 THEN RAISE EXCEPTION 'INVALID_EVENT_CURSOR'; END IF;
 RETURN QUERY
 SELECT e.post_id,a.user_id,a.last_seen_at,e.source
 FROM public.bookmark_pilot_instant_events e
 JOIN public.bookmark_pilot_x_account_saves a
   ON a.bookmark_id=e.post_id AND a.last_seen_at>=e.last_observed_at
 WHERE p_after IS NULL OR (a.last_seen_at,e.post_id,a.user_id)>(p_after,p_after_id,p_after_account)
 ORDER BY a.last_seen_at,e.post_id,a.user_id LIMIT p_max;
END $$;
REVOKE ALL ON FUNCTION public.bookmark_pilot_capture_x_event(text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.bookmark_pilot_list_verified_x_events(timestamptz,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_capture_x_event(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_list_verified_x_events(timestamptz,text,text,integer) TO service_role;
COMMIT;
