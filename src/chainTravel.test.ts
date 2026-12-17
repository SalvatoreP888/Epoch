import assert from "node:assert/strict";
import test from "node:test";
import {
  createNewGalaxy,
  createSimulation,
  dispatchShip,
  distanceLY,
  emptyCargo,
  getInventory,
  loadSimulation,
  materialTotals,
  PortDistanceTable,
  redirectVessel,
  RESOURCES,
  saveSimulation,
  tick,
  travelYears,
  type Facility,
  type Simulation,
  type Star,
} from "./sim";
import {
  chainJumpYears,
  chainJumpYearsForSpeed,
  fuelCapacityForKind,
  laneEdgesForStars,
  laneGraph,
  planVoyage,
  planVoyagesFrom,
  previewVoyage,
} from "./hyperlanes";
import { startingAlienSpecies } from "./initialGalaxy";
import { generateChainGalaxy } from "./chainGalaxy";
import { syncWorlds } from "./worlds";

const approx = (actual: number, expected: number, tolerance = 1e-9, label = "") =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label} expected ${expected} (±${tolerance}), got ${actual}`,
  );

const keyOfPair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

function testPort(star: Star): Facility {
  return {
    id: `${star.id}-test-port`,
    kind: "port",
    name: "Orbital freight terminal",
    inventory: { ore: 0, metal: 5000, fuel: 5000, food: 5000, science: 0 },
    production: 0,
    worldIndex: 0,
    location: "orbit",
  };
}

function givePort(star: Star) {
  star.owner = 0;
  star.destroyed = false;
  star.facilities = [testPort(star)];
  star.haulers = [];
  star.stocks = getInventory(star);
}

function clearStar(star: Star) {
  star.owner = -1;
  star.facilities = [];
  star.haulers = [];
  star.receipts = [];
  star.worlds = [];
  star.population = 0;
  star.troops = 0;
  star.warships = 0;
  star.fleetHealth = 0;
  star.defense = 0;
  star.fortifications = 0;
  star.salvageMetal = 0;
  star.humanShare = 0;
  star.stocks = emptyCargo();
  star.destroyed = false;
  delete star.invasion;
  delete star.settlement;
  delete star.occupation;
}

/**
 * Build a controlled contiguous chain stretch inside a real chain galaxy.
 * With `fromSol`, Sol stays the developed origin and offsets 1..length are
 * cleared; every `portEvery`-th intermediate star becomes an owned port and
 * the final star is an unclaimed target. Otherwise the stretch starts at chain
 * position 0 and every `portEvery`-th star (origin included, before target)
 * is an owned port.
 */
function chainSegmentFixture(
  seed: number,
  options: { fromSol: boolean; length: number; portEvery?: number },
) {
  const sim = createNewGalaxy(seed);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  sim.ships = [];
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
  const graph = laneGraph(sim);
  const order = graph.order!;
  const index = graph.index!;
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const sol = sim.stars.find((star) => star.id === "sol")!;
  const solPosition = index.get(sol.id)!;
  let startPosition = 0;
  let direction = 1;
  if (options.fromSol) {
    startPosition = solPosition;
    direction = startPosition + options.length < order.length ? 1 : -1;
  }
  const path: Star[] = [];
  for (let offset = 0; offset <= options.length; offset++) {
    const position = startPosition + direction * offset;
    if (position < 0 || position >= order.length)
      throw new Error("chain fixture exceeds chain bounds");
    path.push(byId.get(order[position])!);
  }
  const portEvery = options.portEvery ?? 3;
  for (let offset = options.fromSol ? 1 : 0; offset < options.length; offset++) {
    const star = path[offset];
    clearStar(star);
    if (offset % portEvery === 0) givePort(star);
  }
  const target = path[options.length];
  clearStar(target);
  return { sim, graph, order, index, path, origin: path[0], target, sol };
}

test("chainJumpYearsForSpeed follows the drive-based hop duration table", () => {
  approx(chainJumpYearsForSpeed(0.2), 9.316718, 1e-5, "drive 0.2");
  approx(chainJumpYearsForSpeed(0.4), 8.205267, 1e-5, "drive 0.4");
  approx(chainJumpYearsForSpeed(0.75), 6.803848, 1e-5, "drive 0.75");
  approx(chainJumpYearsForSpeed(0.95), 6.151923, 1e-5, "drive 0.95");
  approx(chainJumpYearsForSpeed(120), 3.920819, 1e-5, "antimatter 120");
  assert.equal(chainJumpYearsForSpeed(1500), 3);
  assert.equal(chainJumpYearsForSpeed(0), 12);
  assert.ok(chainJumpYearsForSpeed(0.2) > 9);
  assert.ok(chainJumpYearsForSpeed(1500) >= 3);
  const sim = createNewGalaxy(7);
  approx(chainJumpYears(sim, 0), chainJumpYearsForSpeed(0.2), 1e-12);
  approx(
    chainJumpYears(sim, 1),
    chainJumpYearsForSpeed(startingAlienSpecies()[0].drive),
    1e-12,
  );
});

test("chain galaxy lane graph is one connected chain with degree <= 2 and chain order is a permutation", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.galaxy, "chain");
  assert.ok(sim.stars.length >= 1000 && sim.stars.length <= 1400);
  assert.ok(sim.stars.every((star) => !star.id.startsWith("survey-")));
  const graph = laneGraph(sim);
  assert.ok(graph.order);
  assert.ok(graph.index);
  const { order, index, edges, neighbors } = graph;
  const n = order.length;
  assert.equal(n, sim.stars.length);
  assert.equal(new Set(order).size, n, "chain order is a permutation");
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  for (let i = 0; i < n; i++) {
    assert.ok(byId.has(order[i]));
    assert.equal(index.get(order[i]), i);
  }
  assert.equal(edges.length, n - 1, "a chain over n stars has n-1 edges");
  const edgeKeys = new Set(edges.map((edge) => keyOfPair(edge.a, edge.b)));
  assert.equal(edgeKeys.size, n - 1, "no duplicate edges");
  for (let i = 1; i < n; i++) {
    const a = order[i - 1];
    const b = order[i];
    assert.ok(edgeKeys.has(keyOfPair(a, b)), `edge ${a}-${b}`);
    const from = byId.get(a)!;
    const to = byId.get(b)!;
    const edge = edges.find((candidate) => keyOfPair(candidate.a, candidate.b) === keyOfPair(a, b))!;
    approx(edge.distanceLY, distanceLY(from, to), 1e-9, "edge distance");
  }
  for (const id of order) {
    const list = neighbors.get(id)!;
    assert.ok(Array.isArray(list));
    assert.ok(list.length <= 2, `${id} degree ${list.length}`);
    const sorted = [...list].sort((a, b) => a.to.localeCompare(b.to));
    assert.deepEqual(list, sorted, "neighbors sorted by id");
    const position = index.get(id)!;
    const expected = [order[position - 1], order[position + 1]].filter(
      (neighbor): neighbor is string => neighbor !== undefined,
    );
    assert.deepEqual(
      list.map((neighbor) => neighbor.to).sort(),
      expected.sort(),
      `only consecutive chain neighbors for ${id}`,
    );
  }
  assert.equal(neighbors.get(order[0])!.length, 1);
  assert.equal(neighbors.get(order[n - 1])!.length, 1);
  // Walk from one endpoint reaches every star.
  const reached = new Set<string>([order[0]]);
  const queue = [order[0]];
  while (queue.length) {
    const current = queue.shift()!;
    for (const neighbor of neighbors.get(current) ?? []) {
      if (reached.has(neighbor.to)) continue;
      reached.add(neighbor.to);
      queue.push(neighbor.to);
    }
  }
  assert.equal(reached.size, n, "single chain connects every star");
  // laneEdgesForStars(..., "chain") matches the lane graph and is deterministic.
  const edgesDirect = laneEdgesForStars(sim.stars, "chain");
  assert.deepEqual(edgesDirect, edges);
  assert.deepEqual(laneEdgesForStars(sim.stars, "chain"), edgesDirect);
  // Destroyed stars stay in the chain so the network never splits.
  const middleId = order[Math.floor(n / 2)];
  const middle = byId.get(middleId)!;
  middle.destroyed = true;
  const afterDestroy = laneGraph(sim);
  assert.notEqual(afterDestroy, graph, "destroyed state invalidates the lane cache");
  assert.equal(afterDestroy.order?.length, n);
  assert.ok(afterDestroy.order?.includes(middleId));
  assert.ok((afterDestroy.neighbors.get(middleId) ?? []).length >= 1);
  assert.equal(laneGraph(sim), afterDestroy, "cached graph reused until inputs change");
});

test("chain planning enforces fuel limits and return reserves, and allowEmergency keeps hop routes", () => {
  const sim = createNewGalaxy(7);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  const graph = laneGraph(sim);
  const order = graph.order!;
  const index = graph.index!;
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const sol = sim.stars.find((star) => star.id === "sol")!;
  const solPosition = index.get(sol.id)!;
  const direction = solPosition + 4 < order.length ? 1 : -1;
  const target = byId.get(order[solPosition + direction * 4])!;
  const jump = chainJumpYears(sim, 0);

  const colony = planVoyage(sim, sol, target, 0, "colony");
  assert.equal(colony.ok, false, "colony 3-jump tank cannot cross 4 hops");
  assert.match(colony.reason ?? "", /No fuelled hyperlane route to/);

  const warship = planVoyage(sim, sol, target, 0, "warship");
  assert.ok(warship.ok);
  assert.equal(warship.hops.length, 4);
  assert.equal(warship.fuelCapacity, fuelCapacityForKind("warship"));
  assert.equal(warship.startingFuel, 4);
  assert.deepEqual(warship.refuelStops, []);
  for (const hop of warship.hops) assert.equal(hop.years, jump);
  approx(warship.totalYears, 4 * jump, 1e-9);
  approx(travelYears(sim, sol, target, 0), 4 * jump, 1e-6);
  assert.deepEqual(previewVoyage(sim, sol.id, target.id, "warship"), warship);

  const reserved = planVoyage(sim, sol, target, 0, "warship", {
    reserveReturn: true,
  });
  assert.equal(reserved.ok, false, "return reserve needs one jump left at a hostile target");

  const emergency = planVoyage(sim, sol, target, 0, "colony", {
    fuel: 0,
    allowEmergency: true,
  });
  assert.ok(emergency.ok);
  assert.equal(emergency.hops.length, 4);
  assert.equal(emergency.startingFuel, 0);
  assert.equal(emergency.fuelCapacity, fuelCapacityForKind("colony"));
  for (const hop of emergency.hops) assert.equal(hop.years, jump);
  approx(emergency.totalYears, 4 * jump, 1e-9);
  const emergencyPlans = planVoyagesFrom(sim, sol, 0, "colony", {
    fuel: 0,
    allowEmergency: true,
  });
  assert.deepEqual(emergencyPlans.get(target.id), emergency);
  // Every hop remains a chain-adjacent leg, never a spatial skip.
  for (const hop of emergency.hops)
    assert.equal(Math.abs(index.get(hop.from)! - index.get(hop.to)!), 1);
});

test("long chain voyage spans 119 hops, refuels at chain ports, and matches travelYears and PortDistanceTable", () => {
  const hopsTarget = 119;
  const { sim, index, path, origin, target } = chainSegmentFixture(7, {
    fromSol: false,
    length: hopsTarget,
    portEvery: 3,
  });
  const jump = chainJumpYears(sim, 0);
  const plan = planVoyage(sim, origin, target, 0, "colony");
  assert.ok(plan.ok);
  assert.equal(plan.hops.length, hopsTarget);
  assert.equal(plan.hops[0].from, origin.id);
  assert.equal(plan.hops[plan.hops.length - 1].to, target.id);
  for (let i = 0; i < plan.hops.length; i++) {
    const hop = plan.hops[i];
    assert.equal(hop.years, jump);
    assert.equal(Math.abs(index.get(hop.from)! - index.get(hop.to)!), 1);
    if (i > 0) assert.equal(hop.from, plan.hops[i - 1].to);
  }
  const expectedStops = Array.from({ length: 39 }, (_, k) => path[3 * (k + 1)].id);
  assert.deepEqual(plan.refuelStops, expectedStops);
  // Fuel capacity is respected between refuel stops.
  let used = 0;
  for (let i = 0; i < plan.hops.length; i++) {
    used++;
    assert.ok(used <= plan.fuelCapacity, `segment jump ${used} > ${plan.fuelCapacity}`);
    if (i < plan.hops.length - 1 && plan.refuelStops.includes(plan.hops[i].to))
      used = 0;
  }
  approx(plan.totalYears, hopsTarget * jump, 1e-6);
  assert.ok(plan.totalYears >= 100 * jump);
  assert.ok(plan.totalYears > 300, "crossing a long chain stretch takes centuries");
  approx(travelYears(sim, origin, target, 0), plan.totalYears, 1e-6);
  assert.deepEqual(previewVoyage(sim, origin.id, target.id, "colony", 0), plan);
  const many = planVoyagesFrom(sim, origin, 0, "colony");
  assert.deepEqual(many.get(target.id), plan);

  const table = new PortDistanceTable(sim, [origin, path[60], target]);
  assert.equal(table.chain, true);
  assert.equal(table.distanceBetween(0, 2), hopsTarget);
  assert.equal(table.distanceBetween(0, 1), 60);
  approx(
    table.yearsBetween(0, 2),
    hopsTarget * chainJumpYearsForSpeed(0.2),
    1e-6,
  );
  approx(table.yearsBetween(0, 2), plan.totalYears, 1e-6);
});

test("chain dispatch traverses hops, burns and refills jump fuel, and settles the target", () => {
  const { sim, path, sim: _same, sol, target } = chainSegmentFixture(7, {
    fromSol: true,
    length: 12,
    portEvery: 3,
  });
  void _same;
  const jump = chainJumpYears(sim, 0);
  const plan = planVoyage(sim, sol, target, 0, "colony");
  assert.ok(plan.ok);
  assert.equal(plan.hops.length, 12);
  assert.deepEqual(
    plan.refuelStops,
    [path[3].id, path[6].id, path[9].id],
  );
  const launched = dispatchShip(sim, sol.id, target.id, "colony");
  assert.ok(launched.ok, launched.message);
  const ship = sim.ships.at(-1)!;
  assert.deepEqual(ship.route.hops, plan.hops);
  assert.equal(ship.fuelCapacity, 3);
  assert.equal(ship.fuel, 3);
  approx(ship.totalYears, 12 * jump, 1e-6);
  assert.equal(target.owner, -1);
  assert.equal(target.worlds.length, 0);

  // First hop: burn one jump charge, no port at the unclaimed intermediate.
  tick(sim, jump + 0.5);
  assert.ok(sim.ships.includes(ship));
  assert.equal(ship.fuel, 2);
  assert.ok(ship.progress > 0 && ship.progress < 1);

  // Third hop ends at the owned port offset 3: free refill to full tank.
  tick(sim, 2 * jump);
  assert.ok(sim.ships.includes(ship));
  assert.ok(ship.progress > 0 && ship.progress < 1);
  assert.equal(ship.fuel, 3);
  assert.equal(path[3].owner, 0);

  // The rest of the voyage arrives and founds the colony on the last hop.
  tick(sim, ship.totalYears + 1);
  assert.equal(sim.ships.includes(ship), false);
  assert.equal(target.owner, 0);
  assert.ok(target.worlds.length > 0);
  assert.equal(target.facilities.length, 5);
  assert.ok(
    target.facilities.every(
      (facility) => facility.worldIndex >= 0 && facility.worldIndex < target.worlds.length,
    ),
  );
  assert.equal(target.settlement?.factionId, 0);
});

test("createNewGalaxy builds the chain galaxy with ten factions, homes and opening state", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.galaxy, "chain");
  assert.equal(sim.seed, 7);
  assert.equal(sim.rng, 7, "chain generation consumes no RNG");
  assert.equal(sim.year, 2200);
  assert.ok(sim.stars.length >= 1000 && sim.stars.length <= 1400);
  assert.equal(sim.factions.length, 10);
  assert.equal(sim.relations.length, 45);
  const pairs = new Set<string>();
  for (const relation of sim.relations) {
    assert.equal(relation.status, "neutral");
    assert.equal(relation.sinceYear, 2200);
    const [a, b] = relation.factions;
    assert.ok(a >= 0 && b < 10 && a < b);
    pairs.add(`${a}-${b}`);
  }
  assert.equal(pairs.size, 45);

  const numericFields = [
    "x",
    "y",
    "planets",
    "richness",
    "habitability",
    "population",
    "troops",
    "warships",
    "fleetHealth",
    "salvageMetal",
    "defense",
    "fortifications",
  ] as const;
  for (const star of sim.stars) {
    for (const field of numericFields)
      assert.ok(Number.isFinite(star[field]), `${star.id}.${field} finite`);
    for (const r of RESOURCES)
      assert.ok(Number.isFinite(star.stocks[r]), `${star.id}.stocks.${r} finite`);
  }
  for (const star of sim.stars.filter((candidate) => candidate.owner < 0)) {
    assert.deepEqual(star.worlds, [], `${star.id} stays lightweight`);
    assert.deepEqual(star.facilities, []);
    assert.deepEqual(star.haulers, []);
    assert.deepEqual(star.stocks, emptyCargo());
  }

  const terran = sim.factions[0];
  assert.equal(terran.id, 0);
  assert.equal(terran.name, "Terran Union");
  assert.equal(terran.color, "#8bc5b1");
  assert.equal(terran.lineage, "human");
  assert.equal(terran.home, "sol");
  assert.equal(sim.leaders[0].factionId, 0);
  assert.equal(sim.leaders[0].role, "ruler");
  assert.equal(sim.leaders[0].alive, true);
  const sol = sim.stars.find((star) => star.id === "sol")!;
  assert.ok(sol);
  assert.equal(sol.owner, 0);
  assert.equal(sol.humanShare, 1);
  assert.equal(sol.defense, 125);
  assert.ok(sol.habitability >= 0.96);
  assert.equal(sol.facilities.length, 5);
  assert.ok(sol.worlds.length > 0);
  assert.deepEqual(sol.stocks, getInventory(sol));
  assert.equal(sol.haulers.length, 3);

  const species = startingAlienSpecies();
  assert.equal(species.length, 9);
  let previousPopulation = 0;
  for (let slot = 1; slot <= 9; slot++) {
    const entry = species[slot - 1];
    const faction = sim.factions[slot];
    assert.equal(faction.id, slot);
    assert.equal(faction.name, entry.name);
    assert.equal(faction.color, entry.color);
    assert.equal(faction.description, entry.description);
    assert.equal(faction.disposition, entry.disposition);
    assert.equal(faction.drive, entry.drive);
    assert.equal(faction.lineage, "alien");
    assert.equal(faction.warSupport, 60);
    assert.deepEqual(faction.homeFront, { battles: 0, systems: 0 });
    const star = sim.stars.find((candidate) => candidate.id === faction.home)!;
    assert.ok(star, `${faction.name} home exists`);
    assert.equal(star.owner, faction.id);
    assert.equal(star.population, entry.population);
    assert.equal(star.defense, entry.defense);
    assert.equal(star.humanShare, 0);
    assert.ok(star.habitability >= 0.75);
    assert.equal(star.facilities.length, 5);
    assert.ok(star.worlds.length > 0);
    const port = star.facilities.find((facility) => facility.kind === "port")!;
    assert.equal(port.inventory.metal, entry.developed ? 1450 : 500);
    approx(
      star.worlds.reduce((sum, world) => sum + world.population, 0),
      star.population,
      1e-6,
      `${star.id} world population`,
    );
    assert.ok(sim.leaders.some((leader) => leader.factionId === slot && leader.role === "ruler"));
    assert.ok(faction.identity);
    assert.ok(faction.founding);
    assert.equal(
      faction.founding.event.message,
      `${entry.name} holds ${star.name}, an old power in ${star.regionName}.`,
    );
    previousPopulation += star.population;
  }
  assert.ok(previousPopulation > 0);
  const homes = sim.factions.map((faction) => faction.home);
  assert.equal(new Set(homes).size, 10);
  const plan = generateChainGalaxy(7);
  assert.equal(plan.stars.length, sim.stars.length);
  assert.equal(plan.homes.length, 10);
  for (const home of plan.homes) {
    assert.equal(sim.factions[home.factionSlot].home, home.starId);
    assert.equal(sim.stars[home.starIndex].id, home.starId);
    assert.equal(sim.stars[home.starIndex].owner, home.factionSlot);
  }

  // Opening events and almanac.
  assert.equal(sim.events.length, 12);
  assert.equal(sim.events[0].type, "logistics");
  assert.ok(sim.events[0].message.includes("departed Sol"));
  assert.ok(sim.events[0].message.includes("first colony voyage"));
  assert.equal(sim.events[1].type, "research");
  assert.equal(sim.events[2].type, "founding");
  assert.ok(sim.events[2].message.startsWith("The Long Dawn begins in Sol"));
  assert.equal(terran.founding?.event.message, sim.events[2].message);
  const alienFoundingMessages = new Set(
    sim.events.slice(3).map((event) => event.message),
  );
  assert.deepEqual(
    alienFoundingMessages,
    new Set(sim.factions.slice(1).map((faction) => faction.founding!.event.message)),
  );
  assert.equal(
    sim.almanac.filter((entry) => entry.kind === "founding").length,
    10,
  );

  // Humanity's first colony ship is already in transit to a chain neighbor.
  assert.equal(sim.ships.length, 1);
  const ship = sim.ships[0];
  assert.equal(ship.name, "TSS Peregrine");
  assert.equal(ship.owner, 0);
  assert.equal(ship.kind, "colony");
  assert.equal(ship.origin, "sol");
  assert.equal(ship.route.hops?.length, 1);
  const hop = ship.route.hops![0];
  assert.equal(hop.from, "sol");
  const graph = laneGraph(sim);
  const index = graph.index!;
  const target = sim.stars.find((star) => star.id === hop.to)!;
  assert.ok(target);
  assert.equal(target.owner, -1);
  assert.equal(Math.abs(index.get(hop.to)! - index.get("sol")!), 1);
  assert.equal(hop.years, chainJumpYears(sim, 0));
  approx(ship.totalYears, chainJumpYears(sim, 0), 1e-9);
  assert.equal(ship.fuel, 3);
  assert.equal(ship.fuelCapacity, 3);
  approx(sol.population + ship.population, 8400, 1e-9);

  // Ledger snapshot and determinism.
  assert.deepEqual(sim.ledger.initial, materialTotals(sim));
  for (const r of RESOURCES) {
    assert.equal(sim.ledger.produced[r], 0);
    assert.equal(sim.ledger.consumed[r], 0);
  }
  assert.deepEqual(createNewGalaxy(7), sim);
  assert.equal(createNewGalaxy(7).rng, 7);
});

test("initial colony ship settles a chain neighbor with generated worlds and facilities", () => {
  const sim = createNewGalaxy(7);
  const ship = sim.ships[0];
  const targetId = ship.route.hops![0].to;
  const target = sim.stars.find((star) => star.id === targetId)!;
  assert.equal(target.owner, -1);
  assert.equal(target.worlds.length, 0);
  const jump = chainJumpYears(sim, 0);
  tick(sim, jump + 0.6);
  assert.equal(target.owner, 0);
  assert.ok(target.worlds.length > 0);
  assert.equal(target.facilities.length, 5);
  assert.ok(
    target.facilities.every(
      (facility) => facility.worldIndex >= 0 && facility.worldIndex < target.worlds.length,
    ),
  );
  assert.equal(target.settlement?.factionId, 0);
  assert.equal(target.settlement?.originId, "sol");
  assert.equal(sim.ships.includes(ship), false);
  assert.ok(sim.year < 2212, "arrival happens before the first autonomy review");
});

test("chain redirect stays hop-by-hop and emergency fuel completes the voyage", () => {
  const sim = createNewGalaxy(7);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  const graph = laneGraph(sim);
  const order = graph.order!;
  const index = graph.index!;
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const sol = sim.stars.find((star) => star.id === "sol")!;
  const solPosition = index.get(sol.id)!;
  let farStar: Star | undefined;
  for (let offset = 5; offset < 80 && !farStar; offset++) {
    for (const position of [solPosition + offset, solPosition - offset]) {
      if (position < 0 || position >= order.length) continue;
      const candidate = byId.get(order[position])!;
      if (candidate.owner !== 0 && !candidate.destroyed) {
        farStar = candidate;
        break;
      }
    }
  }
  assert.ok(farStar, "a far non-Terran chain star exists");
  const hopsHome = Math.abs(index.get(farStar.id)! - solPosition);
  assert.ok(hopsHome >= 5);

  const ship = sim.ships[0];
  ship.fuel = 0;
  redirectVessel(sim, ship, farStar, sol);
  assert.equal(ship.origin, farStar.id);
  assert.equal(ship.destination, sol.id);
  assert.equal(ship.progress, 0);
  assert.equal(ship.waitingForFuel, false);
  assert.equal(ship.fuelCapacity, 3);
  assert.equal(ship.fuel, 0);
  const hops = ship.route.hops!;
  assert.ok(hops.length > 1);
  assert.equal(hops.length, hopsHome);
  assert.equal(hops[0].from, farStar.id);
  assert.equal(hops[hops.length - 1].to, sol.id);
  for (let i = 0; i < hops.length; i++) {
    const hop = hops[i];
    assert.equal(Math.abs(index.get(hop.from)! - index.get(hop.to)!), 1, "chain-adjacent hop");
    assert.equal(hop.years, chainJumpYears(sim, 0));
    if (i > 0) assert.equal(hop.from, hops[i - 1].to);
  }
  approx(ship.totalYears, hops.length * chainJumpYears(sim, 0), 1e-9);

  tick(sim, ship.totalYears + 1);
  assert.equal(sim.ships.includes(ship), false);
  assert.equal(sol.owner, 0);
  assert.ok(
    sim.events.some((event) => event.message.includes("emergency jump charge")),
    "emergency charges kept the zero-fuel ship moving hop by hop",
  );
});

test("chain save/load round-trips and tick chunking is deterministic", () => {
  const fresh = createNewGalaxy(7);
  const loadedFresh = loadSimulation(saveSimulation(fresh));
  assert.ok(loadedFresh);
  assert.equal(loadedFresh.galaxy, "chain");
  assert.deepEqual(loadedFresh, fresh);

  const bulk = createNewGalaxy(7);
  const fine = createNewGalaxy(7);
  tick(bulk, 20);
  for (let i = 0; i < 200; i++) tick(fine, 0.1);
  assert.deepEqual(bulk, fine);
  assert.equal(bulk.year, 2220);
  for (const star of bulk.stars) syncWorlds(star);
  const loadedTicked = loadSimulation(saveSimulation(bulk));
  assert.ok(loadedTicked);
  assert.deepEqual(loadedTicked, bulk);
  for (const star of bulk.stars.filter((candidate) => candidate.owner < 0)) {
    assert.deepEqual(star.worlds, []);
  }
});

test("legacy createSimulation stays on the old proximity layout while createNewGalaxy uses chain", () => {
  const legacy = createSimulation(7);
  assert.equal(legacy.galaxy, undefined);
  assert.equal(legacy.factions.length, 1);
  assert.equal(legacy.stars.length, 160);
  approx(
    travelYears(legacy, legacy.stars[0], legacy.stars[4]),
    21.2,
    1e-6,
    "legacy travel years to Proxima",
  );
  const legacyGraph = laneGraph(legacy);
  assert.equal(legacyGraph.neighbors.size, 160);
  assert.equal(legacyGraph.order, undefined);
  assert.equal(legacyGraph.index, undefined);
  const loadedLegacy = loadSimulation(saveSimulation(legacy));
  assert.ok(loadedLegacy);
  assert.equal(Object.prototype.hasOwnProperty.call(loadedLegacy, "galaxy"), false);

  const chain = createNewGalaxy(7);
  assert.equal(chain.galaxy, "chain");
  assert.ok(laneGraph(chain).order);
  assert.ok(laneGraph(chain).index);
  assert.notEqual(chain.stars.length, 160);
});
