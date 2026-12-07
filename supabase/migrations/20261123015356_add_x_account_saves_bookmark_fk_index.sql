-- Supporting foreign-key index for bookmark membership lookup and deletion.
CREATE INDEX IF NOT EXISTS bookmark_pilot_x_account_saves_bookmark_id_idx
  ON public.bookmark_pilot_x_account_saves(bookmark_id);
