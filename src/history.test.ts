import assert from "node:assert/strict";
import { test } from "node:test";
import { relationFor } from "./diplomacy";
import {
  createSimulation,
  dispatchShip,
  intervene,
  loadSimulation,
  materialTotals,
  RESOURCES,
  saveSimulation,
  SIMULATION_VERSION,
  tick,
  type Ship,
  type Simulation,
} from "./sim";
import { syncWorlds } from "./worlds";
import { previewVoyage } from "./hyperlanes";

const observer = { autoPropulsion: true };

function landNextStep(ship: Ship) {
  ship.progress = 1 - 0.05 / ship.totalYears;
}

function assertMaterials(sim: Simulation) {
  const totals = materialTotals(sim);
  for (const r of RESOURCES) {
    const { initial, produced, consumed } = sim.ledger;
    assert.ok(Math.abs(totals[r] - (initial[r] + produced[r] - consumed[r])) < 1e-5, r);
  }
}

test("every human settler at the start departs from Sol", () => {
  for (const seed of [0, 7, 19, 142, 4135194632]) {
    const sim = createSimulation(seed);
    assert.deepEqual(sim.stars.filter(({ owner }) => owner >= 0).map(({ id }) => id), ["sol"]);
    assert.equal(sim.factions.length, 1);
    assert.equal(sim.stars[0].humanShare, 1);
    assert.deepEqual(sim.ships.map(({ origin, humanShare }) => ({ origin, humanShare })), [{ origin: "sol", humanShare: 1 }]);
    const pioneer = sim.ships[0];
    const colony = sim.stars.find(({ id }) => id === pioneer.destination)!;
    assert.equal(colony.population, 0);
    tick(sim, 22, observer);
    assert.equal(colony.owner, 0);
    assert.equal(colony.humanShare, 1);
    assert.equal(colony.settlement?.originId, "sol");
    assert.match(colony.settlement!.event.message, /arrived from Sol aboard TSS Peregrine/);
    assertMaterials(sim);
  }
});

test("independent colonies create repeatable and distinct histories", () => {
  const histories = [7, 19].map((seed) => {
    const sim = createSimulation(seed);
    // Galaxy-scaling mining tree (Task 1) delays the first independence
    // slightly (measured: year 2370 on seed 7, 2410 on seed 19). Task 8
    // food saturation and leaner-upkeep planner draws delay it further
    // (measured: year 2368 on seed 7, 2440 on seed 19). 250y covers both
    // with margin; the property tested below is unchanged.
    tick(sim, 250, observer);
    const first = sim.factions[1];
    assert.ok(first);
    const capital = sim.stars.find(({ id }) => id === first.home)!;
    assert.equal(first.founding?.parentId, 0);
    assert.equal(first.lineage, "human");
    assert.equal(capital.settlement?.factionId, 0);
    assert.equal(capital.owner, first.id);
    assert.equal(capital.humanShare, 1);
    assert.equal(sim.relations.length, sim.factions.length * (sim.factions.length - 1) / 2);
    assertMaterials(sim);
    const founding = first.founding!.event;
    tick(sim, 270, observer);
    assert.ok(!sim.events.some(({ id }) => id === founding.id));
    const restored = loadSimulation(saveSimulation(sim))!;
    assert.deepEqual(restored.factions[1].founding?.event, founding);
    // Derive-on-read (Task 4): migration syncs worlds on load while the live
    // sim's derived shares may be stale; canonicalize before comparing.
    for (const s of sim.stars) syncWorlds(s);
    assert.deepEqual(restored, sim);
    return founding.message;
  });
  assert.notEqual(histories[0], histories[1]);
});

test("sandbox founds alien empires and grants independence with distinct lineages", () => {
  const sim = createSimulation();
  sim.nextAutonomy = 1e10;
  const sol = sim.stars[0];
  const colony = sim.stars[4];
  // Hyperlane/fuel recalibration: survey systems are deliberately outside the
  // lane network, so a survey frontier can never receive a dispatched warship.
  // Use a nearby unclaimed primary star in Sol's home cluster instead; it is
  // one hop from Sol and still an independent pre-spaceflight frontier world.
  const frontier = sim.stars.find(
    (star) =>
      star.owner < 0 &&
      star.id !== sol.id &&
      star.id !== colony.id &&
      previewVoyage(sim, sol.id, star.id, "colony").ok,
  )!;
  assert.equal(intervene(sim, sol.id, "seed").ok, false);
  assert.ok(intervene(sim, frontier.id, "seed").ok);
  assert.equal(intervene(sim, frontier.id, "seed").ok, false);
  assert.equal(sim.factions[1].lineage, "alien");
  assert.equal(frontier.humanShare, 0);
  assert.ok(frontier.population > 0);
  assert.ok(relationFor(sim, 0, 1));

  tick(sim, 22, observer);
  // Task 9 retune (measured): leaner troop upkeep lets the planner equip a
  // ~2.7-unit Sol garrison by year 2222, draining port metal to ~21, below
  // the freighter's 100kt launch cost. Top up ledger-honestly so this
  // dispatch tests the independence diversion below, not the planner's draw.
  const solFreightPort = sol.facilities.find((f) => f.kind === "port")!;
  solFreightPort.inventory.metal += 500;
  sim.ledger.initial.metal += 500;
  assert.ok(dispatchShip(sim, sol.id, colony.id, "freighter").ok);
  const freighter = sim.ships.at(-1)!;
  const manifest = { ...freighter.cargo };
  const before = materialTotals(sim);
  assert.equal(intervene(sim, sol.id, "independence").ok, false);
  assert.ok(intervene(sim, colony.id, "independence").ok);
  assert.equal(intervene(sim, colony.id, "independence").ok, false);
  assert.equal(sim.factions[2].lineage, "human");
  assert.equal(sim.factions[2].founding?.parentId, 0);
  assert.deepEqual(materialTotals(sim), before);
  assert.ok(relationFor(sim, 1, 2));
  landNextStep(freighter);
  tick(sim, 0.1);
  assert.equal(freighter.destination, sol.id);
  assert.deepEqual(freighter.cargo, manifest);

  // Task 8 retune (measured): leaner troop upkeep lets the planner equip a
  // ~2.5-unit Sol garrison by year 2222, draining port metal/fuel below a
  // warship's build cost (190/90). Top the port up ledger-honestly so this
  // dispatch tests the warship's arrival behaviour, not the planner's draw.
  const solPort = sol.facilities.find((f) => f.kind === "port")!;
  solPort.inventory.metal += 500;
  solPort.inventory.fuel += 200;
  sim.ledger.initial.metal += 500;
  sim.ledger.initial.fuel += 200;
  assert.ok(dispatchShip(sim, sol.id, frontier.id, "warship").ok);
  frontier.defense = 0;
  const warship = sim.ships.at(-1)!;
  landNextStep(warship);
  tick(sim, 0.1);
  // A warship alone destroys or suppresses defences; it never captures.
  // The survivor turns for home and its crew never joins the frontier.
  assert.equal(frontier.owner, 1);
  assert.equal(frontier.defense, 0);
  assert.equal(frontier.humanShare, 0);
  assert.ok(sim.ships.includes(warship));
  assert.equal(warship.destination, sol.id);
  assertMaterials(sim);
});

test("version 4 saves keep existing accords and crossings when the new history loads", () => {
  const sim = createSimulation();
  tick(sim, 22, observer);
  assert.ok(intervene(sim, sim.stars[4].id, "independence").ok);
  const relation = relationFor(sim, 0, 1)!;
  relation.status = "accord";
  relation.sinceYear = 2217;
  relation.exchanges = 5;
  // Task 8 retune (measured): the planner's larger garrison drains Sol's
  // port below colony build cost (metal 220 / fuel 100 / food 140) by the
  // dispatch below; top up ledger-honestly so the save under test still
  // carries the scheduled crossing.
  const originPort = sim.stars[0].facilities.find((f) => f.kind === "port")!;
  originPort.inventory.metal += 500;
  originPort.inventory.fuel += 200;
  originPort.inventory.food += 200;
  sim.ledger.initial.metal += 500;
  sim.ledger.initial.fuel += 200;
  sim.ledger.initial.food += 200;
  // Hyperlane/fuel recalibration: far Arcturus is not fuelled-reachable by a
  // 3-jump colony vessel. Dispatch to the nearest lane-reachable unclaimed
  // star instead; the v4 migration assertions below are unchanged.
  const colonyTarget = sim.stars.find(
    (star) =>
      star.owner < 0 &&
      previewVoyage(sim, "sol", star.id, "colony").ok,
  )!;
  assert.ok(dispatchShip(sim, "sol", colonyTarget.id, "colony").ok);
  const legacy = JSON.parse(saveSimulation(sim));
  legacy.version = 4;
  for (const faction of legacy.factions) {
    delete faction.lineage;
    delete faction.founding;
    delete faction.drive;
  }
  for (const star of legacy.stars) {
    delete star.humanShare;
    delete star.settlement;
  }
  for (const ship of legacy.ships) delete ship.humanShare;
  const restored = loadSimulation(JSON.stringify(legacy))!;
  assert.equal(restored.version, SIMULATION_VERSION);
  assert.deepEqual(restored.relations, sim.relations);
  assert.deepEqual(restored.ships, sim.ships);
  assert.equal(restored.stars[4].owner, 1);
  assert.equal(restored.stars[4].humanShare, 1);
  assertMaterials(restored);
});
