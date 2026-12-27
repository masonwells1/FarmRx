# 01 — Brand

Source: handoff Part 5. These tokens come from Crop RX's print standards (tank labels).
Customers have read this visual language for years. Use them verbatim.

## Color tokens

| Token | Hex | Use for |
|---|---|---|
| `CRX_GREEN` | `#28A26A` | Brand accents and highlights |
| `DEEP_GREEN` | `#1A7A50` | Primary buttons, section accents, links and totals |
| `CHROME_GREEN` | `#166340` | Active labels, dark green actions and hover states |
| `CHARCOAL` | `#2E2E2E` | Primary text |
| `MATTE_GRAY` | `#4E4E4E` | Labels, secondary text |
| `LIGHT_GREEN` | `#E8F5EE` | KPI/stat card fills, selected-row tint |
| `PREMIX_BG` | `#F5F5F5` | Secondary surfaces and zebra stripes |
| `WARN_RED` | `#C62828` | Overdue, unpriced, below breakeven. Red = money/deadline problem, nothing else |
| `WARN_BG` | `#FFF3E0` | Alert card fill |
| `AMBER` | `#E8A33D` | "Heads up" state. If everything non-green is red, farmers tune red out |
| `HAIRLINE` | `#E5E7EB` | Borders and dividers |

### Neutrals adopted from CRX Manager (2026-07-12, Mason's decision)

Farm Rx will become the CRX Manager customer portal, so it shares CRX Manager's neutrals:

| Token | Hex | Use for |
|---|---|---|
| `NAV_DARK` | `#2E2E2E` | Sidebar/nav background (replaces the chrome-green sidebar) |
| `NAV_HOVER` | `#3A3A3A` | Nav hover surfaces |
| `CREAM` | `#F9F7F2` | Page background |
| `CREAM_DARK` | `#F0EDE6` | Meter tracks, secondary fills, zebra alternative |
| `GREEN_TINT` | `#F0FAF5` | Very light green wash (privacy strips, subtle selected states) |

Use the charcoal sidebar with light text, a faint white wash for the active row and a green edge marker. Use the soft shadow and divider tokens in `src/styles/tokens.css` for grouped white surfaces.

Rules:
- **One green family, used with restraint.** Green means "brand / good / active." If a whole
  screen is green, nothing is.
- **Red is earned.** Red appears only when money or a deadline is at risk. Everything
  merely noteworthy is amber.
- **No new colors** without updating this file first. No purple, no blue accents, no gradients
  that aren't built from these tokens.

## Type

- **Headings and Farm Rx wordmark** use locally hosted Barlow Semi Condensed at weights 600 and 700. Use one green accent in the Today heading.
- **Body and forms** start at 16px. Use the system face on Apple devices and locally hosted Inter elsewhere. Use tabular figures for aligned totals.
- **Compact labels** use 14–15px for dates, counts, section tabs, record shortcuts and supporting captions. Reserve 12px for the icon-backed phone bar and bell count. Chart labels can use 13px inside a scalable graphic.
- **Touch targets** stay at least 48px even with smaller labels.

## Logo and co-branding

Keep the farm name at the top. Use the local Crop RX Solutions mark from CRX Manager (`public/crop-rx-solutions.png`) in the sidebar footer and on sign-in. It must be available offline.

## Light branding — where Crop RX shows up ("a little here and there")

Allowed, in this order of prominence:
1. Login screen (full brand, per above).
2. "Powered by **Crop RX**" sidebar footer with the green RX accent.
3. The ℞ glyph as a small watermark on generated PDFs (banker report footer).
4. Loading / empty states may use the ℞ mark as the icon.

Not allowed:
- Medical metaphors in navigation or feature names ("Prescriptions", "Diagnosis", "Treatment").
  Brand the wrapper, never the buttons.
- Crop RX branding inside the farmer's data (tables, charts, exports of THEIR numbers —
  except the small PDF footer mark).
