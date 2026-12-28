# 04 — Page Patterns

## App shell

- **Finding work:** Desktop and the phone More menu group allowed pages under Daily work, In the field,
  Farm business and Account. The phone bar keeps Today, Grain, Fields, Record and More when available.
  Today’s Next up links take you to the specific task, service reminder, product or program pass when it is still available.
- **Sidebar (desktop):** 262px, `NAV_DARK` charcoal (CRX Manager family look). Farm
  identity top, nav middle, "Powered by Crop RX" pinned bottom. Active nav item = white
  text on a faint white wash with a 3px `CRX_GREEN` bar on the left edge and a green icon.
- **Phone** uses a compact charcoal header and fixed bottom bar with at least 48px tap targets. Record opens the same forms as Today.
- **Desktop** uses a sticky cream top bar. Keep the work area at most 1320px wide, with 24px side padding on wide screens and 14px on phones.

## Today

Show the date, available recording shortcuts, and any pass due today. Group weather and grain summaries together above the reminders on phones. Place Next up alongside the shortcuts on wide screens. Keep each reminder linked to its work.

My day lets a grower choose which reminders come first and resume farm setup. Keep optional steps skippable and let the grower confirm expense review. Only show information their role can see. Label unavailable or offline data.

## Recording and finding work

- Use the header search to open fields, products, equipment and contracts. Offer favorites and recent fields when choosing where to record. Keep the chosen field visible.
- Keep unfinished rain, scouting, harvest, task, new delivery and spray entries in memory while navigating within the same farm session. Closing the app, reloading, signing out or changing farm can clear them. A draft in memory is never a save receipt.
- Repeat and copy actions only fill the form. Let the grower check the field, rates and quantities before saving. While a save is pending, reopening the form must wait for the result.
- In the field history and budgets, distinguish planned costs, completed work, harvest totals, tickets and money actually received. Show differences without changing the underlying records.

## List pages (Fields, Contracts, Inventory)

1. Page heading: title + one-line summary ("14 fields · 2,240 acres") + ONE primary action.
2. Filter bar only when the list can exceed ~10 rows.
3. Table (desktop) / cards (phone) with zebra striping.
4. `CRX_GREEN` total bar pinned to the bottom of the table when a sum is meaningful.

## Detail pages (one field, one contract)

1. Back link + title + secondary actions.
2. Info grid: 2-column label/value cells with hairline dividers.
3. History/related records below, newest first.
4. Max content width 900px — detail pages read, they don't sprawl.

## Forms (add/edit)

1. One column on phone, max two on desktop.
2. Group related inputs in bordered fieldsets with a green legend.
3. Submit button bottom-left, sticky on long phone forms.
4. Save feedback is explicit: "Saved" in green next to the button, then navigate.

## Login (the full-brand moment)

- `CHROME_GREEN` panel, large ℞ mark, "Farm Rx" with green Rx, slogan, "by Crop RX Solutions."
- White login card, oversized inputs (52px+).
- This is the only screen where Crop RX is the star. See 01-brand.md.

## Print / PDF (banker report)

- White, black text, brand tokens for the total bars and section headers only.
- ℞ watermark bottom-right, small. The farmer's name is bigger than ours.
