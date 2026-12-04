# Deploying Scholars Records on Vercel

The site and the API run as one Vercel project (free Hobby plan): Vite builds the React site into `dist/`, and `api/index.js` runs the Express API as a Vercel function. Data and files stay in Supabase.

## How it fits together

| Piece | Where |
|---|---|
| React site | Vercel static files (`dist/`), all non-API paths fall back to `index.html` |
| API | `api/index.js` → `server/index.js`, every `/api/*` request (see `vercel.json`) |
| Daily job (Not Collected, archiving, document and data-copy retention) | Vercel Cron calls `GET /api/cron/daily` once a day at 00:00 Manila time, with `Authorization: Bearer CRON_SECRET` |
| Document uploads | The browser sends the file straight to the private Supabase bucket with a short-lived signed upload link; the server then downloads it, checks size and file signature, and records it. Vercel's 4.5 MB request limit never applies. |
| Database | Supabase PostgreSQL through the **transaction pooler** (port 6543) |

## One-time setup

1. **Database.** For an empty Supabase project: `node --env-file=<env file> scripts/setup-database.mjs`. It runs every migration and makes the bucket private with a 5 MB, PDF/JPEG/PNG limit. It refuses to run on a database that already has tables. To start an existing database over, empty the bucket, then run `db/reset-database.sql` in the SQL Editor (this erases everything).
2. **Vercel project.** Import the GitHub repository (or run `vercel link` in `app/`), with **Root Directory = `app`**. The framework, build command and output folder come from `vercel.json`.
3. **Environment variables** (Project → Settings → Environment Variables, Production):

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `EMAIL_MODE` | `smtp` (real email through Gmail). `off` disables email entirely. |
| `SMTP_USER` | The Gmail address that sends the emails |
| `SMTP_PASSWORD` | A Gmail **app password** for that account (needs 2-Step Verification; create it at myaccount.google.com/apppasswords). Add it yourself with `vercel env add SMTP_PASSWORD --environment production --sensitive`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM_NAME` | Optional. Default `smtp.gmail.com`, `465`, `Scholars Records`. |
| `SUPER_ADMIN_EMAIL` | The email the first Super Admin will register with |
| `DATABASE_URL` | Supabase → Connect → **Transaction pooler** URI (port 6543), with the database password filled in |
| `SUPABASE_URL` | `https://<project>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API keys → secret key. Server only, never in the browser. |
| `SUPABASE_DOCUMENTS_BUCKET` | `supporting-documents` |
| `CRON_SECRET` | A long random string (Vercel sends it to the daily job) |
| `CLIENT_ORIGIN` | Optional. Defaults to `https://<production domain>` from Vercel. Set it if you add a custom domain. |

4. **Deploy:** push to `main` (the GitHub repository is connected; Root Directory must be `app`). Run any new migration on the live database **before** pushing code that needs it.
5. **Right after the first deploy, register the Super Admin.** Create an account with exactly the `SUPER_ADMIN_EMAIL` address, open the verification email, then log in. (With `EMAIL_MODE=off` there is no address check, so whoever registers that address first becomes the Super Admin.)

## Email

`EMAIL_MODE=smtp` sends sign-up verification, password reset, email-change confirmation, and a notice to the old address after an email change, through Gmail (about 500 emails a day on a free account). The app refuses to start in `smtp` mode without `SMTP_USER` and `SMTP_PASSWORD`, so add those before switching the mode. If an email does not arrive, check spam, then the function logs (`vercel logs`) for `[email] ... could not be sent`.

### What is switched off while `EMAIL_MODE=off`

- New accounts are active immediately; their email address is not verified.
- "Forgot password" and changing your email are unavailable. The app tells people to contact the Registrar / Alumni Office.
- The Dev Outbox does not exist.

See Progress.md, "Deferred", for everything still to add before handling real alumni data at scale.
