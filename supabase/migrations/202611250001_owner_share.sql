ALTER TABLE public.bookmark_pilot_social_bridge_tokens
  DROP CONSTRAINT bookmark_pilot_social_bridge_tokens_scope_check,
  ADD CHECK (scope IN ('read','read_wake','share_execute','context_read')),
  ADD COLUMN grant_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_issue_social_token(p_owner_id text,p_hash text,p_scope text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n integer;
BEGIN
  IF p_hash !~ '^[a-f0-9]{64}$' OR p_scope NOT IN ('read','read_wake','share_execute','context_read') THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM bookmark_pilot_x_connection WHERE id='owner' AND user_id=p_owner_id) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(648421,22027);
  SELECT count(*) INTO n FROM bookmark_pilot_social_bridge_tokens
    WHERE owner_user_id=p_owner_id AND revoked_at IS NULL AND expires_at>now()
      AND (scope=p_scope OR (scope IN ('read','read_wake') AND p_scope IN ('read','read_wake')));
  IF n>=3 THEN RETURN false; END IF;
  INSERT INTO bookmark_pilot_social_bridge_tokens(token_hash,owner_user_id,scope,expires_at)
  VALUES(p_hash,p_owner_id,p_scope,now()+interval '60 days');
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.bookmark_pilot_issue_social_token(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_issue_social_token(text,text,text) TO service_role;

CREATE TABLE public.bookmark_pilot_share_actions (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE,
  post_id text NOT NULL CHECK(post_id ~ '^[0-9]{1,25}$'),
  grant_id uuid NOT NULL REFERENCES public.bookmark_pilot_social_bridge_tokens(grant_id),
  owner_user_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.bookmark_pilot_share_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bookmark_pilot_share_actions FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.bookmark_pilot_capture_share(p_hash text,p_event uuid,p_post text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE grant_row bookmark_pilot_social_bridge_tokens%ROWTYPE; previous bookmark_pilot_share_actions%ROWTYPE;
BEGIN
  SELECT t.* INTO grant_row FROM bookmark_pilot_social_bridge_tokens t
    JOIN bookmark_pilot_x_connection o ON o.id='owner' AND o.user_id=t.owner_user_id
    WHERE t.token_hash=p_hash AND t.scope='share_execute' AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()
    FOR SHARE OF t,o;
  IF NOT FOUND THEN RETURN 'denied'; END IF;
  -- Serialize sequence allocation through commit so polling cannot skip a later-committing insert.
  PERFORM pg_advisory_xact_lock(648421,25001);
  SELECT * INTO previous FROM bookmark_pilot_share_actions WHERE event_id=p_event;
  IF FOUND THEN
    IF previous.owner_user_id=grant_row.owner_user_id AND previous.post_id=p_post THEN RETURN 'replayed'; END IF;
    RETURN 'conflict';
  END IF;
  INSERT INTO bookmark_pilot_share_actions(event_id,post_id,grant_id,owner_user_id)
    VALUES(p_event,p_post,grant_row.grant_id,grant_row.owner_user_id);
  RETURN 'accepted';
END $$;

CREATE FUNCTION public.bookmark_pilot_list_shares(p_hash text,p_after bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE uid text;
BEGIN
  SELECT t.owner_user_id INTO uid FROM bookmark_pilot_social_bridge_tokens t
    JOIN bookmark_pilot_x_connection o ON o.id='owner' AND o.user_id=t.owner_user_id
    WHERE t.token_hash=p_hash AND t.scope='read_wake' AND t.revoked_at IS NULL AND t.expires_at>now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.seq::bigint),'[]'::jsonb) FROM (
    SELECT a.seq::text,event_id,post_id,grant_id,owner_user_id,received_at,
      (SELECT jsonb_build_object('id',b.id,'source_url','https://x.com/i/status/'||b.id,
        'title',left(b.title,220),'text',left(b.text,12000),'text_truncated',length(b.text)>12000,'summary',left(b.ai_summary,1000),
        'external_urls',(SELECT coalesce(jsonb_agg(left(ref->>'url',2048)),'[]'::jsonb) FROM
          (SELECT ref FROM jsonb_array_elements(CASE WHEN jsonb_typeof(b.raw_links)='array'
            THEN b.raw_links ELSE '[]'::jsonb END) ref WHERE ref->>'url' ~* '^https?://' LIMIT 20) refs))
        FROM bookmark_pilot_bookmarks b WHERE b.id=a.post_id) AS item
      FROM bookmark_pilot_share_actions a WHERE owner_user_id=uid AND a.seq>p_after ORDER BY a.seq LIMIT 9
  ) page);
END $$;
REVOKE ALL ON FUNCTION public.bookmark_pilot_capture_share(text,uuid,text),public.bookmark_pilot_list_shares(text,bigint)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_capture_share(text,uuid,text),public.bookmark_pilot_list_shares(text,bigint)
  TO service_role;
