-- Scholars Records Phase 1 authentication and role-management tables
-- Run after 001_phase0_foundation.sql in Supabase SQL Editor.

create table if not exists public.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.email_action_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  token_hash text not null unique,
  action text not null check (action in ('verify_email', 'password_reset', 'email_change')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.staff_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  position_title text,
  account_requests boolean not null default true,
  document_access boolean not null default false,
  record_lookup boolean not null default true,
  record_edit boolean not null default false,
  file_requests boolean not null default true,
  announcements boolean not null default false,
  closure_days boolean not null default false,
  audit_view boolean not null default false,
  assigned_by uuid references public.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  ended_at timestamptz
);

create index if not exists auth_sessions_user_id_idx on public.auth_sessions(user_id);
create index if not exists auth_sessions_expires_at_idx on public.auth_sessions(expires_at);
create index if not exists email_action_tokens_user_id_idx on public.email_action_tokens(user_id);
create index if not exists email_action_tokens_expires_at_idx on public.email_action_tokens(expires_at);

alter table public.auth_sessions enable row level security;
alter table public.email_action_tokens enable row level security;
alter table public.staff_assignments enable row level security;

-- The Express server uses the Supabase database connection server-side.
-- These tables remain inaccessible to browser clients through the Supabase API unless
-- explicit policies are added later.
