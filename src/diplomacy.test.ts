import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRelationIndex,
  indexedRelationFor,
  newRelation,
  relationFor,
  relationPairKey,
  warEnemiesOf,
} from "./diplomacy";
import {
  createSimulation,
  dispatchShip,
  distanceLY,
  emptyCargo,
  intervene,
  loadSimulation,
  materialTotals,
  RESOURCES,
  saveSimulation,
  SIMULATION_VERSION,
  tick,
  travelYears,
  type Ship,
  type Simulation,
  type Star,
} from "./sim";
import { syncWorlds } from "./worlds";

const observer = { autoPropulsion: true };

/** Derive-on-read (Task 4): ticks no longer refresh derived world shares and
 * migration syncs on load, so canonicalize both sides before deep compares. */
function syncDerivedWorlds(sim: Simulation) {
  for (const star of sim.stars) syncWorlds(star);
}

function assertConserved(sim: Simulation) {
  const actual = materialTotals(sim);
  for (const resource of RESOURCES) {
    const expected =
      sim.ledger.initial[resource] +
      sim.ledger.produced[resource] -
      sim.ledger.consumed[resource];
    assert.ok(Math.abs(actual[resource] - expected) < 1e-5, resource);
  }
}

function lookup(sim: Simulation, id: string): Star {
  const star = sim.stars.find((item) => item.id === id);
  assert.ok(star, id);
  return star;
}

function port(star: Star) {
  const terminal = star.facilities.find((facility) => facility.kind === "port");
  assert.ok(terminal, star.name);
  return terminal;
}

function crossNextLeg(sim: Simulation, ship: Ship) {
  const remaining = (1 - ship.progress) * ship.totalYears;
  tick(sim, Math.ceil((remaining + 1e-8) * 10) / 10, observer);
}

function neighboringPowers() {
  const sim = createSimulation(7);
  for (const id of ["arcturus", "vega", "tau-ceti"])
    assert.ok(intervene(sim, id, "seed").ok);
  Object.assign(sim.factions[1], { name: "Ashen Directorate", disposition: "Militarist", drive: 0.23 });
  return sim;
}

function firstTrade() {
  const sim = neighboringPowers();
  const terran = lookup(sim, "sol");
  const ashen = lookup(sim, "arcturus");
  Object.assign(ashen, { x: terran.x + 0.15, y: terran.y });
  const secondPort = lookup(sim, "star-5");
  Object.assign(secondPort, { x: ashen.x + 0.18, y: ashen.y });
  assert.ok(dispatchShip(sim, ashen.id, secondPort.id, "colony").ok);
  for (const ship of sim.ships) ship.progress = 1 - 0.05 / ship.totalYears;
  tick(sim, 0.1);
  // Task 2 scale-up: scaled mobilization (15y horizon, 2%/12% caps) fields
  // far larger garrisons, and lab stockpile hauls drain the rest, so the
  // fixture surpluses are retuned (measured) to keep reciprocal differences
  // alive until the first exchange launches at the second autonomy review
  // and the partner can still pay on arrival a voyage later. The seeded
  // Ashen garrison is stood down and its lab pre-stocked at the default
  // target so one-time drains do not starve the exchange floors.
  port(terran).inventory.food = 438;
  port(terran).inventory.fuel = 800;
  // Deep reciprocal surpluses: with real garrisons eating port stocks every
  // tick (and colony launches to fund), merely adequate stockpiles are gone
  // before the first exchange can launch. Terran metal for Ashen food.
  port(terran).inventory.metal = 2500;
  ashen.troops = 0;
  port(ashen).inventory.food = 3000;
  port(ashen).inventory.fuel = 160;
  port(ashen).inventory.metal = 300;
  const ashenLab = ashen.facilities.find((facility) => facility.kind === "lab")!;
  ashenLab.inventory.metal = 120;
  ashenLab.inventory.fuel = 60;
  ashenLab.inventory.food = 120;
  sim.ledger = { initial: materialTotals(sim), produced: emptyCargo(), consumed: emptyCargo() };
  // Task 9 retune (measured): with leaner upkeep the war planner fields a
  // ~5.8-unit Terran garrison within the first reviews and the frontier
  // pair declares war before the first autonomy review can launch the
  // exchange, draining Terran metal to zero. This fixture tests trade
  // exchange mechanics, not war ignition, so hold the war review off
  // (existing garrisons still eat upkeep every tick). MAX_SAFE_INTEGER
  // (not Infinity) keeps the value save/restore-stable for the
  // time-slice test below.
  sim.nextWarReview = Number.MAX_SAFE_INTEGER;
  while (sim.year < 2260) {
    tick(sim, 12, observer);
    const ship = sim.ships.find(
      (candidate) => candidate.trade?.leg === "outbound",
    );
    if (ship?.trade) {
      const trade = ship.trade;
      const relation = relationFor(sim, ship.owner, trade.partnerId)!;
      return {
        sim,
        ship,
        trade,
        relation,
        home: lookup(sim, ship.origin),
        partner: lookup(sim, ship.destination),
      };
    }
  }
  return assert.fail("Neighboring economies with reciprocal surpluses should launch a trade voyage");
}

test("neighboring civilizations agree to trade and exchange real cargo", () => {
  const { sim, ship, trade, home, partner, relation } = firstTrade();
  assert.equal(sim.relations.length, 6);
  assert.equal(relation.status, "accord");
  assert.equal(relation.sinceYear, 2212);
  assert.equal(ship.cargo[trade.offered], 20);
  assert.equal(ship.cargo[trade.requested], 0);
  assertConserved(sim);

  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  crossNextLeg(sim, ship);
  assert.equal(trade.leg, "return");
  assert.equal(relation.exchanges, 1);
  assert.equal(relation.latest?.diplomacy?.kind, "exchange");
  assert.ok(sim.year <= 2350);
  assert.equal(ship.destination, home.id);
  assert.equal(ship.cargo[trade.offered], 0);
  assert.equal(ship.cargo[trade.requested], 20);
  assert.equal(ship.totalYears, travelYears(sim, partner, home, ship.owner));
  assert.equal(
    partner.receipts.find((item) => item.carrierId === ship.id)?.cargo[
      trade.offered
    ],
    20,
  );
  assertConserved(sim);

  crossNextLeg(sim, ship);
  assert.ok(!sim.ships.includes(ship));
  assert.equal(
    home.receipts.find((item) => item.carrierId === ship.id)?.cargo[
      trade.requested
    ],
    20,
  );
  assertConserved(sim);
});

test("a captured partner refuses the exchange and a captured home diverts the cargo", () => {
  const { sim, ship, trade, home, partner, relation } = firstTrade();
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  const outsider = sim.factions.find(
    ({ id }) => !relation.factions.includes(id),
  )!.id;
  home.owner = partner.owner = outsider;
  const expected = sim.stars
    .filter(
      (star) =>
        star.owner === ship.owner &&
        !star.destroyed &&
        star.facilities.some((facility) => facility.kind === "port"),
    )
    .sort(
      (a, b) =>
        distanceLY(partner, a) - distanceLY(partner, b) ||
        a.id.localeCompare(b.id),
    )[0];
  const cargo = { ...ship.cargo };
  crossNextLeg(sim, ship);
  assert.equal(trade.leg, "refused");
  assert.equal(relation.exchanges, 0);
  assert.equal(relation.latest?.diplomacy?.kind, "refused");
  assert.equal(ship.destination, expected.id);
  assert.deepEqual(ship.cargo, cargo);
  assert.ok(!partner.receipts.some((item) => item.carrierId === ship.id));
  crossNextLeg(sim, ship);
  assert.deepEqual(
    expected.receipts.find((item) => item.carrierId === ship.id)?.cargo,
    cargo,
  );
  assertConserved(sim);
});

test("a closed accord or shortage prevents an outbound swap", () => {
  for (const failure of ["accord", "reserve"]) {
    const { sim, ship, trade, home, partner, relation } = firstTrade();
    sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
    if (failure === "accord") {
      // A later accord cannot honor a ship already turned away by the earlier closure.
      relation.sinceYear++;
    } else {
      const wait =
        Math.floor(((1 - ship.progress) * ship.totalYears - 0.01) * 10) / 10;
      tick(sim, wait, observer);
      const terminal = port(partner);
      const depot = partner.facilities.find(
        (facility) => facility.kind === "mine",
      )!;
      depot.inventory[trade.requested] += terminal.inventory[trade.requested];
      terminal.inventory[trade.requested] = 0;
    }
    const cargo = { ...ship.cargo };
    crossNextLeg(sim, ship);
    assert.equal(trade.leg, "refused", failure);
    assert.equal(relation.exchanges, 0);
    assert.equal(ship.destination, home.id);
    assert.deepEqual(ship.cargo, cargo);
    assertConserved(sim);
  }
});

test("a destroyed destination records the trade manifest lost exactly once", () => {
  const { sim, ship, trade, partner, relation } = firstTrade();
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  assert.ok(intervene(sim, partner.id, "supernova").ok);
  const before = sim.ledger.consumed[trade.offered];
  crossNextLeg(sim, ship);
  assert.ok(!sim.ships.includes(ship));
  assert.equal(relation.exchanges, 0);
  assert.match(relation.latest!.message, /was lost in the remnants/);
  assert.ok(sim.ledger.consumed[trade.offered] >= before + trade.quantity);
  assertConserved(sim);
});

test("competing settlements lead to rivalry, an Ashen declaration, and an exhaustion truce — never a timed one", () => {
  const sim = neighboringPowers();
  const terran = lookup(sim, "sol");
  const ashen = lookup(sim, "arcturus");
  const [first, second] = sim.stars.filter((star) => star.owner < 0 && star.id !== sim.ships[0].destination);
  Object.assign(terran, { x: 0, y: 0 });
  Object.assign(ashen, { x: 0.12, y: 0 });
  Object.assign(first, { x: 0.02, y: 0 });
  Object.assign(second, { x: 0.015, y: 0 });
  const relation = relationFor(sim, terran.owner, ashen.owner)!;
  relation.status = "accord";
  relation.sinceYear = 2100;

  const fallback = lookup(sim, "star-23");
  Object.assign(fallback, { x: 0.53, y: 0 });
  assert.ok(dispatchShip(sim, ashen.id, fallback.id, "colony").ok);
  const reinforcements = sim.ships.at(-1)!;
  reinforcements.progress = 1 - 0.05 / reinforcements.totalYears;
  assert.ok(dispatchShip(sim, terran.id, first.id, "colony").ok);
  assert.ok(dispatchShip(sim, ashen.id, first.id, "colony").ok);
  assert.ok(dispatchShip(sim, terran.id, second.id, "colony").ok);
  // Task 8 retune (measured): with leaner upkeep the planner fields much
  // larger garrisons and the home ports starve them out during the rivalry
  // (war would arrive at +38y and end by exhaustion at 0 battles). Stock
  // both home ports ledger-honestly so both sides stay fieldable: measured
  // timeline is rivalry at +12y, war at +24y, battles from +38y.
  for (const star of [terran, ashen]) {
    const homePort = port(star);
    for (const r of ["food", "fuel", "metal"] as const) {
      homePort.inventory[r] += 20000;
      sim.ledger.initial[r] += 20000;
    }
  }
  tick(sim, 12, observer);
  assert.equal(relation.status, "rivalry");
  // Settlement disputes (4) plus frontier pressure accrued each war review.
  assert.ok(relation.pressure >= 4, `pressure=${relation.pressure}`);
  assert.ok(
    sim.events.some(
      (event) =>
        event.diplomacy?.kind === "border" && event.starId === first.id,
    ),
  );

  tick(sim, 12, observer);
  assert.equal(relation.status, "war");
  assert.ok(relation.pressure >= 7, `pressure=${relation.pressure}`);
  assert.match(relation.latest!.message, /(Ashen Directorate|Terran Union) declared war on/);
  assert.ok(
    sim.ships.some(
      (ship) =>
        ship.kind === "warship" && ship.militaryOrder?.kind === "autonomous",
    ),
  );

  // No timer truce: the old age/battles rule would have ended the war by the
  // next review after the battle threshold. It instead fights on and ends
  // only when a side is exhausted.
  // Galaxy-scaling mining tree (Task 1) shortened this timeline: lab
  // stockpile targets drain Terran ports, Ashen captures Terran colonies, and
  // Terran exhaustion forces the armistice at ~48 years (measured), where the
  // war previously persisted past 60 years with both sides fieldable.
  // Task 2 fix-round measured timeline (floor-corrected guard): battles reach
  // 2 at +22y and Terran exhaustion alone would force the armistice at +48y
  // with 2 battles — the war is live at the second battle and 4y past it (no
  // battle-count rule); the drain below then forces the same exhaustion
  // armistice from the Ashen side.
  const warSince = relation.sinceYear;
  while (relation.status === "war" && relation.battles < 2) tick(sim, 2, observer);
  assert.equal(relation.status, "war", "war persists at the second battle — no timer truce");
  assert.ok(relation.battles >= 2, `battles=${relation.battles}`);
  assert.ok(sim.year - warSince >= 20);
  // Homefront's negotiated armistice (cumulative war wear, covered in
  // homefront.test.ts) would end this calendar-old war here and pre-empt the
  // drained-Ashen exhaustion armistice below. Hold both sides' war support high
  // so this test still isolates the old war-review exhaustion path.
  sim.factions[terran.owner].warSupport = 95;
  sim.factions[ashen.owner].warSupport = 95;
  tick(sim, 4, observer);
  assert.equal(relation.status, "war", "war persists past the second battle — no timer truce");

  // Exhaustion is the only way out: drain the Ashen side of troops, hulls,
  // ships, and every stocked/producing facility, then repeated two-year
  // reviews with nothing fieldable force an armistice — grievance intact.
  relation.grievance = 25;
  for (const star of sim.stars.filter((s) => s.owner === ashen.owner)) {
    star.troops = 0;
    star.warships = 0;
    for (const facility of star.facilities) {
      for (const r of RESOURCES) {
        sim.ledger.consumed[r] += facility.inventory[r];
        facility.inventory[r] = 0;
      }
      facility.production = 0;
    }
    for (const h of star.haulers)
      for (const r of RESOURCES) sim.ledger.consumed[r] += h.cargo[r];
    star.haulers = [];
  }
  for (const ship of sim.ships.filter((s) => s.owner === ashen.owner)) {
    for (const r of RESOURCES) sim.ledger.consumed[r] += ship.cargo[r];
    sim.troopsLost += Math.max(0, ship.troops ?? 0);
  }
  sim.ships = sim.ships.filter((s) => s.owner !== ashen.owner);
  // Task 8 retune (measured): the stocked timeline leaves an Ashen beachhead
  // landed on a Terran colony whose ~0.3 troops alone keep the Ashen side
  // fieldable, so no exhaustion review ever counts. The drain therefore
  // includes landed invasion troops and their supplies.
  for (const star of sim.stars.filter(
    (s) => s.invasion?.factionId === ashen.owner,
  )) {
    for (const r of RESOURCES) sim.ledger.consumed[r] += star.invasion!.supplies[r];
    sim.troopsLost += Math.max(0, star.invasion!.troops);
    delete star.invasion;
  }
  // Reviews run every two years; stop at the armistice review itself. On the
  // galaxy-scaling mining timeline (Task 1) the truce lands inside a fixed
  // 6-year window and later reviews accrue fresh frontier pressure (measured
  // pressure=1 at +6y), so pressure==0 is asserted at the transition moment,
  // where changeRelation clears it.
  // Hyperlane/fuel recalibration (measured timeline): the drain starts at
  // year 2250 with grievance forced to 25; one late Ashen battle at 2252
  // raises grievance to 55, and the exhaustion armistice lands at 2256.
  // Capture grievance immediately before the transition tick so the test
  // asserts the armistice retains whatever grievance existed on entry
  // (55) rather than hard-coding the stale pre-battle fixture value (25).
  const drainYear = sim.year;
  let grievanceBeforeTruce = relation.grievance;
  while (relation.status === "war" && sim.year < drainYear + 12) {
    grievanceBeforeTruce = relation.grievance;
    tick(sim, 2, observer);
  }
  assert.equal(relation.status, "truce");
  assert.equal(relation.pressure, 0);
  assert.ok(grievanceBeforeTruce > 25, `pre-armistice grievance=${grievanceBeforeTruce}`);
  assert.equal(
    relation.grievance,
    grievanceBeforeTruce,
    "the armistice clears pressure, not grievance",
  );

  // The 12-year armistice lapses to an accord; grievance decays slowly meanwhile.
  tick(sim, 24, observer);
  assert.equal(relation.status, "accord");
  assert.ok(
    relation.grievance < grievanceBeforeTruce && relation.grievance > 0,
    `grievance=${relation.grievance} (armistice=${grievanceBeforeTruce})`,
  );
  assertConserved(sim);
});

test("a truce turns back autonomous fleets and still permits deliberate orders", () => {
  const sim = neighboringPowers();
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  const home = lookup(sim, "sol");
  const target = lookup(sim, "arcturus");
  // Hyperlane/fuel recalibration: far Arcturus is outside a warship's fuelled
  // return-reserve range. Place the Ashen home next to Sol (the lane cache is
  // position-sensitive) so the crossing is a short single hop.
  Object.assign(target, { x: home.x + 0.15, y: home.y });
  assert.ok(dispatchShip(sim, home.id, target.id, "warship").ok);
  const ship = sim.ships.at(-1)!;
  const relation = relationFor(sim, home.owner, target.owner)!;
  ship.militaryOrder = {
    kind: "autonomous",
    warSince: relation.sinceYear,
    targetFactionId: target.owner,
  };
  relation.status = "truce";
  ship.progress = 1 - 0.05 / ship.totalYears;
  const cargo = { ...ship.cargo };
  tick(sim, 0.1);
  assert.equal(sim.conflicts, 0);
  assert.equal(ship.destination, home.id);
  assert.deepEqual(ship.militaryOrder, { kind: "returning" });
  assert.deepEqual(ship.cargo, cargo);
  assert.equal(relation.status, "truce");
  assert.ok(dispatchShip(sim, home.id, target.id, "warship").ok);
  assert.equal(relation.status, "war");
  assertConserved(sim);
});

test("diplomacy agrees across time slices and save restoration", () => {
  const { sim } = firstTrade();
  const restored = loadSimulation(saveSimulation(sim));
  assert.ok(restored);
  syncDerivedWorlds(sim);
  assert.deepEqual(restored, sim);
  tick(sim, 100, observer);
  for (let index = 0; index < 400; index++) tick(restored, 0.25, observer);
  syncDerivedWorlds(sim);
  syncDerivedWorlds(restored);
  assert.deepEqual(restored, sim);
  assertConserved(restored);
});

test("a v3 save upgrades without rescheduling an existing military crossing", () => {
  const sim = neighboringPowers();
  const sol = lookup(sim, "sol");
  // Hyperlane/fuel recalibration: bring Arcturus into a direct one-hop lane
  // from Sol so the warship dispatch is fuelled and short; the save/migration
  // shape under test (deliberate crossing to faction 1) is unchanged.
  Object.assign(lookup(sim, "arcturus"), { x: sol.x + 0.15, y: sol.y });
  assert.ok(dispatchShip(sim, "sol", "arcturus", "warship").ok);
  const legacy = JSON.parse(saveSimulation(sim));
  legacy.version = 3;
  delete legacy.relations;
  legacy.events = legacy.events.filter(
    (event: { type: string }) => event.type !== "diplomacy",
  );
  for (const ship of legacy.ships) delete ship.militaryOrder;
  const restored = loadSimulation(JSON.stringify(legacy));
  assert.ok(restored);
  assert.equal(restored.version, SIMULATION_VERSION);
  assert.equal(restored.relations.length, 6);
  assert.deepEqual(restored.research, sim.research);
  assert.deepEqual(restored.ledger, sim.ledger);
  const { militaryOrder, ...crossing } = restored.ships.at(-1)!;
  assert.deepEqual(militaryOrder, { kind: "deliberate", targetFactionId: 1 });
  assert.deepEqual(crossing, legacy.ships.at(-1));
  assertConserved(restored);
});

test("ephemeral relation index mirrors relationFor after pushes, replacement, and founding", () => {
  const relations = [
    newRelation(0, 1, 2200),
    newRelation(0, 2, 2200),
    newRelation(1, 2, 2200),
  ];
  relations[1].status = "war";
  relations[2].status = "war";
  const index = buildRelationIndex(relations);
  // Same objects relationFor returns, either argument order; self/missing pairs miss.
  assert.equal(indexedRelationFor(index, 1, 0), relations[0]);
  assert.equal(indexedRelationFor(index, 2, 0), relations[1]);
  assert.equal(indexedRelationFor(index, 0, 0), undefined);
  assert.equal(indexedRelationFor(index, 0, 3), undefined);
  assert.equal(indexedRelationFor(index, 9, 0), undefined);
  // Faction adjacency keeps sim.relations order per faction.
  assert.deepEqual(index.byFaction[0], [relations[0], relations[1]]);
  assert.deepEqual(index.byFaction[2], [relations[1], relations[2]]);
  assert.equal(index.byFaction[99], undefined);
  // War-enemy adjacency is ascending and derived from live relation objects:
  // a later status flip is visible without rebuilding (statuses mutate in reviews).
  assert.deepEqual(warEnemiesOf(index, 0), [2]);
  assert.deepEqual(warEnemiesOf(index, 2), [0, 1]);
  assert.deepEqual(warEnemiesOf(index, 99), []);
  assert.ok(index.warPairs.has(relationPairKey(2, 0)));
  assert.ok(!index.warPairs.has(relationPairKey(0, 1)));
  relations[0].status = "war";
  assert.deepEqual(warEnemiesOf(index, 0), [1, 2]);
  // Ephemeral by design: a pushed pair (foundCivilization-style) is found only
  // by a rebuilt index, while exported relationFor still finds it immediately.
  relations.push(newRelation(0, 3, 2300));
  assert.equal(indexedRelationFor(index, 0, 3), undefined);
  const rebuilt = buildRelationIndex(relations);
  assert.equal(indexedRelationFor(rebuilt, 3, 0), relations[3]);
  assert.equal(relationFor({ relations }, 3, 0), relations[3]);
  // Replacing the whole array (migration-style) rebuilds from the new objects.
  const replaced = [newRelation(1, 2, 2400)];
  const replacedIndex = buildRelationIndex(replaced);
  assert.equal(indexedRelationFor(replacedIndex, 2, 1), replaced[0]);
  assert.equal(indexedRelationFor(replacedIndex, 0, 1), undefined);

  // The actual founding path: seeding a second civilization pushes its relations.
  const sim = createSimulation(7);
  const beforeFounding = buildRelationIndex(sim.relations);
  assert.equal(indexedRelationFor(beforeFounding, 0, 1), undefined);
  assert.ok(intervene(sim, "arcturus", "seed").ok);
  assert.equal(indexedRelationFor(beforeFounding, 0, 1), undefined);
  const afterFounding = buildRelationIndex(sim.relations);
  assert.equal(
    indexedRelationFor(afterFounding, 0, 1),
    relationFor(sim, 0, 1),
  );
  assert.ok(relationFor(sim, 0, 1));
});

test("relationFor cached index: founding appends, misses, replacement, duplicate parity", () => {
  const sim = createSimulation(7);
  // Prime the index while there are no relations yet.
  assert.equal(relationFor(sim, 0, 1), undefined);
  // Founding appends relations in place; length change rebuilds the index.
  assert.ok(intervene(sim, "arcturus", "seed").ok);
  const relation = sim.relations[0];
  assert.equal(relationFor(sim, 0, 1), relation);
  assert.equal(relationFor(sim, 1, 0), relation);
  // Self and unknown pairs miss.
  assert.equal(relationFor(sim, 0, 0), undefined);
  assert.equal(relationFor(sim, 1, 99), undefined);
  assert.equal(relationFor(sim, 99, 0), undefined);
  // Migration-style array replacement with the same length must rebuild.
  const replacement = [newRelation(1, 2, 2400)];
  assert.equal(replacement.length, sim.relations.length);
  sim.relations = replacement;
  assert.equal(relationFor(sim, 1, 2), replacement[0]);
  assert.equal(relationFor(sim, 2, 1), replacement[0]);
  assert.equal(relationFor(sim, 0, 1), undefined);

  // Duplicate relations keep first-in-array-wins parity with the old scan.
  const first = newRelation(0, 1, 2200);
  const duplicate = newRelation(0, 1, 2300);
  const legacy = [first, duplicate, newRelation(0, 2, 2200)];
  const legacyFind = (a: number, b: number) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return legacy.find((r) => r.factions[0] === lo && r.factions[1] === hi);
  };
  const duplicateSim = { relations: legacy };
  for (const [a, b] of [[0, 1], [1, 0], [0, 2], [2, 0], [0, 0], [1, 2]] as const)
    assert.equal(relationFor(duplicateSim, a, b), legacyFind(a, b));
  assert.equal(relationFor(duplicateSim, 0, 1), first);
});
