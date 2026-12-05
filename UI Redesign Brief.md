# UI Redesign Brief — Scholars Records

Status: **day 1 built (commit `2ad2890`); plan revised December 5 to use the design skills at every step (section 7).** Photos pending.
Demo deadline: **Saturday, December 12, 2026** (7 days from December 5).

Goal: a light, ergonomic, visually rich UI with **SugboNow-level motion and "specialness"** and an **iSkolar-style living background**, without changing what the app does or loosening any privacy rule in `Final Draft.md`.

---

## 1. Decisions so far

| Topic | Decision |
|---|---|
| Branding | **Unbranded proposal.** No university name, seal or logo anywhere. "Scholars Records" is our own product name and stays. Text says "the University" and "Registrar / Alumni Office". Photos must not show school signage or logos. |
| Mood | **Light.** Calm, ergonomic, readable surfaces; the energy comes from motion, depth and the background, not from dark colours. |
| Dark mode | Not for the demo. Tokens are set up so it can be added later. |
| Motion | SugboNow-level: hero animation, rotating headline word, floating cards, scroll reveals, marquee, interactive sample tracker, hover lift. Everything respects "reduce motion". |
| Background | Our own take on iSkolar's (see section 3). |
| Icons | Lucide icons on buttons, nav, status chips, and empty states where they help. |
| Colours | Keep a refined maroon as the main colour, with warm gold as an accent. Maroon is a common academic colour, not a trademark, so it is safe for an unbranded proposal. Lighter tints are used for backgrounds. |
| Type | **Fraunces** (soft modern serif) for display headlines, **Plus Jakarta Sans** for everything else. That is friendlier and more "product" than the current EB Garamond / Source Sans. |
| Tech | Plain CSS + tokens (no Tailwind). Add `react-router-dom`, `lucide-react`, `motion`. Split `main.jsx` into files first. |

## 2. What the reference sites do well (summary)

- **SugboNow**: full-bleed photo hero with overlay, rotating accent word ("rain or shine / haze or flood"), interactive map, floating story cards, before/after cards with large illustrated icons, a clickable "sample brief", marquee strips, a tabbed product tour, floating translucent pill nav. Plus Jakarta Sans 800.
- **iSkolar**: light blue-tinted page, big two-tone serif headline, floating white nav bar, a row of logos, eyebrow badges over section titles, and a quiet animated background.

## 3. The background (from iSkolar)

iSkolar uses a fixed layer behind the whole page made of:
1. Two very soft radial colour washes (top-left and right-middle) at 6–8% opacity.
2. A full-screen `<canvas>` drawing a field of small dots / crosses.
3. A 48px line grid at very low opacity, masked with a radial fade so it vanishes at the edges.

On top of that, iSkolar's canvas warps its grid around the mouse like a lens.

**Our version, the "ledger" background** (our own idea, not a copy). Working prototype: `design-system/prototypes/interactive-background.html`.
- **Look:** ruled lines with small dot marks, like a page of a records book, on an off-white base with soft maroon and gold washes. Faded at the edges.
- **Pointer:** a soft lens glides after the cursor and bulges the lines around it. Nearby dots grow and warm from maroon to gold. A small dotted "seal" ring turns slowly under the pointer. It fades out when the mouse rests.
- **Click / tap:** a "stamp" ripple, a gold wave that travels outward through the lines (a nod to verification).
- **Idle:** the lines breathe very slightly.
- **Care:** pauses when the tab is hidden; one still frame under "reduce motion"; on phones no hover lens, wider dot spacing, taps still ripple. Behind content only, so it never blocks clicks.
- **Where:** full strength on the landing and auth pages; inside the app a calmer version (no ripple, lower opacity) so it never distracts from forms and tables.

## 4. Content from the Alumni Affairs Office page

Source: https://cit.edu/alumni-affairs-office/ (used as reference only, unbranded).

**Use:**
- **Service card format**, for every request type and verification path: *Who can request · Requirements · How to request · Processing time · Fee*. It is clear, scannable and matches how the office already explains its services.
- **Office hours**: Mon–Fri 8:00–12:00 and 1:30–5:00, Sat 8:00–12:00. This is already our default schedule (migration 012) and is shown live from the database.
- **FAQ ideas**, adapted to our features:
  - "Can I claim my document the same day?" → show the estimated ready date the system already calculates.
  - "I live abroad. How do I request my transcript?" → **needs a decision** (see question A2).
  - Plus our own questions: how verification works, why there is no alumni directory, how my data is protected, how to delete my account.
- **Mission-style intro line** for the landing page, rewritten in our own words: keeping graduates connected to the University through their records.

**Do not use:**
- Staff names, personal emails and the phone number. They are personal data and identify the school. Contact details become placeholders the Super Admin fills in (system settings).
- The building name. It becomes a placeholder too ("Ground Floor, Academic Building").

**Out of scope for now, shown as information only, if you want:**
Alumni ID printing (₱500), Alumni Membership, Alumni-supported scholarships, Alumni engagements and student mentoring. These are not in the spec. At most, an "Other alumni services" strip that says to ask the office, with no forms. See question A1.

## 5. What the site needs

### 5.1 Landing page (`/`)

1. **Floating pill nav** (translucent, blur, shrinks on scroll): wordmark · How it works · Requests · Office hours · FAQ · *Log in* · *Create account*.
2. **Hero** (revised December 5, after the `frontend-design` check): a fixed headline, "Request your transcript online and know when it’s ready.", with no rotating or accented word, no eyebrow label and no `→` on buttons. Next to it, a campus photo with one paper **request slip** (perforation, punched notches) whose steps advance once and then get a "Ready for Pickup" rubber stamp. The verified badge and date chip were dropped.
3. **Problem → fix cards** (SugboNow's before/after idea): "Lining up just to ask if your TOR is ready" → "Track it from your phone", and so on. Large illustrated icons.
4. **How it works**: 3 steps with a connecting line that draws itself on scroll.
5. **What you can request**: service cards (Transcript of Records, Certificate of Graduation, Other) in the AAO format, with live fees and processing times.
6. **Three ways to get verified**: tabs or cards (documents, record match, in person).
7. ~~Interactive sample tracker~~: dropped, because the hero slip already shows it.
8. **Privacy by design** (RA 10173), our "trust" section: no directory, no user search, private documents, every view logged, deletion = anonymization.
9. ~~Marquee strip~~: dropped (decorative continuous motion; `ui-ux-pro-max` reserves that for loading indicators).
10. **Office hours and location**: live open/closed indicator ("Open now · closes 12:00 for lunch"), weekly schedule, closures, photo of the office counter.
11. **FAQ** accordion.
12. **Final CTA band** with a graduation photo + **footer** (privacy notice, contact placeholders).

### 5.2 Auth pages

Login, register, forgot/reset password, confirm email, MFA code: split screen, with the form on the left and a photo plus a rotating tip/feature card on the right. Phones show the form only. Dev Outbox stays in development only.

### 5.3 User app

- App shell: collapsible sidebar on desktop, bottom tab bar on phones, header with the user menu.
- Dashboard: greeting, verification **stepper**, "Complete your record" card, quick-action tiles with icons, recent requests with status chips, announcements.
- Record wizard: stepped layout, sticky progress, "Saved just now" indicator, animated step transitions.
- My Requests: filterable list + detail drawer with a vertical timeline.
- File request form: request-type cards, fee summary, pickup date picker.
- Account settings, locked-feature states (blurred preview + unlock prompt), skeleton loading, empty and error states.

### 5.4 Staff and Super Admin

Same shell, denser "work" mode: summary cards, queue tables with sticky headers, detail drawers, and the existing panels (document viewer, audit log, staff accounts, system settings) restyled with shared components. Kept calm; minimal motion.

### 5.5 Design system

Refreshed tokens, a component set (buttons, inputs, select, date picker, chips, cards, tables, tabs, drawer, modal, toast, stepper, timeline, accordion, skeleton, empty state), Lucide icons, motion rules, accessibility (contrast ≥ 4.5:1, 44px tap targets, visible focus). Update `design-system/scholars-records/MASTER.md`.

## 6. Photos

All photos must be yours or used with permission. **No visible school name, seal or signage** (this is an unbranded proposal). **No close-up identifiable faces** unless the person agreed; people from behind, at a distance, or out of focus are best. Documents in photos must be blank or fake.

| # | Shot | Used for | Orientation | Minimum size |
|---|---|---|---|---|
| 1 | Campus building or walkway in daylight, with open sky or empty space on one side for text | Landing hero | Landscape | 2400 × 1600 |
| 2 | Same kind of scene, or a different one | Login / register side panel | **Portrait** | 1200 × 1600 |
| 3 | Office counter, service window or waiting area | Office hours section | Landscape | 1600 × 1200 |
| 4 | Documents still life: envelope, folder, stamp, a blank certificate on a desk | "What you can request" | Landscape | 1600 × 1200 |
| 5 | Graduation: caps in the air, toga detail, diploma tube, from behind | Final CTA band | Landscape, wide | 2400 × 1200 |
| 6–9 | Campus details: hallway, stairs, trees, benches, light through windows | Marquee/gallery, empty states, section accents | Any | 1600 × 1067 |

- Phone photos are fine (modern phones shoot 4000 × 3000). Send the original files: no WhatsApp/Messenger copies (they shrink the photo), no filters.
- Bright, natural daylight works best with the light theme. Shoot a few extra of each.
- Put them in a folder `photos/` at the project root. I will crop them and convert them to WebP/AVIF in the sizes the app needs. The raw folder stays out of git.
- **If no photos arrive by day 3**, I use illustrated/abstract artwork instead so the demo is not blocked.

## 7. Seven-day plan (built around the design skills)

Same approach as agreed in the earlier chat: **design system first, then screen by screen, then review and polish**, with a skill at every step. Day 1's code work is done, but it was built without the skills, so day 2 starts by checking it against them.

### The skills and what each one is for

| Skill | Used for | Status |
|---|---|---|
| `ui-ux-pro-max` (`.claude/skills/`, Python search tool) | Generating the design system (`--design-system --persist`, with `--motion`, `--variance` and `--density` settings), per-page overrides (`--page`), and lookups for styles, palettes, font pairings, landing patterns, UX guidelines and React advice | Ready, checked December 5 |
| `frontend-design` | Making each screen look intentional, not templated: typography, layout, spacing, hierarchy | Ready |
| `design:design-system` | Writing up the tokens and components and checking them for consistency (`design-system/scholars-records/MASTER.md`) | Ready |
| `ui-design-review:ui-compare` | Comparing our screens with how real products solve the same thing (landing, sign-up, dashboards, empty states) | Ready (works without the optional UXKIN connection) |
| `design:ux-copy` | Button labels, empty states, error and confirmation messages | Ready |
| `ui-design-review:ui-review` | A senior-designer review of rendered screens on phone and desktop, ranked by importance | Ready |
| `ui-design-review:ui-polish` | Fixing the review findings you pick, in our style, and checking the result | Ready |
| `design:accessibility-review` | WCAG 2.1 AA audit: contrast, keyboard use, focus, tap targets, screen readers | Ready |
| `design:design-critique` | A quick critique of a direction before building on it | Ready |
| Axe Accessibility (Deque) | Automated accessibility scan, fix and re-check (`axe-accessibility:mcp-audit` loop) | Installed December 5, but its MCP server failed to connect in that session. Until it connects, we run the same open-source axe-core engine in the browser pane. Baseline on December 5: landing (both looks), log in, create account, and the User Overview and My requests pages (desktop and 375px) are at 0 violations. |

**Rule:** a screen is not done until it has (1) been built from the design system, (2) passed a `ui-review` on phone and desktop, and (3) had its important findings fixed.

### Day by day

| Day | Date | Design-system / skill work | Build work |
|---|---|---|---|
| 1 | Sat Dec 5 | — (done without skills, see above) | `main.jsx` split, new tokens and fonts, landing hero, log in / create account page. **Done, commit `2ad2890`.** |
| 2 | Sun Dec 6 | **Design system pass.** `ui-ux-pro-max --design-system --persist` for an "official records portal: trustworthy, calm, light, with expressive motion on public pages", then compare it with our day-1 choices (fonts, palette, radii, motion) and adjust where it argues convincingly. `design-critique` on the landing hero. `design:design-system` writes up MASTER.md: tokens plus the component list. **You approve the direction before day 3.** | Apply the agreed changes to the tokens. Build the base components (buttons, inputs, cards, chips, tabs, drawer, modal, toast, stepper, timeline, skeleton, empty state) and the signed-in app shell (sidebar, phone bottom bar, calm ledger background). |
| 3 | Mon Dec 7 | `ui-ux-pro-max --domain landing` and `--domain ux` for section patterns and motion rules; `ui-compare` on the landing page; `ux-copy` for the section text and FAQ. | All landing sections (problem → fix cards, how it works, service cards, verification paths, interactive tracker, privacy, marquee, office hours, FAQ, final CTA) + small public read-only endpoint for office hours and fees. |
| 4 | Tue Dec 8 | `ui-ux-pro-max --page dashboard` / `--page wizard` overrides; `ui-compare` for onboarding / sign-up and dashboards; `ux-copy` for the wizard and locked-feature prompts. Then `ui-review` on day 3 + day 4 screens. | User dashboard (stepper, quick actions, recent requests), record wizard, polished auth pages. Fix the important review findings. |
| 5 | Wed Dec 9 | `ux-copy` for empty states, errors and confirmations; `ui-review` of the User flow end to end on phone and desktop; `ui-polish` on the findings you pick. | My Requests (list + detail drawer + timeline), file request form, account settings, loading / empty / error states. |
| 6 | Thu Dec 10 | `ui-ux-pro-max --page staff-queue --density 7` (denser work mode); `ui-review` on Staff and Super Admin screens. | Staff and Super Admin screens on the shared components: summary cards, queue tables, detail drawers, settings panels. |
| 7 | Fri Dec 11 | **Final review day.** An Axe scan on every page in both looks, desktop and 375px (fix, then re-scan to 0), then `accessibility-review` for what automation can't catch (keyboard, focus order, screen reader, motion); `ui-review` of the whole demo path; `ui-polish` on the remaining findings. Update MASTER.md. | Fixes, code splitting (bundle size), photos swapped in, e2e check on the local test database, deploy to Vercel. |
| — | Sat Dec 12 | — | **Demo.** Morning buffer for fixes. |

**If we fall behind:** Staff screens get the shared components only (still consistent) and one `ui-review` instead of a polish pass. The landing page and the User flow keep their full skill passes, since those are what a demo shows. The accessibility review on day 7 is never skipped.

Each day ends with a deploy you can preview on Vercel, plus a short list of the review findings: what was fixed, and what is waiting for your choice.

## 8. Constraints that stay

- No public alumni directory, no user search, no bulk export. Only fictional names and data, in screenshots and sample cards too.
- No fake statistics ("10,000 alumni served").
- Roles and permissions remain server-checked; the redesign is visual only.

## 9. Open questions

- **A1.** Show an "Other alumni services" info strip (Alumni ID, membership, scholarships) with "ask the office", or leave those out entirely? *Recommendation: leave out for the demo; it is not in the spec.*
- **A2.** Alumni abroad: should the FAQ say they can request a document and name an authorized representative to pick it up? The app has no representative flow today, so I'd only write "contact the office" unless you want that feature. *Recommendation: "contact the office" for now.*
