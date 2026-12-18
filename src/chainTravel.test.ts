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
  shipSpeed,
  tick,
  travelYears,
  yearsFrom,
  type Facility,
  type Simulation,
  type Star,
} from "./sim";
import {
  chainJumpYears,
  chainJumpYearsForSpeed,
  fuelCapacityForKind,
  hopDistance,
  hopDistancesFrom,
  laneEdgesForStars,
  laneGraph,
  planVoyage,
  planVoyagesFrom,
  previewVoyage,
  type LaneGraph,
} from "./hyperlanes";
import { startingChainPowers } from "./initialGalaxy";
import { generateChainGalaxy } from "./chainGalaxy";
import { syncWorlds, type RouteHop } from "./worlds";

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

function resetLedger(sim: Simulation) {
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
}

function bfsTree(graph: LaneGraph, startId: string) {
  const dist = new Map<string, number>([[startId, 0]]);
  const parent = new Map<string, string>();
  const queue = [startId];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    for (const neighbor of graph.neighbors.get(current) ?? []) {
      if (dist.has(neighbor.to)) continue;
      dist.set(neighbor.to, (dist.get(current) ?? 0) + 1);
      parent.set(neighbor.to, current);
      queue.push(neighbor.to);
    }
  }
  return { dist, parent };
}

function treePath(
  parent: Map<string, string>,
  startId: string,
  endId: string,
): string[] | null {
  const reversed = [endId];
  let current = endId;
  while (current !== startId) {
    const previous = parent.get(current);
    if (previous === undefined) return null;
    reversed.push(previous);
    current = previous;
  }
  return reversed.reverse();
}

function farthestFrom(sim: Simulation, fromId: string) {
  const hops = hopDistancesFrom(sim, fromId);
  let farId = fromId;
  let farHops = 0;
  for (const star of sim.stars) {
    const d = hops.get(star.id);
    if (d !== undefined && d > farHops) {
      farHops = d;
      farId = star.id;
    }
  }
  return { id: farId, hops: farHops };
}

/** Deterministic far-apart web pair via two BFS sweeps. */
function webDiameter(sim: Simulation) {
  const first = farthestFrom(sim, sim.stars[0].id);
  const second = farthestFrom(sim, first.id);
  return { originId: first.id, targetId: second.id, hops: second.hops };
}

function assertWebHops(
  graph: LaneGraph,
  hops: readonly RouteHop[],
  jumpYears?: number,
) {
  for (let i = 0; i < hops.length; i++) {
    const hop = hops[i];
    const neighbors = graph.neighbors.get(hop.from) ?? [];
    assert.ok(
      neighbors.some((neighbor) => neighbor.to === hop.to),
      `hop ${hop.from} -> ${hop.to} must be an actual hyperlane edge`,
    );
    if (jumpYears !== undefined)
      approx(hop.years, jumpYears, 1e-9, `hop ${i} years`);
    if (i > 0) assert.equal(hop.from, hops[i - 1].to, "hops are continuous");
  }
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
    chainJumpYearsForSpeed(startingChainPowers()[0].drive),
    1e-12,
  );
});

test("hyperlane web lane graph is one connected, branching, sparse web with symmetric deterministic adjacency", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.galaxy, "chain");
  assert.ok(sim.stars.length >= 1000 && sim.stars.length <= 1400);
  assert.ok(sim.stars.every((star) => !star.id.startsWith("survey-")));
  const graph = laneGraph(sim);
  assert.equal(graph.order, undefined, "hyperlane web has no linear chain order");
  assert.equal(graph.index, undefined, "hyperlane web has no chain index");
  const n = sim.stars.length;
  assert.equal(graph.neighbors.size, n);
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const edgeKeys = new Set<string>();
  const edgeDegree = new Map<string, number>();
  for (const edge of graph.edges) {
    assert.ok(edge.a < edge.b, "edges canonical a < b");
    const key = keyOfPair(edge.a, edge.b);
    assert.ok(!edgeKeys.has(key), `duplicate edge ${key}`);
    edgeKeys.add(key);
    const a = byId.get(edge.a);
    const b = byId.get(edge.b);
    assert.ok(a && b, "edge endpoints exist");
    approx(edge.distanceLY, distanceLY(a, b), 1e-9, "edge distance");
    const fromA = graph.neighbors.get(edge.a) ?? [];
    const fromB = graph.neighbors.get(edge.b) ?? [];
    assert.ok(fromA.some((neighbor) => neighbor.to === edge.b), "adjacency a -> b");
    assert.ok(fromB.some((neighbor) => neighbor.to === edge.a), "adjacency b -> a");
    edgeDegree.set(edge.a, (edgeDegree.get(edge.a) ?? 0) + 1);
    edgeDegree.set(edge.b, (edgeDegree.get(edge.b) ?? 0) + 1);
  }
  assert.deepEqual(
    graph.edges,
    [...graph.edges].sort(
      (x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b),
    ),
    "edges sorted deterministically",
  );
  let maxDegree = 0;
  let branchingStars = 0;
  for (const star of sim.stars) {
    const list = graph.neighbors.get(star.id);
    assert.ok(Array.isArray(list), `${star.id} has a web node`);
    assert.deepEqual(
      list,
      [...list].sort((a, b) => a.to.localeCompare(b.to)),
      "neighbors sorted by id",
    );
    assert.equal(
      list.length,
      edgeDegree.get(star.id) ?? 0,
      `adjacency symmetric for ${star.id}`,
    );
    maxDegree = Math.max(maxDegree, list.length);
    if (list.length > 2) branchingStars++;
  }
  assert.ok(branchingStars > 0 && maxDegree >= 3, "web branches (degrees > 2)");
  assert.ok(
    graph.edges.length >= n,
    "web has loops (more edges than a spanning tree)",
  );
  assert.ok(graph.edges.length <= 2.5 * n, "web stays sparse");
  assert.ok((graph.neighbors.get("sol") ?? []).length >= 1, "Sol is on the web");
  // One connected component over all primary stars, measured in hop distances.
  const hopsFromSol = hopDistancesFrom(sim, "sol");
  assert.equal(hopsFromSol.size, n, "single connected web component");
  for (const star of sim.stars) assert.ok(hopsFromSol.has(star.id));
  const far = farthestFrom(sim, "sol");
  assert.ok(far.hops >= 1);
  assert.equal(hopDistance(sim, "sol", far.id), far.hops);
  assert.equal(hopDistance(sim, far.id, far.id), 0);
  assert.equal(hopDistance(sim, "sol", "survey-missing"), Infinity);
  // laneEdgesForStars(..., "chain") matches the lane graph and is deterministic.
  const edgesDirect = laneEdgesForStars(sim.stars, "chain");
  assert.deepEqual(edgesDirect, graph.edges);
  assert.deepEqual(laneEdgesForStars(sim.stars, "chain"), edgesDirect);
  // Survey entries stay off the web.
  const surveyStar = {
    ...sim.stars[0],
    id: "survey-probe",
    x: sim.stars[0].x + 1,
    y: sim.stars[0].y + 1,
  };
  assert.deepEqual(
    laneEdgesForStars([...sim.stars, surveyStar], "chain"),
    edgesDirect,
  );
  // Destroyed stars stay in the web so the network never splits; lane
  // topology ignores destroyed state, so the cached graph and hop distances
  // remain valid (same object identity keeps hop caches warm).
  const middleId = graph.edges[Math.floor(graph.edges.length / 2)].a;
  const middle = byId.get(middleId)!;
  const beforeHops = hopDistancesFrom(sim, "sol");
  middle.destroyed = true;
  const afterDestroy = laneGraph(sim);
  assert.equal(afterDestroy, graph, "destroyed state keeps the cached lane graph");
  assert.equal(afterDestroy.neighbors.size, n);
  assert.ok((afterDestroy.neighbors.get(middleId) ?? []).length >= 1);
  assert.deepEqual(afterDestroy.edges, graph.edges);
  const reached = hopDistancesFrom(sim, "sol");
  assert.equal(reached.size, n, "destroyed star stays connected in the web");
  assert.equal(reached, beforeHops, "hop cache stays warm across destruction");
  assert.equal(laneGraph(sim), afterDestroy, "cached graph reused until inputs change");
});

test("hyperlane web planning enforces fuel limits and return reserves, and allowEmergency keeps hop-by-hop web routes", () => {
  const sim = createNewGalaxy(7);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  const graph = laneGraph(sim);
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const sol = byId.get("sol")!;
  const tree = bfsTree(graph, sol.id);
  const targetEntry = sim.stars.find(
    (star) => star.id !== sol.id && tree.dist.get(star.id) === 4,
  );
  assert.ok(targetEntry, "a star four web hops from Sol exists");
  const target = targetEntry;
  const path = treePath(tree.parent, sol.id, target.id);
  assert.ok(path && path.length === 5);
  // Strip every port except Sol so refuelling is fully controlled.
  for (const star of sim.stars) clearStar(star);
  givePort(sol);
  clearStar(target);
  resetLedger(sim);
  const jump = chainJumpYears(sim, 0);

  const colony = planVoyage(sim, sol, target, 0, "colony");
  assert.equal(colony.ok, false, "colony 3-jump tank cannot cross 4 hops");
  assert.match(colony.reason ?? "", /No fuelled hyperlane route to/);

  const warship = planVoyage(sim, sol, target, 0, "warship");
  assert.ok(warship.ok);
  assert.equal(warship.hops.length, 4);
  assert.equal(warship.hops.length, hopDistance(sim, sol.id, target.id));
  assert.equal(warship.fuelCapacity, fuelCapacityForKind("warship"));
  assert.equal(warship.startingFuel, 4);
  assert.deepEqual(warship.refuelStops, []);
  assertWebHops(graph, warship.hops, jump);
  approx(warship.totalYears, 4 * jump, 1e-9);
  approx(travelYears(sim, sol, target, 0), 4 * jump, 1e-6);
  assert.deepEqual(previewVoyage(sim, sol.id, target.id, "warship"), warship);

  const reserved = planVoyage(sim, sol, target, 0, "warship", {
    reserveReturn: true,
  });
  assert.equal(reserved.ok, false, "return reserve needs one jump left at a hostile target");
  const emergencyOnly = planVoyage(sim, sol, target, 0, "colony", { fuel: 0 });
  assert.equal(emergencyOnly.ok, false, "zero fuel cannot move without allowEmergency");

  const emergency = planVoyage(sim, sol, target, 0, "colony", {
    fuel: 0,
    allowEmergency: true,
  });
  assert.ok(emergency.ok);
  assert.equal(emergency.hops.length, 4);
  assert.equal(emergency.hops.length, hopDistance(sim, sol.id, target.id));
  assert.equal(emergency.startingFuel, 0);
  assert.equal(emergency.fuelCapacity, fuelCapacityForKind("colony"));
  assertWebHops(graph, emergency.hops, jump);
  approx(emergency.totalYears, 4 * jump, 1e-9);
  const emergencyPlans = planVoyagesFrom(sim, sol, 0, "colony", {
    fuel: 0,
    allowEmergency: true,
  });
  assert.deepEqual(emergencyPlans.get(target.id), emergency);

  // An owned intermediate port turns the 4-hop colony crossing feasible and
  // is reported as the refuel stop; an accord port works the same way.
  const waypoint = byId.get(path[2])!;
  givePort(waypoint);
  resetLedger(sim);
  const refuelled = planVoyage(sim, sol, target, 0, "colony");
  assert.ok(refuelled.ok, refuelled.reason);
  assert.equal(refuelled.hops.length, 4);
  assert.deepEqual(refuelled.refuelStops, [waypoint.id]);
  assertWebHops(graph, refuelled.hops, jump);
  approx(refuelled.totalYears, 4 * jump, 1e-9);

  waypoint.owner = 1;
  const relation = sim.relations.find(
    (candidate) =>
      (candidate.factions[0] === 0 && candidate.factions[1] === 1) ||
      (candidate.factions[0] === 1 && candidate.factions[1] === 0),
  );
  assert.ok(relation);
  relation.status = "accord";
  const accordPlan = planVoyage(sim, sol, target, 0, "colony");
  assert.ok(accordPlan.ok, accordPlan.reason);
  assert.equal(accordPlan.hops.length, 4);
  assert.deepEqual(accordPlan.refuelStops, [waypoint.id]);
  assertWebHops(graph, accordPlan.hops, jump);
});

test("long web voyage crosses the galaxy hop by hop, refuels at owned/accord ports, and matches travelYears and PortDistanceTable", () => {
  const sim = createNewGalaxy(7);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  sim.ships = [];
  const graph = laneGraph(sim);
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const { originId, targetId, hops: hopsTarget } = webDiameter(sim);
  assert.ok(hopsTarget >= 20, `expected a long web crossing, got ${hopsTarget} hops`);
  const tree = bfsTree(graph, originId);
  const pathIds = treePath(tree.parent, originId, targetId);
  assert.ok(pathIds, "BFS path exists");
  assert.equal(pathIds.length, hopsTarget + 1);
  assert.equal(
    hopDistance(sim, originId, targetId),
    hopsTarget,
    "BFS path is a shortest web route",
  );
  const path = pathIds.map((id) => byId.get(id)!);
  for (const star of sim.stars) clearStar(star);
  const relation = sim.relations.find(
    (candidate) =>
      (candidate.factions[0] === 0 && candidate.factions[1] === 1) ||
      (candidate.factions[0] === 1 && candidate.factions[1] === 0),
  );
  assert.ok(relation);
  relation.status = "accord";
  const portEvery = 3;
  const portIds = new Set<string>();
  for (let offset = 0; offset < hopsTarget; offset++) {
    if (offset % portEvery !== 0) continue;
    const star = path[offset];
    clearStar(star);
    givePort(star);
    if ((offset / portEvery) % 2 === 1) star.owner = 1; // accord partner port
    portIds.add(star.id);
  }
  clearStar(path[hopsTarget]);
  resetLedger(sim);
  const jump = chainJumpYears(sim, 0);
  const plan = planVoyage(sim, path[0], path[hopsTarget], 0, "colony");
  assert.ok(plan.ok, plan.reason);
  assert.equal(
    plan.hops.length,
    hopsTarget,
    "shortest-hop feasible web route is planned without detours",
  );
  assert.equal(plan.hops[0].from, originId);
  assert.equal(plan.hops[plan.hops.length - 1].to, targetId);
  assertWebHops(graph, plan.hops, jump);
  const stops = new Set(plan.refuelStops);
  assert.ok(plan.refuelStops.length > 0, "long voyage needs refuel stops");
  for (const stop of plan.refuelStops) {
    assert.ok(portIds.has(stop), `refuel stop ${stop} is an owned/accord port`);
    assert.notEqual(stop, targetId, "target is unclaimed, not a refuel stop");
  }
  let used = 0;
  for (let i = 0; i < plan.hops.length; i++) {
    used++;
    assert.ok(
      used <= plan.fuelCapacity,
      `segment jump ${used} exceeds capacity ${plan.fuelCapacity}`,
    );
    if (i < plan.hops.length - 1 && stops.has(plan.hops[i].to)) {
      assert.ok(portIds.has(plan.hops[i].to));
      used = 0;
    }
  }
  approx(plan.totalYears, hopsTarget * jump, 1e-6);
  assert.ok(
    plan.totalYears >= 20 * jump - 1e-9,
    "long journey spans many hops and years",
  );
  approx(travelYears(sim, path[0], path[hopsTarget], 0), plan.totalYears, 1e-6);
  approx(
    travelYears(sim, path[0], path[hopsTarget], 1),
    hopsTarget * chainJumpYears(sim, 1),
    1e-6,
    "travelYears uses the requesting owner's drive",
  );
  assert.deepEqual(previewVoyage(sim, originId, targetId, "colony", 0), plan);
  const many = planVoyagesFrom(sim, path[0], 0, "colony");
  assert.deepEqual(many.get(targetId), plan);

  const midOffset = Math.floor(hopsTarget / 2);
  const table = new PortDistanceTable(sim, [
    path[0],
    path[midOffset],
    path[hopsTarget],
  ]);
  assert.equal(table.chain, true);
  assert.equal(table.distanceBetween(0, 2), hopsTarget, "chain table stores hops");
  assert.equal(table.distanceBetween(2, 0), hopsTarget, "hop matrix symmetric");
  assert.equal(table.distanceBetween(0, 1), midOffset);
  approx(
    table.yearsBetween(0, 2),
    hopsTarget * chainJumpYearsForSpeed(0.2),
    1e-6,
  );
  approx(table.yearsBetween(0, 2), plan.totalYears, 1e-6);
  approx(
    table.yearsBetween(0, 1),
    midOffset * chainJumpYearsForSpeed(0.2),
    1e-6,
  );

  // Survey stars outside the network fall back to the direct legacy formula.
  const surveyStar: Star = {
    ...path[0],
    id: "survey-probe",
    x: path[0].x + 2,
    y: path[0].y + 2,
    owner: -1,
    destroyed: false,
  };
  assert.equal(hopDistance(sim, path[0].id, surveyStar.id), Infinity);
  approx(
    travelYears(sim, path[0], surveyStar, 0),
    yearsFrom(distanceLY(path[0], surveyStar), shipSpeed(sim, 0)),
    1e-9,
    "disconnected survey fallback",
  );
});

test("web dispatch traverses hops, burns and refills jump fuel, and settles the target", () => {
  const sim = createNewGalaxy(7);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  sim.ships = [];
  const graph = laneGraph(sim);
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const sol = byId.get("sol")!;
  const tree = bfsTree(graph, sol.id);
  const targetEntry = sim.stars.find(
    (star) => star.id !== sol.id && tree.dist.get(star.id) === 12,
  );
  assert.ok(targetEntry, "a star twelve web hops from Sol exists");
  const target = targetEntry;
  const pathIds = treePath(tree.parent, sol.id, target.id);
  assert.ok(pathIds);
  assert.equal(pathIds.length, 13);
  const path = pathIds.map((id) => byId.get(id)!);
  for (const star of sim.stars) if (star.id !== sol.id) clearStar(star);
  for (let offset = 1; offset < 12; offset++) {
    if (offset % 3 !== 0) continue;
    const star = path[offset];
    clearStar(star);
    givePort(star);
  }
  clearStar(target);
  syncWorlds(sol);
  sol.stocks = getInventory(sol);
  resetLedger(sim);
  const jump = chainJumpYears(sim, 0);
  const plan = planVoyage(sim, sol, target, 0, "colony");
  assert.ok(plan.ok, plan.reason);
  assert.equal(plan.hops.length, 12);
  assert.deepEqual(plan.refuelStops, [path[3].id, path[6].id, path[9].id]);
  assertWebHops(graph, plan.hops, jump);
  assert.equal(hopDistance(sim, sol.id, target.id), 12);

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

test("createNewGalaxy builds the three-power hyperlane galaxy with homes and opening state", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.galaxy, "chain");
  assert.equal(sim.seed, 7);
  assert.equal(sim.rng, 7, "chain generation consumes no RNG");
  assert.equal(sim.year, 2200);
  assert.ok(sim.stars.length >= 1000 && sim.stars.length <= 1400);
  assert.equal(sim.factions.length, 3);
  assert.equal(sim.relations.length, 3);
  const pairs = new Map<string, string>();
  for (const relation of sim.relations) {
    assert.equal(relation.sinceYear, 2200);
    const [a, b] = relation.factions;
    assert.ok(a >= 0 && b < 3 && a < b);
    pairs.set(`${a}-${b}`, relation.status);
  }
  assert.equal(pairs.get("0-1"), "neutral");
  assert.equal(pairs.get("0-2"), "war");
  assert.equal(pairs.get("1-2"), "war");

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
  assert.equal(terran.archetype, "human");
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

  const powers = startingChainPowers();
  assert.equal(powers.length, 2);
  let previousPopulation = 0;
  for (let slot = 1; slot <= 2; slot++) {
    const entry = powers[slot - 1];
    const faction = sim.factions[slot];
    assert.equal(faction.id, slot);
    assert.equal(faction.name, entry.name);
    assert.equal(faction.color, entry.color);
    assert.equal(faction.description, entry.description);
    assert.equal(faction.disposition, entry.disposition);
    assert.equal(faction.drive, entry.drive);
    assert.equal(faction.lineage, "alien");
    assert.equal(faction.archetype, entry.archetype);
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
    assert.equal(
      faction.identity!.origin,
      slot === 1 ? "Machine Collective" : "Hive Ascendancy",
    );
    assert.ok(faction.founding);
    assert.equal(
      faction.founding.event.message,
      `${entry.name} ${entry.archetype === "hive" ? "stirs" : "wakes"} in ${star.name}, an old power in ${star.regionName}.`,
    );
    previousPopulation += star.population;
  }
  assert.ok(previousPopulation > 0);
  const homes = sim.factions.map((faction) => faction.home);
  assert.equal(new Set(homes).size, 3);
  const plan = generateChainGalaxy(7);
  assert.equal(plan.stars.length, sim.stars.length);
  assert.equal(plan.homes.length, 3);
  assert.equal(new Set(plan.homes.map((home) => home.starId)).size, 3);
  for (const home of plan.homes) {
    assert.equal(sim.factions[home.factionSlot].home, home.starId);
    assert.equal(sim.stars[home.starIndex].id, home.starId);
    assert.equal(sim.stars[home.starIndex].name, home.name);
    assert.equal(sim.stars[home.starIndex].owner, home.factionSlot);
  }

  // Opening events and almanac.
  assert.equal(sim.events.length, 7);
  assert.equal(sim.events[0].type, "logistics");
  assert.ok(sim.events[0].message.includes("departed Sol"));
  assert.ok(sim.events[0].message.includes("first colony voyage"));
  assert.equal(sim.events[1].type, "research");
  assert.equal(sim.events[2].type, "founding");
  assert.ok(sim.events[2].message.startsWith("The Long Dawn begins in Sol"));
  assert.equal(terran.founding?.event.message, sim.events[2].message);
  const conflictMessages = new Set(
    sim.events.slice(3, 5).map((event) => event.message),
  );
  assert.equal(conflictMessages.size, 2);
  for (const message of conflictMessages)
    assert.ok(message.includes("The Great Hive falls upon"));
  const rivalFoundingMessages = new Set(
    sim.events.slice(5).map((event) => event.message),
  );
  assert.deepEqual(
    rivalFoundingMessages,
    new Set(sim.factions.slice(1).map((faction) => faction.founding!.event.message)),
  );
  assert.equal(
    sim.almanac.filter((entry) => entry.kind === "founding").length,
    3,
  );

  // Humanity's first colony ship is already in transit along a web neighbor.
  assert.equal(sim.ships.length, 1);
  const ship = sim.ships[0];
  assert.equal(ship.name, "TSS Peregrine");
  assert.equal(ship.owner, 0);
  assert.equal(ship.kind, "colony");
  assert.equal(ship.origin, "sol");
  const routeHops = ship.route.hops!;
  assert.ok(Array.isArray(routeHops) && routeHops.length >= 1);
  const graph = laneGraph(sim);
  assertWebHops(graph, routeHops, chainJumpYears(sim, 0));
  assert.equal(routeHops[0].from, "sol");
  const routeTargetId = routeHops[routeHops.length - 1].to;
  assert.equal(
    routeHops.length,
    hopDistance(sim, "sol", routeTargetId),
    "initial colony route follows shortest web hops",
  );
  assert.ok(routeHops.length <= 3, "initial colony route fits a fresh 3-jump tank");
  const routeTarget = sim.stars.find((star) => star.id === routeTargetId)!;
  assert.ok(routeTarget);
  assert.equal(routeTarget.owner, -1);
  const unownedWebNeighbors = (graph.neighbors.get("sol") ?? [])
    .map((neighbor) => sim.stars.find((star) => star.id === neighbor.to))
    .filter(
      (star): star is Star =>
        star !== undefined && star.owner < 0 && !star.destroyed,
    )
    .sort(
      (a, b) =>
        b.habitability - a.habitability ||
        b.richness - a.richness ||
        a.id.localeCompare(b.id),
    );
  if (unownedWebNeighbors.length) {
    assert.equal(routeHops.length, 1, "unclaimed web neighbour is a 1-hop launch");
    assert.ok(
      (graph.neighbors.get("sol") ?? []).some(
        (neighbor) => neighbor.to === routeTargetId,
      ),
      "colony target is a web neighbour of Sol",
    );
    assert.equal(
      routeTargetId,
      unownedWebNeighbors[0].id,
      "colony target prefers habitability then richness then id",
    );
  }
  assert.equal(routeHops[0].years, chainJumpYears(sim, 0));
  approx(ship.totalYears, routeHops.length * chainJumpYears(sim, 0), 1e-9);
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

test("initial colony ship settles a web neighbor with generated worlds and facilities", () => {
  const sim = createNewGalaxy(7);
  const ship = sim.ships[0];
  const hops = ship.route.hops!;
  const targetId = hops[hops.length - 1].to;
  const target = sim.stars.find((star) => star.id === targetId)!;
  assert.equal(target.owner, -1);
  assert.equal(target.worlds.length, 0);
  const jump = chainJumpYears(sim, 0);
  tick(sim, ship.totalYears + 0.6);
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
  if (hops.length === 1) {
    approx(ship.totalYears, jump, 1e-9);
    assert.ok(sim.year < 2212, "arrival happens before the first autonomy review");
  }
});

test("web redirect stays hop-by-hop and emergency fuel completes the voyage", () => {
  const sim = createNewGalaxy(7);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  const graph = laneGraph(sim);
  const sol = sim.stars.find((star) => star.id === "sol")!;
  const hopsFromSol = hopDistancesFrom(sim, sol.id);
  let farStar: Star | undefined;
  let farHops = Infinity;
  for (const star of sim.stars) {
    if (star.id === sol.id || star.owner === 0 || star.destroyed) continue;
    const d = hopsFromSol.get(star.id);
    if (d === undefined || d < 5) continue;
    if (
      d < farHops ||
      (d === farHops && farStar !== undefined && star.id < farStar.id)
    ) {
      farStar = star;
      farHops = d;
    }
  }
  assert.ok(farStar, "a non-Terran star at least 5 web hops from Sol exists");
  assert.ok(farHops >= 5);
  assert.equal(hopDistance(sim, farStar.id, sol.id), farHops);
  const jump = chainJumpYears(sim, 0);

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
  assert.equal(hops.length, farHops, "redirect takes shortest web hops, never a direct skip");
  assert.equal(hops[0].from, farStar.id);
  assert.equal(hops[hops.length - 1].to, sol.id);
  assertWebHops(graph, hops, jump);
  approx(ship.totalYears, hops.length * jump, 1e-9);

  tick(sim, ship.totalYears + 1);
  assert.equal(sim.ships.includes(ship), false);
  assert.equal(sol.owner, 0);
  assert.ok(
    sim.events.some((event) => event.message.includes("emergency jump charge")),
    "emergency charges kept the zero-fuel ship moving hop by hop",
  );
});

test("web save/load round-trips and tick chunking is deterministic", () => {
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

test("legacy createSimulation stays on the old proximity layout while createNewGalaxy uses the hyperlane web", () => {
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
  const legacyTable = new PortDistanceTable(legacy, [
    legacy.stars[0],
    legacy.stars[4],
  ]);
  assert.equal(legacyTable.chain, false);
  approx(
    legacyTable.distanceBetween(0, 1),
    distanceLY(legacy.stars[0], legacy.stars[4]),
    1e-9,
    "legacy table stores light-years",
  );
  approx(
    legacyTable.yearsBetween(0, 1),
    travelYears(legacy, legacy.stars[0], legacy.stars[4], legacy.stars[0].owner),
    1e-9,
    "legacy table years are distance / speed",
  );
  const loadedLegacy = loadSimulation(saveSimulation(legacy));
  assert.ok(loadedLegacy);
  assert.equal(Object.prototype.hasOwnProperty.call(loadedLegacy, "galaxy"), false);

  const chain = createNewGalaxy(7);
  assert.equal(chain.galaxy, "chain");
  assert.equal(laneGraph(chain).order, undefined);
  assert.equal(laneGraph(chain).index, undefined);
  assert.notEqual(chain.stars.length, 160);
});
