import assert from "node:assert/strict";
import test from "node:test";
import {
  createNewGalaxy,
  devourCapturedSystem,
  dispatchShip,
  emptyCargo,
  getInventory,
  intervene,
  isHiveFaction,
  loadSimulation,
  materialTotals,
  PortDistanceTable,
  RESOURCES,
  saveSimulation,
  tick,
  travelYears,
  type Simulation,
  type Star,
} from "./sim";
import {
  chainJumpYears,
  hopDistance,
  hopDistancesFrom,
  laneGraph,
  planVoyage,
  previewVoyage,
} from "./hyperlanes";
import { getWorlds, shipActiveLeg, syncWorlds } from "./worlds";
import { loadGame, saveGame } from "./persistence";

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
 * Controlled 4-hop hyperlane stretch starting at Sol inside the real web
 * galaxy. Sol stays the developed origin; the intermediate web stars are
 * unclaimed, offset 3 becomes an owned port-only waypoint, and offset 4 is
 * the unclaimed colony destination. No review clocks are forced to Infinity
 * because that value is not save-stable.
 */
function newGalaxyChain(waypointFuel: number) {
  const sim = createNewGalaxy(7);
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  sim.ships = [];
  const graph = laneGraph(sim);
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const sol = byId.get("sol")!;
  // BFS over the hyperlane web from Sol, then pick a 4-hop path whose stars
  // are all unclaimed and intact.
  const parent = new Map<string, string>();
  const depth = new Map<string, number>([[sol.id, 0]]);
  const queue = [sol.id];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    for (const neighbor of graph.neighbors.get(current) ?? []) {
      if (depth.has(neighbor.to)) continue;
      depth.set(neighbor.to, (depth.get(current) ?? 0) + 1);
      parent.set(neighbor.to, current);
      queue.push(neighbor.to);
    }
  }
  const ends = sim.stars
    .filter((star) => depth.get(star.id) === 4)
    .sort((a, b) => a.id.localeCompare(b.id));
  let path: Star[] | undefined;
  for (const end of ends) {
    const reversed = [end.id];
    let current = end.id;
    while (current !== sol.id) {
      const previous = parent.get(current);
      if (previous === undefined) break;
      reversed.push(previous);
      current = previous;
    }
    if (current !== sol.id || reversed.length !== 5) continue;
    const candidate = reversed
      .reverse()
      .map((id) => byId.get(id))
      .filter((star): star is Star => Boolean(star));
    if (
      candidate.length === 5 &&
      candidate
        .slice(1)
        .every((star) => star.owner === -1 && !star.destroyed)
    ) {
      path = candidate;
      break;
    }
  }
  assert.ok(path, "an unclaimed 4-hop web path from Sol exists");
  const [origin, , , waypoint, destination] = path;
  assert.equal(origin.id, "sol");
  for (let i = 1; i < path.length; i++) {
    assert.ok(
      (graph.neighbors.get(path[i - 1].id) ?? []).some(
        (neighbor) => neighbor.to === path[i].id,
      ),
      `${path[i - 1].id} -> ${path[i].id} is a hyperlane edge`,
    );
  }
  waypoint.owner = 0;
  getWorlds(sim, waypoint);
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
  waypoint.stocks = getInventory(waypoint);
  syncWorlds(waypoint);
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
  return { sim, waypoint, destination, origin, path };
}

/** Place a zero-inventory operating port on an unclaimed star next to Sol. */
function placePortNearSol(sim: Simulation, owner: number): Star {
  const hops = hopDistancesFrom(sim, "sol");
  const star = sim.stars
    .filter(
      (candidate) =>
        candidate.owner < 0 &&
        !candidate.destroyed &&
        (hops.get(candidate.id) ?? Infinity) <= 1,
    )
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  assert.ok(star, "an unclaimed star within one hop of Sol exists");
  star.owner = owner;
  getWorlds(sim, star);
  star.facilities = [
    {
      id: `${star.id}-contact-port`,
      kind: "port",
      name: "Contact relay",
      inventory: emptyCargo(),
      production: 0,
      worldIndex: 0,
      location: "orbit",
    },
  ];
  star.haulers = [];
  star.stocks = getInventory(star);
  syncWorlds(star);
  return star;
}

test("first contact: Terran and machine remain unaware until meeting, then open neutral relations", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.relations.length, 0);
  assert.equal(sim.wars.length, 0);
  const contactStar = placePortNearSol(sim, 1);

  tick(sim, 12, observer);
  assert.equal(sim.year, 2212);
  assert.equal(sim.relations.length, 1, "only the pair that met has a relation");
  const relation = sim.relations[0];
  assert.deepEqual(relation.factions, [0, 1]);
  assert.equal(relation.status, "neutral");
  assert.equal(relation.sinceYear, 2212);
  assert.equal(sim.wars.length, 0, "human-machine first contact is peaceful");
  assert.ok(relation.ports?.includes("sol"));
  assert.ok(relation.ports?.includes(contactStar.id));
  assert.equal(relation.lastChange?.type, "diplomacy");
  assert.equal(relation.lastChange?.diplomacy?.kind, "neutral");
  const contactMessage = relation.lastChange?.message ?? "";
  assert.ok(
    contactMessage.startsWith(
      "Terran Union and Cogitum Collective made first contact between ",
    ),
  );
  assert.ok(
    contactMessage.includes("Sol") && contactMessage.includes(contactStar.name),
  );
  const firstContact = sim.almanac.find(
    (entry) =>
      entry.kind === "diplomacy" &&
      entry.headline === "First contact: Terran Union and Cogitum Collective",
  );
  assert.ok(firstContact, "first contact is recorded in the Almanac");
  assert.equal(firstContact?.text, relation.lastChange?.message);
  assert.deepEqual(firstContact?.factionIds, [0, 1]);
  assert.ok(!sim.relations.some((entry) => entry.factions.includes(2)));
  assert.ok(
    !sim.events.some((event) => event.message.includes("falls upon")),
    "the unmet Hive has not fallen upon anyone",
  );

  // Subsequent diplomacy works normally: the next review opens a trade accord.
  tick(sim, 12, observer);
  assert.equal(sim.year, 2224);
  assert.equal(relation.status, "accord");
  assert.equal(sim.relations.length, 1);
  assert.equal(sim.wars.length, 0);
});

test("first contact: the Hive stays peaceful until meeting, then immediately falls upon the power it meets", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.relations.length, 0);
  assert.equal(sim.wars.length, 0);
  const hiveContactStar = placePortNearSol(sim, 2);

  tick(sim, 12, observer);
  assert.equal(sim.year, 2212);
  assert.equal(sim.relations.length, 1, "only the Terran-Hive pair has met");
  const relation = sim.relations[0];
  assert.deepEqual(relation.factions, [0, 2]);
  assert.equal(relation.status, "war");
  assert.equal(relation.sinceYear, 2212);
  assert.ok(relation.ports?.includes("sol"));
  assert.ok(relation.ports?.includes(hiveContactStar.id));
  assert.equal(relation.lastChange?.diplomacy?.kind, "war");
  assert.equal(
    relation.lastChange?.message,
    "The Great Hive falls upon Terran Union without warning or terms.",
  );
  assert.equal(relation.lastChange?.starId, "sol");
  assert.equal(sim.wars.length, 1, "the first-contact war has a WarRecord");
  const war = sim.wars[0];
  assert.equal(war.startYear, 2212);
  assert.equal(war.attackerId, 2);
  assert.equal(war.defenderId, 0);
  assert.equal(war.endYear, undefined);
  assert.ok(war.aims.includes("sol"));
  const warEntry = sim.almanac.find((entry) => entry.kind === "diplomacy");
  assert.ok(warEntry, "the Hive war declaration is recorded in the Almanac");
  assert.equal(warEntry?.headline, "The Great Hive declares war on Terran Union");
  assert.equal(warEntry?.text, relation.lastChange?.message);
  assert.equal(warEntry?.starId, "sol");
  // The machine intelligence remains unmet and at peace with both powers.
  assert.ok(!sim.relations.some((entry) => entry.factions.includes(1)));
  assert.ok(
    sim.events.every(
      (event) =>
        !event.message.includes("Machine Collective") ||
        event.type !== "diplomacy",
    ),
  );
});

test("new chain galaxy: 250 years of lane-bound expansion stays finite, gradual and conserved with only three powers", () => {
  const baseline = createNewGalaxy(7);
  assert.equal(baseline.galaxy, "chain");
  assert.equal(baseline.factions.length, 3);
  const startingHomes = baseline.stars
    .filter((star) => star.owner >= 0)
    .map((star) => ({ id: star.id, owner: star.owner }));
  assert.equal(startingHomes.length, 3);

  const sim = createNewGalaxy(7);
  tick(sim, 60, observer);
  assert.equal(sim.year, 2260);
  const ownedAt2260 = sim.stars.filter((star) => star.owner >= 0);
  assert.ok(ownedAt2260.length > 3, "new colonies are founded by 2260");
  assert.ok(
    ownedAt2260.length <= 30,
    `early expansion should stay bounded, got ${ownedAt2260.length}`,
  );
  // Every colony lives on the hyperlane web and belongs to a real faction.
  const earlyGraph = laneGraph(sim);
  for (const star of ownedAt2260) {
    const faction = sim.factions[star.owner];
    assert.ok(faction, `owner faction ${star.owner} exists`);
    assert.ok(
      earlyGraph.neighbors.has(star.id) && (earlyGraph.neighbors.get(star.id)?.length ?? 0) >= 1,
      `${star.id} lies on the hyperlane web`,
    );
    // Early colonies sit close by hyperlane hops to an existing owned star
    // of the same faction (expansion crawls outward from owned ports).
    const fromStar = hopDistancesFrom(sim, star.id);
    let nearestOwned = Infinity;
    for (const other of ownedAt2260) {
      if (other.owner !== star.owner || other.id === star.id) continue;
      nearestOwned = Math.min(nearestOwned, fromStar.get(other.id) ?? Infinity);
    }
    if (nearestOwned !== Infinity)
      assert.ok(
        nearestOwned <= 15,
        `${star.id} should be near ${faction.name}'s territory (gap ${nearestOwned})`,
      );
  }

  tick(sim, 190, observer); // 250 years total
  assert.equal(sim.year, 2450);
  // The three-power roster is fixed forever: no rebellions, independence or
  // splinter civilizations ever appear.
  assert.equal(sim.factions.length, 3, "no fourth civilization can appear");
  assert.deepEqual(
    sim.factions.map((faction) => faction.id),
    [0, 1, 2],
  );
  for (const star of sim.stars.filter((candidate) => candidate.owner >= 0))
    assert.ok(star.owner >= 0 && star.owner < 3);
  assert.ok(sim.relations.length <= 3, "at most one relation per faction pair");
  const relationPairs = new Set<string>();
  for (const relation of sim.relations) {
    const pairKey = [...relation.factions].sort((a, b) => a - b).join("-");
    assert.ok(!relationPairs.has(pairKey), `duplicate relation ${pairKey}`);
    relationPairs.add(pairKey);
    const hiveInvolved = relation.factions.some((id) =>
      isHiveFaction(sim.factions[id]),
    );
    if (hiveInvolved)
      assert.equal(relation.status, "war", "Hive relations are always war");
  }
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
    ownedAt2450.length <= 40,
    `expansion should stay bounded by 2450, got ${ownedAt2450.length}`,
  );
  assertGalaxyHealthy(sim);
  // Derived world shares are refreshed on read/save; canonicalize before the
  // full evolved-state save round-trip.
  for (const star of sim.stars) syncWorlds(star);
  assert.deepEqual(loadSimulation(saveSimulation(sim)), sim);
});

test("new chain galaxy tick chunking is invariant", () => {
  const bulk = createNewGalaxy(7);
  const fine = createNewGalaxy(7);
  assert.equal(bulk.galaxy, "chain");
  tick(bulk, 50, observer);
  for (let i = 0; i < 500; i++) tick(fine, 0.1, observer);
  assert.deepEqual(bulk, fine);
  assert.equal(bulk.year, 2250);
  assertGalaxyHealthy(bulk);
});

test("new chain galaxy: save/load round-trips an active multi-hop refuelling state and an emergency jump", () => {
  const { sim, waypoint, destination, origin } = newGalaxyChain(12);
  const launched = dispatchShip(sim, "sol", destination.id, "colony");
  assert.ok(launched.ok, launched.message);
  const ship = sim.ships.at(-1)!;
  assert.equal(ship.route.hops?.length, 4);
  assert.deepEqual(
    planVoyage(sim, origin, destination, 0, "colony").refuelStops,
    [waypoint.id],
  );
  const jump = chainJumpYears(sim, 0);
  // Tick past the third hop boundary (fixed 0.1-year steps) without
  // completing the fourth and final hop.
  tick(sim, 3 * jump + 0.1, observer);
  assert.ok(
    ship.progress > 0.75 && ship.progress < 0.76,
    `waypoint progress=${ship.progress}`,
  );
  assert.equal(shipActiveLeg(ship).index, 3);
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
  tick(emergency.sim, 3 * jump + 0.1, observer);
  assert.equal(stranded.fuel, 1);
  assert.ok(
    stranded.progress > 0.75 && stranded.progress < 0.76,
    `emergency progress=${stranded.progress}`,
  );
  assert.ok(emergency.sim.ships.includes(stranded));
  assert.ok(
    emergency.sim.events.some((event) =>
      event.message.includes("emergency jump charge"),
    ),
    "waypoint loss triggers an emergency jump charge",
  );
  assertGalaxyHealthy(emergency.sim);
  for (const star of emergency.sim.stars) syncWorlds(star);
  assert.deepEqual(
    loadSimulation(saveSimulation(emergency.sim)),
    emergency.sim,
  );
});

test("new chain galaxy defaults: 3 powers, fuelled dispatch, preview reach and return reserve", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.galaxy, "chain");
  assert.equal(sim.factions.length, 3);
  assert.equal(sim.relations.length, 0);
  assert.equal(sim.wars.length, 0);
  assert.equal(sim.factions[0].name, "Terran Union");
  assert.equal(sim.factions[0].home, "sol");
  assert.equal(sim.stars.filter((star) => star.owner >= 0).length, 3);

  // Pick unclaimed web targets relative to Sol: one hop (accepted) and four
  // hops away (outside the 3-jump colony tank's reach).
  const graph = laneGraph(sim);
  const byId = new Map(sim.stars.map((star) => [star.id, star]));
  const sol = byId.get("sol")!;
  const hopsFromSol = hopDistancesFrom(sim, "sol");
  const unclaimedAt = (hops: number) =>
    sim.stars
      .filter(
        (star) =>
          hopsFromSol.get(star.id) === hops &&
          star.owner < 0 &&
          !star.destroyed,
      )
      .sort((a, b) => a.id.localeCompare(b.id))[0];
  const near = unclaimedAt(1);
  const far4 = unclaimedAt(4);
  assert.ok(near, "a one-hop neighbour starts unclaimed");
  assert.ok(far4, "a four-hop star starts unclaimed");
  assert.equal(hopDistance(sim, "sol", near.id), 1);
  assert.equal(hopDistance(sim, "sol", far4.id), 4);

  const far = previewVoyage(sim, "sol", far4.id, "colony");
  assert.equal(far.ok, false);
  assert.match(far.reason ?? "", /No fuelled hyperlane route/);
  const nearPlan = previewVoyage(sim, "sol", near.id, "colony");
  assert.ok(nearPlan.ok);
  assert.equal(nearPlan.hops.length, 1);
  assert.equal(nearPlan.hops[0].from, "sol");
  assert.equal(nearPlan.hops[0].to, near.id);
  assert.equal(nearPlan.hops[0].years, chainJumpYears(sim, 0));

  // Dispatched ships carry their lane hop plan and jump tank.
  const launched = dispatchShip(sim, "sol", near.id, "colony");
  assert.ok(launched.ok, launched.message);
  const colony = sim.ships.at(-1)!;
  assert.deepEqual(colony.route.hops, nearPlan.hops);
  assert.equal(colony.fuelCapacity, 3);
  assert.equal(colony.fuel, 3);
  assert.equal(colony.route.hops!.length, 1);
  assert.ok(
    (graph.neighbors.get("sol") ?? []).some(
      (neighbor) => neighbor.to === colony.route.hops![0].to,
    ),
    "dispatched hop is hyperlane-adjacent",
  );

  // Return reserve: a non-refuelling four-hop star is normally reachable by a
  // 4-jump warship, but keeping one jump in reserve for the return makes the
  // planner refuse it.
  const jump = chainJumpYears(sim, 0);
  const plain = planVoyage(sim, sol, far4, 0, "warship");
  assert.ok(plain.ok);
  assert.equal(plain.hops.length, 4);
  assert.equal(plain.hops[0].from, "sol");
  assert.equal(plain.hops[3].to, far4.id);
  for (let i = 0; i < plain.hops.length; i++) {
    const hop = plain.hops[i];
    assert.equal(hop.years, jump);
    assert.ok(
      (graph.neighbors.get(hop.from) ?? []).some(
        (neighbor) => neighbor.to === hop.to,
      ),
      `hop ${hop.from} -> ${hop.to} is a hyperlane edge`,
    );
    if (i > 0) assert.equal(hop.from, plain.hops[i - 1].to);
  }
  assert.ok(Math.abs(plain.totalYears - 4 * jump) < 1e-9);
  const reserved = planVoyage(sim, sol, far4, 0, "warship", {
    reserveReturn: true,
  });
  assert.equal(reserved.ok, false);
  assert.match(reserved.reason ?? "", /No fuelled hyperlane route/);

  // Long web voyage: the farthest star from Sol takes many hops and centuries,
  // matching travelYears and the hyperlane-web PortDistanceTable timing.
  const longEnd = [...sim.stars]
    .filter((star) => star.id !== "sol")
    .sort(
      (a, b) =>
        (hopsFromSol.get(b.id) ?? -1) - (hopsFromSol.get(a.id) ?? -1) ||
        a.id.localeCompare(b.id),
    )[0];
  const longHops = hopDistancesFrom(sim, "sol").get(longEnd.id)!;
  const expectedYears = longHops * jump;
  assert.ok(longHops >= 25, `expected a long web crossing, got ${longHops} hops`);
  assert.ok(expectedYears > 200, `${longHops} hops should take centuries (${expectedYears}y)`);
  assert.ok(
    Math.abs(travelYears(sim, sol, longEnd, 0) - expectedYears) < 1e-6,
  );
  const table = new PortDistanceTable(sim, [sol, longEnd]);
  assert.equal(table.chain, true);
  assert.equal(table.distanceBetween(0, 1), longHops);
  assert.ok(Math.abs(table.yearsBetween(0, 1) - expectedYears) < 1e-6);
});

test("new chain galaxy: no rebellions, new factions or crisis ever; Hive wars begin on contact and never end", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.factions.map((f) => f.archetype).join(","), "human,machine,hive");
  assert.equal(sim.relations.length, 0, "no power knows another at the start");
  assert.equal(sim.wars.length, 0, "the Hive is not at war before meeting");
  placePortNearSol(sim, 2);
  tick(sim, 12, observer); // 2212: the Hive meets the Terran Union
  const hiveWar = sim.relations.find((r) => r.factions.join("-") === "0-2");
  assert.ok(hiveWar, "Terran-Hive relation exists after first contact");
  assert.equal(hiveWar!.status, "war", "the Hive falls upon the power it meets");
  assert.ok(
    sim.wars.some(
      (war) => war.attackerId === 2 && war.defenderId === 0 && war.endYear === undefined,
    ),
    "a Hive war record starts at first contact",
  );
  // The Hive's wars never flip to armistice even after a huge quiet streak.
  hiveWar!.quietReviews = 999;
  hiveWar!.stalemateReviews = 0;
  hiveWar!.battles = 52;
  hiveWar!.battlesAtReview = 52;
  tick(sim, 2, observer);
  assert.equal(hiveWar!.status, "war");
  // Any non-war Hive relation is forced back to war by diplomacy review.
  for (const relation of sim.relations)
    if (relation.factions.includes(2)) relation.status = "accord";
  tick(sim, 12, observer);
  for (const relation of sim.relations)
    if (relation.factions.includes(2))
      assert.equal(relation.status, "war", "Hive never holds an accord or truce");
  // No foundings, revolts, breakaways, crisis or god-sponsored fourth power.
  tick(sim, 3400 - sim.year, observer);
  assert.equal(sim.year, 3400);
  assert.equal(sim.factions.length, 3);
  assert.ok(sim.relations.length <= 3);
  assert.equal(sim.crisis, undefined, "no endgame crisis faction spawns");
  assert.ok(
    !intervene(sim, "sol", "seed").ok,
    "god seed is disabled in three-power galaxies",
  );
  assert.ok(
    !intervene(sim, "sol", "independence").ok,
    "god independence is disabled in three-power galaxies",
  );
  for (const relation of sim.relations) {
    const hiveInvolved = relation.factions.some((id) =>
      isHiveFaction(sim.factions[id]),
    );
    if (hiveInvolved) assert.equal(relation.status, "war");
  }
});

test("Hive capture devours civilians, counts civilian deaths and converts biomass to food with ledger balance", () => {
  const sim = createNewGalaxy(7);
  const hiveHome = sim.stars.find((star) => star.owner === 2)!;
  assert.ok(hiveHome);
  const port = hiveHome.facilities.find((facility) => facility.kind === "port")!;
  assert.ok(port);
  const foodBefore = port.inventory.food;
  const producedBefore = sim.ledger.produced.food;
  const deathsBefore = sim.civilianWarDeaths;
  hiveHome.population = 1000;
  hiveHome.troops = 100;
  devourCapturedSystem(sim, hiveHome);
  const devoured = 225; // 25% of (1000 - 100) civilians
  assert.ok(Math.abs(hiveHome.population - (1000 - devoured)) < 1e-9);
  assert.ok(Math.abs(sim.civilianWarDeaths - deathsBefore - devoured) < 1e-9);
  assert.ok(
    Math.abs(port.inventory.food - foodBefore - devoured * 0.25) < 1e-9,
    "a quarter of devoured biomass becomes port food",
  );
  assert.ok(
    Math.abs(sim.ledger.produced.food - producedBefore - devoured * 0.25) < 1e-9,
    "food enters through the production ledger",
  );
  assert.ok(
    sim.events.some((event) => event.message.includes("devours")),
    "devouring is chronicled",
  );
  assertGalaxyHealthy(sim);

  // No port: population is still devoured and counted, with no food created.
  const noPort = createNewGalaxy(7);
  const template = noPort.stars.find((star) => star.owner === 2)!;
  const portless = {
    ...template,
    id: "star-portless-test",
    name: "Portless Test",
    facilities: [],
    haulers: [],
    worlds: [],
    population: 200,
    troops: 0,
  };
  const deaths = noPort.civilianWarDeaths;
  const produced = noPort.ledger.produced.food;
  devourCapturedSystem(noPort, portless);
  assert.ok(Math.abs(portless.population - 150) < 1e-9);
  assert.ok(Math.abs(noPort.civilianWarDeaths - deaths - 50) < 1e-9);
  assert.equal(noPort.ledger.produced.food, produced);
  assertGalaxyHealthy(noPort);

  // Troops at least equal to population: nothing civilian to devour.
  const garrison = createNewGalaxy(7);
  const armored = {
    ...garrison.stars.find((star) => star.owner === 2)!,
    id: "star-garrison-test",
    name: "Garrison Test",
    facilities: [],
    haulers: [],
    worlds: [],
    population: 50,
    troops: 50,
  };
  const deaths3 = garrison.civilianWarDeaths;
  devourCapturedSystem(garrison, armored);
  assert.equal(armored.population, 50);
  assert.equal(garrison.civilianWarDeaths, deaths3);
});

test("chain browser saves compact worlds/mantles, facilities, haulers and hop routes losslessly", () => {
  const storage = new Map<string, string>();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => (storage.has(key) ? storage.get(key)! : null),
      setItem: (key: string, value: string) => {
        storage.set(key, String(value));
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
      clear: () => storage.clear(),
    },
  });
  try {
    const sim = createNewGalaxy(7);
    const sol = sim.stars.find((star) => star.id === "sol")!;
    const worlds = getWorlds(sim, sol);
    assert.ok(worlds.length >= 2);
    worlds[0].mantleLeft = 123.5;
    worlds[1].mantleLeft = 0;
    worlds[1].consumed = true;
    const ship = sim.ships[0];
    const hopIds = ["sol", ...(sim.stars.slice(1, 4).map((star) => star.id))];
    ship.route.hops = [
      { from: hopIds[0], to: hopIds[1], years: 7.5 },
      { from: hopIds[1], to: hopIds[2], years: 7.5 },
      { from: hopIds[2], to: hopIds[3], years: 7.5 },
    ];
    ship.route.origin.starId = hopIds[0];
    ship.route.destination.starId = hopIds[3];
    const liveFacilities = JSON.stringify(sol.facilities);
    const liveHaulers = JSON.stringify(sol.haulers);
    assert.ok(saveGame(sim));
    const saved = JSON.parse(storage.get("epoch-galaxy-v1")!);
    const savedSol = saved.sim.stars.find(
      (entry: { id?: string } | string) =>
        typeof entry === "object" && entry !== null && entry.id === "sol",
    ) as {
      worlds: unknown[];
      mantles?: number[][];
      facilities: unknown[];
      haulers: unknown[];
    };
    assert.deepEqual(savedSol.worlds, [], "chain save strips worlds array");
    assert.ok(Array.isArray(savedSol.mantles), "mantle state travels compactly");
    assert.deepEqual(savedSol.mantles![0], [worlds[0].index, 123.5, 0]);
    assert.deepEqual(savedSol.mantles![1], [worlds[1].index, 0, 1]);
    assert.ok(
      Array.isArray(savedSol.facilities[0]),
      "chain facilities compact to positional tuples",
    );
    assert.ok(
      Array.isArray(savedSol.haulers[0]),
      "chain haulers compact to positional tuples",
    );
    const savedShip = saved.sim.ships[0];
    assert.equal(savedShip.route.hops, undefined);
    assert.deepEqual(savedShip.route.hopIds, hopIds);
    assert.equal(savedShip.route.hopYears, 7.5);

    const loaded = loadGame();
    const loadedSol = loaded.stars.find((star) => star.id === "sol")!;
    assert.equal(loadedSol.worlds[0].mantleLeft, 123.5);
    assert.equal(loadedSol.worlds[1].mantleLeft, 0);
    assert.equal(loadedSol.worlds[1].consumed, true);
    assert.equal(JSON.stringify(loadedSol.facilities), liveFacilities);
    assert.equal(JSON.stringify(loadedSol.haulers), liveHaulers);
    const loadedShip = loaded.ships.find((entry) => entry.id === ship.id)!;
    assert.deepEqual(loadedShip.route.hops, ship.route.hops);
    assert.equal("hopIds" in loadedShip.route, false);
    assert.equal("hopYears" in loadedShip.route, false);
    assert.equal(loaded.factions.length, sim.factions.length);
    assert.equal(loaded.relations.length, sim.relations.length);
    assert.deepEqual(
      loaded.factions.map((faction) => faction.archetype),
      ["human", "machine", "hive"],
      "archetypes survive compact save/load",
    );
    assert.equal(loaded.factions[2].identity?.origin, "Hive Ascendancy");
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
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
