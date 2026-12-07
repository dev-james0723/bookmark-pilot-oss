-- Private owner-authorized rollback evidence. No plaintext X OAuth is exported.
-- The original Bookmark Pilot posts/connection were already saved by the
-- protected production snapshot migration dated November 23, 2026.
BEGIN;
CREATE SCHEMA IF NOT EXISTS bookmark_pilot_release_backup;
REVOKE ALL ON SCHEMA bookmark_pilot_release_backup FROM PUBLIC,anon,authenticated;
CREATE TABLE IF NOT EXISTS bookmark_pilot_release_backup.x_accounts_pre_owner_monitoring_20261123
AS SELECT * FROM public.bookmark_pilot_x_accounts;
CREATE TABLE IF NOT EXISTS bookmark_pilot_release_backup.x_account_sync_pre_owner_monitoring_20261123
AS SELECT * FROM public.bookmark_pilot_x_account_sync;
CREATE TABLE IF NOT EXISTS bookmark_pilot_release_backup.social_feed_grants_pre_owner_monitoring_20261123
AS SELECT * FROM public.bookmark_pilot_social_bridge_tokens;
REVOKE ALL ON ALL TABLES IN SCHEMA bookmark_pilot_release_backup FROM PUBLIC,anon,authenticated;
COMMIT;
