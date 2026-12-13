# Grimdark War Sim Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Evolve Epoch from a peaceful observer sim into a grimdark war sim where empires raise real counted troops, move them by ship, supply frontline armies by freighter, fight fleet and ground battles over time, and remain in shifting wars driven by grievances, exhaustion, and militarisation — while keeping Epoch a watchable simulation, not a win/lose game.

**Architecture:** Add focused war logic in `src/war.ts` and keep ship/cargo/trade/colony conservation in `src/sim.ts`. Troops are exact population blocks stationed on stars or aboard ships. Orbital combat uses stationed warship hulls plus metal-built/repaired orbital defences. Ground combat runs in the existing deterministic 0.1-year ticks. Automation reviews war needs on a separate two-year cadence. Visuals build on the existing Three.js atlas and React panels.

**Tech Stack:** TypeScript, React 19, Vite 6, Three.js 0.187, Node test runner via tsx.

**Spec:** Approved in-session design, 2026-12-13: peaceful 2200 dawn descending into permanent shifting war; real soldier/supply counts; no win/lose empire game.

## Global Constraints

- Soldiers are counted blocks inside population: `1.0` population unit = 1,000,000 people. No individual named soldiers.
- No magic regenerating defence without consuming metal; no automatic truce by battle count/timer; no teleporting troops or supplies.
- Launching a ship removes troops and cargo from the origin port; delivery happens only on arrival. Destroyed cargo/troops enter the ledger/loss accounting.
- A world captures only when defenders are destroyed, starved, surrender, or otherwise collapse after sustained combat.
- Keep existing cargo conservation, in-system haulers, travel-time, trade, colony, research, and deterministic tick behaviour unless a task explicitly changes it.
- Bump `SIMULATION_VERSION` and migrate older saves without inventing troops.
- Existing tests must pass after every task; new behaviour needs focused tests.
- Node/npm are currently absent on this machine and `node_modules` is absent in the worktree. Task 0 resolves verification tooling without rewriting `package-lock.json` (`npm ci` only).

## Review Focus

- Old v5 save with ships/trade/diplomacy loads and gains zero phantom troops.
- Troop transport destroyed mid-flight: every embarked soldier is accounted as lost, never delivered.
- Blockaded transport: no landing while defender fleet or orbital defence remains capable.
- Unsupplied invasion/garrison: strength and survival fall; it does not fight at full strength indefinitely.
- Seeded long runs: determinism preserved, fronts move, galaxy-level war recurs, and performance remains acceptable at high speed.

---

### Task 0: Baseline and verification tooling

**Files:**
- Modify only if required for a portable-Node launcher note: `README.md`
- Test: existing `src/sim.test.ts`, `src/planetary.test.ts`, `src/diplomacy.test.ts`, `src/history.test.ts`

**Interfaces:**
- Consumes: clean worktree at base commit.
- Produces: runnable `node`/`npm` command path for later tasks and a recorded baseline test result.

- [ ] **Step 1: Check Node availability**

Run: `node --version; npm --version`
Expected before setup: command not found is acceptable evidence of the blocker.

- [ ] **Step 2: Provide portable Node without lockfile churn**

Use official Node LTS Windows x64 zip extracted under the approved temp directory, prepend it to the shell `PATH` for every verification command, and run `npm ci`.
Do not run `npm install`; do not commit `node_modules` or temp tooling.

- [ ] **Step 3: Run baseline tests and build**

Run: `npm test`
Expected: all existing tests pass.
Run: `npm run build`
Expected: TypeScript and Vite build succeed.

- [ ] **Step 4: Record seeded baseline**

Add/run a throwaway or committed baseline harness only if it can be done without changing simulation behaviour. Record year-3000-or-better feasible metrics available from existing `getStats`: inhabited systems, factions, ships, conflicts. If long-run runtime is excessive, use the longest completed existing-test horizon and record that limit.

- [ ] **Step 5: Commit**

```bash
git add README.md
git commit -m "chore: record grimdark war baseline"
```

Skip the commit if no tracked file changed.

### Task 1: Real garrisons and metal-built orbital defence

**Files:**
- Create: `src/war.ts`
- Create: `src/war.test.ts`
- Modify: `src/sim.ts`
- Modify: `src/persistence.ts`
- Modify: existing tests only where `defense` semantics/fixtures require it

**Interfaces:**
- Produces: `Star.troops: number` (subset of `Star.population`, same units), `Star.warships: number` (stationed hull count, initialized in Task 3 use but field may be introduced here), `Star.invasion?: { factionId: number; troops: number; supplies: Cargo }`.
- Produces: `Simulation.troopsLost: number`, `Simulation.civilianWarDeaths: number` in population units.
- Produces in `src/war.ts`: `raiseTroops(sim, star, amount): ActionResult`-style internal helper used by planner, `consumeMilitarySupplies(sim, star, dt)`, `resolveGroundBattle(sim, star, dt)`, and exported supply constants. Existing `star.defense` is retained as built orbital-defence points to limit churn, but it no longer regenerates for free.
- `SIMULATION_VERSION` becomes `6`; migration defaults new fields to zero.

- [ ] **Step 1: Write failing tests**

Tests must prove:
- raising troops never exceeds population and does not change total population;
- garrison supply consumption draws food/fuel/metal from port stocks;
- starving garrisons lose troops and those losses increment `troopsLost`;
- orbital defence repairs/increases only by consuming metal;
- v5-shaped fixture migrates with zero troops/warships/invasion and preserves ships/cargo.

- [ ] **Step 2: Run tests to verify failure**

Run focused war tests plus existing suite.
Expected: FAIL because fields/helpers are missing.

- [ ] **Step 3: Implement minimal real-garrison model**

Add fields with safe defaults in creation, survey materialization, seeding, independence, supernova, and migration. Replace free `defense + dt * 0.03` growth with metal-funded repair/build in `simulateWorld`. Add supply consumption for stationed troops. Keep capture behaviour temporarily compatible except defence can now be depleted without supplies.

- [ ] **Step 4: Run tests to verify pass**

Run war tests and full suite/build.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/war.ts src/war.test.ts src/sim.ts src/persistence.ts
git commit -m "feat: replace magic defence with real garrisons"
```

### Task 2: Troop transports, invasions, and sieges

**Files:**
- Modify: `src/war.ts`
- Modify: `src/war.test.ts`
- Modify: `src/sim.ts`
- Modify: `src/diplomacy.ts` only if transport order types require it
- Modify: `src/observatory/Fleets.tsx` for transport label/count if needed for manual verification

**Interfaces:**
- Produces: `ShipKind` includes `"troopTransport"`; `Ship.troops?: number` in population units.
- Produces: exported `dispatchTroops(sim, originId, destinationId, troops): ActionResult` and internal landing logic.
- Invariant: `origin.troops` and `origin.population` decrease at launch; destination invasion/population increase only on landing; destroyed transports increment `troopsLost` by embarked troops.

- [ ] **Step 1: Write failing tests**

Tests must prove:
- launch rejects troops > available stationed troops or insufficient food/fuel/metal for the voyage;
- food is consumed during transit and recorded in the ledger;
- friendly landing transfers exact survivors;
- enemy landing creates/strengthens `star.invasion`, not instant ownership;
- ground battle reduces both sides over multiple ticks and captures only after defender collapse;
- civilian collateral deaths are separate from soldier losses.

- [ ] **Step 2: Run tests to verify failure**

Expected: FAIL for missing transport/conservation behaviour.

- [ ] **Step 3: Implement transports and ground combat**

Troop capacity per ship is a named constant (start at `0.1` population units = 100,000 troops). Required launch cargo scales with troops and computed voyage years for food, plus equipment metal and ship fuel. On enemy landing, transfer remaining ship food/fuel/metal into `star.invasion.supplies`. `resolveGroundBattle` runs per tick in `tick()` after world simulation. Capture transfers surviving invasion troops to `star.troops`, sets owner, clears invasion, and leaves remaining civilian population except battle/collateral losses.

- [ ] **Step 4: Run tests to verify pass**

Run war/diplomacy/history tests and build.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/war.ts src/war.test.ts src/sim.ts src/diplomacy.ts src/observatory/Fleets.tsx
git commit -m "feat: add troop transports and invasions"
```

### Task 3: Stationed fleets, orbital battles, and blockades

**Files:**
- Modify: `src/war.ts`
- Modify: `src/war.test.ts`
- Modify: `src/sim.ts`
- Modify: existing warship tests in `src/sim.test.ts`, `src/diplomacy.test.ts`, `src/history.test.ts` where semantics changed

**Interfaces:**
- Produces: `buildWarship(sim, star): ActionResult` or equivalent planner-facing helper consuming `190 metal + 90 fuel` to increment `star.warships`.
- Produces: `resolveOrbitalBattle(sim, target, attackerFactionId, arrivingWarships: number): { attackerHullsLost: number; defenderHullsLost: number; orbitalDamage: number }`-equivalent with exact exported signature settled in code and used consistently thereafter.
- Dispatching a warship consumes one stationed hull when available; otherwise it may build-and-launch only if supplies allow. Arriving surviving warships station at the destination when friendly; after capturing, survivors station under the new owner.

- [ ] **Step 1: Write failing tests**

Tests must prove:
- no two-warship automatic cap;
- building a hull consumes exact supplies and increments stationed count;
- defender hulls and orbital defence inflict attacker losses;
- attacker victory destroys/suppresses defenders and stations survivors;
- troop transports cannot land while capable defenders remain above target; they return or are destroyed under the stated rule with troops accounted;
- same-tick arrivals process warships before troop transports at a destination.

- [ ] **Step 2: Run tests to verify failure**

Expected: FAIL for missing fleet/blockade behaviour.

- [ ] **Step 3: Implement fleets and blockade**

Group completed crossings by destination within each tick and resolve warships before transports/freighters. Orbital defence damage persists and repairs only via Task 1 metal spending. Remove `readyWarship` cap of `< 2` (replace with resource/stationed-hull checks).

- [ ] **Step 4: Run tests to verify pass**

Run focused and full tests/build.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/war.ts src/war.test.ts src/sim.ts src/sim.test.ts src/diplomacy.test.ts src/history.test.ts
git commit -m "feat: add fleet battles and blockades"
```

### Task 4: Supply convoys, mobilization, and endless-war evolution

**Files:**
- Modify: `src/war.ts`
- Modify: `src/war.test.ts`
- Create: `src/war-longrun.test.ts`
- Modify: `src/sim.ts`
- Modify: `src/diplomacy.ts`
- Modify: `src/observatory/Civilizations.tsx` and/or `src/observatory/Fleets.tsx` only for essential war-state display

**Interfaces:**
- Produces: `Faction.militarization: number` in `[0,1]`, `FactionRelation.grievance: number`, `Simulation.nextWarReview: number`.
- Produces: `reviewWar(sim)` called every 2 simulated years from `tick()` independently of the 12-year autonomy review.
- Produces: `nearestNeighbourSystems(sim, star, count)` or equivalent border-target helper with one exported name used by planner and visuals.
- War end rule: remove automatic `age >= 60 || battles >= 3` truce. Truce/armistice only when a side lacks operating ports/troops/ships/supplies for repeated reviews or both sides are exhausted; grievance persists/decays slowly and border incidents can reignite war.

- [ ] **Step 1: Write failing tests**

Unit tests must prove mobilization caps, supply-convoy dispatch to front/invasion destinations, grievance increase on capture, militarisation increase after battles, and no timer-only truce.
Long-run test must run a fixed seed for a stated horizon and assert factual outcomes tuned from actual run output: wars recur after truces, ownership fronts change, troops exist in field/garrisons, casualties > 0, and no conservation invariant is violated.

- [ ] **Step 2: Run tests to verify failure**

Expected: FAIL for missing planner/evolution behaviour.

- [ ] **Step 3: Implement war planner and evolution**

Planner per faction: maintain garrisons on threatened/frontier worlds within population/supply caps; build stationed warships when surplus allows; dispatch escorts and troop waves to nearest enemy border systems; send supply freighters from surplus rear ports to own front ports and friendly invasions; raise militarisation from battle/capture activity and decay it slowly only during genuine peace. Capture adds grievance to the victim. Border pressure can reignite war when grievance + pressure + available forces cross thresholds, with militarist/high-militarisation factions acting sooner.

- [ ] **Step 4: Run tests and tune balance**

Run war, long-run, diplomacy, history tests and build. Tune only named constants for supply, mobilization, and casualty rates. Record final long-run metrics in the task report.

- [ ] **Step 5: Commit**

```bash
git add src/war.ts src/war.test.ts src/war-longrun.test.ts src/sim.ts src/diplomacy.ts src/observatory/Civilizations.tsx src/observatory/Fleets.tsx
git commit -m "feat: add war economies and shifting frontlines"
```

### Task 5: Grimdark frontlines and war presentation

**Files:**
- Modify: `src/atlas/three/GalacticScene.ts`
- Modify: `src/atlas/three/rendering.ts` only if a frontline primitive is needed
- Modify: `src/atlas/relationLinks.ts` only for war/front styling constants
- Modify: `src/sim.ts` `Stats`/`getStats` for troops, stationed/in-transit warships, casualties
- Modify: `src/observatory/Chronicle.tsx`, `src/observatory/Fleets.tsx`, `src/observatory/Civilizations.tsx`, `src/atlas/AtlasInspector.tsx` for exact war counts where relevant
- Modify: `src/observatory/observatory.css`, `src/atlas/atlas-ui.css`, `src/styles.css` only for new war displays

**Interfaces:**
- Consumes: `nearestNeighbourSystems(sim, star, count)` from Task 4.
- Produces: front segments between neighbouring systems owned by different factions, emphasized in war; battle event markers already emitted by simulation must be visible at galaxy scale.
- UI must display exact counts using existing population formatting helpers where applicable.

- [ ] **Step 1: Write failing tests/checks**

Add/extend unit tests for `getStats` war totals. For visuals, add a Playwright or scripted screenshot check if existing harness supports it; otherwise record required manual screenshot views and capture them during verification.

- [ ] **Step 2: Run checks to verify failure**

Expected: FAIL/missing because stats/front rendering are absent.

- [ ] **Step 3: Implement presentation**

Draw thick, segmented red/orange front links between neighbouring opposing systems; keep territory hulls subordinate. Battle/nova/capture flashes must scale/read at galaxy view. Panels show garrison, invasion, stationed ships, supplied/starving state, and casualties with real numbers. No new game controls are required.

- [ ] **Step 4: Verify**

Run full tests/build. Capture galaxy, neighbourhood, and system views in war and confirm frontlines/battles are readable and UI does not overlap catastrophically.

- [ ] **Step 5: Commit**

```bash
git add src/atlas src/sim.ts src/observatory src/styles.css
git commit -m "feat: present the endless war"
```

### Task 6: Cleanup, migration proof, launcher, and final long run

**Files:**
- Modify: `README.md`
- Modify: `src/persistence.ts` and tests if migration gaps remain
- Modify: launcher files under `launcher/` only if packaging needs the new build
- Remove: only assets proven unused by repository-wide search in a separate commit if safe

**Interfaces:**
- Produces: updated simulation rules documenting troops, fleets, supply, sieges, mobilization, and truces.
- Produces: final verification evidence: full tests, production build, seeded long-run metrics, determinism check, and launcher/manual run result.

- [ ] **Step 1: Write/extend failing checks**

Cover old-save migration, deterministic same-seed outcome, troop conservation over a long run, and performance smoke threshold if measurable without flakiness.

- [ ] **Step 2: Run checks to verify gaps**

Expected: any remaining failures are explicit before fixes.

- [ ] **Step 3: Implement final cleanup**

Update docs, remove dead code/assets only with grep proof, verify packaging. Do not perform the deferred whole-CSS refactor in this branch unless required by Task 5 defects.

- [ ] **Step 4: Final verification**

Run `npm test`, `npm run build`, seeded long-run/determinism harness, and a real dev/launcher run with screenshots or logs.

- [ ] **Step 5: Commit**

```bash
git add README.md launcher src
git commit -m "release: grimdark war simulation"
```
