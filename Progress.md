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
6. `app/db/migrations/006_phase3_file_requests.sql` — executed November 28. File requests, their events, and the `app_settings` table.
7. `app/db/migrations/007_phase4_announcements_closures.sql` — executed November 28. `announcements` and `office_closure_days`.
8. `app/db/migrations/008_phase5_data_rights.sql` — executed November 28. Correction details, data exports, the `audit_personal_details` side table, document purpose, two new request statuses, and two new settings. It also moved 54 personal values (registration emails and Staff position titles) out of existing audit entries; see Phase 5 below.

Migrations are additive. Future migrations continue with the next number.

## Current phase

**Phases 2 to 5 are complete. Next: Phase 6 (testing and demo readiness).**

### Phase 2 — User record and verification: complete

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

**Phase 2 is complete.**

## Phase 3 decisions (November 28)

Final Draft Section 10 defines the File Request flow after Ongoing (Ready for Pickup → Released / Not Collected, Discarded, the 30-day pickup window, 3-day archiving). These open points were decided with the project owner:

- **Open requests per User:** one open request per type. "Open" means `pending`, `ongoing`, or `ready_for_pickup`, so a User can request again after Released, Not Collected, Discarded, or Cancelled. Copies (1–5) cover needing several.
- **Daily job:** runs inside the Express server (at startup, then on a timer), with a Super Admin "run now" control that accepts a shortened window for testing outside production.
- **Settings:** office hours, pickup window, and archive delay live in a new `app_settings` table with the spec defaults. The page to edit them comes in Phase 5 as planned.
- **Time zone:** dates such as "today" and Pickup Dates use Asia/Manila.

## Phase 3 — File Requests: implemented and tested (November 28)

Migration `006_phase3_file_requests.sql` (executed November 28) adds `app_settings`, `file_requests`, `file_request_events`, a reference sequence (`FR-YYYY-NNNNNN`), and a unique index enforcing one open request per type.

Users (approved record only):

- Request a Transcript of Records, Certificate of Graduation, or Other (description required), with 1–5 copies and an optional purpose. Types already open are greyed out in the form.
- My Requests lists file requests with status ("Ongoing" shows as "Processing"), Pickup Date, Staff reason, and timeline, without Staff identities. Archived requests are hidden behind "Include archived".
- Cancel while Pending only.
- Dashboard reminders: "ready for pickup since [date]" with office hours, and a notice when a file was not collected.
- The File requests tile in Features now opens the request form.

Staff (`file_requests` permission) and Super Admins — File Requests tab:

- Views: Pending, Ongoing, Ready for Pickup, Not Collected (with counts), My Claimed Requests, Handled by Me, Closed, plus "Include archived". Oldest first, summary only until claimed; own requests never appear.
- Claim, unclaim, Mark Ready for Pickup with a Pickup Date (office days only, not in the past, Asia/Manila), change the Pickup Date, Release (any Staff with the permission, also from Not Collected), Discard with a reason (Pending by any Staff; Ongoing by the claimer or a Super Admin).
- Super Admin: reassign or unclaim another Staff member's request, and "Run the daily job now" with optional shortened windows (refused in production).
- Removing a Staff role, or taking away their File Requests permission, returns their claimed requests to Pending.
- Every claim, unclaim, reassignment, status change, date change, view, and job run is audit-logged; job changes appear as "System" in timelines.

Daily job: runs inside the Express server 10 seconds after startup and then hourly (idempotent). It marks Ready for Pickup requests Not Collected once today is more than `pickup_window_days` (30) after the Pickup Date, and archives Released / Not Collected / Discarded / Cancelled requests `archive_after_days` (3) after they closed. A late Release clears the archive flag so the request is visible again for a few days.

Finished in Phase 4: published full-day closures now block Pickup Dates, and requests whose Pickup Date a closure covers are flagged.

### Phase 3 test results (November 28)

- File request flow: 63/63 API checks pass, covering the plan's "done when" scenario (approved User requests a transcript; one Staff claims it while others see it taken; Ready for Pickup with a valid date; another Staff marks it Released; an untouched request becomes Not Collected after the window, simulated by backdating its Pickup Date) plus permissions, one-open-per-type (including two simultaneous submissions), Pickup Date rules, discard and cancel, unclaim and reassign, Staff removal returning claims, own-request exclusion, archiving, and audit coverage.
- Phase 2 suites rerun with no regressions: 28/28 user flow, 64/64 Staff flow.
- Browser: User side checked with a synthetic approved account (Features tile, request form, greyed-out open types, My Requests, Include archived, timelines). The Staff File Requests tab builds but has not been clicked through while logged in as Staff.

## Phase 4 — Announcements and closure days: implemented and tested (November 28)

Migration `007_phase4_announcements_closures.sql` (executed November 28) adds `announcements` and `office_closure_days`, both with RLS on and no browser policies.

Announcements:
- Staff with the `announcements` permission can create, edit, publish, unpublish, pin/unpin and archive. Users see published announcements on their dashboard, pinned first, newest next (three shown, expandable).
- All actions are written to the audit log.

Closure days:
- Staff with the `closure_days` permission can create drafts, edit, publish and cancel. Views: Upcoming, Past, Drafts, Cancelled. Each closure shows how many Pickup Dates it affects.
- Users see upcoming closures as a list or a month calendar, with office hours and "Affects your pickup" when one covers their Pickup Date.
- Pickup Dates cannot be set on a published full-day closure (server check, and the date picker hint). The Staff File Requests list and detail flag affected requests, and User pickup reminders show the closure and the next office day.

### Phase 4 decisions (defaults chosen; the spec did not settle these)

- Only full-day closures block Pickup Dates. Reduced-hours closures are shown but do not block.
- Flags are computed live from published closures. Pickup Dates are never moved automatically; Staff contact the User and change the date.
- Users see announcements as written by "Registrar / Alumni Office". Staff see the author's name.
- Unpublishing returns an announcement to draft. Archived announcements are read-only.
- Deleting a draft closure removes it. A published closure is cancelled with a required reason and stays in the Cancelled view.
- Past closures can be edited only by a Super Admin. A closure can span at most 60 days.
- Audience is "all" only; a targeted audience may come later.

### Phase 4 test results (November 28)

- Announcements and closure days: 58/58 API checks pass (permissions, validation, publish/unpublish/pin/archive, user feed ordering, closure views, cancel with reason, Pickup Date blocking, affected-pickup flags, audit coverage).
- Earlier suites rerun with no regressions: 28/28 user flow, 64/64 Staff flow, 63/63 file requests.
- Browser: User side checked with a synthetic account (announcements feed, closure list and calendar, Pickup Dates marked on the calendar, phone width with no horizontal scroll). The Staff Announcements and Closure Days tabs build but have not been clicked through while logged in as Staff.

## Phase 5 — Data rights and account maintenance: implemented and tested (November 28)

Migration `008_phase5_data_rights.sql` (executed November 28).

- **Correction requests** (Account Requests). Approved users ask Staff to change a locked field: name fields, date of birth, ID, status, program, years. A document is required for name and date-of-birth changes. There is one pending correction per field. Staff apply (the record updates) or decline with a reason the user sees.
- **Email change.** Needs the password. The link goes to the new address; the old address stays the login until the link is used. A new request or a cancel makes the earlier link stop working. Once confirmed, a notice goes to the old address.
- **Password change** in Account settings. Other devices are logged out; the current session stays.
- **Copy of my data.** A user requests it, Staff prepare it, and the user downloads it from My Requests.
- **Account deletion as anonymization** (Final Draft, Section 9.3). It is blocked while the account has a Staff role or an open file request.
  - Erased: name, record, contact details, correction values, free text, sessions and tokens, data copies, and personal audit details. Documents are deleted from storage at once.
  - Kept: the account row (renamed "Deleted user", deactivated, placeholder email), reference numbers, history, and audit entries.
  - Announcements by a deleted Staff member stay published as "Former staff".
  - The same email can register again as a new account.
- **Daily job, retention part.** It runs after the file-request job and deletes:
  - supporting documents once the retention period (90 days) after their request's final decision has passed;
  - correction uploads never sent with a request, after 24 hours;
  - expired data copies.
- **Audit history.** With `audit_view`, Staff can see the history of one record (user lookup) or one request. Viewing it is itself logged, and your own history is excluded.
- **System-wide audit log** (Super Admin): filters for action, target, and date; 50 entries per page; no export.
- **System Settings** (Super Admin, password required): office days and hours, pickup window, archive days, document retention, and data copy availability. Every change is audited with old and new values. It also has a button to run the retention job.

### Phase 5 decisions (November 28)

Chosen by the user:
- **Personal values in the audit trail go in a side table.** `audit_logs` stays append-only and holds no personal data. Emails, old/new corrected values, and position titles go in `audit_personal_details`, which deletion erases.
  - Registration emails and position titles already written into audit entries were moved there by migration 008.
  - To do that, the append-only trigger was switched off for that one UPDATE inside the migration and switched straight back on (confirmed on afterwards).
- **The data copy is a JSON file, downloadable for 7 days.** It is a snapshot taken when Staff complete the request. Staff names, internal notes, and document files are left out. The 7 days is a setting.

Defaults chosen (the spec did not settle these):
- Password re-entry is required to request deletion, to complete a deletion (Staff), to change email, and to save settings.
- A document is needed for any name field (first, middle, last, suffix, former/maiden) and date of birth.
- The correction's "old value" is taken when Staff apply it, not when the user asked.
- On deletion, the person's other open account requests are cancelled ("Account deleted").
  - File request free text is cleared.
  - In simulated mode, their Dev Outbox entries are removed.
  - Their consent record row (version and date only) stays.
- Resubmitting after a rejection carries the user's remaining verification documents over to the new request.
- Sharing and privacy preferences are not built. The spec names the feature but not what it contains, so the tile still says "Coming soon".

- Changing first or last name in an approved record also updates the sign-up name, so the greeting and Staff lists match. This applies to an applied correction and to a Staff direct edit (confirmed by the user).

### Phase 5 test results (November 28)

- Data rights and maintenance: 117/117 API checks pass, covering the plan's "done when" scenario.
  - Each request type runs end to end: correction applied and declined, email change, data copy with download and expiry, deletion declined and then completed.
  - The deleted test account leaves no personal data. Every public table was scanned for a unique marker in its name, address, file names and free text, and for its email and student ID. Storage was listed, and the Dev Outbox was checked.
  - Also covered: the former-Staff case, document retention and unsent uploads, audit views, and settings.
- Earlier suites rerun: 28/28 user flow, 64/64 Staff flow, 63/63 file requests.
  - Phase 4 ran 57/58. The one failure is a count of affected pickups (2 instead of 1). Ready-for-Pickup requests left over from the earlier Phase 4 run on the same day fall on the same test dates. It is test-data overlap, not a regression.
- Browser:
  - User side checked with a synthetic account: Correction tile open, correction form with the document section, My Requests details, Account settings and Your data, no horizontal scroll at phone width.
  - Staff Account Requests checked with a synthetic Staff account: type filters, "Deleted user" rows, correction detail with its document.
  - The Super Admin Audit Log and System Settings screens build, but have not been clicked through while logged in as a Super Admin.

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
