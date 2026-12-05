# Scholars Records design system: "Heritage maroon", Classic and Vivid themes

The source of truth for how the app looks. The tokens live at the top of `app/src/styles.css`. Components use the variables, never raw hex values.

## Principles

1. **Official, calm, readable.** A records office first. Expressive effects (glass, gradient accents, motion) belong to the **Vivid** theme only and never carry meaning; **Classic** has none of them. No emoji.
2. **One job per page.** The side menu moves between pages; filters inside a page are segmented buttons.
3. **Say what happens and why.** Buttons name the action ("Send receipt details"), and disabled buttons have a hint nearby.
4. **Accessible by default.** Text contrast is at least 4.5:1, tap targets are at least 44px, focus is always visible, and meaning never relies on colour alone.

## Themes: Classic and Vivid

The user picks a look with the **Look** switch (landing nav, auth page, app header). It is saved in the browser (`localStorage` key `sr-theme`), not in the account. With no saved choice, it follows the device: **Classic** if "reduce motion" is on, otherwise **Vivid**. An inline script in `index.html` sets `<html data-theme="…">` before the first paint, so there is no flash.

Both themes use the same colours, fonts, radii, spacing and layout, so contrast and tap targets are identical. They differ only in surface treatment and motion:

| | Classic | Vivid |
|---|---|---|
| Surfaces | Solid white cards, 1px border, soft shadow | Frosted glass on floating elements (nav, hero cards, auth quote): translucent white + blur |
| Accents | Solid maroon | Gradient on the hero accent word and progress bars; glow under the primary button |
| Buttons | Flat; colour change on hover | Lift 1px and deepen shadow on hover; arrow nudges |
| Background | Static faint ruled lines (CSS) | Interactive "ledger" canvas: pointer lens, click ripple (public pages), calm variant in the app |
| Motion | Fades and colour transitions only (≤ 200ms). No looping, no floating. | Entrance reveals, rotating hero word and sample tracker **play once** then settle; floating cards bob for at most 3 cycles |

**Theme tokens** (in `styles.css`, set per `[data-theme]`): `--float-surface`, `--float-border`, `--float-blur`, `--float-shadow`, `--accent-fill` (gradient or solid), `--btn-shadow`, `--btn-lift`. Components use these, never their own glass or gradient values.

**Motion rules (both themes):**
- Anything that moves by itself stops within one cycle or 3 loops, and stops at once on hover or focus. Switching to Classic stops everything (the pause control for WCAG 2.2.2).
- Exits are faster than entrances (exit 0.25s, enter 0.4s). Crossfade text changes; a line is never left empty.
- `prefers-reduced-motion` always wins: no movement in either theme.
- JS reads the theme through `useTheme()` (`app/src/lib/theme.js`); `useMotionAllowed()` is false in Classic or under reduced motion.

**Switch component** (`ThemeSwitch`): a two-option radio group, "Vivid" (sparkles icon) and "Classic" (square icon), labelled "Look". Keyboard: arrow keys move between options. Announced as "Look, radio group, Vivid, selected".

## Colour

| Token | Value | Use |
|---|---|---|
| `--maroon-700` | `#7A1F2B` | Primary buttons, active menu item, links |
| `--maroon-600` | `#8F2A37` | Primary hover |
| `--maroon-800` / `--maroon-900` | `#651922` / `#4E131B` | Text on light maroon, landing panel |
| `--maroon-50` / `--maroon-100` | `#FAF1F2` / `#F3E3E5` | Selected and highlighted backgrounds, focus halo |
| `--gold-500` | `#C9A227` | **Decorative only:** header rule, pinned stripe, mark underline. Never text. |
| `--gold-700` | `#8A6116` | The only gold allowed as text (eyebrows), 5.3:1 on white |
| `--bg` / `--surface` / `--surface-2` | `#FBF8F4` / `#FFFFFF` / `#F5F0E9` | Page, cards, insets and filter groups |
| `--border` / `--border-strong` | `#ECE4DA` / `#CBBFB0` | Card edges / inputs and secondary buttons |
| `--text` / `--text-2` / `--muted` | `#2B1B1B` / `#4F403C` / `#6B5C57` | Body / secondary / helper. `--muted` is the lightest text allowed (6:1). |
| Status pairs | ok `#E3F1E7`/`#1D5E35`, warn `#FBEFD5`/`#714A00`, bad `#FBE4E4`/`#8F1C1C`, info `#E8EEF5`/`#24456B`, neutral `#EFEAE3`/`#4F403C` | Pills, messages, calendar |

## Type

- **Headings:** Fraunces 600 (display hero 44–76px, optical size 144). Page title `clamp(28px, 3.2vw, 36px)`, card title 22px, section 18px.
- **Body:** Plus Jakarta Sans, 16px, line height 1.5. Helper text 14px. Nothing smaller than 12px (only menu group labels and pills).
- **Eyebrow:** 13px, bold, uppercase, `--gold-700`, `letter-spacing: .08em`.

## Layout

- **Shell:** sticky header (4px maroon top border, gold rule underneath), a 236px side menu, and content up to 1240px wide.
- **Narrower than 960px:** the menu collapses behind a "Menu" button. Narrower than 760px: every grid is one column.
- **Page head:** an h1 that receives focus on page change, then a subtitle on user pages. Staff pages hide the first card's repeated heading visually.
- **Spacing:** 4px base, with 8, 12, 16, 20, 24 and 32px in use. Cards have 24px padding (18px on phones), 20px between cards, and an 18px radius (`--radius-lg`). Radii: 8 / 12 / 18 / 28px.
- **Focus ring:** `--focus` (a 3px surface gap, then 2px maroon). Any component that sets its own `box-shadow` must restate the ring in its own `:focus-visible` rule, or the ring disappears.
- **Code splitting:** pages load on first visit. Styles a shared component needs go with that component (for example `ledger.css` in `LedgerBackground.jsx`), never in a page's CSS file.

## Components

| Component | Class | Rules |
|---|---|---|
| Primary button | `button` | Maroon, 44px minimum height, one per area |
| Secondary button | `button.secondary` | White with a strong border, maroon text |
| Destructive button | `button.danger` | Solid red only in a confirm step. Inside lists it is outlined red. |
| Text button | `.link-button` | 44px tall, underlined on hover |
| Segmented filter | `.tabs` and `.tab` with `aria-pressed` | For views inside a page, never for navigation |
| Status pill | `Pill tone=ok/warn/bad/neutral` | Always has a text label |
| Card | `.card` and `.card-heading` | Title on the left, at most one or two actions on the right (no wrapping) |
| Read-only details | `dl.rows` | Shows "Not provided" in italics instead of an empty box |
| Prompt banner | `.record-prompt-action/-feedback/-status` | 5px left border; one action button |
| Toast | `.message.toast` | Bottom centre, can be dismissed, closes after 7s, red tone for errors |
| Wizard | `.wizard-steps` and `.wizard-meter` | Numbered steps with `aria-current="step"`, validation on Next, autosave |
| Loading | `LoadingCard` | Skeleton bars; still for reduced-motion users |
| Money | `formatPeso()` | `₱1,234.00` (en-PH) |
| Dates | `formatDay` / `formatDate` / `formatBirthDate` | Never show raw ISO dates, in server messages too (`readableDay()`) |
| Post card | `NewsCard` (`.news-card`) | Type label with icon, title link covering the card (focus ring on the card), optional cover photo; events get a date tile |
| Page title in a lone card | `h1.card-title` | Pages that are one card (email links, sign-in code) still have an h1, at card size |

## Copy

- Plain words, sentence case, no internal terms ("UNIFIED ACCESS", "prototype").
- Status values use readable labels; the database stays snake_case.
- Users see "Processing", "Ready for Pickup" and "Released". "Claim" is a Staff-only word.

## Not allowed

- Any university name, seal or logo (this is an unbranded proposal). Use the "SR" wordmark. Photos may show the school, as agreed on December 6, with the credit in the footer.
- Glass, gradients or looping motion outside the Vivid theme tokens.
- Gold text other than `--gold-700`, text lighter than `--muted`, or tap targets under 44px.
- Hover-only information, or placeholder text instead of a label.
