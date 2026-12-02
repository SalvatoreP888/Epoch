# EPOCH — A galaxy in motion

A live galaxy observatory built with React, TypeScript, Vite and Canvas2D. Watch four autonomous civilizations settle worlds, move cargo and contest systems. The galactic atlas, fleet camera and chronicle all read from the same simulation.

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
npm install
npm run dev
```

The development server binds to `0.0.0.0:3000`. `npm run build` creates the production bundle in `dist/`.

Open **Field guide** in the playback bar for the map controls. Each session starts in observer mode at 10× speed.

- Scroll or pinch from the full galactic disk through sectors and stellar neighborhoods into star systems and worlds. The 1–5 keys jump between scales. In the wide view, **Viewing angle** tilts the disk from near face-on to near edge-on. Click the locator inset while zoomed in to travel to another sector. Double-click a stellar association to resolve its members, or select a catalogued star to explore its planets.
- Select a civilization on the **Observation deck** to see its population, vessels and inhabited systems. Choose a system to enter its planetary view. At galaxy scale the political and shipping charts spread nearby colonies apart to make ownership and fleet paths legible. Closer views use their physical coordinates.
- Select a ship on the map or choose **Track** in **Fleets** to inspect its cargo, route, ETA and destination. Panning or zooming releases the camera. **Industry** shows the facilities on the selected world.
- Drag the map to pan; scroll or use +/− to zoom. Home resets the camera. Search finds named stars.
- Time advances at 0.25 simulated years per real second at 1×, up to 250 years per second at 1,000×. Space pauses.
- Pause also freezes weather, engines and stellar activity. The atlas respects the device’s reduced-motion setting for camera travel and ambient animation. Ship positions and planetary orbits still track the simulation clock.
- **Chronicle** records fleet movements, settlements, conflicts and discoveries. Filter by event type or select an event with a location to move the camera to that system.
- Enable **sandbox controls** in Settings to dispatch vessels, fund research at Sol’s laboratory, seed life, enrich a system or trigger a supernova. Switch back to observer mode at any time. Both modes share the current universe and its save.
- **Settings** generates a repeatable new galaxy from a numeric seed. This replaces the current save. The universe saves automatically every 15 seconds in browser storage; Save preserves it immediately.
- On a phone, tap **Deck** to open the observation deck or the current object's inspector. Tap its X to return to the map. Pinch to zoom or use the five scale buttons.

## Simulation rules

The galaxy begins in 2200 with 160 primary systems and 32,768 additional survey systems, distributed across a disk approximately 100,000 light-years across. Each chart unit represents 50 light-years. A Terran ship initially travels at 0.02 c. It takes 212 simulated years to reach Proxima from Sol and millions to cross much of the disk. Opening a survey system generates its worlds and preserves subsequent changes. Search for a designation such as EC-01917 to visit one directly.

Every inhabited system has extraction, processing, agriculture, science and orbital facilities. Each holds a separate inventory. Local haulers have finite manifests and travel time. Ore leaves a mine aboard a hauler, reaches a refinery, becomes alloys and fuel, then travels to a starport or laboratory. Ships remove their manifest from their origin starport at launch and deliver it only on arrival. Colony ships carry real settlers and supplies; a settlement appears only on arrival. Fleets can return or dock when ownership changes during a crossing.

Mass resources use kilotonnes (kt); research uses research points (RP). Mine reserves are finite. A production/consumption ledger tracks every resource, including destruction and god interventions. There is no shared galactic resource pool.

The simulation advances in deterministic 0.1-year steps. Time acceleration changes how fast history is presented, not the outcome. World populations are aggregated. Each in-flight cargo carrier has its own manifest, endpoints, progress and arrival time. The system chart compresses orbital distances logarithmically so inner and outer worlds are visible together.

## Verification

```sh
npm test
npm run build
```

The engine suite covers seeded generation, deterministic time stepping, cargo transfer/conservation, arrivals, colonization, friendly fleets, local research costs, autonomous expansion/conflict, and god interventions. Browser playtests cover map controls, dispatch, research, save/reload, seed generation, and desktop/mobile layouts.

## Code

- `src/sim.ts`: pure simulation, actions, inventories, factions and technology data.
- `src/Galaxy.tsx`: Continuous camera, pointer and touch navigation.
- `src/atlas/`: galaxy, orrery and world renderers, procedural planet surfaces, inspector and flight monitor.
- `src/worlds.ts`: orbital elements, planet generation and facility assignments.
- `src/observatory/`: observer navigation, map controls, observation deck, civilization profiles, fleet tracking and chronicle.
- `src/App.tsx`: simulation clock, camera navigation, inspectors and optional sandbox controls.
- `src/persistence.ts`: local browser save/load and numeric formatting.
- `public/assets`: planetary maps and stellar artwork.
- `public/fonts`: self-hosted DM Sans and IBM Plex Mono.
