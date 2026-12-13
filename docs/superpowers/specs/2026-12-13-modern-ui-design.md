# EPOCH Modern UI — Design

**Intent:** Rebuild the full UI/UX as a modern grimdark war-room command centre. The 3D galaxy and simulation stay untouched; everything around them changes.

## Look

- **Palette:** deep slate-black `#0a0e13` base, layered glass panels `rgba(13,18,26,.82)` with soft borders `rgba(148,180,220,.14)`, off-white text `#e8edf4`, muted steel `#93a1b5`, cool cyan secondary `#6fc3df`, and blood-orange `#ff5a3c` reserved only for war/fronts/alerts. Gold and pastel mint retire.
- **Type:** DM Sans for all headings/UI (600/700, tight tracking), IBM Plex Mono only for numbers (tabular). The STIX serif display face leaves the chrome.
- **Shape:** one radius system (12px panels, 999px pills, 8px controls), hairline borders, soft depth shadows instead of flat blocks. Motion only answers input: panels fade/slide in 160ms, respects reduced-motion (already handled).

## Layout (desktop)

```
┌──────────────────────────────────────────────────────────────┐
│ EPOCH ▸ Atlas Civs Fleets Chronicle Research      Observer ⚙ │
│ ┌─────────┐                                        ┌────────┐ │
│ │ WAR ROOM│  search + layer pill                    │ DECK   │ │
│ │ at war  │                                        │ (glass,│ │
│ │ troops  │        full-bleed galaxy               │ floats)│ │
│ │ losses  │                                        └────────┘ │
│ └─────────┘                                                  │
│ [GALAXY|SECTOR|LOCAL|SYSTEM|PLANET]      ( ⏸ 1× 10× 100× )   │
└──────────────────────────────────────────────────────────────┘
```

- Slim top bar: brand left, segmented view tabs centre, mode + settings right.
- Galaxy canvas owns the whole viewport; the observation deck becomes a floating glass card (right, collapsible via existing toggle) instead of eating layout width.
- War Room card (top-left, collapsible): live counts already computed by `getStats` — systems at war is derived from relations in the UI layer only; troops in field, warships, troops lost, civilian deaths. No sim changes.
- Bottom-centre command pill: pause/play, speeds, year readout; Save + Field guide move into it or the top bar (keep both reachable).
- Bottom-left scale pill (existing GALAXY→PLANET segmented control restyled), top-right search + map-layer pill stay anchored.
- Panels (Civilizations/Fleets/Chronicle/Research) keep their content/logic; restyled as modern sheets with segmented filters, clearer stat rows, plain-language labels where safe.

## Mobile

Existing compact behaviour preserved: bottom sheet deck, touch scale buttons; top bar collapses to brand + menu; War Room card becomes a compact strip. No horizontal scroll at 390px.

## CSS consolidation

Rewrite the three UI sheets (`styles.css`, `observatory.css`, `atlas-ui.css`) into one modern system imported once (`src/ui.css`), keeping the class names the TSX already uses where possible so component logic is untouched. Dead legacy rules are dropped only with grep proof of zero TSX references. `Galaxy.css` canvas/label styles fold into the same file or stay as-is if cleaner.

## Non-goals

No sim, galaxy rendering, save-format, or gameplay changes. No new controls that affect the simulation beyond existing sandbox tools (restyled only). No framework swap (React stays).

## Verification

`npm test` + `npm run build` green; screenshots at galaxy/local/system views desktop + one mobile width, compared against current captures; keyboard focus visible; reduced-motion respected.
