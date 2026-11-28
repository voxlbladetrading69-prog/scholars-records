-- Scholars Records: make audit_logs append-only (Final Draft, Section 15).
-- Run after 003_phase2_records.sql in the Supabase SQL Editor.
--
-- No one can edit or delete an audit entry through the app or the database connection it uses.
-- The one allowed change is the automatic "actor_user_id -> null" that PostgreSQL performs when
-- a referenced user row is removed (on delete set null), so the foreign key keeps working.

create or replace function public.prevent_audit_log_changes()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'audit_logs is append-only: entries cannot be deleted';
  end if;

  if tg_op = 'UPDATE' then
    if old.actor_user_id is not null
       and new.actor_user_id is null
       and new.id = old.id
       and new.action = old.action
       and new.target_type is not distinct from old.target_type
       and new.target_id is not distinct from old.target_id
       and new.metadata = old.metadata
       and new.created_at = old.created_at then
      return new;
    end if;
    raise exception 'audit_logs is append-only: entries cannot be edited';
  end if;

  return new;
end;
$$;

drop trigger if exists audit_logs_append_only on public.audit_logs;
create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function public.prevent_audit_log_changes();

-- Also block TRUNCATE, which does not fire row-level triggers.
create or replace function public.prevent_audit_log_truncate()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_logs is append-only: the table cannot be truncated';
end;
$$;

drop trigger if exists audit_logs_no_truncate on public.audit_logs;
create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function public.prevent_audit_log_truncate();
