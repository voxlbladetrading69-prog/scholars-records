# Scholars Records — Phase 1

This is a clean local application structure for Scholars Records. The old `Mockup UI` project is intentionally not used.

## Stack

- React + Vite frontend
- Node.js + Express backend
- Supabase PostgreSQL through `DATABASE_URL`
- Custom Express authentication with database-backed sessions
- Simulated email with a local Dev Outbox

## Setup

```powershell
Copy-Item .env.example .env
npm.cmd install
npm.cmd run dev
```

The frontend runs at `http://127.0.0.1:5173` and the API runs at `http://127.0.0.1:4000`.

## Supabase migrations

Run these files in order in the Supabase SQL Editor:

1. `db/migrations/001_phase0_foundation.sql`
2. `db/migrations/002_phase1_auth.sql`

Put your Supabase PostgreSQL connection string in `.env` as `DATABASE_URL`, then verify it with:

```powershell
npm.cmd run db:check
```

## Phase 1 flows

- Public registration always creates a `user` account.
- Email verification links appear in the local Dev Outbox.
- The first account matching `SUPER_ADMIN_EMAIL` becomes `super_admin` after verification, only when no Super Admin exists and none was ever bootstrapped before.
- Super Admins can assign and remove the Staff role from active User accounts.
- One login page routes User, Staff, and Super Admin accounts.
- Sessions are stored in PostgreSQL and invalidated when accounts are removed from Staff or reset.

## Dev Outbox

No real email is sent in simulated mode. Use the Dev Outbox panel from Phase 0 or inspect `data/dev-outbox.json`. Verification, password reset, and email-change links are local links. The fixed development code is `123456`.

## Deployment

See `DEPLOY.md` (Vercel + Supabase, `EMAIL_MODE=off` for now).

## Synthetic data only

No real alumni data should enter this prototype. The included synthetic dataset is for local demos only.

## Demo data

With the API running (`npm.cmd run dev`), from `app/`:

```powershell
node scripts/seed-demo.mjs
```

This creates 3 demo Staff and 9 demo Users at `@scholars-demo.test`, with records, requests, announcements, and closure days in every status. All demo accounts use the password in `DEMO_PASSWORD` at the top of `scripts/seed-demo.mjs`. The demo Staff are:
- `rhea.registrar`: account requests, documents, record lookup and edit, file requests, audit;
- `felix.files`: file requests and lookup;
- `nina.notices`: announcements and closure days.

Log in as the `SUPER_ADMIN_EMAIL` account for Super Admin screens.

## Removing test accounts

```powershell
node scripts/cleanup-test-data.mjs
```

This only reports the automated-test accounts (`@example.test`). Add `--demo` for the demo accounts, and `--apply` to actually delete them, along with their Storage files and Dev Outbox emails. It never touches a Super Admin. Audit log entries stay.
