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
import {
  initialAlienRoster,
  primaryStarId,
  startingAlienSpecies,
  startingChainPowers,
} from "./initialGalaxy";
import {
  HIVE_IDENTITY,
  HUMAN_ORIGINS,
  MACHINE_IDENTITY,
  ORIGINS,
  TERRAN_IDENTITY,
} from "./identity";
import { leaderOf } from "./leaders";
import { loadGame } from "./persistence";
import {
  chainGalaxyStarCount,
  CHAIN_GALAXY_MAX_STARS,
  CHAIN_GALAXY_MIN_STARS,
  generateChainGalaxy,
} from "./chainGalaxy";

const FACILITY_KINDS = ["mine", "refinery", "farm", "port", "lab"];

const STAR_NUMERIC_FIELDS = [
  "x",
  "y",
  "planets",
  "richness",
  "habitability",
  "population",
  "troops",
  "warships",
  "fleetHealth",
  "defense",
  "fortifications",
  "salvageMetal",
  "humanShare",
] as const;

function assertMaterials(sim: Simulation) {
  const actual = materialTotals(sim);
  for (const r of RESOURCES) {
    assert.ok(Math.abs(actual[r] - sim.ledger.initial[r]) < 1e-6, r);
  }
}

function assertFacilities(star: Simulation["stars"][number]) {
  assert.deepEqual(
    star.facilities.map((facility) => facility.kind).sort(),
    [...FACILITY_KINDS].sort(),
  );
  for (const facility of star.facilities) {
    assert.ok(
      facility.worldIndex >= 0 && facility.worldIndex < star.worlds.length,
      `${star.id} ${facility.kind} worldIndex valid`,
    );
    assert.equal(
      facility.location,
      facility.kind === "port" ? "orbit" : "surface",
    );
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

test("starting alien species roster is fixed, well formed and returns copies", () => {
  const species = startingAlienSpecies();
  assert.deepEqual(species, startingAlienSpecies());
  assert.equal(species.length, 9);
  assert.equal(species.filter((entry) => entry.tier === "major").length, 3);
  assert.equal(species.filter((entry) => entry.tier === "minor").length, 6);
  assert.equal(species.filter((entry) => entry.developed).length, 3);
  for (const entry of species) {
    assert.equal(entry.developed, entry.tier === "major");
    assert.ok(entry.name.length > 0);
    assert.ok(entry.color.length > 0);
    assert.ok(entry.disposition.length > 0);
    assert.ok(entry.description.length > 0);
    assert.ok(Number.isFinite(entry.drive) && entry.drive > 0);
    assert.ok(Number.isFinite(entry.population) && entry.population > 0);
    assert.ok(Number.isFinite(entry.defense) && entry.defense > 0);
  }
  assert.deepEqual(
    species.map((entry) => entry.name),
    initialAlienRoster(7).map((entry) => entry.name),
  );
  species[0].name = "Mutated";
  assert.equal(startingAlienSpecies()[0].name, "Ithari Dominion");
});

test("createNewGalaxy seeds 3 powers with chain homes and claims for multiple seeds", () => {
  const powers = startingChainPowers();
  const humanIds = new Set(HUMAN_ORIGINS.map((origin) => origin.id));
  const humanNames = new Set(HUMAN_ORIGINS.map((origin) => origin.name));
  const alienIds = new Set(ORIGINS.map((origin) => origin.id));
  const alienNames = new Set(ORIGINS.map((origin) => origin.name));

  for (const seed of [7, 424242]) {
    const sim = createNewGalaxy(seed);
    const plan = generateChainGalaxy(seed);
    const expectedStars = chainGalaxyStarCount(seed);

    assert.equal(sim.galaxy, "chain", `seed ${seed} galaxy mode`);
    assert.equal(sim.seed, seed);
    assert.equal(sim.rng, seed, `seed ${seed} consumes no RNG`);
    assert.equal(sim.year, 2200);
    assert.ok(
      expectedStars >= CHAIN_GALAXY_MIN_STARS &&
        expectedStars <= CHAIN_GALAXY_MAX_STARS,
      `seed ${seed} star count ${expectedStars} in range`,
    );
    assert.equal(sim.stars.length, expectedStars);
    assert.equal(plan.starCount, expectedStars);
    assert.equal(sim.factions.length, 3);
    assert.equal(sim.relations.length, 3);

    // Every star matches the generator seed, with finite fields and unique
    // ids/names; every unclaimed star stays lightweight (lazy worlds).
    const ids = new Set<string>();
    const names = new Set<string>();
    for (let index = 0; index < sim.stars.length; index++) {
      const star = sim.stars[index];
      const seedStar = plan.stars[index];
      assert.equal(star.id, seedStar.id);
      assert.equal(star.name, seedStar.name);
      assert.equal(star.x, seedStar.x);
      assert.equal(star.y, seedStar.y);
      assert.equal(star.region, seedStar.region);
      assert.equal(star.regionName, seedStar.regionName);
      assert.ok(!ids.has(star.id), `duplicate star id ${star.id}`);
      ids.add(star.id);
      assert.ok(!names.has(star.name), `duplicate star name ${star.name}`);
      names.add(star.name);
      for (const field of STAR_NUMERIC_FIELDS) {
        assert.ok(
          Number.isFinite(star[field] as number),
          `${star.id}.${field} is finite`,
        );
      }
      if (star.owner < 0) {
        assert.deepEqual(star.worlds, [], `${star.id} lazy worlds`);
        assert.deepEqual(star.facilities, [], `${star.id} no facilities`);
        assert.deepEqual(star.haulers, [], `${star.id} no haulers`);
        for (const r of RESOURCES)
          assert.equal(star.stocks[r], 0, `${star.id}.stocks.${r}`);
        assert.equal(star.population, 0);
        assert.equal(star.humanShare, 0);
        assert.equal(star.defense, 0);
        assert.equal(star.destroyed, false);
      }
    }

    // Three shuffled home slots; slot 0 is Sol, slots 1..2 are the machine
    // intelligence and the Great Hive.
    assert.equal(plan.homes.length, 3);
    assert.deepEqual(
      plan.homes.map((home) => home.factionSlot),
      [0, 1, 2],
    );
    const homeBySlot = new Map(plan.homes.map((home) => [home.factionSlot, home]));
    const owned = sim.stars.filter((star) => star.owner >= 0);
    assert.equal(owned.length, 3);

    const terran = sim.factions[0];
    assert.equal(terran.id, 0);
    assert.equal(terran.name, "Terran Union");
    assert.equal(terran.lineage, "human");
    assert.equal(terran.home, "sol");
    assert.deepEqual(terran.identity, TERRAN_IDENTITY);
    assert.equal(terran.identity?.origin, "The Long Dawn");
    assert.equal(sim.leaders[0].factionId, 0);
    assert.equal(sim.leaders[0].role, "ruler");
    assert.equal(sim.leaders[0].alive, true);
    assert.ok(leaderOf(sim, 0, "ruler"));

    const terranHome = homeBySlot.get(0)!;
    assert.equal(terranHome.name, "Sol");
    assert.equal(terranHome.starId, "sol");
    assert.equal(plan.stars[terranHome.starIndex].name, "Sol");
    const sol = sim.stars[terranHome.starIndex];
    assert.equal(sol.id, "sol");
    assert.equal(sol.name, "Sol");
    assert.equal(sol.owner, 0);
    assert.equal(owned.filter((star) => star.owner === 0).length, 1);
    assert.equal(sol.humanShare, 1);
    assert.equal(sol.defense, 125);
    assert.ok(sol.habitability >= 0.96);
    assert.equal(sol.troops, 0);
    assert.equal(sol.warships, 0);
    assert.equal(sol.fleetHealth, 0);
    assert.equal(sol.fortifications, 0);
    assert.equal(sol.salvageMetal, 0);
    assert.equal(sol.invasion, undefined);
    assert.equal(sol.haulers.length, 3);
    assert.ok(sol.worlds.length > 0);
    assert.deepEqual(sol.stocks, getInventory(sol));
    assertFacilities(sol);
    assert.ok(
      Math.abs(
        sol.worlds.reduce((sum, world) => sum + world.population, 0) -
          sol.population,
      ) < 1e-6,
    );
    const solPort = sol.facilities.find((facility) => facility.kind === "port")!;
    const solMine = sol.facilities.find((facility) => facility.kind === "mine")!;
    const solFarm = sol.facilities.find((facility) => facility.kind === "farm")!;
    assert.ok(solPort.inventory.metal > 0);
    assert.ok(solPort.inventory.fuel > 0);
    assert.ok(solPort.inventory.food > 0);
    assert.equal(solMine.production, 24);
    assert.equal(solMine.reserves, 120000);
    assert.equal(solFarm.production, 22);
    // Humanity's first colony ship is already in transit; Sol plus ship holds
    // the original 8400M population.
    assert.equal(sim.ships.length, 1);
    const colonyShip = sim.ships[0];
    assert.equal(colonyShip.owner, 0);
    assert.equal(colonyShip.kind, "colony");
    assert.ok(
      Math.abs(sol.population + colonyShip.population - 8400) < 1e-9,
      "Sol population after embarkation",
    );
    const terranFounding = terran.founding?.event;
    assert.ok(terranFounding);
    assert.equal(terranFounding.type, "founding");
    assert.equal(terranFounding.starId, sol.id);
    assert.equal(terranFounding.year, 2200);
    assert.ok(terranFounding.message.startsWith("The Long Dawn begins in Sol"));
    assert.ok(sim.events.includes(terranFounding));

    assert.equal(powers.length, 2);
    for (let slot = 1; slot <= 2; slot++) {
      const entry = powers[slot - 1];
      const home = homeBySlot.get(slot)!;
      const faction = sim.factions[slot];
      const star = sim.stars[home.starIndex];
      assert.equal(faction.id, slot);
      assert.equal(faction.name, entry.name);
      assert.equal(faction.color, entry.color);
      assert.equal(faction.description, entry.description);
      assert.equal(faction.home, home.starId);
      assert.equal(faction.disposition, entry.disposition);
      assert.equal(faction.lineage, "alien");
      assert.equal(faction.archetype, entry.archetype);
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

      // Home star is the generated home slot: id, position and ownership.
      assert.equal(star.id, home.starId);
      assert.equal(star.name, home.name);
      assert.equal(star.x, plan.stars[home.starIndex].x);
      assert.equal(star.y, plan.stars[home.starIndex].y);
      assert.equal(star.owner, faction.id);
      assert.equal(star.population, entry.population);
      assert.equal(star.defense, entry.defense);
      assert.equal(star.humanShare, 0);
      assert.equal(star.troops, 0);
      assert.equal(star.warships, 0);
      assert.equal(star.fleetHealth, 0);
      assert.equal(star.fortifications, 0);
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
        `${entry.name} world population`,
      );

      // All five facility kinds placed, developed only for majors, stocked port.
      assertFacilities(star);
      assert.deepEqual(star.stocks, getInventory(star));
      for (const r of RESOURCES)
        assert.ok(star.stocks[r] > 0, `${entry.name} ${r}`);
      const port = star.facilities.find((facility) => facility.kind === "port")!;
      assert.ok(
        port.inventory.metal > 0 &&
          port.inventory.fuel > 0 &&
          port.inventory.food > 0,
      );
      assert.equal(port.inventory.metal, entry.developed ? 1450 : 500);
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

      // Identity is the forced closed card for each rival power, never human.
      assert.ok(faction.identity, `${entry.name} identity`);
      assert.ok(alienIds.has(faction.identity!.originId) || faction.identity!.originId === "hive-ascendancy" || faction.identity!.originId === "machine-collective");
      assert.ok(alienNames.has(faction.identity!.origin));
      assert.ok(!humanIds.has(faction.identity!.originId));
      assert.ok(!humanNames.has(faction.identity!.origin));
      assert.deepEqual(
        faction.identity,
        slot === 1 ? MACHINE_IDENTITY : HIVE_IDENTITY,
      );
      assert.ok(faction.mods, `${entry.name} identity mods`);

      // A living ruler exists for every alien faction.
      const ruler = leaderOf(sim, faction.id, "ruler");
      assert.ok(ruler, `${entry.name} ruler`);
      assert.equal(ruler!.alive, true);
      assert.equal(ruler!.factionId, faction.id);
      assert.equal(ruler!.role, "ruler");
    }

    // Every owned star is exactly one of the three home slots.
    assert.deepEqual(
      owned.map((star) => [star.id, star.owner]).sort(),
      plan.homes.map((home) => [home.starId, home.factionSlot]).sort(),
    );
  }
});

test("relations are 3 pairs (one neutral, two Hive wars) and opening events keep Terran top 3", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.relations.length, 3);
  const pairs = new Map<string, string>();
  for (const relation of sim.relations) {
    assert.equal(relation.sinceYear, 2200);
    assert.equal(relation.pressure, 0);
    assert.equal(relation.grievance, 0);
    const [a, b] = relation.factions;
    assert.ok(a >= 0 && a < 3 && b >= 0 && b < 3 && a !== b);
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    pairs.set(key, relation.status);
  }
  assert.equal(pairs.size, 3);
  assert.equal(pairs.get("0-1"), "neutral");
  assert.equal(pairs.get("0-2"), "war");
  assert.equal(pairs.get("1-2"), "war");
  assert.equal(sim.wars.length, 2, "two active Hive wars exist as war records");
  assert.ok(sim.wars.every((war) => war.endYear === undefined && war.startYear === 2200));

  assert.equal(sim.events.length, 7);
  assert.equal(sim.events[0].type, "logistics");
  assert.ok(sim.events[0].message.includes("departed Sol"));
  assert.equal(sim.events[1].type, "research");
  assert.equal(sim.events[2].type, "founding");
  assert.ok(sim.events[2].message.startsWith("The Long Dawn begins in Sol"));
  const warEvents = sim.events.slice(3, 5);
  assert.equal(warEvents.length, 2);
  for (const event of warEvents) {
    assert.equal(event.type, "diplomacy");
    assert.ok(event.message.includes("The Great Hive falls upon"));
  }
  assert.deepEqual(
    new Set(sim.events.slice(5).map((event) => event.message)),
    new Set(sim.factions.slice(1).map((faction) => faction.founding!.event.message)),
  );
  // Structured almanac records the Long Dawn and both rival foundings.
  const foundingAlmanac = sim.almanac.filter((entry) => entry.kind === "founding");
  assert.equal(foundingAlmanac.length, 3);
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

test("chain construction consumes no RNG and is deterministic across seeds", () => {
  for (const seed of [7, 424242]) {
    const sim = createNewGalaxy(seed);
    assert.equal(sim.galaxy, "chain");
    assert.equal(sim.rng, seed, "chain construction draws no sim.rng values");
    assert.deepEqual(sim, createNewGalaxy(seed));
  }
  const seven = createNewGalaxy(7);
  const other = createNewGalaxy(424242);
  assert.notDeepEqual(seven, other);
  const countDiffers = seven.stars.length !== other.stars.length;
  const homesDiffer =
    JSON.stringify(seven.factions.map((faction) => faction.home)) !==
    JSON.stringify(other.factions.map((faction) => faction.home));
  const layoutDiffers =
    seven.stars.some(
      (star, index) =>
        star.x !== other.stars[index]?.x || star.y !== other.stars[index]?.y,
    ) || seven.stars.length !== other.stars.length;
  assert.ok(
    countDiffers || homesDiffer || layoutDiffers,
    "different seeds must not share the same galaxy layout",
  );
  // The roster is fixed across seeds; only homes and the galaxy layout move.
  assert.deepEqual(
    other.factions.map((faction) => [faction.id, faction.name, faction.lineage]),
    seven.factions.map((faction) => [faction.id, faction.name, faction.lineage]),
  );
  assert.equal(seven.rng, 7);
  assert.equal(other.rng, 424242);
});

test("default createSimulation stays a blank legacy one-faction galaxy", () => {
  const sim = createSimulation(7);
  assert.equal(sim.galaxy, undefined);
  assert.equal(sim.stars.length, 160);
  assert.equal(sim.factions.length, 1);
  assert.equal(sim.factions[0].name, "Terran Union");
  assert.deepEqual(
    sim.stars.filter((star) => star.owner >= 0).map((star) => star.id),
    ["sol"],
  );
  assert.deepEqual(sim, createSimulation(7, {}));
  assert.deepEqual(sim, createSimulation(7, { initialAliens: false }));
  assert.equal(sim.relations.length, 0);
  assert.notDeepEqual(sim, createNewGalaxy(7));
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

test("tick(12) runs cleanly on a chain galaxy with every faction alive and holding systems", () => {
  const sim = createNewGalaxy(7);
  assert.equal(sim.galaxy, "chain");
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
  assert.equal(loaded.galaxy, "chain");
  assert.equal(loaded.rng, 7);
  assert.deepEqual(loaded, sim);
});

test("loadGame fresh fallback starts a new three-power chain galaxy", () => {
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
    assert.equal(fresh.galaxy, "chain");
    assert.equal(fresh.year, 2200);
    assert.equal(fresh.factions.length, 3);
    assert.equal(fresh.factions[0].name, "Terran Union");
    assert.deepEqual(
      fresh.factions.slice(1).map((faction) => faction.name),
      startingChainPowers().map((entry) => entry.name),
    );
    assert.equal(fresh.relations.length, 3);
    assert.ok(
      fresh.stars.length >= CHAIN_GALAXY_MIN_STARS &&
        fresh.stars.length <= CHAIN_GALAXY_MAX_STARS,
      `fallback star count ${fresh.stars.length} in range`,
    );
    assert.equal(fresh.stars.length, chainGalaxyStarCount(fresh.seed));
    assert.equal(fresh.stars.filter((star) => star.owner >= 0).length, 3);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

console.log(
  "Initial three-power galaxy checks passed: 1 human + 2 rival powers, generated homes, opening diplomacy, ledger totals, tick and save round-trip.",
);
