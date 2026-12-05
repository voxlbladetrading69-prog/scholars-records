-- Scholars Records: multi-factor authentication for Staff and the Super Admin by emailed code
-- (Final Draft, Section 18: "required for Staff and Super Admin", decided December 5: email code).
-- Run after 012_hours_closures_fees.sql. Additive and safe to run more than once.
--
-- Each login creates a session. For Staff and the Super Admin the session starts unverified: a 6-digit
-- code is emailed, and Staff and Super Admin tools stay closed until it is entered. The code is stored
-- only as a hash, on the session it belongs to, works for 10 minutes, and allows 5 wrong tries.
-- Sessions that existed before this migration are unverified, so Staff are asked for a code once.

alter table public.auth_sessions add column if not exists mfa_verified_at timestamptz;
alter table public.auth_sessions add column if not exists mfa_code_hash text;
alter table public.auth_sessions add column if not exists mfa_code_expires_at timestamptz;
alter table public.auth_sessions add column if not exists mfa_attempts integer not null default 0;
alter table public.auth_sessions add column if not exists mfa_sent_at timestamptz;
