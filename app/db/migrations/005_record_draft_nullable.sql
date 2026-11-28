-- Scholars Records: allow partial drafts in user_records.
-- Run after 004_audit_append_only.sql in the Supabase SQL Editor.
--
-- An earlier version of 003_phase2_records.sql created these columns as NOT NULL. Because 003 uses
-- CREATE TABLE IF NOT EXISTS, databases built from that version kept the constraints, and the record
-- wizard's draft autosave failed with a 500 until every required field was filled in.
-- Required fields are enforced by the server at submission time instead (REQUIRED_RECORD_FIELDS).
-- Safe to run more than once.

alter table public.user_records alter column first_name drop not null;
alter table public.user_records alter column last_name drop not null;
alter table public.user_records alter column date_of_birth drop not null;
alter table public.user_records alter column student_alumni_id drop not null;
alter table public.user_records alter column academic_status drop not null;
alter table public.user_records alter column college_department_program drop not null;
alter table public.user_records alter column graduation_year drop not null;
