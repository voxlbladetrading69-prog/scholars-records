-- Scholars Records Phase 0 foundation
-- Run this migration in the Supabase SQL Editor or through your migration tool.

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('user', 'staff', 'super_admin');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.account_status as enum ('unverified_email', 'active', 'suspended', 'deactivated');
exception when duplicate_object then null;
end $$;

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  pending_email text,
  password_hash text not null,
  role public.app_role not null default 'user',
  account_status public.account_status not null default 'unverified_email',
  email_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.consent_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  notice_version text not null,
  consented_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_user_id uuid references public.users(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Application role should only insert audit entries; updates and deletes are intentionally absent.
create index if not exists users_role_idx on public.users(role);
create index if not exists users_status_idx on public.users(account_status);
create index if not exists audit_logs_created_at_idx on public.audit_logs(created_at desc);

alter table public.users enable row level security;
alter table public.user_profiles enable row level security;
alter table public.consent_records enable row level security;
alter table public.audit_logs enable row level security;
