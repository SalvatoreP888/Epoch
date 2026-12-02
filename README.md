# EPOCH — A galaxy in motion

A live 3D galaxy observatory built with Three.js, React, TypeScript and Vite. Watch humanity depart Sol, follow colonies as they form new civilizations, and see their fleets trade and contest systems. The galactic atlas, fleet camera and chronicle all read from the same simulation. The 3D atlas requires WebGL2.

## Desktop launchers

Download a launcher for your platform, then extract the entire ZIP before playing. [EPOCH v1.0.0 downloads](https://github.com/SalvatoreP888/Epoch/releases/tag/v1.0.0)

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
- Drag the galactic map to pan. Right-drag or Alt-drag rotates the disk, and twisting two fingers rotates it on touchscreens. Scroll or use +/− to zoom and press Home to reset the camera. Search finds named stars and survey designations.
- Time advances at 0.25 simulated years per real second at 1×, up to 250 years per second at 1,000×. Space pauses.
- Pause also freezes weather, engines and stellar activity. The atlas respects the device’s reduced-motion setting for camera travel and ambient animation. Ship positions and planetary orbits still track the simulation clock.
- **Chronicle** records fleet movements, settlements, diplomacy, conflicts and discoveries. The **Civilization origins** filter preserves founding stories. Select a located event to visit its system or track a linked ship that is still in flight.
- Open **Relations** in Civilizations to see each accord, rivalry, war or truce and the event that caused it. **Diplomacy map** draws the links on the atlas. The **Trade voyages** filter in Fleets shows which freighters are taking an offer out or carrying imports home.
- **Research** shows Sol’s propulsion projects. Observer mode automatically starts the next drive when the lab has enough supplies. Enable **sandbox controls** in Settings to choose research and dispatch fleets. The **God tools** menu can spawn an alien empire in an unclaimed system, grant a colony independence, enrich a system or trigger a supernova.
- **Settings** starts a new history with a random seed. Enter a numeric seed to replay that galaxy. Beginning a new epoch replaces the current save. The universe saves automatically every 15 seconds in browser storage. **Save** preserves it immediately.
- On a phone, tap **Deck** to open the observation deck or the current object's inspector. Tap its X to return to the map. Pinch to zoom or use the five scale buttons.

## Simulation rules

The galaxy begins in 2200 with 160 primary systems and 32,768 additional survey systems, distributed across a disk approximately 100,000 light-years across. Sol is the only inhabited system at the start. The TSS Peregrine carries humanity’s first settlers to Proxima Centauri. A Terran ship starts at 0.20 light-years per simulated year. At 10× playback, the first crossing takes about 8.5 seconds.

Sol’s lab can develop ion propulsion, nuclear pulse engines, fusion torches, antimatter drives, and warp in order. Warp covers 100,000 light-years in about 27 seconds at 10×. Each new leg uses the ship owner’s current drive, with a two-year minimum transit. Voyages already underway keep their scheduled arrival. Opening a survey system generates its worlds and preserves subsequent changes. Search for a designation such as EC-01917 to visit one directly.

Every inhabited system has extraction, processing, agriculture, science and orbital facilities. Each holds a separate inventory. Local haulers have finite manifests and travel time. Ore leaves a mine aboard a hauler, reaches a refinery, becomes alloys and fuel, then travels to a starport or laboratory. Ships remove their manifest from their origin starport at launch and deliver it only on arrival. Colony ships carry real settlers and supplies; a settlement appears only on arrival. Fleets can return or dock when ownership changes during a crossing.

Established colonies can declare independence when they have a mature settlement and the port supplies to operate on their own. The founding system keeps its population, facilities, and inventory, and the new civilization inherits its parent’s current drive. Its Civilizations profile links to its parent civilization and the system that sent its first settlers. Political ownership and population ancestry are tracked separately through wars and migration.

Civilizations open trade as their ports come within reach. Freighters spend the outward leg carrying one commodity and load the agreed imports at the partner port if the accord and reserves hold. Border settlements and disputed claims can close trade and lead to war. Truces give neighbors time to reopen their routes. Older saves load with their established civilizations, cargo, and accords.

Mass resources use kilotonnes (kt); research uses research points (RP). Mine reserves are finite. A production/consumption ledger tracks every resource, including destruction and god interventions. There is no shared galactic resource pool.

The simulation advances in deterministic 0.1-year steps. Time acceleration changes how fast history is presented, not the outcome. World populations are aggregated. Each in-flight cargo carrier has its own manifest, endpoints, progress and arrival time. The system chart compresses orbital distances logarithmically so inner and outer worlds are visible together.

## Verification

```sh
npm test
npm run build
```

The engine suite covers deterministic time stepping, Sol’s first colony, divergent histories, independence, alien empires, trade and cargo conservation, diplomatic escalation, propulsion research, and save migration. Browser playtests cover map controls, the ship camera, research, trade voyages, event navigation, save and reload, and desktop and touch layouts.

## Code

- `src/sim.ts`: pure simulation, actions, inventories, factions and technology data.
- `src/Galaxy.tsx`: WebGL lifecycle and atlas canvas.
- `src/atlas/three/`: Three.js scene, camera, picking, route and hull rendering. Other atlas modules provide the survey catalog, artwork and inspector.
- `src/worlds.ts`: orbital elements, planet generation and facility assignments.
- `src/observatory/`: observer navigation, map controls, observation deck, civilization profiles, fleet tracking and chronicle.
- `src/App.tsx`: simulation clock, camera navigation, inspectors and optional sandbox controls.
- `src/persistence.ts`: local browser save/load and numeric formatting.
- `public/assets`: planetary maps and stellar artwork.
- `public/fonts`: self-hosted DM Sans and IBM Plex Mono.
