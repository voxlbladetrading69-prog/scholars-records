# Scholars Records — Current Progress

_Last updated: November 28, 2026_

## Project status

Scholars Records is being built as a clean local React/Express/Supabase prototype. The old `Mockup UI` project is not being used. Development uses fictional accounts and synthetic records only; no real alumni data should be entered.

## Completed phases

### Phase 0 — Project setup: complete

The application foundation is in place:

- React frontend powered by Vite
- Node.js and Express backend
- PostgreSQL connection through Supabase
- Ordered SQL migrations
- Environment configuration through `.env`
- Simulated email mode
- Local Dev Outbox for verification and password-reset links
- Synthetic test-data readiness check
- Health endpoint and database status reporting
- Local development scripts for the frontend and backend

Phase 0 migration:

- `app/db/migrations/001_phase0_foundation.sql`

### Phase 1 — Accounts and roles: implemented and manually exercised

The authentication and role foundation is in place:

- One unified registration and login flow
- User, Staff, and Super Admin roles
- Email verification through the simulated Dev Outbox
- Password hashing with Node.js `scrypt`
- Database-backed HTTP-only sessions
- Logout and session invalidation
- Password-reset groundwork
- Super Admin bootstrap through `SUPER_ADMIN_EMAIL`
- Super Admin Staff assignment and removal
- Staff permission flags
- Server-side role and permission checks
- Authentication and role audit logging
- Role-based React dashboards
- No public alumni directory or user-to-user search

Phase 1 migration:

- `app/db/migrations/002_phase1_auth.sql`

The Super Admin bootstrap account has been successfully registered and email-verified during local testing. The Express syntax checks and React production build also pass.

## Current local setup

The app is split into two local services:

| Service | Address |
|---|---|
| React/Vite frontend | `http://127.0.0.1:5173` |
| Express API | `http://127.0.0.1:4000` |
| Health endpoint | `http://127.0.0.1:4000/api/health` |
| Dev Outbox endpoint | `http://127.0.0.1:4000/api/phase0/dev-outbox` |

Start both services from the `app` directory with:

```powershell
npm.cmd run dev
```

If they are run separately:

```powershell
npm.cmd run dev:server
npm.cmd run dev:client
```

The Dev Outbox is also stored locally at:

```text
app/data/dev-outbox.json
```

## Supabase migration status

Run these in Supabase SQL Editor, in order:

1. `app/db/migrations/001_phase0_foundation.sql` — executed
2. `app/db/migrations/002_phase1_auth.sql` — executed
3. `app/db/migrations/003_phase2_records.sql` — executed
4. `app/db/migrations/004_audit_append_only.sql` — executed (triggers confirmed present November 28). Makes `audit_logs` append-only with triggers that refuse edits, deletes, and truncation.
5. `app/db/migrations/005_record_draft_nullable.sql` — executed November 28. The live `user_records` table still had NOT NULL on required fields from an earlier version of 003, so saving a partial draft returned a 500.

Migrations are additive. Future migrations continue with the next number.

## Current phase

### Phase 2 — User record and verification: implemented, needs end-to-end testing

Implemented and syntax-checked (not yet exercised end to end against Supabase):

- Record wizard with draft saving, required-field and format validation (dates, years, emails)
- Server-side record locking: no edits while `submitted` / `under_review`; after approval only contact fields (mobile, address, alternate email) can change
- Submission with one of the three verification methods, validated on the server
- Correction and resubmission: a request returned for correction is reopened under the same reference number when the user resubmits; rejected users submit a new request
- Resubmission block and unblock by Staff, with a required reason shown to the user
- Staff Account Requests interface: To review / Waiting on user / Decided views, request detail with the full record, method-specific guidance, and timeline
- Opening a pending request moves it to `under_review`
- Approve, return for correction, and reject, with required reasons for the last two
- Approval revocation with a required reason (back to `under_review`)
- Staff can never see or handle their own requests
- Viewing a request's record writes a `record_viewed` audit entry
- User progress bar driven by the real record status
- My Requests with reference numbers, status, Staff reasons, and timeline (no Staff identity shown to users)
- Staff and Super Admins have a My Record tab for their own record

Supporting documents (added November 28):

- Upload from the record wizard when "Supporting document" is chosen: PDF, JPEG, or PNG, up to 5 MB, up to 5 files per user, with a document type
- Files go to a **private Supabase Storage bucket** (`supporting-documents`) through the Express server; the browser never talks to Storage directly and the service key stays in `.env`
- File type is checked by content (first bytes), not just by extension; storage paths use random names, not the original filename
- Users can add or remove documents only before submitting or after a return for correction
- Submitting with the "Supporting document" method requires at least one document
- Staff with the Supporting documents permission (or Super Admin) re-enter their password to open a document; the server returns a signed link that expires after 60 seconds
- Every upload, removal, and Staff view is written to the audit log
- Staff cannot open their own documents

Private record lookup and editing (added November 28):

- **Record Lookup** tab for Staff with `record_lookup` (and Super Admins): search by name, student / alumni ID, program, or graduation year. A search term is required and results are capped at 25, so it cannot list or export every record. Staff never see their own record in results.
- Read-only record detail with supporting-document metadata; opening documents still needs `document_access` and password re-entry.
- Staff with `record_edit` can edit staff-controlled fields (name, date of birth, ID, status, program, years) with a required reason. Contact fields stay with the user, required fields cannot be cleared, and only actually changed fields are saved.
- Audit entries: `record_search` (filters used and result count, not the search terms), `record_viewed` (source `record_lookup`), and `record_edited_by_staff` (field names and reason, not the values), so the append-only log holds no extra personal data that Phase 5 deletion would have to remove.

### Phase 2 test results (November 28)

Run against Supabase with synthetic `@example.test` accounts:

- User flow: 28/28 checks pass (registration, consent, email verification, draft autosave, validation, document upload and type checks, submission, locking, My Requests, role refusals, logout).
- Staff flow: 64/64 checks pass (Staff assignment and permission dependencies, own-request exclusion, review, document viewing with password and signed links, files not reachable by public URL, every view logged, return for correction and resubmission under the same reference, approve, first decision wins, contact-only edits after approval, revoke, resubmission block, record lookup and editing, permission removal taking effect immediately, audit log refusing edits and deletes).
- Not yet checked by hand in the browser while logged in as Staff: the new Record Lookup tab (it builds and the API behind it is tested).

Phase 2's "done when" criteria are met by the API tests.

### "Complete your record" prompt and autosave (added November 28)

- The prompt follows Final Draft Section 4 (Role 1): "Complete your record" for not started / draft, "Review staff feedback" for needs correction, "Your record was not approved" for rejected (with resubmit, or the block reason if resubmission is blocked), and a status banner for submitted / under review. It disappears once approved.
- It shows as a banner at the top of the dashboard, and as a dialog once after each login or email verification. A page reload is not a login and does not show the dialog again.
- A Features card lists File requests, Correction requests, and Sharing and privacy. They are locked until approval, and clicking one opens the prompt dialog. After approval they show "Coming soon" until Phases 3 and 5 build them.
- Staff and Super Admins never get the dialog; their personal record is optional.
- The record wizard now autosaves 1.5 seconds after typing stops, with a "Saving… / Draft saved at…" indicator, and never overwrites what is being typed. Approved records keep the explicit "Save contact details" button.
- The wizard prefills the first and last name given at sign-up.
- Checked in the browser with a synthetic account: dialog after verification, autosave, banner wording changing from not started to draft, locked tile opening the dialog, Escape closing it, phone width.

**Phase 2 is complete.** Next: Phase 3 (File Requests).

## Review fixes (November 28)

A code review found and fixed these issues:

- Registering showed the dashboard as if logged in, although no session existed. Registration now returns to the login screen with a message.
- Super Admin bootstrap was not atomic, and did not cover an account that was verified before the variable was set. It now uses a database advisory lock and also runs at login.
- `/api/staff/assign` could demote another Super Admin to Staff if called directly. It now only accepts active, verified User accounts, requires the Super Admin's password, and enforces permission dependencies.
- Staff could approve their own verification request. Blocked on the server, and own requests are hidden.
- Users could edit their record through the API while it was under review or approved. Now locked on the server.
- A request returned for correction could not be resubmitted (it was treated as still open). Fixed.
- Approved users could resubmit and lose their approval. Blocked.
- `/api/requests/me` exposed the handling Staff member's ID. Removed.
- Invalid dates, years, or verification methods caused 500 errors. Now validated, and database input errors return 400.
- The reset-password link went to a page that did not exist. Added.
- The UI used many CSS classes that were never defined, and contained garbled characters (`â€¦`). Both fixed.
- Added a Dev Outbox panel on the login page, and permission editing for existing Staff.

## Recent fixes

- Ordinary Staff no longer calls the Super Admin-only Staff Accounts endpoint when the Staff dashboard opens.
- Staff dashboards refresh the authenticated user and permission set from the server when opened and every five seconds while open, so role and permission changes are reflected without relying on a manual browser refresh.
- Informational and success messages now dismiss automatically after five seconds instead of remaining on screen indefinitely.

## Before production

The prototype is not production-ready. Before deployment, it still requires at least:

- Real transactional email provider and verified sending domain
- HTTPS and secure production cookies
- CSRF protection
- Login rate limiting and temporary lockouts
- MFA for Staff and Super Admin accounts
- Upload validation and malware scanning appropriate to deployment
- Supabase production security-policy review
- A least-privilege database role for the app. `DATABASE_URL` currently connects as a role that can change the schema (it ran migration 005 directly), so anyone holding it could drop the append-only audit triggers. The app's role should only read and write its tables and insert into `audit_logs`; migrations run separately with an admin connection.
- Data-retention and deletion workflows
- Full success-measure and permission testing with synthetic data

## Important development rules

- Do not use the old `Mockup UI` directory.
- Do not add a public alumni directory or user-to-user search.
- Keep roles server-controlled; never trust a role supplied by the browser.
- Keep supporting documents private.
- Run SQL migrations in numeric order.
- Use fictional test identities only during prototype development.
