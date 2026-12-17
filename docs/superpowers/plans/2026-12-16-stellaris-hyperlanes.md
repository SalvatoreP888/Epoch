# Stellaris-Style Hyperlane Network Rebuild

Base: current main (`3cedc68`) on branch `feat/stellaris-hyperlanes`.
User feedback: the single Hamiltonian chain felt wrong; they want a **Stellaris-style hyperlane system** — a real galaxy of random spiral stars connected by a sparse web of hyperlanes between nearby stars, with branches, junctions, loops and chokepoints; ships travel lane-to-lane star by star with no skips; long drive-based jump times and fuel/refuelling remain; every new galaxy fully random.

## Design
- Keep spiral star generation (1,000–1,400 random stars, bulge/bar + 3 arms + disk, 13 sectors, unique names, attributes) and `sim.galaxy === "chain"` internal mode flag (still identifies the new procedural galaxy; legacy 160-star saves unchanged).
- Replace the nearest-neighbour Hamiltonian chain topology with a deterministic **planar sparse hyperlane web** over star positions (`buildHyperlaneWeb` in `src/chainGalaxy.ts`):
  * Delaunay triangulation (Bowyer–Watson, deterministic) gives local non-crossing candidate lanes.
  * Euclidean MST over Delaunay edges guarantees one connected network.
  * Keep all MST edges plus the shortest extra Delaunay edges up to ~1.35–1.45 × N total edges (avg degree ~2.7–2.9), with a degree cap (~5) so stars have 1–5 lanes, forming branches, loops and chokepoints like Stellaris; edges remain planar (subset of Delaunay) and nearest-neighbour local.
  * Home worlds (Terran slot 0 + 9 alien roster slots) chosen by graph-aware farthest-point spread across the web, shuffled per seed, names/ids preserved (Sol = slot 0).
- Travel core (`src/hyperlanes.ts`, `src/sim.ts`): lane graph chain mode uses `buildHyperlaneWeb`; chain-order `order/index` reliance replaced by hyperlane hop distances (`hopDistancesFrom`/`hopDistance` BFS cached per graph). `travelYears`, `PortDistanceTable`, frontier settlement, `friendlyTerminal`, redirect safety, etc. use hop distance × drive-based jump duration. Planner/dispatch/refuel/no-skip semantics unchanged. UI dispatch destination sorting by hop distances (not chain index).
- Renderer: GalacticCatalog draws every hyperlane edge (web) from `buildHyperlaneWeb` on the real stars; chain-specific zoom spans/markers/visibility kept; legacy rendering unchanged.
- UI/README copy: remove all "single chain / max two links" wording; describe a Stellaris-style hyperlane network (branches, junctions, loops, chokepoints; lanes connect nearby stars; no direct cross-galaxy jumps; long multi-hop travel; fuel/refuel; random spiral each new galaxy).
- Tests: update chain generator/travel/integration tests for web properties (connected, planar/no crossings, degree distribution with branches & loops, nearest-neighbour locality, hops routing, long travel, fuel/refuel, homes spread), all legacy tests remain green. Verify build, browser screenshots (galaxy, Hyperlanes web, zoom spans, smooth 1×), long-run sanity, deploy live.
