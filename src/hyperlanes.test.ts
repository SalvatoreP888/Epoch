import assert from "node:assert/strict";
import test from "node:test";
import {
  createSimulation,
  dispatchShip,
  distanceLY,
  emptyCargo,
  intervene,
  loadSimulation,
  materialTotals,
  redirectVessel,
  RESOURCES,
  saveSimulation,
  surveySystem,
  tick,
  travelYears,
  type Simulation,
  type Star,
} from "./sim";
import {
  canRefuelAt,
  FUEL_PER_JUMP,
  fuelCapacityForKind,
  LANE_PROXIMITY_LY,
  laneEdgesForStars,
  laneGraph,
  planVoyage,
  planVoyagesFrom,
  previewVoyage,
  type VoyagePlan,
} from "./hyperlanes";

function assertMaterialInvariant(sim: Simulation) {
  const totals = materialTotals(sim);
  for (const r of RESOURCES) {
    const expected =
      sim.ledger.initial[r] + sim.ledger.produced[r] - sim.ledger.consumed[r];
    assert.ok(
      Math.abs(totals[r] - expected) < 1e-6,
      `${r}: materialTotals ${totals[r]} vs ledger ${expected}`,
    );
  }
}

function resetLedger(sim: Simulation) {
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
}

function bfsDistances(sim: Simulation, startId: string) {
  const graph = laneGraph(sim);
  const dist = new Map<string, number>([[startId, 0]]);
  const parent = new Map<string, string>();
  const queue = [startId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const neighbor of graph.neighbors.get(current) ?? []) {
      if (dist.has(neighbor.to)) continue;
      dist.set(neighbor.to, dist.get(current)! + 1);
      parent.set(neighbor.to, current);
      queue.push(neighbor.to);
    }
  }
  return { dist, parent };
}

function pathFromParents(parent: Map<string, string>, startId: string, endId: string) {
  const reversed = [endId];
  let current = endId;
  while (current !== startId) {
    const previous = parent.get(current);
    if (!previous) return null;
    reversed.push(previous);
    current = previous;
  }
  return reversed.reverse();
}

/**
 * Controlled five-star line far from the rest of the galaxy:
 * sol -> star-1 -> star-2 -> tau-ceti -> star-4, each hop 20 ly (100y at the
 * starting 0.2 ly/y drive). No proximity shortcut spans two hops (40 ly > 35).
 * Only Sol has a full port; tau-ceti optionally has a bare port (no other
 * facilities, so the world step is inert and port fuel is exactly controlled).
 */
function chainFixture(waypointFuel = 12, waypointOwned = true) {
  const sim = createSimulation(7);
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  const [sol, a, b, w, d] = sim.stars.slice(0, 5);
  [sol, a, b, w, d].forEach((star, index) => {
    star.x = 5000 + index * 0.4;
    star.y = 5000;
    star.owner = index === 0 ? 0 : -1;
    star.destroyed = false;
    star.facilities = [];
    star.haulers = [];
    star.troops = 0;
    star.warships = 0;
    star.fleetHealth = 0;
    star.defense = 0;
  });
  sol.population = 8400;
  sol.humanShare = 1;
  sol.facilities = [
    {
      id: "sol-port",
      kind: "port",
      name: "Orbital freight terminal",
      inventory: { ore: 0, metal: 5000, fuel: 1000, food: 5000, science: 1000 },
      production: 0,
      worldIndex: 2,
      location: "orbit",
    },
  ];
  if (waypointOwned) {
    w.owner = 0;
    w.facilities = [
      {
        id: "waypoint-port",
        kind: "port",
        name: "Orbital freight terminal",
        inventory: {
          ore: 0,
          metal: 0,
          fuel: waypointFuel,
          food: 0,
          science: 0,
        },
        production: 0,
        worldIndex: 0,
        location: "orbit",
      },
    ];
  }
  sim.ships = [];
  sol.stocks = { ...sol.facilities[0].inventory };
  resetLedger(sim);
  return { sim, sol, a, b, w, d };
}

test("laneEdgesForStars links proximity pairs, spans all primaries deterministically and invalidates cache", () => {
  const sim = createSimulation(7);
  const primaries = sim.stars.filter((s) => !s.id.startsWith("survey-"));
  assert.equal(primaries.length, 160);
  const edges = laneEdgesForStars(primaries);
  const edgeKeys = new Set(edges.map((e) => `${e.a}|${e.b}`));
  for (let i = 0; i < primaries.length; i++) {
    for (let j = i + 1; j < primaries.length; j++) {
      const a = primaries[i];
      const b = primaries[j];
      const distance = Math.hypot(a.x - b.x, a.y - b.y) * 50;
      if (distance <= LANE_PROXIMITY_LY) {
        const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        assert.ok(edgeKeys.has(key), `missing proximity lane ${a.id}-${b.id}`);
      }
    }
  }
  for (const edge of edges) {
    assert.ok(edge.a < edge.b, "edges sorted a/b");
    assert.ok(edge.distanceLY > 0);
  }
  for (let i = 1; i < edges.length; i++) {
    const previous = edges[i - 1];
    const current = edges[i];
    assert.ok(
      previous.a < current.a ||
        (previous.a === current.a && previous.b < current.b),
      "edges sorted deterministically",
    );
  }
  const reversed = laneEdgesForStars([...primaries].reverse());
  assert.deepEqual(reversed, edges);

  const graph = laneGraph(sim);
  assert.equal(laneGraph(sim), graph, "cached graph reused until inputs change");
  const seen = new Set<string>(["sol"]);
  const queue = ["sol"];
  while (queue.length) {
    const current = queue.shift()!;
    for (const neighbor of graph.neighbors.get(current) ?? []) {
      if (seen.has(neighbor.to)) continue;
      seen.add(neighbor.to);
      queue.push(neighbor.to);
    }
  }
  assert.equal(seen.size, 160, "the lane network connects the whole galaxy");
  for (const list of graph.neighbors.values()) {
    for (let i = 1; i < list.length; i++)
      assert.ok(list[i - 1].to < list[i].to, "neighbors sorted by id");
  }
  assert.ok(edgeKeys.has("sol|star-4") || edgeKeys.has("star-4|sol"));

  // Survey systems never join the lane network.
  const survey = surveySystem(sim, {
    id: "survey-test-relay",
    name: "Test relay",
    x: sim.stars[0].x + 0.01,
    y: sim.stars[0].y,
    type: "M-type red dwarf",
    planets: 3,
    richness: 0.9,
    habitability: 0.2,
  });
  const withSurvey = laneGraph(sim);
  assert.equal(withSurvey.neighbors.has(survey.id), false);

  // Destroying a star invalidates the cached graph and removes its lanes.
  const victim = primaries.find((s) => s.id !== "sol")!;
  assert.ok((withSurvey.neighbors.get(victim.id) ?? []).length > 0);
  victim.destroyed = true;
  const afterDestroy = laneGraph(sim);
  assert.notEqual(afterDestroy, withSurvey);
  assert.equal(afterDestroy.neighbors.has(victim.id), false);
  assert.equal(
    afterDestroy.edges.some((e) => e.a === victim.id || e.b === victim.id),
    false,
  );

  // Moving a star next to Sol (Object.assign, as gameplay fixtures do)
  // invalidates the cache and creates the new proximity lane.
  const moved = createSimulation(7);
  const before = laneGraph(moved);
  const anchor = moved.stars[0];
  const mover = moved.stars.find(
    (star) =>
      star.id !== anchor.id &&
      !star.destroyed &&
      !(before.neighbors.get(anchor.id) ?? []).some((n) => n.to === star.id),
  )!;
  assert.ok(mover);
  assert.ok(distanceLY(anchor, mover) > LANE_PROXIMITY_LY);
  Object.assign(mover, { x: anchor.x + 0.01, y: anchor.y });
  const afterMove = laneGraph(moved);
  assert.notEqual(afterMove, before);
  const link = (afterMove.neighbors.get(anchor.id) ?? []).find(
    (n) => n.to === mover.id,
  );
  assert.ok(link, "new proximity lane appears after moving the star");
  assert.ok(link!.distanceLY <= LANE_PROXIMITY_LY);
});

test("planVoyage handles single-hop, multi-hop, fuel limits and return reserves", () => {
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  const proxima = sim.stars[4];
  const single = planVoyage(sim, sol, proxima, 0, "colony");
  assert.ok(single.ok);
  assert.equal(single.hops.length, 1);
  assert.equal(single.hops[0].from, "sol");
  assert.equal(single.hops[0].to, proxima.id);
  assert.ok(
    Math.abs(single.hops[0].years - travelYears(sim, sol, proxima)) < 1e-6,
  );
  assert.ok(Math.abs(single.totalYears - single.hops[0].years) < 1e-12);
  assert.equal(single.fuelCapacity, 3);
  assert.equal(single.fuelCapacity, fuelCapacityForKind("colony"));
  assert.equal(single.startingFuel, 3);
  assert.deepEqual(single.refuelStops, []);
  assert.equal(single.reason, undefined);

  const colonyPlans = planVoyagesFrom(sim, sol, 0, "colony");
  const multi = [...colonyPlans.values()].find((plan) => plan.hops.length >= 2);
  assert.ok(multi, "a multi-hop colony route exists");
  assert.equal(multi!.ok, true);
  assert.equal(multi!.hops[0].from, "sol");
  for (let i = 1; i < multi!.hops.length; i++)
    assert.equal(multi!.hops[i].from, multi!.hops[i - 1].to);
  const multiTotal = multi!.hops.reduce((sum, hop) => sum + hop.years, 0);
  assert.ok(Math.abs(multi!.totalYears - multiTotal) < 1e-9);
  const multiDestination = sim.stars.find(
    (star) => star.id === multi!.hops.at(-1)!.to,
  )!;
  assert.deepEqual(
    planVoyage(sim, sol, multiDestination, 0, "colony"),
    multi,
  );

  // Warship (4 jumps) reaches a 4-hop unclaimed star; colony (3) cannot.
  const { dist } = bfsDistances(sim, "sol");
  const starAtFour = sim.stars.find(
    (star) =>
      !star.id.startsWith("survey-") &&
      star.owner < 0 &&
      dist.get(star.id) === 4,
  );
  assert.ok(starAtFour);
  const warshipFour = planVoyage(sim, sol, starAtFour!, 0, "warship");
  assert.ok(warshipFour.ok);
  assert.equal(warshipFour.fuelCapacity, 4);
  assert.equal(warshipFour.startingFuel, 4);
  assert.ok(warshipFour.hops.length <= 4);
  assert.deepEqual(warshipFour.refuelStops, []);
  assert.equal(warshipFour.totalYears, warshipFour.hops.reduce((s, h) => s + h.years, 0));
  assert.equal(planVoyage(sim, sol, starAtFour!, 0, "colony").ok, false);

  const warshipPlans = planVoyagesFrom(sim, sol, 0, "warship");
  for (const plan of warshipPlans.values()) {
    assert.ok(plan.hops.length <= 4);
    assert.deepEqual(plan.refuelStops, [], "no refuel stop within tank range");
  }

  // Reserve return: a non-refuelling hostile destination reached on the last
  // jump is infeasible when a jump must remain; a 3-hop target is fine.
  const reserveFour = planVoyage(sim, sol, starAtFour!, 0, "warship", {
    reserveReturn: true,
  });
  assert.equal(reserveFour.ok, false);
  assert.match(reserveFour.reason ?? "", /No fuelled hyperlane route to/);
  const starAtThree = sim.stars.find(
    (star) =>
      !star.id.startsWith("survey-") &&
      star.id !== "sol" &&
      dist.get(star.id) === 3,
  )!;
  assert.ok(starAtThree);
  const reserveThree = planVoyage(sim, sol, starAtThree, 0, "warship", {
    reserveReturn: true,
  });
  assert.ok(reserveThree.ok);
  assert.ok(reserveThree.hops.length <= 3);
  assert.ok(planVoyage(sim, sol, starAtThree, 0, "warship").ok);

  // A refuelling destination waives the return reserve (the ship can refill there).
  const refuelSim = createSimulation(7);
  const sol2 = refuelSim.stars[0];
  const { dist: dist2 } = bfsDistances(refuelSim, "sol");
  const ownedDest = refuelSim.stars.find(
    (star) => star.owner < 0 && dist2.get(star.id) === 4,
  )!;
  ownedDest.owner = 0;
  ownedDest.facilities = [
    {
      id: "dest-port",
      kind: "port",
      name: "Orbital freight terminal",
      inventory: { ore: 0, metal: 0, fuel: 50, food: 0, science: 0 },
      production: 0,
      worldIndex: 0,
      location: "orbit",
    },
  ];
  const waived = planVoyage(refuelSim, sol2, ownedDest, 0, "warship", {
    reserveReturn: true,
  });
  assert.ok(waived.ok);
});

test("planner refuels only at owned or accord ports and finds longer routes via a port chain", () => {
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  const { dist, parent } = bfsDistances(sim, "sol");
  const far = sim.stars.find(
    (star) => star.owner < 0 && dist.get(star.id) === 4,
  )!;
  assert.ok(far);
  const before = planVoyage(sim, sol, far, 0, "colony");
  assert.equal(before.ok, false);
  assert.match(before.reason ?? "", /No fuelled hyperlane route to/);

  const path = pathFromParents(parent, "sol", far.id)!;
  assert.equal(path.length, 5);
  const waypoint = sim.stars.find((star) => star.id === path[3])!;
  waypoint.owner = 0;
  waypoint.facilities = [
    {
      id: "chain-port",
      kind: "port",
      name: "Orbital freight terminal",
      inventory: { ore: 0, metal: 0, fuel: 25, food: 0, science: 0 },
      production: 0,
      worldIndex: 0,
      location: "orbit",
    },
  ];
  const viaPort = planVoyage(sim, sol, far, 0, "colony");
  assert.ok(viaPort.ok);
  assert.ok(viaPort.hops.length >= 4);
  assert.deepEqual(viaPort.refuelStops, [waypoint.id]);
  let used = 0;
  for (let i = 0; i < viaPort.hops.length; i++) {
    used++;
    assert.ok(used <= viaPort.fuelCapacity, "no more than a tank between stops");
    if (i < viaPort.hops.length - 1 && viaPort.refuelStops.includes(viaPort.hops[i].to))
      used = 0;
  }
  assert.ok(canRefuelAt(sim, waypoint, 0));

  // A foreign port works only under an accord.
  const accordSim = createSimulation(7);
  const solA = accordSim.stars[0];
  const { dist: distA, parent: parentA } = bfsDistances(accordSim, "sol");
  const farA = accordSim.stars.find(
    (star) => star.owner < 0 && distA.get(star.id) === 4,
  )!;
  const pathA = pathFromParents(parentA, "sol", farA.id)!;
  const foreignPort = accordSim.stars.find((star) => star.id === pathA[3])!;
  assert.ok(intervene(accordSim, foreignPort.id, "seed").ok);
  assert.notEqual(foreignPort.owner, 0);
  assert.equal(canRefuelAt(accordSim, foreignPort, 0), false);
  assert.equal(planVoyage(accordSim, solA, farA, 0, "colony").ok, false);
  const relation = accordSim.relations.find(
    (r) => r.factions.includes(0) && r.factions.includes(foreignPort.owner),
  )!;
  assert.ok(relation);
  relation.status = "accord";
  assert.equal(canRefuelAt(accordSim, foreignPort, 0), true);
  const accordPlan = planVoyage(accordSim, solA, farA, 0, "colony");
  assert.ok(accordPlan.ok);
  assert.ok(accordPlan.refuelStops.includes(foreignPort.id));
  relation.status = "rivalry";
  assert.equal(canRefuelAt(accordSim, foreignPort, 0), false);
  assert.equal(planVoyage(accordSim, solA, farA, 0, "colony").ok, false);
});

test("planVoyage rejects invalid endpoints and unreachable voyages with plain reasons", () => {
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  const proxima = sim.stars[4];
  assert.equal(planVoyage(sim, sol, sol, 0, "colony").ok, false);
  const survey = surveySystem(sim, {
    id: "survey-dead-relay",
    name: "Dead Relay",
    x: sol.x + 0.01,
    y: sol.y,
    type: "M-type red dwarf",
    planets: 2,
    richness: 0.5,
    habitability: 0.2,
  });
  const surveyPlan = planVoyage(sim, sol, survey, 0, "colony");
  assert.equal(surveyPlan.ok, false);
  assert.match(surveyPlan.reason ?? "", /not connected to the hyperlane network/);
  const destroyed = sim.stars[5];
  destroyed.destroyed = true;
  const deadPlan = planVoyage(sim, sol, destroyed, 0, "colony");
  assert.equal(deadPlan.ok, false);
  assert.match(deadPlan.reason ?? "", /not connected to the hyperlane network/);
  const dry = planVoyage(sim, sol, proxima, 0, "colony", { fuel: 0 });
  assert.equal(dry.ok, false);
  assert.equal(dry.startingFuel, 0);
  assert.match(dry.reason ?? "", /No fuelled hyperlane route to/);
  assert.equal(previewVoyage(sim, "sol", survey.id, "colony").ok, false);
  assert.equal(previewVoyage(sim, "sol", "sol", "colony").ok, false);
  const preview = previewVoyage(sim, "sol", proxima.id, "colony");
  assert.ok(preview.ok);
  assert.ok(
    Math.abs(
      preview.totalYears - planVoyage(sim, sol, proxima, 0, "colony").totalYears,
    ) < 1e-12,
  );
  assert.equal(planVoyagesFrom(sim, "sol", 0, "colony").size >= 1, true);
  assert.equal(planVoyagesFrom(sim, "missing-star", 0, "colony").size, 0);
});

test("planVoyagesFrom matches planVoyage in one pass for every destination and fuel option", () => {
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  const variants: Array<{ kind: "colony" | "warship" | "freighter" | "troopTransport"; options: { fuel?: number; reserveReturn?: boolean } }> = [
    { kind: "colony", options: {} },
    { kind: "colony", options: { reserveReturn: true } },
    { kind: "warship", options: {} },
    { kind: "warship", options: { reserveReturn: true } },
    { kind: "freighter", options: {} },
    { kind: "warship", options: { fuel: 2 } },
    { kind: "warship", options: { fuel: 1 } },
    { kind: "warship", options: { fuel: 0 } },
  ];
  for (const { kind, options } of variants) {
    const plans = planVoyagesFrom(sim, sol, 0, kind, options);
    for (const [id, plan] of plans) {
      assert.equal(plan.ok, true);
      assert.ok(!id.startsWith("survey-"));
      const destination = sim.stars.find((star) => star.id === id)!;
      const single = planVoyage(sim, sol, destination, 0, kind, options);
      assert.deepEqual(plan, single, `${kind} ${JSON.stringify(options)} ${id}`);
      assert.equal(plan.totalYears, plan.hops.reduce((s, h) => s + h.years, 0));
    }
    if (options.fuel === 1) {
      for (const plan of plans.values()) assert.ok(plan.hops.length <= 1);
    }
    if (options.fuel === 0) assert.equal(plans.size, 0);
  }
});

test("dispatch sets hops, fuel and totalYears; tick traverses hops and refuels consuming exact port deuterium", () => {
  const { sim, sol, w, d } = chainFixture(12);
  const beforePortFuel = w.facilities[0].inventory.fuel;
  const result = dispatchShip(sim, "sol", d.id, "colony");
  assert.ok(result.ok, result.message);
  const ship = sim.ships.at(-1)!;
  const plan = planVoyage(sim, sol, d, 0, "colony");
  assert.ok(plan.ok);
  assert.equal(plan.hops.length, 4);
  assert.deepEqual(plan.refuelStops, [w.id]);
  assert.deepEqual(ship.route.hops, plan.hops);
  assert.equal(ship.fuel, 3);
  assert.equal(ship.fuelCapacity, 3);
  assert.equal(ship.totalYears, plan.totalYears);
  assert.equal(
    ship.totalYears,
    ship.route.hops!.reduce((sum, hop) => sum + hop.years, 0),
  );
  assert.equal(ship.route.hops!.length, 4);
  assert.equal(ship.waitingForFuel, undefined);
  const fuelBefore = materialTotals(sim).fuel;

  // Cross three hop boundaries: the third lands at tau-ceti with 0 jump
  // charges left, so it buys 2 charges (10 kt) from the 12 kt port stock.
  tick(sim, 300);
  assert.equal(sim.ships.length, 1);
  assert.equal(ship.fuel, 2);
  assert.equal(w.facilities[0].inventory.fuel, beforePortFuel - 10);
  assert.equal(sim.ledger.consumed.fuel, 10);
  assert.equal(materialTotals(sim).fuel, fuelBefore - 10);
  assertMaterialInvariant(sim);
  const progressAtWaypoint = ship.progress;
  assert.ok(ship.progress > 0 && ship.progress < 1);

  // The final hop burns a jump and arrives.
  tick(sim, 100);
  assert.equal(sim.ships.length, 0);
  assert.equal(d.owner, 0);
  assert.equal(ship.progress, 1);
  assert.equal(sim.ledger.consumed.fuel, 10);
  assert.ok(progressAtWaypoint < 1);
  assertMaterialInvariant(sim);
});

test("a dry waypoint makes the ship wait, logs once, and resumes after deuterium arrives", () => {
  const { sim, w, d } = chainFixture(0);
  assert.ok(dispatchShip(sim, "sol", d.id, "colony").ok);
  const ship = sim.ships.at(-1)!;
  tick(sim, 300);
  assert.equal(ship.waitingForFuel, true);
  assert.equal(ship.fuel, 0);
  assert.equal(sim.ships.length, 1);
  const heldProgress = ship.progress;
  const waitingEvents = () =>
    sim.events.filter(
      (event) =>
        event.type === "logistics" &&
        event.message ===
          `${ship.name} is waiting at ${w.name} for deuterium to refuel.`,
    );
  assert.equal(waitingEvents().length, 1);
  assert.equal(waitingEvents()[0].starId, w.id);
  assert.equal(waitingEvents()[0].message, `${ship.name} is waiting at ${w.name} for deuterium to refuel.`);

  const eventsBefore = sim.events.length;
  tick(sim, 50);
  assert.equal(ship.waitingForFuel, true);
  assert.equal(ship.progress, heldProgress);
  assert.equal(sim.ships.length, 1);
  assert.equal(waitingEvents().length, 1, "waiting log is written once");
  assert.equal(sim.events.length, eventsBefore, "holding position emits no spam");
  assertMaterialInvariant(sim);

  w.facilities[0].inventory.fuel += FUEL_PER_JUMP;
  sim.ledger.produced.fuel += FUEL_PER_JUMP;
  tick(sim, 0.1);
  assert.equal(ship.waitingForFuel, false);
  assert.equal(ship.fuel, 1);
  assert.equal(w.facilities[0].inventory.fuel, 0);
  assert.equal(sim.ledger.consumed.fuel, FUEL_PER_JUMP);
  assert.ok(ship.progress > heldProgress);
  assertMaterialInvariant(sim);

  tick(sim, 100);
  assert.equal(sim.ships.length, 0);
  assert.equal(d.owner, 0);
  assertMaterialInvariant(sim);
});

test("single-hop new voyages track travelYears; legacy ships without hops stay linear and fuel-free", () => {
  const sim = createSimulation(7);
  sim.nextAutonomy = Infinity;
  sim.nextWarReview = Infinity;
  sim.ships = [];
  resetLedger(sim);
  const sol = sim.stars[0];
  const proxima = sim.stars[4];
  const result = dispatchShip(sim, "sol", proxima.id, "colony");
  assert.ok(result.ok, result.message);
  const ship = sim.ships.at(-1)!;
  assert.equal(ship.route.hops?.length, 1);
  assert.equal(ship.fuel, 3);
  assert.equal(ship.fuelCapacity, 3);
  const expected = travelYears(sim, sol, proxima);
  assert.ok(Math.abs(ship.totalYears - expected) < 1e-6);
  tick(sim, expected);
  assert.equal(sim.ships.includes(ship), false);
  assert.equal(proxima.owner, 0);
  assertMaterialInvariant(sim);

  const legacy = createSimulation(7);
  legacy.nextAutonomy = Infinity;
  legacy.nextWarReview = Infinity;
  const legacyShip = legacy.ships[0];
  delete legacyShip.route.hops;
  delete legacyShip.fuel;
  delete legacyShip.fuelCapacity;
  delete legacyShip.waitingForFuel;
  legacyShip.totalYears = 5;
  legacyShip.progress = 0;
  tick(legacy, 0.1);
  assert.ok(Math.abs(legacyShip.progress - 0.1 / 5) < 1e-12);
  assert.equal(legacyShip.fuel, undefined);
  assert.equal(legacyShip.fuelCapacity, undefined);
  assert.equal(legacyShip.waitingForFuel, undefined);
  assert.equal("hops" in legacyShip.route, false);
  legacyShip.progress = 0.99;
  tick(legacy, 0.1);
  assert.equal(legacy.ships.includes(legacyShip), false);
  assert.equal(legacy.stars[4].owner, 0);
  assertMaterialInvariant(legacy);
});

test("redirectVessel plans hopped routes, refuels at the origin only when needed, and falls back safely", () => {
  const { sim, sol, a, b, d } = chainFixture(20);
  assert.ok(dispatchShip(sim, "sol", a.id, "colony").ok);
  const ship = sim.ships.at(-1)!;
  const planToB = planVoyage(sim, sol, b, 0, "colony");
  assert.ok(planToB.ok);
  assert.equal(planToB.hops.length, 2);
  const ledgerBefore = sim.ledger.consumed.fuel;
  redirectVessel(sim, ship, sol, b);
  assert.equal(ship.origin, "sol");
  assert.equal(ship.destination, b.id);
  assert.equal(ship.progress, 0);
  assert.equal(ship.totalYears, planToB.totalYears);
  assert.deepEqual(ship.route.hops, planToB.hops);
  assert.equal(ship.fuel, 3);
  assert.equal(ship.fuelCapacity, 3);
  assert.equal(ship.waitingForFuel, false);
  assert.equal(sim.ledger.consumed.fuel, ledgerBefore, "ordinary redirect keeps ledger untouched");
  const border = ship.departureYear;
  assert.equal(border, sim.year);

  // Low fuel at an owned port: the redirect tops up from port deuterium only
  // because the route is infeasible with the remaining charge.
  ship.fuel = 1;
  const solPort = sol.facilities.find((f) => f.kind === "port")!;
  const portFuelBefore = solPort.inventory.fuel;
  const consumedBefore = sim.ledger.consumed.fuel;
  redirectVessel(sim, ship, sol, b);
  assert.equal(ship.fuel, 3);
  assert.equal(sim.ledger.consumed.fuel, consumedBefore + 10);
  assert.equal(solPort.inventory.fuel, portFuelBefore - 10);
  assert.deepEqual(ship.route.hops, planVoyage(sim, sol, b, 0, "colony").hops);
  assertMaterialInvariant(sim);

  // Fallback to the legacy direct leg when no fuelled route exists.
  const fallback = chainFixture(0, false);
  assert.ok(dispatchShip(fallback.sim, "sol", fallback.a.id, "colony").ok);
  const fallbackShip = fallback.sim.ships.at(-1)!;
  const fallbackConsumed = fallback.sim.ledger.consumed.fuel;
  const directYears = travelYears(fallback.sim, fallback.sol, fallback.d, fallbackShip.owner);
  redirectVessel(fallback.sim, fallbackShip, fallback.sol, fallback.d);
  assert.equal(fallbackShip.origin, "sol");
  assert.equal(fallbackShip.destination, fallback.d.id);
  assert.equal(fallbackShip.progress, 0);
  assert.equal(fallbackShip.totalYears, directYears);
  assert.equal(fallbackShip.route.hops, undefined);
  assert.equal(fallbackShip.waitingForFuel, false);
  assert.equal(fallback.sim.ledger.consumed.fuel, fallbackConsumed);

  // Legacy ships with no fuelCapacity keep the exact direct redirect path.
  const legacy = chainFixture(0, false);
  assert.ok(dispatchShip(legacy.sim, "sol", legacy.a.id, "colony").ok);
  const legacyShip = legacy.sim.ships.at(-1)!;
  delete legacyShip.fuelCapacity;
  delete legacyShip.fuel;
  redirectVessel(legacy.sim, legacyShip, legacy.sol, legacy.b);
  assert.equal(
    legacyShip.totalYears,
    travelYears(legacy.sim, legacy.sol, legacy.b, legacyShip.owner),
  );
  assert.equal(legacyShip.route.hops, undefined);
  assert.equal(legacyShip.fuelCapacity, undefined);
  assert.equal(legacyShip.fuel, undefined);
});

test("tick chunking is invariant across multi-hop refuelling", () => {
  for (const years of [2, 310]) {
    const one = chainFixture(12);
    const many = chainFixture(12);
    assert.ok(dispatchShip(one.sim, "sol", one.d.id, "colony").ok);
    assert.ok(dispatchShip(many.sim, "sol", many.d.id, "colony").ok);
    tick(one.sim, years);
    for (let i = 0; i < Math.round(years / 0.1); i++) tick(many.sim, 0.1);
    assert.deepEqual(one.sim, many.sim);
  }
});

test("migration sanitizes hop/fuel fields only on hopped ships", () => {
  const sim = createSimulation(7);
  const raw = JSON.parse(saveSimulation(sim));
  const hopped = raw.ships[0];
  hopped.route.hops = [
    { from: "sol", to: "star-4", years: 21.2 },
    { from: "star-4", to: "sol", years: -5 },
    { from: 5, to: "sol", years: 2 },
    null,
  ];
  hopped.fuelCapacity = 99;
  hopped.fuel = 42;
  hopped.waitingForFuel = "yes";
  const legacy = JSON.parse(JSON.stringify(raw.ships[0]));
  legacy.id = "ship-legacy";
  legacy.route.hops = [];
  delete legacy.route.hops;
  delete legacy.fuel;
  delete legacy.fuelCapacity;
  delete legacy.waitingForFuel;
  raw.ships.push(legacy);
  const loaded = loadSimulation(JSON.stringify(raw))!;
  const loadedHopped = loaded.ships.find((s) => s.id === hopped.id)!;
  assert.deepEqual(loadedHopped.route.hops, [
    { from: "sol", to: "star-4", years: 21.2 },
  ]);
  assert.equal(loadedHopped.fuelCapacity, 3);
  assert.equal(loadedHopped.fuel, 3);
  assert.equal(loadedHopped.waitingForFuel, false);
  const loadedLegacy = loaded.ships.find((s) => s.id === "ship-legacy")!;
  assert.equal("hops" in loadedLegacy.route, false);
  assert.equal(loadedLegacy.fuel, undefined);
  assert.equal(loadedLegacy.fuelCapacity, undefined);
  assert.equal(loadedLegacy.waitingForFuel, undefined);
  const roundtrip = loadSimulation(saveSimulation(createSimulation(7)))!;
  assert.deepEqual(roundtrip.ships, createSimulation(7).ships);
});

function mulberryNext(state: number) {
  let t = (state += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { state, value: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}

function rngForSecondDraw(lo: number, hi: number) {
  for (let seed = 1; seed < 50_000_000; seed += 1013) {
    const first = mulberryNext(seed);
    const second = mulberryNext(first.state);
    if (second.value >= lo && second.value < hi) return seed;
  }
  throw new Error("no rng state found");
}

test("autonomy colony dispatch uses fuelled lane reach, caps colony ships and lowers cadence", () => {
  // Expansionist launch succeeds when the roll is between the new 0.42 and
  // old 0.65 chance; a non-Expansionist with the same roll does not launch.
  const roll = rngForSecondDraw(0.42, 0.55);
  const cooperative = createSimulation(7);
  cooperative.nextWarReview = Infinity;
  cooperative.nextAutonomy = cooperative.year + 0.1;
  cooperative.factions[0].disposition = "Cooperative";
  cooperative.factions[0].mods!.expansion = 1;
  cooperative.rng = roll;
  tick(cooperative, 0.1);
  assert.equal(
    cooperative.ships.filter((ship) => ship.kind === "colony").length,
    1,
    "non-Expansionist colony chance is now 0.42",
  );

  const sim = createSimulation(7);
  sim.nextWarReview = Infinity;
  sim.nextAutonomy = sim.year + 0.1;
  sim.factions[0].mods!.expansion = 1;
  sim.rng = roll;
  tick(sim, 0.1);
  const colonyShips = sim.ships.filter((ship) => ship.kind === "colony");
  assert.equal(colonyShips.length, 2, "Expansionist launch chance 0.55 allows the roll");
  const launched = colonyShips.find((ship) => ship.id !== "ship-1")!;
  assert.ok(launched);
  const sol = sim.stars[0];
  const destination = sim.stars.find((star) => star.id === launched.destination)!;
  const plan = planVoyage(sim, sol, destination, 0, "colony");
  assert.ok(plan.ok);
  assert.equal(plan.totalYears, launched.totalYears);
  assert.deepEqual(launched.route.hops, plan.hops);
  assert.ok(launched.route.hops!.length <= 3);
  assert.ok(launched.totalYears <= 210);
  const farStar = sim.stars.find(
    (star) =>
      star.owner < 0 &&
      !star.id.startsWith("survey-") &&
      !planVoyage(sim, sol, star, 0, "colony").ok,
  );
  assert.ok(farStar, "unreachable far star exists");
  assert.notEqual(launched.destination, farStar!.id);
});
