-- DANGER: erases ALL Scholars Records data (accounts, records, requests, audit log) in this database.
-- Use only to start a database over. Empty the supporting-documents bucket in Supabase Storage first
-- (files cannot be removed with SQL), then run this in the SQL Editor, then run scripts/setup-database.mjs.
-- Supabase's own objects in the public schema (such as rls_auto_enable) are left alone.
BEGIN;
DROP TABLE IF EXISTS
  public.account_request_notes, public.account_request_events, public.correction_details, public.data_exports,
  public.supporting_documents, public.account_requests, public.file_request_events, public.file_requests,
  public.announcement_covers, public.announcements, public.office_closure_days, public.app_settings, public.audit_personal_details,
  public.audit_logs, public.auth_sessions, public.email_action_tokens, public.consent_records,
  public.staff_assignments, public.user_records, public.user_profiles, public.users
  CASCADE;
DROP SEQUENCE IF EXISTS public.account_request_reference_seq, public.file_request_reference_seq CASCADE;
DROP FUNCTION IF EXISTS public.prevent_audit_log_changes() CASCADE;
DROP FUNCTION IF EXISTS public.prevent_audit_log_truncate() CASCADE;
DROP FUNCTION IF EXISTS public.protect_super_admin() CASCADE;
DROP TYPE IF EXISTS public.app_role, public.account_status, public.record_verification_status,
  public.verification_method, public.account_request_status, public.file_request_status CASCADE;
COMMIT;
