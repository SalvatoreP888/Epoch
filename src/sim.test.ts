import assert from "node:assert/strict";
import {
  createSimulation,
  distanceLY,
  travelYears,
  loadSimulation,
  saveSimulation,
  surveySystem,
  tick,
  dispatchShip,
  intervene,
  materialTotals,
  queueResearch,
  getStats,
  RESOURCES,
  emptyCargo,
  type Simulation,
} from "./sim";

function assertMaterials(sim: Simulation) {
  const actual = materialTotals(sim);
  for (const r of RESOURCES) {
    const expected =
      sim.ledger.initial[r] + sim.ledger.produced[r] - sim.ledger.consumed[r];
    assert.ok(
      Math.abs(actual[r] - expected) < 1e-5,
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
  assert.equal(a.stars[0].population, 8400 - 0.0004);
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
  const before = materialTotals(sim);
  const home = sim.stars[0],
    dest = sim.stars.find((s) => s.owner === 0 && s.id !== "sol")!;
  const port = home.facilities.find((f) => f.kind === "port")!;
  const beforePort = port.inventory.metal;
  const result = dispatchShip(sim, "sol", dest.id);
  assert.ok(result.ok);
  assert.equal(port.inventory.metal, beforePort - 100);
  assert.deepEqual(
    materialTotals(sim),
    before,
    "Loading a ship must only transfer existing resources",
  );
  assertMaterials(sim);
  const ship = sim.ships.at(-1)!;
  assert.ok(ship.totalYears > 40, "Nearby early transit should take decades");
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
  assert.equal(neutral.population, 0.2);
  assertMaterials(sim);
  // A colony already claimed by the same faction accepts the arriving settlers.
  const target = sim.stars.find((s) => s.owner < 0)!;
  assert.ok(dispatchShip(sim, sol.id, target.id, "colony").ok);
  const returning = sim.ships.at(-1)!;
  intervene(sim, target.id, "seed");
  returning.totalYears = 0.1;
  tick(sim, 0.1);
  assert.ok(!sim.ships.includes(returning));
  assert.ok(target.population > 12.19);
  assertMaterials(sim);
  // Too-small settlements cannot duplicate inhabitants to crew a new vessel.
  neutral.population = 0.2;
  const other = sim.stars.find((s) => s.owner < 0)!;
  assert.equal(dispatchShip(sim, neutral.id, other.id, "colony").ok, false);
}
{
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const target = sim.stars.find((s) => s.owner === 1)!;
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
  assertMaterials(sim);
}
{
  const sim = createSimulation();
  const lab = sim.stars[0].facilities.find((f) => f.kind === "lab")!;
  assert.ok(queueResearch(sim, "ion-drives").ok);
  assert.ok(lab.inventory.science < 120);
  assert.equal(queueResearch(sim, "fusion-torch").ok, false);
  tick(sim, 40.2);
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
{
  const sim = createSimulation();
  for (const yrs of [100, 200, 300, 400]) {
    tick(sim, yrs);
    assertMaterials(sim);
  }
  const neutral = sim.stars.find((s) => s.owner < 0 && !s.destroyed)!;
  intervene(sim, neutral.id, "seed");
  assertMaterials(sim);
  intervene(sim, neutral.id, "enrich");
  assertMaterials(sim);
  intervene(sim, neutral.id, "supernova");
  assertMaterials(sim);
  tick(sim, 150);
  assertMaterials(sim);
  assert.ok(
    getStats(sim).conflicts > 0,
    "Long-running autonomous factions should fight",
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
    assert.ok(Math.abs(travelYears(sim, sol, proxima) - 212) < 1e-7);
    const diameter = Math.max(
      ...sim.stars.map((a) =>
        Math.max(...sim.stars.map((b) => distanceLY(a, b))),
      ),
    );
    assert.ok(diameter > 80_000 && diameter < 115_000);
    assert.ok(sim.stars.some((s) => travelYears(sim, sol, s) > 2_000_000));
  }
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
  assert.equal(migrated.version, 3);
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
  assert.equal(surveySystem(sim, descriptor).owner, 0);
  assert.deepEqual(loadSimulation(saveSimulation(sim)), sim);
}

console.log(
  "Simulation checks passed: deterministic stepping, local research inventory, dispatch and arrival cargo conservation, colonization, friendly fleets, long-run autonomy, interventions.",
);
