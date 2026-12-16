import assert from "node:assert/strict";
import test from "node:test";
import {
  createNewGalaxy,
  createSimulation,
  getInventory,
  loadSimulation,
  materialTotals,
  RESOURCES,
  saveSimulation,
  tick,
  type Simulation,
} from "./sim";
import { initialAlienRoster, primaryStarId } from "./initialGalaxy";
import { HUMAN_ORIGINS, ORIGINS, TERRAN_IDENTITY } from "./identity";
import { leaderOf } from "./leaders";
import { loadGame } from "./persistence";

const FACILITY_KINDS = ["mine", "refinery", "farm", "port", "lab"];

function assertMaterials(sim: Simulation) {
  const actual = materialTotals(sim);
  for (const r of RESOURCES) {
    assert.ok(Math.abs(actual[r] - sim.ledger.initial[r]) < 1e-6, r);
  }
}

test("initial alien roster is fixed across seeds and well formed", () => {
  const roster = initialAlienRoster(7);
  assert.deepEqual(roster, initialAlienRoster(424242));
  assert.equal(roster.length, 9);
  const indices = roster.map((entry) => entry.starIndex);
  assert.equal(new Set(indices).size, 9);
  for (const entry of roster) {
    assert.ok(Number.isInteger(entry.starIndex));
    assert.ok(entry.starIndex >= 0 && entry.starIndex < 160);
    assert.equal(entry.starId, primaryStarId(entry.starIndex));
    assert.notEqual(entry.starId, "sol");
  }
  assert.equal(roster.filter((entry) => entry.tier === "major").length, 3);
  assert.equal(roster.filter((entry) => entry.tier === "minor").length, 6);
  // Returned entries are copies, not shared mutable roster objects.
  roster[0].name = "Mutated";
  assert.equal(initialAlienRoster(7)[0].name, "Ithari Dominion");
});

test("createNewGalaxy seeds 10 factions with exact alien homes and claims", () => {
  const roster = initialAlienRoster(7);
  const sim = createNewGalaxy(7);
  assert.equal(sim.year, 2200);
  assert.equal(sim.factions.length, 10);
  assert.equal(sim.stars.length, 160);

  const terran = sim.factions[0];
  assert.equal(terran.id, 0);
  assert.equal(terran.name, "Terran Union");
  assert.equal(terran.lineage, "human");
  assert.deepEqual(terran.identity, TERRAN_IDENTITY);
  assert.equal(terran.identity?.origin, "The Long Dawn");
  assert.equal(sim.leaders[0].factionId, 0);
  assert.equal(sim.leaders[0].role, "ruler");
  assert.equal(sim.leaders[0].alive, true);
  assert.ok(leaderOf(sim, 0, "ruler"));

  const owned = sim.stars.filter((star) => star.owner >= 0);
  assert.equal(owned.length, 10);
  assert.equal(owned.find((star) => star.owner === 0)?.id, "sol");

  const humanIds = new Set(HUMAN_ORIGINS.map((origin) => origin.id));
  const humanNames = new Set(HUMAN_ORIGINS.map((origin) => origin.name));
  const alienIds = new Set(ORIGINS.map((origin) => origin.id));
  const alienNames = new Set(ORIGINS.map((origin) => origin.name));

  roster.forEach((entry, index) => {
    const faction = sim.factions[index + 1];
    const star = sim.stars[entry.starIndex];
    assert.equal(faction.id, index + 1);
    assert.equal(faction.name, entry.name);
    assert.equal(faction.color, entry.color);
    assert.equal(faction.description, entry.description);
    assert.equal(faction.home, entry.starId);
    assert.equal(faction.disposition, entry.disposition);
    assert.equal(faction.lineage, "alien");
    assert.equal(faction.drive, entry.drive);
    assert.equal(faction.warSupport, 60);
    assert.deepEqual(faction.homeFront, { battles: 0, systems: 0 });
    assert.equal(
      faction.militarization,
      entry.disposition === "Militarist"
        ? 0.5
        : entry.disposition === "Expansionist"
          ? 0.3
          : 0.15,
    );

    // Home star ownership, stats and cleared legacy state.
    assert.equal(star.id, entry.starId);
    assert.equal(star.owner, faction.id);
    assert.equal(star.population, entry.population);
    assert.equal(star.troops, 0);
    assert.equal(star.warships, 0);
    assert.equal(star.fleetHealth, 0);
    assert.equal(star.fortifications, 0);
    assert.equal(star.humanShare, 0);
    assert.equal(star.defense, entry.defense);
    assert.equal(star.invasion, undefined);
    assert.equal(star.salvageMetal, 0);
    assert.deepEqual(star.haulers, []);
    assert.ok(star.habitability >= 0.75);
    assert.ok(star.worlds.length > 0);
    assert.ok(
      Math.abs(
        star.worlds.reduce((sum, world) => sum + world.population, 0) -
          star.population,
      ) < 1e-6,
    );

    // All five facility kinds placed, developed only for majors, stocked port.
    assert.deepEqual(
      star.facilities.map((facility) => facility.kind).sort(),
      [...FACILITY_KINDS].sort(),
    );
    for (const facility of star.facilities) {
      assert.ok(
        facility.worldIndex >= 0 && facility.worldIndex < star.worlds.length,
        `${entry.name} ${facility.kind} worldIndex valid`,
      );
      assert.equal(
        facility.location,
        facility.kind === "port" ? "orbit" : "surface",
      );
    }
    assert.deepEqual(star.stocks, getInventory(star));
    for (const r of RESOURCES) assert.ok(star.stocks[r] > 0, `${entry.name} ${r}`);
    const port = star.facilities.find((facility) => facility.kind === "port")!;
    assert.ok(port.inventory.metal > 0 && port.inventory.fuel > 0 && port.inventory.food > 0);
    const mine = star.facilities.find((facility) => facility.kind === "mine")!;
    const farm = star.facilities.find((facility) => facility.kind === "farm")!;
    if (entry.tier === "major") {
      assert.equal(entry.developed, true);
      assert.equal(mine.production, 24);
      assert.equal(mine.reserves, 120000);
      assert.equal(farm.production, 22);
    } else {
      assert.equal(entry.developed, false);
      assert.equal(mine.production, 8);
      assert.equal(mine.reserves, 45000);
      assert.equal(farm.production, 10);
    }

    // Founding event logged and attached.
    const event = faction.founding?.event;
    assert.ok(event, `${entry.name} founding event`);
    assert.equal(faction.founding?.parentId, undefined);
    assert.equal(event.type, "founding");
    assert.equal(event.phenomenon, "settlement");
    assert.equal(event.starId, star.id);
    assert.equal(event.year, 2200);
    assert.ok(event.message.includes(entry.name));
    assert.ok(event.message.includes(star.name));
    assert.ok(event.message.includes(star.regionName));
    assert.ok(sim.events.includes(event));

    // Identity is drawn from the alien origin pool, never human origins.
    assert.ok(faction.identity, `${entry.name} identity`);
    assert.ok(alienIds.has(faction.identity!.originId));
    assert.ok(alienNames.has(faction.identity!.origin));
    assert.ok(!humanIds.has(faction.identity!.originId));
    assert.ok(!humanNames.has(faction.identity!.origin));
    assert.ok(faction.mods, `${entry.name} identity mods`);

    // A living ruler exists for every alien faction.
    const ruler = leaderOf(sim, faction.id, "ruler");
    assert.ok(ruler, `${entry.name} ruler`);
    assert.equal(ruler!.alive, true);
    assert.equal(ruler!.factionId, faction.id);
    assert.equal(ruler!.role, "ruler");
  });

  // Major homes are on Arcturus, Vega and Tau Ceti; minors on their pockets.
  assert.deepEqual(
    roster.slice(0, 3).map((entry) => entry.starId),
    ["arcturus", "vega", "tau-ceti"],
  );
  assert.deepEqual(
    roster.slice(3).map((entry) => entry.starIndex),
    [17, 25, 18, 26, 19, 27],
  );
});

test("relations are 45 unique neutral pairs and opening events keep Terran top 3", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.relations.length, 45);
  const pairs = new Set<string>();
  for (const relation of sim.relations) {
    assert.equal(relation.status, "neutral");
    assert.equal(relation.sinceYear, 2200);
    assert.equal(relation.pressure, 0);
    assert.equal(relation.grievance, 0);
    const [a, b] = relation.factions;
    assert.ok(a >= 0 && a < 10 && b >= 0 && b < 10 && a !== b);
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    pairs.add(key);
  }
  assert.equal(pairs.size, 45);
  for (let a = 0; a < 10; a++)
    for (let b = a + 1; b < 10; b++) assert.ok(pairs.has(`${a}-${b}`));

  assert.equal(sim.events.length, 12);
  assert.equal(sim.events[0].type, "logistics");
  assert.ok(sim.events[0].message.includes("departed Sol"));
  assert.equal(sim.events[1].type, "research");
  assert.equal(sim.events[2].type, "founding");
  assert.ok(sim.events[2].message.startsWith("The Long Dawn begins in Sol"));
  assert.deepEqual(
    new Set(sim.events.slice(3).map((event) => event.message)),
    new Set(sim.factions.slice(1).map((faction) => faction.founding!.event.message)),
  );
  // Structured almanac records the Long Dawn and all nine alien foundings.
  const foundingAlmanac = sim.almanac.filter((entry) => entry.kind === "founding");
  assert.equal(foundingAlmanac.length, 10);
  for (const faction of sim.factions.slice(1)) {
    assert.ok(
      foundingAlmanac.some(
        (entry) =>
          entry.starId === faction.home &&
          entry.factionIds.includes(faction.id) &&
          entry.text === faction.founding!.event.message,
      ),
      `${faction.name} founding almanac entry`,
    );
  }
});

test("construction consumes no RNG and is deterministic", () => {
  const blank = createSimulation(7, { initialAliens: false });
  const seeded = createNewGalaxy(7);
  assert.equal(seeded.rng, blank.rng);
  assert.equal(seeded.rng, createSimulation(7).rng);
  assert.deepEqual(seeded, createNewGalaxy(7));
  assert.deepEqual(seeded, createSimulation(7, { initialAliens: true }));
  assert.notDeepEqual(seeded, blank);

  // Different seeds keep the roster fixed while preserving RNG parity.
  const other = createNewGalaxy(4242);
  const otherBlank = createSimulation(4242);
  assert.equal(other.rng, otherBlank.rng);
  assert.deepEqual(
    other.factions.map((faction) => [faction.id, faction.name, faction.home, faction.lineage]),
    seeded.factions.map((faction) => [faction.id, faction.name, faction.home, faction.lineage]),
  );
});

test("default createSimulation stays a blank one-faction galaxy", () => {
  const sim = createSimulation(7);
  assert.equal(sim.factions.length, 1);
  assert.equal(sim.factions[0].name, "Terran Union");
  assert.deepEqual(
    sim.stars.filter((star) => star.owner >= 0).map((star) => star.id),
    ["sol"],
  );
  assert.deepEqual(sim, createSimulation(7, {}));
  assert.deepEqual(sim, createSimulation(7, { initialAliens: false }));
  assert.equal(sim.relations.length, 0);
});

test("ledger initial snapshot includes every alien home and invariant holds", () => {
  const sim = createNewGalaxy(7);
  const blank = createSimulation(7);
  const totals = materialTotals(sim);
  for (const r of RESOURCES) {
    assert.equal(sim.ledger.initial[r], totals[r], r);
    assert.equal(sim.ledger.produced[r], 0, r);
    assert.equal(sim.ledger.consumed[r], 0, r);
    assert.ok(
      sim.ledger.initial[r] > blank.ledger.initial[r],
      `alien homes add ${r} to initial ledger`,
    );
  }
  // Directly confirm every alien home's facility stock is in materialTotals.
  const summed = Object.fromEntries(RESOURCES.map((r) => [r, 0])) as Record<
    (typeof RESOURCES)[number],
    number
  >;
  for (const star of sim.stars)
    for (const facility of star.facilities)
      for (const r of RESOURCES) summed[r] += facility.inventory[r];
  for (const r of RESOURCES) assert.ok(summed[r] > blank.ledger.initial[r], r);
  assertMaterials(sim);
});

test("tick(12) runs cleanly with every alien faction alive and holding systems", () => {
  const sim = createNewGalaxy(7);
  tick(sim, 12);
  assert.equal(sim.year, 2212);
  for (const faction of sim.factions) {
    const systems = sim.stars.filter(
      (star) => star.owner === faction.id && !star.destroyed,
    );
    assert.ok(systems.length > 0, `${faction.name} still holds systems`);
  }
  for (let i = 1; i < sim.factions.length; i++) {
    assert.ok(leaderOf(sim, i, "ruler"), `${sim.factions[i].name} has a ruler`);
  }
});

test("saveSimulation/loadSimulation round-trips createNewGalaxy(7)", () => {
  const sim = createNewGalaxy(7);
  const loaded = loadSimulation(saveSimulation(sim));
  assert.ok(loaded);
  assert.deepEqual(loaded, sim);
});

test("loadGame fresh fallback starts a new galaxy with the nine aliens", () => {
  const storage = new Map<string, string>();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  try {
    const fresh = loadGame();
    assert.equal(fresh.year, 2200);
    assert.equal(fresh.factions.length, 10);
    assert.equal(fresh.factions[0].name, "Terran Union");
    assert.deepEqual(
      fresh.factions.slice(1).map((faction) => faction.name),
      initialAlienRoster(fresh.seed).map((entry) => entry.name),
    );
    assert.equal(fresh.relations.length, 45);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

console.log(
  "Initial galaxy checks passed: 9 deterministic alien civilizations, 45 neutral relations, ledger totals, tick and save round-trip.",
);
