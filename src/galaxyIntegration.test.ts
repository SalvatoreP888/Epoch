import assert from "node:assert/strict";
import test from "node:test";
import {
  createNewGalaxy,
  dispatchShip,
  emptyCargo,
  intervene,
  loadSimulation,
  materialTotals,
  RESOURCES,
  saveSimulation,
  tick,
  type Simulation,
} from "./sim";
import { laneGraph, planVoyage, previewVoyage } from "./hyperlanes";
import { shipActiveLeg, syncWorlds } from "./worlds";

const observer = { autoPropulsion: true };

/** Conservation plus finite/healthy numeric fields across a live galaxy. */
function assertGalaxyHealthy(sim: Simulation) {
  const totals = materialTotals(sim);
  for (const r of RESOURCES) {
    const expected =
      sim.ledger.initial[r] + sim.ledger.produced[r] - sim.ledger.consumed[r];
    assert.ok(
      Math.abs(totals[r] - expected) < 1e-4,
      `${r}: materialTotals ${totals[r]} vs ledger ${expected}`,
    );
    assert.ok(totals[r] >= -1e-8, `${r} totals negative`);
  }
  const numericStarFields = [
    "population",
    "troops",
    "warships",
    "fleetHealth",
    "defense",
    "fortifications",
    "richness",
    "habitability",
    "salvageMetal",
  ] as const;
  for (const star of sim.stars) {
    for (const field of numericStarFields) {
      assert.ok(
        Number.isFinite(star[field] as number),
        `${star.id}.${field} is not finite`,
      );
    }
    assert.ok(star.population >= 0, `${star.id} population negative`);
    for (const facility of star.facilities)
      for (const r of RESOURCES)
        assert.ok(
          Number.isFinite(facility.inventory[r]) &&
            facility.inventory[r] >= -1e-8,
          `${star.id}/${facility.kind}/${r}`,
        );
    for (const hauler of star.haulers)
      for (const r of RESOURCES)
        assert.ok(
          Number.isFinite(hauler.cargo[r]) && hauler.cargo[r] >= -1e-8,
          `${star.id}/hauler/${r}`,
        );
    for (const world of star.worlds)
      assert.ok(
        Number.isFinite(world.population) && world.population >= 0,
        `${star.id}/${world.name} population`,
      );
  }
  for (const faction of sim.factions) {
    assert.ok(
      Number.isFinite(faction.militarization),
      `${faction.name} militarization`,
    );
    if (faction.warSupport !== undefined)
      assert.ok(
        Number.isFinite(faction.warSupport),
        `${faction.name} warSupport`,
      );
  }
  for (const ship of sim.ships) {
    assert.ok(
      Number.isFinite(ship.progress) &&
        ship.progress >= 0 &&
        ship.progress <= 1,
      `${ship.id} progress`,
    );
    assert.ok(
      Number.isFinite(ship.totalYears) && ship.totalYears >= 0,
      `${ship.id} totalYears`,
    );
    for (const r of RESOURCES)
      assert.ok(
        Number.isFinite(ship.cargo[r]) && ship.cargo[r] >= -1e-8,
        `${ship.id}/${r}`,
      );
  }
}

/**
 * Controlled lane chain inside a full new galaxy: a new galaxy with ten
 * factions, but Sol and four unclaimed primary stars are moved to a far-off
 * 4-hop line (20 ly per hop, 100 years per hop at the starting 0.2 ly/y drive).
 * The third star is an owned Terran waypoint port; all other stars stay inert
 * unclaimed worlds. No review clocks are forced to Infinity because that value
 * is not save-stable.
 */
function newGalaxyChain(waypointFuel: number) {
  const sim = createNewGalaxy(7);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  const sol = sim.stars[0];
  const freeStars = sim.stars
    .filter(
      (star) =>
        star.owner < 0 &&
        !star.id.startsWith("survey-") &&
        star.id !== sol.id &&
        star.id !== "star-4",
    )
    .slice(0, 4);
  const chain = [sol, ...freeStars];
  chain.forEach((star, index) => {
    star.x = 5000 + index * 0.4;
    star.y = 5000;
    if (index === 0) return;
    star.owner = -1;
    star.facilities = [];
    star.haulers = [];
    star.troops = 0;
    star.warships = 0;
    star.fleetHealth = 0;
    star.defense = 0;
  });
  const [origin, , , waypoint, destination] = chain;
  assert.equal(origin.id, "sol");
  waypoint.owner = 0;
  waypoint.facilities = [
    {
      id: "waypoint-port",
      kind: "port",
      name: "Orbital freight terminal",
      inventory: { ore: 0, metal: 0, fuel: waypointFuel, food: 0, science: 0 },
      production: 0,
      worldIndex: 0,
      location: "orbit",
    },
  ];
  sim.ships = [];
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
  return { sim, waypoint, destination };
}

test("new galaxy: 250 years of lane-bound expansion stays finite, gradual and conserved", () => {
  const baseline = createNewGalaxy(7);
  assert.equal(baseline.factions.length, 10);
  const startingHomes = baseline.stars
    .filter((star) => star.owner >= 0)
    .map((star) => ({ id: star.id, owner: star.owner }));
  assert.equal(startingHomes.length, 10);

  const sim = createNewGalaxy(7);
  tick(sim, 60, observer);
  assert.equal(sim.year, 2260);
  const ownedAt2260 = sim.stars.filter((star) => star.owner >= 0);
  // Slower post-merge expansion cadence: modest growth by 2260 (measured 15
  // owned systems), nowhere near instant galaxy-wide colonization.
  assert.ok(ownedAt2260.length > 10, "new colonies are founded by 2260");
  assert.ok(
    ownedAt2260.length <= 20,
    `early expansion should stay bounded, got ${ownedAt2260.length}`,
  );
  // Before warp drive, cross-region lane hops are too long to finish, so every
  // colony founded by 2260 stays inside its owner's home region.
  for (const star of ownedAt2260) {
    const faction = sim.factions[star.owner];
    assert.ok(faction, `owner faction ${star.owner} exists`);
    const home = sim.stars.find((candidate) => candidate.id === faction.home);
    assert.ok(home, `${faction.name} home exists`);
    assert.equal(
      star.region,
      home.region,
      `${star.id} should remain in ${faction.name}'s home region by 2260`,
    );
  }

  tick(sim, 190, observer); // 250 years total
  assert.equal(sim.year, 2450);
  // Initial ten civilizations still exist (homes held) while colonial
  // independence has evolved the roster with new factions (measured 16).
  assert.ok(
    sim.factions.length > 10,
    "long-running colonies should found new civilizations",
  );
  for (let id = 0; id < 10; id++)
    assert.ok(
      sim.factions.some((faction) => faction.id === id),
      `initial faction ${id} still exists`,
    );
  for (const home of startingHomes) {
    const star = sim.stars.find((candidate) => candidate.id === home.id)!;
    assert.equal(
      star.owner,
      home.owner,
      `${home.id} is still held by its starting faction`,
    );
  }
  const ownedAt2450 = sim.stars.filter((star) => star.owner >= 0);
  assert.ok(
    ownedAt2450.length > ownedAt2260.length,
    "colonization continues gradually after 2260",
  );
  assert.ok(
    ownedAt2450.length <= 32,
    `expansion should stay bounded by 2450, got ${ownedAt2450.length}`,
  );
  assertGalaxyHealthy(sim);
  // Derived world shares are refreshed on read/save; canonicalize before the
  // full evolved-state save round-trip.
  for (const star of sim.stars) syncWorlds(star);
  assert.deepEqual(loadSimulation(saveSimulation(sim)), sim);
});

test("new galaxy tick chunking is invariant", () => {
  const bulk = createNewGalaxy(7);
  const fine = createNewGalaxy(7);
  tick(bulk, 50, observer);
  for (let i = 0; i < 500; i++) tick(fine, 0.1, observer);
  assert.deepEqual(bulk, fine);
  assert.equal(bulk.year, 2250);
  assertGalaxyHealthy(bulk);
});

test("new galaxy: save/load round-trips an active multi-hop refuelling state and an emergency jump", () => {
  const { sim, waypoint, destination } = newGalaxyChain(12);
  const launched = dispatchShip(sim, "sol", destination.id, "colony");
  assert.ok(launched.ok, launched.message);
  const ship = sim.ships.at(-1)!;
  assert.equal(ship.route.hops?.length, 4);
  assert.deepEqual(
    planVoyage(sim, sim.stars[0], destination, 0, "colony").refuelStops,
    [waypoint.id],
  );
  tick(sim, 300, observer);
  assert.ok(
    Math.abs(ship.progress - 0.75) < 1e-6,
    `waypoint progress=${ship.progress}`,
  );
  // The owned waypoint refills the 3-charge colony tank for free; no port
  // deuterium or ledger fuel is consumed.
  assert.equal(ship.fuel, 3);
  assert.ok(!ship.waitingForFuel);
  assert.equal(waypoint.facilities[0].inventory.fuel, 12);
  assertGalaxyHealthy(sim);
  for (const star of sim.stars) syncWorlds(star);
  assert.deepEqual(loadSimulation(saveSimulation(sim)), sim);

  // Waypoint captured mid-flight: the ship draws an emergency jump charge so
  // it is never stranded, and that state survives save/load.
  const emergency = newGalaxyChain(0);
  const emergencyLaunch = dispatchShip(
    emergency.sim,
    "sol",
    emergency.destination.id,
    "colony",
  );
  assert.ok(emergencyLaunch.ok, emergencyLaunch.message);
  const stranded = emergency.sim.ships.at(-1)!;
  emergency.waypoint.owner = -1;
  tick(emergency.sim, 300, observer);
  assert.equal(stranded.fuel, 1);
  assert.ok(stranded.progress > 0 && stranded.progress < 1);
  assert.ok(emergency.sim.ships.includes(stranded));
  for (const star of emergency.sim.stars) syncWorlds(star);
  assert.deepEqual(
    loadSimulation(saveSimulation(emergency.sim)),
    emergency.sim,
  );
});

test("new galaxy defaults: 10 factions, fuelled dispatch, preview reach and return reserve", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.factions.length, 10);
  assert.equal(sim.relations.length, 45);
  assert.equal(sim.factions[0].name, "Terran Union");
  assert.equal(sim.factions[0].home, "sol");
  assert.equal(sim.stars.filter((star) => star.owner >= 0).length, 10);

  // Far Arcturus is outside the colony jump tank's reach; one-hop Proxima is
  // accepted and previews a single lane hop.
  const far = previewVoyage(sim, "sol", "arcturus", "colony");
  assert.equal(far.ok, false);
  assert.match(far.reason ?? "", /No fuelled hyperlane route to Arcturus/);
  const near = previewVoyage(sim, "sol", "star-4", "colony");
  assert.ok(near.ok);
  assert.equal(near.hops.length, 1);
  assert.equal(near.hops[0].from, "sol");
  assert.equal(near.hops[0].to, "star-4");

  // Dispatched ships carry their lane hop plan and jump tank.
  const launched = dispatchShip(sim, "sol", "star-4", "colony");
  assert.ok(launched.ok, launched.message);
  const colony = sim.ships.at(-1)!;
  assert.deepEqual(colony.route.hops, near.hops);
  assert.equal(colony.fuelCapacity, 3);
  assert.equal(colony.fuel, 3);
  assert.ok(colony.route.hops!.length >= 1);

  // Return reserve: a non-refuelling hostile star four hops from Sol is
  // normally reachable by a 4-jump warship, but a warship dispatch must keep
  // one jump in reserve for the return, so the planner and dispatch refuse it.
  const graph = laneGraph(sim);
  const dist = new Map<string, number>([["sol", 0]]);
  const queue = ["sol"];
  while (queue.length) {
    const current = queue.shift()!;
    for (const neighbor of graph.neighbors.get(current) ?? []) {
      if (dist.has(neighbor.to)) continue;
      dist.set(neighbor.to, dist.get(current)! + 1);
      queue.push(neighbor.to);
    }
  }
  const fourHop = sim.stars.find(
    (star) =>
      star.owner < 0 &&
      !star.id.startsWith("survey-") &&
      dist.get(star.id) === 4,
  );
  assert.ok(fourHop, "new galaxy exposes a 4-hop unclaimed star");
  const plain = planVoyage(sim, sim.stars[0], fourHop!, 0, "warship");
  assert.ok(plain.ok);
  assert.equal(plain.hops.length, 4);
  const reserved = planVoyage(sim, sim.stars[0], fourHop!, 0, "warship", {
    reserveReturn: true,
  });
  assert.equal(reserved.ok, false);
  assert.ok(intervene(sim, fourHop!.id, "seed").ok);
  const refused = dispatchShip(sim, "sol", fourHop!.id, "warship");
  assert.equal(refused.ok, false);
  assert.match(refused.message ?? "", /No fuelled hyperlane route/);

  // A nearby hostile target lets a warship dispatch with its 4-jump tank.
  const warSim = createNewGalaxy(7);
  const home = warSim.stars.find((star) => star.id === "sol")!;
  const hostile = warSim.stars.find((star) => star.id === "arcturus")!;
  Object.assign(hostile, { x: home.x + 0.15, y: home.y });
  const warLaunch = dispatchShip(warSim, "sol", "arcturus", "warship");
  assert.ok(warLaunch.ok, warLaunch.message);
  const warship = warSim.ships.at(-1)!;
  assert.equal(warship.fuelCapacity, 4);
  assert.equal(warship.fuel, 4);
  assert.equal(warship.route.hops?.length, 1);
  assert.equal(warship.route.hops?.[0].to, "arcturus");
  assert.deepEqual(warship.militaryOrder, {
    kind: "deliberate",
    targetFactionId: 1,
  });
});

test("shipActiveLeg switches at hop boundaries and keeps legacy crossings direct", () => {
  const hopped = {
    origin: "sol",
    destination: "b",
    progress: 0,
    totalYears: 50,
    route: {
      origin: { starId: "sol", worldIndex: 0, orbitAU: 1, phase: 0 },
      destination: { starId: "b", worldIndex: 0, orbitAU: 1, phase: 0 },
      hops: [
        { from: "sol", to: "a", years: 20 },
        { from: "a", to: "b", years: 30 },
      ],
    },
  };
  assert.deepEqual(shipActiveLeg(hopped, 0), {
    index: 0,
    from: "sol",
    to: "a",
    progress: 0,
    years: 20,
  });
  const beforeBoundary = shipActiveLeg(hopped, 0.39);
  assert.equal(beforeBoundary.index, 0);
  assert.equal(beforeBoundary.from, "sol");
  assert.equal(beforeBoundary.to, "a");
  assert.ok(Math.abs(beforeBoundary.progress - 0.975) < 1e-9);
  assert.equal(beforeBoundary.years, 20);
  // At 20/50 = 0.4 the first hop is complete and the active leg is the second
  // lane hop at its local progress 0.
  const atBoundary = shipActiveLeg(hopped, 0.4);
  assert.equal(atBoundary.index, 1);
  assert.equal(atBoundary.from, "a");
  assert.equal(atBoundary.to, "b");
  assert.ok(Math.abs(atBoundary.progress) < 1e-9);
  assert.equal(atBoundary.years, 30);
  const midSecond = shipActiveLeg(hopped, 0.55);
  assert.equal(midSecond.index, 1);
  assert.ok(Math.abs(midSecond.progress - 0.25) < 1e-9);
  const done = shipActiveLeg(hopped, 1);
  assert.equal(done.index, 1);
  assert.equal(done.from, "a");
  assert.equal(done.to, "b");
  assert.ok(Math.abs(done.progress - 1) < 1e-9);
  assert.equal(done.years, 30);

  // Legacy ships without route.hops remain a single origin -> destination leg.
  const legacy = {
    origin: "sol",
    destination: "arcturus",
    progress: 0.4,
    totalYears: 25,
  };
  assert.deepEqual(shipActiveLeg(legacy), {
    index: 0,
    from: "sol",
    to: "arcturus",
    progress: 0.4,
    years: 25,
  });
  assert.deepEqual(shipActiveLeg(legacy, 0.8), {
    index: 0,
    from: "sol",
    to: "arcturus",
    progress: 0.8,
    years: 25,
  });
  assert.equal(shipActiveLeg(legacy, 2).progress, 1);
});
