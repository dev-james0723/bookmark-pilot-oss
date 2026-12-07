-- Bookmark Pilot: owner-controlled X polling with explicit financial safeguards.
-- Default OFF. Existing X accounts, saved posts, OAuth tokens and sync history
-- remain untouched. Only the service role can execute the policy RPC.
BEGIN;

CREATE TABLE IF NOT EXISTS public.bookmark_pilot_x_monitoring_control (
  id text PRIMARY KEY DEFAULT 'owner' CHECK (id='owner'),
  enabled boolean NOT NULL DEFAULT false,
  owner_attested_console_spend_limit_usd numeric(8,2),
  owner_attested_auto_recharge_off boolean NOT NULL DEFAULT false,
  owner_approved_at timestamptz,
  min_interval_minutes integer NOT NULL DEFAULT 5 CHECK(min_interval_minutes BETWEEN 5 AND 1440),
  daily_request_cap integer NOT NULL DEFAULT 576 CHECK(daily_request_cap BETWEEN 1 AND 600),
  max_pages_per_account integer NOT NULL DEFAULT 1 CHECK(max_pages_per_account BETWEEN 1 AND 3),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.bookmark_pilot_x_monitoring_control(id,enabled)
VALUES('owner',false) ON CONFLICT(id) DO NOTHING;

ALTER TABLE public.bookmark_pilot_x_monitoring_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bookmark_pilot_x_monitoring_control FROM anon,authenticated;

CREATE OR REPLACE FUNCTION public.bookmark_pilot_update_x_monitoring_control(
 p_owner_id text,
 p_enable boolean,
 p_spend_limit_usd numeric,
 p_auto_recharge_off boolean,
 p_min_interval_minutes integer DEFAULT 5,
 p_daily_request_cap integer DEFAULT 576
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.bookmark_pilot_x_connection
    WHERE id='owner' AND user_id=p_owner_id
  ) THEN RETURN false; END IF;
  IF p_min_interval_minutes NOT BETWEEN 5 AND 1440 OR
     p_daily_request_cap NOT BETWEEN 1 AND 600 THEN
    RETURN false;
  END IF;
  IF p_enable AND (
    p_spend_limit_usd IS NULL OR
    p_spend_limit_usd NOT BETWEEN 1 AND 10 OR
    p_auto_recharge_off IS DISTINCT FROM true
  ) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(648421,22028);
  INSERT INTO public.bookmark_pilot_x_monitoring_control(
    id,enabled,owner_attested_console_spend_limit_usd,
    owner_attested_auto_recharge_off,owner_approved_at,
    min_interval_minutes,daily_request_cap,max_pages_per_account,updated_at
  ) VALUES (
    'owner',p_enable,CASE WHEN p_enable THEN p_spend_limit_usd ELSE NULL END,
    CASE WHEN p_enable THEN p_auto_recharge_off ELSE false END,
    CASE WHEN p_enable THEN now() ELSE NULL END,
    p_min_interval_minutes,p_daily_request_cap,1,now()
  ) ON CONFLICT(id) DO UPDATE SET
    enabled=EXCLUDED.enabled,
    owner_attested_console_spend_limit_usd=EXCLUDED.owner_attested_console_spend_limit_usd,
    owner_attested_auto_recharge_off=EXCLUDED.owner_attested_auto_recharge_off,
    owner_approved_at=EXCLUDED.owner_approved_at,
    min_interval_minutes=EXCLUDED.min_interval_minutes,
    daily_request_cap=EXCLUDED.daily_request_cap,
    max_pages_per_account=1,
    updated_at=now();
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.bookmark_pilot_update_x_monitoring_control(
 text,boolean,numeric,boolean,integer,integer
) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_update_x_monitoring_control(
 text,boolean,numeric,boolean,integer,integer
) TO service_role;
COMMIT;