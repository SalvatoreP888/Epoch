import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSimulation,
  dispatchShip,
  emptyCargo,
  intervene,
  loadSimulation,
  materialTotals,
  saveSimulation,
  tick,
  travelYears,
  RESOURCES,
  SIMULATION_VERSION,
  type Simulation,
  type Star,
} from "./sim";
import { relationFor } from "./diplomacy";
import {
  consumeMilitarySupplies,
  consumeTransportSupplies,
  dispatchTroops,
  raiseTroops,
  repairOrbitalDefense,
  resolveGroundBattle,
  troopTransportCargo,
  DEFENSE_METAL_PER_POINT,
  DEFENSE_REPAIR_PER_YEAR,
  GROUND_COLLATERAL_FRACTION,
  GROUND_DEFENDER_LOSS_PER_INVADER_YEAR,
  GROUND_INVADER_LOSS_PER_DEFENDER_YEAR,
  STARVED_TROOP_ATTRITION_PER_YEAR,
  TROOP_FOOD_PER_YEAR,
  TROOP_FUEL_PER_YEAR,
  TROOP_METAL_PER_YEAR,
  TROOP_TRANSPORT_BASE_FUEL,
  TROOP_TRANSPORT_CAPACITY,
  TROOP_TRANSPORT_FOOD_BUFFER_FRACTION,
  TROOP_TRANSPORT_FUEL_PER_YEAR,
  TROOP_TRANSPORT_METAL_PER_TROOP,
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

/** Add invented port stock honestly: it enters the ledger's initial stock. */
function stockPort(sim: Simulation, star: Star, amounts: Partial<Record<"food" | "fuel" | "metal", number>>) {
  const port = portOf(star);
  for (const r of ["food", "fuel", "metal"] as const) {
    const amount = amounts[r] ?? 0;
    port.inventory[r] += amount;
    sim.ledger.initial[r] += amount;
  }
}

/** Park a star beside Sol (2 light-years away: a 10-year voyage at starting drive). */
function moveNearSol(sim: Simulation, star: Star) {
  const sol = sim.stars[0];
  star.x = sol.x + 2 / 50;
  star.y = sol.y;
}

/** Sol launches `troops` aboard a troop transport to a freshly seeded rival star. */
function launchEnemyTransport(sim: Simulation, troops: number) {
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  sol.population = 10;
  sol.troops = troops;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  const result = dispatchTroops(sim, sol.id, rival.id, troops);
  assert.ok(result.ok, result.message);
  const ship = sim.ships.at(-1)!;
  assert.equal(ship.kind, "troopTransport");
  return { sol, rival, ship };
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
  // Amply supplied for one year, so no starvation attrition muddies the battle rates.
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;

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
  // Invaders ate/equipped from their own landed supplies for the year.
  near(sol.invasion!.supplies.food, 1000 - 0.1 * TROOP_FOOD_PER_YEAR);
  near(sol.invasion!.supplies.fuel, 1000 - 0.1 * TROOP_FUEL_PER_YEAR);
  near(sol.invasion!.supplies.metal, 1000 - 0.1 * TROOP_METAL_PER_YEAR);
  assertMaterials(sim);
});

test("a collapsed garrison lets the invasion capture and station its survivors", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;

  sol.population = 10;
  sol.troops = 0.01;
  // One year of invader upkeep (food 10, fuel 2.5, metal 5) plus leftovers to capture.
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 7, fuel: 2.5, food: 11, science: 0 },
  };
  sim.ledger.initial.metal += 7;
  sim.ledger.initial.fuel += 2.5;
  sim.ledger.initial.food += 11;
  const portMetalBefore = portOf(sol).inventory.metal;
  const portFoodBefore = portOf(sol).inventory.food;

  resolveGroundBattle(sim, sol, 1);

  assert.equal(sol.owner, invaderId);
  assert.equal(sol.invasion, undefined);
  const invaderLoss = 0.01 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR;
  near(sol.troops, 0.1 - invaderLoss);
  // Upkeep is consumed first; only the leftovers (metal 2, food 1) enter the captured port.
  near(portOf(sol).inventory.metal, portMetalBefore + 2);
  near(portOf(sol).inventory.food, portFoodBefore + 1);
  assert.ok(sol.troops <= sol.population);
  assertMaterials(sim);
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

test("troop transport cargo scales with troops and voyage years", () => {
  assert.equal(TROOP_TRANSPORT_CAPACITY, 0.1);
  const cargo = troopTransportCargo(0.1, 10);
  near(cargo.food, Math.ceil(0.1 * TROOP_FOOD_PER_YEAR * 10 * (1 + TROOP_TRANSPORT_FOOD_BUFFER_FRACTION)));
  near(cargo.metal, Math.ceil(0.1 * TROOP_TRANSPORT_METAL_PER_TROOP));
  near(cargo.fuel, Math.ceil(TROOP_TRANSPORT_BASE_FUEL + TROOP_TRANSPORT_FUEL_PER_YEAR * 10));
  assert.equal(cargo.ore, 0);
  assert.equal(cargo.science, 0);
});

test("launching a troop transport removes troops, people and cargo from the origin only", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const { sol, rival, ship } = launchEnemyTransport(sim, 0.1);

  near(sol.troops, 0);
  near(sol.population, 10 - (0.1 + 0.0004));
  near(ship.troops!, 0.1);
  near(ship.population, 0.1 + 0.0004);
  assert.equal(ship.owner, 0);
  assert.equal(ship.destination, rival.id);

  const years = travelYears(sim, sol, rival);
  assert.equal(ship.totalYears, years);
  const expected = troopTransportCargo(0.1, years);
  for (const r of RESOURCES) near(ship.cargo[r], expected[r]);

  // Nothing teleports: the destination gains nobody and no invasion at launch.
  near(rival.population, 150);
  assert.equal(rival.invasion, undefined);
  assert.equal(rival.owner, 1);

  // A deliberate military launch opens hostilities, like a warship dispatch.
  assert.equal(relationFor(sim, 0, 1)?.status, "war");
  assert.equal(ship.militaryOrder?.kind, "deliberate");

  assertMaterials(sim);

  // The transport and its embarked troops survive a save/load roundtrip.
  const restored = loadSimulation(saveSimulation(sim))!;
  const restoredShip = restored.ships.find((s) => s.id === ship.id)!;
  assert.equal(restoredShip.kind, "troopTransport");
  near(restoredShip.troops!, 0.1);
  near(restoredShip.population, 0.1 + 0.0004);
});

test("transport launch rejects unstationed, oversized and unsupplied troops without side effects", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  sol.population = 10;
  sol.troops = 0.05;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });

  const shipsBefore = sim.ships.length;
  const port = portOf(sol);
  const expectRejected = (destinationId: string, troops: number, label: string) => {
    const troopsBefore = sol.troops;
    const populationBefore = sol.population;
    const inventoryBefore = { ...port.inventory };
    assert.equal(dispatchTroops(sim, sol.id, destinationId, troops).ok, false, label);
    assert.equal(sim.ships.length, shipsBefore, label);
    near(sol.troops, troopsBefore);
    near(sol.population, populationBefore);
    for (const r of RESOURCES) near(port.inventory[r], inventoryBefore[r]);
  };

  // More soldiers than are stationed here.
  expectRejected(rival.id, 0.1, "more than stationed");
  // One hull cannot carry more than its capacity, even if more are stationed.
  sol.troops = 0.2;
  expectRejected(rival.id, TROOP_TRANSPORT_CAPACITY + 0.01, "over capacity");
  sol.troops = 0.1;
  // Nonsense amounts.
  for (const bad of [0, -0.1, Number.NaN, Number.POSITIVE_INFINITY])
    expectRejected(rival.id, bad, `bad amount ${bad}`);
  // The generic ship dispatch must not launch an empty transport.
  assert.equal(dispatchShip(sim, sol.id, rival.id, "troopTransport").ok, false);
  assert.equal(sim.ships.length, shipsBefore);

  // Each voyage supply is required in the origin port.
  for (const r of ["food", "fuel", "metal"] as const) {
    const drained = port.inventory[r];
    sim.ledger.consumed[r] += drained;
    port.inventory[r] = 0;
    expectRejected(rival.id, 0.1, `no ${r} for the voyage`);
    stockPort(sim, sol, { [r]: 100000 });
  }

  // Unclaimed destinations take colony ships, not invaders.
  const unclaimed = sim.stars.find((s) => s.owner < 0)!;
  expectRejected(unclaimed.id, 0.1, "unclaimed destination");

  // The settlement keeps its population reserve: embarking everyone is refused.
  sol.population = 0.1 + 0.0004;
  expectRejected(rival.id, 0.1, "no population reserve");
  sol.population = 10;

  assert.equal(relationFor(sim, 0, 1)?.status, "neutral", "rejected launches must not declare war");
  assertMaterials(sim);
});

test("embarked troops eat aboard the transport and the food enters the ledger", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const { sol, rival, ship } = launchEnemyTransport(sim, 0.1);
  const launchedFood = ship.cargo.food;
  assert.ok(ship.totalYears > 1, "fixture voyage lasts longer than the test tick");

  // Silence every other food flow so the ledger delta is exactly the troops' meals.
  emptyStar(sim, sol);
  emptyStar(sim, rival);
  const consumedBefore = sim.ledger.consumed.food;

  tick(sim, 1);

  const eaten = 0.1 * TROOP_FOOD_PER_YEAR * 1;
  near(ship.cargo.food, launchedFood - eaten);
  near(sim.ledger.consumed.food - consumedBefore, eaten);
  near(ship.troops!, 0.1);
  near(ship.population, 0.1 + 0.0004);
  near(sim.troopsLost, 0);
  assertMaterials(sim);
});

test("a starving transport loses embarked troops in proportion to the food shortfall", () => {
  const sim = createSimulation();
  const { ship } = launchEnemyTransport(sim, 0.1);
  sim.ledger.consumed.food += ship.cargo.food;
  ship.cargo.food = 0;

  consumeTransportSupplies(sim, ship, 1);
  const expectedLoss = 0.1 * STARVED_TROOP_ATTRITION_PER_YEAR;
  near(ship.troops!, 0.1 - expectedLoss);
  near(ship.population, 0.1 + 0.0004 - expectedLoss);
  near(sim.troopsLost, expectedLoss);
  near(sim.civilianWarDeaths, 0);

  // Half rations halve the deficit and therefore the attrition.
  const troopsNow = ship.troops!;
  const halfRation = troopsNow * TROOP_FOOD_PER_YEAR * 0.5;
  ship.cargo.food = halfRation;
  sim.ledger.initial.food += halfRation;
  const beforeSecond = sim.troopsLost;
  consumeTransportSupplies(sim, ship, 1);
  near(sim.troopsLost - beforeSecond, troopsNow * STARVED_TROOP_ATTRITION_PER_YEAR * 0.5);
  near(ship.troops!, troopsNow - troopsNow * STARVED_TROOP_ATTRITION_PER_YEAR * 0.5);
  assertMaterials(sim);
});

test("friendly landing transfers exact survivors, troops and remaining cargo to the port", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const neutral = sim.stars.find((s) => s.owner < 0)!;
  moveNearSol(sim, neutral);
  assert.ok(dispatchShip(sim, sol.id, neutral.id, "colony").ok);
  sim.ships.at(-1)!.totalYears = 0.1;
  tick(sim, 0.1);
  assert.equal(neutral.owner, 0);

  emptyStar(sim, neutral);
  neutral.population = 5;
  neutral.troops = 0;
  neutral.defense = 125;
  const farm = neutral.facilities.find((f) => f.kind === "farm")!;
  farm.inventory.food = 1000;
  sim.ledger.initial.food += 1000;

  emptyStar(sim, sol);
  sol.population = 10;
  sol.troops = 0.1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  assert.ok(dispatchTroops(sim, sol.id, neutral.id, 0.08).ok);
  const ship = sim.ships.at(-1)!;
  const launchedCargo = { ...ship.cargo };
  ship.totalYears = 0.1;

  tick(sim, 0.1);

  const enRouteFood = 0.08 * TROOP_FOOD_PER_YEAR * 0.1;
  near(neutral.troops, 0.08);
  // Population grows for the 0.1-year step (farm well stocked), then the ship's people arrive.
  near(neutral.population, 5 * Math.exp(0.0007 * 0.1) + 0.08 + 0.0004);
  const port = portOf(neutral);
  near(port.inventory.food, launchedCargo.food - enRouteFood);
  near(port.inventory.fuel, launchedCargo.fuel);
  near(port.inventory.metal, launchedCargo.metal);
  assert.equal(sim.ships.includes(ship), false);
  assertMaterials(sim);
});

test("enemy landing creates and strengthens an invasion without changing ownership", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);

  emptyStar(sim, rival);
  rival.population = 10;
  rival.troops = 0;
  rival.defense = 125;
  rival.facilities.find((f) => f.kind === "farm")!.inventory.food = 1000;
  sim.ledger.initial.food += 1000;

  emptyStar(sim, sol);
  sol.population = 10;
  sol.troops = 0.1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });

  assert.ok(dispatchTroops(sim, sol.id, rival.id, 0.1).ok);
  const first = sim.ships.at(-1)!;
  const firstCargo = { ...first.cargo };
  assert.ok(raiseTroops(sim, sol, 0.05).ok);
  assert.ok(dispatchTroops(sim, sol.id, rival.id, 0.05).ok);
  const second = sim.ships.at(-1)!;
  const secondCargo = { ...second.cargo };
  first.totalYears = 0.1;
  second.totalYears = 0.1;
  const rivalPortBefore = { ...portOf(rival).inventory };

  tick(sim, 0.1);

  assert.equal(rival.owner, 1, "landing must never capture instantly");
  assert.equal(rival.invasion?.factionId, 0);
  near(rival.invasion!.troops, 0.15);
  // Remaining ship cargo becomes invasion supply; the enemy port receives none of it.
  near(rival.invasion!.supplies.food, firstCargo.food - 0.1 * TROOP_FOOD_PER_YEAR * 0.1 + secondCargo.food - 0.05 * TROOP_FOOD_PER_YEAR * 0.1);
  near(rival.invasion!.supplies.fuel, firstCargo.fuel + secondCargo.fuel);
  near(rival.invasion!.supplies.metal, firstCargo.metal + secondCargo.metal);
  near(rival.population, 10 * Math.exp(0.0007 * 0.1) + 0.1 + 0.0004 + 0.05 + 0.0004);
  near(rival.troops, 0);
  for (const r of RESOURCES) near(portOf(rival).inventory[r], rivalPortBefore[r]);
  assert.equal(sim.ships.includes(first), false);
  assert.equal(sim.ships.includes(second), false);
  assertMaterials(sim);
});

test("a transport arriving at a destroyed destination loses its troops exactly once", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const { rival, ship } = launchEnemyTransport(sim, 0.1);
  assert.ok(intervene(sim, rival.id, "supernova").ok);
  const troopsLostBefore = sim.troopsLost;

  ship.totalYears = 0.1;
  tick(sim, 0.1);

  near(sim.troopsLost - troopsLostBefore, 0.1);
  assert.equal(sim.ships.includes(ship), false);
  assertMaterials(sim);
});

test("an unsupplied invasion attrites before battle losses are struck", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;
  sol.population = 10;
  sol.troops = 0.1;
  sol.invasion = { factionId: invaderId, troops: 0.1, supplies: emptyCargo() };

  resolveGroundBattle(sim, sol, 1);

  const attrition = 0.1 * STARVED_TROOP_ATTRITION_PER_YEAR;
  const invadersFed = 0.1 - attrition;
  const defenderLoss = invadersFed * GROUND_DEFENDER_LOSS_PER_INVADER_YEAR;
  const invaderLoss = 0.1 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR;
  const collateral = (defenderLoss + invaderLoss) * GROUND_COLLATERAL_FRACTION;
  near(sol.invasion!.troops, invadersFed - invaderLoss);
  near(sol.troops, 0.1 - defenderLoss);
  near(sim.troopsLost, attrition + defenderLoss + invaderLoss);
  near(sim.civilianWarDeaths, collateral);
  near(sol.population, 10 - attrition - defenderLoss - invaderLoss - collateral);
  assert.equal(sol.owner, 0);
});

test("ground battle runs for multiple ticks and captures only when the garrison collapses", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;
  sol.population = 10;
  sol.troops = 0.02;
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 100000, fuel: 100000, food: 100000, science: 0 },
  };
  sim.ledger.initial.metal += 100000;
  sim.ledger.initial.fuel += 100000;
  sim.ledger.initial.food += 100000;

  let ticks = 0;
  let firstCall = true;
  while (sol.owner !== invaderId && ticks < 500) {
    const defendersBefore = sol.troops;
    resolveGroundBattle(sim, sol, 0.1);
    ticks++;
    if (firstCall) {
      firstCall = false;
      assert.equal(sol.owner, 0, "one tick must not capture a stronger-than-nothing garrison");
      assert.ok(sol.troops < defendersBefore, "defenders shrink over time");
      assert.ok(sol.invasion!.troops < 0.1, "invaders shrink over time");
    }
    if (sol.owner !== invaderId) assert.ok(sol.troops > 0, "capture only after collapse");
  }

  assert.ok(ticks > 1 && ticks < 500, `siege lasted ${ticks} ticks`);
  assert.equal(sol.owner, invaderId);
  assert.equal(sol.invasion, undefined);
  assert.ok(sol.troops > 0, "survivors become the new garrison");
  assert.ok(sim.troopsLost > 0, "soldier losses are counted");
  assert.ok(sim.civilianWarDeaths > 0, "collateral civilian deaths are counted separately");
  // With full supply there is no attrition or clamp excess: every lost person is in a loss ledger.
  near(sol.population, 10 - sim.troopsLost - sim.civilianWarDeaths, 1e-6);
  assertMaterials(sim);
});

test("capture clamps surviving invaders to the remaining population", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;
  // Malformed fixture: more soldiers claimed than people exist.
  sol.population = 0.05;
  sol.troops = 0.01;
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;

  resolveGroundBattle(sim, sol, 1);

  const defenderLoss = 0.01;
  const invaderLoss = 0.01 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR;
  const remainingInvaders = 0.1 - invaderLoss;
  const populationLeft = 0.05 - defenderLoss - invaderLoss;
  assert.equal(sol.owner, invaderId);
  near(sol.population, populationLeft);
  near(sol.troops, populationLeft, 1e-12);
  near(sim.troopsLost, defenderLoss + invaderLoss + (remainingInvaders - populationLeft));
  assertMaterials(sim);
});
