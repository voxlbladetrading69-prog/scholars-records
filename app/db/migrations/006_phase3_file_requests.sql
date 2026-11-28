-- Scholars Records Phase 3: File Requests (Final Draft, Section 10) and system settings.
-- Run after 005_record_draft_nullable.sql in the Supabase SQL Editor. Safe to run more than once.

-- System settings read by the server. The Super Admin page to edit them comes in Phase 5.
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);

INSERT INTO public.app_settings (key, value) VALUES
  ('office_hours', '{"days": [1, 2, 3, 4, 5], "open": "08:00", "close": "17:00"}'),
  ('pickup_window_days', '30'),
  ('archive_after_days', '3'),
  ('time_zone', '"Asia/Manila"')
ON CONFLICT (key) DO NOTHING;

DO $$ BEGIN
  CREATE TYPE public.file_request_status AS ENUM (
    'pending', 'ongoing', 'ready_for_pickup', 'released', 'not_collected', 'discarded', 'cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE SEQUENCE IF NOT EXISTS public.file_request_reference_seq;

CREATE TABLE IF NOT EXISTS public.file_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  request_type text NOT NULL CHECK (request_type IN ('transcript', 'certificate_of_graduation', 'other')),
  copies integer NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 5),
  purpose text,
  description text,
  status public.file_request_status NOT NULL DEFAULT 'pending',
  claimed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  claimed_at timestamptz,
  -- The Staff member who moved the request out of Ongoing (for "Handled by Me").
  handled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  pickup_date date,
  ready_at timestamptz,
  staff_reason text,
  -- When the request reached a final or closing status; archiving counts from here.
  closed_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT file_requests_other_needs_description CHECK (request_type <> 'other' OR description IS NOT NULL),
  CONSTRAINT file_requests_ready_needs_date CHECK (status <> 'ready_for_pickup' OR pickup_date IS NOT NULL),
  CONSTRAINT file_requests_ongoing_needs_claim CHECK (status <> 'ongoing' OR claimed_by IS NOT NULL)
);

-- One open request per type per user (decided November 28).
CREATE UNIQUE INDEX IF NOT EXISTS file_requests_one_open_per_type
  ON public.file_requests (user_id, request_type)
  WHERE status IN ('pending', 'ongoing', 'ready_for_pickup');

CREATE TABLE IF NOT EXISTS public.file_request_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES public.file_requests(id) ON DELETE CASCADE,
  -- Null when the system made the change (the daily job).
  actor_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action text NOT NULL,
  from_status public.file_request_status,
  to_status public.file_request_status,
  pickup_date date,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS file_requests_queue_idx ON public.file_requests (status, created_at);
CREATE INDEX IF NOT EXISTS file_requests_user_idx ON public.file_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS file_requests_claimed_idx ON public.file_requests (claimed_by) WHERE claimed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS file_requests_handled_idx ON public.file_requests (handled_by) WHERE handled_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS file_request_events_request_idx ON public.file_request_events (request_id, created_at);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_request_events ENABLE ROW LEVEL SECURITY;

-- Like Phase 2, no browser policies are added: only the Express server reads and writes these tables.
