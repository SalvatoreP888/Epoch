# Galaxy Depth Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]` syntax for tracking.

**Goal:** Fix every issue from the year-100,000 browser run (late-game stagnation, soldier starvation churn, slow pace), scale people/armies to realistic galaxy numbers with constant replacement churn, add wreck scavenging, and make territory readable as filled colour blocks with empire labels.

**Architecture:** Sim economy/people changes in `src/sim.ts` + `src/war.ts`; scavenging pools on `Star` recovered through ports with ledger-correct un-consume accounting; territory fills are a new triangle primitive in the Three.js atlas (`rendering.ts` + `GalacticScene.ts`). All changes deterministic, no `Math.random`, ledger conservation preserved, v6 saves migrate.

**Tech Stack:** TypeScript, React 19, Vite 6, Three.js 0.187, Node test runner via tsx.

**Spec:** User-approved Approach A, 2026-12-14 (from year-100k findings: invasion staging floor 2.01M blocks late invasions, wars freeze ~15 pairs for 50k years, soldier losses 6.6B mostly starvation churn, pace decays 25→12 yrs/s by year 50k, territory unreadable).

## Global Constraints

- Ledger conservation: `materialTotals = initial + produced − consumed` at all times, including salvage pools (counted in totals).
- Determinism: no new RNG draws outside fixed tick steps; chunk-invariance suites stay green.
- Migration: new fields default safely on v6 saves; stripped-save roundtrip preserved (worlds with mantle state still kept).
- Extinct factions stay in `sim.factions` (ids are indices); UI filtering only.
- Every slice: TDD (RED first), full suite + build green, commented recalibrations only where constants intentionally change.

---

### Task 1: People at galaxy scale

**Files:** Modify `src/sim.ts`, `src/war.ts` (only if farm formula lives there — it does not; farm is sim.ts), tests `src/war.test.ts`/`src/sim.test.ts`.

- Growth adequate-food rate 0.003 → 0.008/yr (real-world modern peak ~1%, pre-modern ~0.1%; 0.8% with saturation guard is the galaxy-civilization rate). Starvation decline stays -0.003.
- Farm workforce scaling: farm production multiplied by `(1 + sqrt(population/5000))` capped at ×4, computed from star.population at production time (same boost/synthetic factors as today apply multiplicatively). Saturation capacity uses the same boosted production rate (already computed that step) so surplus logic survives.
- Colony settlers: base passengers 2.0 → 20.0 (20M people), generation-ships 8.0 → 80.0. Ship supplies unchanged (abstract).
- Tests: growth at adequate food ~2.7× old (assert concrete bounds); farm output at pop 20,000 units is >2× output at pop 0 (same habitability); colony dispatch carries 20.0; saturation surplus test from Task 9 still passes (adjust fixtures with comments).

### Task 2: Sustainable army churn + invasions that never die

**Files:** Modify `src/war.ts`, `src/sim.ts` (planner calls), tests.

- Sustainable equip target: planner caps equipping at sustainable inflow level per star: sustainableTroops from farm surplus rate (farm production rate − civilian food need rate at current pop, floored 0) / TROOP_FOOD_PER_YEAR, plus fuel/metal inflow analogues from refinery production rates (compute from facility production fields the same way simulateWorld does — extract/reuse rate helpers, no duplication). Planner equips to min(cap, max(sustainable, min(suppliedTroopLimit, current + suppliedTroopLimit*0.25))) — i.e. stockpile surge allowed to 25% above sustainable per review instead of full horizon burn. Direct `equipTroops` semantics unchanged (sandbox).
- Mobilization caps: peace 2% → 4%; war fraction 3%+mil×9% (cap 12%) → 5%+mil×15% (cap 20%). Update constants + tests.
- Invasion staging: `MIN_STAGING_POPULATION` 2.01 → 0.21. Multi-origin assembly: target nearest enemy border system; gather up to 3 nearest own ports that can embark above their home-defence reserve (keep ≥25% of their garrison cap at home); dispatch transport waves from each (escorts from the nearest origin). Deterministic ordering (distance, then star id).
- War turnover: stalemate armistice — track per-relation battle snapshot (`battlesAtReview` optional field + `quietReviews` counter, migration defaults); each war review, if battles unchanged and no capture attributed since last review, quietReviews++; else reset. At quietReviews ≥ 50 (100 years) → exhaustion-style truce (grievance retained). Capture attribution: reset both attacker/victim relation counters in resolveGroundBattle capture path.
- Tests: sustainable target on surplus fixture; equip burst then decay-to-sustainable not starvation-collapse (tick 200y, troops stay >50% of sustainable); multi-origin invasion launches transports from ≥2 origins when nearest port alone below staging need; stalemate truce fires after quiet period with grievance retained and reignition still possible.

### Task 3: Scavenging wrecks and equipment

**Files:** Modify `src/sim.ts`, `src/war.ts`, `src/persistence.ts` (pool persists in star object automatically — verify), tests.

- `Star.salvageMetal: number` (kt pool, default 0, migration clamp finite ≥0). Counted in `materialTotals`.
- Orbital battle (war.ts resolveOrbitalBattle): each destroyed hull (both sides) adds salvage = 40% of build metal (76 kt) to target star pool; `sim.ledger.consumed.metal -= salvageAdded` (un-consume embodied hull metal). Return salvage amounts in result for logging/tests.
- Troop equipment: in resolveGroundBattle, dead troops (both sides) recover 25% of equipment metal (TROOP_EQUIPMENT_METAL_PER_UNIT × 0.25 per casualty unit) into star pool, un-consume same amount. Cap recovery at total equipment ever consumed is unnecessary (global ledger; recovery ≤25% of casualties' equipment ≤ spent).
- Capture: defender stationed hulls already cleared on capture — their salvage (40% each) goes to pool instead of vanishing (un-consume same way).
- Recovery: in simulateWorld, if port exists, transfer min(pool, SALVAGE_RECOVERY_PER_YEAR=20 × dt... per year rate 20kt/yr) pool→port metal each step (no ledger change; pool counted in totals, inventory counted — transfer preserves invariant).
- Tests: hull loss creates pool + consumed decreases exactly; recovery over ticks moves pool→port with totals invariant (assertMaterials helper); troop casualty salvage amount; capture hull salvage; migration default 0.

### Task 4: Territory blocks + empire labels

**Files:** Modify `src/atlas/three/rendering.ts` (Fills class), `src/atlas/three/GalacticScene.ts` (fills + labels), `src/observatory/MapControls.tsx` (legend line if natural), tests for pure helpers.

- `Fills` class in rendering.ts mirroring Routes: BufferGeometry triangle soup, vertexColors, transparent, depthWrite false, `addTriangle(a,b,c,color,light)`, commit(). Capacity ~16000 tris.
- `addTerritoryFills(frame, stars)`: reuse/reset share grouping with addTerritories (owner+region groups, hull points): fan triangles centroid→hull edge pairs, faction color, light factor by layer (political 0.35 via material opacity handled by light multiplier on color... vertex color scaled; material opacity set per layer call: political ~0.5 with dim colors, diplomacy ~0.35). Only political + diplomacy layers. Render order below routes (renderOrder -3?) above haze.
- Empire labels: one per faction at its largest group's centroid (by owned star count), only bands galaxy/sector, pushed as Contact with label=faction name, labelColor=faction color, priority 6, target = capital star of that group (largest pop owned star in group) so clicking works.
- Legend: in layers popover (MapControls) add plain line "Blocks = empire territory" near layer list (find current layers popover structure).
- Perf: fills rebuilt per frame like routes (already the pattern); no allocations beyond reuse pools.

### Task 5: Late-game speed trims

**Files:** Modify `src/sim.ts`, `src/war.ts`; tests unchanged (identity gate).

- Facility-ref caching in tick loop: precompute per-star facility refs (mine/refinery/farm/port/lab) once per tick() call (or per step) and pass into simulateWorld via internal param (keep exported simulateWorld signature? it's internal — adjust freely). Invalidated naturally each tick call; facilities arrays replaced on founding (new array refs picked up next tick... founding happens inside autonomy mid-tick: refresh cache entry when facilities array identity changes — WeakMap keyed by facilities array or simple Map rebuilt when length mismatch detected. Simplest correct: build refs Map at tick start keyed by star, and rebuild entry if `star.facilities !== cachedArrayRef`).
- Dead-pair skipping: in reviewWar termination/reignition loop and reviewDiplomacy loop, skip relations where BOTH factions have no ports (ports map already computed) before fieldableForce/route work. Neutral dead pairs already transition; war dead pairs: if both portless, war should already have lapsed to neutral via no-ports rule in reviewDiplomacy — verify and only skip provably-dead work.
- Measure: temp timing script tick 1000y at year-8000 fixture before/after (report both), end-state hash identical required.

### Task 6: Verification — headless 100k + browser spot-check (controller-run)

- Headless: two seeds (7, 2500316503) tick to 100,000 logging every 2000y. Acceptance: troops ≥ 1M at 100k, wars ≥ 3 and war-count differs between year 50k and 100k samples (turnover), owner-change count > 0 in final 20k years (track ownership hash changes per 1000y sample), minesZero < 160, completed techs include full mining chain.
- Browser: rebuild launcher, fresh tab at 100×, spot-check rendering/speed to ~year 20,000 with screenshots (territory blocks readable), console clean. Full browser 100k only if pace ≥20y/s sustained (else report headless as primary evidence).
- Merge to main + rebuild release ZIPs + push (per user standing instruction "merge to main" from previous turn pattern — confirm in final report).
