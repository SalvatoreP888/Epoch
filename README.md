# EPOCH — A galaxy in motion

A live 3D galaxy observatory built with Three.js, React, TypeScript and Vite. Watch humanity depart Sol alongside nine alien civilizations in a fresh random spiral galaxy, follow colonies as they crawl star by star along a Stellaris-style hyperlane network of branches, junctions and loops, and see their fleets trade and fight shifting, endless wars of counted garrisons, transports, fleets and supply convoys. The galactic atlas, fleet camera and chronicle all read from the same simulation. The 3D atlas requires WebGL2. Epoch is an observer simulation with no win/lose ending: fronts move, empires rise and fade, and the wars go on.

## Play in your browser

**https://salvatorep888.github.io/Epoch/** — the current build is hosted on GitHub Pages. It runs entirely in your browser; progress saves in that browser's local storage (and each address keeps its own saves, separate from the desktop launchers). Every push to `main` is tested, built and deployed automatically by the workflow in `.github/workflows/deploy-pages.yml`.

## Desktop launchers

Download a launcher for your platform from the [EPOCH v1.1.0 release](https://github.com/SalvatoreP888/Epoch/releases/tag/v1.1.0), then extract the entire ZIP before playing. You can also rebuild them locally into `release/` with the packaging step below (`EPOCH-Windows.zip` and `EPOCH-macOS.zip`, plus `EPOCH-source.zip` in this folder).

> **Older release:** the [EPOCH v1.0.0 downloads](https://github.com/SalvatoreP888/Epoch/releases/tag/v1.0.0) predate the war simulation — they are the earlier peaceful build, without garrisons, invasions, frontlines or endless wars. Use the v1.1.0 release or **Play from source** below (`npm ci`, then `npm run dev`) for the current rules.

- **Mac (Apple silicon or Intel)** — Extract `EPOCH-macOS.zip`, open the resulting EPOCH folder, and double-click **Play EPOCH.command**.
- **Windows x64** — Extract `EPOCH-Windows.zip` and double-click **EPOCH.exe**.
- **Mac with the release’s source bundle** — Download and extract the attached `EPOCH-source.zip`, open the `launcher` folder, and double-click **Play EPOCH.command**. The source ZIP includes both Mac executables. If you edit the game, rebuild the launchers to play your changes or use the development server below.

Keep the Mac launcher's `bin` folder beside **Play EPOCH.command**.

The launcher opens the game in your default browser at `http://127.0.0.1:42731/`. It includes the game and its assets and runs offline. Keep the launcher window open while playing. Click **Save** in the game, then close the launcher window or press Ctrl+C to stop. Opening the launcher again uses the same address, so the same browser profile can resume its local save. The hosted preview has its own browser save.

To rebuild both downloads from source, install Node.js, a current Go SDK, and Python 3. Run `npm ci` followed by `python3 launcher/package.py` from this folder. The script writes the two playable ZIPs to `release/` and refreshes `EPOCH-source.zip`. You can set `GO_BINARY` to the full path of your Go compiler.

## Play from source

```sh
npm ci
npm run dev
```

The development server binds to `0.0.0.0:3000`. `npm run build` creates the production bundle in `dist/`.

Open **Field guide** in the playback bar for the map controls. Each session starts in observer mode at 10× speed.

- Scroll or pinch from the full 3D disk through sectors and stellar neighborhoods into star systems and worlds. Use **Tilt galaxy** to view the disk edge-on. The 1–5 keys jump between scales. Double-click a catalogued star to enter its system and click the locator when zoomed in to travel to another sector.
- Select a civilization on the **Observation deck** to see its population, vessels and inhabited systems. Choose **Hyperlanes** in Map layers to reveal the network and active crossings.
- Scroll in over a ship marker or choose **Inspect ship** in Fleets to orbit its hull in deep space. **Track route** follows a crossing on the chart. Drag to orbit and scroll or pinch to zoom. **Back to chart** or Escape returns to the atlas. **Industry** shows the facilities on the selected world.
- Drag the galactic map to pan. Right-drag or Alt-drag rotates the disk, and twisting two fingers rotates it on touchscreens. Scroll or use +/− to zoom and press Home to reset the camera. Search finds stars by name or catalogue id.
- Time advances at 0.25 simulated years per real second at 1×, up to 250 years per second at 1,000×. Space pauses. At 1× the atlas interpolates ship, hauler and planetary motion smoothly between the fixed 0.1-year simulation steps.
- Pause also freezes weather, engines and stellar activity. The atlas respects the device’s reduced-motion setting for camera travel and ambient animation. Ship positions and planetary orbits still track the simulation clock.
- **Chronicle** records fleet movements, settlements, diplomacy, conflicts and discoveries. The **Civilization origins** filter preserves founding stories. Select a located event to visit its system or track a linked ship that is still in flight.
- Open **Relations** in Civilizations to see each accord, rivalry, war or truce and the event that caused it. **Diplomacy map** draws the links on the atlas. The **Trade voyages** filter in Fleets shows which freighters are taking an offer out or carrying imports home.
- **Research** shows Sol’s propulsion projects. Observer mode automatically starts the next drive when the lab has enough supplies. Enable **sandbox controls** in Settings to choose research and dispatch fleets. The **God tools** menu can spawn an alien empire in an unclaimed system, grant a colony independence, enrich a system or trigger a supernova.
- **Settings** starts a new history with a random seed. Enter a numeric seed to replay that galaxy. Beginning a new epoch replaces the current save. The universe saves automatically every 15 seconds in browser storage. **Save** preserves it immediately.
- On a phone, tap **Deck** to open the observation deck or the current object's inspector. Tap its X to return to the map. Pinch to zoom or use the five scale buttons.

## Simulation rules

Each new epoch randomly generates a fresh spiral galaxy of 1,000–1,400 stars spread across a central bar, three logarithmic spiral arms and the inter-arm disk, roughly 100,000 light-years across. Enter a numeric seed in Settings to replay a specific layout. Stars are joined by a connected, Stellaris-style **hyperlane web**: lanes link nearby stars without crossing, forming branches, junctions, loops and chokepoints, and every star can reach every other through the network. Ten civilizations wake in 2200 — the Terran Union in Sol and nine alien powers (Ithari Dominion, Vellari Concord, Ossari Compact and six smaller single-world peoples) placed at random, widely separated homes across the web. The TSS Peregrine carries humanity’s first settlers to a neighbouring star along a lane.

Ships travel only by hopping from one star to an adjacent star along the web; there are no direct cross-galaxy shortcuts, so crossing the galaxy takes many hops and a very long time. The **Hyperlanes** map layer draws the whole network. Each lane hop’s duration depends on the owner’s drive — roughly 9.3 years with the starting Terran drive, falling to 3 years with warp — independent of map distance. Each ship carries a limited jump tank — colony and transport ships 3 jumps, freighters and warships 4. A jump is spent at every hop; ships refill their jump tank automatically at ports owned by their own faction or an accord partner. A waypoint that changes hands grants one emergency jump charge rather than stranding the ship. Hostile return voyages must keep a jump in reserve. Colony ships can only settle unclaimed stars reachable by a fuelled lane route, so expansion crawls outward along the web through a growing chain of ports.

Sol’s lab can develop ion propulsion, nuclear pulse engines, fusion torches, antimatter drives, and warp in order, shortening each hyperlane jump. Each new voyage uses the ship owner’s current drive; voyages already underway keep their scheduled hops. Search finds the real stars of the current galaxy by name. Older legacy saves from before the hyperlane-web rebuild keep their original 160-star chart and survey catalog.

Every inhabited system has extraction, processing, agriculture, science and orbital facilities. Each holds a separate inventory. Local haulers have finite manifests and travel time. Ore leaves a mine aboard a hauler, reaches a refinery, becomes alloys and fuel, then travels to a starport or laboratory. Ships remove their manifest from their origin starport at launch and deliver it only on arrival. Colony ships carry real settlers and supplies; a settlement appears only on arrival. Fleets can return or dock when ownership changes during a crossing.

Established colonies can declare independence when they have a mature settlement and the port supplies to operate on their own. The founding system keeps its population, facilities, and inventory, and the new civilization inherits its parent’s current drive. Its Civilizations profile links to its parent civilization and the system that sent its first settlers. Political ownership and population ancestry are tracked separately through wars and migration.

Civilizations open trade as their ports come within reach. Freighters spend the outward leg carrying one commodity and load the agreed imports at the partner port if the accord and reserves hold. Border settlements and disputed claims can close trade and lead to war, and neighbouring empires in accord, rivalry or truce grind against each other at a shared frontier even without a formal incident. Truces give neighbors time to reopen their routes. Older saves load with their established civilizations, cargo, and accords; the current save version is 6, and older saves gain the war fields at zero — no invented troops, hulls or grievances.

Soldiers are counted blocks inside a world's population (1.0 population unit = 1,000,000 people; there are no individual named soldiers). Raising a garrison relabels civilians without changing total population, always leaving a 0.01 civilian reserve; the war planner also spends 100 kt of equipment metal per troop-unit raised and only mobilizes while the port stockpile can cover 15 years of upkeep. Garrison caps are 4% of population in peace, rising at war from a 5% base to a 20% maximum with militarization (5% + militarization × 15%) — frontier worlds facing a belligerent get the full war cap, rear worlds of a belligerent a quarter of the way there. The planner also holds equipping near the inflow-sustainable garrison a star's farm surplus and refinery fuel/metal output can feed on current inflow, allowing a stockpile surge of a quarter of the currently supplied limit per review instead of burning the whole stockpile horizon at once. Stationed troops eat and maintain from the port stockpile at 5 food, 5 fuel and 20 metal per troop-unit per year; any shortfall starves them, losing up to 25% per year scaled by the shortfall, recorded as troops lost and removed from population.

Troops move only by ship. One troop transport carries at most 0.1 troop-units (100,000 soldiers) and launches only when its origin port already holds the voyage cargo: food for the whole crossing plus a 25% buffer, 500 kt of equipment metal per troop-unit, and 40 kt of hull fuel plus 5 kt per voyage-year. Soldiers and crew leave the origin population at launch, embarked troops eat from the hold en route, and nobody arrives until landing — a transport destroyed mid-flight loses every embarked soldier in the ledger, never delivering them. An enemy landing creates an invasion force fed from its own landed supplies, not the defender's port. Ground battle then runs deterministically tick by tick: invaders lose 0.3 troop-units per defender-unit per year, defenders 0.2 per invader-unit per year, and civilian collateral deaths (25% of military deaths) are counted separately. A world changes hands only when its garrison collapses to zero after sustained fighting; the surviving invaders become the new garrison (clamped to the people actually left), the former owner's stationed hulls are destroyed with the collapse, leftover invasion supplies enter the port, and the victim's grievance rises by 30.

Orbital war is fought by real hulls. Building a warship costs 190 metal and 90 fuel from the port and stations the hull in orbit; dispatched hulls fight on arrival, before any transports landing the same tick. Each hull contributes 100 strength times its owner's technology factor (2.2 for Terran kinetic fleets, 1.25 otherwise), the attacker rolls once on the seeded stream, and only overflow damage past every defender hull destroys orbital-defence points. Defence points (caps 125, 200 with railgun batteries, 350 with relativistic weapons) are built works: they repair or grow only by spending 2 metal per point, at most 5 points per year, and never regenerate for free. A troop transport cannot land at an enemy world while any defender hull is stationed there or defence exceeds 10 points — blockaded transports turn for home with their troops and cargo accounted.

Every two simulated years, independently of the 12-year autonomy review, the war planner reviews each empire: it maintains frontier garrisons within the caps above, builds stationed hulls at threatened frontier ports (keeping 300 metal and 150 fuel in reserve above each hull's cost, up to 3 stationed), sends escort warships ahead of an attack on a defended target sized to the target's stationed hulls plus defence points, at least 2 and at most 12, from the nearest staging port only, and gathers up to 3 nearest own ports per target, each sending up to 3 transports per review — always leaving at home a reserve of a quarter of the staging port's garrison cap clamped to at most half the troops present (minimum 0.01) and never embarking a settlement below 0.21 population — and dispatches up to 2 real supply freighters per faction per review from surplus rear ports (keeping 100 food, 60 fuel and 150 metal in reserve) to front ports below their targets (200 food, 100 fuel, 200 metal) and to friendly beachheads whose landed supplies cover under 4 years of upkeep. Blockaded supply freighters divert home with cargo preserved. Militarization (0 to 1, floored by disposition) rises 0.02 per orbital battle, 0.05 per year of ground battle and 0.08 on a capture for both belligerents, and decays 0.02 per review only in genuine peace — not during war or rivalry. Grievance decays 1 point per review in a quiet truce or accord with no fresh incident, while border pressure grows 1 point per review between adjacent empires in accord, rivalry or truce. There is no timer truce: a war ends in a 12-year exhaustion armistice after 3 consecutive reviews in which at least one side cannot field forces (near-zero troops and hulls with no rebuild path), or in a stalemate armistice after 50 consecutive quiet reviews (100 years) with no resolved orbital battle or capture between the pair — and once the armistice has aged, war reignites when grievance + 4×pressure + 20×militarization reaches 110 for a reachable aggressor that can field forces. Panels and galaxy statistics show the exact garrison, invasion, embarked and stationed counts and cumulative casualties behind all of this.

Mass resources use kilotonnes (kt); research uses research points (RP). Mine reserves are finite. A production/consumption ledger tracks every resource, including destruction and god interventions. There is no shared galactic resource pool.

A five-step Industry chain — Deep-vein prospecting, Orbital strip mining, Planetary shattering, Mantle forge harvesting and Galactic quarry network — multiplies mine ore output cumulatively (×1.5, ×2, ×1.5, ×2 and ×2, ×18 in all at the top tier) and refills mine reserves at 2, 6, 25, 60 and finally 150 kt per mine per year, capped at 1,000,000 kt. From Planetary shattering on, barren worlds (habitability below 0.3) can be broken down for ore at 3 kt per year per AU of orbit radius — doubled by Mantle forge harvesting and tripled by Galactic quarry network — drawing on a finite mantle holding 8,000 kt for each AU of the world's orbit radius, which runs out for good when the world is consumed.

The simulation advances in deterministic 0.1-year steps. Time acceleration changes how fast history is presented, not the outcome. World populations are aggregated. Each in-flight cargo carrier has its own manifest, endpoints, progress and arrival time. The system chart compresses orbital distances logarithmically so inner and outer worlds are visible together.

## Verification

```sh
npm test
npm run build
```

The engine suite covers deterministic time stepping, Sol’s first colony, divergent histories, independence, alien empires, the ten-civilization starting galaxy, spiral galaxy generation and planar Stellaris-style hyperlane web topology (connected, sparse, branches/loops/chokepoints, no crossings), graph-aware home-world spread, drive-based jump times with fuel-aware multi-hop routing, refuelling and emergency jumps, web-bound expansion pacing, trade and cargo conservation, diplomatic escalation, propulsion research, save migration, real garrisons and metal-built orbital defence, troop transports and sieges, fleet battles and blockades, supply convoys and mobilization, endless-war long runs, and the browser persistence wrapper (v5 saves load without a fresh-galaxy fallback, saves stamp version 6 outside and in, and untouched survey stars compact while war-touched ones save in full). Browser playtests cover map controls, the ship camera, smooth 1× playback, the hyperlane-web Hyperlanes layer, zoom scales, fleet fuel display, research, trade voyages, event navigation, save and reload, and desktop and touch layouts.

## Code

- `src/sim.ts`: pure simulation, actions, inventories, factions and technology data.
- `src/war.ts`: garrisons, troop transports, orbital and ground battle, supply upkeep, mobilization and frontline helpers.
- `src/Galaxy.tsx`: WebGL lifecycle and atlas canvas.
- `src/atlas/three/`: Three.js scene, camera, picking, route and hull rendering. Other atlas modules provide the survey catalog, artwork and inspector.
- `src/worlds.ts`: orbital elements, planet generation, facility assignments and route-leg helpers.
- `src/hyperlanes.ts`: Stellaris-style hyperlane web, fuel-aware voyage planning and jump-tank constants.
- `src/chainGalaxy.ts`: random spiral galaxy generator and planar hyperlane web builder (Delaunay triangulation, minimum spanning tree and local extra lanes).
- `src/initialGalaxy.ts`: roster for the nine starting alien civilizations.
- `src/observatory/`: observer navigation, map controls, observation deck, civilization profiles, fleet tracking and chronicle.
- `src/App.tsx`: simulation clock, camera navigation, inspectors and optional sandbox controls.
- `src/persistence.ts`: local browser save/load and numeric formatting.
- `public/assets`: planetary maps and stellar artwork.
- `public/fonts`: self-hosted DM Sans and IBM Plex Mono (STIX Two Text loads from the observatory stylesheet).
