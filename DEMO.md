# Scholars Records — demo guide

Live site: https://scholars-records.vercel.app

The live site holds **synthetic demo data only** (made by `app/scripts/seed-demo.mjs`). Every demo account uses the password **`Demo-Records-2026!`**.

## Before the demo (once)

1. **Check the demo posts exist** on the public News page (`/#/news`). Migration 014 is already run on the live database (December 6). If you reset and re-seed, the seed creates the posts again.
2. **Log in as the Super Admin.** After the password you'll be asked for a 6-digit code. It arrives in your Gmail. If it lands in spam, mark it "Not spam" so later codes reach your inbox.
3. **Log in once as Rhea** (below) to check that a demo Staff code reaches you too.
4. **Optional: set the fees** in System Settings (Transcript of Records, Certificate of Graduation). If you leave them empty, each new file request waits for Staff to set its fee, which you can also show.
5. **Use separate browser windows** (or one normal and one private window) to be logged in as two roles at once, such as a User and Staff.

## Accounts

### Staff (sign-in code goes to your Gmail)

Demo Staff log in with your own Gmail address plus a `+demo-` tag, for example `yourname+demo-rhea@gmail.com`. Gmail delivers those addresses to your inbox.

| Log in as | Title | Can do |
|---|---|---|
| `…+demo-rhea@gmail.com` | Records Officer | Account Requests, supporting documents, Record Lookup and editing, File Requests, audit log |
| `…+demo-felix@gmail.com` | Releasing Clerk | File Requests, Record Lookup |
| `…+demo-nina@gmail.com` | Office Coordinator | Announcements, Closure Days |
| Your Super Admin Gmail | Super Admin | Everything, plus Staff Accounts, audit log, System Settings |

### Users (no code needed; fake `@scholars-demo.test` emails)

| Log in as | What you'll see |
|---|---|
| `maria.santos@scholars-demo.test` | Approved. Transcript **Ready for Pickup** (₱300 paid), certificate **Released**, a correction request pending, a data copy ready |
| `grace.lim@scholars-demo.test` | Approved. Transcript with a receipt **waiting for Staff to confirm**, an "Other" request waiting for its fee |
| `ramon.villanueva@scholars-demo.test` | Approved, with an account deletion request pending |
| `jose.reyes@scholars-demo.test` | Verification **under review**, with a supporting document |
| `andrea.cruz@scholars-demo.test` | Verification **returned for correction** |
| `paolo.garcia@scholars-demo.test` | Verification **rejected** |
| `liza.mendoza@scholars-demo.test` | Record **draft** in progress, good for showing the record wizard |
| `carlo.bautista@scholars-demo.test` | Signed up only, record not started |
| `teresa.aquino@scholars-demo.test` | **Suspended**, so login is refused with the reason |

Users with fake emails can't use "Forgot password" (the email can't be delivered).

## A 10-minute walkthrough

1. **Landing and sign-up.** Show the landing page and the privacy notice. To sign up live, use another `+demo-` alias of your Gmail (such as `yourname+demo-guest@gmail.com`). The verification email arrives in your inbox, and the reset step removes the account later.
2. **Record wizard (Liza).** Continue the draft, show autosave and the progress meter, choose a verification method and submit.
3. **Staff review (Rhea).** Enter the emailed code. In Account Requests, open Jose: re-enter the password to view his document, add a note. Approve Liza's new request. Show "first decision wins" and that Staff never see their own requests.
4. **Requester view (Maria).** Overview with "From the office", News and events, My requests with the timeline, the Pickup Date, office hours, and the closure notice. Start a new file request and show the fee preview and the estimated ready date.
5. **File handling (Felix).** In File Requests, use the grouped filters. Confirm Grace's receipt, claim her "Other" request, set its fee, and mark a paid request Ready for Pickup with a Pickup Date.
6. **Alumni news and office notices (Nina). Don't skip this: it's new.** Signed out first, show "Latest from the office" on the landing page and the public News page (News link in the top bar). Then, as Nina, in Announcements make a **New post**: pick **Event**, add a start time and place, a link with button text, and a cover photo with its description, leave **Show on the public site** ticked, and publish. Open it with "See it as users do". Point out the members-only job post: logged-in users see it, the public News page doesn't. Then add a partial-day closure ("unavailable 2:00–4:00 PM").
7. **Super Admin.** Staff Accounts and permissions, the audit log (every view and decision is recorded), and System Settings (office hours with a break, fees, processing days).

Questions you may get:
- **Payments:** the site never takes money. The requester pays the University and enters the official receipt number, and Staff confirm it.
- **Privacy:** there's no public directory and no search between users; documents use short-lived links and every view is logged.

## After the demo: reset

Run these from `app/`. They need `DATABASE_URL` in `app/.env` pointing at the live database. The first only reports; nothing is deleted without `--apply`:

```powershell
node scripts/cleanup-test-data.mjs --demo --live
```

```powershell
node scripts/cleanup-test-data.mjs --demo --live --apply
```

This removes every `@scholars-demo.test` account and every `+demo-` alias account (including any you made during the demo), with their requests, documents, announcements and closure days. Your Super Admin account and anything else are not touched. Audit entries stay, as required.

To seed again, run `npm.cmd run dev` from `app/`, which uses simulated email. Then run this in another terminal:

```powershell
$env:DEMO_STAFF_EMAIL = "yourname@gmail.com"; node scripts/seed-demo.mjs --live
```

Use your Super Admin Gmail, without a `+`.
