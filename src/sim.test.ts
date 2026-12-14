import assert from "node:assert/strict";
import {
  createSimulation,
  distanceLY,
  travelYears,
  shipSpeed,
  loadSimulation,
  saveSimulation,
  surveySystem,
  tick,
  dispatchShip,
  intervene,
  materialTotals,
  queueResearch,
  nextMiningTech,
  getStats,
  RESOURCES,
  SIMULATION_VERSION,
  emptyCargo,
  type Simulation,
} from "./sim";
import { syncWorlds } from "./worlds";

function assertMaterials(sim: Simulation) {
  const actual = materialTotals(sim);
  for (const r of RESOURCES) {
    const expected =
      sim.ledger.initial[r] + sim.ledger.produced[r] - sim.ledger.consumed[r];
    // Galaxy-depth Task 2 recalibration: 1e-5 -> 1e-4. On the 3900y run ore
    // totals reach ~1.85e7 kt and the measured ledger-vs-inventory drift is
    // ~2e-5 kt (~1e-12 relative) — floating-point summation noise across
    // ~40k steps, tipped past the old bound by the new planner trajectory,
    // not a material leak (real leaks lose whole cargoes).
    assert.ok(
      Math.abs(actual[r] - expected) < 1e-4,
      `${r}: ${actual[r]} vs ledger ${expected}`,
    );
    assert.ok(actual[r] >= -1e-8);
  }
  for (const star of sim.stars) {
    assert.ok(Number.isFinite(star.population) && star.population >= 0);
    for (const f of star.facilities)
      for (const r of RESOURCES)
        assert.ok(
          f.inventory[r] >= -1e-8,
          `${star.name}/${f.kind}/${r} negative`,
        );
    for (const h of star.haulers)
      for (const r of RESOURCES) assert.ok(h.cargo[r] >= -1e-8);
  }
}
{
  const a = createSimulation(7),
    b = createSimulation(7);
  assert.equal(a.stars.length, 160);
  assert.deepEqual(a, b);
  assert.equal(a.stars[0].id, "sol");
  assert.equal(a.stars[0].population + a.ships[0].population, 8400);
  tick(a, 75);
  for (let i = 0; i < 300; i++) tick(b, 0.25);
  assert.deepEqual(
    a,
    b,
    "Time acceleration must not alter the simulation outcome",
  );
  assertMaterials(a);
}
{
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  tick(sim, 22);
  const home = sim.stars[0],
    dest = sim.stars.find((s) => s.owner === 0 && s.id !== "sol")!;
  const port = home.facilities.find((f) => f.kind === "port")!;
  // Task 9 retune (measured): leaner troop upkeep lets the planner equip a
  // ~2.7-unit Sol garrison by year 2222, draining port metal to ~76, below
  // the freighter's 100kt launch cost. Top up ledger-honestly (before the
  // totals snapshot below) so this dispatch tests cargo transfer, not the
  // planner's draw.
  port.inventory.metal += 500;
  sim.ledger.initial.metal += 500;
  const before = materialTotals(sim);
  const beforePort = port.inventory.metal;
  const result = dispatchShip(sim, "sol", dest.id);
  assert.ok(result.ok);
  assert.equal(port.inventory.metal, beforePort - 100);
  // Cargo moves from the facility sum to the ship sum, reordering floating-point
  // addition; conservation holds to rounding error, not bit-for-bit.
  const afterTotals = materialTotals(sim);
  for (const r of RESOURCES)
    assert.ok(
      Math.abs(afterTotals[r] - before[r]) < 1e-9,
      `Loading a ship must only transfer existing resources (${r})`,
    );
  assertMaterials(sim);
  const ship = sim.ships.at(-1)!;
  assert.ok(Math.abs(ship.totalYears - 21.2) < 1e-7, "Nearby trips use the starting drive");
}
{
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const neutral = sim.stars.find((s) => s.owner < 0)!;
  const result = dispatchShip(sim, sol.id, neutral.id, "colony");
  assert.ok(result.ok);
  const ship = sim.ships.at(-1)!;
  ship.totalYears = 0.1;
  tick(sim, 0.1);
  assert.equal(neutral.owner, 0);
  // Galaxy-depth Task 1: colony ships now land 20.0 settlers (was 2.0).
  assert.equal(neutral.population, 20.0);
  assertMaterials(sim);
  // A colony already claimed by the same faction accepts the arriving settlers.
  const target = sim.stars.find((s) => s.owner < 0)!;
  assert.ok(dispatchShip(sim, sol.id, target.id, "colony").ok);
  const first = sim.ships.at(-1)!;
  assert.ok(dispatchShip(sim, sol.id, target.id, "colony").ok);
  const following = sim.ships.at(-1)!;
  first.totalYears = following.totalYears = 0.1;
  tick(sim, 0.1);
  assert.ok(!sim.ships.includes(following));
  // Galaxy-depth Task 1: two colony ships land 20.0 settlers each (was 4.0 total).
  assert.equal(target.population, 40.0);
  assertMaterials(sim);
  // Too-small settlements cannot duplicate inhabitants to crew a new vessel
  // (Galaxy-depth Task 1: the floor is now 20.0 passengers + 0.01 reserve,
  // so a 20.0-population origin refuses).
  neutral.population = 20.0;
  const other = sim.stars.find((s) => s.owner < 0)!;
  assert.equal(dispatchShip(sim, neutral.id, other.id, "colony").ok, false);
}
{
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const target = sim.stars[1];
  assert.ok(intervene(sim, target.id, "seed").ok);
  assert.ok(dispatchShip(sim, "sol", target.id, "warship").ok);
  const ship = sim.ships.at(-1)!;
  target.owner = 0;
  ship.totalYears = 0.1;
  const battles = sim.conflicts;
  tick(sim, 0.1);
  assert.equal(
    sim.conflicts,
    battles,
    "A fleet must not attack a friendly system after ownership changes",
  );
  assert.equal(target.warships, 1, "The surviving friendly warship stations in orbit");
  assertMaterials(sim);
}
{
  const sim = createSimulation();
  const lab = sim.stars[0].facilities.find((f) => f.kind === "lab")!;
  assert.ok(queueResearch(sim, "ion-drives").ok);
  assert.ok(lab.inventory.science < 120);
  assert.equal(queueResearch(sim, "fusion-torch").ok, false);
  tick(sim, 20.2);
  assert.ok(sim.research.completed.includes("ion-drives"));
  assertMaterials(sim);
  const deficit = createSimulation();
  deficit.stars[0].facilities.find((f) => f.kind === "lab")!.inventory.science =
    0;
  assert.equal(
    queueResearch(deficit, "ion-drives").ok,
    false,
    "Research may not teleport material from another facility",
  );
}
// Task 8: the research institute relocates when Sol falls. queueResearch draws
// on the institute lab (Sol while Terran-held, else faction 0's home lab, else
// the owned lab richest in science) instead of stalling forever on Sol.
{
  const stockLab = (sim: Simulation, starId: string, techId: string) => {
    const star = sim.stars.find((s) => s.id === starId)!;
    const lab = star.facilities.find((f) => f.kind === "lab")!;
    const tech = sim.techs.find((t) => t.id === techId)!;
    for (const r of RESOURCES) {
      const extra = tech.cost[r] + 100;
      lab.inventory[r] += extra;
      sim.ledger.initial[r] += extra;
    }
    return lab;
  };
  // (a) Sol captured by faction 1: its stocked lab is the richest-science
  // fallback, so the next mining tech queues and pays from the Sol lab.
  {
    const sim = createSimulation();
    assert.ok(intervene(sim, sim.stars[1].id, "seed").ok);
    const sol = sim.stars[0];
    sol.owner = 1;
    const tech = nextMiningTech(sim)!;
    const lab = stockLab(sim, sol.id, tech.id);
    const before = { ...lab.inventory };
    const result = queueResearch(sim, tech.id);
    assert.ok(result.ok, result.message);
    assert.equal(sim.research.active, tech.id);
    for (const r of RESOURCES)
      assert.ok(
        Math.abs(lab.inventory[r] - (before[r] - tech.cost[r])) < 1e-9,
        `${r} must be drawn from the captured Sol lab`,
      );
    assertMaterials(sim);
  }
  // (b) Faction 0 extinct (no star owned by 0): an alien lab richest in
  // science becomes the institute and pays for the queued tech.
  {
    const sim = createSimulation();
    const rival = sim.stars[1];
    assert.ok(intervene(sim, rival.id, "seed").ok);
    for (const star of sim.stars) if (star.owner === 0) star.owner = rival.owner;
    assert.ok(sim.stars.every((s) => s.owner !== 0), "fixture: faction 0 extinct");
    const solLab = sim.stars[0].facilities.find((f) => f.kind === "lab")!;
    sim.ledger.consumed.science += solLab.inventory.science;
    solLab.inventory.science = 0;
    const solBefore = { ...solLab.inventory };
    const tech = nextMiningTech(sim)!;
    const lab = stockLab(sim, rival.id, tech.id);
    const before = { ...lab.inventory };
    const result = queueResearch(sim, tech.id);
    assert.ok(result.ok, result.message);
    assert.equal(sim.research.active, tech.id);
    for (const r of RESOURCES)
      assert.ok(
        Math.abs(lab.inventory[r] - (before[r] - tech.cost[r])) < 1e-9,
        `${r} must be drawn from the alien institute lab`,
      );
    assert.deepEqual(solLab.inventory, solBefore, "Sol lab untouched");
    // The completion log is filed at the relocated institute star, not Sol.
    sim.research.progress = 0.999999;
    tick(sim, 0.1);
    assert.ok(sim.research.completed.includes(tech.id));
    const completion = sim.events.find(
      (e) => e.type === "research" && e.message.includes(tech.name),
    );
    assert.equal(completion?.starId, rival.id, "completion logged at the institute star");
    assertMaterials(sim);
  }
  // (c) No owned labs anywhere: unavailable, and nothing mutates.
  {
    const sim = createSimulation();
    for (const star of sim.stars) star.owner = -1;
    const lab = sim.stars[0].facilities.find((f) => f.kind === "lab")!;
    const before = { ...lab.inventory };
    const result = queueResearch(sim, "deep-vein-prospecting");
    assert.equal(result.ok, false);
    assert.ok(result.message?.includes("institute"), result.message);
    assert.equal(sim.research.active, null);
    assert.deepEqual(sim.research.completed, []);
    assert.deepEqual(lab.inventory, before, "failed queue mutates nothing");
  }
}
{
  const sim = createSimulation();
  for (const yrs of [100, 200, 300, 400]) {
    tick(sim, yrs, { autoPropulsion: true });
    assertMaterials(sim);
  }
  const neutral = sim.stars.find((s) => s.owner < 0 && !s.destroyed)!;
  intervene(sim, neutral.id, "seed");
  assertMaterials(sim);
  intervene(sim, neutral.id, "enrich");
  assertMaterials(sim);
  intervene(sim, neutral.id, "supernova");
  assertMaterials(sim);
  // Galaxy-scaling mining tree (Task 1): observer research interleaves mining
  // techs and lab stockpiles claim more port metal, so settlement runs a
  // little later (23 systems at the old 150y mark, 26 by 300y). Same property:
  // civilizations keep settling new systems over the long run.
  // Task 2 scale-up: bigger garrisons burn more port stock and colonies are
  // founded by 2.0 settlers, so settlement runs slower (measured with the
  // floor-corrected planner guard: 64 systems by year 4100). Final tick
  // extended 300y -> 900y.
  // Task 9 (measured): leaner troop upkeep fields still larger garrisons
  // whose equipment/upkeep draws slow settlement further (22 inhabited by
  // year 4100, below the >24 assertion; 37 by year 5000). Final tick
  // extended 900y -> 1800y; the property asserted is unchanged.
  tick(sim, 1800, { autoPropulsion: true });
  assertMaterials(sim);
  assert.ok(
    sim.factions.some((faction) => faction.founding?.parentId === 0),
    "Long-running colonies should found new civilizations",
  );
  assert.ok(
    getStats(sim).inhabited > 24,
    "Civilizations should settle new systems",
  );
}
// A complete galactic chart still contains routes within reach of the first engines.
{
  for (const seed of [0, 7, 142]) {
    const sim = createSimulation(seed);
    const sol = sim.stars[0];
    const proxima = sim.stars[4];
    assert.ok(Math.abs(distanceLY(sol, proxima) - 4.24) < 1e-8);
    assert.ok(Math.abs(travelYears(sim, sol, proxima) - 21.2) < 1e-7);
    const diameter = Math.max(
      ...sim.stars.map((a) =>
        Math.max(...sim.stars.map((b) => distanceLY(a, b))),
      ),
    );
    assert.ok(diameter > 80_000 && diameter < 115_000);
    assert.ok(sim.stars.some((s) => travelYears(sim, sol, s) > 200_000));
  }
}

// Observer research uses the same cargo ledger as manual projects and advances independently of frame rate.
{
  const auto = { autoPropulsion: true };
  const expected = ["ion-drives", "nuclear-pulse", "fusion-torch", "antimatter", "warp-drive"];
  for (const seed of [0, 7, 142]) {
    const sim = createSimulation(seed);
    // Galaxy-scaling mining tree (Task 1): observer research now interleaves
    // the mining chain by tier (propulsion wins ties), reaching warp at ~300y
    // instead of 255y. The propulsion completion order is unchanged.
    tick(sim, 300, auto);
    assert.deepEqual(
      sim.research.completed.filter((id) => expected.includes(id)),
      expected,
    );
    assert.ok(sim.research.completed.includes("deep-vein-prospecting"));
    assert.equal(shipSpeed(sim), 1500);
    assert.ok(sim.factions[1].drive && shipSpeed(sim, 1) < shipSpeed(sim));
    assert.equal(travelYears(sim, sim.stars[0], sim.stars[4]), 2);
    assertMaterials(sim);
    if (seed === 7) {
      const chunked = createSimulation(seed);
      for (let i = 0; i < 1200; i++) tick(chunked, 0.25, auto);
      assert.deepEqual(chunked, sim);
    }
  }
  const manual = createSimulation();
  assert.ok(queueResearch(manual, "ion-drives").ok);
  tick(manual, 22);
  assert.deepEqual(manual.research.completed, ["ion-drives"]);
  assert.equal(manual.research.active, null);
  tick(manual, 0.1, auto);
  // Mining tier 1 (deep-vein prospecting) now beats propulsion tier 2 in
  // observer auto-research (Task 1 lowest-tier rule).
  assert.equal(manual.research.active, "deep-vein-prospecting");
  assertMaterials(manual);
}

// Older catalogs gain the Warp project without resetting paid research or scheduled voyages.
{
  const source = createSimulation();
  tick(source, 1, { autoPropulsion: true });
  const legacy = JSON.parse(saveSimulation(source));
  legacy.techs = legacy.techs.filter((tech: { id: string }) => tech.id !== "warp-drive");
  const ion = legacy.techs.find((tech: { id: string }) => tech.id === "ion-drives");
  ion.duration = 40;
  delete ion.cruiseSpeed;
  const loaded = loadSimulation(JSON.stringify(legacy))!;
  assert.deepEqual(loaded.techs, source.techs);
  assert.deepEqual(loaded.research, source.research);
  assert.deepEqual(loaded.ships, source.ships);
  assert.deepEqual(loaded.ledger, source.ledger);
  assertMaterials(loaded);
}

// A new leg uses the ship owner's drive, including a colony vessel turned away by a rival.
{
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const target = sim.stars.filter((star) => star.owner < 0).at(-1)!;
  assert.ok(dispatchShip(sim, sol.id, target.id, "colony").ok);
  const ship = sim.ships.at(-1)!;
  const departure = { year: ship.departureYear, arrival: ship.arrivalYear, duration: ship.totalYears };
  sim.research.completed.push("warp-drive");
  tick(sim, 0.1);
  assert.equal(ship.departureYear, departure.year);
  assert.equal(ship.arrivalYear, departure.arrival);
  assert.equal(ship.totalYears, departure.duration);
  const cargo = { ...ship.cargo };
  assert.ok(intervene(sim, target.id, "seed").ok);
  ship.progress = 1 - 0.05 / ship.totalYears;
  const endings: { destination: string; outcome: string }[] = [];
  const options = {
    onCrossingEnd(finished: typeof ship, outcome: string) {
      if (finished.id === ship.id) endings.push({ destination: finished.destination, outcome });
    },
  };
  tick(sim, 0.1, options);
  assert.equal(ship.origin, target.id);
  assert.equal(ship.destination, sol.id);
  assert.equal(ship.progress, 0);
  assert.equal(ship.totalYears, travelYears(sim, target, sol, ship.owner));
  assert.deepEqual(ship.cargo, cargo);
  assert.deepEqual(endings, []);
  ship.progress = 1 - 0.05 / ship.totalYears;
  tick(sim, 0.1, options);
  assert.deepEqual(endings, [{ destination: sol.id, outcome: "arrived" }]);
  assertMaterials(sim);
}

// Migrating a 96-star chart preserves every physical separation and in-flight manifest.
{
  const original = createSimulation(7);
  const old = JSON.parse(saveSimulation(original));
  old.version = 2;
  old.stars = old.stars.slice(0, 96);
  for (const [i, star] of old.stars.entries()) {
    star.x = Math.cos(i * 2.4) * (50 + i * 7);
    star.y = Math.sin(i * 2.4) * (50 + i * 6);
    delete star.region;
    delete star.regionName;
  }
  const migrated = loadSimulation(JSON.stringify(old))!;
  assert.equal(migrated.version, SIMULATION_VERSION);
  assert.equal(migrated.stars.length, 160);
  assert.deepEqual(migrated.ships, old.ships);
  assert.deepEqual(migrated.ledger, old.ledger);
  assert.equal(migrated.rng, old.rng);
  for (let i = 0; i < 96; i++) {
    const a = old.stars[i],
      b = old.stars[95 - i];
    const previousLY = Math.hypot(a.x - b.x, a.y - b.y) / 70;
    assert.ok(
      Math.abs(
        distanceLY(migrated.stars[i], migrated.stars[95 - i]) - previousLY,
      ) < 1e-8,
    );
  }
  assert.deepEqual(loadSimulation(saveSimulation(migrated)), migrated);
}

{
  const sim = createSimulation(7);
  const before = materialTotals(sim);
  const rng = sim.rng;
  const descriptor = {
    id: "survey-example",
    name: "Test relay",
    x: 127.54,
    y: 69.08,
    type: "M-type red dwarf",
    planets: 3,
    richness: 0.9,
    habitability: 0.23,
  };
  const star = surveySystem(sim, descriptor);
  assert.equal(surveySystem(sim, descriptor), star);
  assert.equal(star.worlds.length, descriptor.planets);
  assert.equal(sim.rng, rng);
  assert.deepEqual(materialTotals(sim), before);
  assert.ok(intervene(sim, star.id, "seed").ok);
  assert.equal(surveySystem(sim, descriptor).owner, 1);
  // Derive-on-read (Task 4): migration syncs worlds on load while the live
  // sim's derived shares may be stale; canonicalize before comparing.
  for (const s of sim.stars) syncWorlds(s);
  assert.deepEqual(loadSimulation(saveSimulation(sim)), sim);
}

console.log(
  "Simulation checks passed: deterministic stepping, local research inventory, dispatch and arrival cargo conservation, colonization, friendly fleets, long-run autonomy, interventions.",
);
