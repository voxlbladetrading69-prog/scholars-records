-- Scholars Records Phase 2 user records and verification foundation
-- Run after 001_phase0_foundation.sql and 002_phase1_auth.sql.

DO $$ BEGIN
  CREATE TYPE public.record_verification_status AS ENUM (
    'not_started', 'draft', 'submitted', 'under_review',
    'needs_correction', 'approved', 'rejected'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.verification_method AS ENUM (
    'supporting_document', 'registrar_record_match', 'in_person'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.account_request_status AS ENUM (
    'pending', 'under_review', 'approved', 'needs_correction',
    'rejected', 'cancelled', 'completed'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS record_status public.record_verification_status NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS resubmission_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS resubmission_block_reason text;

CREATE TABLE IF NOT EXISTS public.user_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  first_name text,
  middle_name text,
  last_name text,
  name_suffix text,
  former_or_maiden_name text,
  date_of_birth date,
  student_alumni_id text,
  academic_status text CHECK (academic_status IN ('graduating_student', 'alumnus')),
  college_department_program text,
  year_admitted integer,
  graduation_year integer,
  mobile_number text,
  current_address text,
  alternate_email text,
  draft_saved_at timestamptz,
  submitted_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.account_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  request_type text NOT NULL CHECK (request_type IN ('verification', 'correction', 'deletion', 'data_copy')),
  status public.account_request_status NOT NULL DEFAULT 'pending',
  verification_method public.verification_method,
  user_message text,
  staff_reason text,
  handled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.account_request_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES public.account_requests(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  from_status public.account_request_status,
  to_status public.account_request_status NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.supporting_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  request_id uuid REFERENCES public.account_requests(id) ON DELETE SET NULL,
  document_type text NOT NULL,
  storage_path text NOT NULL UNIQUE,
  original_filename text NOT NULL,
  content_type text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size > 0),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE SEQUENCE IF NOT EXISTS public.account_request_reference_seq;

CREATE INDEX IF NOT EXISTS user_records_status_idx ON public.users(record_status);
CREATE INDEX IF NOT EXISTS account_requests_user_idx ON public.account_requests(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS account_requests_status_idx ON public.account_requests(request_type, status, created_at);
CREATE INDEX IF NOT EXISTS request_events_request_idx ON public.account_request_events(request_id, created_at);
CREATE INDEX IF NOT EXISTS supporting_documents_user_idx ON public.supporting_documents(user_id, uploaded_at DESC);

ALTER TABLE public.user_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_request_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supporting_documents ENABLE ROW LEVEL SECURITY;

-- The Express server uses the server-side PostgreSQL connection. No browser policies
-- are added here; document bytes must be stored in a private Supabase Storage bucket.
