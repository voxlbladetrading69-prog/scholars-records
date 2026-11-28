# Scholars Records — Phase 0

This is a clean local application structure for Scholars Records. The old `Mockup UI` project is intentionally not used.

## Stack

- React + Vite frontend
- Node.js + Express backend
- Supabase PostgreSQL through `DATABASE_URL`
- Custom Express authentication foundation (implemented in Phase 1)
- Simulated email with a local Dev Outbox

## Setup

```powershell
Copy-Item .env.example .env
npm.cmd install
npm.cmd run seed:synthetic
npm.cmd run dev
```

The frontend runs at `http://127.0.0.1:5173` and the API runs at `http://127.0.0.1:4000`.

To connect Supabase, set `DATABASE_URL` in `.env` to the Supabase Postgres connection string, then run the SQL migration in `db/migrations/001_phase0_foundation.sql` through the Supabase SQL Editor.

## Phase 0 checks

- `GET /api/health` reports application, email mode, and database status.
- `GET /api/phase0/dev-outbox` displays simulated emails.
- `POST /api/phase0/test-email` creates a local test verification email.
- `GET /api/phase0/synthetic-status` confirms the synthetic dataset is available.

No real email is sent in simulated mode. No real alumni data should be placed in this local prototype.
