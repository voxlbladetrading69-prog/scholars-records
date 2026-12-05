-- Scholars Records: announcements become alumni news posts (added December 6).
-- A post has a type (news, event, opportunity, office notice), an optional summary, event details, a link and a
-- cover photo, and can be shown on the public site. Run after 013_staff_mfa_email.sql. Safe to run more than once.

ALTER TABLE public.announcements
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'news',
  ADD COLUMN IF NOT EXISTS summary text,
  ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS event_starts_at timestamptz,
  ADD COLUMN IF NOT EXISTS event_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS event_location text,
  ADD COLUMN IF NOT EXISTS link_url text,
  ADD COLUMN IF NOT EXISTS link_label text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_kind_valid') THEN
    ALTER TABLE public.announcements ADD CONSTRAINT announcements_kind_valid CHECK (kind IN ('news', 'event', 'opportunity', 'office_notice'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_summary_length') THEN
    ALTER TABLE public.announcements ADD CONSTRAINT announcements_summary_length CHECK (summary IS NULL OR char_length(summary) <= 300);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_event_valid') THEN
    ALTER TABLE public.announcements ADD CONSTRAINT announcements_event_valid CHECK (event_ends_at IS NULL OR (event_starts_at IS NOT NULL AND event_ends_at >= event_starts_at));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_location_length') THEN
    ALTER TABLE public.announcements ADD CONSTRAINT announcements_location_length CHECK (event_location IS NULL OR char_length(event_location) <= 200);
  END IF;
  -- Links must be http(s), so a post can never carry a javascript: or data: link.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_link_valid') THEN
    ALTER TABLE public.announcements ADD CONSTRAINT announcements_link_valid CHECK (link_url IS NULL OR (link_url ~* '^https?://' AND char_length(link_url) <= 500));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_link_label_length') THEN
    ALTER TABLE public.announcements ADD CONSTRAINT announcements_link_label_length CHECK (link_label IS NULL OR char_length(link_label) <= 60);
  END IF;
  -- Articles can be longer than the first announcements (5,000 characters).
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_body_check') THEN
    ALTER TABLE public.announcements DROP CONSTRAINT announcements_body_check;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_body_length') THEN
    ALTER TABLE public.announcements ADD CONSTRAINT announcements_body_length CHECK (char_length(body) BETWEEN 1 AND 20000);
  END IF;
END $$;

-- Cover photos are small (resized in the browser before upload) and stored in the database, so they work locally
-- and on Vercel without a public Storage bucket. One cover per post; it goes when the post is deleted.
CREATE TABLE IF NOT EXISTS public.announcement_covers (
  announcement_id uuid PRIMARY KEY REFERENCES public.announcements(id) ON DELETE CASCADE,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 1048576),
  alt_text text NOT NULL CHECK (char_length(alt_text) BETWEEN 1 AND 200),
  uploaded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS announcements_public_feed_idx ON public.announcements (is_public, status, pinned DESC, published_at DESC);

ALTER TABLE public.announcement_covers ENABLE ROW LEVEL SECURITY;

-- Belt and braces with 010: Supabase's Data API roles get nothing on the new table (skipped where they don't exist).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.announcement_covers FROM anon, authenticated;
  END IF;
END $$;

-- As in earlier phases, no browser policies are added: only the Express server reads and writes these tables.
