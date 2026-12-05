# Scholars Records — Project Context

Scholars Records is a secure records and verification portal for CIT-U alumni and graduating students. Users register, submit their own record, get it verified, and make account and file requests. Staff of the Registrar / Alumni Office review and handle those requests. A Super Admin (IT) decides who becomes Staff.

## Read these first

| File | What it is |
|---|---|
| `Final Draft.md` | **The full functionality spec — source of truth** for features, roles, statuses, privacy and MVP scope. |
| `Phases.md` | Build order (Phases 0–6, plus "at deployment" and "after release" items). |
| `Progress.md` | What has been built so far, migration status, and the current phase. **Keep it updated** as work finishes. |
| `app/` | The prototype (React + Vite frontend, Node/Express API, Supabase PostgreSQL + Storage). See `app/README.md`. |

`Final Draft.md` and `Phases.md` are in `.gitignore` on purpose; don't commit them.

Ignore:
- `Mockup UI/` — an old, barebones mockup. Don't use or edit it.
- `context/` — original class materials (needs assessment, Week 1 activity, survey, pitch). Background only.

## Key decisions (already in the spec — summary only)

- **Name:** "Scholars Records" (no apostrophe).
- **Roles:** User, Staff, Super Admin. There is one account type: Staff and Super Admin are User accounts with an elevated role. No separate Staff invites or sign-up. A Staff member who is also an alumnus uses one account.
- **Super Admin bootstrap:** through `SUPER_ADMIN_EMAIL` in `.env`.
- **Single office:** Registrar / Alumni Office only, so there's no office/department field for Staff.
- **Registration is two steps:** limited sign-up, then a record wizard (autosave, progress bar). Most features stay locked until verification is approved. A "Complete your record" prompt appears at every login and on locked features.
- **Three verification paths:** supporting documents, registrar record match, in person.
- **Account status and verification status are separate.**
- **Passwords:** one policy for everyone, 12-character minimum, no breached-password check.
- **Requests:** Account Requests (verification, correction, deletion, data copy; not claimed) and File Requests (Staff must claim, oldest first). File request types: Transcript of Records, Certificate of Graduation, Other. Every request can be tracked by the requester.
- **Status values:** snake_case in the database and API, readable labels in the UI.
- **Supporting documents:** private Supabase Storage bucket, short-lived signed links, password re-entry before viewing, every view logged. Deleted 90 days after the final decision.
- **Privacy (RA 10173):** collect only what's needed, an unticked consent checkbox, no full government ID numbers stored, append-only audit logs. Deletion means anonymization.
- **No public alumni directory, no user-to-user search, no bulk export.**

## Development rules

- **Email is simulated until deployment.** Use the Dev Outbox, never send real email, and use `123456` for any emailed or verification code. A real transactional provider (not yet chosen) comes only at deployment.
- **Use only synthetic test data.** Never enter real alumni data.
- Roles and permissions are checked on the server. Never trust a role sent by the browser.
- Run SQL migrations in numeric order (`app/db/migrations/NNN_*.sql`). Migrations are additive.
- Windows/PowerShell: use `npm.cmd run dev` from `app/`.
- **MFA for Staff/Super Admin is done** (emailed 6-digit code per session; `123456` in simulated mode).
- **Deferred until after the initial release:** rate limiting, lockouts, CAPTCHA. Also deferred: recovery when the old email is lost, and handling duplicate student IDs.

## Still undecided

- Anything the spec doesn't cover: ask before inventing a flow.
- Which email provider to use at deployment.

## Repo

GitHub: https://github.com/voxlbladetrading69-prog/scholars-records

## Skills

`.claude/skills/ui-ux-pro-max/` — a UI/UX design guidance skill with a local search tool (`python scripts/search.py`). Use it for UI work on the app. It needs Python 3.
