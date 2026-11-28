-- Scholars Records Phase 4: announcements and office closure days (Final Draft, Sections 11 G and H, and 10.6).
-- Run after 006_phase3_file_requests.sql in the Supabase SQL Editor. Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 150),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  pinned boolean NOT NULL DEFAULT false,
  -- Only "all" for now; a defined audience may come later (Final Draft, Section 11 G).
  audience text NOT NULL DEFAULT 'all' CHECK (audience = 'all'),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  published_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.office_closure_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 150),
  details text,
  start_date date NOT NULL,
  end_date date NOT NULL,
  -- Full-day closures block Pickup Dates. Otherwise the office keeps reduced hours (open_time to close_time).
  full_day boolean NOT NULL DEFAULT true,
  open_time time,
  close_time time,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
  cancel_reason text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  published_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT closure_range_valid CHECK (end_date >= start_date),
  CONSTRAINT closure_hours_valid CHECK (full_day OR (open_time IS NOT NULL AND close_time IS NOT NULL AND close_time > open_time))
);

CREATE INDEX IF NOT EXISTS announcements_feed_idx ON public.announcements (status, pinned DESC, published_at DESC);
CREATE INDEX IF NOT EXISTS closure_days_range_idx ON public.office_closure_days (status, start_date, end_date);

ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.office_closure_days ENABLE ROW LEVEL SECURITY;

-- As in earlier phases, no browser policies are added: only the Express server reads and writes these tables.
