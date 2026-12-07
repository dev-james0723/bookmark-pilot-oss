-- Multi-X bookmark ingestion: additive migration. The old owner tables remain intact.
-- Apply only with approved production schema change and proper backup.
BEGIN;

CREATE TABLE IF NOT EXISTS public.bookmark_pilot_x_accounts (
  user_id text PRIMARY KEY CHECK (user_id ~ '^[0-9]{1,25}$'),
  username text NOT NULL,
  token_envelope text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  linked_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bookmark_pilot_x_account_sync (
  user_id text PRIMARY KEY REFERENCES public.bookmark_pilot_x_accounts(user_id),
  cursor text,
  bootstrap_complete boolean NOT NULL DEFAULT false,
  last_started_at timestamptz,
  last_completed_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  synced_count integer NOT NULL DEFAULT 0 CHECK (synced_count >= 0),
  next_eligible_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.bookmark_pilot_x_account_saves (
  user_id text NOT NULL REFERENCES public.bookmark_pilot_x_accounts(user_id),
  bookmark_id text NOT NULL REFERENCES public.bookmark_pilot_bookmarks(id),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,bookmark_id)
);

CREATE TABLE IF NOT EXISTS public.bookmark_pilot_x_account_leases (
  user_id text PRIMARY KEY REFERENCES public.bookmark_pilot_x_accounts(user_id),
  lease_token uuid NOT NULL,
  lease_expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.bookmark_pilot_x_request_budget (
  request_date date PRIMARY KEY DEFAULT (now() at time zone 'UTC')::date,
  count integer NOT NULL DEFAULT 0 CHECK(count >= 0)
);

-- Backfill original X owner without decrypting or moving token material outside Supabase.
INSERT INTO public.bookmark_pilot_x_accounts(user_id,username,token_envelope,updated_at)
SELECT user_id,username,token_envelope,updated_at
FROM public.bookmark_pilot_x_connection
WHERE id='owner' AND user_id ~ '^[0-9]{1,25}$'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.bookmark_pilot_x_account_sync(
  user_id,cursor,bootstrap_complete,last_started_at,last_completed_at,
  last_success_at,last_error,synced_count
)
SELECT c.user_id,s.cursor,s.bootstrap_complete,s.last_started_at,s.last_completed_at,
       s.last_success_at,s.last_error,s.synced_count
FROM public.bookmark_pilot_x_connection c
JOIN public.bookmark_pilot_sync_state s ON s.id='owner'
WHERE c.id='owner' AND c.user_id ~ '^[0-9]{1,25}$'
ON CONFLICT (user_id) DO NOTHING;

-- Protect all account connections and provenance from public browser access.
ALTER TABLE public.bookmark_pilot_x_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmark_pilot_x_account_sync ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmark_pilot_x_account_saves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmark_pilot_x_account_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmark_pilot_x_request_budget ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.bookmark_pilot_x_accounts FROM anon,authenticated;
REVOKE ALL ON public.bookmark_pilot_x_account_sync FROM anon,authenticated;
REVOKE ALL ON public.bookmark_pilot_x_account_saves FROM anon,authenticated;
REVOKE ALL ON public.bookmark_pilot_x_account_leases FROM anon,authenticated;
REVOKE ALL ON public.bookmark_pilot_x_request_budget FROM anon,authenticated;

-- Serializable account maximum, with old owner identity preserved.
CREATE OR REPLACE FUNCTION public.bookmark_pilot_save_x_account(
  p_user_id text, p_username text, p_envelope text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_count integer;
BEGIN
  IF p_user_id !~ '^[0-9]{1,25}$' OR length(p_username) NOT BETWEEN 1 AND 100
     OR length(p_envelope) NOT BETWEEN 32 AND 16000 THEN
    RAISE EXCEPTION 'X_ACCOUNT_INPUT_INVALID';
  END IF;
  PERFORM pg_advisory_xact_lock(648421, 22026);
  IF NOT EXISTS (SELECT 1 FROM public.bookmark_pilot_x_accounts WHERE user_id=p_user_id) THEN
    SELECT count(*) INTO v_count FROM public.bookmark_pilot_x_accounts;
    IF v_count>=2 THEN RETURN 'account_limit_reached'; END IF;
  END IF;
  INSERT INTO public.bookmark_pilot_x_accounts(user_id,username,token_envelope,updated_at)
  VALUES (p_user_id,p_username,p_envelope,now())
  ON CONFLICT(user_id) DO UPDATE
    SET username=EXCLUDED.username,token_envelope=EXCLUDED.token_envelope,
        enabled=true,updated_at=now();
  INSERT INTO public.bookmark_pilot_x_account_sync(user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN 'saved';
END $$;

-- Prevent concurrent scheduled/forced runs for the same X identity.
CREATE OR REPLACE FUNCTION public.bookmark_pilot_claim_x_lease(
  p_user_id text, p_lease_token uuid,p_seconds integer DEFAULT 180
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE row_count integer;
BEGIN
  IF p_seconds NOT BETWEEN 30 AND 600 THEN RETURN false; END IF;
  INSERT INTO public.bookmark_pilot_x_account_leases(user_id,lease_token,lease_expires_at)
  VALUES(p_user_id,p_lease_token,now()+make_interval(secs=>p_seconds))
  ON CONFLICT(user_id) DO UPDATE
      SET lease_token=EXCLUDED.lease_token, lease_expires_at=EXCLUDED.lease_expires_at
      WHERE public.bookmark_pilot_x_account_leases.lease_expires_at < now();
  GET DIAGNOSTICS row_count=ROW_COUNT;
  RETURN row_count=1;
END $$;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_release_x_lease(
  p_user_id text,p_lease_token uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE row_count integer;
BEGIN
  DELETE FROM public.bookmark_pilot_x_account_leases
  WHERE user_id=p_user_id AND lease_token=p_lease_token;
  GET DIAGNOSTICS row_count=ROW_COUNT;
  RETURN row_count=1;
END $$;

-- Calls to X are budgeted atomically. This is a request cap, NOT a USD guarantee.
CREATE OR REPLACE FUNCTION public.bookmark_pilot_take_x_request_budget(
  p_daily_cap integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE current_count integer;
BEGIN
  IF p_daily_cap<1 OR p_daily_cap>600 THEN RETURN false; END IF;
  INSERT INTO public.bookmark_pilot_x_request_budget(request_date,count)
  VALUES((now() at time zone 'UTC')::date,1)
  ON CONFLICT(request_date) DO UPDATE SET count=public.bookmark_pilot_x_request_budget.count+1
  WHERE public.bookmark_pilot_x_request_budget.count<p_daily_cap
  RETURNING count INTO current_count;
  RETURN current_count IS NOT NULL;
END $$;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_record_x_account_saves(
  p_user_id text,p_ids text[]
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_changed integer;
BEGIN
  IF array_length(p_ids,1)>100 THEN RAISE EXCEPTION 'X_SAVES_BATCH_TOO_LARGE'; END IF;
  INSERT INTO public.bookmark_pilot_x_account_saves(user_id,bookmark_id)
  SELECT p_user_id, item FROM unnest(coalesce(p_ids,'{}'::text[])) item
  WHERE item ~ '^[0-9]{1,25}$'
  ON CONFLICT(user_id,bookmark_id) DO UPDATE SET last_seen_at=now();
  GET DIAGNOSTICS v_changed=ROW_COUNT;
  RETURN v_changed;
END $$;

REVOKE ALL ON FUNCTION public.bookmark_pilot_save_x_account(text,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bookmark_pilot_claim_x_lease(text,uuid,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bookmark_pilot_release_x_lease(text,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bookmark_pilot_take_x_request_budget(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bookmark_pilot_record_x_account_saves(text,text[]) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.bookmark_pilot_save_x_account(text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_claim_x_lease(text,uuid,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_release_x_lease(text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_take_x_request_budget(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_record_x_account_saves(text,text[]) TO service_role;

-- One-owner, narrow read/wake bridge token. The original X OAuth and
-- Supabase project-wide service key NEVER leave Bookmark Pilot.
CREATE TABLE IF NOT EXISTS public.bookmark_pilot_social_bridge_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  owner_user_id text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('read','read_wake')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS bookmark_pilot_social_bridge_tokens_owner_idx
ON public.bookmark_pilot_social_bridge_tokens (owner_user_id,expires_at);

ALTER TABLE public.bookmark_pilot_social_bridge_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bookmark_pilot_social_bridge_tokens FROM anon,authenticated;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_issue_social_token(
  p_owner_id text,p_hash text,p_scope text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n integer;
BEGIN
  IF p_hash !~ '^[a-f0-9]{64}$' OR p_scope NOT IN ('read','read_wake') THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.bookmark_pilot_x_connection
                WHERE id='owner' AND user_id=p_owner_id) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(648421,22027);
  SELECT count(*) INTO n FROM public.bookmark_pilot_social_bridge_tokens
    WHERE owner_user_id=p_owner_id AND revoked_at IS NULL AND expires_at>now();
  IF n>=3 THEN RETURN false; END IF;
  INSERT INTO public.bookmark_pilot_social_bridge_tokens(
    token_hash,owner_user_id,scope,expires_at
  ) VALUES(p_hash,p_owner_id,p_scope,now()+interval '60 days');
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_verify_social_token(p_hash text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s text;
BEGIN
  SELECT scope INTO s FROM public.bookmark_pilot_social_bridge_tokens
  WHERE token_hash=p_hash AND revoked_at IS NULL AND expires_at>now();
  RETURN s;
END $$;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_revoke_social_token(
  p_owner_id text,p_hash text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n integer;
BEGIN
  UPDATE public.bookmark_pilot_social_bridge_tokens SET revoked_at=now()
  WHERE token_hash=p_hash AND owner_user_id=p_owner_id AND revoked_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n=1;
END $$;

-- Emergency owner action: revoke every active Mac bridge token without
-- touching any X OAuth connection, saved Post, research or agent task.
CREATE OR REPLACE FUNCTION public.bookmark_pilot_revoke_all_social_tokens(
  p_owner_id text
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n integer;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.bookmark_pilot_x_connection
                WHERE id='owner' AND user_id=p_owner_id) THEN RETURN 0; END IF;
  UPDATE public.bookmark_pilot_social_bridge_tokens SET revoked_at=now()
  WHERE owner_user_id=p_owner_id AND revoked_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.bookmark_pilot_issue_social_token(text,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.bookmark_pilot_verify_social_token(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.bookmark_pilot_revoke_social_token(text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.bookmark_pilot_revoke_all_social_tokens(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_issue_social_token(text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_verify_social_token(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_revoke_social_token(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_revoke_all_social_tokens(text) TO service_role;

COMMIT;
