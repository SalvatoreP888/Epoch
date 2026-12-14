import assert from "node:assert/strict";
import {
  RESOURCES,
  SIMULATION_VERSION,
  createSimulation,
  dispatchShip,
  emptyCargo,
  getFacilityWorld,
  getHaulerRoute,
  getWorlds,
  surveySystem,
  intervene,
  loadSimulation,
  materialTotals,
  saveSimulation,
  tick,
  worldPhase,
  type Simulation,
  type Star,
} from "./sim";
import { loadGame, saveGame } from "./persistence";
import { syncWorlds } from "./worlds";
import { lookupSurveySystem } from "./atlas/SurveyCatalog";
import { presentAtlas } from "./atlas/presentation";

const EPSILON = 1e-7;
function near(actual: number, expected: number, message = "") {
  assert.ok(
    Math.abs(actual - expected) < EPSILON,
    `${message}: ${actual} vs ${expected}`,
  );
}
function assertConserved(sim: Simulation) {
  const actual = materialTotals(sim);
  for (const r of RESOURCES) {
    near(
      actual[r],
      sim.ledger.initial[r] + sim.ledger.produced[r] - sim.ledger.consumed[r],
      `${r} conservation`,
    );
  }
}
function rebaseLedger(sim: Simulation) {
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
}
/** Turn off unrelated production, traffic, and material consumption to observe one shipment. */
function isolatedSimulation(withColony = false): Simulation {
  const sim = createSimulation(7);
  sim.nextAutonomy = 1e12;
  if (withColony) tick(sim, 22);
  sim.ships = [];
  for (const star of sim.stars) {
    star.haulers = [];
    star.receipts = [];
    for (const facility of star.facilities) {
      facility.inventory = emptyCargo();
      facility.production = 0;
      if (facility.reserves !== undefined) facility.reserves = 0;
    }
  }
  rebaseLedger(sim);
  return sim;
}
function materialLocations(sim: Simulation) {
  return {
    stars: sim.stars.map((star) => ({
      id: star.id,
      facilities: star.facilities.map((f) => ({
        id: f.id,
        inventory: { ...f.inventory },
      })),
      haulers: star.haulers.map((h) => ({
        id: h.id,
        cargo: { ...h.cargo },
        progress: h.progress,
        totalYears: h.totalYears,
      })),
    })),
    ships: sim.ships.map((s) => ({
      id: s.id,
      cargo: { ...s.cargo },
      progress: s.progress,
      totalYears: s.totalYears,
    })),
  };
}
function removePlanetaryFields(sim: Simulation): unknown {
  const legacy = JSON.parse(saveSimulation(sim));
  delete legacy.version;
  for (const star of legacy.stars) {
    delete star.worlds;
    delete star.receipts;
    for (const facility of star.facilities) {
      delete facility.worldIndex;
      delete facility.location;
    }
    for (const hauler of star.haulers) {
      for (const key of [
        "name",
        "originWorld",
        "destinationWorld",
        "mode",
        "departureYear",
        "arrivalYear",
        "originPhase",
        "destinationPhase",
      ])
        delete hauler[key];
    }
  }
  for (const ship of legacy.ships) {
    for (const key of [
      "originWorld",
      "destinationWorld",
      "departureYear",
      "arrivalYear",
      "route",
    ])
      delete ship[key];
  }
  return legacy;
}

// Geography comes from the seed, without consuming the simulation's event RNG or moving stock.
{
  const a = createSimulation(7);
  const b = createSimulation(7);
  const rng = a.rng;
  const before = materialLocations(a);
  for (const star of [...a.stars].reverse()) getWorlds(a, star);
  assert.equal(a.rng, rng);
  assert.deepEqual(
    materialLocations(a),
    before,
    "Inspecting geography must not relocate material",
  );
  assert.deepEqual(
    a.stars.map((s) => s.worlds),
    b.stars.map((s) => s.worlds),
  );
  const differentSeed = createSimulation(19);
  assert.notDeepEqual(a.stars[4].worlds, differentSeed.stars[4].worlds);
  // Derive-on-read (Task 4): launches/ticks no longer sync world shares, so
  // refresh explicitly before asserting shares sum to star population.
  for (const star of a.stars) syncWorlds(star);
  for (const star of a.stars) {
    assert.equal(star.worlds.length, star.planets);
    for (const [index, world] of star.worlds.entries()) {
      assert.equal(world.index, index);
      assert.equal(world.id, `${star.id}-world-${index}`);
      assert.ok(Number.isFinite(world.radiusAU) && world.radiusAU > 0);
      assert.ok(Number.isFinite(world.periodYears) && world.periodYears > 0);
      assert.ok(Number.isFinite(world.radiusKm) && world.radiusKm > 0);
      assert.match(world.color, /^#[0-9a-f]{6}$/i);
      assert.ok(world.phase >= 0 && world.phase < Math.PI * 2);
      if (index > 0)
        assert.ok(world.radiusAU > star.worlds[index - 1].radiusAU);
      const phase = worldPhase(world, a.year);
      assert.ok(phase >= 0 && phase < Math.PI * 2);
      near(
        worldPhase(world, a.year + world.periodYears),
        phase,
        "Full orbit returns to phase",
      );
    }
    for (const facility of star.facilities) {
      const index = getFacilityWorld(star, facility);
      assert.ok(index >= 0 && index < star.worlds.length);
      assert.equal(facility.worldIndex, index);
      assert.equal(
        facility.location,
        facility.kind === "port" ? "orbit" : "surface",
      );
    }
    near(
      star.worlds.reduce((n, w) => n + w.population, 0),
      star.population,
      `${star.name} planetary population`,
    );
  }
  const sol = a.stars.find((s) => s.id === "sol")!;
  assert.deepEqual(
    sol.worlds.map((w) => w.name),
    [
      "Mercury",
      "Venus",
      "Earth",
      "Mars",
      "Jupiter",
      "Saturn",
      "Uranus",
      "Neptune",
    ],
  );
  near(sol.worlds[2].radiusAU, 1);
  near(sol.worlds[2].periodYears, 1);
  near(sol.worlds[3].radiusAU, 1.524);
  assert.equal(
    getFacilityWorld(sol, sol.facilities.find((f) => f.kind === "mine")!),
    0,
  );
  assert.equal(
    getFacilityWorld(sol, sol.facilities.find((f) => f.kind === "refinery")!),
    3,
  );
  assert.equal(
    getFacilityWorld(sol, sol.facilities.find((f) => f.kind === "port")!),
    2,
  );
  assert.ok(new Set(sol.facilities.map((f) => f.worldIndex)).size >= 3);
  assertConserved(a);
}

// Fractional frames advance a vessel continuously across a fixed-step boundary.
{
  const sim = createSimulation(7);
  const sol = sim.stars.find((star) => star.id === "sol")!;
  const ship = sim.ships[0];
  const cutter = sol.haulers.find(
    (carrier) => carrier.mode === "interplanetary",
  )!;
  const initialShip = ship.progress;
  const initialCutter = cutter.progress;
  const year = sim.year;
  tick(sim, 0.075);
  const before = saveSimulation(sim);
  const midway = presentAtlas(sim, sol);
  near(midway.sim.year, year + 0.075);
  near(midway.sim.ships[0].progress, initialShip + 0.075 / ship.totalYears);
  near(
    midway.star.haulers.find((h) => h.id === cutter.id)!.progress,
    initialCutter + 0.075 / cutter.totalYears,
  );
  assert.equal(midway.sim.remainder, 0);
  assert.equal(saveSimulation(sim), before);
  tick(sim, 0.035);
  const next = presentAtlas(sim, sol);
  near(next.sim.year, year + 0.11);
  near(next.sim.ships[0].progress, initialShip + 0.11 / ship.totalYears);
  near(
    next.star.haulers.find((h) => h.id === cutter.id)!.progress,
    initialCutter + 0.11 / cutter.totalYears,
  );
}

// Ore is removed from Mercury, travels aboard a real cutter, and only appears on Mars at arrival.
{
  const sim = isolatedSimulation();
  const sol = sim.stars.find((s) => s.id === "sol")!;
  const mine = sol.facilities.find((f) => f.kind === "mine")!;
  const refinery = sol.facilities.find((f) => f.kind === "refinery")!;
  mine.inventory.ore = 120;
  rebaseLedger(sim);
  const before = materialTotals(sim);
  tick(sim, 0.1);
  const carrier = sol.haulers.find(
    (h) => h.origin === mine.id && h.destination === refinery.id,
  )!;
  assert.ok(carrier, "Ore must have a physical carrier");
  assert.equal(carrier.mode, "interplanetary");
  assert.deepEqual(getHaulerRoute(sol, carrier), {
    originWorld: 0,
    destinationWorld: 3,
  });
  assert.ok(carrier.totalYears >= 0.25);
  assert.equal(carrier.progress, 0);
  assert.ok(carrier.cargo.ore > 0);
  near(mine.inventory.ore, 120 - carrier.cargo.ore);
  assert.equal(refinery.inventory.ore, 0, "Dispatch is not delivery");
  assert.deepEqual(materialTotals(sim), before);
  near(carrier.arrivalYear - carrier.departureYear, carrier.totalYears);
  near(carrier.originPhase, worldPhase(sol.worlds[0], carrier.departureYear));
  near(
    carrier.destinationPhase,
    worldPhase(sol.worlds[3], carrier.arrivalYear),
  );
  const originalCargo = { ...carrier.cargo };
  let steps = 0;
  while (sol.haulers.some((h) => h.id === carrier.id)) {
    const stillTravelling = carrier.progress + 0.1 / carrier.totalYears < 1;
    tick(sim, 0.1);
    if (stillTravelling) assert.equal(refinery.inventory.ore, 0);
    assertConserved(sim);
    assert.ok(
      ++steps < 200,
      "A finite inner-system route must eventually arrive",
    );
  }
  near(refinery.inventory.ore, originalCargo.ore);
  const receipt = sol.receipts.find((r) => r.carrierId === carrier.id)!;
  assert.ok(receipt, "Arrival must generate a cargo receipt");
  assert.equal(receipt.origin, mine.id);
  assert.equal(receipt.destination, refinery.id);
  assert.equal(receipt.originWorld, 0);
  assert.equal(receipt.destinationWorld, 3);
  assert.equal(receipt.mode, "interplanetary");
  assert.deepEqual(receipt.cargo, originalCargo);
  assert.ok(receipt.year >= carrier.arrivalYear - 1e-7);
  tick(sim, 0.1);
  assert.equal(
    sol.receipts.filter((r) => r.carrierId === carrier.id).length,
    1,
    "Each load is received exactly once",
  );
  assertConserved(sim);
}

// Local vehicles use different physical routes: ground transport and surface-to-orbit ascent.
{
  const sim = isolatedSimulation();
  const sol = sim.stars[0];
  const mine = sol.facilities.find((f) => f.kind === "mine")!;
  const refinery = sol.facilities.find((f) => f.kind === "refinery")!;
  const farm = sol.facilities.find((f) => f.kind === "farm")!;
  const port = sol.facilities.find((f) => f.kind === "port")!;
  mine.worldIndex = 2;
  refinery.worldIndex = 2;
  mine.inventory.ore = 60;
  farm.inventory.food = 60;
  rebaseLedger(sim);
  tick(sim, 0.1);
  const ground = sol.haulers.find(
    (h) => h.origin === mine.id && h.destination === refinery.id,
  )!;
  const ascent = sol.haulers.find(
    (h) => h.origin === farm.id && h.destination === port.id,
  )!;
  assert.equal(ground.mode, "ground");
  assert.equal(ascent.mode, "ascent");
  assert.equal(ground.originWorld, ground.destinationWorld);
  assert.equal(ascent.originWorld, ascent.destinationWorld);
  assert.ok(ground.totalYears > 0 && ascent.totalYears > ground.totalYears);
  assert.equal(refinery.inventory.ore, 0);
  assert.equal(port.inventory.food, 0);
  tick(sim, Math.max(ground.totalYears, ascent.totalYears) + 0.1);
  assert.ok(
    sol.receipts.some((r) => r.carrierId === ground.id && r.mode === "ground"),
  );
  assert.ok(
    sol.receipts.some((r) => r.carrierId === ascent.id && r.mode === "ascent"),
  );
  assertConserved(sim);
}

// Interstellar vessels depart from and arrive at explicit world orbits; cargo receipts use that same load.
{
  const sim = isolatedSimulation(true);
  const origin = sim.stars[0];
  const destination = sim.stars.find(
    (s) => s.owner === origin.owner && s.id !== origin.id,
  )!;
  const port = origin.facilities.find((f) => f.kind === "port")!;
  const destinationPort = destination.facilities.find(
    (f) => f.kind === "port",
  )!;
  port.inventory = { ...emptyCargo(), metal: 400, fuel: 200, food: 200 };
  rebaseLedger(sim);
  const before = materialTotals(sim);
  assert.ok(dispatchShip(sim, origin.id, destination.id, "freighter").ok);
  const ship = sim.ships.at(-1)!;
  assert.deepEqual(materialTotals(sim), before);
  const route = JSON.parse(JSON.stringify(ship.route));
  assert.equal(ship.route.origin.starId, origin.id);
  assert.equal(ship.route.destination.starId, destination.id);
  assert.equal(ship.originWorld, getFacilityWorld(origin, port));
  assert.equal(
    ship.destinationWorld,
    getFacilityWorld(destination, destinationPort),
  );
  near(ship.route.origin.orbitAU, origin.worlds[ship.originWorld].radiusAU);
  near(
    ship.route.destination.orbitAU,
    destination.worlds[ship.destinationWorld].radiusAU,
  );
  near(ship.departureYear, sim.year);
  near(ship.arrivalYear - ship.departureYear, ship.totalYears);
  near(
    ship.route.origin.phase,
    worldPhase(origin.worlds[ship.originWorld], ship.departureYear),
  );
  near(
    ship.route.destination.phase,
    worldPhase(destination.worlds[ship.destinationWorld], ship.arrivalYear),
  );
  tick(sim, 0.1);
  assert.deepEqual(
    ship.route,
    route,
    "A moving planet must not alter an in-flight route snapshot",
  );
  const shipment = { ...ship.cargo };
  ship.progress = 1 - 0.05 / ship.totalYears;
  tick(sim, 0.1);
  assert.ok(!sim.ships.includes(ship));
  const receipt = destination.receipts.find((r) => r.carrierId === ship.id)!;
  assert.ok(receipt);
  assert.equal(receipt.mode, "interstellar");
  assert.equal(receipt.origin, origin.id);
  assert.equal(receipt.destination, destinationPort.id);
  assert.deepEqual(receipt.cargo, shipment);
  near(destinationPort.inventory.metal, shipment.metal);
  near(destinationPort.inventory.fuel, shipment.fuel);
  near(destinationPort.inventory.food, shipment.food);
  assertConserved(sim);
}

// Old saves gain geography and route metadata, preserving every existing load and stockpile in place.
{
  const original = createSimulation(7);
  tick(original, 0.3);
  const legacy = removePlanetaryFields(original);
  const migrated = loadSimulation(JSON.stringify(legacy));
  assert.ok(migrated);
  assert.equal(migrated.version, SIMULATION_VERSION);
  assert.equal(migrated.year, original.year);
  assert.equal(migrated.rng, original.rng);
  assert.deepEqual(materialLocations(migrated), materialLocations(original));
  assert.deepEqual(materialTotals(migrated), materialTotals(original));
  assert.deepEqual(migrated.ledger, original.ledger);
  for (const star of migrated.stars) {
    assert.equal(star.worlds.length, star.planets);
    assert.ok(Array.isArray(star.receipts));
    for (const hauler of star.haulers) {
      assert.ok(
        Number.isFinite(hauler.departureYear) &&
          Number.isFinite(hauler.arrivalYear),
      );
      assert.ok(
        star.worlds[hauler.originWorld] && star.worlds[hauler.destinationWorld],
      );
    }
  }
  for (const ship of migrated.ships)
    assert.ok(ship.route.origin && ship.route.destination);
  assert.deepEqual(
    loadSimulation(saveSimulation(migrated)),
    migrated,
    "Migrated saves must roundtrip without further changes",
  );
  const oneStep = loadSimulation(saveSimulation(migrated))!;
  const manySteps = loadSimulation(saveSimulation(migrated))!;
  tick(oneStep, 12);
  for (let i = 0; i < 120; i++) tick(manySteps, 0.1);
  assert.deepEqual(oneStep, manySteps);
  assertConserved(oneStep);
}

// The browser persistence wrapper accepts legacy records and writes the current schema.
{
  const storage = new Map<string, string>();
  const descriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  try {
    const source = createSimulation(7);
    tick(source, 0.2);
    storage.set(
      "epoch-galaxy-v1",
      JSON.stringify({ version: 1, sim: removePlanetaryFields(source) }),
    );
    const loaded = loadGame();
    assert.deepEqual(materialLocations(loaded), materialLocations(source));
    assert.ok(saveGame(loaded));
    const saved = JSON.parse(storage.get("epoch-galaxy-v1")!);
    assert.equal(saved.version, SIMULATION_VERSION);
    assert.equal(saved.sim.version, SIMULATION_VERSION);
    assert.deepEqual(loadGame(), loaded);
    const first = surveySystem(
      loaded,
      lookupSurveySystem(loaded.seed, "survey-14")!,
    );
    const second = surveySystem(
      loaded,
      lookupSurveySystem(loaded.seed, "survey-9800")!,
    );
    assert.ok(intervene(loaded, second.id, "enrich").ok);
    assert.ok(saveGame(loaded));
    const snapshot = JSON.parse(storage.get("epoch-galaxy-v1")!);
    assert.equal(snapshot.sim.stars.at(-2), first.id);
    assert.equal(snapshot.sim.stars.at(-1).richness, second.richness);
    assert.deepEqual(loadGame(), loaded);
  } finally {
    if (descriptor)
      Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}

console.log(
  "Planetary checks passed: deterministic worlds/orbits, world-specific facilities, finite ground/ascent/interplanetary cargo, arrival receipts, explicit interstellar endpoints, and lossless v1 save migration.",
);
