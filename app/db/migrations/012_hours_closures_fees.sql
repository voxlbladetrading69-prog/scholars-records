-- Scholars Records: office hours per weekday with breaks, partial-day closures, file request fees
-- with payment proof, and an estimated ready date (regular processing only).
-- Run after 011_super_admin_lock_confidentiality.sql. Additive and safe to run more than once.

-- 1. Office hours: one or two sessions per weekday (0 = Sunday ... 6 = Saturday).
--    Replaces the old single {days, open, close} value only if it is still the original default,
--    with the Registrar's Office published hours: Mon-Fri 8:00-12:00 and 1:30-5:00, Sat 8:00-12:00.
UPDATE public.app_settings
SET value = '{"schedule": {"1": [["08:00","12:00"],["13:30","17:00"]], "2": [["08:00","12:00"],["13:30","17:00"]], "3": [["08:00","12:00"],["13:30","17:00"]], "4": [["08:00","12:00"],["13:30","17:00"]], "5": [["08:00","12:00"],["13:30","17:00"]], "6": [["08:00","12:00"]]}}'::jsonb,
    updated_at = now()
WHERE key = 'office_hours' AND value = '{"days": [1, 2, 3, 4, 5], "open": "08:00", "close": "17:00"}'::jsonb;

-- 2. New settings: processing time, fees per copy (null = Staff assess the amount), payment instructions and link.
INSERT INTO public.app_settings (key, value) VALUES
  ('processing_days', '10'),
  ('file_request_fees', '{"transcript": null, "certificate_of_graduation": null}'),
  ('payment_instructions', '"Pay the amount at the University cashier or through the University''s online payment portal. Then enter the official receipt (OR) number here so the office can confirm your payment."'),
  ('payment_url', '""')
ON CONFLICT (key) DO NOTHING;

-- 3. Partial-day closures. kind: full_day (closed), open_only (open only open_time-close_time),
--    closed_between (unavailable from open_time to close_time, open the rest of the day).
ALTER TABLE public.office_closure_days ADD COLUMN IF NOT EXISTS kind text;
UPDATE public.office_closure_days SET kind = CASE WHEN full_day THEN 'full_day' ELSE 'open_only' END WHERE kind IS NULL;
ALTER TABLE public.office_closure_days ALTER COLUMN kind SET DEFAULT 'full_day';
ALTER TABLE public.office_closure_days ALTER COLUMN kind SET NOT NULL;
DO $$ BEGIN
  ALTER TABLE public.office_closure_days ADD CONSTRAINT office_closure_days_kind_check
    CHECK (kind IN ('full_day', 'open_only', 'closed_between') AND (kind = 'full_day') = full_day);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 4. Fees and payment proof. The site never takes payments: the requester pays the school
--    (cashier or the school's own portal), enters the OR number, and Staff confirm it.
--    payment_status: not_required (no fee, or made before fees existed), awaiting_assessment (Staff must set
--    the amount), awaiting_payment, proof_submitted, confirmed, waived.
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS fee_amount numeric(10, 2) CHECK (fee_amount IS NULL OR fee_amount >= 0);
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'not_required';
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS payment_reference text;
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS payment_paid_on date;
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS payment_submitted_at timestamptz;
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS payment_confirmed_at timestamptz;
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS payment_confirmed_by uuid REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS payment_note text;
ALTER TABLE public.file_requests ADD COLUMN IF NOT EXISTS estimated_ready_date date;
DO $$ BEGIN
  ALTER TABLE public.file_requests ADD CONSTRAINT file_requests_payment_status_check
    CHECK (payment_status IN ('not_required', 'awaiting_assessment', 'awaiting_payment', 'proof_submitted', 'confirmed', 'waived'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS file_requests_payment_idx ON public.file_requests (payment_status, created_at)
  WHERE payment_status IN ('awaiting_assessment', 'proof_submitted');
