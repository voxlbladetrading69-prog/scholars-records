# Day 2 — Proposed design direction (for approval)

December 5, 2026. Inputs: `ui-ux-pro-max` (design-system runs, typography, landing and UX guideline searches) and a `design-critique` of the landing hero as built on day 1. Nothing here is applied yet.

## 1. What `ui-ux-pro-max` recommended

Two design-system runs, both **partial matches** (the database has no "records portal" product type):

| Run | Kept | Rejected, and why |
|---|---|---|
| "education records portal trustworthy calm" | Pattern **Trust & Authority** (hero states the mission, then proof, then a clear path to act). Style **Minimalism / Swiss**: clean grid, high contrast, functional. | Colours and fonts came from a health/wellness profile (clinical blue, Lora + Raleway), because "calm" matched wellness. |
| "university registrar alumni portal" | Palette structure **institutional deep primary + gold accent + serif headings**, which is what we already have (maroon in place of navy). | Pattern "Portfolio Grid" (wrong product). Serif body text (Crimson Text) is hard to read in forms. |

Targeted searches:
- **Typography:** Plus Jakarta Sans is listed for "government and finance apps, admin dashboards, enterprise onboarding" (professional but approachable), which supports our body font. No pairing in the database beats Fraunces for a modern academic heading; EB Garamond (the old heading font) is the "traditional" option.
- **Landing (Trust & Authority + live preview):** hero with a product preview, then how it works, then the call to action. Label a preview as live only when it is real; **ours is correctly labelled "Sample request".**
- **UX guidelines, motion:**
  - **High:** auto-rotating content needs user control: pause/play, stop on hover or focus, stop under reduced motion.
  - **Medium:** infinite animations are distracting; use them for loading only, not decoration.
  - Exits should be faster than entrances.

## 2. Design critique: landing hero (day 1)

### Overall impression
The headline and the two buttons read first, which is right, and the page already feels like a product rather than a form. The biggest problems are motion that never stops, and a headline that is missing its last word about a third of the time.

### Usability
| Finding | Severity | Recommendation |
|---|---|---|
| The rotating word, the sample tracker, the floating cards, the seal and the eyebrow dot animate forever, with no way to pause them | 🔴 Critical (WCAG 2.2.2) | Add a small "Pause animations" toggle in the hero that also stops the background. Rotate the word **once** through the list and settle on "verified."; the tracker plays once and holds on "Ready for pickup". Pause on hover or focus. |
| The rotating word fully fades out before the next one fades in, so line 3 of the headline is **empty ~0.9 s of every 2.6 s** | 🟡 Moderate | Crossfade (the old word leaves while the new one enters), exit 0.25 s / enter 0.4 s, hold each word ≥ 2.4 s. |
| Nothing below the hero yet; no hint that the page continues | 🟡 Moderate (day 3 adds sections) | A small "See how it works" scroll cue under the trust row. |
| Nav says "Create account", hero says "Create your account" | 🟢 Minor | Same label in both: "Create account". |

### Visual hierarchy
- **First:** the headline, then the maroon "Create your account" button. Correct.
- **Problem:** the solid maroon "Estimated ready" chip is the second-heaviest thing on screen and looks like a button, so it competes with the real call to action. Make it a white glass chip with a maroon icon, so solid maroon means "you can press this".
- **The placeholder** is the largest element and reads as unfinished. Fine for now; it will carry the page once the hero photo arrives.

### Consistency
| Element | Issue | Recommendation |
|---|---|---|
| `MASTER.md` | Still says "no gradients, glass effects"; day 1 uses both on the public pages | Update the principle (section 3, decision C) |
| Wordmark | Landing nav drops the "Registrar / Alumni Office" line that the auth page shows | Keep the short version on the landing nav (it is in the eyebrow and lead); fine as is |
| Small text | Card subtitles are 12.5px; elsewhere the smallest is 13px | Use 13px |

### Accessibility (measured in the browser)
- **Colour contrast:** every text measured passes AA. Lead and trust row 9.3:1; muted helper text 6.0:1; gradient word stops 5.2:1 (gold end) and 5.6:1 (middle).
- **Tap targets:** all buttons ≥ 44px (45–52px). **Fails:** the footer "Privacy notice" link is 18px tall → give it a 44px tap area.
- **Text:** body 17px, line height 1.6. Fine.
- **Screen readers:** the rotating word has one stable sentence for screen readers; the photo placeholder has a label. Fine.

### What works well
- Clear single message and two obvious paths (new / returning).
- The sample tracker shows the product instead of describing it, and is honestly labelled.
- The colour contrast is well above the minimum everywhere.
- Motion already respects "reduce motion".

## 3. Decisions for you

| | Decision | Recommendation |
|---|---|---|
| **A** | Colour: keep maroon + gold, or switch to the database's institutional navy + gold? | **Keep maroon + gold.** Same structure the database recommends; maroon is warmer and more distinctive. |
| **B** | Fonts: keep Fraunces (headings) + Plus Jakarta Sans (body)? | **Keep.** Jakarta is the database's pick for government/finance apps; Fraunces is a modern take on the academic serif. |
| **C** | Update the `MASTER.md` principle "no gradients or glass" to: **public pages are expressive** (glass, gradient accents, motion with a pause control); **the signed-in app is calm** (flat surfaces, minimal motion, calm background) | **Yes.** It matches what you asked for (SugboNow-level public pages, ergonomic app). |
| **D** | Apply all the critique fixes above (pause toggle, play-once motion, crossfade, chip restyle, labels, 13px, footer tap area, scroll cue) | **Yes**, before building the components. |

After approval: update `MASTER.md` (via `design:design-system`), apply the fixes, then build the base components and the signed-in app shell.
