-- Jeevan — sync the remaining on-device data to the cloud
-- Run this in: Supabase Dashboard → SQL Editor → New query → paste and run
-- Safe to run more than once.
--
-- Adds tables for data that previously stayed on one device only, so signing
-- in on a new phone (or the simulator) restores it: weekly/monthly wraps,
-- progress photos, achievements, and the AI coach's chat and memory.
-- Same shape as 001: full local record in `data`, RLS per user.

-- ─── weekly_reviews ───
CREATE TABLE IF NOT EXISTS public.weekly_reviews (
  id         text        NOT NULL,
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  data       jsonb       NOT NULL,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE public.weekly_reviews ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users own their weekly_reviews" ON public.weekly_reviews;
CREATE POLICY "Users own their weekly_reviews"
  ON public.weekly_reviews FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS weekly_reviews_updated_at_idx ON public.weekly_reviews(updated_at);

-- ─── monthly_reviews ───
CREATE TABLE IF NOT EXISTS public.monthly_reviews (
  id         text        NOT NULL,
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  data       jsonb       NOT NULL,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE public.monthly_reviews ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users own their monthly_reviews" ON public.monthly_reviews;
CREATE POLICY "Users own their monthly_reviews"
  ON public.monthly_reviews FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS monthly_reviews_updated_at_idx ON public.monthly_reviews(updated_at);

-- ─── progress_photos ───
CREATE TABLE IF NOT EXISTS public.progress_photos (
  id         text        NOT NULL,
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  data       jsonb       NOT NULL,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE public.progress_photos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users own their progress_photos" ON public.progress_photos;
CREATE POLICY "Users own their progress_photos"
  ON public.progress_photos FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS progress_photos_updated_at_idx ON public.progress_photos(updated_at);

-- ─── achievements ───
CREATE TABLE IF NOT EXISTS public.achievements (
  id         text        NOT NULL,
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  data       jsonb       NOT NULL,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE public.achievements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users own their achievements" ON public.achievements;
CREATE POLICY "Users own their achievements"
  ON public.achievements FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS achievements_updated_at_idx ON public.achievements(updated_at);

-- ─── coach_chat ───
CREATE TABLE IF NOT EXISTS public.coach_chat (
  id         text        NOT NULL,
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  data       jsonb       NOT NULL,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE public.coach_chat ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users own their coach_chat" ON public.coach_chat;
CREATE POLICY "Users own their coach_chat"
  ON public.coach_chat FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS coach_chat_updated_at_idx ON public.coach_chat(updated_at);

-- ─── coach_memory ───
CREATE TABLE IF NOT EXISTS public.coach_memory (
  id         text        NOT NULL,
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  data       jsonb       NOT NULL,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE public.coach_memory ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users own their coach_memory" ON public.coach_memory;
CREATE POLICY "Users own their coach_memory"
  ON public.coach_memory FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS coach_memory_updated_at_idx ON public.coach_memory(updated_at);

