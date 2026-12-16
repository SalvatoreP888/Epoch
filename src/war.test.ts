import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import WarRoomCard from "./observatory/WarRoom";
import AtlasInspector from "./atlas/AtlasInspector";
import {
  BARREN_ORE_PER_AU_PER_YEAR,
  barrenOrePerYear,
  MANTLE_KT_PER_AU,
  createSimulation,
  civilianFoodNeedPerYear,
  dispatchShip,
  distanceLY,
  emptyCargo,
  farmFoodRatePerYear,
  FOOD_SATURATION_FRACTION,
  getStats,
  intervene,
  loadSimulation,
  materialTotals,
  mineProductionMultiplier,
  mineRegenPerYear,
  miningTier,
  nextMiningTech,
  PortDistanceTable,
  surveySystem,
  readyWarship,
  refineryRatesPerYear,
  saveSimulation,
  sustainableTroopLimit,
  tick,
  travelYears,
  yearsFrom,
  RESOURCES,
  SIMULATION_VERSION,
  type Resource,
  type Simulation,
  type Star,
} from "./sim";
import {
  buildRelationIndex,
  diplomaticRangeYears,
  dispositionMilitarizationFloor,
  relationFor,
  relationPairKey,
} from "./diplomacy";
import {
  formatTroopsDisplay,
  loadGame,
  saveGame,
  shouldWarnAutosaveFailure,
} from "./persistence";
import Civilizations, {
  aliveFactions,
  extinctFactionCount,
  factionPresence,
} from "./observatory/Civilizations";
import { syncWorlds } from "./worlds";
import { lookupSurveySystem } from "./atlas/SurveyCatalog";
import {
  buildWarship,
  warshipTechFactor,
  clampedGarrisonTroops,
  consumeMilitarySupplies,
  equipTroops,
  EXHAUSTION_TRUCE_YEARS,
  factionMilitaryTotals,
  frontlinePairs,
  FIELDABLE_MIN_TROOPS,
  fieldableForce,
  garrisonCapFraction,
  garrisonCapFractionWithNeighbours,
  FRONTIER_NEIGHBOUR_COUNT,
  isFrontierStar,
  isFrontierStarWithNeighbours,
  GRIEVANCE_PER_CAPTURE,
  BORDER_PRESSURE_PER_REVIEW,
  HOME_DEFENCE_CAP_RESERVE_FRACTION,
  MAX_ESCORTS_PER_INVASION,
  MAX_INVASION_ORIGINS,
  requiredEscortsForInvasion,
  STALEMATE_QUIET_REVIEWS_REQUIRED,
  MILITARIZATION_DECAY_PER_REVIEW,
  MILITARIZATION_PER_CAPTURE,
  MILITARIZATION_PER_GROUND_BATTLE_YEAR,
  MILITARIZATION_PER_ORBITAL_BATTLE,
  MOBILIZATION_MAX_FRACTION,
  MOBILIZATION_PEACE_FRACTION,
  MOBILIZATION_SUPPLY_HORIZON_YEARS,
  MOBILIZATION_WAR_BASE_FRACTION,
  MIN_STAGING_POPULATION,
  nearestNeighbourSystems,
  reserveFlooredAdditionalTroops,
  reviewWar,
  suppliedTroopLimit,
  TROOP_CIVILIAN_RESERVE,
  TROOP_EQUIPMENT_METAL_PER_UNIT,
  WARSHIP_BUILD_FUEL_RESERVE,
  WARSHIP_BUILD_METAL_RESERVE,
  consumeTransportSupplies,
  dispatchTroops,
  ORBITAL_BLOCKADE_THRESHOLD,
  raiseTroops,
  repairOrbitalDefense,
  resolveGroundBattle,
  resolveOrbitalBattle,
  stationedHulls,
  troopTransportCargo,
  WARSHIP_FUEL_COST,
  WARSHIP_METAL_COST,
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
  SALVAGE_EQUIPMENT_FRACTION,
  SALVAGE_METAL_PER_HULL,
  SALVAGE_RECOVERY_PER_YEAR,
  stationedFleetHealth,
  syncFleetHealth,
  FLEET_REPAIR_PER_YEAR,
  FORTIFICATION_CAP,
  FORTIFICATION_BUILD_PER_YEAR,
  COLONY_METAL_FLOOR,
  groundDefenderMultiplier,
  sanitizedFortifications,
  TERRAIN_DEFENDER_BONUS,
  FORTIFICATION_SIEGE_DAMAGE_PER_INVADER_YEAR,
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

/**
 * Identity/leader modifiers are verified in dedicated tests; neutralize them
 * here to isolate the base combat/economy math in tests that predate the fun pass.
 */
function neutralizeMods(sim: Simulation) {
  for (const f of sim.factions) {
    f.mods = {
      mineOutput: 1,
      farmOutput: 1,
      growth: 1,
      shipStrength: 1,
      garrisonCap: 1,
      expansion: 1,
      aggression: 1,
      fortBuild: 1,
      fleetCap: 1,
    };
    f.leaderMods = { aggression: 1, garrisonCap: 1, shipStrength: 1 };
  }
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

  // Task 11 terrain: Sol (habitability 0.96) multiplies invader losses by 1.02.
  const invaderLoss =
    0.1 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR * groundDefenderMultiplier(sol);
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
  // One year of invader upkeep at the Task 9 rates (food 0.5, fuel 0.5,
  // metal 2 for 0.1 troops; Task 8 was 2 / 1 / 2, originally 10 / 2.5 / 5)
  // plus leftovers to capture.
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 4, fuel: 1, food: 3, science: 0 },
  };
  sim.ledger.initial.metal += 4;
  sim.ledger.initial.fuel += 1;
  sim.ledger.initial.food += 3;
  const portMetalBefore = portOf(sol).inventory.metal;
  const portFoodBefore = portOf(sol).inventory.food;

  resolveGroundBattle(sim, sol, 1);

  assert.equal(sol.owner, invaderId);
  assert.equal(sol.invasion, undefined);
  const invaderLoss =
    0.01 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR * groundDefenderMultiplier(sol);
  near(sol.troops, 0.1 - invaderLoss);
  // Upkeep is consumed first; only the leftovers enter the captured port
  // (Task 9: food 3-0.5=2.5 and metal 4-2=2; Task 8 left food 1).
  near(portOf(sol).inventory.metal, portMetalBefore + (4 - 0.1 * TROOP_METAL_PER_YEAR));
  near(portOf(sol).inventory.food, portFoodBefore + (3 - 0.1 * TROOP_FOOD_PER_YEAR));
  assert.ok(sol.troops <= sol.population);
  assertMaterials(sim);
});

test("a same-faction invasion settles its supplies and clears instead of lingering", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 10;
  sol.troops = 0.2;
  sol.invasion = {
    factionId: sol.owner,
    troops: 0.1,
    supplies: { ore: 0, metal: 7, fuel: 2.5, food: 11, science: 0 },
  };
  sim.ledger.initial.metal += 7;
  sim.ledger.initial.fuel += 2.5;
  sim.ledger.initial.food += 11;
  const portMetalBefore = portOf(sol).inventory.metal;
  const portFoodBefore = portOf(sol).inventory.food;
  const portFuelBefore = portOf(sol).inventory.fuel;

  resolveGroundBattle(sim, sol, 1);

  assert.equal(sol.invasion, undefined, "same-faction invasion is cleared");
  near(portOf(sol).inventory.metal, portMetalBefore + 7);
  near(portOf(sol).inventory.food, portFoodBefore + 11);
  near(portOf(sol).inventory.fuel, portFuelBefore + 2.5);
  near(sol.troops, 0.2, 1e-9);
  near(sol.population, 10, 0);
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

  // Derive-on-read (Task 4): migration syncs worlds on load while the live
  // sim's derived shares may be stale; canonicalize before comparing.
  for (const s of sim.stars) syncWorlds(s);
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
  // Task 8: emptyStar left farm production at 0, so carrying capacity is 0
  // and there is no adequate-food growth step this tick (any rate, incl.
  // the galaxy-depth 0.008/yr, saturates to zero at zero capacity). Then
  // the ship's people arrive.
  near(neutral.population, 5 + 0.08 + 0.0004);
  const port = portOf(neutral);
  near(port.inventory.food, launchedCargo.food - enRouteFood);
  near(port.inventory.fuel, launchedCargo.fuel);
  near(port.inventory.metal, launchedCargo.metal);
  assert.equal(sim.ships.includes(ship), false);
  assertMaterials(sim);
});

test("friendly landing log reports the actually-stationed delta after the capacity clamp", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const neutral = sim.stars.find((s) => s.owner < 0)!;
  moveNearSol(sim, neutral);
  assert.ok(dispatchShip(sim, sol.id, neutral.id, "colony").ok);
  sim.ships.at(-1)!.totalYears = 0.1;
  tick(sim, 0.1);
  assert.equal(neutral.owner, 0);

  // An enemy beachhead plus a full garrison leaves almost no capacity:
  // troops + invasion already exceed this world's people, so most of the
  // embarked troops cannot be stationed on landing.
  const rival = sim.stars.find((s) => s.owner < 0 && s !== neutral)!;
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = rival.owner;
  emptyStar(sim, neutral);
  neutral.population = 0.1;
  neutral.troops = 0.1;
  neutral.defense = 125;
  neutral.facilities.find((f) => f.kind === "farm")!.inventory.food = 1000;
  sim.ledger.initial.food += 1000;
  neutral.invasion = {
    factionId: invaderId,
    troops: 0.05,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;

  emptyStar(sim, sol);
  sol.population = 10;
  sol.troops = 0.1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  assert.ok(dispatchTroops(sim, sol.id, neutral.id, 0.08).ok);
  const ship = sim.ships.at(-1)!;
  ship.totalYears = 0.1;

  tick(sim, 0.1);

  assert.equal(sim.ships.includes(ship), false, "transport landed friendly");
  const message = sim.events
    .map((e) => e.message)
    .find((m) => m.includes("delivered") && m.includes("troops to"));
  assert.ok(message, "friendly delivery must be chronicled");
  assert.ok(!message!.includes("delivered 0.08 troops"), `log must not claim the full embarked count when clamped: ${message}`);
  const match = /delivered ([\d.]+) troops/.exec(message!);
  assert.ok(match, `log carries a delivered count: ${message}`);
  const delivered = Number(match[1]);
  assert.ok(delivered > 0 && delivered < 0.08, `delivered delta ${delivered} is clamped below the embarked 0.08`);
  assert.ok(neutral.troops <= neutral.population + 1e-9, "stationed garrison stays within population");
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
  // Orbital defence is suppressed (at/below the blockade threshold), so the
  // transports are allowed to land; a capable defence would turn them back.
  rival.defense = 0;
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
  // Task 8: emptyStar left farm production at 0 (capacity 0), so there is
  // no adequate-food growth step this tick; the landed troops' populations
  // then arrive.
  near(rival.population, 10 + 0.1 + 0.0004 + 0.05 + 0.0004);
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
  const invaderLoss =
    0.1 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR * groundDefenderMultiplier(sol);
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
  const invaderLoss =
    0.01 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR * groundDefenderMultiplier(sol);
  const remainingInvaders = 0.1 - invaderLoss;
  const populationLeft = 0.05 - defenderLoss - invaderLoss;
  assert.equal(sol.owner, invaderId);
  near(sol.population, populationLeft);
  near(sol.troops, populationLeft, 1e-12);
  near(sim.troopsLost, defenderLoss + invaderLoss + (remainingInvaders - populationLeft));
  assertMaterials(sim);
});

test("building a warship consumes exact metal and fuel and stations one hull", () => {
  assert.equal(WARSHIP_METAL_COST, 190);
  assert.equal(WARSHIP_FUEL_COST, 90);
  const sim = createSimulation();
  const sol = sim.stars[0];
  assert.equal(sol.warships, 0);
  stockPort(sim, sol, { metal: 1000, fuel: 500 });
  const port = portOf(sol);
  const metalBefore = port.inventory.metal;
  const fuelBefore = port.inventory.fuel;
  const consumedBefore = { ...sim.ledger.consumed };

  assert.ok(buildWarship(sim, sol).ok);
  assert.equal(sol.warships, 1);
  near(port.inventory.metal, metalBefore - WARSHIP_METAL_COST);
  near(port.inventory.fuel, fuelBefore - WARSHIP_FUEL_COST);
  near(sim.ledger.consumed.metal - consumedBefore.metal, WARSHIP_METAL_COST);
  near(sim.ledger.consumed.fuel - consumedBefore.fuel, WARSHIP_FUEL_COST);

  // No automatic cap on stationed hulls.
  assert.ok(buildWarship(sim, sol).ok);
  assert.equal(sol.warships, 2);
  assertMaterials(sim);

  // Insufficient supplies refuse the build with no side effects.
  sim.ledger.consumed.metal += port.inventory.metal - (WARSHIP_METAL_COST - 1);
  port.inventory.metal = WARSHIP_METAL_COST - 1;
  sim.ledger.consumed.fuel += port.inventory.fuel - (WARSHIP_FUEL_COST - 1);
  port.inventory.fuel = WARSHIP_FUEL_COST - 1;
  const consumedAtShortage = { ...sim.ledger.consumed };
  assert.equal(buildWarship(sim, sol).ok, false);
  assert.equal(sol.warships, 2);
  near(port.inventory.metal, WARSHIP_METAL_COST - 1);
  near(port.inventory.fuel, WARSHIP_FUEL_COST - 1);
  near(sim.ledger.consumed.metal, consumedAtShortage.metal);
  near(sim.ledger.consumed.fuel, consumedAtShortage.fuel);

  // Unclaimed and destroyed systems cannot build.
  const unclaimed = sim.stars.find((s) => s.owner < 0)!;
  assert.equal(buildWarship(sim, unclaimed).ok, false);
  const destroyed = sim.stars.find((s) => s.id !== sol.id)!;
  destroyed.owner = 0;
  destroyed.destroyed = true;
  destroyed.facilities = facilitiesForBuildTest(destroyed);
  // The fixture port's invented stock enters initial stock so conservation can be checked.
  for (const f of destroyed.facilities)
    for (const r of RESOURCES) sim.ledger.initial[r] += f.inventory[r];
  assert.equal(buildWarship(sim, destroyed).ok, false);
  assertMaterials(sim);
});

function facilitiesForBuildTest(star: Star) {
  // Give the destroyed fixture an operating-looking port so only destruction refuses.
  return star.facilities.length
    ? star.facilities
    : [
        {
          id: `${star.id}-port`,
          kind: "port" as const,
          name: "Orbital freight terminal",
          inventory: { ore: 0, metal: 1000, fuel: 1000, food: 0, science: 0 },
          production: 0,
          worldIndex: 0,
          location: "orbit" as const,
        },
      ];
}

test("dispatching a warship consumes a stationed hull before building a new hull", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);

  sol.warships = 2;
  const port = portOf(sol);
  // No build supplies remain: only the stationed-hull path can launch.
  for (const r of ["metal", "fuel"] as const) {
    sim.ledger.consumed[r] += port.inventory[r];
    port.inventory[r] = 0;
  }

  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  assert.equal(sol.warships, 1, "one stationed hull left orbit");
  const first = sim.ships.at(-1)!;
  assert.equal(first.kind, "warship");
  for (const r of RESOURCES) near(first.cargo[r], 0);
  near(first.population, 0.0004);

  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  assert.equal(sol.warships, 0, "second stationed hull left orbit");
  for (const r of RESOURCES) near(sim.ships.at(-1)!.cargo[r], 0);

  // With no stationed hulls and no supplies, the build-and-launch path refuses.
  const shipsBefore = sim.ships.length;
  assert.equal(dispatchShip(sim, sol.id, rival.id, "warship").ok, false);
  assert.equal(sim.ships.length, shipsBefore);
  assert.equal(sol.warships, 0);

  // Stocking exactly one hull's supplies preserves today's build-and-launch cargo.
  stockPort(sim, sol, { metal: WARSHIP_METAL_COST, fuel: WARSHIP_FUEL_COST });
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  assert.equal(sol.warships, 0, "build-and-launch does not invent a stationed hull");
  near(sim.ships.at(-1)!.cargo.metal, WARSHIP_METAL_COST);
  near(sim.ships.at(-1)!.cargo.fuel, WARSHIP_FUEL_COST);
  assertMaterials(sim);
});

test("warship readiness has no two-ship cap and accepts stationed hulls without supplies", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  stockPort(sim, sol, { metal: 100000, fuel: 100000 });

  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  assert.equal(
    sim.ships.filter((s) => s.kind === "warship" && s.owner === sol.owner).length,
    2,
  );
  assert.ok(
    readyWarship(sim, { star: sol, terminal: portOf(sol) }),
    "two warships already in flight must not cap readiness",
  );

  // A stationed hull makes the port ready even with empty metal/fuel stocks.
  sol.warships = 1;
  const port = portOf(sol);
  for (const r of ["metal", "fuel"] as const) {
    sim.ledger.consumed[r] += port.inventory[r];
    port.inventory[r] = 0;
  }
  assert.ok(readyWarship(sim, { star: sol, terminal: portOf(sol) }));

  sol.warships = 0;
  assert.equal(readyWarship(sim, { star: sol, terminal: portOf(sol) }), false);
  assertMaterials(sim);
});

test("orbital battle inflicts mutual discrete hull losses and persistent defence damage", () => {
  const sim = createSimulation();
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  neutralizeMods(sim);
  rival.warships = 1;
  rival.defense = 100;
  // Terran kinetic doctrine (factor 2.2) also lets the attacker kill the hull:
  // attacker power 187-297 vs hull threshold 125, defender power 125+100=225
  // vs attacker threshold 220, so exactly one hull falls on each side.
  sim.research.completed.push("kinetic-fleets");
  const relation = relationFor(sim, 0, rival.owner)!;
  const conflictsBefore = sim.conflicts;
  const battlesBefore = relation.battles;

  const result = resolveOrbitalBattle(sim, rival, 0, 1);

  assert.equal(result.attackerHullsLost, 1);
  assert.equal(result.defenderHullsLost, 1);
  assert.equal(rival.warships, 0, "destroyed defender hulls leave station");
  assert.ok(result.orbitalDamage >= 62 && result.orbitalDamage <= 100);
  near(rival.defense, 100 - result.orbitalDamage);
  assert.equal(sim.conflicts, conflictsBefore + 1, "one battle counted once");
  assert.equal(relation.battles, battlesBefore + 1);

  // Damage persists: without port metal there is no free repair.
  const port = portOf(rival);
  sim.ledger.consumed.metal += port.inventory.metal;
  port.inventory.metal = 0;
  const defenseAfterBattle = rival.defense;
  repairOrbitalDefense(sim, rival, 1);
  near(rival.defense, defenseAfterBattle, 0);
  assertMaterials(sim);

  // A weaker attacker that dies still damages orbital points in proportion.
  const weak = createSimulation();
  const weakRival = weak.stars[1];
  assert.ok(intervene(weak, weakRival.id, "seed").ok);
  neutralizeMods(weak);
  weakRival.warships = 0;
  weakRival.defense = 125;
  const weakResult = resolveOrbitalBattle(weak, weakRival, 0, 1);
  assert.equal(weakResult.attackerHullsLost, 1);
  assert.equal(weakResult.defenderHullsLost, 0);
  assert.ok(weakResult.orbitalDamage >= 106 && weakResult.orbitalDamage <= 125);
  near(weakRival.defense, 125 - weakResult.orbitalDamage);
  assertMaterials(weak);
});

// --- Task 3 (galaxy depth): scavenging wrecks and equipment ---

test("zero-defence arrival creates no battle, almanac entry, war battle count or leader reward", () => {
  const sim = createSimulation();
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const defenderId = rival.owner;
  neutralizeMods(sim);
  rival.warships = 0;
  rival.fleetHealth = 0;
  rival.defense = 0;
  const relation = relationFor(sim, 0, defenderId)!;
  relation.status = "war";
  relation.sinceYear = sim.year;
  sim.wars.push({
    id: 1,
    name: "Test War",
    attackerId: 0,
    defenderId,
    startYear: sim.year,
    battles: 0,
    captures: 0,
    aims: [rival.id],
    aimProgress: 0,
  });
  sim.battles = [];
  sim.almanac = [];
  sim.sites = [];
  const leadersBefore = sim.leaders.map((leader) => ({
    id: leader.id,
    stress: leader.stress,
    fame: leader.fame,
    deeds: [...leader.deeds],
  }));

  const result = resolveOrbitalBattle(sim, rival, 0, 1);
  assert.equal(result.attackerHullsLost, 0);
  assert.equal(result.defenderHullsLost, 0);
  assert.equal(result.orbitalDamage, 0);
  assert.equal(sim.battles.length, 0, "bloodless arrival is not a battle record");
  assert.equal(sim.almanac.length, 0, "no almanac entry for a walk-in");
  assert.equal(sim.wars[0].battles, 0, "war battle count unchanged");
  assert.deepEqual(
    sim.leaders.map((leader) => ({
      id: leader.id,
      stress: leader.stress,
      fame: leader.fame,
      deeds: [...leader.deeds],
    })),
    leadersBefore,
    "no leader fame, stress or deeds from a zero-defence arrival",
  );

  // A defended target still produces the normal battle record and hook.
  rival.warships = 1;
  rival.fleetHealth = 100;
  rival.defense = 0;
  resolveOrbitalBattle(sim, rival, 0, 1);
  assert.equal(sim.battles.length, 1, "defended arrival is a real battle");
  assert.equal(sim.wars[0].battles, 1);
  assert.equal(sim.battles[0].kind, "orbital");
});

test("orbital battle losses scavenge hull metal into the target star pool", () => {
  assert.equal(SALVAGE_METAL_PER_HULL, WARSHIP_METAL_COST * 0.4, "76 kt per hull");
  const sim = createSimulation();
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  rival.warships = 1;
  rival.defense = 100;
  rival.salvageMetal = 0;
  sim.research.completed.push("kinetic-fleets");
  const consumedBefore = sim.ledger.consumed.metal;

  const result = resolveOrbitalBattle(sim, rival, 0, 1);

  assert.equal(result.attackerHullsLost, 1);
  assert.equal(result.defenderHullsLost, 1);
  near(result.attackerSalvageMetal, SALVAGE_METAL_PER_HULL);
  near(result.defenderSalvageMetal, SALVAGE_METAL_PER_HULL);
  near(rival.salvageMetal, 2 * SALVAGE_METAL_PER_HULL);
  near(sim.ledger.consumed.metal, consumedBefore - 2 * SALVAGE_METAL_PER_HULL);
  assertMaterials(sim);

  // The early-return guard (same-faction attacker) credits nothing.
  const poolBefore = rival.salvageMetal;
  const guarded = resolveOrbitalBattle(sim, rival, rival.owner, 1);
  assert.equal(guarded.attackerSalvageMetal, 0);
  assert.equal(guarded.defenderSalvageMetal, 0);
  near(rival.salvageMetal, poolBefore, 0);
  assertMaterials(sim);
});

test("ground battle casualties scavenge equipment metal; starvation attrition does not", () => {
  assert.equal(SALVAGE_EQUIPMENT_FRACTION, 0.25);
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;
  sol.population = 10;
  sol.troops = 0.1;
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;
  const consumedBefore = sim.ledger.consumed.metal;

  resolveGroundBattle(sim, sol, 1);

  const defenderLoss = 0.1 * GROUND_DEFENDER_LOSS_PER_INVADER_YEAR;
  const invaderLoss =
    0.1 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR * groundDefenderMultiplier(sol);
  const expected =
    (defenderLoss + invaderLoss) *
    TROOP_EQUIPMENT_METAL_PER_UNIT *
    SALVAGE_EQUIPMENT_FRACTION;
  near(sol.salvageMetal, expected);
  // Net metal consumed = invasion upkeep taken, minus the un-consumed salvage.
  near(
    sim.ledger.consumed.metal - consumedBefore,
    0.1 * TROOP_METAL_PER_YEAR - expected,
  );
  assertMaterials(sim);

  // Attrition-only fixture: no defenders (zero battle losses) and empty
  // invasion supplies, so every invader death is starvation attrition,
  // which scavenges nothing (nor do clamp/phantom excesses elsewhere).
  const starved = createSimulation();
  const home = starved.stars[0];
  const foe = starved.stars[1];
  assert.ok(intervene(starved, foe.id, "seed").ok);
  const foeId = starved.factions.length - 1;
  home.population = 10;
  home.troops = 0;
  home.salvageMetal = 5;
  starved.ledger.initial.metal += 5;
  home.invasion = { factionId: foeId, troops: 0.1, supplies: emptyCargo() };
  const lostBefore = starved.troopsLost;

  resolveGroundBattle(starved, home, 1);

  near(starved.troopsLost - lostBefore, 0.1 * STARVED_TROOP_ATTRITION_PER_YEAR);
  near(home.salvageMetal, 5, 0, "attrition deaths give no salvage");
  assertMaterials(starved);
});

test("capture scavenges the destroyed stationed hulls into the pool for the new owner", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;
  sol.population = 10;
  sol.troops = 0.01;
  sol.warships = 3;
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;
  const consumedBefore = sim.ledger.consumed.metal;

  resolveGroundBattle(sim, sol, 1);

  assert.equal(sol.owner, invaderId, "garrison collapsed and the world was captured");
  assert.equal(sol.warships, 0, "stationed hulls cleared on capture");
  // Battle salvage on this tick's casualties (0.01 defenders + 0.003 invaders)
  // plus 40% of build metal for each of the 3 cleared stationed hulls.
  const battleSalvage =
    (0.01 +
      0.01 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR * groundDefenderMultiplier(sol)) *
    TROOP_EQUIPMENT_METAL_PER_UNIT *
    SALVAGE_EQUIPMENT_FRACTION;
  const captureSalvage = 3 * SALVAGE_METAL_PER_HULL;
  near(sol.salvageMetal, battleSalvage + captureSalvage);
  near(
    sim.ledger.consumed.metal - consumedBefore,
    0.1 * TROOP_METAL_PER_YEAR - (battleSalvage + captureSalvage),
  );
  assertMaterials(sim);
});

test("salvage pool recovers into the port at the yearly rate with totals invariant", () => {
  assert.equal(SALVAGE_RECOVERY_PER_YEAR, 20);
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  emptyStar(sim, sol);
  for (const ship of sim.ships)
    for (const r of RESOURCES) sim.ledger.consumed[r] += ship.cargo[r];
  sim.ships = [];
  sol.population = 0;
  sol.troops = 0;
  sol.defense = 125;
  sol.salvageMetal = 50;
  sim.ledger.initial.metal += 50;
  const port = portOf(sol);
  near(port.inventory.metal, 0, 0);
  // Recovered metal lands in the port, then ordinary haulers may carry
  // some of it onward within the same tick — so pin the recovery on the
  // star's whole facility+hauler metal (production is silenced and the
  // lab cannot spend metal, so this total only changes via recovery).
  const metalInStar = () =>
    sol.facilities.reduce((n, f) => n + f.inventory.metal, 0) +
    sol.haulers.reduce((n, h) => n + h.cargo.metal, 0);

  tick(sim, 0.5);
  near(sol.salvageMetal, 40);
  near(metalInStar(), SALVAGE_RECOVERY_PER_YEAR * 0.5);
  assertMaterials(sim);

  tick(sim, 1);
  near(sol.salvageMetal, 20);
  near(metalInStar(), 30);
  assertMaterials(sim);

  tick(sim, 2);
  near(sol.salvageMetal, 0);
  near(metalInStar(), 50, 1e-9);
  assertMaterials(sim);

  tick(sim, 1);
  near(sol.salvageMetal, 0, 0);
  near(metalInStar(), 50, 0, "an empty pool recovers nothing");
  assertMaterials(sim);
});

test("supernova and seed interventions sink any salvage pool into consumed metal", () => {
  const sim = createSimulation();
  const target = sim.stars.find((s) => s.owner < 0)!;
  target.salvageMetal = 25;
  sim.ledger.initial.metal += 25;
  const consumedBefore = sim.ledger.consumed.metal;
  assert.ok(intervene(sim, target.id, "seed").ok);
  near(target.salvageMetal, 0, 0);
  near(sim.ledger.consumed.metal - consumedBefore, 25);
  assertMaterials(sim);

  const sol = sim.stars[0];
  emptyStar(sim, sol);
  sol.salvageMetal = 40;
  sim.ledger.initial.metal += 40;
  const consumedBeforeNova = sim.ledger.consumed.metal;
  assert.ok(intervene(sim, sol.id, "supernova").ok);
  near(sol.salvageMetal, 0, 0);
  near(sim.ledger.consumed.metal - consumedBeforeNova, 40);
  assertMaterials(sim);
});

test("colony founding sinks a pre-existing salvage pool (defensive, mirrors invasion sink)", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const neutral = sim.stars.find((s) => s.owner < 0)!;
  moveNearSol(sim, neutral);
  neutral.salvageMetal = 15;
  sim.ledger.initial.metal += 15;
  assert.ok(dispatchShip(sim, sol.id, neutral.id, "colony").ok);
  const ship = sim.ships.at(-1)!;
  // Zero the ship's cargo honestly and silence Sol so the only metal
  // consumption during the arrival tick is the founding pool sink.
  for (const r of RESOURCES) {
    sim.ledger.consumed[r] += ship.cargo[r];
    ship.cargo[r] = 0;
  }
  emptyStar(sim, sol);
  const consumedBefore = sim.ledger.consumed.metal;
  ship.totalYears = 0.1;

  tick(sim, 0.1);

  assert.equal(neutral.owner, 0, "colony founded");
  near(neutral.salvageMetal, 0, 0);
  near(sim.ledger.consumed.metal - consumedBefore, 15);
  assertMaterials(sim);
});

test("salvage pool migration defaults missing, negative and non-finite values to zero", () => {
  const source = createSimulation(7);
  const legacy = JSON.parse(saveSimulation(source));
  legacy.stars[0].salvageMetal = 33.5;
  legacy.ledger.initial.metal += 33.5;
  legacy.stars[1].salvageMetal = -5;
  legacy.stars[2].salvageMetal = null;
  delete legacy.stars[3].salvageMetal;

  const loaded = loadSimulation(JSON.stringify(legacy))!;
  assert.ok(loaded);
  near(loaded.stars[0].salvageMetal, 33.5);
  assert.equal(loaded.stars[1].salvageMetal, 0);
  assert.equal(loaded.stars[2].salvageMetal, 0);
  assert.equal(loaded.stars[3].salvageMetal, 0);
  for (const star of loaded.stars)
    assert.ok(
      Number.isFinite(star.salvageMetal) && star.salvageMetal >= 0,
      `${star.id} pool sanitized`,
    );
  assertMaterials(loaded);
});

test("a salvage pool survives a save and load roundtrip", () => {
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  sol.salvageMetal = 12.25;
  sim.ledger.initial.metal += 12.25;
  for (const s of sim.stars) syncWorlds(s);
  const restored = loadSimulation(saveSimulation(sim))!;
  near(restored.stars[0].salvageMetal, 12.25);
  assertMaterials(restored);
});

test("a warship that suppresses an enemy orbit returns home instead of capturing or stationing", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  rival.defense = 50;
  rival.warships = 0;
  stockPort(sim, sol, { metal: 100000, fuel: 100000 });

  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  const ship = sim.ships.at(-1)!;
  ship.totalYears = 0.1;
  tick(sim, 0.1);

  assert.equal(rival.owner, 1, "a warship alone never flips ownership");
  assert.equal(rival.defense, 0, "defence points are suppressed, not transferred");
  assert.equal(rival.warships, 0, "survivors do not station at a hostile world");
  assert.ok(sim.ships.includes(ship), "the surviving hull heads home");
  assert.equal(ship.destination, sol.id);
  assert.deepEqual(ship.militaryOrder, { kind: "returning" });
  near(ship.cargo.metal, WARSHIP_METAL_COST);
  near(ship.cargo.fuel, WARSHIP_FUEL_COST);
  assert.equal(sim.conflicts, 1);
  assert.equal(relationFor(sim, 0, 1)?.battles, 1);
  assertMaterials(sim);
});

test("a warship arriving at a friendly star stations its surviving hull", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  rival.warships = 0;

  sol.warships = 1;
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  assert.equal(sol.warships, 0, "hull left station at launch");
  const ship = sim.ships.at(-1)!;
  ship.totalYears = 0.1;
  // The target becomes friendly while the warship is crossing (e.g. ground capture).
  rival.owner = 0;
  tick(sim, 0.1);

  assert.equal(sim.ships.includes(ship), false);
  assert.equal(rival.warships, 1, "surviving hull stations under the owning faction");
  assert.equal(sim.conflicts, 0, "no battle against a friendly fleet");
  assertMaterials(sim);
});

test("blockade turns troop transports back while defenders remain capable", () => {
  assert.equal(ORBITAL_BLOCKADE_THRESHOLD, 10);

  const blockedByDefense = createSimulation();
  blockedByDefense.nextAutonomy = Infinity;
  const first = launchEnemyTransport(blockedByDefense, 0.1);
  emptyStar(blockedByDefense, first.rival);
  first.rival.population = 10;
  first.rival.troops = 0;
  first.rival.defense = 125;
  first.rival.warships = 0;
  const launchedCargo = { ...first.ship.cargo };
  first.ship.totalYears = 0.1;
  tick(blockedByDefense, 0.1);
  assert.equal(first.rival.owner, 1);
  assert.equal(first.rival.invasion, undefined, "blocked transports never land");
  assert.ok(blockedByDefense.ships.includes(first.ship), "blocked transport returns home");
  assert.equal(first.ship.destination, first.sol.id);
  assert.deepEqual(first.ship.militaryOrder, { kind: "returning" });
  near(first.ship.troops!, 0.1, 0);
  near(first.ship.cargo.metal, launchedCargo.metal, 0);
  near(first.ship.cargo.fuel, launchedCargo.fuel, 0);
  near(blockedByDefense.troopsLost, 0, 0);
  assertMaterials(blockedByDefense);

  const blockedByHulls = createSimulation();
  blockedByHulls.nextAutonomy = Infinity;
  const second = launchEnemyTransport(blockedByHulls, 0.1);
  emptyStar(blockedByHulls, second.rival);
  second.rival.population = 10;
  second.rival.troops = 0;
  second.rival.defense = 0;
  second.rival.warships = 1;
  second.ship.totalYears = 0.1;
  tick(blockedByHulls, 0.1);
  assert.equal(second.rival.invasion, undefined, "stationed hulls blockade the landing");
  assert.ok(blockedByHulls.ships.includes(second.ship));
  assert.equal(second.ship.destination, second.sol.id);
  near(second.ship.troops!, 0.1, 0);
  near(blockedByHulls.troopsLost, 0, 0);
  assertMaterials(blockedByHulls);

  // At the threshold exactly, the orbit is suppressed enough to land.
  const suppressed = createSimulation();
  suppressed.nextAutonomy = Infinity;
  const third = launchEnemyTransport(suppressed, 0.1);
  emptyStar(suppressed, third.rival);
  third.rival.population = 10;
  third.rival.troops = 0;
  third.rival.defense = ORBITAL_BLOCKADE_THRESHOLD;
  third.rival.warships = 0;
  third.ship.totalYears = 0.1;
  tick(suppressed, 0.1);
  assert.equal(third.rival.invasion?.factionId, 0);
  near(third.rival.invasion!.troops, 0.1, 0);
  assert.equal(suppressed.ships.includes(third.ship), false);
  assertMaterials(suppressed);
});

function sameTickFixture() {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  emptyStar(sim, rival);
  rival.population = 10;
  rival.troops = 0;
  rival.defense = 50;
  rival.warships = 0;
  rival.facilities.find((f) => f.kind === "farm")!.inventory.food = 1000;
  sim.ledger.initial.food += 1000;
  emptyStar(sim, sol);
  sol.population = 10;
  sol.troops = 0.1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  // The transport is launched first, so ship order alone would land it before
  // the escort; grouping by destination/kind must still fly the warship first.
  assert.ok(dispatchTroops(sim, sol.id, rival.id, 0.1).ok);
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  const transport = sim.ships.find((s) => s.kind === "troopTransport")!;
  const warship = sim.ships.find((s) => s.kind === "warship")!;
  transport.totalYears = 0.1;
  warship.totalYears = 0.1;
  return { sim, sol, rival, transport, warship };
}

test("same-tick arrivals resolve warships before troop transports at a destination", () => {
  const { sim, sol, rival, transport, warship } = sameTickFixture();
  tick(sim, 0.1);

  assert.equal(rival.defense, 0, "escort suppressed the orbital defence first");
  assert.equal(rival.warships, 0);
  assert.equal(rival.owner, 1, "the landing creates an invasion, not a capture");
  assert.equal(rival.invasion?.factionId, 0, "transport lands after suppression in the same tick");
  near(rival.invasion!.troops, 0.1, 0);
  assert.equal(sim.ships.includes(transport), false);
  assert.ok(sim.ships.includes(warship), "surviving escort redirects home");
  assert.equal(warship.destination, sol.id);
  assertMaterials(sim);
});

test("grouped arrivals are invariant to tick chunking", () => {
  const whole = sameTickFixture();
  tick(whole.sim, 0.2);
  const chunked = sameTickFixture();
  tick(chunked.sim, 0.1);
  tick(chunked.sim, 0.1);
  assert.deepEqual(chunked.sim, whole.sim);
});

test("blockade turns back reinforcements to an existing beachhead", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const { sol, rival, ship } = launchEnemyTransport(sim, 0.1);
  emptyStar(sim, rival);
  rival.population = 10;
  // A surviving garrison, so the beachhead does not capture the world on
  // the ground-battle step that runs before the transport arrives. Its
  // port stocks keep it supplied for that step (no starvation attrition).
  rival.troops = 0.05;
  stockPort(sim, rival, { food: 100, fuel: 100, metal: 100 });
  // The attackers already hold a beachhead, but the defenders have rebuilt
  // stationed hulls and orbital defence since the landing.
  rival.invasion = {
    factionId: 0,
    troops: 0.05,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;
  rival.warships = 1;
  rival.defense = 50;
  const launchedCargo = { ...ship.cargo };
  ship.totalYears = 0.1;
  tick(sim, 0.1);

  assert.equal(rival.owner, 1);
  assert.equal(rival.invasion?.factionId, 0);
  // One ground-battle step ran first (fully supplied, so only battle losses:
  // invaders lose 0.05 defenders * 0.3 * 0.1yr times the Task 11 terrain
  // multiplier of the seeded rival, plus upkeep), then the blockade turned
  // the transport back without reinforcing anything.
  near(
    rival.invasion!.troops,
    0.05 -
      0.05 *
        GROUND_INVADER_LOSS_PER_DEFENDER_YEAR *
        0.1 *
        groundDefenderMultiplier(rival),
  );
  near(rival.invasion!.supplies.food, 1000 - 0.05 * TROOP_FOOD_PER_YEAR * 0.1);
  near(rival.invasion!.supplies.fuel, 1000 - 0.05 * TROOP_FUEL_PER_YEAR * 0.1);
  near(rival.invasion!.supplies.metal, 1000 - 0.05 * TROOP_METAL_PER_YEAR * 0.1);
  assert.ok(sim.ships.includes(ship), "reinforcement turns back home instead of landing");
  assert.equal(ship.destination, sol.id);
  assert.deepEqual(ship.militaryOrder, { kind: "returning" });
  near(ship.troops!, 0.1, 0);
  near(ship.cargo.metal, launchedCargo.metal, 0);
  near(ship.cargo.fuel, launchedCargo.fuel, 0);
  near(
    sim.troopsLost,
    0.05 *
      GROUND_INVADER_LOSS_PER_DEFENDER_YEAR *
      0.1 *
      groundDefenderMultiplier(rival) +
      0.05 * GROUND_DEFENDER_LOSS_PER_INVADER_YEAR * 0.1,
  );
  assertMaterials(sim);
});

test("orbital overflow does not damage defence while defender hulls survive", () => {
  const sim = createSimulation();
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  rival.warships = 3;
  rival.defense = 125;
  // Two plain attacker hulls: power 212-338 destroys 1-2 of the 3 defender
  // hulls (threshold 125) but can never destroy all three, whatever the roll;
  // defender power 3*125+125=500 destroys both attacker hulls (threshold 125).
  const result = resolveOrbitalBattle(sim, rival, 0, 2);

  assert.ok(result.defenderHullsLost >= 1, "defender still loses hulls");
  assert.ok(result.attackerHullsLost >= 1, "attacker still loses hulls");
  assert.ok(rival.warships > 0, "defender hulls survive the battle");
  assert.equal(rival.warships, 3 - result.defenderHullsLost);
  assert.equal(result.orbitalDamage, 0, "no overflow reaches the guns while hulls remain");
  near(rival.defense, 125, 0, "orbital defence is unchanged while hulls survive");
  assertMaterials(sim);
});

test("ground capture destroys the former owner's stationed hulls", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;

  sol.population = 10;
  sol.troops = 0.01;
  sol.warships = 3;
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 7, fuel: 2.5, food: 11, science: 0 },
  };
  sim.ledger.initial.metal += 7;
  sim.ledger.initial.fuel += 2.5;
  sim.ledger.initial.food += 11;

  resolveGroundBattle(sim, sol, 1);

  assert.equal(sol.owner, invaderId, "garrison collapse captures the world");
  assert.equal(sol.warships, 0, "former owner's stationed hulls do not transfer intact");
  assert.equal(sol.invasion, undefined);
  const invaderLoss =
    0.01 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR * groundDefenderMultiplier(sol);
  near(sol.troops, 0.1 - invaderLoss);
  assert.ok(sol.troops > 0, "survivors garrison the captured world");
  assertMaterials(sim);
});

// --- Task 4: mobilization, supply convoys, endless-war evolution ---

test("nearestNeighbourSystems orders by distance and excludes self/destroyed", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const nearStar = sim.stars[1];
  const farStar = sim.stars[2];
  const deadStar = sim.stars[3];
  Object.assign(sol, { x: 0, y: 0 });
  Object.assign(nearStar, { x: 0.02, y: 0 });
  Object.assign(farStar, { x: 0.1, y: 0 });
  Object.assign(deadStar, { x: 0.01, y: 0 });
  deadStar.destroyed = true;

  const neighbours = nearestNeighbourSystems(sim, sol, 2);
  assert.equal(neighbours.length, 2);
  assert.equal(neighbours[0].id, nearStar.id);
  assert.equal(neighbours[1].id, farStar.id);
  assert.ok(!neighbours.includes(sol));
  assert.equal(nearestNeighbourSystems(sim, sol, 0).length, 0);
});

test("equipTroops spends equipment metal, respects the civilian reserve and supply horizons", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 10;
  sol.troops = 0;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  const port = portOf(sol);
  const metalBefore = port.inventory.metal;
  const consumedBefore = sim.ledger.consumed.metal;

  assert.ok(equipTroops(sim, sol, 0.2).ok);
  near(sol.troops, 0.2);
  near(sol.population, 10, 0);
  near(port.inventory.metal, metalBefore - 0.2 * TROOP_EQUIPMENT_METAL_PER_UNIT);
  near(sim.ledger.consumed.metal - consumedBefore, 0.2 * TROOP_EQUIPMENT_METAL_PER_UNIT);

  // The civilian reserve is never raised below: 0.05 people keeps 0.01 behind.
  const small = createSimulation();
  const smallSol = small.stars[0];
  smallSol.population = 0.05;
  smallSol.troops = 0;
  stockPort(small, smallSol, { food: 100000, fuel: 100000, metal: 100000 });
  assert.ok(equipTroops(small, smallSol, 10).ok);
  near(smallSol.troops, 0.04, 1e-9);
  near(smallSol.population, 0.05, 0);

  // Equipment metal (plus upkeep metal over the horizon) bounds the raise.
  const metalBound = createSimulation();
  const metalSol = metalBound.stars[0];
  metalSol.population = 10;
  metalSol.troops = 0;
  const metalPort = portOf(metalSol);
  for (const r of RESOURCES) {
    metalBound.ledger.consumed[r] += metalPort.inventory[r];
    metalPort.inventory[r] = 0;
  }
  const perUnitMetal = TROOP_EQUIPMENT_METAL_PER_UNIT + TROOP_METAL_PER_YEAR * MOBILIZATION_SUPPLY_HORIZON_YEARS;
  metalPort.inventory.metal = perUnitMetal * 0.1;
  metalPort.inventory.food = 100000;
  metalPort.inventory.fuel = 100000;
  metalBound.ledger.initial.metal += perUnitMetal * 0.1;
  metalBound.ledger.initial.food += 100000;
  metalBound.ledger.initial.fuel += 100000;
  assert.ok(equipTroops(metalBound, metalSol, 0.5).ok);
  near(metalSol.troops, 0.1, 1e-9);

  // Food reserves bound the raise the same way.
  const foodBound = createSimulation();
  const foodSol = foodBound.stars[0];
  foodSol.population = 10;
  foodSol.troops = 0;
  const foodPort = portOf(foodSol);
  for (const r of RESOURCES) {
    foodBound.ledger.consumed[r] += foodPort.inventory[r];
    foodPort.inventory[r] = 0;
  }
  foodPort.inventory.food = TROOP_FOOD_PER_YEAR * MOBILIZATION_SUPPLY_HORIZON_YEARS * 0.1;
  foodPort.inventory.fuel = 100000;
  foodPort.inventory.metal = 100000;
  foodBound.ledger.initial.food += foodPort.inventory.food;
  foodBound.ledger.initial.fuel += 100000;
  foodBound.ledger.initial.metal += 100000;
  assert.ok(equipTroops(foodBound, foodSol, 0.5).ok);
  near(foodSol.troops, 0.1, 1e-9);

  // With no equipment metal nobody is raised and nothing is spent.
  const dry = createSimulation();
  const drySol = dry.stars[0];
  drySol.population = 10;
  drySol.troops = 0;
  const dryPort = portOf(drySol);
  for (const r of RESOURCES) {
    dry.ledger.consumed[r] += dryPort.inventory[r];
    dryPort.inventory[r] = 0;
  }
  assert.equal(equipTroops(dry, drySol, 0.1).ok, false);
  near(drySol.troops, 0, 0);
  assertMaterials(dry);
  assertMaterials(sim);
});

test("reviewWar mobilizes to the peace cap and higher war caps on the frontier", () => {
  const peace = createSimulation();
  neutralizeMods(peace);
  peace.nextAutonomy = Infinity;
  const sol = peace.stars[0];
  sol.population = 100;
  sol.troops = 0;
  stockPort(peace, sol, { food: 1000000, fuel: 1000000, metal: 1000000 });
  assert.equal(garrisonCapFraction(peace, peace.factions[0], sol), MOBILIZATION_PEACE_FRACTION);
  reviewWar(peace);
  near(sol.troops, 100 * MOBILIZATION_PEACE_FRACTION, 1e-9);
  assertMaterials(peace);

  const war = createSimulation();
  war.nextAutonomy = Infinity;
  const warSol = war.stars[0];
  const rival = war.stars[1];
  moveNearSol(war, rival);
  assert.ok(intervene(war, rival.id, "seed").ok);
  neutralizeMods(war);
  rival.defense = 0;
  rival.warships = 0;
  const relation = relationFor(war, 0, rival.owner)!;
  relation.status = "war";
  relation.sinceYear = war.year;
  warSol.population = 100;
  warSol.troops = 0;
  stockPort(war, warSol, { food: 1000000, fuel: 1000000, metal: 1000000 });
  const expectedFraction = MOBILIZATION_WAR_BASE_FRACTION
    + war.factions[0].militarization * (MOBILIZATION_MAX_FRACTION - MOBILIZATION_WAR_BASE_FRACTION);
  assert.ok(expectedFraction > MOBILIZATION_PEACE_FRACTION);
  assert.ok(expectedFraction <= MOBILIZATION_MAX_FRACTION);
  near(garrisonCapFraction(war, war.factions[0], warSol), expectedFraction, 1e-12);
  reviewWar(war);
  // The same review also embarks invasion waves from Sol; stationed plus embarked equals the equipped cap.
  const embarked = war.ships
    .filter((s) => s.owner === 0 && s.kind === "troopTransport")
    .reduce((n, s) => n + (s.troops ?? 0), 0);
  near(warSol.troops + embarked, 100 * expectedFraction, 1e-9);
  assert.ok(warSol.troops <= 100 * MOBILIZATION_MAX_FRACTION + 1e-9, "hard mobilization cap");
  // A frontier port with a metal/fuel surplus above the reserve floors builds a hull;
  // the same review may dispatch it as an invasion escort, so count hulls in flight too.
  const solHulls = warSol.warships + war.ships.filter((s) => s.owner === 0 && s.kind === "warship" && s.origin === warSol.id).length;
  assert.ok(solHulls >= 1, "frontier port built a warship hull from its surplus");
  assertMaterials(war);
});

// --- Task 2: population and army scale-up ---

test("colony ships carry 20.0 settlers (80.0 with generation-ships) and deduct them from the origin", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const neutral = sim.stars.find((s) => s.owner < 0)!;
  moveNearSol(sim, neutral);
  sol.population = 200;
  sol.troops = 0;
  stockPort(sim, sol, { food: 10000, fuel: 10000, metal: 10000 });

  assert.ok(dispatchShip(sim, sol.id, neutral.id, "colony").ok);
  const ship = sim.ships.at(-1)!;
  assert.equal(ship.kind, "colony");
  // Galaxy-depth Task 1: base colony passengers are 20.0 (was 2.0); ship.population
  // is exactly the passengers and launch deducts it from the origin.
  near(ship.population, 20.0, 1e-9);
  near(sol.population, 180, 1e-9);

  // Generation ships (Terran research) carry 80.0 (was 8.0).
  const secondNeutral = sim.stars.find((s) => s.owner < 0 && s !== neutral)!;
  moveNearSol(sim, secondNeutral);
  sim.research.completed.push("generation-ships");
  assert.ok(dispatchShip(sim, sol.id, secondNeutral.id, "colony").ok);
  const generationShip = sim.ships.at(-1)!;
  near(generationShip.population, 80.0, 1e-9);
  near(sol.population, 100, 1e-9);
  assertMaterials(sim);
});

test("a 20.0-population origin cannot send a 20.0 colony ship and strand the settlement below its reserve", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const neutral = sim.stars.find((s) => s.owner < 0)!;
  moveNearSol(sim, neutral);
  sol.population = 20.0;
  sol.troops = 0;
  stockPort(sim, sol, { food: 10000, fuel: 10000, metal: 10000 });
  const shipsBefore = sim.ships.length;

  // Galaxy-depth Task 1: passengers are 20.0, so the origin needs >= 20.0 + 0.01 reserve.
  const refused = dispatchShip(sim, sol.id, neutral.id, "colony");
  assert.equal(refused.ok, false, refused.message);
  assert.equal(sim.ships.length, shipsBefore);
  near(sol.population, 20.0, 0);

  // Exactly at the floor it launches and leaves precisely the reserve behind.
  sol.population = 20.01;
  assert.ok(dispatchShip(sim, sol.id, neutral.id, "colony").ok);
  near(sim.ships.at(-1)!.population, 20.0, 1e-9);
  near(sol.population, 0.01, 1e-9);
  assertMaterials(sim);
});

test("adequate-food growth is 0.008/yr and starvation decline is -0.003/yr", () => {
  const grown = createSimulation();
  neutralizeMods(grown);
  grown.nextAutonomy = Infinity;
  grown.nextWarReview = Infinity;
  const sol = grown.stars[0];
  emptyStar(grown, sol);
  sol.population = 5;
  sol.troops = 0;
  const farm = sol.facilities.find((f) => f.kind === "farm")!;
  farm.inventory.food = 100000;
  grown.ledger.initial.food += 100000;
  // Task 8: emptyStar zeroed farm production, which now means zero carrying
  // capacity and zero adequate-food growth. Restore a production rate whose
  // capacity (~84M pop, lifted ~3% by the galaxy-depth workforce factor at
  // pop=5) keeps pop=5 far below saturation, so the saturation factor stays
  // 1 within the 1e-6 pin and this still isolates the 0.008 rate.
  farm.production = 22000;

  tick(grown, 100);

  // Galaxy-depth Task 1: adequate-food growth is now 0.008/yr (was 0.003) — over
  // 100 years the increment is more than 2x the old 0.003 rate's increment.
  // Tolerance widened 1e-6 -> 2e-6 (commented recalibration): at the faster
  // rate the tiny saturation deficit (pop 5 vs ~89M capacity) integrates to
  // ~1.1e-6 over 100y, just over the old pin.
  near(sol.population, 5 * Math.exp(0.008 * 100), 2e-6);
  assert.ok(
    sol.population - 5 > 2 * (5 * Math.exp(0.003 * 100) - 5),
    "100y adequate-food growth increment exceeds 2x the old 0.003 rate's increment",
  );
  assertMaterials(grown);

  const starving = createSimulation();
  neutralizeMods(starving);
  starving.nextAutonomy = Infinity;
  starving.nextWarReview = Infinity;
  const hungry = starving.stars[0];
  emptyStar(starving, hungry);
  hungry.population = 5;
  hungry.troops = 0;

  tick(starving, 10);

  // Task 2 scale-up: starvation decline is now -0.003/yr (was -0.006).
  near(hungry.population, 5 * Math.exp(-0.003 * 10), 1e-6);
  assertMaterials(starving);
});

test("farm output scales with workforce: pop 20000 produces >2.5x pop 0 (galaxy-depth Task 1)", () => {
  // Same star fixture twice; only population differs. Workforce factor is
  // min(4, 1 + sqrt(pop/5000)): 1.0 at pop 0, 3.0 at pop 20000, so produced
  // food over 10y should be ~3x (pop growth over the tick lifts it slightly).
  // Measured via ledger.produced.food delta (Sol is the only owned star, so
  // this is exactly this farm's output, immune to hauler transfers/consumption).
  const measure = (population: number) => {
    const sim = createSimulation();
    sim.nextAutonomy = Infinity;
    sim.nextWarReview = Infinity;
    const sol = sim.stars[0];
    emptyStar(sim, sol);
    const farm = sol.facilities.find((f) => f.kind === "farm")!;
    farm.production = 100;
    farm.inventory.food = 100000;
    sim.ledger.initial.food += 100000;
    sol.population = population;
    sol.troops = 0;
    const producedBefore = sim.ledger.produced.food;
    tick(sim, 10);
    assertMaterials(sim);
    return sim.ledger.produced.food - producedBefore;
  };
  const atZero = measure(0);
  const at20000 = measure(20000);
  assert.ok(atZero > 0, `pop-0 farm produces food (${atZero})`);
  assert.ok(
    at20000 > 2.5 * atZero,
    `pop-20000 farm output ${at20000} must exceed 2.5x pop-0 output ${atZero}`,
  );
});

test("population saturates near farm carrying capacity, leaving a food surplus (Task 8)", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  emptyStar(sim, sol);
  const farm = sol.facilities.find((f) => f.kind === "farm")!;
  farm.production = 22; // Sol's developed farm rate; all other production stays 0
  farm.inventory.food = 100000;
  sim.ledger.initial.food += 100000;
  sol.troops = 0;
  // Carrying capacity from the same rate the farm produces at this step:
  // (22 * habitability food/yr) / 0.00025 food per pop per year.
  // Task 9: the saturation asymptote fell 0.9 -> 0.7 (FOOD_SATURATION_FRACTION
  // in sim.ts), so the fixture now sits at 85% of the NEW asymptote
  // (0.85 * 0.7 = 0.595 of capacity) to keep the same saturationFactor = 0.15
  // this test has always isolated; at the old 0.85-of-capacity placement the
  // population would now sit above the asymptote and never grow at all.
  // Galaxy-depth Task 1 recalibration: farm output now carries the workforce
  // factor min(4, 1 + sqrt(pop/5000)), which is capped at x4 for any pop
  // >= 45000 (this fixture sits at ~201k), so effective capacity is 4x the
  // base rate. The fixture stays at 85% of the effective asymptote, keeping
  // the same saturationFactor = 0.15 isolation.
  const baseCapacity = (farm.production * sol.habitability) / 0.00025;
  const capacity = baseCapacity * 4;
  sol.population = capacity * 0.85 * FOOD_SATURATION_FRACTION;
  const startPop = sol.population;
  const foodBefore = farm.inventory.food + portOf(sol).inventory.food;

  tick(sim, 100);

  // Galaxy-depth Task 1: unsaturated comparison now uses the 0.008/yr rate.
  const unsaturatedGain = startPop * (Math.exp(0.008 * 100) - 1);
  const gain = sol.population - startPop;
  assert.ok(gain > 0, "population still grows below carrying capacity");
  assert.ok(
    gain < unsaturatedGain * 0.25,
    `saturated gain ${gain} must be <25% of the unsaturated ${unsaturatedGain}`,
  );
  const foodAfter = farm.inventory.food + portOf(sol).inventory.food;
  assert.ok(
    foodAfter > foodBefore,
    `farm+port food surplus accumulates (${foodBefore} -> ${foodAfter})`,
  );
  assertMaterials(sim);
});

test("star at saturation equilibrium accumulates a farm food surplus (Task 9)", () => {
  // Task 9 regression: with the old 0.9 saturation asymptote, population
  // settles where food need (1.2 + pop*0.00025) equals farm output, leaving
  // zero surplus for port stocks and starving every garrison. The asymptote
  // is now 0.7 of carrying capacity, so a star parked exactly at the new
  // equilibrium (pop = 0.7 * capacity) stops growing and the farm surplus
  // (production - 1.2 - pop*0.00025 > 0) accumulates year after year.
  assert.equal(FOOD_SATURATION_FRACTION, 0.7);
  const sim = createSimulation();
  neutralizeMods(sim);
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  emptyStar(sim, sol);
  const farm = sol.facilities.find((f) => f.kind === "farm")!;
  farm.production = 22; // Sol's developed farm rate; all other production stays 0
  farm.inventory.food = 100000;
  sim.ledger.initial.food += 100000;
  sol.troops = 0;
  // Galaxy-depth Task 1 recalibration: effective capacity includes the farm
  // workforce factor, capped at x4 for pop >= 45000 (this fixture sits at
  // ~237k), so the parked equilibrium is 0.7 * (4x base capacity), not
  // 0.7 * base capacity.
  const baseCapacity = (farm.production * sol.habitability) / 0.00025;
  const capacity = baseCapacity * 4;
  sol.population = capacity * 0.7;
  // All food on the star: farm + port + inert lab + in-flight haulers, so
  // internal transfers cannot fake or hide accumulation.
  const surplus = () =>
    farm.inventory.food +
    portOf(sol).inventory.food +
    sol.facilities.find((f) => f.kind === "lab")!.inventory.food +
    sol.haulers.reduce((acc, h) => acc + h.cargo.food, 0);

  let prev = surplus();
  for (let i = 0; i < 4; i++) {
    tick(sim, 50);
    const now = surplus();
    assert.ok(now > prev, `food surplus strictly increases (${prev} -> ${now})`);
    prev = now;
  }
  assert.ok(
    sol.population <= capacity * 0.71,
    `population pinned at the 0.7 asymptote (${sol.population} vs capacity ${capacity})`,
  );
  assertMaterials(sim);
});

test("scaled mobilization equips over 3x the troops on identical stocks (15y horizon, 100kt equipment)", () => {
  assert.equal(MOBILIZATION_SUPPLY_HORIZON_YEARS, 15);
  assert.equal(TROOP_EQUIPMENT_METAL_PER_UNIT, 100);

  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 10;
  sol.troops = 0;
  const port = portOf(sol);
  for (const r of RESOURCES) {
    sim.ledger.consumed[r] += port.inventory[r];
    port.inventory[r] = 0;
  }
  // Stocks unchanged. Under the Task 2 scaled math (100 food / 25 fuel /
  // 50 metal upkeep) these equipped exactly 0.3 units. Task 8 leaner upkeep
  // (20 / 10 / 20) made metal the binding constraint; Task 9 upkeep
  // (5 / 5 / 20) leaves metal binding at the same value:
  // food 450/75=6.0, fuel 112.5/75=1.5, metal 255/(100+20*15)=0.6375.
  port.inventory.metal = 255;
  port.inventory.food = 450;
  port.inventory.fuel = 112.5;
  sim.ledger.initial.metal += 255;
  sim.ledger.initial.food += 450;
  sim.ledger.initial.fuel += 112.5;

  // The old math (200kt equipment, 50y horizon) equips only 0.09 on these stocks.
  const oldLimit = Math.min(450 / (100 * 50), 112.5 / (25 * 50), 255 / (200 + 50 * 50));
  near(oldLimit, 0.09, 1e-9);
  assert.ok(
    suppliedTroopLimit(sim, sol) >= 3 * oldLimit,
    `scaled supply limit ${suppliedTroopLimit(sim, sol)} must be >=3x the old ${oldLimit}`,
  );
  near(suppliedTroopLimit(sim, sol), 0.6375, 1e-9);
  assert.ok(equipTroops(sim, sol, 1).ok);
  near(sol.troops, 0.6375, 1e-9);
  assertMaterials(sim);
});

test("leaner troop upkeep scales the food-bound supply limit ~4x vs Task 8 math (Task 9)", () => {
  // Task 9: yearly upkeep per troop unit fell again, from Task 8's
  // 20 food / 10 fuel / 20 metal kt to 5 / 5 / 20 kt, so a food-bound port
  // equips ~4x more than the Task 8 math allowed.
  assert.equal(TROOP_FOOD_PER_YEAR, 5);
  assert.equal(TROOP_FUEL_PER_YEAR, 5);
  assert.equal(TROOP_METAL_PER_YEAR, 20);

  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 100;
  sol.troops = 0;
  const port = portOf(sol);
  for (const r of RESOURCES) {
    sim.ledger.consumed[r] += port.inventory[r];
    port.inventory[r] = 0;
  }
  // Food-bound fixture: 300 food supports 300/(5*15) = 4.0 troops now,
  // where the Task 8 20/yr upkeep allowed only 300/(20*15) = 1.0 (fuel
  // limit 1500/(5*15) = 20 and metal limit 4000/(100+20*15) = 10 sit well
  // clear of the food bound).
  port.inventory.food = 300;
  port.inventory.fuel = 1500;
  port.inventory.metal = 4000;
  sim.ledger.initial.food += 300;
  sim.ledger.initial.fuel += 1500;
  sim.ledger.initial.metal += 4000;

  const task8FoodBoundLimit = 300 / (20 * MOBILIZATION_SUPPLY_HORIZON_YEARS);
  near(task8FoodBoundLimit, 1.0, 1e-9);
  near(suppliedTroopLimit(sim, sol), 4.0, 1e-9);
  assert.ok(
    suppliedTroopLimit(sim, sol) >= 3.5 * task8FoodBoundLimit,
    `Task 9 limit ${suppliedTroopLimit(sim, sol)} must scale ~4x the Task 8 food-bound ${task8FoodBoundLimit}`,
  );
  assertMaterials(sim);
});

test("mobilization caps scale to 4% peace and 20% frontier war at militarization 1", () => {
  // Galaxy-depth Task 2 recalibration: peace 2% -> 4%, war 3%+mil*9% (cap
  // 12%) -> 5%+mil*15% (cap 20%); the formula MIN(MAX, BASE + mil*(MAX-BASE))
  // then yields 5% at mil 0 and 20% at mil 1 automatically.
  assert.equal(MOBILIZATION_PEACE_FRACTION, 0.04);
  assert.equal(MOBILIZATION_WAR_BASE_FRACTION, 0.05);
  assert.equal(MOBILIZATION_MAX_FRACTION, 0.2);
  // Galaxy-depth Task 2 recalibration: staging floor 2.01 -> 0.21 so small
  // late-game colonies can still embark invasion waves (plus crossing crew).
  assert.equal(MIN_STAGING_POPULATION, 0.21);
  assert.equal(HOME_DEFENCE_CAP_RESERVE_FRACTION, 0.25);
  assert.equal(MAX_INVASION_ORIGINS, 3);
  assert.equal(STALEMATE_QUIET_REVIEWS_REQUIRED, 50);

  const peace = createSimulation();
  neutralizeMods(peace);
  peace.nextAutonomy = Infinity;
  assert.equal(garrisonCapFraction(peace, peace.factions[0], peace.stars[0]), 0.04);

  const makeWar = (militarization: number, frontier: boolean) => {
    const sim = createSimulation();
    sim.nextAutonomy = Infinity;
    const sol = sim.stars[0];
    const rival = sim.stars[1];
    if (frontier) moveNearSol(sim, rival);
    else {
      rival.x = sol.x + 100;
      rival.y = sol.y;
    }
    assert.ok(intervene(sim, rival.id, "seed").ok);
    neutralizeMods(sim);
    const relation = relationFor(sim, 0, rival.owner)!;
    relation.status = "war";
    relation.sinceYear = sim.year;
    sim.factions[0].militarization = militarization;
    return { sim, sol };
  };

  const maxed = makeWar(1, true);
  near(garrisonCapFraction(maxed.sim, maxed.sim.factions[0], maxed.sol), 0.2, 1e-9);
  const base = makeWar(0, true);
  near(garrisonCapFraction(base.sim, base.sim.factions[0], base.sol), 0.05, 1e-9);
  // Rear world of a belligerent: a quarter of the way from peace to the war
  // cap (unchanged interpolation semantics, new endpoints).
  const rear = makeWar(1, false);
  near(garrisonCapFraction(rear.sim, rear.sim.factions[0], rear.sol), 0.04 + (0.2 - 0.04) * 0.25, 1e-9);
});

// --- Galaxy-depth Task 2: sustainable armies, multi-origin invasions, war turnover ---

test("sustainableTroopLimit is the exact min of food-surplus, fuel and metal inflow bounds", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  sol.population = 5000; // farm workforce factor exactly 1 + sqrt(5000/5000) = 2
  sol.facilities.find((f) => f.kind === "farm")!.production = 10;
  sol.facilities.find((f) => f.kind === "refinery")!.production = 20;
  // Sol habitability 0.96 and no completed techs: farm rate 10 * 0.96 * 2 = 19.2/yr.
  near(farmFoodRatePerYear(sim, sol), 19.2, 1e-9);
  near(civilianFoodNeedPerYear(sim, sol), 2.45, 1e-9); // 1.2 + 5000 * 0.00025
  const rates = refineryRatesPerYear(sim, sol);
  near(rates.ore, 20, 1e-9);
  near(rates.metal, 9, 1e-9); // 20 * 0.45
  near(rates.fuel, 3.8, 1e-9); // 20 * 0.19
  // Bounds: food (19.2 - 2.45) / 5 = 3.35, fuel 3.8 / 5 = 0.76, metal 9 / 20 = 0.45.
  near(sustainableTroopLimit(sim, sol), 0.45, 1e-9);
  // Terran-only tech gates mirror simulateWorld's complete() boosts.
  sim.research.completed.push("stellar-forges", "helium-breeding");
  near(refineryRatesPerYear(sim, sol).metal, 27, 1e-9); // 20 * 0.45 * 3
  near(refineryRatesPerYear(sim, sol).fuel, 7.6, 1e-9); // 20 * 0.19 * 2
  near(sustainableTroopLimit(sim, sol), 1.35, 1e-9); // metal 27 / 20 binds now
  sim.research.completed.push("closed-cycle");
  near(civilianFoodNeedPerYear(sim, sol), 2.45 * 0.7, 1e-9);
  // No farm / refinery, destroyed, or unowned stars sustain nobody.
  const bare = createSimulation();
  const bareSol = bare.stars[0];
  bareSol.facilities = bareSol.facilities.filter((f) => f.kind !== "farm");
  assert.equal(sustainableTroopLimit(bare, bareSol), 0, "no farm -> 0");
  const dead = createSimulation();
  dead.stars[0].destroyed = true;
  assert.equal(sustainableTroopLimit(dead, dead.stars[0]), 0, "destroyed -> 0");
  const unowned = createSimulation();
  unowned.stars[0].owner = -1;
  assert.equal(sustainableTroopLimit(unowned, unowned.stars[0]), 0, "unowned -> 0");
});

test("sustainableTroopLimit applies farmOutput modifiers and occupation unrest to farm food", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  neutralizeMods(sim);
  sol.population = 5000; // farm workforce factor exactly 2
  sol.facilities.find((f) => f.kind === "farm")!.production = 10;
  sol.facilities.find((f) => f.kind === "refinery")!.production = 1000;
  // Base food: 10 * 0.96 * 2 = 19.2/yr; (19.2 - 2.45) / 5 = 3.35 binds below
  // fuel 38 and metal 22.5.
  near(sustainableTroopLimit(sim, sol), 3.35, 1e-9);
  sim.factions[0].mods = {
    ...sim.factions[0].mods!,
    farmOutput: 1.5,
  };
  // Food: (19.2 * 1.5 - 2.45) / 5 = 5.27.
  near(sustainableTroopLimit(sim, sol), 5.27, 1e-9);
  sol.occupation = {
    by: 0,
    since: sim.year,
    resistance: 100,
    compliance: 0,
    policy: "harsh",
  };
  // occupationOutputFactor = 0.65: (19.2 * 1.5 * 0.65 - 2.45) / 5 = 3.254.
  near(sustainableTroopLimit(sim, sol), 3.254, 1e-9);
  delete sol.occupation;
  sim.factions[0].mods.farmOutput = 1;
  near(sustainableTroopLimit(sim, sol), 3.35, 1e-9);
});

test("planner burst decays toward sustainable, not starvation collapse, over 200y", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  sol.population = 1000;
  sol.troops = 0;
  for (const kind of ["mine", "farm", "refinery"] as const)
    sol.facilities.find((f) => f.kind === kind)!.production = 100;
  stockPort(sim, sol, { food: 20000, fuel: 20000, metal: 20000 });
  const sustainable = sustainableTroopLimit(sim, sol);
  // Metal inflow 100 * 0.45 = 45/yr binds: 45 / 20 = 2.25 (fuel 19/5, food surplus large).
  near(sustainable, 2.25, 1e-9);

  reviewWar(sim);
  const burst = sol.troops;
  assert.ok(burst > sustainable, `stockpile burst ${burst} exceeds sustainable ${sustainable}`);
  assert.ok(burst < 1000 * MOBILIZATION_PEACE_FRACTION, "burst stays under the peace cap");

  // Production (metal 45/yr) is far below burst upkeep (20/yr per troop), so
  // the garrison must decay toward the inflow-sustainable level; the planner
  // re-reviews every 2y inside tick and must not let it collapse to ~0.
  tick(sim, 200);
  assert.ok(
    sol.troops > 0.5 * sustainable,
    `troops ${sol.troops} collapsed below half of sustainable ${sustainable}`,
  );
  assert.ok(sol.troops < burst, "garrison decayed from the burst toward sustainable");
  assertMaterials(sim);
});

function makeMultiOriginWar(beachhead: boolean) {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const enemy = sim.stars[1];
  const mid = sim.stars[2];
  const nearPort = sim.stars[3];
  assert.ok(intervene(sim, enemy.id, "seed").ok);
  assert.ok(intervene(sim, mid.id, "seed").ok);
  assert.ok(intervene(sim, nearPort.id, "seed").ok);
  // Supply-convoy-test pattern: the seeded mid/near ports become Terran ports.
  mid.owner = 0;
  nearPort.owner = 0;
  Object.assign(sol, { x: -0.01, y: 0 });
  Object.assign(mid, { x: 0.01, y: 0 });
  Object.assign(nearPort, { x: 0.03, y: 0 });
  Object.assign(enemy, { x: 0.04, y: 0 });
  // The nearest port is tiny (pop 1: war cap 0.095 troops, budget under one
  // full 0.1 transport after its home-defence reserve); the others are larger.
  sol.population = 10;
  mid.population = 10;
  nearPort.population = 1;
  sol.troops = 0;
  mid.troops = 0;
  nearPort.troops = 0;
  for (const s of [sol, mid, nearPort]) stockPort(sim, s, { food: 100000, fuel: 100000, metal: 100000 });
  enemy.troops = 0;
  enemy.warships = 0;
  enemy.defense = 100;
  const relation = relationFor(sim, 0, enemy.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;
  if (beachhead) {
    enemy.invasion = {
      factionId: 0,
      troops: 0.05,
      supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
    };
    sim.ledger.initial.metal += 1000;
    sim.ledger.initial.fuel += 1000;
    sim.ledger.initial.food += 1000;
  }
  return { sim, sol, mid, nearPort, enemy, relation };
}

function assertMultiOriginDispatch(fixture: ReturnType<typeof makeMultiOriginWar>) {
  const { sim, nearPort, enemy } = fixture;
  reviewWar(sim);
  const transports = sim.ships.filter(
    (s) => s.kind === "troopTransport" && s.owner === 0 && s.destination === enemy.id,
  );
  const origins = new Set(transports.map((s) => s.origin));
  assert.ok(origins.size >= 2, `transports launched from >=2 origins, got ${[...origins]}`);
  assert.ok(origins.has(nearPort.id), "nearest origin launches");
  const troopsFrom = (originId: string) =>
    transports.filter((s) => s.origin === originId).reduce((n, s) => n + (s.troops ?? 0), 0);
  const nearTroops = troopsFrom(nearPort.id);
  assert.ok(nearTroops < TROOP_TRANSPORT_CAPACITY, `nearest port alone is insufficient (${nearTroops})`);
  const totalTroops = transports.reduce((n, s) => n + (s.troops ?? 0), 0);
  assert.ok(totalTroops > nearTroops + 0.3, `other origins add real lift (${totalTroops} total)`);
  const escorts = sim.ships.filter(
    (s) => s.kind === "warship" && s.owner === 0 && s.destination === enemy.id,
  );
  assert.ok(escorts.length >= 1, "defended target receives escorts");
  assert.deepEqual(
    new Set(escorts.map((s) => s.origin)),
    new Set([nearPort.id]),
    "escorts come only from the nearest origin",
  );
  assertMaterials(sim);
}

test("multi-origin invasion launches transports from several ports, escorts only from the nearest", () => {
  assertMultiOriginDispatch(makeMultiOriginWar(false));
});

test("beachhead reinforcement is also multi-origin, escorts only from the nearest port", () => {
  assertMultiOriginDispatch(makeMultiOriginWar(true));
});

// --- Task 10: escorts sized to the target's orbital strength ---

function makeEscortSizingWar() {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  // 0.5 light-years away: escorts and same-origin transports co-arrive.
  rival.x = sol.x + 0.01;
  rival.y = sol.y;
  assert.ok(intervene(sim, rival.id, "seed").ok);
  // A late-game style target: 3 stationed hulls (the planner cap) plus 125
  // defence points, but an empty port so it cannot rebuild or repair —
  // the invasion either breaks the blockade or it does not.
  rival.population = 10;
  rival.troops = 0.02;
  rival.warships = 3;
  rival.defense = 125;
  emptyStar(sim, rival);
  // Attacker origin: hulls already stationed, plus deep build stocks.
  sol.population = 100;
  sol.troops = 2;
  sol.warships = 8;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;
  return { sim, sol, rival, relation };
}

test("requiredEscortsForInvasion sizes escorts to hulls plus defence, capped and floored", () => {
  const { sim, rival } = makeEscortSizingWar();
  neutralizeMods(sim);
  // Equal tech factors (1.25): (3*100*1.25 + 125) / (100*1.25) = 4, + 1 buffer = 5.
  assert.equal(requiredEscortsForInvasion(sim, 0, rival), 5);
  // Terran kinetic fleets raise only the attacker's factor: 500 / 220 -> 3 + 1.
  sim.research.completed.push("kinetic-fleets");
  assert.equal(requiredEscortsForInvasion(sim, 0, rival), 4);
  sim.research.completed.length = 0;
  // Weak but capable target keeps today's minimum escort pair.
  rival.warships = 0;
  rival.defense = 11;
  assert.equal(requiredEscortsForInvasion(sim, 0, rival), 2);
  // An overwhelming target clamps at the hard maximum.
  rival.warships = 3;
  rival.defense = 10000;
  assert.equal(requiredEscortsForInvasion(sim, 0, rival), MAX_ESCORTS_PER_INVASION);
  assert.equal(MAX_ESCORTS_PER_INVASION, 12);
  // No blockade at all needs no escorts.
  rival.warships = 0;
  rival.defense = ORBITAL_BLOCKADE_THRESHOLD;
  assert.equal(requiredEscortsForInvasion(sim, 0, rival), 0);
});

test("invasion of a 3-hull, 125-defence target launches at least four escorts from the nearest origin", () => {
  const { sim, rival } = makeEscortSizingWar();
  const expected = requiredEscortsForInvasion(sim, 0, rival);
  assert.ok(expected >= 4, `formula requires ${expected} escorts`);
  reviewWar(sim);
  const escorts = sim.ships.filter(
    (s) => s.kind === "warship" && s.owner === 0 && s.destination === rival.id,
  );
  assert.ok(escorts.length >= 4, `launched ${escorts.length} escorts, expected >= 4`);
  assert.equal(escorts.length, expected, "launched exactly the required escort count");
  assert.deepEqual(new Set(escorts.map((s) => s.origin)), new Set([sim.stars[0].id]));
  assertMaterials(sim);
});

test("escorts suppress a strong target, transports land, and the world is captured within 100 years", () => {
  const { sim, rival } = makeEscortSizingWar();
  const defenderId = rival.owner;
  reviewWar(sim);
  let sawSuppression = false;
  let sawInvasion = false;
  // Sample every 0.1 year: a landing and the capture it causes can fall
  // inside a single 1-year tick, which would hide the invasion itself.
  for (let step = 0; step < 1000 && rival.owner === defenderId; step++) {
    tick(sim, 0.1);
    if (stationedHulls(rival) === 0 && rival.defense <= ORBITAL_BLOCKADE_THRESHOLD)
      sawSuppression = true;
    if (rival.invasion) sawInvasion = true;
  }
  assert.ok(sawSuppression, "escorts suppressed hulls and defence to the blockade threshold");
  assert.ok(sawInvasion, "at least one transport landed after suppression");
  assert.equal(rival.owner, 0, "target captured within 100 years");
  assertMaterials(sim);
});

test("huge-population origin with a tiny sustainable garrison can still embark transports", () => {
  const { sim, sol, rival } = makeEscortSizingWar();
  rival.warships = 0; // defence 125 remains: escorts still required
  // Late-game shape (measured at year 13000, seed 7): population in the
  // ten-thousands makes the garrison cap — and 25% of it, the home-defence
  // reserve — orders of magnitude larger than the inflow-sustainable
  // garrison. Without clamping the reserve to the troops actually present,
  // the invasion budget is zero forever and no transport ever launches.
  emptyStar(sim, sol);
  sol.population = 10000;
  sol.troops = 0.4;
  sol.warships = 0;
  stockPort(sim, sol, { food: 2000, fuel: 2000, metal: 2000 });
  reviewWar(sim);
  const transports = sim.ships.filter(
    (s) => s.kind === "troopTransport" && s.owner === 0 && s.destination === rival.id && s.origin === sol.id,
  );
  assert.ok(transports.length >= 1, "transport launched from the huge-population origin");
  assertMaterials(sim);
});

test("weak undefended target still launches no escorts", () => {
  const { sim, rival } = makeEscortSizingWar();
  rival.warships = 0;
  rival.defense = 0;
  reviewWar(sim);
  const escorts = sim.ships.filter(
    (s) => s.kind === "warship" && s.owner === 0 && s.destination === rival.id,
  );
  assert.equal(escorts.length, 0);
  const transports = sim.ships.filter(
    (s) => s.kind === "troopTransport" && s.owner === 0 && s.destination === rival.id,
  );
  assert.ok(transports.length >= 1, "transports still launch against a weak target");
  assertMaterials(sim);
});

function makeQuietWar() {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "war";
  // Calendar-young war: isolates the stalemate quiet-review path from homefront
  // war-wear armistices (calendar age < 8y); sim.year is static in these loops.
  relation.sinceYear = sim.year;
  relation.battles = 7;
  relation.battlesAtReview = 7;
  relation.quietReviews = 0;
  relation.grievance = 60;
  sol.population = 100;
  sol.troops = 1;
  rival.population = 150;
  rival.troops = 1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  stockPort(sim, rival, { food: 100000, fuel: 100000, metal: 100000 });
  return { sim, sol, rival, relation };
}

test("stalemate armistice fires after 50 quiet reviews (100y) with grievance retained and reignition possible", () => {
  const { sim, sol, rival, relation } = makeQuietWar();
  assert.equal(relation.quietReviews, 0);
  for (let i = 0; i < STALEMATE_QUIET_REVIEWS_REQUIRED - 1; i++) reviewWar(sim);
  assert.equal(relation.status, "war", "still at war one review short of the quiet threshold");
  assert.equal(relation.quietReviews, STALEMATE_QUIET_REVIEWS_REQUIRED - 1);
  reviewWar(sim);
  assert.equal(relation.status, "truce", "quiet stalemate ends the war");
  assert.equal(relation.quietReviews, 0, "truce resets the quiet counter");
  near(relation.grievance, 60, 1e-9, "grievance retained through the stalemate armistice");
  assert.equal(relation.pressure, 0, "truce clears pressure");

  // Reignition still works once the armistice has aged past its term.
  sol.troops = 1;
  rival.troops = 1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  stockPort(sim, rival, { food: 100000, fuel: 100000, metal: 100000 });
  sim.factions[0].militarization = 0.8;
  relation.pressure = 8;
  relation.sinceYear = sim.year - EXHAUSTION_TRUCE_YEARS;
  reviewWar(sim);
  assert.equal(relation.status, "war", "grievance reignites war after the stalemate armistice");
  assertMaterials(sim);
});

test("an orbital battle resets the stalemate quiet counter", () => {
  const { sim, rival, relation } = makeQuietWar();
  relation.battles = 3;
  relation.battlesAtReview = 3;
  for (let i = 0; i < 10; i++) reviewWar(sim);
  assert.equal(relation.quietReviews, 10);
  resolveOrbitalBattle(sim, rival, 0, 1);
  assert.equal(relation.battles, 4, "orbital battle counted");
  reviewWar(sim);
  assert.equal(relation.quietReviews, 0, "new battle resets quiet reviews");
  assert.equal(relation.battlesAtReview, 4);
  assert.equal(relation.status, "war");
  for (let i = 0; i < STALEMATE_QUIET_REVIEWS_REQUIRED - 1; i++) reviewWar(sim);
  assert.equal(relation.status, "war", "reset delays the armistice by a full quiet period");
  reviewWar(sim);
  assert.equal(relation.status, "truce");
});

test("a capture resets the stalemate quiet counter; ground battle alone does not", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;
  const relation = relationFor(sim, 0, invaderId)!;
  relation.status = "war";
  relation.battles = 5;
  relation.battlesAtReview = 5;
  relation.quietReviews = 20;
  sol.population = 10;
  sol.troops = 0.01;
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 100000, fuel: 100000, food: 100000, science: 0 },
  };
  sim.ledger.initial.metal += 100000;
  sim.ledger.initial.fuel += 100000;
  sim.ledger.initial.food += 100000;

  // A short, non-collapsing ground battle does not touch the quiet counter:
  // only orbital battles (the battles counter) and captures reset it.
  resolveGroundBattle(sim, sol, 0.1);
  assert.equal(sol.owner, 0, "no capture yet");
  assert.equal(relation.quietReviews, 20, "ground battle alone leaves quietReviews alone");

  resolveGroundBattle(sim, sol, 1);
  assert.equal(sol.owner, invaderId, "garrison collapsed and the world was captured");
  assert.equal(relation.quietReviews, 0, "capture resets quiet reviews");
  assert.equal(relation.battlesAtReview, relation.battles, "capture re-snapshots the battle count");
  assertMaterials(sim);
});

test("stalemate fields migrate with safe defaults and sanitized battle counts", () => {
  const sim = createSimulation();
  assert.ok(intervene(sim, sim.stars[1].id, "seed").ok);
  const relation = relationFor(sim, 0, sim.stars[1].owner)!;
  assert.equal(relation.quietReviews, 0, "new relations start at zero quiet reviews");
  assert.equal(relation.battlesAtReview, 0, "new relations start with a zero battle snapshot");

  const legacy = JSON.parse(saveSimulation(sim));
  for (const rel of legacy.relations) {
    delete rel.quietReviews;
    delete rel.battlesAtReview;
  }
  // Negative battles sanitize to 0 and the snapshot clamps into [0, battles].
  legacy.relations.find((r: { factions: number[] }) => r.factions.join("-") === "0-1").battles = -4;
  const loaded = loadSimulation(JSON.stringify(legacy))!;
  assert.ok(loaded);
  const migrated = relationFor(loaded, 0, 1)!;
  assert.equal(migrated.battles, 0);
  assert.equal(migrated.quietReviews, 0);
  assert.equal(migrated.battlesAtReview, 0);

  const legacy2 = JSON.parse(saveSimulation(sim));
  const rel2 = legacy2.relations.find((r: { factions: number[] }) => r.factions.join("-") === "0-1");
  rel2.battles = 12;
  rel2.battlesAtReview = 999;
  rel2.quietReviews = -7;
  const loaded2 = loadSimulation(JSON.stringify(legacy2))!;
  const migrated2 = relationFor(loaded2, 0, 1)!;
  assert.equal(migrated2.battles, 12);
  assert.equal(migrated2.quietReviews, 0, "negative quietReviews sanitize to 0");
  assert.equal(migrated2.battlesAtReview, 12, "snapshot clamps down to battles");
});

test("the war planner leaves colony-ship supplies in the port when mobilizing", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  sol.population = 100;
  sol.troops = 0;
  const port = portOf(sol);
  for (const r of RESOURCES) {
    sim.ledger.consumed[r] += port.inventory[r];
    port.inventory[r] = 0;
  }
  // Colony floors (metal 220 / fuel 100 / food 140) plus exactly 0.5 units of
  // scaled supply above them. Task 9 upkeep (5 food / 5 fuel / 20 metal per
  // year over the 15y horizon) loosens the food/fuel bounds on these stocks
  // to (290-140)/75=2.0 and (175-100)/75=1.0, but the metal bound
  // (420-220)/(100+20*15)=0.5 still binds, so the planner still equips
  // exactly 0.5 (Task 8's 20/10/20 math bound food/fuel/metal at
  // 0.5/0.5/0.5 on the same stocks).
  port.inventory.food = 290;
  port.inventory.fuel = 175;
  port.inventory.metal = 420;
  sim.ledger.initial.food += 290;
  sim.ledger.initial.fuel += 175;
  sim.ledger.initial.metal += 420;
  // Direct equipping (no planner reserve) would raise ~0.967 on these stocks.
  assert.ok(suppliedTroopLimit(sim, sol) > 0.5);

  reviewWar(sim);

  // The planner equips only from the surplus above the colony floors, so the
  // port can still launch a colony ship afterwards. Without this guard the
  // 15-year horizon equilibrium (troops burn ~1/15 of stocks per year) would
  // pin the stockpile equilibrium below the fuel floor and stall expansion.
  near(sol.troops, 0.5, 1e-9);
  assert.ok(port.inventory.metal >= 220, `metal reserve kept: ${port.inventory.metal}`);
  assert.ok(port.inventory.fuel >= 100, `fuel reserve kept: ${port.inventory.fuel}`);
  assert.ok(port.inventory.food >= 140, `food reserve kept: ${port.inventory.food}`);
  assertMaterials(sim);
});

const COLONY_FLOORS = { food: 140, fuel: 100, metal: 220 };

test("reserveFlooredAdditionalTroops deducts the existing garrison's horizon upkeep", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 100;
  sol.troops = 0.4;
  const port = portOf(sol);
  for (const r of RESOURCES) {
    sim.ledger.consumed[r] += port.inventory[r];
    port.inventory[r] = 0;
  }
  // Total bound 0.9 troops (existing 0.4 + additional 0.5) over the floors.
  // Task 9 upkeep (5/5/20 over 15y) loosens the food/fuel bounds on these
  // stocks — food (410-140-0.4*75)/75=3.2 additional, fuel
  // (235-100-0.4*75)/75=1.4 — but the metal bound
  // (540-220-0.4*300)/(100+20*15)=0.5 still binds exactly as under Task 8's
  // 20/10/20 math (food 140+0.9*300, fuel 100+0.9*150, metal
  // 220+0.4*300+0.5*400).
  port.inventory.food = 410;
  port.inventory.fuel = 235;
  port.inventory.metal = 540;
  sim.ledger.initial.food += 410;
  sim.ledger.initial.fuel += 235;
  sim.ledger.initial.metal += 540;

  near(reserveFlooredAdditionalTroops(sim, sol, COLONY_FLOORS), 0.5, 1e-9);

  // Below the metal floor nothing additional is affordable.
  port.inventory.metal = 100;
  assert.equal(reserveFlooredAdditionalTroops(sim, sol, COLONY_FLOORS), 0);
});

test("repeated planner reviews never equip past the floor-adjusted total bound", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  emptyStar(sim, sol);
  sol.population = 100;
  sol.troops = 0.3;
  const port = portOf(sol);
  // Stocks formerly sized for a 0.8 total bound under the old 100/25/50
  // upkeep (food 140+0.8*1500, fuel 100+0.8*375, metal 220+0.3*750+0.5*850).
  // Task 8 leaner upkeep (20/10/20) raises the initial bound to 1.7; the
  // assertions below are bound-relative, so the fixture is unchanged.
  // Task 9 (5/5/20) loosens only the food/fuel bounds further — the metal
  // bound that sets the initial 1.7 total is unchanged, so this still holds.
  port.inventory.food = 1340;
  port.inventory.fuel = 400;
  port.inventory.metal = 870;
  sim.ledger.initial.food += 1340;
  sim.ledger.initial.fuel += 400;
  sim.ledger.initial.metal += 870;

  let sawZeroAdditional = false;
  // Galaxy-depth Task 2 recalibration: with zero production sustainable is 0,
  // so the sustainable surge caps the first equip at 25% of supplied (~0.49
  // total, was ~1.7) and stocks drain far slower — the loop horizon extends
  // 24y -> 200y for the floor guard to bind. The bound assertions are unchanged.
  for (let i = 0; i < 100; i++) {
    const boundBefore = sol.troops + reserveFlooredAdditionalTroops(sim, sol, COLONY_FLOORS);
    if (reserveFlooredAdditionalTroops(sim, sol, COLONY_FLOORS) === 0) sawZeroAdditional = true;
    const troopsBefore = sol.troops;
    reviewWar(sim);
    // Equipping never crosses the floors: total troops after the review stay
    // within the floor-adjusted total bound computed before it. (Upkeep
    // during the tick below may itself draw stocks under the floors once
    // production is zero — that is starvation, not equipping.)
    assert.ok(
      sol.troops <= boundBefore + 1e-9,
      `review ${i}: troops ${sol.troops} exceed floor-adjusted bound ${boundBefore}`,
    );
    if (sawZeroAdditional && i > 0) assert.ok(sol.troops <= troopsBefore + 1e-12, "no equipping once the guard binds");
    tick(sim, 2);
  }
  assert.ok(sawZeroAdditional, "guard binds once upkeep draws stocks to the floors");
  assert.ok(sol.troops < 0.8, "starved garrison shrinks below the initial bound with zero production");
  assertMaterials(sim);
});

test("an invaded port equips defenders even at or below colony floors", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  sol.population = 100;
  sol.troops = 0;
  const port = portOf(sol);
  for (const r of RESOURCES) {
    sim.ledger.consumed[r] += port.inventory[r];
    port.inventory[r] = 0;
  }
  // Every stock below its colony floor (food 140 / fuel 100 / metal 220), so
  // the guarded planner increment is zero. The bare supply limit was the
  // food-bound 100/(20*15) = 0.333 at Task 8 leaner upkeep; Task 9's
  // 5 food / 5 fuel upkeep loosens food to 100/75 = 1.333 and fuel to
  // 50/75 = 0.667, so the metal bound 150/(100+20*15) = 0.375 now binds.
  port.inventory.food = 100;
  port.inventory.fuel = 50;
  port.inventory.metal = 150;
  sim.ledger.initial.food += 100;
  sim.ledger.initial.fuel += 50;
  sim.ledger.initial.metal += 150;
  sol.invasion = { factionId: rival.owner, troops: 0.05, supplies: emptyCargo() };

  reviewWar(sim);

  // Fix round 1: defence equipping is exempt from the colony-floor guard.
  // Task 9: the binding constraint on this fixture is now metal, not food.
  assert.ok(sol.troops > 0, "invaded port equips defenders despite below-floor stocks");
  near(
    sol.troops,
    150 /
      (TROOP_EQUIPMENT_METAL_PER_UNIT +
        TROOP_METAL_PER_YEAR * MOBILIZATION_SUPPLY_HORIZON_YEARS),
    1e-9,
  );
  assertMaterials(sim);
});

test("expansion resumes when production is below garrison upkeep (ticked colony regression)", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const neutral = sim.stars.find((s) => s.owner < 0)!;
  moveNearSol(sim, neutral);
  emptyStar(sim, sol);
  sol.population = 50;
  sol.troops = 0.3;
  // Deliberately lean production: farm/mine/refinery at 30 (Sol richness
  // ~0.66, habitability ~0.96 => ~19 ore/yr refined), below the initial
  // garrison's upkeep draw at the old rates (food 30/yr at 0.3); Task 8
  // leaner upkeep drew food 6/yr, fuel 3/yr, metal 6/yr at 0.3, and Task 9
  // draws food 1.5/yr, fuel 1.5/yr, metal 6/yr at 0.3, so stocks still
  // ratchet up to the floors, sooner still.
  sol.facilities.find((f) => f.kind === "farm")!.production = 30;
  sol.facilities.find((f) => f.kind === "mine")!.production = 30;
  sol.facilities.find((f) => f.kind === "refinery")!.production = 30;
  const port = portOf(sol);
  // Start below every colony floor (140/100/220): no launch is possible until
  // the starved garrison shrinks to what production sustains and stocks
  // re-accumulate above the floors.
  port.inventory.food = 100;
  port.inventory.fuel = 60;
  port.inventory.metal = 180;
  sim.ledger.initial.food += 100;
  sim.ledger.initial.fuel += 60;
  sim.ledger.initial.metal += 180;

  let launched = false;
  for (let t = 0; t <= 120 && !launched; t += 2) {
    reviewWar(sim);
    tick(sim, 2);
    launched = dispatchShip(sim, sol.id, neutral.id, "colony").ok;
  }

  // Measured bound: dispatch succeeds at ~72y on this fixture (fuel is the
  // last floor to cross); the stated bound is 120y of 2y reviews.
  assert.ok(launched, "colony dispatch succeeds within 120y once upkeep falls to production");
  assertMaterials(sim);
});

test("the invasion planner never embarks a settlement below colony-viable population", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;
  // A tiny colony garrison: embarking waves would drain it under the staging
  // floor (Galaxy-depth Task 2 lowered it 2.01 -> 0.21; this port sits at 0.2).
  sol.population = 0.2;
  sol.troops = 0.05;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  rival.defense = 0;
  reviewWar(sim);
  assert.equal(
    sim.ships.filter((s) => s.kind === "troopTransport" && s.origin === sol.id).length,
    0,
    "no invasion waves leave a sub-viable staging port",
  );
  near(sol.population, 0.2, 0);
});

test("reviewWar runs from tick every two years independently of autonomy", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  assert.equal(sim.nextWarReview, sim.year + 2);
  const sol = sim.stars[0];
  sol.population = 100;
  sol.troops = 0;
  stockPort(sim, sol, { food: 1000000, fuel: 1000000, metal: 1000000 });
  tick(sim, 2);
  near(sim.year, 2202, 1e-9);
  assert.ok(sol.troops > 0, "the two-year war review mobilized inside tick");
  assert.ok(sim.nextWarReview > sim.year);
  assertMaterials(sim);
});

test("freighters may supply a friendly beachhead but no other enemy world", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;

  // No beachhead yet: an enemy freighter is refused at dispatch.
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  const shipsBefore = sim.ships.length;
  assert.equal(dispatchShip(sim, sol.id, rival.id, "freighter").ok, false);
  assert.equal(sim.ships.length, shipsBefore);

  emptyStar(sim, rival);
  rival.population = 10;
  rival.troops = 0.05;
  rival.defense = 0;
  rival.warships = 0;
  stockPort(sim, rival, { food: 10000, fuel: 10000, metal: 10000 });
  rival.invasion = {
    factionId: 0,
    troops: 0.05,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;
  const suppliesBefore = { ...rival.invasion.supplies };

  assert.ok(dispatchShip(sim, sol.id, rival.id, "freighter").ok, "beachhead supply dispatch");
  const ship = sim.ships.at(-1)!;
  const cargo = { ...ship.cargo };
  ship.totalYears = 0.1;
  tick(sim, 0.1);

  assert.equal(sim.ships.includes(ship), false, "freighter delivered to the beachhead");
  assert.equal(rival.invasion?.factionId, 0);
  // One 0.1y ground-battle upkeep step is drawn, then the freighter cargo lands in invasion supplies.
  near(rival.invasion!.supplies.food, suppliesBefore.food - 0.05 * TROOP_FOOD_PER_YEAR * 0.1 + cargo.food, 1e-6);
  near(rival.invasion!.supplies.fuel, suppliesBefore.fuel - 0.05 * TROOP_FUEL_PER_YEAR * 0.1 + cargo.fuel, 1e-6);
  near(rival.invasion!.supplies.metal, suppliesBefore.metal - 0.05 * TROOP_METAL_PER_YEAR * 0.1 + cargo.metal, 1e-6);
  assertMaterials(sim);
});

test("a blockaded beachhead freighter diverts home with its cargo preserved", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;
  emptyStar(sim, rival);
  rival.population = 10;
  rival.troops = 0.05;
  rival.defense = 50;
  rival.warships = 1;
  stockPort(sim, rival, { food: 10000, fuel: 10000, metal: 10000 });
  rival.invasion = {
    factionId: 0,
    troops: 0.05,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });

  assert.ok(dispatchShip(sim, sol.id, rival.id, "freighter").ok);
  const ship = sim.ships.at(-1)!;
  const cargo = { ...ship.cargo };
  ship.totalYears = 0.1;
  tick(sim, 0.1);

  assert.ok(sim.ships.includes(ship), "blockaded freighter turns for home");
  assert.equal(ship.destination, sol.id);
  assert.deepEqual(ship.cargo, cargo);
  assertMaterials(sim);
});

test("reviewWar sends supply freighters to front ports and friendly beachheads", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const front = sim.stars[2];
  const enemy = sim.stars[1];
  assert.ok(intervene(sim, enemy.id, "seed").ok);
  assert.ok(intervene(sim, front.id, "seed").ok);
  // Reassign the second seeded port to the Terrans: a front port between Sol and the enemy.
  front.owner = 0;
  assert.ok(front.facilities.find((f) => f.kind === "port"), "fixture front port exists");
  Object.assign(sol, { x: 0, y: 0 });
  Object.assign(front, { x: 0.02, y: 0 });
  Object.assign(enemy, { x: 0.04, y: 0 });
  front.population = 5;
  front.troops = 0;
  const frontPort = portOf(front);
  for (const r of RESOURCES) {
    sim.ledger.consumed[r] += frontPort.inventory[r];
    frontPort.inventory[r] = 0;
  }
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  sim.factions[0].militarization = 0.3;
  const relation = relationFor(sim, 0, enemy.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;

  reviewWar(sim);
  assert.ok(
    sim.ships.some((s) => s.kind === "freighter" && s.owner === 0 && s.destination === front.id),
    "surplus rear port sends a freighter to the needy front port",
  );
  assertMaterials(sim);
});

test("capture adds grievance to the victim and militarization rises in battle", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = sim.factions.length - 1;
  const relation = relationFor(sim, 0, invaderId)!;
  relation.status = "war";
  const victimMilBefore = sim.factions[0].militarization;
  const invaderMilBefore = sim.factions[invaderId].militarization;

  sol.population = 10;
  sol.troops = 0.01;
  sol.invasion = {
    factionId: invaderId,
    troops: 0.1,
    supplies: { ore: 0, metal: 100000, fuel: 100000, food: 100000, science: 0 },
  };
  sim.ledger.initial.metal += 100000;
  sim.ledger.initial.fuel += 100000;
  sim.ledger.initial.food += 100000;

  resolveGroundBattle(sim, sol, 1);

  assert.equal(sol.owner, invaderId);
  near(relation.grievance, GRIEVANCE_PER_CAPTURE, 1e-9);
  assert.ok(
    sim.factions[invaderId].militarization >= invaderMilBefore + MILITARIZATION_PER_CAPTURE + MILITARIZATION_PER_GROUND_BATTLE_YEAR - 1e-12,
    "capturer militarizes from the ground battle and the capture",
  );
  assert.ok(
    sim.factions[0].militarization >= victimMilBefore + MILITARIZATION_PER_GROUND_BATTLE_YEAR - 1e-12,
    "defender militarizes from taking battle losses",
  );

  // Orbital battles ratchet both belligerents too (one call, one increment each).
  const orbital = createSimulation();
  const target = orbital.stars[1];
  assert.ok(intervene(orbital, target.id, "seed").ok);
  const attackerBefore = orbital.factions[0].militarization;
  const defenderBefore = orbital.factions[target.owner].militarization;
  resolveOrbitalBattle(orbital, target, 0, 1);
  near(orbital.factions[0].militarization, Math.min(1, attackerBefore + MILITARIZATION_PER_ORBITAL_BATTLE), 1e-12);
  near(orbital.factions[target.owner].militarization, Math.min(1, defenderBefore + MILITARIZATION_PER_ORBITAL_BATTLE), 1e-12);
});

function drainFaction(sim: Simulation, factionId: number) {
  for (const star of sim.stars) {
    if (star.owner !== factionId) continue;
    star.troops = 0;
    star.warships = 0;
    star.population = 0.01;
    emptyStar(sim, star);
  }
  for (const ship of sim.ships.filter((s) => s.owner === factionId)) {
    for (const r of RESOURCES) sim.ledger.consumed[r] += ship.cargo[r];
    sim.troopsLost += Math.max(0, (ship.troops ?? 0));
  }
  sim.ships = sim.ships.filter((s) => s.owner !== factionId);
}

test("war has no timer truce: exhaustion alone ends it and grievance can reignite it", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const enemyId = rival.owner;
  const relation = relationFor(sim, 0, enemyId)!;
  relation.status = "war";
  relation.sinceYear = sim.year - 100;
  relation.battles = 10;
  relation.grievance = 60;
  sol.population = 100;
  sol.troops = 1;
  rival.population = 150;
  rival.troops = 1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  stockPort(sim, rival, { food: 100000, fuel: 100000, metal: 100000 });

  // A 100-year-old war with 10 battles does not end on a timer while both sides can fight.
  reviewWar(sim);
  assert.equal(relation.status, "war");
  sim.nextAutonomy = sim.year;
  tick(sim, 0.1);
  assert.equal(relation.status, "war", "diplomacy review imposes no timed truce");
  assert.ok(fieldableForce(sim, 0).canField);
  assert.ok(fieldableForce(sim, enemyId).canField);

  // Drain one side completely: repeated reviews with no fieldable force force an armistice.
  drainFaction(sim, enemyId);
  for (let i = 0; i < 3; i++) reviewWar(sim);
  assert.equal(relation.status, "truce");
  assert.equal(relation.pressure, 0, "truce clears pressure, as before");
  near(relation.grievance, 60, 1e-9, "grievance is retained through the truce");

  // Rebuild the drained side, let the truce age out, and grievance reignites the war.
  rival.population = 150;
  rival.troops = 1;
  stockPort(sim, rival, { food: 100000, fuel: 100000, metal: 100000 });
  sol.troops = 1;
  sim.factions[0].militarization = 0.8;
  relation.pressure = 8;
  relation.sinceYear = sim.year - EXHAUSTION_TRUCE_YEARS;
  reviewWar(sim);
  assert.equal(relation.status, "war", "grievance + pressure + militarization + force reignites war");
  assertMaterials(sim);
});

test("an epsilon rebuild path below FIELDABLE_MIN_TROOPS does not count as fieldable", () => {
  // (a) Epsilon supplies, plenty of civilians: the supply bound is below the minimum.
  const epsilon = createSimulation();
  const epsilonSol = epsilon.stars[0];
  emptyStar(epsilon, epsilonSol);
  epsilonSol.population = 10;
  epsilonSol.troops = 0;
  epsilonSol.warships = 0;
  stockPort(epsilon, epsilonSol, { food: 1, fuel: 1, metal: 1 });
  assert.ok(suppliedTroopLimit(epsilon, epsilonSol) > 0, "supplies can equip an epsilon force");
  assert.ok(suppliedTroopLimit(epsilon, epsilonSol) < FIELDABLE_MIN_TROOPS);
  assert.equal(fieldableForce(epsilon, 0).canField, false);

  // (b) Adequate supplies (but below a hull's cost), civilians almost all reserved:
  // the civilian bound is below the minimum, so the joint bound fails too.
  const civilianBound = createSimulation();
  const boundSol = civilianBound.stars[0];
  emptyStar(civilianBound, boundSol);
  boundSol.population = TROOP_CIVILIAN_RESERVE + FIELDABLE_MIN_TROOPS / 2;
  boundSol.troops = 0;
  boundSol.warships = 0;
  stockPort(civilianBound, boundSol, { food: 100, fuel: 100, metal: 100 });
  assert.ok(suppliedTroopLimit(civilianBound, boundSol) >= FIELDABLE_MIN_TROOPS, "supplies alone would suffice");
  assert.equal(fieldableForce(civilianBound, 0).canField, false);

  // (c) The same stocks with a real civilian pool: genuinely equip-able, hence fieldable.
  const equipable = createSimulation();
  const readySol = equipable.stars[0];
  emptyStar(equipable, readySol);
  readySol.population = 10;
  readySol.troops = 0;
  readySol.warships = 0;
  stockPort(equipable, readySol, { food: 100, fuel: 100, metal: 100 });
  assert.ok(suppliedTroopLimit(equipable, readySol) >= FIELDABLE_MIN_TROOPS);
  assert.equal(fieldableForce(equipable, 0).canField, true);

  // And the exhaustion path actually fires against the epsilon side: repeated
  // reviews with no fieldable force on one side produce the armistice.
  const war = createSimulation();
  war.nextAutonomy = Infinity;
  const warSol = war.stars[0];
  const rival = war.stars[1];
  moveNearSol(war, rival);
  assert.ok(intervene(war, rival.id, "seed").ok);
  const relation = relationFor(war, 0, rival.owner)!;
  relation.status = "war";
  relation.sinceYear = war.year;
  warSol.population = 100;
  warSol.troops = 1;
  stockPort(war, warSol, { food: 100000, fuel: 100000, metal: 100000 });
  emptyStar(war, rival);
  rival.population = TROOP_CIVILIAN_RESERVE + FIELDABLE_MIN_TROOPS / 2;
  rival.troops = 0;
  rival.warships = 0;
  stockPort(war, rival, { food: 1, fuel: 1, metal: 1 });
  assert.equal(fieldableForce(war, rival.owner).canField, false);
  for (let i = 0; i < 3; i++) reviewWar(war);
  assert.equal(relation.status, "truce", "epsilon rebuild path cannot avert exhaustion");
  assertMaterials(war);
});

test("grievance decays only in truce or accord, one step per war review", () => {
  const sim = createSimulation();
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "accord";
  relation.sinceYear = sim.year - 20;
  relation.grievance = 10;
  reviewWar(sim);
  near(relation.grievance, 9);
});

test("militarization defaults follow disposition and migrate into older saves", () => {
  const sim = createSimulation(7);
  assert.equal(sim.factions[0].militarization, dispositionMilitarizationFloor("Expansionist"));
  assert.equal(sim.nextWarReview, sim.year + 2);
  assert.ok(intervene(sim, sim.stars[1].id, "seed").ok);
  const seeded = sim.factions[1];
  assert.equal(seeded.militarization, dispositionMilitarizationFloor(seeded.disposition));

  const legacy = JSON.parse(saveSimulation(sim));
  for (const faction of legacy.factions) delete faction.militarization;
  for (const relation of legacy.relations) {
    delete relation.grievance;
    delete relation.stalemateReviews;
  }
  delete legacy.nextWarReview;
  const loaded = loadSimulation(JSON.stringify(legacy))!;
  assert.ok(loaded);
  assert.equal(loaded.factions[0].militarization, dispositionMilitarizationFloor("Expansionist"));
  assert.equal(loaded.factions[1].militarization, dispositionMilitarizationFloor(loaded.factions[1].disposition));
  for (const relation of loaded.relations) {
    assert.equal(relation.grievance, 0);
    assert.equal(relation.stalemateReviews, 0);
  }
  assert.equal(loaded.nextWarReview, loaded.year + 2);
  // Reserve floors used by the fleet planner are named and positive.
  assert.ok(WARSHIP_BUILD_METAL_RESERVE > 0);
  assert.ok(WARSHIP_BUILD_FUEL_RESERVE > 0);
});

// --- Task 5: frontline pairs, war totals, chronicled counts ---

test("frontlinePairs returns deduped war pairs between neighbouring opposing systems", () => {
  const sim = createSimulation();
  const a = sim.stars[1];
  const b = sim.stars[2];
  assert.ok(intervene(sim, a.id, "seed").ok);
  assert.ok(intervene(sim, b.id, "seed").ok);
  // Park A and B alone at the origin; every other system sits far away, so
  // each is unambiguously in the other's nearest neighbourhood.
  sim.stars.forEach((s, i) => {
    if (s !== a && s !== b) {
      s.x = 100 + i * 10;
      s.y = 100;
    }
  });
  a.x = 0;
  a.y = 0;
  b.x = 0.001;
  b.y = 0;
  const relation = relationFor(sim, a.owner, b.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;

  const pairs = frontlinePairs(sim);
  assert.equal(pairs.length, 1, "one deduped front between the neighbours");
  assert.deepEqual(new Set(pairs[0].map((s) => s.id)), new Set([a.id, b.id]));
  assert.ok(pairs[0][0].owner !== pairs[0][1].owner);

  relation.status = "truce";
  assert.equal(frontlinePairs(sim).length, 0, "no front without war");

  relation.status = "war";
  b.destroyed = true;
  assert.equal(frontlinePairs(sim).length, 0, "destroyed systems have no front");
  b.destroyed = false;

  b.owner = a.owner;
  assert.equal(frontlinePairs(sim).length, 0, "same-owner neighbours are not a front");
  b.owner = -1;
  assert.equal(frontlinePairs(sim).length, 0, "unclaimed systems have no front");
});

test("factionMilitaryTotals counts garrison, invasion, embarked troops and hulls in one pass", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const { sol, rival } = launchEnemyTransport(sim, 0.1); // 0.1 troops now aboard ship
  sol.troops = 0.06;
  sol.warships = 3;
  rival.invasion = { factionId: 0, troops: 0.04, supplies: emptyCargo() };

  const before = factionMilitaryTotals(sim, 0);
  near(before.garrisonTroops, 0.06);
  near(before.invasionTroops, 0.04);
  near(before.embarkedTroops, 0.1);
  near(before.totalTroops, 0.2);
  assert.equal(before.stationedWarships, 3);
  assert.equal(before.warshipsInFlight, 0);
  assert.equal(before.totalWarships, 3);

  // Dispatching a warship consumes a stationed hull and puts it in flight.
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  const after = factionMilitaryTotals(sim, 0);
  assert.equal(after.stationedWarships, 2);
  assert.equal(after.warshipsInFlight, 1);
  assert.equal(after.totalWarships, 3);

  // The rival's own ledger is clean: no garrison, no invasion of its own, no ships.
  const rivalTotals = factionMilitaryTotals(sim, rival.owner);
  near(rivalTotals.totalTroops, 0);
  assert.equal(rivalTotals.totalWarships, 0);

  // Unknown factions read as zero rather than throwing.
  near(factionMilitaryTotals(sim, 99).totalTroops, 0);
  assert.equal(factionMilitaryTotals(sim, 99).totalWarships, 0);
});

test("getStats reports troops under arms, warships and cumulative war losses", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const { sol, rival } = launchEnemyTransport(sim, 0.07); // 0.07 embarked aboard its ship
  sol.troops = 0.1;
  sol.warships = 2;
  rival.invasion = { factionId: 0, troops: 0.05, supplies: emptyCargo() };
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok); // stationed 2 -> 1, one in flight

  // A destroyed system's paper troops and hulls count for nobody.
  const dead = sim.stars[3];
  dead.destroyed = true;
  dead.troops = 9;
  dead.warships = 9;
  dead.invasion = { factionId: 0, troops: 9, supplies: emptyCargo() };

  sim.troopsLost = 1.5;
  sim.civilianWarDeaths = 0.25;

  const stats = getStats(sim);
  // troops = garrisons + invasion troops + troops aboard ships.
  near(stats.troops, 0.1 + 0.05 + 0.07);
  // warships = stationed hulls + warship ships in transit/returning.
  assert.equal(stats.warships, 2);
  near(stats.troopsLost, 1.5);
  near(stats.civilianWarDeaths, 0.25);
});

test("orbital battle logs carry the hull and defence-point losses", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  rival.defense = 50;
  rival.warships = 0;
  stockPort(sim, sol, { metal: 100000, fuel: 100000 });

  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  const ship = sim.ships.at(-1)!;
  ship.totalYears = 0.1;
  tick(sim, 0.1);

  const message = sim.events
    .map((e) => e.message)
    .find((m) => m.includes("suppressed the defences"));
  assert.ok(message, "the suppression must be chronicled");
  // The defenders repair for the 0.1y of the crossing tick before the battle,
  // so the destroyed points are the 50 + 0.5 repaired, rounded in the log.
  assert.match(message, /0 defender hulls and 5\d orbital-defence points destroyed/);
});

test("capturing a world logs the capture with its surviving garrison", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const invaderId = rival.owner;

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
  while (sol.owner !== invaderId && ticks < 2000) {
    tick(sim, 0.1);
    ticks++;
  }
  assert.equal(sol.owner, invaderId, "the weakened garrison must collapse");
  assert.ok(ticks > 1, "capture takes sustained fighting, not one tick");

  const message = sim.events
    .map((e) => e.message)
    .find((m) => m.includes(`captured ${sol.name}`));
  assert.ok(message, "the capture must be chronicled");
  assert.match(message, /now garrison the world/);
  assertMaterials(sim);
});

// --- Task 6: persistence proof, migration clamp, and cheap deferred minors ---

function stubLocalStorage(storage: Map<string, string>) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  return () => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  };
}

test("loadGame accepts a v5 payload instead of falling back to a fresh galaxy, and saveGame stamps v6", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const source = createSimulation(7);
    tick(source, 0.2);
    // A v5-shaped payload: outer and inner version 5, none of the war fields.
    const legacy = JSON.parse(saveSimulation(source));
    legacy.version = 5;
    for (const star of legacy.stars) {
      delete star.troops;
      delete star.warships;
      delete star.invasion;
    }
    for (const faction of legacy.factions) delete faction.militarization;
    for (const relation of legacy.relations ?? []) {
      delete relation.grievance;
      delete relation.stalemateReviews;
    }
    delete legacy.troopsLost;
    delete legacy.civilianWarDeaths;
    delete legacy.nextWarReview;
    storage.set("epoch-galaxy-v1", JSON.stringify({ version: 5, sim: legacy }));

    const loaded = loadGame();
    // The same galaxy came back — a fresh fallback would have a random seed and year 2200.
    assert.equal(loaded.seed, source.seed, "v5 payload must load, not fall back to a fresh galaxy");
    assert.equal(loaded.year, source.year);
    assert.equal(loaded.factions.length, source.factions.length);
    assert.equal(loaded.version, SIMULATION_VERSION);
    assert.ok(
      loaded.stars.every((s) => s.troops === 0 && s.warships === 0 && !s.invasion),
      "a v5 save gains zero phantom troops, hulls or invasions",
    );

    assert.ok(saveGame(loaded));
    const saved = JSON.parse(storage.get("epoch-galaxy-v1")!);
    assert.equal(saved.version, SIMULATION_VERSION, "outer wrapper stamps the current version");
    assert.equal(saved.sim.version, SIMULATION_VERSION, "inner payload stamps the current version");
    // saveGame intentionally strips display-only receipts (worlds regenerate
    // identically on load), so normalize that one field on the expected side.
    for (const star of loaded.stars) star.receipts = [];
    assert.deepEqual(loadGame(), loaded, "the v6 save round-trips through loadGame");
  } finally {
    restore();
  }
});

test("saveGame compacts an untouched survey star but keeps a war-touched one as a full object", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const sim = createSimulation(7);
    const untouched = surveySystem(sim, lookupSurveySystem(sim.seed, "survey-14")!);
    const touched = surveySystem(sim, lookupSurveySystem(sim.seed, "survey-9800")!);
    touched.troops = 0.05;
    touched.warships = 2;
    touched.invasion = { factionId: 0, troops: 0.03, supplies: emptyCargo() };

    assert.ok(saveGame(sim));
    const saved = JSON.parse(storage.get("epoch-galaxy-v1")!);
    const untouchedEntry = saved.sim.stars.find(
      (s: unknown) => typeof s === "string" && s === untouched.id,
    );
    assert.equal(untouchedEntry, untouched.id, "untouched survey star compacts to its id string");
    const touchedEntry = saved.sim.stars.find(
      (s: unknown) =>
        typeof s === "object" &&
        s !== null &&
        (s as { id?: string }).id === touched.id,
    ) as
      | { troops: number; warships: number; invasion?: { factionId: number; troops: number } }
      | undefined;
    assert.ok(touchedEntry, "a survey star with troops/warships/invasion saves as a full object, not an id");
    assert.equal(touchedEntry.troops, 0.05);
    assert.equal(touchedEntry.warships, 2);
    assert.equal(touchedEntry.invasion?.factionId, 0);
    assert.equal(touchedEntry.invasion?.troops, 0.03);

    const reloaded = loadGame();
    assert.ok(reloaded.stars.some((s) => s.id === untouched.id), "compacted star reloads by id");
    assert.ok(reloaded.stars.some((s) => s.id === touched.id), "war-touched star reloads as an object");
  } finally {
    restore();
  }
});

test("saveGame keeps a survey star carrying only a salvage pool as a full object", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const sim = createSimulation(7);
    const pooled = surveySystem(sim, lookupSurveySystem(sim.seed, "survey-14")!);
    pooled.salvageMetal = 44;
    sim.ledger.initial.metal += 44;

    assert.ok(saveGame(sim));
    const saved = JSON.parse(storage.get("epoch-galaxy-v1")!);
    assert.ok(
      !saved.sim.stars.includes(pooled.id),
      "a pool-carrying survey star must not compact to its id (pool would vanish on reload)",
    );
    const entry = saved.sim.stars.find(
      (s: unknown) =>
        typeof s === "object" && s !== null && (s as { id?: string }).id === pooled.id,
    ) as { salvageMetal?: number } | undefined;
    assert.ok(entry, "pool-carrying survey star saved as a full object");
    assert.equal(entry.salvageMetal, 44);

    const reloaded = loadGame();
    near(reloaded.stars.find((s) => s.id === pooled.id)!.salvageMetal, 44);
  } finally {
    restore();
  }
});

// --- Galaxy-scaling Task 3: stripped browser saves + lossless restore ---

function fakeReceiptForTest(star: Star, index: number) {
  return {
    id: `${star.id}-fixture-receipt-${index}`,
    year: 2200 + index,
    carrierId: `${star.id}-fixture-hauler`,
    carrierName: "Fixture hauler",
    origin: star.id,
    destination: star.id,
    originWorld: 0,
    destinationWorld: 0,
    cargo: emptyCargo(),
    mode: "ground" as const,
  };
}

test("saveGame strips receipts, worlds and relation event duplicates from the payload only", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const sim = createSimulation(7);
    tick(sim, 1);
    const sol = sim.stars[0];
    const rival = sim.stars[1];
    assert.ok(intervene(sim, rival.id, "seed").ok);
    const third = sim.stars[2];
    assert.ok(intervene(sim, third.id, "seed").ok);
    const relation = relationFor(sim, 0, rival.owner)!;
    assert.ok(sim.events.length >= 2, "fixture has at least two events to reference");
    relation.latest = sim.events[0];
    relation.lastChange = sim.events[1];
    const latestId = relation.latest.id;
    const lastChangeId = relation.lastChange.id;
    const control = sim.relations.find((r) => r !== relation)!;
    assert.ok(control, "fixture has a second relation");
    delete control.latest;
    delete control.lastChange;
    for (let i = 0; i < 3; i++) sol.receipts.push(fakeReceiptForTest(sol, i));
    for (let i = 0; i < 2; i++) rival.receipts.push(fakeReceiptForTest(rival, i));
    assert.ok(sol.worlds.length > 0 && rival.worlds.length > 0, "fixture stars have worlds");
    const solReceiptsBefore = sol.receipts.length;
    const rivalReceiptsBefore = rival.receipts.length;
    assert.ok(solReceiptsBefore >= 3 && rivalReceiptsBefore >= 2, "fixture receipts present");

    assert.ok(saveGame(sim));

    // The live sim is never mutated: autosave runs it every 15s and renderers
    // index star.worlds / star.receipts directly.
    assert.equal(sol.receipts.length, solReceiptsBefore, "live receipts survive saveGame");
    assert.equal(rival.receipts.length, rivalReceiptsBefore, "live rival receipts survive saveGame");
    assert.ok(sol.worlds.length > 0, "live worlds survive saveGame");
    assert.equal(relation.latest, sim.events[0], "live relation.latest keeps its object");
    assert.equal(relation.lastChange, sim.events[1], "live relation.lastChange keeps its object");

    const saved = JSON.parse(storage.get("epoch-galaxy-v1")!);
    const savedSim = saved.sim;
    for (const entry of savedSim.stars) {
      if (typeof entry === "string") continue;
      assert.deepEqual(entry.receipts, [], `${entry.id} receipts stripped in payload`);
      assert.deepEqual(entry.worlds, [], `${entry.id} worlds stripped in payload`);
    }
    const savedSol = savedSim.stars.find((s: Star) => s.id === sol.id);
    assert.equal(savedSol.facilities.length, sol.facilities.length, "facilities are kept");
    assert.deepEqual(
      savedSol.facilities.map((f: Star["facilities"][number]) => f.worldIndex),
      sol.facilities.map((f) => f.worldIndex),
      "facility worldIndex values are kept so regeneration can repair them",
    );
    assert.equal(savedSol.haulers.length, sol.haulers.length, "haulers are kept");

    const savedRelation = savedSim.relations.find(
      (r: (typeof sim.relations)[number]) =>
        r.factions[0] === relation.factions[0] && r.factions[1] === relation.factions[1],
    )!;
    assert.ok(savedRelation, "relation kept in payload");
    assert.equal("latest" in savedRelation, false, "latest object duplicate removed");
    assert.equal("lastChange" in savedRelation, false, "lastChange object duplicate removed");
    assert.equal(savedRelation.latestId, latestId, "latest replaced by its event id");
    assert.equal(savedRelation.lastChangeId, lastChangeId, "lastChange replaced by its event id");
    assert.equal(savedRelation.status, relation.status, "relation logic fields unchanged");

    const savedControl = savedSim.relations.find(
      (r: (typeof sim.relations)[number]) =>
        r.factions[0] === control.factions[0] && r.factions[1] === control.factions[1],
    )!;
    assert.equal("latestId" in savedControl, false, "no latestId invented when latest was absent");
    assert.equal("lastChangeId" in savedControl, false, "no lastChangeId invented when absent");

    assert.equal(savedSim.events.length, sim.events.length, "events array kept in full");
    assert.equal(savedSim.ships.length, sim.ships.length, "ships kept");
    assert.equal(savedSim.factions.length, sim.factions.length, "factions kept");
    assert.equal(savedSim.techs.length, sim.techs.length, "techs kept");
    assert.equal(
      savedSim.factions[0].founding?.event.id,
      sim.factions[0].founding?.event.id,
      "founding event kept inside factions",
    );
    const savedRival = savedSim.stars.find((s: Star) => s.id === rival.id);
    assert.equal(
      savedRival.settlement?.event.id,
      rival.settlement?.event.id,
      "settlement event kept on the star",
    );
  } finally {
    restore();
  }
});

test("loadGame regenerates stripped worlds and restores relation events by id", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const sim = createSimulation(7);
    tick(sim, 1);
    const sol = sim.stars[0];
    const rival = sim.stars[1];
    assert.ok(intervene(sim, rival.id, "seed").ok);
    const relation = relationFor(sim, 0, rival.owner)!;
    relation.latest = sim.events[0];
    relation.lastChange = sim.events[1];
    const latestId = relation.latest.id;
    const lastChangeId = relation.lastChange.id;
    const solWorldCount = sol.worlds.length;
    const rivalWorldCount = rival.worlds.length;
    sol.receipts.push(fakeReceiptForTest(sol, 0));

    assert.ok(saveGame(sim));
    const loaded = loadGame();
    const loadedSol = loaded.stars[0];
    const loadedRival = loaded.stars.find((s) => s.id === rival.id)!;
    assert.equal(loadedSol.worlds.length, solWorldCount, "Sol worlds regenerated");
    assert.equal(loadedRival.worlds.length, rivalWorldCount, "rival worlds regenerated");
    assert.deepEqual(loadedSol.receipts, [], "receipts backfilled empty on load");
    for (const star of loaded.stars) {
      assert.ok(star.worlds.length > 0, `${star.id} worlds regenerated`);
      for (const facility of star.facilities)
        assert.ok(
          facility.worldIndex < star.worlds.length,
          `${star.id} facility ${facility.id} worldIndex valid after regeneration`,
        );
    }

    const loadedRelation = relationFor(loaded, 0, rival.owner)!;
    assert.equal(loadedRelation.latest?.id, latestId, "latest restored from events by id");
    assert.equal(
      loadedRelation.latest,
      loaded.events.find((e) => e.id === latestId),
      "restored latest is the very event object from sim.events",
    );
    assert.equal(loadedRelation.lastChange?.id, lastChangeId, "lastChange restored by id");
    assert.equal(
      loadedRelation.lastChange,
      loaded.events.find((e) => e.id === lastChangeId),
      "restored lastChange is the very event object from sim.events",
    );
    assert.equal("latestId" in loadedRelation, false, "latestId consumed by migration");
    assert.equal("lastChangeId" in loadedRelation, false, "lastChangeId consumed by migration");
  } finally {
    restore();
  }
});

test("loadGame leaves an aged-out relation event undefined without crashing", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const sim = createSimulation(7);
    tick(sim, 1);
    const rival = sim.stars[1];
    assert.ok(intervene(sim, rival.id, "seed").ok);
    const relation = relationFor(sim, 0, rival.owner)!;
    relation.latest = sim.events[0];
    relation.lastChange = sim.events[1];
    const agedOutId = relation.latest.id;
    const keptId = relation.lastChange.id;
    // Simulate the event ageing out of the 120-event window before the save.
    sim.events = sim.events.filter((e) => e.id !== agedOutId);

    assert.ok(saveGame(sim));
    const loaded = loadGame();
    const loadedRelation = relationFor(loaded, 0, rival.owner)!;
    assert.equal(loadedRelation.latest, undefined, "aged-out latest loads as undefined");
    assert.equal(loadedRelation.lastChange?.id, keptId, "in-window lastChange still restores");
    assert.equal("latestId" in loadedRelation, false, "aged-out latestId still consumed");
    assert.equal("lastChangeId" in loadedRelation, false, "lastChangeId consumed");
    assert.ok(loaded.stars.every((s) => s.worlds.length > 0), "galaxy still loads whole");
  } finally {
    restore();
  }
});

test("stripped save round-trips deterministically: save, load, tick(10) equals direct tick(10)", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const sim = createSimulation(7);
    tick(sim, 1);
    const rival = sim.stars[1];
    assert.ok(intervene(sim, rival.id, "seed").ok);
    const relation = relationFor(sim, 0, rival.owner)!;
    relation.latest = sim.events[0];

    const direct = loadSimulation(saveSimulation(sim))!;
    assert.ok(direct, "full-fidelity clone loads");
    assert.ok(saveGame(sim));
    const loaded = loadGame();
    // Receipts are display-only history that stripping intentionally drops
    // (receipt() only unshifts; no tick logic reads them). Clear them on the
    // direct branch so this comparison isolates tick behaviour.
    for (const star of direct.stars) star.receipts = [];

    tick(direct, 10);
    tick(loaded, 10);
    assert.deepEqual(loaded, direct, "stripped round-trip ticks identically to the live sim");
  } finally {
    restore();
  }
});

test("stripped payload is under 60% of the full serialization on a receipts-saturated fixture", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const sim = createSimulation(7);
    tick(sim, 1);
    // Saturate like a long-running galaxy: 24 receipts per star plus every
    // star's full worlds list (the two caches stripping removes).
    for (const star of sim.stars)
      for (let i = 0; i < 24; i++) star.receipts.push(fakeReceiptForTest(star, i));
    const full = saveSimulation(sim);
    assert.ok(saveGame(sim));
    const stripped = storage.get("epoch-galaxy-v1")!;
    assert.ok(
      stripped.length < full.length * 0.6,
      `stripped ${stripped.length} bytes must be < 60% of full ${full.length} bytes`,
    );
  } finally {
    restore();
  }
});

test("intervene keeps the habitable world's habitability in step with its star", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    // Mirrors the habitable-index rule in createWorlds (worlds.ts).
    const habitableWorldOf = (star: Star) => {
      const count = Math.max(1, Math.min(12, star.planets));
      const index = Math.min(count - 1, Math.max(0, Math.round(count * 0.3)));
      return star.worlds[index];
    };
    const sim = createSimulation(7);
    const seedTarget = sim.stars.find(
      (s) => s.owner < 0 && !s.destroyed && s.id !== "sol" && s.habitability < 0.75,
    )!;
    assert.ok(seedTarget, "fixture has a low-habitability unclaimed star");
    assert.ok(intervene(sim, seedTarget.id, "seed").ok);
    assert.equal(
      habitableWorldOf(seedTarget).habitability,
      seedTarget.habitability,
      "seed updates the existing habitable world, so a stripped save regenerates it losslessly",
    );

    const sim2 = createSimulation(7);
    const enrichTarget = sim2.stars.find(
      (s) => s.owner < 0 && !s.destroyed && s.id !== "sol" && s.habitability < 0.75,
    )!;
    assert.ok(enrichTarget, "fixture has an enrichable unclaimed star");
    assert.ok(intervene(sim2, enrichTarget.id, "enrich").ok);
    assert.equal(
      habitableWorldOf(enrichTarget).habitability,
      enrichTarget.habitability,
      "enrich updates the existing habitable world, so a stripped save regenerates it losslessly",
    );

    assert.ok(saveGame(sim));
    const loaded = loadGame();
    const loadedTarget = loaded.stars.find((s) => s.id === seedTarget.id)!;
    assert.equal(
      habitableWorldOf(loadedTarget).habitability,
      loadedTarget.habitability,
      "regenerated worlds keep the intervened habitability after a stripped round-trip",
    );
  } finally {
    restore();
  }
});

test("autosave failure warns only on the first failure since the last success", () => {
  // The App keeps an "already warned" flag: the first failure ever (or the
  // first after a success reset the flag) warns once; repeats stay quiet so
  // the 15-second autosave does not toast over and over.
  assert.equal(shouldWarnAutosaveFailure(false), true, "first failure ever warns");
  assert.equal(shouldWarnAutosaveFailure(true), false, "repeated failures stay quiet");
});

// --- Galaxy-scaling Task 5: exact War Room numbers + extinct roster ---

test("formatTroopsDisplay shows exact counts below one million and short counts above it", () => {
  assert.equal(formatTroopsDisplay(0), "0");
  assert.equal(formatTroopsDisplay(0.04), "40,000");
  assert.equal(formatTroopsDisplay(0.5), "500,000");
  assert.equal(formatTroopsDisplay(123.4), "123M");
  assert.equal(formatTroopsDisplay(1500), "1.5B");
});

test("WarRoom card shows exact small troop counts instead of rounded millions", () => {
  const sim = createSimulation();
  sim.stars[0].troops = 0.04;
  sim.troopsLost = 0.5;
  sim.civilianWarDeaths = 0;
  const html = renderToString(
    React.createElement(WarRoomCard, { sim, stats: getStats(sim) }),
  ).replace(/<!-- -->/g, "");
  assert.ok(html.includes("40,000"), "soldiers in field shows the exact small count");
  assert.ok(html.includes("500,000"), "soldiers lost shows the exact small count");
  assert.ok(!html.includes("0.0M"), "small counts are not rounded away to 0.0M");
});

test("aliveFactions hides factions with no systems and no ships, but keeps ship-only factions", () => {
  const sim = createSimulation();
  assert.ok(intervene(sim, sim.stars[1].id, "seed").ok);
  const rivalId = sim.stars[1].owner;
  assert.ok(rivalId > 0, "seeded rival owns its home system");

  const before = factionPresence(sim);
  assert.ok(
    aliveFactions(sim, before).some((faction) => faction.id === rivalId),
    "an empire that owns a system is listed",
  );

  for (const star of sim.stars) if (star.owner === rivalId) star.owner = -1;
  sim.ships = sim.ships.filter((ship) => ship.owner !== rivalId);
  const extinct = factionPresence(sim);
  assert.ok(
    !aliveFactions(sim, extinct).some((faction) => faction.id === rivalId),
    "0 systems and 0 ships: the faction is hidden",
  );
  assert.equal(extinctFactionCount(sim, extinct), 1);

  const donor = sim.ships.find((ship) => ship.owner === 0);
  assert.ok(donor, "fixture sim has a donor ship to reassign");
  sim.ships.push({ ...donor, id: "ship-extinct-test", owner: rivalId });
  const shipOnly = factionPresence(sim);
  assert.ok(
    aliveFactions(sim, shipOnly).some((faction) => faction.id === rivalId),
    "a ship alone keeps the faction listed",
  );
  assert.equal(extinctFactionCount(sim, shipOnly), 0);
});

test("Civilizations roster hides an extinct faction, notes it, and still shows its profile when selected", () => {
  const sim = createSimulation();
  assert.ok(intervene(sim, sim.stars[1].id, "seed").ok);
  const rivalId = sim.stars[1].owner;
  assert.ok(rivalId > 0);
  const rivalName = sim.factions[rivalId].name;
  for (const star of sim.stars) if (star.owner === rivalId) star.owner = -1;
  sim.ships = sim.ships.filter((ship) => ship.owner !== rivalId);

  const html = renderToString(
    React.createElement(Civilizations, {
      sim,
      selectedId: rivalId,
      onSelect: () => {},
      onLocate: () => {},
      onMap: () => {},
    }),
  ).replace(/<!-- -->/g, "");

  const roster = html.slice(
    html.indexOf("obs-roster"),
    html.indexOf("obs-profile"),
  );
  assert.ok(roster.includes(sim.factions[0].name), "living faction stays in the roster");
  assert.ok(!roster.includes(rivalName), "extinct faction is not in the roster");
  assert.ok(
    html.includes("1 extinct empire not shown"),
    "heading notes the extinct empire that is not shown",
  );
  assert.ok(
    html.includes(rivalName),
    "selected extinct faction still renders its historical profile",
  );
});

test("migration clamps a stale nextWarReview up to the current year", () => {
  const sim = createSimulation(7);
  const legacy = JSON.parse(saveSimulation(sim));
  legacy.nextWarReview = sim.year - 10;
  const clamped = loadSimulation(JSON.stringify(legacy))!;
  assert.ok(clamped);
  assert.equal(clamped.nextWarReview, clamped.year, "a past war-review date must not fire immediately forever");

  legacy.nextWarReview = sim.year + 7;
  const future = loadSimulation(JSON.stringify(legacy))!;
  assert.equal(future.nextWarReview, future.year + 7, "a future war-review date is preserved");
});

test("frontier pressure accrues even when a relation lists its factions in reverse order", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  sim.stars.forEach((s, i) => {
    if (s !== sol && s !== rival) {
      s.x = 100 + i * 10;
      s.y = 100;
    }
  });
  sol.x = 0;
  sol.y = 0;
  rival.x = 0.001;
  rival.y = 0;
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "accord";
  relation.sinceYear = sim.year;
  relation.grievance = 0;
  relation.pressure = 0;
  relation.factions.reverse();

  reviewWar(sim);
  assert.equal(relation.pressure, BORDER_PRESSURE_PER_REVIEW);
  assert.equal(relation.status, "accord", "low scores must not reignite on their own");
});

/**
 * Two single-owner clusters stretched away from each other, so every port's
 * five nearest systems are its own (the crowd-out that froze consolidated
 * pockets) while the two centre stars sit `rivalX` units apart. Both drives
 * are pinned to Sol's starting 0.2 so travel years are symmetric.
 */
function crowdedOutClusters(rivalX: number) {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  const solCluster = sim.stars.slice(2, 9);
  const rivalCluster = sim.stars.slice(9, 16);
  assert.ok(solCluster.length >= 5 && rivalCluster.length >= 5, "fixture needs two clusters");
  sol.x = 0;
  sol.y = 0;
  solCluster.forEach((s, i) => {
    s.x = -0.01 * (i + 1);
    s.y = 0;
  });
  rival.x = rivalX;
  rival.y = 0;
  rivalCluster.forEach((s, i) => {
    s.x = rivalX + 0.01 * (i + 1);
    s.y = 0;
  });
  sim.stars.slice(16).forEach((s, i) => {
    s.x = 100 + i * 10;
    s.y = 100;
  });
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const rivalId = rival.owner;
  assert.ok(rivalId > 0);
  sim.factions[rivalId].drive = 0.2;
  for (const s of solCluster) s.owner = 0;
  for (const s of rivalCluster) s.owner = rivalId;
  const relation = relationFor(sim, 0, rivalId)!;
  relation.status = "accord";
  relation.sinceYear = sim.year;
  relation.grievance = 0;
  relation.pressure = 0;
  return { sim, sol, rival, rivalId, relation };
}

test("frontier pressure accrues between crowded-out clusters when enemy ports are in warp range", () => {
  // Centres 0.2 units (10 light-years) apart: a 50-year voyage at drive 0.2,
  // inside diplomatic range, yet no enemy system is among either centre's
  // five nearest systems.
  const { sim, sol, rival, relation } = crowdedOutClusters(0.2);
  assert.equal(isFrontierStar(sim, sol), false, "Sol's nearest five are its own");
  assert.equal(isFrontierStar(sim, rival), false, "the rival centre's nearest five are its own");
  assert.ok(
    travelYears(sim, sol, rival) <= diplomaticRangeYears,
    `centre voyage ${travelYears(sim, sol, rival)}y is in range`,
  );

  reviewWar(sim);
  assert.equal(relation.pressure, BORDER_PRESSURE_PER_REVIEW);
  reviewWar(sim);
  assert.equal(relation.pressure, 2 * BORDER_PRESSURE_PER_REVIEW);
  assert.equal(relation.status, "accord", "low scores must not reignite on their own");
});

test("frontier pressure does not accrue when the nearest enemy port is beyond diplomatic range", () => {
  // Centres 10 units (500 light-years) apart: a 2500-year voyage at drive
  // 0.2 both ways, far beyond diplomatic range.
  const { sim, sol, rival, relation } = crowdedOutClusters(10);
  assert.equal(isFrontierStar(sim, sol), false, "Sol's nearest five are its own");
  assert.equal(isFrontierStar(sim, rival), false, "the rival centre's nearest five are its own");
  assert.ok(
    travelYears(sim, sol, rival) > diplomaticRangeYears,
    `centre voyage ${travelYears(sim, sol, rival)}y is out of range`,
  );
  assert.ok(
    travelYears(sim, rival, sol) > diplomaticRangeYears,
    `return voyage ${travelYears(sim, rival, sol)}y is out of range`,
  );

  reviewWar(sim);
  reviewWar(sim);
  assert.equal(relation.pressure, 0);
  assert.equal(relation.status, "accord");
});

test("militarization does not decay during rivalry, only in genuine peace", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  rival.x = sol.x + 100;
  rival.y = sol.y;
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "rivalry";
  relation.sinceYear = sim.year;
  relation.grievance = 0;
  relation.pressure = 0;
  sim.factions[0].militarization = 0.8;

  reviewWar(sim);
  near(sim.factions[0].militarization, 0.8, 1e-12);

  relation.status = "accord";
  reviewWar(sim);
  near(sim.factions[0].militarization, 0.8 - MILITARIZATION_DECAY_PER_REVIEW, 1e-12);
});

test("dispatchTroops treats non-finite port stocks as zero instead of launching on credit", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  sol.population = 10;
  sol.troops = 0.1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  const port = portOf(sol);
  const shipsBefore = sim.ships.length;

  port.inventory.food = Number.NaN;
  assert.equal(dispatchTroops(sim, sol.id, rival.id, 0.1).ok, false, "NaN food cannot launch a transport");
  assert.equal(sim.ships.length, shipsBefore);
  near(sol.troops, 0.1);

  port.inventory.food = 100000;
  port.inventory.fuel = Number.POSITIVE_INFINITY;
  assert.equal(dispatchTroops(sim, sol.id, rival.id, 0.1).ok, false, "infinite fuel reads as zero stock, not plenty");
  assert.equal(sim.ships.length, shipsBefore);
  near(sol.troops, 0.1);

  port.inventory.fuel = 100000;
  assert.ok(dispatchTroops(sim, sol.id, rival.id, 0.1).ok, "finite stocks launch normally afterwards");
});

test("troop departure logs show exact people counts, not raw population floats", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  sol.population = 10;
  sol.troops = 0.1;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  const result = dispatchTroops(sim, sol.id, rival.id, 0.023848);
  assert.ok(result.ok);
  assert.match(result.message, /23,848 troops aboard/);
  assert.doesNotMatch(result.message, /\d+\.\d{6,}/);
  const departure = sim.events[0];
  assert.match(departure.message, /23,848 troops aboard/);
});

test("dispatch (generic) rejects NaN port stock without mutating ships, stocks or relation", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  sol.population = 10;
  sol.troops = 0;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  const port = portOf(sol);
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "accord";
  const shipsBefore = sim.ships.length;
  const eventsBefore = sim.events.length;
  const populationBefore = sol.population;
  const warshipsBefore = sol.warships;
  const fuelBefore = port.inventory.fuel;
  const foodBefore = port.inventory.food;

  port.inventory.metal = Number.NaN;
  const rejected = dispatchShip(sim, sol.id, rival.id, "warship");
  assert.equal(rejected.ok, false, "NaN metal cannot launch a warship on credit");
  assert.equal(sim.ships.length, shipsBefore, "no ship launched");
  assert.equal(sim.events.length, eventsBefore, "no departure chronicled");
  assert.equal(sol.warships, warshipsBefore, "no hull consumed");
  near(sol.population, populationBefore, 0);
  assert.ok(Number.isNaN(port.inventory.metal), "stock left untouched");
  near(port.inventory.fuel, fuelBefore, 0);
  near(port.inventory.food, foodBefore, 0);
  assert.equal(relation.status, "accord", "rejected dispatch must not open war");

  port.inventory.metal = 100000;
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok, "finite stocks launch normally afterwards");
});

test("WarRoom card shows live data after the same sim object is mutated in place", () => {
  const sim = createSimulation();
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  for (const relation of sim.relations) relation.status = "neutral";
  const sol = sim.stars[0];
  sol.troops = 0;

  const renderWarRoom = () =>
    renderToString(
      React.createElement(WarRoomCard, { sim, stats: getStats(sim) }),
    ).replace(/<!-- -->/g, "");

  const peaceful = renderWarRoom();
  assert.ok(peaceful.includes("No wars yet"), "peace-time card shows no wars");
  assert.ok(!peaceful.includes(" vs "), "peace-time card lists no war pair");

  // App mutates the sim in place (same object identity) every tick, so a
  // memo keyed on the sim reference alone can never see this change.
  const relation = relationFor(sim, 0, rival.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;
  sol.troops = 123.4;

  const atWar = renderWarRoom();
  const firstName = sim.factions[0].name.split(" ")[0];
  const secondName = sim.factions[rival.owner].name.split(" ")[0];
  assert.ok(
    atWar.includes(`${firstName} vs ${secondName}`),
    `war card lists the fighting pair: ${atWar.slice(atWar.indexOf("obs-warroom-wars"))}`,
  );
  assert.ok(
    atWar.includes('data-war="true">1<'),
    "war card shows a fighting count of 1",
  );
  assert.ok(atWar.includes("123M"), "war card shows the new troop total");
});

test("clampedGarrisonTroops matches the stats clamp: troops never display beyond population", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.population = 2;
  sol.troops = 5;
  assert.equal(clampedGarrisonTroops(sol), 2);
  sol.troops = Number.NaN;
  assert.equal(clampedGarrisonTroops(sol), 0);
  sol.troops = -1;
  assert.equal(clampedGarrisonTroops(sol), 0);
  sol.population = Number.POSITIVE_INFINITY;
  sol.troops = 0.5;
  assert.equal(clampedGarrisonTroops(sol), 0, "non-finite population reads as zero, like the other sanitizers");
  sol.population = 2;
  sol.troops = 0.5;
  assert.equal(clampedGarrisonTroops(sol), 0.5);
});

// --- Galaxy-scaling mining tech tree (Task 1) ---

function mineOf(star: Star) {
  const mine = star.facilities.find((f) => f.kind === "mine");
  assert.ok(mine, `${star.name} has a mine`);
  return mine;
}

function labOf(star: Star) {
  const lab = star.facilities.find((f) => f.kind === "lab");
  assert.ok(lab, `${star.name} has a lab`);
  return lab;
}

/** Stock a lab honestly: added cargo also enters the ledger's initial stock. */
function stockLab(sim: Simulation, star: Star, amounts: Partial<Record<Resource, number>>) {
  const lab = labOf(star);
  for (const r of RESOURCES) {
    const amount = amounts[r] ?? 0;
    lab.inventory[r] += amount;
    sim.ledger.initial[r] += amount;
  }
}

const MINING_CHAIN: Array<[string, number, string[]]> = [
  ["deep-vein-prospecting", 1, []],
  ["orbital-strip-mining", 2, ["deep-vein-prospecting"]],
  ["planetary-shattering", 3, ["orbital-strip-mining"]],
  ["mantle-forge-harvesting", 4, ["planetary-shattering"]],
  ["galactic-quarry-network", 5, ["mantle-forge-harvesting"]],
];

test("mining techs exist as an Industry chain with sequential prerequisites", () => {
  const sim = createSimulation();
  for (const [id, tier, prerequisites] of MINING_CHAIN) {
    const tech = sim.techs.find((t) => t.id === id);
    assert.ok(tech, `${id} is in the tech catalog`);
    assert.equal(tech.category, "Industry");
    assert.equal(tech.tier, tier);
    assert.deepEqual(tech.prerequisites, prerequisites);
  }
  // T3 and beyond must describe breaking down barren worlds in plain words.
  for (const id of ["planetary-shattering", "mantle-forge-harvesting", "galactic-quarry-network"]) {
    const tech = sim.techs.find((t) => t.id === id)!;
    assert.match(tech.description, /barren/i, `${id} mentions barren worlds`);
    assert.match(tech.description, /break/i, `${id} mentions breaking worlds down`);
  }
  // No mining knowledge yet: every mining effect is zero.
  assert.equal(miningTier(sim), 0);
  assert.equal(mineRegenPerYear(sim), 0);
  assert.equal(mineProductionMultiplier(sim), 1);
  assert.equal(barrenOrePerYear(sim, sim.stars[0]), 0);
  assert.equal(nextMiningTech(sim)?.id, "deep-vein-prospecting");
});

test("mining helpers follow the highest completed tier", () => {
  const sim = createSimulation();
  const expectedRegen = [2, 6, 25, 60, 150];
  MINING_CHAIN.forEach(([id], i) => {
    sim.research.completed.push(id);
    assert.equal(miningTier(sim), i + 1);
    assert.equal(mineRegenPerYear(sim), expectedRegen[i], `regen at tier ${i + 1}`);
    assert.equal(nextMiningTech(sim)?.id, MINING_CHAIN[i + 1]?.[0]);
  });
  // 1.5 * 2 * 1.5 * 2 * 2 = 18 at T5.
  assert.equal(mineProductionMultiplier(sim), 18);
});

test("a depleted mine regains reserves only after deep-vein prospecting, capped at 1,000,000", () => {
  const sim = createSimulation();
  const mine = mineOf(sim.stars[0]);
  mine.production = 0;
  mine.reserves = 0;
  tick(sim, 2);
  assert.equal(mine.reserves, 0, "no regen before T1");
  sim.research.completed.push("deep-vein-prospecting");
  tick(sim, 5);
  near(mine.reserves!, 10, 1e-6, "T1 regen is 2 kt/yr");
  mine.reserves = 999999.95;
  tick(sim, 0.1);
  assert.equal(mine.reserves, 1000000, "regen cannot exceed the reserve cap");
  assertMaterials(sim);
});

test("deep-vein prospecting boosts ore from an alien-owned mine (knowledge diffusion)", () => {
  const sim = createSimulation();
  // Silence Sol's mine so the ledger's ore delta is the rival's alone.
  const solMine = mineOf(sim.stars[0]);
  solMine.production = 0;
  solMine.reserves = 0;
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  neutralizeMods(sim);
  const mine = mineOf(rival);
  mine.production = 24;
  mine.reserves = 1000000;
  rival.richness = 1;
  const before = sim.ledger.produced.ore;
  tick(sim, 1);
  near(sim.ledger.produced.ore - before, 24, 1e-6, "base ore per year");
  sim.research.completed.push("deep-vein-prospecting");
  const mid = sim.ledger.produced.ore;
  tick(sim, 1);
  near(sim.ledger.produced.ore - mid, 36, 1e-6, "T1 multiplies alien mine ore by 1.5");
  assertMaterials(sim);
});

test("planetary shattering turns barren worlds into ore, and earlier tiers do not", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const mine = mineOf(sol);
  mine.production = 0;
  mine.reserves = 0;
  const barrenAU = sol.worlds
    .filter((w) => w.habitability < 0.3)
    .reduce((sum, w) => sum + w.radiusAU, 0);
  assert.ok(barrenAU > 0, "Sol has barren worlds to break down");
  assert.equal(barrenOrePerYear(sim, sol), 0);
  let before = sim.ledger.produced.ore;
  tick(sim, 1);
  near(sim.ledger.produced.ore - before, 0, 1e-9, "no barren ore before T3");
  sim.research.completed.push(
    "deep-vein-prospecting",
    "orbital-strip-mining",
    "planetary-shattering",
  );
  const baseRate = BARREN_ORE_PER_AU_PER_YEAR * barrenAU;
  near(barrenOrePerYear(sim, sol), baseRate, 1e-9);
  before = sim.ledger.produced.ore;
  tick(sim, 1);
  near(sim.ledger.produced.ore - before, baseRate, 1e-6, "T3 barren ore reaches the mine ledger");
  sim.research.completed.push("mantle-forge-harvesting");
  near(barrenOrePerYear(sim, sol), baseRate * 2, 1e-9, "T4 doubles the barren rate");
  sim.research.completed.push("galactic-quarry-network");
  near(barrenOrePerYear(sim, sol), baseRate * 3, 1e-9, "T5 triples the barren rate");
  assertMaterials(sim);
});

// --- Galaxy-scaling Task 6: finite barren mantles + consumption tracker ---

/**
 * One barren world at Sol with everything else silenced (production stopped,
 * ships discarded honestly, autonomy/war reviews parked at Infinity) so barren
 * extraction is exact and the 120-event window cannot flood the breakdown log.
 */
function singleBarrenWorldSim() {
  const sim = createSimulation();
  const sol = sim.stars[0];
  emptyStar(sim, sol);
  for (const ship of sim.ships)
    for (const r of RESOURCES) sim.ledger.consumed[r] += ship.cargo[r];
  sim.ships = [];
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const barren = sol.worlds[0];
  assert.ok(barren && barren.habitability < 0.3, "fixture world starts barren");
  for (const world of sol.worlds)
    world.habitability = world === barren ? 0.1 : 0.9;
  sim.research.completed.push(
    "deep-vein-prospecting",
    "orbital-strip-mining",
    "planetary-shattering",
  );
  return { sim, sol, barren };
}

test("a barren world's finite mantle is lazy-initialised, drained exactly, then consumed once", () => {
  const { sim, sol, barren } = singleBarrenWorldSim();
  const initialMantle = barren.radiusAU * MANTLE_KT_PER_AU;
  assert.equal(barren.mantleLeft, undefined, "mantle is lazy: untouched before first extraction");
  assert.ok(!barren.consumed, "not consumed before extraction");
  // Remaining-worlds basis: an untouched (undefined-mantle) barren world counts in full.
  near(barrenOrePerYear(sim, sol), BARREN_ORE_PER_AU_PER_YEAR * barren.radiusAU, 1e-9);
  const extractedBefore = sim.barrenOreExtracted;
  tick(sim, 1);
  assert.ok(
    barren.mantleLeft !== undefined && barren.mantleLeft < initialMantle,
    "first extraction lazy-initialises the mantle",
  );
  near(
    initialMantle - barren.mantleLeft!,
    BARREN_ORE_PER_AU_PER_YEAR * barren.radiusAU,
    1e-6,
    "one year draws exactly the T3 rate",
  );
  assert.ok(!barren.consumed, "not consumed after one year");
  assert.equal(getStats(sim).barrenWorldsConsumed, 0);

  for (let i = 0; i < 400 && !barren.consumed; i++) tick(sim, 10);
  assert.equal(barren.consumed, true, "world consumed once its mantle is gone");
  assert.equal(barren.mantleLeft, 0);
  near(
    sim.barrenOreExtracted - extractedBefore,
    initialMantle,
    1e-6,
    "total barren ore equals the initial mantle",
  );
  const stats = getStats(sim);
  near(stats.barrenOreExtracted, initialMantle, 1e-6);
  assert.equal(stats.barrenWorldsConsumed, 1);

  // Exactly one breakdown event, system-typed and addressed to the star.
  const breakdowns = sim.events.filter(
    (e) => e.type === "system" && e.message.includes("broken down for materials"),
  );
  assert.equal(breakdowns.length, 1, "consumption logs exactly one event");
  assert.equal(
    breakdowns[0].message,
    `${sol.name}'s ${barren.name} has been broken down for materials.`,
  );
  assert.equal(breakdowns[0].starId, sol.id);

  // Habitable worlds in the same system are never touched.
  for (const world of sol.worlds) {
    if (world === barren) continue;
    assert.equal(world.mantleLeft, undefined, `${world.name} never gains a mantle`);
    assert.ok(!world.consumed, `${world.name} never consumed`);
  }

  // Rate drops to zero and nothing more is extracted or logged.
  assert.equal(barrenOrePerYear(sim, sol), 0, "no remaining barren worlds, no rate");
  const afterConsumption = sim.barrenOreExtracted;
  tick(sim, 10);
  tick(sim, 10);
  assert.equal(sim.barrenOreExtracted, afterConsumption, "consumed world yields nothing more");
  assert.equal(
    sim.events.filter((e) => e.message.includes("broken down for materials")).length,
    1,
    "the breakdown log fires once only",
  );
  assertMaterials(sim);
});

test("habitable worlds never gain a mantle or consumed flag", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  for (const world of sol.worlds) world.habitability = 0.9;
  sim.research.completed.push(
    "deep-vein-prospecting",
    "orbital-strip-mining",
    "planetary-shattering",
  );
  tick(sim, 2);
  assert.equal(sim.barrenOreExtracted, 0);
  assert.equal(barrenOrePerYear(sim, sol), 0);
  for (const world of sol.worlds) {
    assert.equal(world.mantleLeft, undefined, `${world.name} untouched`);
    assert.ok(!world.consumed, `${world.name} not consumed`);
  }
  assert.equal(getStats(sim).barrenWorldsConsumed, 0);
  // Pre-regen shape (worlds stripped to []): the derived count is simply 0.
  sol.worlds = [];
  assert.equal(getStats(sim).barrenWorldsConsumed, 0);
});

test("older saves without barrenOreExtracted load with a zero counter", () => {
  const sim = createSimulation(7);
  tick(sim, 0.2);
  const missing = JSON.parse(saveSimulation(sim));
  delete missing.barrenOreExtracted;
  const loaded = loadSimulation(JSON.stringify(missing));
  assert.ok(loaded, "save without the counter still loads");
  assert.equal(loaded.barrenOreExtracted, 0, "missing counter backfills to 0");
  const negative = JSON.parse(saveSimulation(sim));
  negative.barrenOreExtracted = -42;
  assert.equal(
    loadSimulation(JSON.stringify(negative))?.barrenOreExtracted,
    0,
    "negative counter clamps to 0",
  );
  const kept = JSON.parse(saveSimulation(sim));
  kept.barrenOreExtracted = 123.5;
  near(
    loadSimulation(JSON.stringify(kept))!.barrenOreExtracted,
    123.5,
    1e-9,
    "a finite positive counter survives migration",
  );
});

test("migration sanitizes invalid mantleLeft values and normalizes consumed (Task 8)", () => {
  const sim = createSimulation(7);
  const saved = JSON.parse(saveSimulation(sim));
  const sol = saved.stars.find((s: { id: string }) => s.id === "sol");
  sol.worlds[0].mantleLeft = -5;
  sol.worlds[0].consumed = 1; // truthy but not === true: normalized away
  sol.worlds[1].mantleLeft = null; // corrupt value: field deleted
  sol.worlds[2].mantleLeft = 42.5;
  sol.worlds[2].consumed = true;
  sol.worlds[3].mantleLeft = 0;

  const loaded = loadSimulation(JSON.stringify(saved))!;
  const worlds = loaded.stars.find((s) => s.id === "sol")!.worlds;
  assert.equal(worlds[0].mantleLeft, undefined, "negative mantle is deleted");
  assert.equal(worlds[0].consumed, undefined, "non-true consumed normalizes away");
  assert.equal(worlds[1].mantleLeft, undefined, "null mantle is deleted");
  assert.equal(worlds[2].mantleLeft, 42.5, "valid partial mantle survives");
  assert.equal(worlds[2].consumed, true, "consumed world stays consumed");
  assert.equal(worlds[3].mantleLeft, 0, "drained mantle (0) survives");
});

test("saveGame preserves worlds with finite-mantle state instead of stripping them", () => {
  const storage = new Map<string, string>();
  const restore = stubLocalStorage(storage);
  try {
    const sim = createSimulation(7);
    tick(sim, 0.2);
    const sol = sim.stars[0];
    const consumed = sol.worlds[4];
    consumed.consumed = true;
    consumed.mantleLeft = 0;
    const partial = sol.worlds[5];
    partial.mantleLeft = 123.5;
    assert.ok(saveGame(sim));

    const saved = JSON.parse(storage.get("epoch-galaxy-v1")!);
    const savedSol = saved.sim.stars.find(
      (s: { id?: string } | string) => typeof s === "object" && s !== null && s.id === sol.id,
    ) as { worlds: Array<{ id: string; consumed?: boolean; mantleLeft?: number }> };
    assert.ok(savedSol.worlds.length > 0, "star with mantle state keeps its worlds in the payload");
    const savedConsumed = savedSol.worlds.find((w) => w.id === consumed.id)!;
    assert.equal(savedConsumed.consumed, true);
    assert.equal(savedConsumed.mantleLeft, 0);
    const savedOther = saved.sim.stars.find(
      (s: { id?: string } | string) =>
        typeof s === "object" && s !== null && (s as { id?: string }).id !== sol.id,
    ) as { worlds: unknown[] };
    assert.deepEqual(savedOther.worlds, [], "stars without mantle state still strip worlds");

    const loaded = loadGame();
    const loadedSol = loaded.stars.find((s) => s.id === sol.id)!;
    const loadedConsumed = loadedSol.worlds.find((w) => w.id === consumed.id)!;
    assert.equal(loadedConsumed.consumed, true, "consumed survives the roundtrip");
    assert.equal(loadedConsumed.mantleLeft, 0);
    assert.equal(
      loadedSol.worlds.find((w) => w.id === partial.id)?.mantleLeft,
      123.5,
      "partial mantle survives the roundtrip",
    );
    assert.equal(getStats(loaded).barrenWorldsConsumed, 1);
    near(loaded.barrenOreExtracted, sim.barrenOreExtracted, 1e-9);
  } finally {
    restore();
  }
});

test("orbital strip mining grants mapped reserves exactly once on completion", () => {
  const sim = createSimulation();
  const mine = mineOf(sim.stars[0]);
  mine.production = 0;
  mine.reserves = 100;
  sim.research.completed.push("deep-vein-prospecting");
  sim.research.active = "orbital-strip-mining";
  sim.research.progress = 0.999999;
  tick(sim, 0.1);
  assert.ok(sim.research.completed.includes("orbital-strip-mining"));
  // The completion step first applies T1 regen (0.2), then the one-off +5,000 grant.
  near(mine.reserves!, 5100.2, 1e-6);
  const afterGrant = mine.reserves!;
  tick(sim, 1);
  near(mine.reserves! - afterGrant, 6, 1e-6, "only T2 regen follows; the grant does not refire");
  assertMaterials(sim);
});

test("planetary shattering grants reserves and enriches unclaimed primary systems once", () => {
  const sim = createSimulation();
  const mine = mineOf(sim.stars[0]);
  mine.production = 0;
  mine.reserves = 100;
  const unclaimed = sim.stars.filter(
    (s) => s.owner < 0 && !s.destroyed && !s.id.startsWith("survey-"),
  );
  assert.ok(unclaimed.length >= 2);
  unclaimed[0].richness = 1;
  unclaimed[1].richness = 7.9;
  sim.research.completed.push("deep-vein-prospecting", "orbital-strip-mining");
  sim.research.active = "planetary-shattering";
  sim.research.progress = 0.999999;
  tick(sim, 0.1);
  assert.ok(sim.research.completed.includes("planetary-shattering"));
  // The completion step first applies T2 regen (0.6), then the one-off +20,000 grant.
  near(mine.reserves!, 20100.6, 1e-6);
  assert.equal(unclaimed[0].richness, 2);
  assert.equal(unclaimed[1].richness, 8, "richness respects the existing cap of 8");
  const afterGrant = mine.reserves!;
  tick(sim, 1);
  near(mine.reserves! - afterGrant, 25, 1e-6, "only T3 regen follows; the grant does not refire");
  assert.equal(unclaimed[0].richness, 2);
  assertMaterials(sim);
});

test("observer auto-research queues a mining tech when its tier beats the next propulsion tier", () => {
  const sim = createSimulation();
  // Ion drives done: next propulsion is tier 2, next mining is tier 1.
  sim.research.completed.push("ion-drives");
  stockLab(sim, sim.stars[0], { metal: 100000, fuel: 100000, food: 100000, science: 100000 });
  tick(sim, 0.1, { autoPropulsion: true });
  assert.equal(sim.research.active, "deep-vein-prospecting");
  assertMaterials(sim);
});

test("observer auto-research keeps propulsion on a tier tie", () => {
  const sim = createSimulation();
  stockLab(sim, sim.stars[0], { metal: 100000, fuel: 100000, food: 100000, science: 100000 });
  tick(sim, 0.1, { autoPropulsion: true });
  assert.equal(sim.research.active, "ion-drives", "both chains at tier 1: propulsion wins the tie");
});

test("observer auto-research falls back to propulsion when the mining pick is unaffordable", () => {
  const sim = createSimulation();
  sim.research.completed.push("ion-drives");
  const lab = labOf(sim.stars[0]);
  // Deep-vein prospecting (picked first: tier 1 < 2) needs 90 science;
  // nuclear pulse needs 85. Stock exactly enough for propulsion only.
  stockLab(sim, sim.stars[0], { metal: 10000, fuel: 10000 });
  lab.inventory.science = 87;
  sim.ledger.initial.science += 87 - 120;
  tick(sim, 0.1, { autoPropulsion: true });
  assert.equal(sim.research.active, "nuclear-pulse");
});

test("neighbour-cached garrison/frontier variants match the public helpers", () => {
  const scenario = (frontier: boolean, atWar: boolean) => {
    const sim = createSimulation();
    sim.nextAutonomy = Infinity;
    const sol = sim.stars[0];
    const rival = sim.stars[1];
    if (frontier) moveNearSol(sim, rival);
    else {
      rival.x = sol.x + 100;
      rival.y = sol.y;
    }
    assert.ok(intervene(sim, rival.id, "seed").ok);
    if (atWar) {
      const relation = relationFor(sim, 0, rival.owner)!;
      relation.status = "war";
      relation.sinceYear = sim.year;
    }
    sim.factions[0].militarization = 0.7;
    return { sim, sol, rivalOwner: rival.owner };
  };

  for (const frontier of [true, false]) {
    for (const atWar of [true, false]) {
      const { sim, sol } = scenario(frontier, atWar);
      const neighbours = nearestNeighbourSystems(
        sim,
        sol,
        FRONTIER_NEIGHBOUR_COUNT,
      );
      const index = buildRelationIndex(sim.relations);
      const atWarWith = (otherId: number) =>
        otherId >= 0 &&
        otherId !== 0 &&
        index.warPairs.has(relationPairKey(0, otherId));
      const factionAtWar = (index.byFaction[0] ?? []).some(
        (r) => r.status === "war",
      );
      assert.equal(
        garrisonCapFractionWithNeighbours(
          sim,
          sim.factions[0],
          sol,
          neighbours,
          atWarWith,
          factionAtWar,
        ),
        garrisonCapFraction(sim, sim.factions[0], sol),
        `frontier=${frontier} war=${atWar}`,
      );
      assert.equal(
        isFrontierStarWithNeighbours(sol, neighbours),
        isFrontierStar(sim, sol),
        `frontier=${frontier} war=${atWar}`,
      );
    }
  }

  // Invasion short-circuit: a rear world under attack by a belligerent must
  // agree between the cached-neighbour variant and the public helper.
  const invaded = scenario(false, true);
  invaded.sol.invasion = {
    factionId: invaded.rivalOwner,
    troops: 1,
    supplies: emptyCargo(),
  };
  const neighbours = nearestNeighbourSystems(
    invaded.sim,
    invaded.sol,
    FRONTIER_NEIGHBOUR_COUNT,
  );
  const index = buildRelationIndex(invaded.sim.relations);
  assert.equal(
    garrisonCapFractionWithNeighbours(
      invaded.sim,
      invaded.sim.factions[0],
      invaded.sol,
      neighbours,
      (otherId) =>
        otherId >= 0 &&
        otherId !== 0 &&
        index.warPairs.has(relationPairKey(0, otherId)),
      true,
    ),
    garrisonCapFraction(invaded.sim, invaded.sim.factions[0], invaded.sol),
  );
});

// --- Task 11: damaged fleets, battle reports, fortifications, terrain ---

/** Replica of war.ts seededDraw on a cloned rng value (predicts the attacker roll). */
function predictedRoll(rng: number): number {
  let t = rng + 0x6d2b79f5;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function orbitalFixture() {
  const sim = createSimulation();
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  neutralizeMods(sim);
  return { sim, rival, defenderId: rival.owner };
}

test("fleet health tracks build, damaged dispatch, friendly stationing and capture", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  assert.equal(FLEET_REPAIR_PER_YEAR, 20);
  assert.equal(sol.fleetHealth, 0);
  assert.equal(stationedFleetHealth(sol), 0);

  stockPort(sim, sol, { metal: 1000, fuel: 500 });
  assert.ok(buildWarship(sim, sol).ok);
  assert.equal(sol.warships, 1);
  assert.equal(sol.fleetHealth, 100);
  assert.equal(stationedFleetHealth(sol), 100);

  // Untracked direct assignment: the stored 100 is already at the
  // 2-hull invariant floor, so the lazy read keeps it (spec clamp).
  sol.warships = 2;
  assert.equal(stationedFleetHealth(sol), 100);
  // A consistent damaged fleet reads its damaged health.
  sol.fleetHealth = 150;
  assert.equal(stationedFleetHealth(sol), 150);
  assert.equal(syncFleetHealth(sol), 150);

  // Dispatching a stationed hull removes 100 health points from the pool.
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  assert.equal(sol.warships, 1);
  assert.equal(sol.fleetHealth, 50, "150 - 100 dispatched");
  const ship = sim.ships.at(-1)!;
  assert.equal(ship.kind, "warship");
  near(ship.health, 100, 0, "the full hull is the one dispatched");

  // Dispatching the lone damaged hull carries its damage aboard.
  sol.fleetHealth = 50;
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  assert.equal(sol.warships, 0);
  assert.equal(sol.fleetHealth, 0);
  near(sim.ships.at(-1)!.health, 50, 0);

  // Capture clears both hulls and health.
  const cap = createSimulation();
  const capSol = cap.stars[0];
  const capRival = cap.stars[1];
  assert.ok(intervene(cap, capRival.id, "seed").ok);
  capSol.population = 10;
  capSol.troops = 0.01;
  capSol.warships = 2;
  capSol.fleetHealth = 150;
  capSol.invasion = {
    factionId: capRival.owner,
    troops: 0.1,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  cap.ledger.initial.metal += 1000;
  cap.ledger.initial.fuel += 1000;
  cap.ledger.initial.food += 1000;
  resolveGroundBattle(cap, capSol, 1);
  assert.equal(capSol.owner, capRival.owner);
  assert.equal(capSol.warships, 0);
  assert.equal(capSol.fleetHealth, 0);
});

test("full-health orbital battle matches the pre-damage formula exactly", () => {
  const { sim, rival } = orbitalFixture();
  rival.warships = 2;
  rival.fleetHealth = 200;
  rival.defense = 80;
  sim.research.completed.push("kinetic-fleets"); // attacker factor 2.2, defender 1.25
  const roll = predictedRoll(sim.rng);
  const attackerPower = 1 * 100 * 2.2 * (0.85 + roll * 0.5);
  const defenderFactor = 1.25;
  const oldHullsLost = Math.min(2, Math.floor(attackerPower / (100 * defenderFactor)));
  const oldOverflow =
    oldHullsLost < 2 ? 0 : attackerPower - oldHullsLost * 100 * defenderFactor;
  const oldOrbitalDamage = Math.min(80, Math.max(0, oldOverflow));
  const oldAttackerLost = Math.min(
    1,
    Math.floor((2 * 100 * defenderFactor + 80) / (100 * 2.2)),
  );
  const result = resolveOrbitalBattle(sim, rival, 0, 1);
  assert.equal(result.defenderHullsLost, oldHullsLost);
  assert.equal(result.attackerHullsLost, oldAttackerLost);
  near(result.orbitalDamage, oldOrbitalDamage, 1e-9);
  near(rival.defense, 80 - oldOrbitalDamage, 1e-9);
  assert.equal(stationedHulls(rival), 2 - oldHullsLost);
  if (oldHullsLost < 2) {
    const expectedHealth = 200 - attackerPower / defenderFactor;
    near(rival.fleetHealth, expectedHealth, 1e-9, "remainder damage persists as fleet health");
  } else {
    assert.equal(rival.fleetHealth, 0);
  }
  assertMaterials(sim);
});

test("damaged defender fleet loses hulls on accumulated health and keeps the remainder", () => {
  const { sim, rival } = orbitalFixture();
  rival.warships = 3;
  rival.fleetHealth = 250; // two full hulls + one at half health
  rival.defense = 0;
  const roll = predictedRoll(sim.rng);
  const attackerPower = 100 * 1.25 * (0.85 + roll * 0.5);
  const damage = attackerPower / 1.25;
  const expectedAfterHealth = Math.max(0, 250 - damage);
  const expectedHulls = expectedAfterHealth === 0 ? 0 : Math.ceil(expectedAfterHealth / 100);
  const result = resolveOrbitalBattle(sim, rival, 0, 1);
  assert.equal(result.defenderHullsLost, 3 - expectedHulls);
  assert.equal(stationedHulls(rival), expectedHulls);
  near(rival.fleetHealth, expectedHulls === 0 ? 0 : expectedAfterHealth, 1e-9);
  assert.equal(result.orbitalDamage, 0, "no defence damage while hulls survive");
  // Defender power uses damaged health: fewer attacker losses than a full 3-hull fleet.
  assert.ok(result.attackerHullsLost <= Math.floor((250 * 1.25) / (100 * 1.25)));
  assertMaterials(sim);
});

test("damaged attacker fights weaker, survivors keep capped damage, destroyed ships report zero", () => {
  // Survivor against gun-only defence: defenderPower 100 < attacker threshold 125.
  const sim = createSimulation();
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  neutralizeMods(sim);
  rival.warships = 0;
  rival.fleetHealth = 0;
  rival.defense = 100;
  const roll = predictedRoll(sim.rng);
  const baseRollFactor = 0.85 + roll * 0.5;
  const fullPower = 100 * 1.25 * baseRollFactor;
  const halfPower = fullPower * 0.5;
  const expectedDamage = Math.min(
    (100 / Math.max(1, halfPower + 100)) * 60,
    Math.max(0, 50 - 5),
  );
  const result = resolveOrbitalBattle(sim, rival, 0, 1, 50);
  assert.equal(result.attackerHullsLost, 0);
  near(result.attackerHealthAfter, 50 - expectedDamage, 1e-9);
  assert.ok(result.attackerHealthAfter >= 5 && result.attackerHealthAfter < 50);
  near(result.orbitalDamage, Math.min(100, halfPower), 1e-9, "power scaled by arriving health");
  assertMaterials(sim);

  // Default arriving health is the historical full-strength 100.
  const full = createSimulation();
  const fullRival = full.stars[1];
  assert.ok(intervene(full, fullRival.id, "seed").ok);
  neutralizeMods(full);
  fullRival.warships = 0;
  fullRival.defense = 100;
  const fullResult = resolveOrbitalBattle(full, fullRival, 0, 1);
  const fullDamage = Math.min((100 / Math.max(1, fullPower + 100)) * 60, 95);
  near(fullResult.attackerHealthAfter, 100 - fullDamage, 1e-9);

  // Destroyed attacker reports zero health.
  const dead = createSimulation();
  const deadRival = dead.stars[1];
  assert.ok(intervene(dead, deadRival.id, "seed").ok);
  neutralizeMods(dead);
  deadRival.warships = 0;
  deadRival.defense = 125;
  const deadResult = resolveOrbitalBattle(dead, deadRival, 0, 1, 80);
  assert.equal(deadResult.attackerHullsLost, 1);
  assert.equal(deadResult.attackerHealthAfter, 0);
});

test("production arrival passes ship health, persists it in transit and stations damaged hulls damaged", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  rival.warships = 0;
  rival.fleetHealth = 0;
  rival.defense = 100;
  stockPort(sim, sol, { metal: 100000, fuel: 100000 });
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  const ship = sim.ships.at(-1)!;
  ship.health = 40;
  ship.totalYears = 0.1;
  const roll = predictedRoll(sim.rng);
  const power = 100 * 1.25 * (0.85 + roll * 0.5) * 0.4;
  const damage = Math.min((100 / Math.max(1, power + 100)) * 60, 35);
  tick(sim, 0.1);
  assert.ok(sim.ships.includes(ship), "surviving damaged attacker redirects home");
  near(ship.health, 40 - damage, 1e-9);
  assert.ok(ship.health >= 5 && ship.health < 40);

  // A damaged ship arriving at a friendly world stations with its damage.
  const home = createSimulation();
  home.nextAutonomy = Infinity;
  home.nextWarReview = Infinity;
  const homeSol = home.stars[0];
  const homeRival = home.stars[1];
  moveNearSol(home, homeRival);
  assert.ok(intervene(home, homeRival.id, "seed").ok);
  homeRival.warships = 0;
  homeRival.fleetHealth = 0;
  homeSol.warships = 1;
  homeSol.fleetHealth = 100;
  assert.ok(dispatchShip(home, homeSol.id, homeRival.id, "warship").ok);
  const friendly = home.ships.at(-1)!;
  friendly.health = 37;
  friendly.totalYears = 0.1;
  homeRival.owner = 0; // captured while crossing (existing fixture pattern)
  tick(home, 0.1);
  assert.equal(home.ships.includes(friendly), false);
  assert.equal(homeRival.warships, 1);
  assert.equal(homeRival.fleetHealth, 37);
  assertMaterials(home);
});

test("sync clamps fleet health into the invariant range and damaged stationing clamps up", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  sol.warships = 2;
  sol.fleetHealth = 50;
  near(syncFleetHealth(sol), 100, 0, "under-floor positive health clamps up to (hulls-1)*100");
  sol.fleetHealth = 250;
  near(syncFleetHealth(sol), 200, 0, "over-full health clamps down to hulls*100");
  sol.fleetHealth = 150;
  near(syncFleetHealth(sol), 150, 0, "consistent damaged health is unchanged");

  // A 37-health hull joining a 150-health 2-hull fleet pools to 187,
  // which the sync clamp raises to the 3-hull floor of 200.
  const home = createSimulation();
  home.nextAutonomy = Infinity;
  home.nextWarReview = Infinity;
  const homeSol = home.stars[0];
  const homeRival = home.stars[1];
  moveNearSol(home, homeRival);
  assert.ok(intervene(home, homeRival.id, "seed").ok);
  homeRival.warships = 2;
  homeRival.fleetHealth = 150;
  homeSol.warships = 1;
  homeSol.fleetHealth = 100;
  assert.ok(dispatchShip(home, homeSol.id, homeRival.id, "warship").ok);
  const ship = home.ships.at(-1)!;
  ship.health = 37;
  ship.totalYears = 0.1;
  homeRival.owner = 0;
  tick(home, 0.1);
  assert.equal(homeRival.warships, 3);
  near(homeRival.fleetHealth, 200, 0);
  assertMaterials(home);
});

test("fleet repair spends metal above the colony floor at the yearly rate and never below it", () => {
  assert.equal(COLONY_METAL_FLOOR, 220);
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  emptyStar(sim, sol);
  sol.warships = 1;
  sol.fleetHealth = 40;
  sol.defense = 125; // at cap: no orbital-repair spend muddies the ledger delta
  sol.fortifications = FORTIFICATION_CAP; // at cap: no fortification spend either
  stockPort(sim, sol, { metal: 1000 });
  const consumedBefore = sim.ledger.consumed.metal;
  tick(sim, 1);
  near(sol.fleetHealth, 40 + FLEET_REPAIR_PER_YEAR, 1e-9);
  near(sim.ledger.consumed.metal - consumedBefore, FLEET_REPAIR_PER_YEAR, 1e-9);
  assertMaterials(sim);

  const poor = createSimulation();
  poor.nextAutonomy = Infinity;
  poor.nextWarReview = Infinity;
  const poorSol = poor.stars[0];
  emptyStar(poor, poorSol);
  poorSol.warships = 1;
  poorSol.fleetHealth = 40;
  poorSol.defense = 125;
  poorSol.fortifications = FORTIFICATION_CAP;
  stockPort(poor, poorSol, { metal: COLONY_METAL_FLOOR }); // exactly at the floor: no repair
  tick(poor, 1);
  near(poorSol.fleetHealth, 40, 0);
  assertMaterials(poor);
});

test("orbital arrival log reports hull losses, defence damage, salvage and survivor health", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  rival.warships = 1;
  rival.fleetHealth = 100;
  rival.defense = 100;
  sim.research.completed.push("kinetic-fleets");
  stockPort(sim, sol, { metal: 100000, fuel: 100000 });
  assert.ok(dispatchShip(sim, sol.id, rival.id, "warship").ok);
  const ship = sim.ships.at(-1)!;
  ship.totalYears = 0.1;
  tick(sim, 0.1);
  const message = sim.events
    .map((e) => e.message)
    .find((m) => m.includes(ship.name) && m.includes("battle of"));
  assert.ok(message, `orbital report logged: ${sim.events[0]?.message}`);
  assert.ok(message!.includes("attacker hulls lost:"), message);
  assert.ok(message!.includes("defender hulls lost:"), message);
  assert.ok(message!.includes("defence damage:"), message);
  assert.ok(message!.includes("salvage credited:"), message);
  const salvage = /salvage credited: ([\d.]+) kt/.exec(message!);
  assert.ok(salvage, message);
  // Both hulls fall in this fixture (existing Task-3 numbers): 2 x 76 kt.
  near(Number(salvage![1]), 2 * SALVAGE_METAL_PER_HULL, 0);
  if (sim.ships.includes(ship)) {
    const health = /attacker ship health: ([\d.]+)%/.exec(message!);
    assert.ok(health, message);
    near(Number(health![1]), Math.round(ship.health), 0);
  }
  assertMaterials(sim);
});

function groundFixture(habitability: number, fortifications: number) {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  sol.habitability = habitability;
  sol.fortifications = fortifications;
  sol.population = 30;
  sol.troops = 0.1;
  sol.invasion = {
    factionId: rival.owner,
    troops: 0.1,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
    landedYear: sim.year,
  };
  sim.ledger.initial.metal += 1000;
  sim.ledger.initial.fuel += 1000;
  sim.ledger.initial.food += 1000;
  return { sim, sol, rival };
}

test("ground battle returns a per-tick summary and accumulates invasion siege totals", () => {
  const { sim, sol } = groundFixture(1, 0);
  const summary = resolveGroundBattle(sim, sol, 1);
  near(summary.defenderLoss, 0.1 * GROUND_DEFENDER_LOSS_PER_INVADER_YEAR, 1e-9);
  near(summary.invaderLoss, 0.1 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR, 1e-9);
  near(
    summary.collateral,
    (summary.defenderLoss + summary.invaderLoss) * GROUND_COLLATERAL_FRACTION,
    1e-9,
  );
  near(summary.durationYears, 1, 0);
  near(sol.invasion!.casualtiesTaken!, summary.invaderLoss, 1e-9);
  near(sol.invasion!.defenderLossesDealt!, summary.defenderLoss, 1e-9);
  near(sol.invasion!.collateralTaken!, summary.collateral, 1e-9);
  near(
    sol.invasion!.salvageRecovered!,
    (summary.defenderLoss + summary.invaderLoss) *
      TROOP_EQUIPMENT_METAL_PER_UNIT *
      SALVAGE_EQUIPMENT_FRACTION,
    1e-9,
  );
  assert.equal(sol.invasion!.landedYear, sim.year);
  assertMaterials(sim);
});

test("enemy landing stamps landedYear and zeroed siege totals on the new invasion", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const { rival, ship } = launchEnemyTransport(sim, 0.1);
  emptyStar(sim, rival);
  rival.population = 10;
  rival.troops = 0;
  rival.defense = 0;
  rival.warships = 0;
  rival.fleetHealth = 0;
  rival.facilities.find((f) => f.kind === "farm")!.inventory.food = 1000;
  sim.ledger.initial.food += 1000;
  ship.totalYears = 0.1;
  tick(sim, 0.1);
  assert.equal(rival.invasion?.factionId, 0);
  near(rival.invasion!.landedYear!, sim.year, 1e-9);
  near(rival.invasion!.casualtiesTaken!, 0, 0);
  near(rival.invasion!.defenderLossesDealt!, 0, 0);
  assertMaterials(sim);
});

test("tick capture log reports whole-siege battle losses, civilians, salvage and duration", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  assert.ok(intervene(sim, rival.id, "seed").ok);
  emptyStar(sim, sol);
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 }); // garrison supplied: losses are battle losses
  sol.population = 10;
  sol.troops = 0.1;
  sol.fortifications = FORTIFICATION_CAP; // capped: no fortification building muddies the tick
  sol.invasion = {
    factionId: rival.owner,
    troops: 1.0,
    supplies: { ore: 0, metal: 100000, fuel: 100000, food: 100000, science: 0 },
    landedYear: sim.year - 5,
    casualtiesTaken: 0.2,
    defenderLossesDealt: 0.3,
    collateralTaken: 0.1,
    salvageRecovered: 7,
  };
  sim.ledger.initial.metal += 100000;
  sim.ledger.initial.fuel += 100000;
  sim.ledger.initial.food += 100000;
  tick(sim, 1);
  assert.equal(sol.owner, rival.owner, "garrison collapsed inside the tick");
  const message = sim.events
    .map((e) => e.message)
    .find((m) => m.includes("captured") && m.includes(sol.name));
  assert.ok(message, `capture logged: ${sim.events[0]?.message}`);
  assert.ok(message!.includes("Battle losses during the siege: invader"), message);
  assert.ok(/defender [\d.]+; civilians/.test(message!), message);
  assert.ok(message!.includes("civilians"), message);
  assert.ok(message!.includes("salvage"), message);
  assert.ok(/siege ([\d.]+) years/.test(message!), message);
  const years = Number(/siege ([\d.]+) years/.exec(message!)![1]);
  assert.ok(years >= 5, `duration includes the pre-fixture siege: ${message}`);
  const invaderLosses = Number(/Battle losses during the siege: invader ([\d.]+), defender/.exec(message!)![1]);
  assert.ok(invaderLosses > 0.2, `siege total grows past the snapshot: ${message}`);
  const defenderLosses = Number(/defender ([\d.]+); civilians/.exec(message!)![1]);
  assert.ok(defenderLosses > 0.3, `defender siege total grows too: ${message}`);
  assertMaterials(sim);
});

test("fortifications build from metal above the floor, stop at the floor and cap out", () => {
  assert.equal(FORTIFICATION_CAP, 200);
  assert.equal(FORTIFICATION_BUILD_PER_YEAR, 5);
  const rich = createSimulation();
  rich.nextAutonomy = Infinity;
  rich.nextWarReview = Infinity;
  const richSol = rich.stars[0];
  emptyStar(rich, richSol);
  richSol.defense = 125;
  richSol.fortifications = 0;
  stockPort(rich, richSol, { metal: 1000 });
  const consumedBefore = rich.ledger.consumed.metal;
  tick(rich, 1);
  near(richSol.fortifications, FORTIFICATION_BUILD_PER_YEAR, 1e-9);
  near(
    rich.ledger.consumed.metal - consumedBefore,
    FORTIFICATION_BUILD_PER_YEAR * DEFENSE_METAL_PER_POINT,
    1e-9,
  );
  assertMaterials(rich);

  const poor = createSimulation();
  poor.nextAutonomy = Infinity;
  poor.nextWarReview = Infinity;
  const poorSol = poor.stars[0];
  emptyStar(poor, poorSol);
  poorSol.defense = 125;
  poorSol.fortifications = 0;
  stockPort(poor, poorSol, { metal: COLONY_METAL_FLOOR });
  tick(poor, 1);
  near(poorSol.fortifications, 0, 0, "no building at the metal floor");
  assertMaterials(poor);

  const capped = createSimulation();
  capped.nextAutonomy = Infinity;
  capped.nextWarReview = Infinity;
  const cappedSol = capped.stars[0];
  emptyStar(capped, cappedSol);
  cappedSol.defense = 125;
  cappedSol.fortifications = 198;
  stockPort(capped, cappedSol, { metal: 1000 });
  tick(capped, 1);
  near(cappedSol.fortifications, FORTIFICATION_CAP, 0);
  assertMaterials(capped);
});

test("siege damages fortifications, capture halves the survivors, and defenders hit harder", () => {
  assert.equal(FORTIFICATION_SIEGE_DAMAGE_PER_INVADER_YEAR, 0.5);
  // Siege damage without capture: fort 100, invaders 10 over 1y -> -5 points.
  const siege = createSimulation();
  const siegeSol = siege.stars[0];
  const siegeRival = siege.stars[1];
  assert.ok(intervene(siege, siegeRival.id, "seed").ok);
  siegeSol.habitability = 1;
  siegeSol.fortifications = 100;
  siegeSol.population = 30;
  siegeSol.troops = 10;
  siegeSol.invasion = {
    factionId: siegeRival.owner,
    troops: 10,
    supplies: { ore: 0, metal: 100000, fuel: 100000, food: 100000, science: 0 },
  };
  siege.ledger.initial.metal += 100000;
  siege.ledger.initial.fuel += 100000;
  siege.ledger.initial.food += 100000;
  resolveGroundBattle(siege, siegeSol, 1);
  assert.equal(siegeSol.owner, 0, "garrison still holds");
  near(siegeSol.fortifications, 100 - 10 * 0.5 * 1, 1e-9);
  assertMaterials(siege);

  // Capture halves what siege damage left: 101 - 0.05 -> floor(100.95 / 2) = 50.
  const cap = createSimulation();
  const capSol = cap.stars[0];
  const capRival = cap.stars[1];
  assert.ok(intervene(cap, capRival.id, "seed").ok);
  capSol.habitability = 1;
  capSol.fortifications = 101;
  capSol.population = 10;
  capSol.troops = 0.01;
  capSol.invasion = {
    factionId: capRival.owner,
    troops: 0.1,
    supplies: { ore: 0, metal: 1000, fuel: 1000, food: 1000, science: 0 },
  };
  cap.ledger.initial.metal += 1000;
  cap.ledger.initial.fuel += 1000;
  cap.ledger.initial.food += 1000;
  resolveGroundBattle(cap, capSol, 1);
  assert.equal(capSol.owner, capRival.owner);
  near(capSol.fortifications, 50, 0);
  near(sanitizedFortifications(capSol), 50, 0);
  assertMaterials(cap);

  // Comparative loss rates: fortified defenders inflict exactly the multiplier more.
  const plain = groundFixture(1, 0);
  const plainSummary = resolveGroundBattle(plain.sim, plain.sol, 1);
  const walled = groundFixture(1, FORTIFICATION_CAP);
  const walledSummary = resolveGroundBattle(walled.sim, walled.sol, 1);
  near(walledSummary.invaderLoss / plainSummary.invaderLoss, 2, 1e-9);
  near(walledSummary.defenderLoss, plainSummary.defenderLoss, 1e-9);
  assert.equal(sanitizedFortifications(plain.sol), 0);
});

test("harsh terrain strengthens defenders multiplicatively with fortifications", () => {
  assert.equal(TERRAIN_DEFENDER_BONUS, 0.5);
  const mild = groundFixture(1, 0);
  const mildSummary = resolveGroundBattle(mild.sim, mild.sol, 1);
  const harsh = groundFixture(0, 0);
  const harshSummary = resolveGroundBattle(harsh.sim, harsh.sol, 1);
  near(mildSummary.invaderLoss, 0.1 * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR, 1e-9);
  near(harshSummary.invaderLoss, mildSummary.invaderLoss * 1.5, 1e-9);
  near(harshSummary.defenderLoss, mildSummary.defenderLoss, 1e-9);
  // Combined multiplier is the product, not the sum.
  const harshWalled = groundFixture(0, FORTIFICATION_CAP);
  near(groundDefenderMultiplier(harshWalled.sol), (1 + 0.5) * (1 + 200 / 200), 1e-9);
  const combinedSummary = resolveGroundBattle(harshWalled.sim, harshWalled.sol, 1);
  near(combinedSummary.invaderLoss, mildSummary.invaderLoss * 3, 1e-9);
  assertMaterials(harshWalled.sim);
});

test("fleet health and fortifications migrate, default and persist; seed, supernova and founding clear them", () => {
  const source = createSimulation(7);
  const legacy = JSON.parse(saveSimulation(source));
  legacy.stars[0].warships = 2;
  delete legacy.stars[0].fleetHealth;
  delete legacy.stars[0].fortifications;
  legacy.stars[1].warships = 2;
  legacy.stars[1].fleetHealth = 150;
  legacy.stars[1].fortifications = 37;
  legacy.stars[2].warships = 2;
  legacy.stars[2].fleetHealth = -50;
  legacy.stars[2].fortifications = -3;
  legacy.stars[3].warships = 2;
  legacy.stars[3].fleetHealth = 999;
  const loaded = loadSimulation(JSON.stringify(legacy))!;
  assert.ok(loaded);
  near(loaded.stars[0].fleetHealth, 200, 0, "missing health defaults to full hulls");
  near(loaded.stars[0].fortifications, 0, 0, "missing fortifications default to zero");
  near(loaded.stars[1].fleetHealth, 150, 0, "damaged health survives migration");
  near(loaded.stars[1].fortifications, 37, 0);
  near(loaded.stars[2].fleetHealth, 0, 0, "negative health clamps to zero");
  near(loaded.stars[2].fortifications, 0, 0, "negative fortifications clamp to zero");
  near(loaded.stars[3].fleetHealth, 200, 0, "over-full health clamps to the hulls");
  assertMaterials(loaded);

  // Damaged values round-trip through save/load.
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  sol.warships = 2;
  sol.fleetHealth = 150;
  sol.fortifications = 37;
  for (const s of sim.stars) syncWorlds(s);
  const restored = loadSimulation(saveSimulation(sim))!;
  const restoredSol = restored.stars[0];
  near(restoredSol.fleetHealth, 150, 0);
  near(restoredSol.fortifications, 37, 0);
  assertMaterials(restored);

  // Creation defaults.
  const fresh = createSimulation();
  for (const star of fresh.stars) {
    assert.equal(star.fleetHealth, 0, `${star.id} creation fleet health`);
    assert.equal(star.fortifications, 0, `${star.id} creation fortifications`);
  }

  // Seed and supernova clear both fields with the hulls.
  const target = fresh.stars.find((s) => s.owner < 0)!;
  target.warships = 5;
  target.fleetHealth = 500;
  target.fortifications = 80;
  assert.ok(intervene(fresh, target.id, "seed").ok);
  assert.equal(target.warships, 0);
  assert.equal(target.fleetHealth, 0);
  assert.equal(target.fortifications, 0);
  target.warships = 5;
  target.fleetHealth = 500;
  target.fortifications = 80;
  target.occupation = {
    by: 0,
    since: fresh.year,
    resistance: 40,
    compliance: 10,
    policy: "lenient",
  };
  target.fleetHonors = ["Held at Target"];
  target.fleetVeterancy = 3;
  assert.ok(intervene(fresh, target.id, "supernova").ok);
  assert.equal(target.fleetHealth, 0);
  assert.equal(target.fortifications, 0);
  assert.equal(target.occupation, undefined, "occupation cleared on supernova");
  assert.equal(target.fleetHonors, undefined, "fleet honors cleared on supernova");
  assert.equal(target.fleetVeterancy, undefined, "fleet veterancy cleared on supernova");
});

test("inspector defence section shows fortifications only when built", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const render = () =>
    renderToString(
      React.createElement(AtlasInspector, {
        sim,
        star: sol,
        nav: { level: "system", starId: sol.id, worldIndex: 0, zoom: 1, scaleLabel: "" },
        inspected: null,
        speed: 1,
        followId: null,
        shipViewActive: false,
        onInspectShip: () => {},
        onFollow: () => {},
        onClose: () => {},
        onClear: () => {},
        onNavigate: () => {},
        onInspect: () => {},
        onOverview: () => {},
      }),
    ).replace(/<!-- -->/g, "");
  sol.fortifications = 0;
  assert.ok(!render().includes("Fortifications"), "no row without fortifications");
  sol.fortifications = 37;
  const html = render();
  assert.ok(html.includes("Fortifications"), "defence section lists fortifications");
  assert.ok(html.includes("37"), `points shown: ${html.slice(0, 400)}`);
});

// --- Performance pass Task 3: spatial + planner caches ---

test("nearestNeighbourSystems cache invalidates on position, destroyed, id and membership changes", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const nearStar = sim.stars[1];
  const farStar = sim.stars[2];
  const deadStar = sim.stars[3];
  sol.x = 0;
  sol.y = 0;
  nearStar.x = 0.02;
  nearStar.y = 0;
  farStar.x = 0.1;
  farStar.y = 0;
  deadStar.x = 0.01;
  deadStar.y = 0;
  deadStar.destroyed = true;
  for (let i = 4; i < sim.stars.length; i++) {
    sim.stars[i].x = 100 + i * 10;
    sim.stars[i].y = 100;
  }
  const reference = (star: Star, count: number) =>
    sim.stars
      .filter((other) => other.id !== star.id && !other.destroyed)
      .map((other) => ({ other, distance: distanceLY(star, other) }))
      .sort(
        (a, b) =>
          a.distance - b.distance || a.other.id.localeCompare(b.other.id),
      )
      .slice(0, count)
      .map(({ other }) => other.id);
  const check = (label: string) => {
    assert.deepEqual(
      nearestNeighbourSystems(sim, sol, 4).map((star) => star.id),
      reference(sol, 4),
      label,
    );
  };

  check("initial cached read");
  check("second cached read");
  assert.deepEqual(
    nearestNeighbourSystems(sim, sol, 4).map((star) => star.id),
    [nearStar.id, farStar.id, sim.stars[4].id, sim.stars[5].id],
  );
  nearStar.x = 0.2;
  check("x mutation");
  assert.equal(nearestNeighbourSystems(sim, sol, 2)[0].id, farStar.id);
  deadStar.destroyed = false;
  check("destroyed flag mutation");
  assert.equal(nearestNeighbourSystems(sim, sol, 2)[0].id, deadStar.id);
  deadStar.y = 0.05;
  check("y mutation");
  const originalId = farStar.id;
  farStar.id = "aaa-far";
  check("id mutation");
  farStar.id = originalId;
  check("id restored");
  const added: Star = { ...nearStar, id: "aaa-added", x: 0.005, y: 0 };
  sim.stars.push(added);
  check("membership growth");
  assert.equal(nearestNeighbourSystems(sim, sol, 2)[0].id, "aaa-added");
  sim.stars.pop();
  check("membership shrink");
});

test("frontier pairs preserve nearest-foreign-port travel-year ties and floor ordering", () => {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const left = sim.stars[1];
  const right = sim.stars[2];
  for (let i = 3; i < sim.stars.length; i++) {
    sim.stars[i].x = 100 + i * 10;
    sim.stars[i].y = 100;
  }
  sol.x = 0;
  sol.y = 0;
  left.x = 0.02;
  left.y = 0;
  right.x = -0.02;
  right.y = 0;
  assert.ok(intervene(sim, left.id, "seed").ok);
  assert.ok(intervene(sim, right.id, "seed").ok);
  const leftId = left.owner;
  const rightId = right.owner;
  assert.ok(left.id < right.id);
  const solLeft = relationFor(sim, 0, leftId)!;
  const solRight = relationFor(sim, 0, rightId)!;
  const leftRight = relationFor(sim, leftId, rightId)!;
  for (const relation of [solLeft, solRight, leftRight]) {
    relation.status = "accord";
    relation.sinceYear = sim.year;
    relation.grievance = 0;
    relation.pressure = 0;
  }

  reviewWar(sim);

  // Sol's tie between left/right breaks to the smaller foreign star id (left).
  assert.equal(solLeft.pressure, BORDER_PRESSURE_PER_REVIEW);
  // Right's floored 2-year ties with both Sol and left also pick the smaller
  // star id ("arcturus" < "sol"), so right borders left and not Sol.
  assert.equal(solRight.pressure, 0);
  assert.equal(leftRight.pressure, BORDER_PRESSURE_PER_REVIEW);
});

test("port distance table years match travelYears including the 2-year floor", () => {
  const sim = createSimulation();
  const sol = sim.stars[0];
  const rival = sim.stars[1];
  moveNearSol(sim, rival);
  assert.ok(intervene(sim, rival.id, "seed").ok);
  const outpost = sim.stars[2];
  outpost.x = sol.x + 0.001;
  outpost.y = sol.y;
  assert.ok(intervene(sim, outpost.id, "seed").ok);
  const ports = sim.stars.filter(
    (star) =>
      star.owner >= 0 &&
      !star.destroyed &&
      star.facilities.some((facility) => facility.kind === "port"),
  );
  assert.ok(ports.length >= 3);
  for (const [label, stars] of [
    ["varied", ports],
    ["floored", ports],
  ] as const) {
    if (label === "floored") {
      outpost.x = sol.x + 0.0005;
      outpost.y = sol.y;
    }
    const table = new PortDistanceTable(sim, stars);
    const solIndex = table.index.get(sol)!;
    const outpostIndex = table.index.get(outpost)!;
    for (let i = 0; i < stars.length; i++) {
      for (let j = 0; j < stars.length; j++) {
        assert.equal(
          table.distanceBetween(i, j),
          i === j ? 0 : distanceLY(stars[i], stars[j]),
          `${label} distance ${i}->${j}`,
        );
        assert.equal(
          table.yearsBetween(i, j),
          travelYears(sim, stars[i], stars[j]),
          `${label} years ${i}->${j}`,
        );
      }
    }
    if (label === "floored") {
      assert.equal(table.yearsBetween(solIndex, outpostIndex), 2);
      assert.equal(table.yearsBetween(outpostIndex, solIndex), 2);
    }
  }
  assert.equal(yearsFrom(0.1, 0.2), 2);
  assert.equal(yearsFrom(10, 0.2), 50);
});

function convoyFixture() {
  const sim = createSimulation();
  sim.nextAutonomy = Infinity;
  const sol = sim.stars[0];
  const enemy = sim.stars[1];
  const front = sim.stars[2];
  const rear = sim.stars[3];
  assert.ok(intervene(sim, enemy.id, "seed").ok);
  assert.ok(intervene(sim, front.id, "seed").ok);
  assert.ok(intervene(sim, rear.id, "seed").ok);
  front.owner = 0;
  rear.owner = 0;
  for (let i = 0; i < sim.stars.length; i++) {
    const star = sim.stars[i];
    if (star !== sol && star !== enemy && star !== front && star !== rear) {
      star.x = 100 + i * 10;
      star.y = 100;
    }
  }
  sol.x = 0;
  sol.y = 0;
  front.x = 0.02;
  front.y = 0;
  enemy.x = 0.04;
  enemy.y = 0;
  rear.x = -0.2;
  rear.y = 0;
  const frontPort = portOf(front);
  for (const resource of RESOURCES) frontPort.inventory[resource] = 0;
  stockPort(sim, sol, { food: 100000, fuel: 100000, metal: 100000 });
  stockPort(sim, rear, { food: 100000, fuel: 100000, metal: 100000 });
  return { sim, sol, enemy, front, rear };
}

test("convoy ship index suppresses inbound duplicates and rear-most candidate parity holds", () => {
  const { sim, sol, front, rear } = convoyFixture();
  reviewWar(sim);
  const sent = sim.ships.filter(
    (ship) =>
      ship.kind === "freighter" &&
      ship.owner === 0 &&
      ship.destination === front.id,
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].origin, rear.id, "rear-most surplus port is chosen");

  // A second review sees the freighter already inbound and queues nothing new.
  reviewWar(sim);
  const afterSecond = sim.ships.filter(
    (ship) =>
      ship.kind === "freighter" &&
      ship.owner === 0 &&
      ship.destination === front.id,
  );
  assert.equal(afterSecond.length, 1);

  // A pre-existing freighter (indexed before the review) also suppresses the
  // dispatch that would otherwise come from the rear port.
  const existing = convoyFixture();
  assert.ok(dispatchShip(existing.sim, existing.sol.id, existing.front.id, "freighter").ok);
  reviewWar(existing.sim);
  const toFront = existing.sim.ships.filter(
    (ship) =>
      ship.kind === "freighter" &&
      ship.owner === 0 &&
      ship.destination === existing.front.id,
  );
  assert.equal(toFront.length, 1);
  assert.equal(toFront[0].origin, existing.sol.id);

  // Isolated sanity: the rear port's foreign distance exceeds Sol's, which is
  // why it wins the rear-most ordering in the fixture above.
  assert.ok(Math.abs(rear.x - existing.enemy.x) > Math.abs(sol.x - existing.enemy.x));
});

test("tick stepBudget slices the fixed-step sequence bit-identically", () => {
  const hash = (sim: Simulation) =>
    createHash("sha256").update(JSON.stringify(sim)).digest("hex");

  // Whole-year slicing: one tick(a, 50) call ≡ five calls of
  // tick(b, 10, { stepBudget: 100 }) (500 fixed 0.1-year steps in both).
  const a = createSimulation(7);
  const b = createSimulation(7);
  const startYear = a.year;
  tick(a, 50);
  for (let i = 0; i < 5; i++) tick(b, 10, { stepBudget: 100 });
  assert.equal(a.year, startYear + 50);
  assert.equal(b.year, a.year);
  assert.equal(b.remainder, a.remainder);
  assert.equal(b.rng, a.rng);
  assert.equal(hash(b), hash(a));

  // Fractional boundary: tick(c, 0.3) ≡ three one-step calls of 0.1y; the
  // third step relies on the existing 1e-9 remainder tolerance.
  const c = createSimulation(7);
  const d = createSimulation(7);
  tick(c, 0.3);
  for (let i = 0; i < 3; i++) tick(d, 0.1, { stepBudget: 1 });
  assert.ok(Math.abs(c.year - (startYear + 0.3)) < 1e-9);
  assert.equal(d.year, c.year);
  assert.equal(d.remainder, c.remainder);
  assert.equal(d.rng, c.rng);
  assert.equal(hash(d), hash(c));

  // Budget-truncated call leaves the remainder intact (0.35 - 0.1 = 0.25);
  // a following call with 0.35y more matches one unsliced 0.7y tick.
  const e = createSimulation(7);
  const f = createSimulation(7);
  tick(e, 0.35, { stepBudget: 1 });
  assert.ok(Math.abs(e.year - (startYear + 0.1)) < 1e-9);
  assert.equal(e.remainder, 0.35 - 0.1);
  tick(e, 0.35);
  tick(f, 0.7);
  assert.ok(Math.abs(e.year - (startYear + 0.7)) < 1e-9);
  assert.equal(e.remainder, f.remainder);
  assert.equal(e.rng, f.rng);
  assert.equal(hash(e), hash(f));

  // Truncation mid-call with a carried remainder: 0.7y capped at 3 steps,
  // then the remaining 0.3y request, matches one unsliced 1.0y tick.
  const g = createSimulation(7);
  const h = createSimulation(7);
  tick(g, 0.7, { stepBudget: 3 });
  assert.ok(Math.abs(g.year - (startYear + 0.3)) < 1e-9);
  tick(g, 0.3);
  tick(h, 1.0);
  assert.ok(Math.abs(g.year - (startYear + 1.0)) < 1e-9);
  assert.equal(g.remainder, h.remainder);
  assert.equal(g.rng, h.rng);
  assert.equal(hash(g), hash(h));

  // Longer run crossing war reviews/autonomy/colony events (~200y): each
  // 20y block is requested as a 15y call capped at 75 steps (7.5y run,
  // 7.5y left in remainder) followed by a 5y call that catches up the rest.
  const m = createSimulation(7);
  const n = createSimulation(7);
  tick(m, 200);
  for (let i = 0; i < 10; i++) {
    tick(n, 15, { stepBudget: 75 });
    tick(n, 5);
  }
  assert.equal(n.year, m.year);
  assert.equal(n.remainder, m.remainder);
  assert.equal(n.rng, m.rng);
  assert.equal(hash(n), hash(m));

  // Zero budget runs nothing and leaves the whole request in remainder.
  const z = createSimulation(7);
  tick(z, 0.25, { stepBudget: 0 });
  assert.equal(z.year, startYear);
  assert.equal(z.remainder, 0.25);
});

// --- Fun-pass modifier call sites ---

test("mineOutput modifier scales ore production in a quiet Sol tick", () => {
  const oreMined = (mineOutput: number) => {
    const sim = createSimulation(7);
    neutralizeMods(sim);
    sim.nextAutonomy = Infinity;
    sim.nextWarReview = Infinity;
    sim.factions[0].mods!.mineOutput = mineOutput;
    const before = sim.ledger.produced.ore;
    tick(sim, 10);
    return sim.ledger.produced.ore - before;
  };
  const baseline = oreMined(1);
  const boosted = oreMined(2);
  assert.ok(baseline > 0, `Sol's mine produces ore (${baseline})`);
  near(boosted / baseline, 2, 1e-9);
});

test("warshipTechFactor multiplies faction and ruler shipStrength modifiers", () => {
  const sim = createSimulation(7);
  const terran = sim.factions[0];
  terran.mods!.shipStrength = 1;
  terran.leaderMods = { aggression: 1, garrisonCap: 1, shipStrength: 1 };
  const baseline = warshipTechFactor(sim, 0);
  near(baseline, 1.25, 1e-12);
  terran.mods!.shipStrength = 1.2;
  terran.leaderMods.shipStrength = 1.1;
  near(warshipTechFactor(sim, 0), baseline * 1.2 * 1.1, 1e-12);
});

test("garrisonCapFraction multiplies faction and ruler garrisonCap modifiers", () => {
  const sim = createSimulation(7);
  const terran = sim.factions[0];
  const sol = sim.stars[0];
  terran.mods!.garrisonCap = 1;
  terran.leaderMods = { aggression: 1, garrisonCap: 1, shipStrength: 1 };
  const baseline = garrisonCapFraction(sim, terran, sol);
  near(baseline, MOBILIZATION_PEACE_FRACTION, 1e-12);
  terran.mods!.garrisonCap = 1.3;
  terran.leaderMods.garrisonCap = 1.15;
  near(
    garrisonCapFraction(sim, terran, sol),
    baseline * 1.3 * 1.15,
    1e-12,
  );
});
