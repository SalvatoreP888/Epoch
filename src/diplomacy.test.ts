import assert from "node:assert/strict";
import { test } from "node:test";
import { relationFor } from "./diplomacy";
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

const observer = { autoPropulsion: true };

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
  port(terran).inventory.food = 550;
  port(ashen).inventory.food = 1700;
  port(ashen).inventory.metal = 500;
  sim.ledger = { initial: materialTotals(sim), produced: emptyCargo(), consumed: emptyCargo() };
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

test("competing settlements lead to rivalry, an Ashen declaration, and a timed truce", () => {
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
  tick(sim, 12, observer);
  assert.equal(relation.status, "rivalry");
  assert.equal(relation.pressure, 4);
  assert.ok(
    sim.events.some(
      (event) =>
        event.diplomacy?.kind === "border" && event.starId === first.id,
    ),
  );

  tick(sim, 12, observer);
  assert.equal(relation.status, "war");
  assert.equal(relation.pressure, 7);
  assert.match(relation.latest!.message, /Ashen Directorate declared war/);
  assert.ok(
    sim.ships.some(
      (ship) =>
        ship.kind === "warship" && ship.militaryOrder?.kind === "autonomous",
    ),
  );

  while (relation.status === "war" && sim.year < 2300) tick(sim, 12, observer);
  assert.equal(relation.status, "truce");
  assert.equal(relation.pressure, 0);
  assert.ok(relation.battles > 0);
  tick(sim, 24, observer);
  assert.equal(relation.status, "truce");
  tick(sim, 12, observer);
  assert.equal(relation.status, "accord");
  assertConserved(sim);
});

test("a truce turns back autonomous fleets and still permits deliberate orders", () => {
  const sim = neighboringPowers();
  sim.nextAutonomy = Number.MAX_SAFE_INTEGER;
  const home = lookup(sim, "sol");
  const target = lookup(sim, "arcturus");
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
  assert.deepEqual(restored, sim);
  tick(sim, 100, observer);
  for (let index = 0; index < 400; index++) tick(restored, 0.25, observer);
  assert.deepEqual(restored, sim);
  assertConserved(restored);
});

test("a v3 save upgrades without rescheduling an existing military crossing", () => {
  const sim = neighboringPowers();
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
