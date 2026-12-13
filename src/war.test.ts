import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSimulation,
  emptyCargo,
  intervene,
  loadSimulation,
  materialTotals,
  saveSimulation,
  tick,
  RESOURCES,
  SIMULATION_VERSION,
  type Simulation,
  type Star,
} from "./sim";
import {
  consumeMilitarySupplies,
  raiseTroops,
  repairOrbitalDefense,
  resolveGroundBattle,
  DEFENSE_METAL_PER_POINT,
  DEFENSE_REPAIR_PER_YEAR,
  GROUND_COLLATERAL_FRACTION,
  GROUND_DEFENDER_LOSS_PER_INVADER_YEAR,
  GROUND_INVADER_LOSS_PER_DEFENDER_YEAR,
  STARVED_TROOP_ATTRITION_PER_YEAR,
  TROOP_FOOD_PER_YEAR,
  TROOP_FUEL_PER_YEAR,
  TROOP_METAL_PER_YEAR,
} from "./war";

function portOf(star: Star) {
  const port = star.facilities.find((f) => f.kind === "port");
  assert.ok(port, `${star.name} has a port`);
  return port;
}

function near(actual: number, expected: number, tolerance = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} vs expected ${expected}`,
  );
}

/** Remove in-flight haulers while recording their cargo as consumed, keeping the ledger honest. */
function discardHaulers(sim: Simulation, star: Star) {
  for (const h of star.haulers)
    for (const r of RESOURCES) sim.ledger.consumed[r] += h.cargo[r];
  star.haulers = [];
}

/** Drain every facility (as consumed) and stop production, so nothing can refill the port. */
function emptyStar(sim: Simulation, star: Star) {
  for (const f of star.facilities) {
    for (const r of RESOURCES) {
      sim.ledger.consumed[r] += f.inventory[r];
      f.inventory[r] = 0;
    }
    f.production = 0;
  }
  discardHaulers(sim, star);
}

function assertMaterials(sim: Simulation) {
  const totals = materialTotals(sim);
  for (const r of RESOURCES) {
    const expected =
      sim.ledger.initial[r] + sim.ledger.produced[r] - sim.ledger.consumed[r];
    assert.ok(Math.abs(totals[r] - expected) < 1e-5, `${r}: ${totals[r]} vs ${expected}`);
    assert.ok(totals[r] >= -1e-8);
  }
}

test("raising troops never exceeds population and does not change total population", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 2;
  sol.troops = 0;

  const raised = raiseTroops(sim, sol, 0.1);
  assert.ok(raised.ok);
  near(sol.troops, 0.1);
  near(sol.population, 2, 0);
  assert.ok(sol.troops <= sol.population);

  // Asking for more than the remaining civilians raises only those civilians.
  const toppedUp = raiseTroops(sim, sol, 9999);
  assert.ok(toppedUp.ok);
  near(sol.troops, 2);
  near(sol.population, 2, 0);

  // Nobody left to raise: no phantom soldiers appear.
  assert.equal(raiseTroops(sim, sol, 0.1).ok, false);
  near(sol.troops, 2);

  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(raiseTroops(sim, sol, bad).ok, false);
  }
  near(sol.troops, 2);
  near(sol.population, 2, 0);

  const unclaimed = sim.stars.find((s) => s.owner < 0)!;
  const before = unclaimed.troops;
  assert.equal(raiseTroops(sim, unclaimed, 0.1).ok, false);
  near(unclaimed.troops, before);
});

test("garrison supply consumption draws food, fuel and metal from port stocks only", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 10;
  sol.troops = 0;
  assert.ok(raiseTroops(sim, sol, 0.1).ok);

  const port = portOf(sol);
  port.inventory.food = 1000;
  port.inventory.fuel = 1000;
  port.inventory.metal = 1000;
  const farm = sol.facilities.find((f) => f.kind === "farm")!;
  const farmFoodBefore = farm.inventory.food;
  const consumedBefore = { ...sim.ledger.consumed };

  consumeMilitarySupplies(sim, sol, 1);

  near(port.inventory.food, 1000 - 0.1 * TROOP_FOOD_PER_YEAR * 1);
  near(port.inventory.fuel, 1000 - 0.1 * TROOP_FUEL_PER_YEAR * 1);
  near(port.inventory.metal, 1000 - 0.1 * TROOP_METAL_PER_YEAR * 1);
  near(farm.inventory.food, farmFoodBefore);
  near(sim.ledger.consumed.food - consumedBefore.food, 0.1 * TROOP_FOOD_PER_YEAR);
  near(sim.ledger.consumed.fuel - consumedBefore.fuel, 0.1 * TROOP_FUEL_PER_YEAR);
  near(sim.ledger.consumed.metal - consumedBefore.metal, 0.1 * TROOP_METAL_PER_YEAR);
  // Fully supplied troops do not shrink, and population is untouched by upkeep itself.
  near(sol.troops, 0.1);
  near(sol.population, 10, 0);
  near(sim.troopsLost, 0);

  // A tenth of a year consumes a tenth as much.
  consumeMilitarySupplies(sim, sol, 0.1);
  near(port.inventory.food, 1000 - 0.1 * TROOP_FOOD_PER_YEAR * 1.1);
});

test("starving garrisons lose troops and those losses increment troopsLost", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 10;
  sol.troops = 0.1;
  const port = portOf(sol);
  port.inventory.food = 0;
  port.inventory.fuel = 0;
  port.inventory.metal = 0;

  consumeMilitarySupplies(sim, sol, 1);

  const expectedLoss = 0.1 * STARVED_TROOP_ATTRITION_PER_YEAR * 1;
  near(sol.troops, 0.1 - expectedLoss);
  near(sol.population, 10 - expectedLoss);
  near(sim.troopsLost, expectedLoss);
  near(sim.civilianWarDeaths, 0);
  assert.ok(sol.troops <= sol.population);

  // Partial supply halves the deficit and therefore halves the attrition rate.
  const partial = createSimulation();
  const home = partial.stars[0];
  home.population = 10;
  home.troops = 0.1;
  const partialPort = portOf(home);
  partialPort.inventory.food = 0.1 * TROOP_FOOD_PER_YEAR;
  partialPort.inventory.fuel = 0.1 * TROOP_FUEL_PER_YEAR;
  partialPort.inventory.metal = 0.1 * TROOP_METAL_PER_YEAR * 0.5;
  consumeMilitarySupplies(partial, home, 1);
  near(partial.troopsLost, 0.1 * STARVED_TROOP_ATTRITION_PER_YEAR * 0.5);
  near(home.troops, 0.1 - partial.troopsLost);
  near(home.population, 10 - partial.troopsLost);
});

test("starvation applies inside the world tick without any port delivery", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  emptyStar(sim, sol);
  sol.population = 10;
  sol.troops = 0.1;

  tick(sim, 1);

  assert.ok(sim.troopsLost > 0.02, `troopsLost=${sim.troopsLost}`);
  assert.ok(sol.troops < 0.1);
  assert.ok(sol.troops <= sol.population);
  assert.ok(sol.population >= 0);
  assertMaterials(sim);
});

test("orbital defence repairs only by consuming metal, up to its cap", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const port = portOf(sol);
  sol.defense = 100;
  port.inventory.metal = 100;
  const consumedBefore = sim.ledger.consumed.metal;

  repairOrbitalDefense(sim, sol, 1);
  near(sol.defense, 100 + DEFENSE_REPAIR_PER_YEAR * 1);
  near(port.inventory.metal, 100 - DEFENSE_REPAIR_PER_YEAR * DEFENSE_METAL_PER_POINT);
  near(sim.ledger.consumed.metal - consumedBefore, DEFENSE_REPAIR_PER_YEAR * DEFENSE_METAL_PER_POINT);

  // The final point to the cap costs only its own metal.
  sol.defense = 124;
  port.inventory.metal = 100;
  repairOrbitalDefense(sim, sol, 1);
  near(sol.defense, 125);
  near(port.inventory.metal, 100 - DEFENSE_METAL_PER_POINT);

  // At the cap nothing is spent.
  port.inventory.metal = 100;
  repairOrbitalDefense(sim, sol, 1);
  near(sol.defense, 125);
  near(port.inventory.metal, 100);

  // Without metal there is no free regeneration (the old dt*0.03 growth is gone).
  sol.defense = 50;
  port.inventory.metal = 0;
  const consumedAtZero = sim.ledger.consumed.metal;
  repairOrbitalDefense(sim, sol, 1);
  near(sol.defense, 50);
  near(sim.ledger.consumed.metal, consumedAtZero);

  // Partial metal buys a proportional partial repair.
  port.inventory.metal = DEFENSE_METAL_PER_POINT; // exactly one point
  repairOrbitalDefense(sim, sol, 1);
  near(sol.defense, 51);
  near(port.inventory.metal, 0);
});

test("orbital defence does not regrow for free during a tick, but paid repair does", () => {
  const dry = createSimulation();
  dry.nextAutonomy = Infinity;
  const drySol = dry.stars[0];
  emptyStar(dry, drySol);
  drySol.defense = 50;
  tick(dry, 1);
  near(drySol.defense, 50);
  assertMaterials(dry);

  const funded = createSimulation();
  funded.nextAutonomy = Infinity;
  const fundedSol = funded.stars[0];
  discardHaulers(funded, fundedSol);
  fundedSol.defense = 100;
  tick(funded, 1);
  near(fundedSol.defense, 100 + DEFENSE_REPAIR_PER_YEAR * 1, 1e-6);
  assertMaterials(funded);
});

test("ground battle is a no-op without an invasion and deterministic when one is present", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 10;
  sol.troops = 0.1;
  resolveGroundBattle(sim, sol, 1);
  near(sol.population, 10, 0);
  near(sol.troops, 0.1);
  near(sim.troopsLost, 0);
  near(sim.civilianWarDeaths, 0);

  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;
  sol.invasion = { factionId: invaderId, troops: 0.1, supplies: emptyCargo() };

  resolveGroundBattle(sim, sol, 1);

  const invaderLoss = 0.1 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR;
  const defenderLoss = 0.1 * GROUND_DEFENDER_LOSS_PER_INVADER_YEAR;
  const collateral = (invaderLoss + defenderLoss) * GROUND_COLLATERAL_FRACTION;
  near(sol.troops, 0.1 - defenderLoss);
  near(sol.invasion!.troops, 0.1 - invaderLoss);
  near(sim.troopsLost, invaderLoss + defenderLoss);
  near(sim.civilianWarDeaths, collateral);
  near(sol.population, 10 - invaderLoss - defenderLoss - collateral);
  assert.equal(sol.owner, 0, "capture must wait for defender collapse");
});

test("a collapsed garrison lets the invasion capture and station its survivors", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;

  sol.population = 10;
  sol.troops = 0.01;
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 7, fuel: 0, food: 11, science: 0 },
  };
  const portMetalBefore = portOf(sol).inventory.metal;
  const totalsBefore = materialTotals(sim);

  resolveGroundBattle(sim, sol, 1);

  assert.equal(sol.owner, invaderId);
  assert.equal(sol.invasion, undefined);
  const invaderLoss = 0.01 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR;
  near(sol.troops, 0.1 - invaderLoss);
  // Remaining invasion supplies move into the captured port; material totals are unchanged.
  near(portOf(sol).inventory.metal, portMetalBefore + 7);
  assert.ok(sol.troops <= sol.population);
  assert.deepEqual(materialTotals(sim), totalsBefore);
});

test("a v5-shaped fixture migrates with zero troops, warships and invasion, preserving ships and cargo", () => {
  const source = createSimulation(7);
  tick(source, 1);
  const totalsBefore = materialTotals(source);
  const shipsBefore = JSON.parse(JSON.stringify(source.ships));

  const legacy = JSON.parse(saveSimulation(source));
  legacy.version = 5;
  for (const star of legacy.stars) {
    delete star.troops;
    delete star.warships;
    delete star.invasion;
  }
  delete legacy.troopsLost;
  delete legacy.civilianWarDeaths;

  const loaded = loadSimulation(JSON.stringify(legacy))!;
  assert.ok(loaded);
  assert.equal(loaded.version, SIMULATION_VERSION);
  assert.equal(loaded.troopsLost, 0);
  assert.equal(loaded.civilianWarDeaths, 0);
  for (const star of loaded.stars) {
    assert.equal(star.troops, 0, `${star.id} phantom troops`);
    assert.equal(star.warships, 0, `${star.id} phantom warships`);
    assert.equal(star.invasion, undefined, `${star.id} phantom invasion`);
  }
  assert.deepEqual(loaded.ships, shipsBefore);
  assert.deepEqual(materialTotals(loaded), totalsBefore);
  assert.deepEqual(loadSimulation(saveSimulation(loaded)), loaded);
});

test("current war fields survive a save and load roundtrip", () => {
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  sol.troops = 0.1;
  sol.warships = 2;
  sol.invasion = {
    factionId: 0,
    troops: 0.05,
    supplies: { ore: 1, metal: 2, fuel: 3, food: 4, science: 5 },
  };
  sim.troopsLost = 0.25;
  sim.civilianWarDeaths = 0.5;

  const restored = loadSimulation(saveSimulation(sim))!;
  assert.deepEqual(restored, sim);
});

test("creation, seeding and supernova leave safe war defaults", () => {
  const sim = createSimulation();
  for (const star of sim.stars) {
    assert.equal(star.troops, 0);
    assert.equal(star.warships, 0);
    assert.equal(star.invasion, undefined);
  }
  assert.equal(sim.troopsLost, 0);
  assert.equal(sim.civilianWarDeaths, 0);

  const target = sim.stars.find((s) => s.owner < 0)!;
  assert.ok(intervene(sim, target.id, "seed").ok);
  assert.equal(target.troops, 0);
  assert.equal(target.warships, 0);
  assert.equal(target.invasion, undefined);

  target.troops = 0.1;
  target.invasion = {
    factionId: 0,
    troops: 0.05,
    supplies: { ore: 3, metal: 0, fuel: 0, food: 0, science: 0 },
  };
  // The fixture's invasion supplies enter the ledger initial stock so conservation can be checked.
  sim.ledger.initial.ore += 3;
  const populationBefore = target.population;
  assert.ok(intervene(sim, target.id, "supernova").ok);
  assert.equal(target.troops, 0);
  assert.equal(target.warships, 0);
  assert.equal(target.invasion, undefined);
  assert.equal(target.population, 0);
  near(sim.troopsLost, 0.15);
  near(sim.civilianWarDeaths, Math.max(0, populationBefore - 0.15));
  assertMaterials(sim);
});
