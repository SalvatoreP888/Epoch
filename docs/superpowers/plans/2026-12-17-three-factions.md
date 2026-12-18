# Three Powers (Human, Machine Intelligence, Great Hive) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New EPOCH galaxies contain exactly three factions — Terran Union, Cogitum Collective (Machine Intelligence), and The Great Hive (full Tyranid-style swarm) — with no rebellions, splinter states, crisis spawns, or god-spawned new factions.

**Architecture:** Add a chain-only three-power roster/identity data layer, shrink chain home generation to 3 homes, gate all automatic/new faction creation and god founding tools for chain galaxies, and implement Hive rules (max swarm identity, permanent war/no diplomacy, devour civilians on capture) through focused helpers in sim.ts/homefront.ts/crisis.ts/identity.ts. Legacy `createSimulation` ten-civ behavior and old saves remain intact.

**Tech Stack:** TypeScript, React 19, Vite 6, Three.js, Node test runner via tsx.

**Spec:** `docs/superpowers/specs/2026-12-17-three-factions-design.md`

## Global Constraints

- Legacy `createSimulation`/`initialAlienRoster`/`startingAlienSpecies` nine-alien behavior stays unchanged; old v5/v6 saves load.
- New chain galaxy: exactly 3 factions, 3 homes (`HOME_SLOTS=3`, reserved names `Sol`, `Arcturus`, `Vega`), and **zero initial relations/wars** until first contact. First-contact review creates 0-1 as neutral (Almanac "First contact") or any Hive pair as immediate permanent war; unmet pairs remain relationless. (Superseded the original 2200 neutral/two-war opening.)
- No new factions in chain galaxies from independence, revolts, breakaways, crisis, or god seed/independence actions.
- Hive identity: exclusive closed-card parts, modifiers clamp to growth 1.5 / garrisonCap 1.4 / aggression 1.5 / expansion 1.5; old identity pools unchanged.
- Hive never truce/accord/trade/rivalry/neutral with anyone: wars involving Hive never end; reviewDiplomacy skips Hive relations.
- Hive devours 25% of remaining civilians (excluding garrison) on capture: removed population added to `sim.civilianWarDeaths`; 25% of devoured kt produced as food at operating port through `produce`; dedicated logged event; ledger conservation holds.
- `sim.galaxy === "chain"` gates no-founding/no-crisis/god-founding rules; `faction.archetype === "hive"` gates Hive rules; `archetype?: "human" | "machine" | "hive"` preserved across saves.

## Review Focus

- Old chain saves (10 factions, no archetype) load and tick without Hive rules; only no-new-founding gates apply.
- Hive capture with no port, zero population, or troops >= population must not create negative population/food or NaN.
- Hive relations that become war via any path never flip to truce/accord/neutral; human–machine diplomacy still works normally.
- Exclusive Hive card names resolve in Almanac/identity lookups without entering random pools.
- God tools UI hides forbidden actions while still allowing enrich/omen/etc. and legacy galaxies unchanged.

---

### Task 1: Faction data, identities, and 3-home generator

**Files:**
- Modify `src/initialGalaxy.ts`
- Modify `src/identity.ts`
- Modify `src/chainGalaxy.ts`

**Interfaces:**
- Produces `export interface ChainPowerSeed` and `export function startingChainPowers(): ChainPowerSeed[]` in `initialGalaxy.ts` returning the two non-human powers in order:
  0. `{ name: "Cogitum Collective", archetype: "machine", color: "#7dd3fc", disposition: "Scientific", drive: 0.26, population: 5200, defense: 115, description: "A single machine intelligence that thinks in shipyards and treats the galaxy as an engineering problem.", tier: "major", developed: true }`
  1. `{ name: "The Great Hive", archetype: "hive", color: "#c084fc", disposition: "Militarist", drive: 0.25, population: 6000, defense: 125, description: "A ravenous hive-mind of bio-ships and broods that exists only to consume.", tier: "major", developed: true }`
- Produces `MACHINE_IDENTITY` and `HIVE_IDENTITY` constants in `identity.ts`, plus exclusive Hive card parts registered in internal lookups only (not exported random arrays). `modifiersForIdentity(HIVE_IDENTITY)` must yield growth 1.5, garrisonCap 1.4, aggression 1.5, expansion 1.5 (clamped); `MACHINE_IDENTITY` uses Machine Collective, civics Meritocracy + State Shipyards, traits Inventive/Industrious/Patient, doctrine elite, tech Gifted Cryptography + Modular Shipyards.
- `chainGalaxy.ts`: `HOME_SLOTS = 3`, `RESERVED_HOME_NAMES = ["Sol", "Arcturus", "Vega"]`; homes selection/filtering unchanged otherwise.
- `HomeSlot` / `ChainHomeSlot` remain slot 0 Terran, slots 1–2 powers.

- [ ] **Step 1:** Add failing tests in `initialGalaxy.test.ts`/`chainGalaxy.test.ts` for 2 powers, 3 homes, HIVE modifier caps, legacy arrays untouched.
- [ ] **Step 2:** Implement roster, identities with exclusive parts, and generator 3-home constants; update home tests (min separation/radii/quadrants thresholds still hold with 3 homes).
- [ ] **Step 3:** Run focused tests for `initialGalaxy`, `chainGalaxy`, `identity`.
- [ ] **Step 4:** Commit `feat: three-power identities and three-home chain galaxy`.

### Task 2: Chain simulation initialization + archetype persistence

**Files:**
- Modify `src/sim.ts` (`Faction`, `createChainSimulation`, `migrateSimulation`, `intervene`)
- Modify `src/persistence.ts` if compact star/ship passthrough needs archetype (Faction not stripped; verify serialize keeps it).

**Interfaces:**
- `Faction` gains `archetype?: "human" | "machine" | "hive"`.
- Helpers in sim.ts: `export function isHiveFaction(faction: Faction | undefined): boolean`; `export function isThreePowerGalaxy(sim: Simulation): boolean` (`sim.galaxy === "chain"`).
- `createChainSimulation` builds Terran (archetype `"human"`), machine and hive via `startingChainPowers()`; assigns forced identities:
  - machine: `MACHINE_IDENTITY` + `faction.mods = modifiersForIdentity(MACHINE_IDENTITY)`
  - hive: `HIVE_IDENTITY` + `faction.mods = modifiersForIdentity(HIVE_IDENTITY)`
- Relations: none pushed at creation; all 3 powers start unaware. First-contact helpers create relations only when ports meet (neutral first contact for 0-1, immediate Hive war for Hive pairs); no opening war events. Terran and machine/hive `lineage`: machine/hive `"alien"`; `faction.archetype` set. `humanShare=0` for machine/hive.
- `migrateSimulation` validates/preserves optional archetype (`human`/`machine`/`hive` only; delete invalid), legacy saves unchanged.
- Existing chain initial Peregrine voyage/events/ledger structure adjusted for 3 powers (tests rewritten).

- [ ] **Step 1:** Add failing test: `createNewGalaxy(7)` has 3 factions, names/archetypes/homes, 3 relations with 2 wars, forced identity cards/mods, no human pop in machine/hive; save/load round-trips archetype.
- [ ] **Step 2:** Implement init/persistence.
- [ ] **Step 3:** Run `initialGalaxy.test.ts`, `chainTravel.test.ts` (update expectations from 10 to 3 where needed), `galaxyIntegration.test.ts` (later full rewrite in Task 5 if needed).
- [ ] **Step 4:** Commit.

### Task 3: No new factions, no rebellions/crisis, god tools gating

**Files:**
- Modify `src/sim.ts`: `reviewIndependence` returns false for chain; `intervene("seed"|"independence")` rejects chain; any automatic found path gated; `reviewCrisis`/`reviewEndgame` skip crisis spawn/warnings for chain; `foundCivilization` guard for chain automatic kinds (defense-in-depth returning null? callers expect Faction; keep callers gated rather than changing return).
- Modify `src/homefront.ts`: in chain galaxies skip occupation revolt/overrun and breakaway loops (keep occupation integration/policy; no new factions).
- Modify `src/crisis.ts`: `reviewEndgame` return early if `sim.galaxy === "chain"` (still run eras/seasons via `reviewCrisis`).
- Modify `src/App.tsx`: hide "Spawn alien empire" and "Grant independence" God tools options in chain galaxies; `intervene` rejection covers UI.

- [ ] **Step 1:** Tests: synthetic chain sim with conquered/unclaimed conditions doesn't gain factions from independence/revolt/breakaway/crisis; `intervene("seed"/"independence")` returns ok:false in chain; legacy `createSimulation` tests remain green.
- [ ] **Step 2:** Implement gates.
- [ ] **Step 3:** Run focused + full tests (update chain tests 10→3).
- [ ] **Step 4:** Commit `feat: no rebellions or new factions in three-power galaxies`.

### Task 4: Hive diplomacy/war rules and devouring capture

**Files:**
- Modify `src/sim.ts`: `reviewDiplomacy` skip Hive relations (keep war); `reviewWar` skip termination/truce for Hive relations; capture path in tick after `resolveGroundBattle` capture: if capturing faction is Hive, devour civilians and produce food/log/civilianWarDeaths.
- Modify `src/story.ts` if new event text/capture chronicle; keep plain event log.
- Tests in `src/galaxyIntegration.test.ts` or new chain test section.

**Interfaces:**
- `devourCapturedSystem(sim, star, capturer)` (internal): civilians = `Math.max(0, star.population - Math.min(star.population, star.troops || 0))`; devoured = `civilians * 0.25`; `star.population -= devoured`; `sim.civilianWarDeaths += devoured`; food = `devoured * 0.25` kt via `produce(sim, port.inventory, "food", food)` if operating port exists; log `"event"`/`"conflict"` event `${faction.name} devours ${...}` with starId.
- Hive relations: reviewDiplomacy skips before accord/rivalry/neutral handling; reviewWar skips exhaustion/stalemate truce changes when either faction archetype hive; human-machine pairs unchanged.

- [ ] **Step 1:** Failing tests: Hive capture fixture (synthetic or long tick) devours 25% civilians, adds civilianWarDeaths, adds food to port with ledger balance; Hive at war never becomes truce/accord after long tick/reviewWar exhaustion; human-machine can still form truce/accord normally.
- [ ] **Step 2:** Implement rules + devour.
- [ ] **Step 3:** Run full tests; commit.

### Task 5: UI/copy/docs and full verification

**Files:**
- Modify `src/App.tsx` settings/field guide/god tools/copy, `src/observatory/*` dynamic labels/origins counts if hardcoded, `README.md`, `index.html`.
- Modify tests: `initialGalaxy.test.ts`, `chainGalaxy.test.ts`, `chainTravel.test.ts`, `galaxyIntegration.test.ts`, `identity.test.ts`, persistence roundtrip tests.

- [ ] **Step 1:** Update copy to 3 powers (human/machine/hive), no rebellions, Hive devouring; keep dynamic counts where available.
- [ ] **Step 2:** Rewrite chain-specific expectations/tests; add full coverage for new rules.
- [ ] **Step 3:** `npm.cmd test`, `npm.cmd run build`.
- [ ] **Step 4:** Browser smoke local preview: fresh seed shows 3 factions, 0 active wars before first contact, no new factions after 1000x run, save/load, god buttons hidden.
- [ ] **Step 5:** Commit docs/tests; summary report.
