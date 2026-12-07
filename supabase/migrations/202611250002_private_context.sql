-- Maintain one latest revision per stored post. A reader catching up sees its latest projection.
CREATE SEQUENCE public.bookmark_pilot_context_seq AS bigint;
CREATE TABLE public.bookmark_pilot_context_revisions (
  bookmark_id text PRIMARY KEY REFERENCES public.bookmark_pilot_bookmarks(id) ON UPDATE CASCADE ON DELETE CASCADE,
  revision bigint NOT NULL UNIQUE
);
ALTER TABLE public.bookmark_pilot_context_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bookmark_pilot_context_revisions,public.bookmark_pilot_context_seq FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.bookmark_pilot_lock_context_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  -- Take this lock before row locks and retain it through commit, including multi-row writes.
  PERFORM pg_advisory_xact_lock(648421,25002);
  RETURN NULL;
END $$;
CREATE FUNCTION public.bookmark_pilot_mark_context() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  INSERT INTO bookmark_pilot_context_revisions(bookmark_id,revision)
    VALUES(NEW.id,nextval('public.bookmark_pilot_context_seq'))
    ON CONFLICT(bookmark_id) DO UPDATE SET revision=excluded.revision;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.bookmark_pilot_lock_context_write(),public.bookmark_pilot_mark_context() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER bookmark_pilot_context_write_lock BEFORE INSERT OR DELETE OR UPDATE OF id,source_url,title,text,primary_category,ai_title,ai_summary,ai_tags,first_seen_at,last_seen_at,raw_links
  ON public.bookmark_pilot_bookmarks FOR EACH STATEMENT EXECUTE FUNCTION public.bookmark_pilot_lock_context_write();
CREATE TRIGGER bookmark_pilot_context_insert AFTER INSERT ON public.bookmark_pilot_bookmarks
  FOR EACH ROW EXECUTE FUNCTION public.bookmark_pilot_mark_context();
CREATE TRIGGER bookmark_pilot_context_update AFTER UPDATE OF id,source_url,title,text,primary_category,ai_title,ai_summary,ai_tags,first_seen_at,last_seen_at,raw_links
  ON public.bookmark_pilot_bookmarks FOR EACH ROW WHEN ((OLD.id,OLD.source_url,OLD.title,OLD.text,OLD.primary_category,OLD.ai_title,OLD.ai_summary,OLD.ai_tags,OLD.first_seen_at,OLD.last_seen_at,OLD.raw_links) IS DISTINCT FROM (NEW.id,NEW.source_url,NEW.title,NEW.text,NEW.primary_category,NEW.ai_title,NEW.ai_summary,NEW.ai_tags,NEW.first_seen_at,NEW.last_seen_at,NEW.raw_links))
  EXECUTE FUNCTION public.bookmark_pilot_mark_context();

-- Migration and trigger installation share one transaction. Backfill only the private index.
INSERT INTO public.bookmark_pilot_context_revisions(bookmark_id,revision)
  SELECT id,nextval('public.bookmark_pilot_context_seq') FROM public.bookmark_pilot_bookmarks;

CREATE FUNCTION public.bookmark_pilot_read_context(p_hash text,p_after bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM bookmark_pilot_social_bridge_tokens t JOIN bookmark_pilot_x_connection o
      ON o.id='owner' AND o.user_id=t.owner_user_id WHERE t.token_hash=p_hash AND t.scope='context_read'
      AND t.revoked_at IS NULL AND t.expires_at>now()) THEN RETURN NULL; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY revision::bigint),'[]'::jsonb) FROM (
    SELECT rev.revision::text AS revision, b.id,source_url,left(title,220) title,left(text,12000) text,length(text)>12000 AS text_truncated,left(primary_category,220) primary_category,
      left(ai_title,220) ai_title,left(ai_summary,1000) ai_summary,ARRAY(SELECT left(tag,120) FROM unnest(ai_tags) tag LIMIT 10) ai_tags,first_seen_at,last_seen_at,
      (SELECT coalesce(jsonb_agg(link),'[]'::jsonb) FROM
        (SELECT jsonb_build_object('url',left(obj->>'url',2048)) link FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(raw_links)='array' THEN raw_links ELSE '[]'::jsonb END) obj LIMIT 20) links) raw_links
      FROM bookmark_pilot_context_revisions rev JOIN bookmark_pilot_bookmarks b ON b.id=rev.bookmark_id
      WHERE rev.revision>p_after ORDER BY rev.revision LIMIT 17
  ) page);
END $$;
REVOKE ALL ON FUNCTION public.bookmark_pilot_read_context(text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bookmark_pilot_read_context(text,bigint) TO service_role;
