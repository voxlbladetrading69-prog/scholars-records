-- Scholars Records Phase 5: data rights and account maintenance (Final Draft, Sections 5.9, 9.2 to 9.4, 15 and 17).
-- Run after 007_phase4_announcements_closures.sql. Safe to run more than once.

-- Correction and deletion requests end as applied / declined (Final Draft, Section 15.1).
ALTER TYPE public.account_request_status ADD VALUE IF NOT EXISTS 'applied';
ALTER TYPE public.account_request_status ADD VALUE IF NOT EXISTS 'declined';

-- Supporting documents now serve two purposes: verification, or a correction request.
ALTER TABLE public.supporting_documents
  ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'verification' CHECK (purpose IN ('verification', 'correction'));

-- One row per correction request (Final Draft, Section 9.2). Values are personal data and are erased on deletion.
CREATE TABLE IF NOT EXISTS public.correction_details (
  request_id uuid PRIMARY KEY REFERENCES public.account_requests(id) ON DELETE CASCADE,
  field text NOT NULL,
  old_value text,
  requested_value text,
  reason text,
  document_id uuid REFERENCES public.supporting_documents(id) ON DELETE SET NULL
);

-- Copy-of-my-data snapshots, downloadable for a limited time (Final Draft, Section 9.4).
CREATE TABLE IF NOT EXISTS public.data_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE REFERENCES public.account_requests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  downloaded_at timestamptz
);

-- Personal values that belong to an audit entry (old and new email, corrected values, position title).
-- audit_logs stays append-only and holds no personal data; this side table is erased when the person is deleted.
CREATE TABLE IF NOT EXISTS public.audit_personal_details (
  audit_log_id bigint PRIMARY KEY REFERENCES public.audit_logs(id),
  subject_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  details jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_personal_details_subject_idx ON public.audit_personal_details (subject_user_id);
CREATE INDEX IF NOT EXISTS audit_logs_target_idx ON public.audit_logs (target_type, target_id);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON public.audit_logs (action, created_at DESC);
CREATE INDEX IF NOT EXISTS data_exports_expires_idx ON public.data_exports (expires_at);
CREATE INDEX IF NOT EXISTS supporting_documents_request_idx ON public.supporting_documents (request_id) WHERE deleted_at IS NULL;

ALTER TABLE public.correction_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.data_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_personal_details ENABLE ROW LEVEL SECURITY;

INSERT INTO public.app_settings (key, value) VALUES
  ('document_retention_days', '90'),
  ('data_copy_days', '7')
ON CONFLICT (key) DO NOTHING;

-- One-time clean-up of personal values written into audit_logs before Phase 5:
-- the email in account_registered entries and the position title in staff_role_assigned entries.
-- They move to audit_personal_details, and the audit rows keep everything else. The append-only trigger
-- is switched off only for this statement, inside this migration, and switched straight back on.
INSERT INTO public.audit_personal_details (audit_log_id, subject_user_id, details)
SELECT a.id, a.target_id::uuid,
       jsonb_strip_nulls(jsonb_build_object('email', a.metadata->>'email', 'positionTitle', a.metadata->>'positionTitle'))
FROM public.audit_logs a
JOIN public.users u ON u.id::text = a.target_id
WHERE a.action IN ('account_registered', 'staff_role_assigned')
  AND (a.metadata ? 'email' OR a.metadata ? 'positionTitle')
ON CONFLICT (audit_log_id) DO NOTHING;

ALTER TABLE public.audit_logs DISABLE TRIGGER audit_logs_append_only;
UPDATE public.audit_logs SET metadata = metadata - 'email' - 'positionTitle'
WHERE action IN ('account_registered', 'staff_role_assigned') AND (metadata ? 'email' OR metadata ? 'positionTitle');
ALTER TABLE public.audit_logs ENABLE TRIGGER audit_logs_append_only;

-- As in earlier phases, no browser policies are added: only the Express server reads and writes these tables.
