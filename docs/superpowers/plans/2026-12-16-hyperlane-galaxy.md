# Hyperlane Galaxy, Jump Fuel, Alien Starts & Smooth 1× — Implementation Plan

Base: `a083515` on `feat/hyperlane-galaxy` (branch from `main` at `4069af9`).
Status: user approved direction and asked for one complete pass, merged and deployed.

## Outcomes
- Travel happens only along a deterministic hyperlane network over the 160 primary stars (local proximity lanes ≤35 ly + an MST backbone for global reach). No direct cross-galaxy jumps.
- Ships on new voyages carry a jump tank (colony/transport 3 jumps, freighter/warship 4). Each hop burns one jump; ships auto-refuel at ports owned by themselves or an accord partner using real deuterium stock (5 kt per jump, ledger-consumed). A ship that runs dry waits at a waypoint until fuel is available. Hostile-return voyages reserve one jump to get home.
- Expansion is slower: colony ships can only target unclaimed stars reachable by a fuelled lane route; travel time is the sum of hop times.
- A fresh game starts with 10 civilizations: Terran humans plus 9 alien civilizations — 3 major home powers (Arcturus/Ashen Reach, Vega/Lyra Passage, Tau Ceti/Cetus Shoal) and 6 single-world minor pockets (2 in each alien home region). `createSimulation(seed)` remains the blank-galaxy fixture; `createNewGalaxy(seed)` (used by App/persistence) includes the aliens. All new-game aliens use deterministic names/colours/stats and hash-based identity/leaders, no `sim.rng` draws.
- 1× playback is smooth: App owns a `visualClockRef` containing the fractional year between 0.1y steps; the atlas renderer uses it for ship positions, planet orbits and hauler motion while the fixed-step simulation and saves remain untouched.

## Workstreams (parallel worktrees from `a083515`)
- **hz-travel** (`src/hyperlanes.ts`, `src/worlds.ts`, `src/sim.ts`, `src/war.ts` if needed, `src/hyperlanes.test.ts`): lane graph, Dijkstra fuel-aware voyage planner, multi-hop ship routes, hop boundaries/refuelling/waiting in `tick`, dispatch/redirect/troop/colony/trade integration, colony feasibility & pacing. Existing tests that need behavior recalibration are reported, not edited here.
- **hz-aliens** (`src/initialGalaxy.ts`, `src/sim.ts` createSimulation option + seeding, `src/persistence.ts` new-galaxy fallback, `src/initialGalaxy.test.ts`): 9 deterministic alien starts; `createNewGalaxy`; relations/identity/leaders/founding events; ledger initial snapshot includes all home stocks.
- **hz-render** (`src/atlas/three/GalacticScene.ts`, `GalacticCatalog.ts`, `PlanetScenes.ts`, `VesselScene.ts`, `atlasRenderer.ts`, `galacticGeometry.ts`, `src/atlas/presentation.ts`): smooth extraYears visual clock interpolation; multi-hop ship/route/active-leg rendering; real hyperlane network drawn on Hyperlanes layer.
- **hz-ui** (`src/App.tsx`, `src/observatory/Fleets.tsx`, `AtlasInspector.tsx`, `observatory.css`, `src/atlas/FlightMonitor.tsx`, `src/observatory/Chrome.tsx`): visual clock ref & App wiring, new-epoch uses `createNewGalaxy`, follow/track/inspect ship active leg, dispatch preview via `previewVoyage` (route hops, years, fuel/refuel stops, errors), fleet/Inspector fuel + route display, field-guide copy, CSS.
- **Controller**: contract (`src/worlds.ts` helpers, `src/hyperlanes.ts` stub, optional Ship fields, `clock` prop), merge all branches, wire remaining app pieces, dispatch test recalibration + new integration tests, verify build + full suite + 20k/3k sanity, review, merge to `main`, push → GitHub Pages workflow deploys.

## Determinism / saves
- Fixed 0.1y steps and `sim.rng` stream unchanged (aliens use hash-only setup, travel uses deterministic graph/Dijkstra, no rnd). Legacy ships without `route.hops` keep old linear progress and no fuel checks. New Ship fields optional; `SIMULATION_VERSION` stays 6; migration sanitizes new optional fields without adding them to legacy ships.
