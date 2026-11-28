-- Scholars Records Phase 6: account suspension details and internal review notes (Final Draft, Sections 4.1, 5.7, 9.5 and 12 D).
-- Run after 008_phase5_data_rights.sql. Safe to run more than once.

-- Suspension is an account status (already in the enum); these record why, when, and by whom.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS suspension_reason text,
  ADD COLUMN IF NOT EXISTS suspended_at timestamptz,
  ADD COLUMN IF NOT EXISTS suspended_by uuid REFERENCES public.users(id) ON DELETE SET NULL;

-- Staff-only notes on account requests. Never shown to the user or included in their data copy.
CREATE TABLE IF NOT EXISTS public.account_request_notes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES public.account_requests(id) ON DELETE CASCADE,
  author_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS account_request_notes_request_idx ON public.account_request_notes (request_id, created_at);

ALTER TABLE public.account_request_notes ENABLE ROW LEVEL SECURITY;

-- As in earlier phases, no browser policies are added: only the Express server reads and writes these tables.
