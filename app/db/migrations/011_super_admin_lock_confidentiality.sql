-- Phase 6 follow-up: single, permanent Super Admin, and the Staff confidentiality acknowledgement
-- (Final Draft, Sections 5.4 step 6 and 9.3).

-- When the current Staff assignment's confidentiality and data-handling notice was acknowledged.
-- Null until the Staff member acknowledges it; reset when the Staff role is given again.
alter table public.staff_assignments add column if not exists confidentiality_acknowledged_at timestamptz;

-- There is exactly one Super Admin. The database refuses a second one.
create unique index if not exists users_single_super_admin_idx on public.users ((true)) where role = 'super_admin';

-- The Super Admin can never be demoted, suspended, deactivated or deleted, whatever the application does.
-- To hand the role over in an emergency, the database owner must disable this trigger in the SQL Editor on purpose.
create or replace function public.protect_super_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.role = 'super_admin' then
      raise exception 'The Super Admin account cannot be deleted.';
    end if;
    return old;
  end if;
  if old.role = 'super_admin' and (new.role is distinct from 'super_admin' or new.account_status is distinct from 'active') then
    raise exception 'The Super Admin account cannot be demoted, suspended or deactivated.';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_super_admin_update on public.users;
create trigger protect_super_admin_update before update on public.users
  for each row execute function public.protect_super_admin();

drop trigger if exists protect_super_admin_delete on public.users;
create trigger protect_super_admin_delete before delete on public.users
  for each row execute function public.protect_super_admin();

revoke all on function public.protect_super_admin() from public, anon, authenticated;
