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
9. `app/db/migrations/009_phase6_suspension_notes.sql` — executed November 28. Suspension reason, time, and author on `users`, and the `account_request_notes` table for Staff-only notes.
10. `app/db/migrations/010_lock_data_api.sql` — executed December 4. Row level security on every table, and all grants removed from Supabase's Data API roles (`anon`, `authenticated`). The app only uses the database through its own server.
11. `app/db/migrations/011_super_admin_lock_confidentiality.sql` — executed December 5 on the live database. `staff_assignments.confidentiality_acknowledged_at`, a unique index allowing only one Super Admin, and the `protect_super_admin` trigger that refuses demoting, suspending, deactivating or deleting the Super Admin (even through direct SQL).
12. `app/db/migrations/012_hours_closures_fees.sql` — executed December 5 on the live database. Office hours per weekday with breaks (set to the Registrar's published hours), `office_closure_days.kind` for partial-day closures, file request fee and payment-proof columns, `estimated_ready_date`, and the settings `processing_days`, `file_request_fees`, `payment_instructions`, `payment_url`.
13. `app/db/migrations/013_staff_mfa_email.sql` — executed December 5 on the live database. MFA columns on `auth_sessions`: `mfa_verified_at`, `mfa_code_hash`, `mfa_code_expires_at`, `mfa_attempts`, `mfa_sent_at`.
14. `app/db/migrations/014_announcement_posts.sql` — executed December 6 on the live database (and on the local test database). Checked afterwards: the public feed `/api/public/announcements` answers on the live database. Adds `kind`, `summary`, `is_public`, event start/end/place and link columns to `announcements`, raises the text limit to 20,000 characters, and adds the `announcement_covers` table (cover photos as bytes, at most 1 MB).

**December 4: the database was reset for production.** The development data (all synthetic) was erased with `app/db/reset-database.sql`, the bucket was emptied, and `app/scripts/setup-database.mjs` rebuilt it from migrations 001–010. This Supabase project is now the live database: do not run the automated tests against it. (The demo seed was run on it on December 5 for the demo; see "Live demo data".) A separate free project is needed for further development and testing. The first audit entry is a `reset_check` row from the post-reset check that the audit log refuses deletes.

Migrations are additive. Future migrations continue with the next number.

## Current phase

**Phases 2 to 6 are complete, and the app is prepared for Vercel (December 4). Next: the first deployment, then the deferred items below.**

## Deployment on Vercel (December 4)

See `app/DEPLOY.md` for the steps and environment variables.

- **Live since December 4: https://scholars-records.vercel.app** (Vercel project `scholars-records`, first deployed with `vercel deploy --prod` from `app/`; since December 5 it deploys from GitHub, see below). Checked after deploy: health reports the database and storage connected and email off, HTTPS headers present, the cron endpoint refuses calls without the secret, the login page shows no Dev Outbox and no prototype label.
- `DATABASE_URL` on Vercel uses the transaction pooler (port 6543). `NODE_ENV=production` is set there too, so `vercel.json` installs dev dependencies for the build.

- **Hosting:** Vercel Hobby (free). The site is static files; the API is one Vercel function (`app/api/index.js` imports the Express app, which no longer listens on a port there). Supabase stays the database and file store, through the transaction pooler.
- **Uploads:** direct to Supabase Storage with a signed upload link, then `POST /api/records/me/documents/complete`, where the server downloads the file and checks size and file signature before recording it. A signed ticket ties the upload to the account, type and purpose. The old upload-through-the-API route stays for local use and tests.
- **Daily job:** Vercel Cron, once a day at 00:00 Manila time (`GET /api/cron/daily`, protected by `CRON_SECRET`). The free plan allows daily runs only. Locally the hourly in-process timer still runs.
- **Email (December 5): Gmail SMTP (`EMAIL_MODE=smtp`)** with an app password, sending from the project owner's Gmail. Free, no domain needed, about 500 emails a day; some messages may land in spam without a domain of its own. Sign-up verification, forgot password and email change work again. `server/email.js` builds the messages (plain text plus simple HTML) and sends them with nodemailer. Tested against a fake SMTP server (10/10); the first real send is the Super Admin's verification email. `EMAIL_MODE=off` remains as a fallback (accounts active at sign-up, reset and email change unavailable).
- **Super Admin:** registers with `SUPER_ADMIN_EMAIL` and verifies by email, then becomes Super Admin at first login.
- **December 5: Super Admin registered on the live site.** The Gmail verification email arrived, the account verified, and the one-time bootstrap made it Super Admin (one `super_admin_bootstrap` audit entry). Real email delivery is confirmed.
- **December 5: GitHub connected to the Vercel project** (repository `voxlbladetrading69-prog/scholars-records`, production branch `main`). Root Directory is set to `app`, and a GitHub-built production deploy succeeded. Deploy by pushing to `main` (or `vercel deploy --prod` from the repository root, no longer from `app/`).
- **Tests:** direct upload, cron and email-off: 23/23. Earlier suites still pass after the upload rework: 28/28, 64/64, 63/63, 117/117, 79/79. A real browser upload through the signed link worked.

## Super Admin lock and Staff confidentiality notice (December 5)

Decisions (the user's): there is only one Super Admin, nobody can be promoted to Super Admin, and the Super Admin can never be demoted, suspended or removed. New Staff get a notice that they now have Staff access, with the confidentiality and data-handling rules (Final Draft, Section 5.4 step 6). No idle timeout.

- **One permanent Super Admin:** the app already had no promotion path and refused removing or suspending a Super Admin. Migration 011 now enforces it in the database too (unique index plus trigger). To hand the role over in an emergency, the database owner disables the `protect_super_admin_update` trigger in the SQL Editor on purpose.
- **Confidentiality notice:** until a Staff member acknowledges it, every Staff tool is refused by the server (`403`, code `CONFIDENTIALITY_REQUIRED`), and the dashboard shows the notice above their own record instead of the Staff tabs. Acknowledging is audited once (`confidentiality_acknowledged`, with the notice version `2026-12-05`). Removing and re-giving the Staff role asks again. Staff Accounts shows "notice not yet acknowledged". The Super Admin is not asked.
- **Tests (December 5), on a throwaway local Postgres (embedded-postgres), never the live database:** new suite 23/23. Earlier suites, adapted to the single Super Admin: every check passed except those needing document storage, which was switched off for the local run (uploads, document views and what depends on them). The notice was also checked in the browser.
- `DATABASE_URL` accepts `?sslmode=disable` for a local database without TLS.

## UI redesign "Heritage maroon" and privacy notice (December 5)

The look changed; features and rules did not. Chosen by the user from three directions (navy, maroon, public-service).

- **Design system** (`src/styles.css`, tokens at the top): maroon `#7A1F2B` primary, gold `#C9A227` for lines only (never text), warm off-white background, EB Garamond headings with Source Sans 3 text. The lightest text colour is 6:1. Buttons, inputs and filters are at least 44px tall. No CIT-U seal or logo; the mark is a plain "SR" wordmark.
- **Layout:** compact top bar (name, role, Log out), a side menu (a Menu button on phones and tablets), and a page title per page. Pages have their own addresses (`#/overview`, `#/record`, `#/requests`, `#/account`, `#/staff/...`, `#/admin/...`). Staff and the Super Admin see "Office work", "Administration" and "My account" groups instead of the old row of tabs. Signed-out visitors get a short introduction beside the login card.
- **User dashboard** split into Overview, My record, My requests and Account (it was one 4,000px page).
- **Record form is a four-step wizard** (personal, academic, contact, verify and submit) with a required-fields meter, step validation, autosave as before, and a review list before submitting. Approved and under-review records show read-only details ("Not provided" instead of empty grey boxes).
- **Fixes from the UI review:** removed "no fees or delivery in this prototype" and "UNIFIED ACCESS"; no welcome toast on top of the record prompt; dates of birth shown as "March 14, 1999"; account status labels ("Active"); filter buttons announce their pressed state; the file request button says why it is disabled; messages appear as a dismissible toast; skip link and focus moved to the page title on each page change.
- **Privacy notice and terms of use** at `/privacy`, linked from the sign-up checkbox and the footer. Plain language: what is collected and why, who sees it, service providers (Vercel, Supabase, Google mail and fonts), retention (documents 90 days after the decision, data copies 7 days, deletion is anonymization), protection, RA 10173 rights, contact, and short terms. **Marked as a draft for the school's Data Protection Officer**; the DPO contact is still to be added. New sign-ups store notice version `2026-12-05-draft` (was `phase1-v1`; the version is in both `server/index.js` and `src/main.jsx`).
- **Checked in the browser** on the throwaway local database (desktop, 768px tablet, 375px phone, keyboard): no horizontal scrolling, focus visible, step validation stops on missing required fields, phone menu works.

### Design polish (December 5, later)

- **Design system written down:** `design-system/scholars-records/MASTER.md` (tokens, type, layout, components, copy rules, what is not allowed).
- **Staff pages:** the card's repeated title is now visually hidden (kept for screen readers) and the page subtitle dropped, so each page has one heading. Destructive buttons inside lists (Cancel closure, Archive, Remove Staff) are outlined red instead of solid red. Header buttons no longer wrap. Audit log filters line up in one row, and audit details read "Fee amount: 100" instead of "feeAmount: 100".
- **Everywhere:** skeleton loading cards instead of bare "Loading…" text. The side menu scrolls on its own on long pages. Every checkbox and radio row is a 44px target. On phones under 420px the Menu button is icon-only (still labelled for screen readers), and the office-hours editor stacks its time fields.
- **Checked** on the throwaway local database at 375px across 11 pages: no text under 4.5:1 contrast, no tap target under 44px, no horizontal scrolling.
- **Simpler Staff filters:** one shared `ViewSwitcher` for File Requests, Account Requests, Announcements and Closure Days. File Requests' nine views are grouped under labels (Queue, Payments, Yours, History) with counts. On phones, any filter with more than four choices becomes one labelled dropdown (grouped the same way) instead of five rows of wrapped buttons; shorter filters share one even row. Checked at desktop and 375px, and with the keyboard.

## Live demo data (December 5)

The user needs a working site and demo soon, and chose to **seed the live site with synthetic demo data**. This reverses the earlier "no demo seed on the live database" note, for the demo only.

- `scripts/seed-demo.mjs` updated for MFA (Staff log in with the code from the Dev Outbox), the confidentiality notice (demo Staff start with it acknowledged), and fees (Staff set fees, requesters send synthetic receipts, Staff confirm). It never changes System Settings. Seeding a non-local database needs `--live`.
- **Demo Staff use `+demo-` Gmail aliases** of the Super Admin's address (`DEMO_STAFF_EMAIL`), so their live sign-in codes reach the owner's inbox. Demo Users keep `@scholars-demo.test` (no code needed).
- `scripts/cleanup-test-data.mjs --demo` now also removes `+demo-` alias accounts, the demo Staff's announcements and closure days, and returns any request a demo Staff member had claimed to Pending (deleting the claimer used to break the "ongoing needs a claimer" rule, so the clean-up failed). Needs `--live` for a non-local database. Tested on a throwaway database: seed, refuse re-seed, report, apply (everything removed), seed again.
- **Seeded live December 5** through the local dev API (simulated email, so no real email was sent): 3 Staff, 9 Users, 9 account requests, 5 file requests, 3 announcements, 3 closure days, 1 synthetic document. The seed's own sessions were closed afterwards.
- **Demo guide:** `DEMO.md` (accounts, what each shows, a 10-minute walkthrough, reset commands).
- **Reset after the demo:** `node scripts/cleanup-test-data.mjs --demo --live --apply` from `app/`.

## MFA for Staff and the Super Admin by emailed code (December 5)

The first "after release" item (Final Draft Section 18, Phases.md). The user chose **email code** over an authenticator app.

- **How it works:** after the password, a Staff or Super Admin login (or an email verification that makes the Super Admin) emails a 6-digit code and shows "Enter your sign-in code". Staff and Super Admin tools stay closed on the server (`MFA_REQUIRED`) until the code is entered. One code per session: each new login needs a new code, and logging in elsewhere does not unlock other sessions. Plain Users have no extra step.
- **Rules:** the code works for 10 minutes, is stored only as a hash on its session, and allows 5 wrong tries, after which a new code is needed. "Send a new code" works once every 30 seconds. Successful and failed codes are in the audit log (`mfa_verified`, `mfa_code_failed`). Giving someone the Staff role already ends their sessions, so they always meet the code at their next login.
- **Email:** with `EMAIL_MODE=smtp` (live) the code is random and sent through Gmail; simulated mode always uses `123456` and the Dev Outbox shows it. With `EMAIL_MODE=off`, Staff and Super Admin tools cannot be opened (the message says to turn email back on).
- **Not included (still deferred):** recovery if a Staff member loses access to their email (the Super Admin can change their email), rate limiting and lockouts across logins.
- **Tests (December 5), throwaway local database only:** new suite 37/37 (bootstrap and login codes, server refusals before the code, wrong, malformed, too many, expired and resent codes, 30-second wait, separate sessions, Users unaffected, hashed storage, audit). Checked in the browser at desktop and 375px: code screen, error under the field, Staff pages after the code, Dev Outbox showing codes.

## Office hours, partial closures, fees and estimated ready date (December 5)

Asked by the user after comparing the site with the CIT-U Registrar's Office page (https://cit.edu/university-registrars-office/). The spec had "no fees or payment"; the user decided to add fees **without the site taking any payment**, and **regular processing only** (no express).

- **Office hours** are set per weekday with up to two sessions (a break), in System Settings. Default and live value: Monday to Friday 8:00–12:00 and 1:30–5:00, Saturday 8:00–12:00, Sunday closed. Pickup Dates may fall on any open day, so Saturdays are now allowed. The hours appear on the file request form, the closures card and pickup reminders.
- **Closures** have three kinds: closed all day (blocks Pickup Dates, as before), unavailable for part of the day (for example 2:00–4:00 PM for an event), and open only part of the day. Partial kinds are shown to users but do not block Pickup Dates.
- **Fees:** the Super Admin sets a default fee per copy for Transcript of Records and Certificate of Graduation (empty = Staff set the amount per request; "Other" is always set by Staff). The requester sees the total before submitting. Payment statuses: waiting for the fee, waiting for payment, receipt being checked, payment confirmed, no fee.
- **Payment proof:** the requester pays the University (cashier or its own payment portal, linked from the site if the Super Admin sets `payment_url`), then enters the official receipt number and date. Any Staff member with File Requests confirms it or returns it with a reason. The site never handles money or card details. Staff cannot mark a request Ready for Pickup until its payment is confirmed (or there is no fee). New Staff views: "Payments to confirm" and "Fee needed". Fee changes need a reason; every step is in the timeline and the audit log. Account deletion clears the OR number. Cancelling after paying tells the user to ask the office about a refund.
- **Estimated ready date:** regular processing, 10 working days by default (setting `processing_days`), counted from payment confirmation (or from submission when there is no fee), skipping closed weekdays and full-day closures. Saturdays count because the office is open.
- **Live setup still needed:** the Super Admin should enter the real fees and, if wanted, the payment portal link in System Settings. Until fees are set, every new request waits for Staff to set its fee.
- **Tests (December 5), throwaway local database only:** new suite 41/41 (hours validation, Saturday and Sunday Pickup Dates, fees, receipt send/return/confirm, Ready for Pickup gate, waived fee, estimates, partial and full-day closures). Checked in the browser: request form fee preview, payment box, Staff payment panel, office hours editor.

## UI redesign, day 1 of 7 (December 5)

Plan, decisions and photo list: `UI Redesign Brief.md` (demo due December 12). Unbranded proposal: no university name, seal or logo.

- **`main.jsx` split into modules** with no behaviour change: `lib/` (api, format, navigation), `components/` (ui, LedgerBackground, PhotoSlot), `pages/` (public, landing, user/*, staff/*, admin), `App.jsx`. Checked by script: every original line is kept, and no module uses a name it does not import. Production build passes.
- **New tokens:** Fraunces (headings) and Plus Jakarta Sans (body), off-white background, larger radii, softer shadows, gold tints. These apply to every page.
- **New packages:** `lucide-react` (icons) and `motion` (animation). The existing hash router stays.
- **Landing page (`/`)**, signed out: floating pill nav, hero with a rotating word, animated sample request tracker, "Record verified" and estimated-date cards, photo placeholder, and the interactive "ledger" background (lens follows the pointer, click ripple, off under reduced motion). Checked in the browser at desktop and phone sizes.
- **Log in / Create account** now live at `#/login` and `#/register`: split layout with the form and a photo panel (hidden on phones). The Dev Outbox still shows in development.
- **Photos:** placeholders until the user sends real ones; add them in `components/PhotoSlot.jsx`.
- **Not yet checked:** the signed-in User and Staff screens with the new fonts (the live database has no test accounts; use the throwaway local database next time).
- **Build note:** the bundle is now over 500 kB, so plan code splitting for the polish day.

## UI redesign, day 2 (December 5)

Plan revised to use the design skills at every step (`UI Redesign Brief.md`, section 7). Direction and critique: `design-system/scholars-records/day2-direction.md`.

- **Skills used:** `ui-ux-pro-max` (design system, typography, landing and UX guideline searches), `design-critique` (landing hero), `design-system` (MASTER.md), `frontend-design` (app shell).
- **Decisions (user, December 5):** keep maroon + gold and Fraunces + Plus Jakarta Sans; **two user-selectable looks, Classic and Vivid**, saved in the browser only (`localStorage` key `sr-theme`; default Vivid, or Classic when the device asks for reduced motion). Documented in `MASTER.md`, "Themes".
- **Theme system:** pre-paint script in `index.html`, `lib/theme.js` (`useTheme`, `useMotionAllowed`), theme tokens in `styles.css`, `ThemeSwitch` (radio group, 44px tap areas) on the landing nav, auth page and app sidebar.
- **Critique fixes:** hero motion plays once and pauses on hover/focus; Classic stops all motion (pause control for WCAG 2.2.2); rotating word crossfades (no empty line); "Estimated ready" chip no longer looks like a button; same "Create account" label; 13px minimum in cards; 44px footer link.
- **Signed-in shell (`components/AppShell.jsx`, `shell.css`):** desktop sidebar whose active page is a "folder tab" joined to the white content sheet; phones get a top bar, a drawer (Escape closes) and a bottom tab bar (first four pages). Calm ledger background. Checked as demo User at desktop and 375px, in both looks.
- **Local test setup for UI checks:** `app/scripts/local-test-api.mjs` (launch config `local-test-api`, port 4100) runs the API against a throwaway local Postgres on port 5433 with storage off and email simulated; the client is `web-local-test-api` (port 5174). The embedded Postgres runner lives outside the repo; it must create the `anon`, `authenticated` and `service_role` roles before the migrations. `seed-demo.mjs` stops at the first document upload when storage is off, after creating the demo Staff and the first Users.
- **Not done yet:** shared drawer/modal/timeline/empty-state components (built on days 4–5 with the screens that use them); Staff screens not yet checked in the new shell.

## Accessibility baseline (December 5)

- **Tool:** the Axe plugin is installed, but its MCP server failed to connect. Scans used the same open-source axe-core engine (v4, WCAG 2.0–2.2 A/AA plus best practices), run in the browser pane.
- **Scanned:** landing page (Vivid and Classic), `#/login` and `#/register` (both looks), and as demo User the Overview and My requests pages at desktop and 375px, including the phone drawer.
- **Found and fixed:** brand links had an `aria-label` that didn't contain their visible text (landing nav, app sidebar, phone top bar), so the labels were removed and the visible text is now the name. The log in and create account pages had no level-one heading, so the card title is now an `h1`.
- **Result:** 0 violations on every scanned page. Gradient text and glass cards were checked by hand because axe can't measure their background.

## UI redesign, day 3: hero rethink and landing sections (December 5)

- **Hero (user decision: rethink).** `frontend-design` flagged the rotating word as a common AI-generated tell. It is now a fixed headline ("Request your transcript online and know when it’s ready."), with no eyebrow label and no `→` on buttons. The visual is one paper request slip (perforation, punched notches) using the app's real status labels. Its steps advance once, then a "Ready for Pickup" rubber stamp lands. In Classic it shows already stamped and still. The verified badge, date chip and bobbing were removed.
- **Sections (`pages/landing-sections.jsx`):**
  - What changes: a before/after ledger.
  - How it works: 3 numbered steps.
  - What you can request: Transcript of Records, Certificate of Graduation and Other, with live processing time and fees.
  - Three ways to get verified.
  - Private by design: the one maroon band, RA 10173.
  - Office hours: a live open/closed line, the weekly table with today marked, the office photo slot and upcoming closures.
  - FAQ: native `<details>`.
  - A final call to action over the graduation photo slot.
- **Nav links:** the nav has in-page links on wide screens. They scroll with JavaScript and focus the section heading, because the router owns the URL hash.
- **Dropped from the brief's list:** the marquee strip (`ui-ux-pro-max`: continuous decorative motion should be avoided) and the separate interactive tracker (it repeated the hero slip).
- **New public endpoint:** `GET /api/public/office-info`. No login needed and read-only. It returns office hours, time zone, processing days, the fee per copy, and up to 5 upcoming published closures (title, dates and times only; no details, authors or ids).
- **Skills used:** `frontend-design` (hero plan and AI-tell check), `ui-ux-pro-max` (`--domain landing`: Trust & Authority order and transparent fees; `--domain ux`: motion limits), `ux-copy` (consistent app terms, verb-first buttons, no repeated rows in the request cards).
- **Checked:** both looks at 1366px and 375px in the browser pane. axe-core shows 0 violations, there is no horizontal scroll at 375px, and the nav jump scrolls and focuses the heading.
- **`ui-compare` (from published conventions; UXKIN not connected):** compared with GOV.UK service start pages, transcript-ordering services and university registrar pages. Suggested next: a "What to have ready" list, office contact details (needs a setting), and a "Track a request" entry for returning users. **Polished (`ui-polish`):**
  - Added a "What to have ready" list under How it works, using the record wizard's field names.
  - Added "Already sent a request? Log in to track it" in the hero. It opens log in, then My requests: the flag `sr_after_login` lives in sessionStorage and is read in `App.jsx` `onAuth`. Checked end to end as demo User on the local test setup.
  - Contact details are left out until a setting exists.
  - axe shows 0 violations in both looks at 1366px and 375px.
- **Axe MCP server:** it needs a Deque account, either a token from `npx @deque/axe-auth` or an `AXE_API_KEY`. Neither is set up, so it closes on start. Run `/axe-accessibility:mcp-setup` to connect it.
- **Not done yet:** the abroad FAQ (open question A2); an office location line (needs a Super Admin setting, not in the spec yet). Auth pages still show the old "Verify once." quote; that's day 4.

## UI redesign, day 4: dashboard, record form, auth pages (December 5)

- **Dashboard (`pages/user/overview.jsx`, `dashboard.css`):**
  - A verification band: a green seal once approved, otherwise the step tracker.
  - "Your requests" shows the 3 latest file requests as rows (status pill, Pickup Date or estimated ready date), or an empty state. Approved Users get "Request a document" and "Ask for a correction".
  - "Office today" gives the live open/closed line and the next closure. It shares `lib/office.js` with the landing page; `/api/closure-days` now also returns `timeZone`.
  - Feature tiles show only before approval. Request counts showing "0" were removed.
- **Record form:** finished steps show a green check (step config now lists each step's required fields), the form is capped at 760px, and the all-caps "YOUR RECORD" label was removed from the login prompt dialog.
- **Auth pages:** log in shows a still, stamped request slip over the photo; create account shows the "What to have ready" checklist (shared `HAVE_READY`). The old "Verify once." quote was removed.
- **Shared:** buttons with an icon get an 8px gap (`button:has(> svg)`).
- **Checked:** as demo Users Maria (approved, with one synthetic Transcript request filed on the local DB) and Andrea (draft, date of birth filled in to test autosave and the step check). Both looks, 1366px and 375px. axe-core shows 0 violations.
- **`ui-review` findings, all fixed (`ui-polish`):**
  - Before approval, the dashboard shows one record block: `RecordPrompt` now takes children, and the step tracker sits inside it without the status pill (`ProgressBar showStatus={false}`). The approved band is unchanged.
  - Phone record stepper: 4 equal 44px buttons. Step names are visually hidden but still read by screen readers, and the step title shows the current one.
  - Removed the Overview subtitle (App renders a subtitle only when a page has one).
  - The step bar and meter are capped at the form's 760px.
  - Re-checked as Andrea at 1366px and 375px in both looks: axe-core shows 0 violations.

## UI redesign, day 5: My requests, document request form, Account (December 5)

- **My requests (`pages/user/requests.jsx`, new `requests.css`):**
  - The list comes first now: "Document requests" and "Account requests" panels, then the form.
  - Each row shows an icon for the type, the reference number, and one line on when to expect it (Pickup Date or estimated ready date). The " · " meta strings are gone.
  - A row opens in place (`aria-expanded`). The details show the facts (requested, copies, purpose), any note from the office, and a vertical history with the current step marked.
  - The payment box stays visible under its row, because it is the step the User acts on.
  - Cancelling asks inside the row ("Cancel request" / "Keep request"), not in a browser `confirm()`. Focus moves to "Keep request" and comes back afterwards.
  - Empty states: "No requests yet" when there are none, and "No document requests open" when only account requests exist.
- **Document request form:** the dropdown became three cards (radio inputs in a fieldset), each showing its fee per copy or "You already have one open". The right-aligned hours table was replaced by one plain sentence. The button now says "Send request", with an icon.
  - The dashboard's "Request a document" opens My requests at the form (`sessionStorage sr_focus`, after the app shell's focus on the page title).
- **Account (`pages/user/account.jsx`, new `account.css`):**
  - A profile header: initials, name, email, and Account and Record status. The role is shown only for Staff and Super Admin.
  - Separate panels: "Sign-in email", "Password" (counts the characters still needed for 12), and "Your data". "Your data" holds "Get a copy" and a red-edged "Delete your account"; its cancel button now says "Keep my account".
- **Error states:** new `LoadError` in `components/ui.jsx` ("We couldn’t load …", plus Try again). Before this, a failed load on the User pages or Account settings left a loading skeleton forever.
- **Copy:** User-facing text says "document requests" (the prompt, the locked tile, and the subtitles for My requests and Account). Staff screens keep "File Requests".
- **Checked:**
  - As Maria (approved, one request): opened a row, the cancel prompt, choosing a card, and the jump from the dashboard to the form.
  - As Carlo (no record, no requests): the locked prompt and the empty state.
  - Forced a failed account load in the browser, then Try again.
  - Both looks, 1366px and 375px. axe-core shows 0 violations on My requests, Account and Overview.
- **Not changed:** the request detail opens inline, not in a side drawer as the brief suggested. Inline works the same way on phones and keeps the history next to its row.

## UI redesign, day 6: Staff and Super Admin screens (December 6)

- **New shared components (`components/ui.jsx`), styled in the new `staff.css`:**
  - `StatCards`: counts that double as filters. Each card is a toggle button (`aria-pressed`). Payment and fee counts are amber, Not Collected is red.
  - `QueueTable`: a work queue as a table with a sticky header inside its own scroll area. The first cell is a real button ("Open …", with a hidden prefix), and a click anywhere else on the row opens it too. Columns marked optional hide at 700px and below, and the reference cell then shows the type on a second line. The plain variant (audit log) has no open button, and its scroll area can take keyboard focus.
  - `Drawer`: a side panel built on `<dialog>` and `showModal`. Focus moves in and Tab stays inside it. Escape or a click on the backdrop closes it, and focus goes back to the row.
- **Account Requests and File Requests:** each has a "Queue" panel with stat cards, view tabs and a queue table. The request detail opens in a drawer with a Close button. History lines read "date, by actor", with the reason on its own line. File Requests keeps Mine, Handled and Closed under "More views", next to Include archived, and shows the Pickup Date or Payment column depending on the view.
- **Record Lookup:** a "Search records" panel with a searching state. Results show in a queue table (name, ID, program, class of, record), and the record opens in a drawer.
- **Announcements and Closure days:** empty-state text, Plus icons, and meta sentences without " · ". Archive is a secondary button. Each closure shows a date tile.
- **Super Admin:**
  - Staff Accounts lists "Staff and Super Admins" first: role and suspended pills, and permission chips. "Give someone the Staff role" uses a permission fieldset.
  - Removing a Staff member now asks first: "Remove X from Staff? They are signed out, their staff tools close, and any file requests they claimed go back to Pending. Their User account stays, and you can give the role again later." This matches what `/api/staff/remove` does.
  - The audit log is a plain queue table. System Settings has one section per topic, including a new "Pickup, archive and retention" section, and a save bar with "Discard changes".
- **Copy:** small labels (`.detail-kind`) replace the uppercase eyebrows on the Staff notice and the public pages. "MFA" is written in capitals.
- **`ui-review` findings, all fixed:**
  - At 375px the File Requests view tabs widened the page to 446px. The tab text now wraps, and every Staff and Super Admin page fits 375px.
  - Removing a Staff member took one click. It now asks first, as above.
  - axe flagged the audit table's scroll area, which keyboard users couldn't reach. It can take focus now.
  - axe flagged on phones that the open button's accessible name didn't match its text (`label-content-name-mismatch`). The button now uses a hidden prefix in place of `aria-label`.
- **Checked:**
  - Signed in as Rhea, Felix, Nina and the Super Admin, in both looks at 1024 to 1366px and at 375px.
  - The drawer: focus moves in, Escape closes it, and focus returns to the row.
  - axe-core shows 0 violations on every Staff and Super Admin page. On phones the check covered the queues and Record Lookup with results.
- **Photos (added December 6):**
  - The user was told the photos on the university's Facebook page may be used.
  - Three photos are in `app/public/photos/` as WebP files of about 80 to 220 KB: `hero` (a solar rooftop), `graduation` (caps and gowns from behind) and `auth` (the building at night, with the bus and the school name on its side trimmed off).
  - The hero and graduation photos keep the university's watermark, so the "no school branding in photos" rule from the brief no longer holds for them. The landing footer says "Photos: CIT University, used with permission."
  - No photo fits the office slot (a counter or service window), so it keeps its placeholder. The raw files stay in `/photos/`, which git ignores.
  - axe-core shows 0 violations on the landing, log in and create account pages, in both looks, at 375px and 1024px.
- **Local only:** the Super Admin account (`it-admin@example.test`) and the extra seed data (account and file requests, announcements, closures) exist only in the local test database. They were made with synthetic people through the API.

## Alumni news and events: Announcements extended (December 6)

**Show this in the demo.** The existing Announcements feature (Final Draft, Section 11 G) now covers alumni news, events, opportunities and office notices. The user asked for it on December 6 and chose: extend Announcements (not a separate feature), allow posts on the public site, blog-style posts with a cover photo, and no notifications.

- **Post types:** News, Event, Opportunity and Office notice (for example, disruptions announced ahead of time). Events have a start, an optional end and a place, entered in the office's time zone. Any post can have an optional summary, a link with its own button text, and a cover photo with required alt text.
- **Who sees what:** signed-in accounts see every published post. A "Show on the public site" box (ticked by default for new posts) also shows a post to anyone, without logging in. Posts from before this change stay signed-in only. The author always shows as the Registrar / Alumni Office, never a Staff name.
- **Where posts appear:**
  - The public **News and events** page (`#/news`, and `#/news/<id>` for one post), with type filters.
  - A **"Latest from the office"** section on the landing page (the 3 newest public posts, pinned first; hidden when there are none) and a "News" link in the landing nav.
  - A new **News and events** item in the signed-in menu. Phones show it in the bottom tab bar, and Account moves into the menu.
  - **"From the office"** on the Overview (4 latest, linking to the full page). This replaces the old full-text announcement list.
- **Staff editor (Announcements page):** type cards, title, summary, text (blank lines make paragraphs, "- " lines make lists, web addresses become links; no HTML), event details, link, and cover photo with a preview, replace and remove. Photos are resized in the browser (at most 1600px, WebP, 700 KB or less), which also strips their metadata. The list shows a thumbnail, the type, and whether the post is Public or for logged-in users, with a "See it as users do" link.
- **Server:**
  - New public routes `GET /api/public/announcements` and `/api/public/announcements/:id`, which return public posts only.
  - New signed-in route `GET /api/announcements/:id`.
  - `GET /api/announcements/:id/cover`: public posts' covers are cached publicly. Other covers need a logged-in account, and drafts need Staff with the announcements permission.
  - `PUT` and `DELETE /api/staff/announcements/:id/cover`. The server checks the image's first bytes (JPEG, PNG or WebP only).
  - Links must be http(s). Each cover change is in the audit log.
- **Demo seed:** `scripts/seed-demo.mjs` now posts an event (pinned), news with a cover photo, two opportunities (one for logged-in users only), office notices and a draft event. The local test database has the same posts, plus covers from the user's photos.
- **Checked on the local test database:**
  - API: validation, public versus signed-in posts, a private post returning 404 publicly, covers, and covers going away when a post is archived.
  - The editor end to end, including a cover upload and editing a post.
  - As Maria: the Overview and the members-only post.
  - Signed out: the landing section and the public page.
  - Both looks, at 375px and 1024px. axe-core shows 0 violations on the News page, an article, the landing page, the Overview and Staff Announcements with the editor open.
- **Live demo posts (December 6):** after migration 014 was run, the demo posts were added to the live database through the API as Nina: the homecoming event (pinned, with a cover), news with a cover, study abroad with a cover, and a members-only job post. The two existing notices became public office notices. Nothing was deleted. The live Vercel site shows them in the new layout only after this code is pushed and deployed.
- **Photos:** the user is fine with school branding in the photos (December 6). The hero is now the "Welcome Home" building (`photos/next images/h.jpg`). The office hours section uses "empty library" (`photos/next images/empty library.jpg`, no people, no watermark) until a photo of the office counter turns up. Its alt text says it is the library.

## UI redesign, day 7: accessibility, code splitting, end-to-end check (December 6)

- **Code splitting:** each page group (landing, log in / create account and email links, News, User area, Staff and Super Admin) now loads on first visit (`React.lazy` in `App.jsx`). In a production build the first download drops from 676 KB to 191 KB (63 KB gzipped). Local builds look bigger because `app/.env` sets `NODE_ENV=development`, which bundles the development React; Vercel builds use production React.
- **Fixed because of the split:**
  - The ledger background's styles lived in `landing.css`, so a signed-in page opened directly (such as Record Lookup after a reload) put the page content into the 268px menu column. The styles moved to `ledger.css`, loaded with the background component.
  - A tab left open across a new deploy asks for page files that no longer exist, which gave a blank page. The app now reloads once to pick up the new version; if that fails too, it shows "We couldn’t load Scholars Records" with Try again, never a blank page.
- **Accessibility sweep (axe-core, WCAG 2.2 AA and best practice):** every page, both looks, at 1024px and 375px, signed out and as a User, Staff (Rhea, Nina) and the Super Admin, including the sign-in code step and the email-link pages. 0 violations and no sideways scrolling after these fixes:
  - The email-link pages (verify email, reset password, confirm email change) and the sign-in code card had no h1. Their titles are now h1 at card size (`.card-title`).
  - Staff Accounts on phones: the row buttons were 4px wider than the screen; they now wrap.
- **Keyboard focus:** every control on every page was focused and checked for a visible ring (about 1,100 controls, both looks). Fixed: the landing buttons, the Staff stat cards, the "Open" links in Staff queues and the selected view tabs had their own shadow, which hid the focus ring. Reduced motion is handled in code (Classic by default, motion off, transitions off); the OS setting could not be simulated in the test browser.
- **End-to-end on the local test database (production build):** a new synthetic user signed up, confirmed the email from the Dev Outbox, filled the record wizard and submitted it; Rhea approved it; the user requested a Transcript of Records; Felix claimed it and set a fee ("Mark Ready for Pickup" stays disabled until payment); the user sent an official receipt number; Felix confirmed the payment and marked it Ready for Pickup with a Pickup Date. All steps worked.
- **Message fix:** "Payment confirmed. Estimated ready by …" and "Marked Ready for Pickup from …" showed raw dates (2026-12-17). They now read "Thu, Dec 17, 2026".

## Deferred (decided December 4; do before handling real alumni data at scale)

- **Own email domain:** Gmail SMTP works, but a school or own domain (with SPF/DKIM) would keep messages out of spam and look more official.
- ~~MFA for Staff and Super Admin~~ — done December 5 (emailed code; see above).
- **Login protection:** rate limiting, temporary lockouts, CAPTCHA, generic messages.
- **Least-privilege database role** for the app, so its connection cannot change the schema or drop the audit triggers.
- **Malware scanning** of uploads.
- **Orphaned uploads:** a file sent to Storage whose upload is never completed stays in the bucket. A clean-up of unrecorded objects should be added to the daily job.
- **Idle session timeout:** not wanted for now (decided December 5).
- **Real alumni data:** the spec says none before MFA. Until then the live site holds synthetic or test accounts only.
- **CIT-U approval** to hold real alumni data (RA 10173), ideally through its Data Protection Officer.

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

## Phase 6 — Testing and demo readiness: complete (November 28)

### Built

- **Security baseline (Section 14).**
  - Headers on every response: `nosniff`, `X-Frame-Options: DENY`, `no-referrer`, `no-store`.
  - In production: plain HTTP is refused, HSTS is sent, the app trusts one proxy hop for HTTPS, and the session cookie gets `Secure`.
  - CSRF: every state-changing `/api` request must carry `X-Requested-With: ScholarsRecords`, and its Origin, when sent, must be `CLIENT_ORIGIN`. Otherwise it gets 403 `CSRF_BLOCKED`. The frontend sends the header on every call and upload.
- **Suspend and reactivate (Sections 4.1, 5.7, 5.8).**
  - Staff with Account Requests can suspend a User. Only a Super Admin can suspend or reactivate Staff. A Super Admin is never suspended, and no one can suspend themselves.
  - A reason is required. Sessions end at once, and the person sees the reason at login, but only after a correct password.
  - A suspended Staff member's claimed file requests go back to Pending.
  - Revoking an approval has an "Also suspend the account" option.
  - Controls are in the request detail, Record Lookup (with a Suspended pill), and Staff Accounts.
- **Internal notes (Section 12 D).**
  - Staff-only notes on any account request, with author and time. Never shown to the user, and left out of the data copy.
  - The note text is kept out of the audit log; only "note added" is logged. Notes about a person are erased when their account is deleted.
  - Staff cannot add notes to their own request.
- **Super Admin bootstrap is now strictly once.** Besides "no active Super Admin", it now also requires that no `super_admin_bootstrap` entry was ever logged. Before, if the bootstrap account had been removed, a new account with `SUPER_ADMIN_EMAIL` could bootstrap again.
- **Demo data.** `app/scripts/seed-demo.mjs` creates a demo dataset through the API, so reference numbers, timelines, and audit entries are real:
  - 3 Staff with different permission sets and 9 Users, all at `@scholars-demo.test`;
  - records in every verification status (not started, draft, under review with a document and a note, returned, rejected, approved, approved then suspended);
  - file requests in Pending, Ongoing, Ready for Pickup, Released, and Cancelled;
  - pending correction, pending and completed data copy, pending deletion;
  - published, pinned, and draft announcements; full-day, reduced-hours, and draft closure days.
  - It refuses to run twice, and gives no one the Super Admin role.
- **Test-data clean-up.** `app/scripts/cleanup-test-data.mjs` reports the automated-test accounts (`@example.test`, or `@scholars-demo.test` with `--demo`) and deletes nothing unless run with `--apply`. It removes their Storage files first, then the accounts, then their Dev Outbox emails. It never touches a Super Admin or the `SUPER_ADMIN_EMAIL` account. As of November 28 it reports 86+ test accounts; nothing has been deleted.

### Fixed during Phase 6

- Date of birth showed one day early everywhere (Record Lookup, the wizard, corrections, the data copy). `pg` returns `date` columns as local-midnight Date objects, and `toISOString()` moved them back a day in UTC. The database values were correct. It now uses the same `isoDate()` helper as Pickup Dates. Since the wizard loads the displayed value, saving a draft could have shifted the stored date by a day each time; only synthetic records exist, so nothing real was affected.

### Phase 6 decisions (November 28)

- Of the spec gaps found, only suspend/reactivate and internal notes were built (the user's choice).
- Decided and built December 5: one permanent Super Admin and the Staff confidentiality notice (see below). Idle timeout not wanted for now.
- CSRF uses a custom header plus an Origin check, not tokens (the user's choice).
- Test data: the demo seed is added; e2e accounts are kept, with a report-only clean-up script (the user's choice).

### Phase 6 test results (November 28)

`e2e-phase6`: 79/79 pass.

- **Permission matrix.** It covers all 35 permission-guarded routes and all 11 Super Admin routes. Each permission was switched off on its own Staff account, and the server refused every route that needs it. Logged-out requests get 401. A plain User gets 403 on every Staff and Super Admin route. Staff with every permission get 403 on every Super Admin route. A permission switched off takes effect on the very next request.
- **Security.**
  - CSRF is blocked without the header and from a foreign Origin, and reads still work.
  - The security headers are present, and the session cookie is HttpOnly and SameSite=Lax.
  - JSON bodies over 1 MB get 413.
  - A second server started with `NODE_ENV=production` refused plain HTTP, sent HSTS over HTTPS, and set a `Secure` cookie.
  - Uploads: without a session, over 5 MB (413), the wrong type, and content that doesn't match its type are all refused.
  - The bucket is private: public and unsigned URLs fail. A signed link works at once, the view is logged, and the link stops working after 60 seconds.
- **Suspension and notes.** The cases above, plus the audit log entries.
- **Audit and privacy.** Direct SQL `UPDATE` and `DELETE` on `audit_logs` fail. No peer or search routes exist for Users. Announcements need a login and carry no email addresses.

Earlier suites were rerun with the CSRF header:

- 28/28 user flow, 64/64 Staff flow, 63/63 file requests, 117/117 Phase 5.
- Phase 4 ran 57/58. It is the same test-date overlap as before: 3 leftover pickups instead of 1.

Browser, as demo Staff (Rhea Registrar):

- internal notes list, and adding a note;
- the suspend form, with its button disabled until a reason is entered;
- a suspended account in Record Lookup (pill, reason, Reactivate);
- the corrected date of birth.

### Success measures (Final Draft Section 19), with evidence

| Measure | Evidence |
|---|---|
| One login page routes all three roles | `/auth/me` returns user / staff / super_admin from the same login (e2e-phase6); dashboards checked in the browser in earlier phases |
| Registration always makes a User; no self-elevation | `role` in the sign-up body, the record save, and Staff assignment is ignored (e2e-phase6) |
| Users maintain their own records; unverified accounts are limited | e2e user flow 28/28; locked features (Phase 2) |
| Staff verify and maintain records privately | e2e-staff 64/64; no peer or search routes for Users (e2e-phase6) |
| Every rejection, return, declined correction, discarded file, and revoked approval shows a Staff reason | Reason required by the server and shown in My Requests (e2e-staff, e2e-files, e2e-phase5) |
| Claimed file requests are exclusive | A second Staff member is refused (e2e-files, e2e-phase6) |
| File request lifecycle | Every status covered (e2e-files 63/63) |
| Every request is trackable in My Requests | e2e-files, e2e-phase5 |
| Super Admins give and remove the Staff role | e2e-staff |
| Super Admin bootstrap only through `.env`, only once | One `super_admin_bootstrap` entry; no API grants Super Admin; strict once-only check added |
| Audit entries cannot be edited or deleted | Direct SQL update and delete refused (e2e-phase6) |
| Documents and records are not exposed publicly | Private bucket, signed links expiring after 60s, permission matrix (e2e-phase6) |

The one measure not covered end to end through the browser is the Super Admin screens. The API side is tested, but no test account has been promoted to Super Admin for a browser session.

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
- Put the app behind an HTTPS proxy that sets `X-Forwarded-Proto` (the server already refuses plain HTTP and sets `Secure` cookies in production)
- Login rate limiting and temporary lockouts
- MFA for Staff and Super Admin accounts
- Upload validation and malware scanning appropriate to deployment
- Supabase production security-policy review
- A least-privilege database role for the app. `DATABASE_URL` currently connects as a role that can change the schema (it ran migration 005 directly), so anyone holding it could drop the append-only audit triggers. The app's role should only read and write its tables and insert into `audit_logs`; migrations run separately with an admin connection.
- Run `node scripts/cleanup-test-data.mjs` (and `--demo`) and review the report before applying, or start from a fresh database

## Important development rules

- Do not use the old `Mockup UI` directory.
- Do not add a public alumni directory or user-to-user search.
- Keep roles server-controlled; never trust a role supplied by the browser.
- Keep supporting documents private.
- Run SQL migrations in numeric order.
- Use fictional test identities only during prototype development.
