import test from "node:test";
import assert from "node:assert/strict";
import {
  createSimulation,
  getInventory,
  intervene,
  loadSimulation,
  materialTotals,
  RESOURCES,
  saveSimulation,
  surveySystem,
  tick,
  type SimEvent,
  type Simulation,
  type Star,
} from "./sim";
import { hashInt, type Leader, type SimApi } from "./simApi";
import { preferredWorld } from "./worlds";
import { crisisOf, eraOf, reviewCrisis } from "./crisis";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const close = (actual: number, expected: number, eps = 1e-9) =>
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `expected ${actual} to be within ${eps} of ${expected}`,
  );

/**
 * Minimal SimApi for unit tests: logs and relation changes mirror the real
 * sim, but foundFaction is unsupported (real spawns are exercised via tick()).
 */
function fakeApi(): SimApi {
  return {
    log(sim, type, message, starId, phenomenon) {
      const event: SimEvent = {
        id: sim.nextId++,
        year: sim.year,
        type,
        message,
        ...(starId ? { starId } : {}),
        ...(phenomenon ? { phenomenon } : {}),
      };
      sim.events.unshift(event);
      if (sim.events.length > 120) sim.events.length = 120;
      return event;
    },
    changeRelation(sim, relation, status, message, starId) {
      relation.status = status;
      relation.sinceYear = sim.year;
      if (status === "war") {
        relation.battles = 0;
        relation.battlesAtReview = 0;
        relation.quietReviews = 0;
      }
      if (status === "war" || status === "truce") relation.stalemateReviews = 0;
      if (status === "truce") {
        relation.quietReviews = 0;
        relation.battlesAtReview = Number.isFinite(relation.battles)
          ? relation.battles
          : 0;
      }
      if (status === "truce" || status === "neutral") {
        relation.pressure = 0;
        delete relation.lastIncident;
      }
      const event: SimEvent = {
        id: sim.nextId++,
        year: sim.year,
        type: "diplomacy",
        message,
        ...(starId ? { starId } : {}),
        diplomacy: { factions: relation.factions, kind: status },
      };
      sim.events.unshift(event);
      if (sim.events.length > 120) sim.events.length = 120;
      relation.lastChange = event;
      relation.latest = event;
    },
    ports() {
      return new Map();
    },
    relationFor(sim, a, b) {
      return sim.relations.find(
        (relation) =>
          (relation.factions[0] === a && relation.factions[1] === b) ||
          (relation.factions[0] === b && relation.factions[1] === a),
      );
    },
    foundFaction() {
      throw new Error("fakeApi.foundFaction is not available; use tick()");
    },
    rnd() {
      return 0.5;
    },
  };
}

function assertMaterials(sim: Simulation) {
  const totals = materialTotals(sim);
  for (const resource of RESOURCES) {
    const expected =
      sim.ledger.initial[resource] +
      sim.ledger.produced[resource] -
      sim.ledger.consumed[resource];
    assert.ok(
      Math.abs(totals[resource] - expected) < 1e-5,
      `${resource}: ${totals[resource]} vs ${expected}`,
    );
  }
}

function eventWith(sim: Simulation, message: string): SimEvent | undefined {
  return sim.events.find((event) => event.message === message);
}

const SEASON_POOL_LENGTH = 5; // plague, succession, trade boom, war surge, golden age

/**
 * Fixture where every season prerequisite holds:
 * - faction 0 (Terran Union) owns Sol + star 1 and has a living ruler;
 * - faction 1 is seeded via the real intervention (one system, neutral mods);
 * - both factions are at peace and hold modifiable mods.
 */
function seasonFixture(seed: number, year: number): Simulation {
  const sim = createSimulation(seed);
  sim.year = year;
  sim.nextSeasonYear = year - 1;
  assert.ok(intervene(sim, sim.stars[2].id, "seed").ok);
  sim.stars[1].owner = 0;
  const ruler: Leader = {
    id: 1,
    factionId: 0,
    name: "Elena Voss",
    role: "ruler",
    trait: "Just",
    ambition: "Unite the colonies",
    stress: 40,
    age: 42,
    bornYear: year - 42,
    fame: 12,
    deeds: [],
    alive: true,
  };
  // Real rulers are initialized for every faction; replace the list so this
  // fixture's synthetic ruler stays the single source of truth.
  sim.leaders = [ruler];
  return sim;
}

/** Find a year in [from, 2590) where hashInt picks `index` out of 5 seasons. */
function yearForSeasonIndex(
  seed: number,
  index: number,
  from = 2500,
): number {
  for (let year = from; year < 2590; year++) {
    if (hashInt(seed, SEASON_POOL_LENGTH, year, 0x5ea50) === index) return year;
  }
  throw new Error(`no year found for season index ${index}`);
}

function reviewViaTick(sim: Simulation): void {
  sim.nextAutonomy = sim.year; // fire the autonomy review on the next step
  sim.nextWarReview = 1e9;
  tick(sim, 0.1);
}

const CRISIS_KINDS = [
  "The Hollow Tide",
  "The Iron Choir",
  "The Devouring Swarm",
];
const CRISIS_MODS = {
  mineOutput: 1.6,
  farmOutput: 1.5,
  growth: 1.8,
  shipStrength: 1.35,
  garrisonCap: 1.3,
  expansion: 1.5,
  aggression: 1.6,
  fortBuild: 1.2,
  fleetCap: 1.5,
};
const CRISIS_LEADER_MODS = {
  aggression: 1.2,
  garrisonCap: 1.2,
  shipStrength: 1.2,
};
const CRISIS_IDENTITY = {
  originId: "beyond-the-rim",
  origin: "Beyond the Rim",
  civics: ["Endless Hunger"],
  traits: ["Unknowable", "Relentless"],
  doctrine: "raider",
  techDeck: ["Void-Tech"],
};

function endgameFixture(seed = 7): Simulation {
  const sim = createSimulation(seed);
  sim.year = 3000;
  sim.nextAutonomy = 3000;
  sim.nextWarReview = 1e9;
  sim.nextSeasonYear = 1e9;
  // A second empire with one world so the crisis has someone to declare war on.
  assert.ok(intervene(sim, sim.stars[5].id, "seed").ok);
  return sim;
}

function farthestUnclaimedFrom(sim: Simulation, reference: Star): Star {
  const candidates = sim.stars.filter(
    (star) =>
      !star.destroyed &&
      star.owner < 0 &&
      !star.id.startsWith("survey-"),
  );
  let best = candidates[0];
  let bestDistance =
    (best.x - reference.x) ** 2 + (best.y - reference.y) ** 2;
  for (const star of candidates) {
    const distance =
      (star.x - reference.x) ** 2 + (star.y - reference.y) ** 2;
    if (distance > bestDistance) {
      best = star;
      bestDistance = distance;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Eras
// ---------------------------------------------------------------------------

test("eraOf returns the four eras at their year boundaries", () => {
  const sim = createSimulation();
  const expected: Array<[number, number, string, string]> = [
    [0, 0, "Age of Sail", "The first voyages between the stars."],
    [2200, 0, "Age of Sail", "The first voyages between the stars."],
    [2599, 0, "Age of Sail", "The first voyages between the stars."],
    [2600, 1, "Age of Iron", "Industry and steel decide the fate of worlds."],
    [3199, 1, "Age of Iron", "Industry and steel decide the fate of worlds."],
    [3200, 2, "Age of Fire", "War becomes the natural state of the galaxy."],
    [4199, 2, "Age of Fire", "War becomes the natural state of the galaxy."],
    [4200, 3, "Age of Ashes", "Only the war machines remain."],
    [5000, 3, "Age of Ashes", "Only the war machines remain."],
  ];
  for (const [year, index, name, blurb] of expected) {
    sim.year = year;
    assert.deepEqual(eraOf(sim), { index, name, blurb }, `year ${year}`);
  }
});

test("reviewCrisis advances sim.era and announces each new age once", () => {
  const sim = createSimulation(7);
  const api = fakeApi();
  sim.nextSeasonYear = 9999;

  // Year 2599: still the Age of Sail, nothing logged.
  const initialEvents = sim.events.length;
  sim.year = 2599;
  reviewCrisis(sim, api);
  assert.equal(sim.era, 0);
  assert.equal(sim.events.length, initialEvents);

  // Crossing 2600 enters the Age of Iron; the capital of the largest faction is tagged.
  sim.year = 2600;
  const rngBefore = sim.rng;
  reviewCrisis(sim, api);
  assert.equal(sim.era, 1);
  assert.equal(sim.rng, rngBefore, "era sync must not consume rng");
  const iron = eventWith(
    sim,
    "The galaxy enters the Age of Iron. Industry and steel decide the fate of worlds.",
  );
  assert.ok(iron, "Age of Iron announcement logged");
  assert.equal(iron!.type, "crisis");
  assert.equal(iron!.starId, "sol");

  // Same year again: no duplicate announcement, no other effects.
  const eventCount = sim.events.length;
  reviewCrisis(sim, api);
  assert.equal(sim.era, 1);
  assert.equal(sim.events.length, eventCount);

  // Jumping straight to 5000 jumps to the final era with a single announcement.
  sim.year = 5000;
  reviewCrisis(sim, api);
  assert.equal(sim.era, 3);
  const ashes = eventWith(
    sim,
    "The galaxy enters the Age of Ashes. Only the war machines remain.",
  );
  assert.ok(ashes, "Age of Ashes announcement logged");
  assert.equal(ashes!.type, "crisis");
  assert.equal(ashes!.starId, "sol");
  assert.equal(eraOf(sim).name, "Age of Ashes");
});

// ---------------------------------------------------------------------------
// Mid-game seasons
// ---------------------------------------------------------------------------

test("seasons wait for nextSeasonYear and advance it by 120 years after firing", () => {
  const sim = createSimulation(7);
  const api = fakeApi();
  const initialEvents = sim.events.length;
  sim.year = 2400;
  sim.nextSeasonYear = 2401;
  reviewCrisis(sim, api);
  assert.equal(sim.events.length, initialEvents);
  assert.equal(sim.nextSeasonYear, 2401);

  sim.year = 2401;
  reviewCrisis(sim, api);
  assert.equal(sim.events.length, initialEvents + 1);
  assert.equal(sim.events[0].type, "event");
  assert.equal(sim.nextSeasonYear, 2401 + 120);

  // A stale schedule (year far past nextSeasonYear) fires only one season and
  // is pulled forward from the current year, never firing a backlog.
  // (Year stays inside the Age of Sail so only the season is logged.)
  sim.year = 2590;
  sim.nextSeasonYear = 2500;
  const before = sim.events.length;
  reviewCrisis(sim, api);
  assert.equal(sim.events.length, before + 1);
  assert.equal(sim.nextSeasonYear, 2590 + 120);

  // No new season before the advanced year.
  const count = sim.events.length;
  sim.year = 2640; // Age of Iron (one era announcement), but still before 2710
  reviewCrisis(sim, api);
  assert.equal(sim.events.length, count + 1);
  assert.equal(sim.events[0].message.startsWith("The galaxy enters the Age of Iron."), true);
  assert.equal(sim.nextSeasonYear, 2590 + 120);
});

test("season: plague halves nothing but cuts the most populous star and its garrison", () => {
  const seed = 7;
  const year = yearForSeasonIndex(seed, 0);
  const sim = seasonFixture(seed, year);
  const api = fakeApi();
  const sol = sim.stars[0];
  sol.troops = 50;
  sim.stars[1].population = 5; // Sol stays the most populous owned system
  const popBefore = sol.population;
  const rngBefore = sim.rng;
  const eventsBefore = sim.events.length;

  reviewCrisis(sim, api);

  close(sol.population, popBefore * 0.93);
  close(sol.troops, 50 * 0.95);
  assert.equal(sim.stars[1].population, 5);
  const log = eventWith(
    sim,
    "A wasting fever sweeps Terran Union; Sol buries its dead.",
  );
  assert.ok(log, "plague event logged");
  assert.equal(log!.type, "event");
  assert.equal(log!.starId, "sol");
  assert.equal(sim.events.length, eventsBefore + 1);
  assert.equal(sim.nextSeasonYear, year + 120);
  assert.equal(sim.rng, rngBefore, "season must not consume rng");
  assertMaterials(sim);
});

test("season: succession crisis raises the ruler's stress, capped at 100", () => {
  const seed = 7;
  const year = yearForSeasonIndex(seed, 1);
  const sim = seasonFixture(seed, year);
  const api = fakeApi();
  const ruler = sim.leaders[0];
  const eventsBefore = sim.events.length;

  reviewCrisis(sim, api);

  assert.equal(ruler.stress, 70);
  assert.ok(
    eventWith(
      sim,
      "A succession crisis grips Terran Union as rivals circle the throne of Elena Voss.",
    ),
  );
  assert.equal(sim.events.length, eventsBefore + 1);
  assert.equal(sim.nextSeasonYear, year + 120);

  // A second crisis clamps at 100.
  ruler.stress = 85;
  const nextYear = yearForSeasonIndex(seed, 1, year + 1);
  sim.year = nextYear;
  sim.nextSeasonYear = nextYear - 1;
  reviewCrisis(sim, api);
  assert.equal(ruler.stress, 100);
});

test("season: trade boom multiplies and clamps faction modifiers", () => {
  const seed = 7;
  const year = yearForSeasonIndex(seed, 2);
  const sim = seasonFixture(seed, year);
  const api = fakeApi();
  const pickedIndex = hashInt(seed, 2, year, 0x5ea51);
  const target = sim.factions[pickedIndex];
  const other = sim.factions[1 - pickedIndex];
  const before = { ...target.mods! };
  const otherBefore = { ...other.mods! };
  const eventsBefore = sim.events.length;

  reviewCrisis(sim, api);

  close(target.mods!.mineOutput, Math.min(2, before.mineOutput * 1.06));
  close(target.mods!.growth, Math.min(2, before.growth * 1.05));
  close(target.mods!.expansion, Math.min(1.5, before.expansion * 1.05));
  assert.deepEqual(other.mods, otherBefore);
  assert.ok(
    eventWith(
      sim,
      `A boom in ${target.name}: workshops blaze and the ports overflow.`,
    ),
  );
  assert.equal(sim.events.length, eventsBefore + 1);

  // Clamp checks (the actor hash may pick the other faction this year).
  const nextYear = yearForSeasonIndex(seed, 2, year + 1);
  const clamped = sim.factions[hashInt(seed, 2, nextYear, 0x5ea51)];
  clamped.mods!.mineOutput = 1.98;
  clamped.mods!.growth = 1.98;
  clamped.mods!.expansion = 1.48;
  sim.year = nextYear;
  sim.nextSeasonYear = nextYear - 1;
  reviewCrisis(sim, api);
  close(clamped.mods!.mineOutput, 2);
  close(clamped.mods!.growth, 2);
  close(clamped.mods!.expansion, 1.5);
  assert.ok(clamped.mods!.mineOutput <= 2);
  assert.ok(clamped.mods!.growth <= 2);
  assert.ok(clamped.mods!.expansion <= 1.5);
});

test("season: war surge raises war support and militarization and clamps both", () => {
  const seed = 7;
  const year = yearForSeasonIndex(seed, 3);
  const sim = seasonFixture(seed, year);
  const api = fakeApi();
  const [terran, rival] = sim.factions;
  terran.warSupport = 110; // ceiling check: 118 -> 95
  terran.militarization = 0.98;
  rival.warSupport = -10; // floor check: -2 -> 5
  rival.militarization = 0.5;
  const eventsBefore = sim.events.length;

  reviewCrisis(sim, api);

  assert.equal(terran.warSupport, 95);
  close(terran.militarization, 1);
  assert.equal(rival.warSupport, 5);
  close(rival.militarization, 0.55);
  const log = eventWith(
    sim,
    "War fervour sweeps the galaxy; old grievances sharpen.",
  );
  assert.ok(log);
  assert.equal(log!.type, "event");
  assert.equal(sim.events.length, eventsBefore + 1);
  assert.equal(sim.nextSeasonYear, year + 120);

  // Typical values: 60 -> 68.
  terran.warSupport = 60;
  rival.warSupport = 60;
  const nextYear = yearForSeasonIndex(seed, 3, year + 1);
  sim.year = nextYear;
  sim.nextSeasonYear = nextYear - 1;
  reviewCrisis(sim, api);
  assert.equal(terran.warSupport, 68);
  assert.equal(rival.warSupport, 68);
});

test("season pools exclude extinct factions from succession and trade boom", () => {
  let successionChecked = 0;
  let boomChecked = 0;
  for (let seed = 1; seed <= 500 && (successionChecked < 2 || boomChecked < 2); seed++) {
    for (const index of [1, 2] as const) {
      if (index === 1 && successionChecked >= 2) continue;
      if (index === 2 && boomChecked >= 2) continue;
      let year = -1;
      for (let y = 2500; y < 2590; y++) {
        if (hashInt(seed, 5, y, 0x5ea50) === index) {
          year = y;
          break;
        }
      }
      if (year < 0) continue;
      // Choose fixtures where an unfiltered count=2 pool would pick faction 1.
      if (hashInt(seed, 2, year, 0x5ea51) !== 1) continue;
      const sim = seasonFixture(seed, year);
      const [terran, rival] = sim.factions;
      for (const star of sim.stars) {
        if (star.owner === rival.id) star.owner = -1;
      }
      const rivalRuler: Leader = {
        id: 2,
        factionId: rival.id,
        name: "Ghost Premier",
        role: "ruler",
        trait: "Just",
        ambition: "Endure",
        stress: 40,
        age: 50,
        bornYear: year - 50,
        fame: 0,
        deeds: [],
        alive: true,
      };
      sim.leaders.push(rivalRuler);
      const rivalModsBefore = { ...rival.mods! };
      const terranModsBefore = { ...terran.mods! };
      const terranRuler = sim.leaders.find(
        (leader) => leader.factionId === terran.id && leader.role === "ruler",
      )!;
      const terranStressBefore = terranRuler.stress;
      const eventIdsBefore = new Set(sim.events.map((event) => event.id));

      reviewCrisis(sim, fakeApi());
      const newEvents = sim.events.filter(
        (event) => !eventIdsBefore.has(event.id),
      );

      if (index === 1) {
        assert.equal(
          terranRuler.stress,
          Math.min(100, terranStressBefore + 30),
          "living faction ruler is targeted by succession",
        );
        assert.equal(rivalRuler.stress, 40, "extinct faction ruler is excluded");
        assert.equal(
          newEvents.some((event) => event.message.includes(rival.name)),
          false,
        );
        successionChecked++;
      } else {
        assert.deepEqual(
          rival.mods,
          rivalModsBefore,
          "extinct faction is excluded from trade boom",
        );
        assert.notDeepEqual(
          terran.mods,
          terranModsBefore,
          "living faction receives the trade boom",
        );
        assert.equal(
          newEvents.some((event) => event.message.includes(rival.name)),
          false,
        );
        boomChecked++;
      }
    }
  }
  assert.ok(successionChecked >= 2, "checked succession crisis exclusion");
  assert.ok(boomChecked >= 2, "checked trade boom exclusion");
});

test("season: war surge boosts only living factions", () => {
  const seed = 7;
  const year = yearForSeasonIndex(seed, 3);
  const sim = seasonFixture(seed, year);
  const [terran, rival] = sim.factions;
  for (const star of sim.stars) {
    if (star.owner === rival.id) star.owner = -1;
  }
  terran.warSupport = 60;
  terran.militarization = 0.3;
  rival.warSupport = 60;
  rival.militarization = 0.2;
  const eventIdsBefore = new Set(sim.events.map((event) => event.id));

  reviewCrisis(sim, fakeApi());

  assert.equal(terran.warSupport, 68);
  close(terran.militarization, 0.35);
  assert.equal(rival.warSupport, 60, "extinct faction war support unchanged");
  close(rival.militarization, 0.2);
  assert.equal(
    sim.events.some(
      (event) =>
        !eventIdsBefore.has(event.id) && event.message.includes(rival.name),
    ),
    false,
  );
});

test("season: golden age picks the largest peaceful faction and boosts growth", () => {
  const seed = 7;
  const year = yearForSeasonIndex(seed, 4);
  const sim = seasonFixture(seed, year);
  const api = fakeApi();
  const [terran, rival] = sim.factions;
  const rivalGrowth = rival.mods!.growth;
  const terranGrowth = terran.mods!.growth;
  const eventsBefore = sim.events.length;

  reviewCrisis(sim, api);

  close(terran.mods!.growth, Math.min(2, terranGrowth * 1.08));
  assert.equal(rival.mods!.growth, rivalGrowth);
  assert.ok(eventWith(sim, "A golden age dawns in Terran Union."));
  assert.equal(sim.events.length, eventsBefore + 1);

  // At war, nobody is peaceful: the golden age drops out of the pool
  // (pool shrinks to 4), so the same year hashes to a different season.
  const warSim = seasonFixture(seed, year);
  const warRelation = warSim.relations.find(
    (relation) =>
      (relation.factions[0] === 0 && relation.factions[1] === 1) ||
      (relation.factions[0] === 1 && relation.factions[1] === 0),
  )!;
  warRelation.status = "war";
  const warGrowth = warSim.factions[0].mods!.growth;
  reviewCrisis(warSim, fakeApi());
  const warPick = hashInt(seed, 4, year, 0x5ea50);
  assert.ok(warPick < 4);
  assert.ok(
    !warSim.events.some((event) =>
      event.message.includes("A golden age dawns"),
    ),
  );
  assert.equal(warSim.factions[0].mods!.growth, warGrowth);
});

test("season: war surge is the fallback when no other season is available", () => {
  const sim = createSimulation(7);
  const api = fakeApi();
  sim.year = 2500;
  sim.nextSeasonYear = 2499;
  // No ruler, one owned system and no mods: only war surge is eligible.
  delete sim.factions[0].mods;
  const rngBefore = sim.rng;
  const eventsBefore = sim.events.length;

  reviewCrisis(sim, api);

  const log = eventWith(
    sim,
    "War fervour sweeps the galaxy; old grievances sharpen.",
  );
  assert.ok(log);
  assert.equal(sim.events.length, eventsBefore + 1);
  assert.equal(sim.factions[0].warSupport, 68);
  assert.equal(sim.nextSeasonYear, 2500 + 120);
  assert.equal(sim.rng, rngBefore);
});

test("seasons are deterministic across identical runs", () => {
  const seed = 19;
  const year = yearForSeasonIndex(seed, 2);
  const a = seasonFixture(seed, year);
  const b = seasonFixture(seed, year);
  reviewCrisis(a, fakeApi());
  reviewCrisis(b, fakeApi());
  const snapshot = (sim: Simulation) => ({
    year: sim.year,
    nextSeasonYear: sim.nextSeasonYear,
    rng: sim.rng,
    events: sim.events.map((event) => event.message),
    factions: sim.factions.map((faction) => ({
      mods: faction.mods,
      warSupport: faction.warSupport,
      militarization: faction.militarization,
    })),
    leaders: sim.leaders.map((leader) => leader.stress),
    populations: sim.stars.map((star) => star.population),
  });
  assert.deepEqual(snapshot(a), snapshot(b));
  assert.equal(
    a.events.filter((event) => event.type === "event").length,
    1,
  );
});

// ---------------------------------------------------------------------------
// Endgame crisis: trigger and warning phase
// ---------------------------------------------------------------------------

test("an infant galaxy with one empire holding every colony does not trigger the crisis", () => {
  const sim = createSimulation(7);
  const api = fakeApi();
  sim.year = 2280;
  sim.nextSeasonYear = 9999;
  // 3 of 3 owned systems (100% share) in the Age of Sail: below the maturity
  // guard (year >= 2600 and at least 8 owned systems).
  sim.stars[1].owner = 0;
  sim.stars[2].owner = 0;
  reviewCrisis(sim, api);
  assert.equal(sim.crisis, undefined);
  assert.equal(sim.factions.length, 1);
});

test("a mature dominant empire triggers the warning phase before year 3000", () => {
  const sim = createSimulation(7);
  const api = fakeApi();
  sim.year = 2620;
  sim.era = eraOf(sim).index; // Age of Iron: isolate crisis events
  sim.nextSeasonYear = 9999;

  // Three factions: faction 0 owns 3 systems, faction 1 owns 3, faction 2 owns 1
  // -> 7 owned systems total, below the minimum of 8: no trigger yet.
  assert.ok(intervene(sim, sim.stars[2].id, "seed").ok);
  assert.ok(intervene(sim, sim.stars[4].id, "seed").ok);
  sim.stars[1].owner = 0;
  sim.stars[3].owner = 0; // faction 0: sol, star 1, star 3 = 3
  sim.stars[5].owner = 1;
  sim.stars[6].owner = 1; // faction 1: star 2, star 5, star 6 = 3
  // faction 2 owns only its seeded home (star 4) = 1; total 7
  const ownedBefore = sim.stars.filter((star) => !star.destroyed && star.owner >= 0).length;
  assert.equal(ownedBefore, 7);
  reviewCrisis(sim, api);
  assert.equal(sim.crisis, undefined);

  // An eighth owned system appears: largest holds 3 of 8 (37.5% >= 30%),
  // year >= 2600 and >= 3 owned -> the warning phase starts.
  sim.stars[7].owner = 2;
  const rngBefore = sim.rng;
  reviewCrisis(sim, api);
  assert.ok(sim.crisis);
  assert.equal(sim.crisis!.factionId, -1);
  assert.equal(sim.crisis!.active, false);
  assert.equal(sim.crisis!.warned, 1);
  assert.equal(sim.crisis!.startedYear, 2620);
  assert.equal(sim.crisis!.defeatedYear, undefined);
  const kind = CRISIS_KINDS[hashInt(sim.seed, 3, 2620, 0xc7151)];
  assert.equal(sim.crisis!.kind, kind);
  assert.ok(CRISIS_KINDS.includes(sim.crisis!.kind));
  const warning = eventWith(
    sim,
    "Strange gravitic readings bloom at the galactic rim...",
  );
  assert.ok(warning);
  assert.equal(warning!.type, "crisis");
  assert.equal(crisisOf(sim), sim.crisis);
  assert.equal(sim.rng, rngBefore, "warning phase must not consume rng");
  assert.equal(sim.factions.length, 3, "no faction spawns during warnings");

  // Second review: warned 2, second warning line, still no faction.
  reviewCrisis(sim, api);
  assert.equal(sim.crisis!.warned, 2);
  assert.equal(sim.crisis!.active, false);
  const warningTwo = eventWith(
    sim,
    "Rim worlds fall silent. Fleets go missing.",
  );
  assert.ok(warningTwo);
  assert.equal(warningTwo!.type, "crisis");
  assert.equal(sim.factions.length, 3);
  assert.equal(sim.rng, rngBefore);
});

// ---------------------------------------------------------------------------
// Endgame crisis: spawn
// ---------------------------------------------------------------------------

test("the endgame crisis warns three times, then spawns a warring crisis faction", () => {
  const sim = endgameFixture(7);
  const sol = sim.stars[0];
  const rival = sim.factions[1];
  const expectedStar = farthestUnclaimedFrom(sim, sol);

  // Review 1: detection + first warning.
  reviewViaTick(sim);
  assert.ok(sim.crisis);
  assert.equal(sim.crisis!.factionId, -1);
  assert.equal(sim.crisis!.active, false);
  assert.equal(sim.crisis!.warned, 1);
  const kind = sim.crisis!.kind;
  assert.ok(CRISIS_KINDS.includes(kind));
  assert.ok(
    eventWith(sim, "Strange gravitic readings bloom at the galactic rim..."),
  );
  assert.equal(sim.factions.length, 2);
  assert.equal(sim.era, 1, "year 3000 is the Age of Iron");

  // Review 2: second warning, still no faction.
  reviewViaTick(sim);
  assert.equal(sim.crisis!.warned, 2);
  assert.equal(sim.crisis!.active, false);
  assert.ok(eventWith(sim, "Rim worlds fall silent. Fleets go missing."));
  assert.equal(sim.factions.length, 2);

  // Review 3: final warning then the spawn.
  const producedBefore = { ...sim.ledger.produced };
  reviewViaTick(sim);
  assert.equal(sim.crisis!.warned, 3);
  assert.equal(sim.crisis!.active, true);
  assert.equal(sim.factions.length, 3);
  assert.ok(eventWith(sim, `${kind} is coming.`));

  const faction = sim.factions[sim.crisis!.factionId];
  assert.equal(faction.id, 2);
  assert.equal(faction.name, kind);
  assert.equal(
    faction.description,
    "An ancient hunger from beyond the rim. It does not negotiate.",
  );
  assert.equal(faction.drive, 160);
  assert.equal(faction.color, "#c0392b");
  assert.equal(faction.lineage, "alien");
  assert.equal(faction.disposition, "Militarist");
  assert.deepEqual(faction.identity, CRISIS_IDENTITY);
  assert.deepEqual(faction.mods, CRISIS_MODS);
  assert.equal(faction.militarization, 1);
  assert.equal(faction.warSupport, 95);
  assert.deepEqual(faction.leaderMods, CRISIS_LEADER_MODS);

  // Beachhead: farthest unclaimed primary star from Sol, stocked and fortified.
  const home = sim.stars.find((star) => star.id === faction.home)!;
  assert.equal(home.id, expectedStar.id);
  assert.equal(home.owner, faction.id);
  assert.equal(home.population, 400);
  assert.equal(home.troops, 200);
  assert.equal(home.warships, 8);
  assert.equal(home.fleetHealth, 800);
  assert.equal(home.defense, 200);
  assert.equal(home.fortifications, 100);
  assert.deepEqual(
    home.facilities.map((facility) => facility.kind),
    ["mine", "refinery", "farm", "port", "lab"],
  );
  for (const facility of home.facilities) {
    assert.equal(
      facility.worldIndex,
      preferredWorld(home, facility.kind),
      `${facility.kind} sits on its preferred world`,
    );
    assert.equal(
      facility.location,
      facility.kind === "port" ? "orbit" : "surface",
    );
  }
  assert.ok(
    home.worlds.some((world) => world.population > 0),
    "syncWorlds spread the beachhead population across its worlds",
  );
  assert.ok(home.worlds.some((world) => world.settled));
  const port = home.facilities.find((facility) => facility.kind === "port")!;
  assert.equal(port.inventory.metal, 5000);
  assert.equal(port.inventory.fuel, 2000);
  assert.equal(port.inventory.food, 3000);
  assert.deepEqual(home.stocks, getInventory(home));

  // The port stock (and the other new facilities) are booked to produced and
  // the material ledger still balances.
  assert.ok(
    sim.ledger.produced.metal - producedBefore.metal >= 5000,
    "port metal booked to produced",
  );
  assert.ok(sim.ledger.produced.fuel - producedBefore.fuel >= 2000);
  assert.ok(sim.ledger.produced.food - producedBefore.food >= 3000);
  assertMaterials(sim);

  // Total war against every other faction that still holds a world.
  for (const otherId of [0, 1]) {
    const relation = sim.relations.find(
      (r) =>
        (r.factions[0] === faction.id && r.factions[1] === otherId) ||
        (r.factions[0] === otherId && r.factions[1] === faction.id),
    )!;
    assert.ok(relation, `relation with faction ${otherId}`);
    assert.equal(relation.status, "war");
    const other = sim.factions[otherId];
    assert.ok(
      sim.events.some(
        (event) =>
          event.type === "diplomacy" &&
          event.message === `${kind} declares war on ${other.name}.`,
      ),
    );
  }

  // Exactly one spawn log: foundation's foundCivilization line. The crisis
  // module adds no duplicate headline on the normal path (the import-10
  // almanac entry comes from the onCrisisSpawned story hook after merge).
  const foundationLine = `${kind} emerged from the dark at ${home.name}.`;
  const spawnLogs = sim.events.filter(
    (event) => event.type === "crisis" && event.message === foundationLine,
  );
  assert.equal(spawnLogs.length, 1, "one foundation spawn log");
  assert.equal(spawnLogs[0].starId, home.id);
  assert.equal(spawnLogs[0].phenomenon, "settlement");
  assert.equal(
    sim.events.some((event) => event.message.includes("emerges from the dark")),
    false,
    "no duplicate spawn headline from the crisis module",
  );
  assert.equal(crisisOf(sim), sim.crisis);
  assert.equal(rival.home, sim.stars[5].id);
});

test("crisis spawn is deterministic for the same seed and history", () => {
  const run = () => {
    const sim = endgameFixture(7);
    reviewViaTick(sim);
    reviewViaTick(sim);
    reviewViaTick(sim);
    return sim;
  };
  const a = run();
  const b = run();
  assert.ok(a.crisis?.active);
  assert.deepEqual(a.crisis, b.crisis);
  assert.equal(a.rng, b.rng);
  const factionA = a.factions[a.crisis!.factionId];
  const factionB = b.factions[b.crisis!.factionId];
  assert.deepEqual(factionA, factionB);
  assert.equal(factionA.home, factionB.home);
  const homeA = a.stars.find((star) => star.id === factionA.home)!;
  const homeB = b.stars.find((star) => star.id === factionB.home)!;
  assert.deepEqual(homeA.facilities, homeB.facilities);
  assert.equal(homeA.population, homeB.population);
  assert.deepEqual(
    a.events.map((event) => event.message),
    b.events.map((event) => event.message),
  );
});

function destroyAllUnclaimedPrimaries(sim: Simulation, keep: Set<string>) {
  for (const star of sim.stars) {
    if (star.id.startsWith("survey-") || keep.has(star.id)) continue;
    if (star.owner < 0) {
      star.destroyed = true;
      star.owner = -1;
    }
  }
}

test("with no unclaimed stars, the crisis tears a non-capital world from a multi-system empire and never takes a last world", () => {
  const sim = createSimulation(7);
  sim.year = 3000;
  sim.era = eraOf(sim).index;
  sim.nextAutonomy = 3000;
  sim.nextWarReview = 1e9;
  sim.nextSeasonYear = 1e9;
  assert.ok(intervene(sim, sim.stars[2].id, "seed").ok);
  const rival = sim.factions[1];
  const rivalHome = sim.stars.find((star) => star.id === rival.home)!;
  // Faction 0 owns Sol + a second (non-capital) system; destroy every other
  // unclaimed primary. The rival owns only its single home world.
  const secondStar = sim.stars[3];
  secondStar.owner = 0;
  destroyAllUnclaimedPrimaries(sim, new Set(["sol", rivalHome.id, secondStar.id]));
  assert.equal(
    sim.stars.some(
      (star) =>
        !star.destroyed && star.owner < 0 && !star.id.startsWith("survey-"),
    ),
    false,
  );
  sim.crisis = {
    factionId: -1,
    kind: "The Hollow Tide",
    startedYear: 2990,
    warned: 2,
    active: false,
  };
  const producedBefore = { ...sim.ledger.produced };

  reviewViaTick(sim);

  assert.equal(sim.crisis.active, true);
  const faction = sim.factions[sim.crisis.factionId];
  assert.equal(faction.name, "The Hollow Tide");
  // Took the multi-system empire's non-capital rim system.
  assert.equal(faction.home, secondStar.id);
  assert.equal(secondStar.owner, faction.id);
  // The one-system rival keeps its only world; Terran Union keeps Sol.
  assert.equal(rivalHome.owner, rival.id);
  assert.equal(sim.stars.find((star) => star.id === "sol")!.owner, 0);
  assert.equal(faction.home === rivalHome.id, false);
  // Both empires still hold worlds and are at war with the crisis.
  for (const other of [sim.factions[0], rival]) {
    const relation = sim.relations.find(
      (r) => r.factions.includes(faction.id) && r.factions.includes(other.id),
    )!;
    assert.equal(relation.status, "war", `at war with ${other.name}`);
  }
  // Fresh facilities on the taken world, stocked and ledgered.
  assert.deepEqual(
    secondStar.facilities.map((facility) => facility.kind),
    ["mine", "refinery", "farm", "port", "lab"],
  );
  for (const facility of secondStar.facilities) {
    assert.equal(facility.worldIndex, preferredWorld(secondStar, facility.kind));
  }
  const port = secondStar.facilities.find((facility) => facility.kind === "port")!;
  assert.equal(port.inventory.metal, 5000);
  assert.equal(port.inventory.fuel, 2000);
  assert.equal(port.inventory.food, 3000);
  assert.ok(sim.ledger.produced.metal - producedBefore.metal >= 5000);
  // Exactly one theft log with "erupts from"; the foundation spawn log stays.
  const theftLogs = sim.events.filter(
    (event) => event.type === "crisis" && event.message.includes("erupts from"),
  );
  assert.equal(theftLogs.length, 1);
  assert.equal(
    theftLogs[0].message,
    `The Hollow Tide erupts from ${secondStar.name}, tearing the world from Terran Union.`,
  );
  assert.equal(theftLogs[0].starId, secondStar.id);
  assert.equal(theftLogs[0].phenomenon, "settlement");
  assert.ok(
    eventWith(
      sim,
      `The Hollow Tide emerged from the dark at ${secondStar.name}.`,
    ),
  );
  assertMaterials(sim);
});

test("stolen path prefers a non-capital world and keeps its existing facilities", () => {
  const sim = createSimulation(7);
  sim.year = 3000;
  sim.era = eraOf(sim).index;
  sim.nextAutonomy = 3000;
  sim.nextWarReview = 1e9;
  sim.nextSeasonYear = 1e9;
  assert.ok(intervene(sim, sim.stars[2].id, "seed").ok);
  assert.ok(intervene(sim, sim.stars[4].id, "seed").ok);
  const second = sim.factions[1];
  const landless = sim.factions[2];
  const seededSecond = sim.stars[4];
  // Hand faction 2's seeded world to faction 1: faction 1 now owns its capital
  // (stars[2], with facilities) plus a non-capital seeded world (stars[4]).
  seededSecond.owner = second.id;
  assert.equal(landless.id, 2);
  const home = sim.stars.find((star) => star.id === second.home)!;
  destroyAllUnclaimedPrimaries(sim, new Set(["sol", home.id, seededSecond.id]));
  const facilityIdsBefore = seededSecond.facilities.map(
    (facility) => facility.id,
  );
  sim.crisis = {
    factionId: -1,
    kind: "The Devouring Swarm",
    startedYear: 2990,
    warned: 2,
    active: false,
  };

  reviewViaTick(sim);

  assert.equal(sim.crisis.active, true);
  const crisisFaction = sim.factions[sim.crisis.factionId];
  // Only faction 1 has >= 2 systems; its non-capital world is taken, not its home.
  assert.equal(crisisFaction.home, seededSecond.id);
  assert.equal(seededSecond.owner, crisisFaction.id);
  assert.equal(home.owner, second.id);
  // Existing developed facilities are kept, not duplicated; the port is topped up.
  assert.deepEqual(
    seededSecond.facilities.map((facility) => facility.id),
    facilityIdsBefore,
  );
  assert.deepEqual(
    seededSecond.facilities.map((facility) => facility.kind),
    ["mine", "refinery", "farm", "port", "lab"],
  );
  const port = seededSecond.facilities.find(
    (facility) => facility.kind === "port",
  )!;
  assert.equal(port.inventory.metal, 5000);
  assert.equal(port.inventory.fuel, 2000);
  assert.equal(port.inventory.food, 3000);
  assert.ok(
    eventWith(
      sim,
      `The Devouring Swarm erupts from ${seededSecond.name}, tearing the world from ${second.name}.`,
    ),
  );
  // Faction 0 and faction 1 hold worlds (war); the landless empire is ignored.
  for (const other of sim.factions) {
    if (other.id === crisisFaction.id) continue;
    const relation = sim.relations.find(
      (r) => r.factions.includes(crisisFaction.id) && r.factions.includes(other.id),
    )!;
    assert.equal(
      relation.status,
      (other.id === 0 || other.id === second.id) ? "war" : "neutral",
      `relation with ${other.name}`,
    );
  }
  assertMaterials(sim);
});

test("with no safe world the spawn waits silently without repeating the warning or taking a last world", () => {
  const sim = createSimulation(7);
  sim.year = 3000;
  sim.era = eraOf(sim).index;
  sim.nextWarReview = 1e9;
  sim.nextSeasonYear = 1e9;
  assert.ok(intervene(sim, sim.stars[2].id, "seed").ok);
  const rival = sim.factions[1];
  const rivalHome = sim.stars.find((star) => star.id === rival.home)!;
  destroyAllUnclaimedPrimaries(sim, new Set(["sol", rivalHome.id]));
  sim.crisis = {
    factionId: -1,
    kind: "The Iron Choir",
    startedYear: 2990,
    warned: 2,
    active: false,
  };

  // Final warning is spoken, but no empire has >= 2 systems: spawn waits.
  reviewViaTick(sim);
  assert.equal(sim.crisis.warned, 3);
  assert.equal(sim.crisis.active, false);
  assert.equal(sim.factions.length, 2);
  assert.equal(sim.stars[0].owner, 0);
  assert.equal(rivalHome.owner, rival.id);
  assert.equal(
    sim.events.filter((event) => event.message === "The Iron Choir is coming.")
      .length,
    1,
  );
  const eventsAfterWarning = sim.events.length;

  // Next review retries silently: no repeated warning line, still no theft.
  reviewViaTick(sim);
  assert.equal(sim.events.length, eventsAfterWarning);
  assert.equal(sim.crisis.warned, 3);
  assert.equal(sim.crisis.active, false);
  assert.equal(sim.factions.length, 2);
  assert.equal(sim.stars[0].owner, 0);
  assert.equal(rivalHome.owner, rival.id);

  // Once the rival owns a second system, the next review spawns silently on
  // its non-capital world; the warning line is still not repeated.
  const secondStar = sim.stars[1];
  secondStar.destroyed = false;
  secondStar.owner = rival.id;
  reviewViaTick(sim);
  assert.equal(sim.crisis.active, true);
  const crisisFaction = sim.factions[sim.crisis.factionId];
  assert.equal(crisisFaction.home, secondStar.id);
  assert.equal(secondStar.owner, crisisFaction.id);
  assert.equal(rivalHome.owner, rival.id);
  assert.equal(
    sim.events.filter((event) => event.message === "The Iron Choir is coming.")
      .length,
    1,
  );
});

test("unclaimed survey stars are used only when no other world can be taken", () => {
  const sim = createSimulation(7);
  sim.year = 3000;
  sim.era = eraOf(sim).index;
  sim.nextAutonomy = 3000;
  sim.nextWarReview = 1e9;
  sim.nextSeasonYear = 1e9;
  assert.ok(intervene(sim, sim.stars[2].id, "seed").ok);
  const rival = sim.factions[1];
  const rivalHome = sim.stars.find((star) => star.id === rival.home)!;
  destroyAllUnclaimedPrimaries(sim, new Set(["sol", rivalHome.id]));
  const sol = sim.stars[0];
  const surveyStar = surveySystem(sim, {
    id: "survey-rim-test",
    name: "Far Rim Survey",
    x: sol.x + 400,
    y: sol.y,
    type: "K-type orange dwarf",
    planets: 2,
    richness: 1,
    habitability: 0.5,
  });
  assert.equal(surveyStar.owner, -1);
  sim.crisis = {
    factionId: -1,
    kind: "The Hollow Tide",
    startedYear: 2990,
    warned: 2,
    active: false,
  };

  reviewViaTick(sim);

  assert.equal(sim.crisis.active, true);
  const crisisFaction = sim.factions[sim.crisis.factionId];
  assert.equal(crisisFaction.home, surveyStar.id);
  assert.equal(surveyStar.owner, crisisFaction.id);
  assert.equal(rivalHome.owner, rival.id);
  assert.equal(
    sim.events.some((event) => event.message.includes("erupts from")),
    false,
    "survey fallback is not the theft path",
  );
  assert.ok(
    eventWith(
      sim,
      `The Hollow Tide emerged from the dark at ${surveyStar.name}.`,
    ),
  );
  assert.deepEqual(
    surveyStar.facilities.map((facility) => facility.kind),
    ["mine", "refinery", "farm", "port", "lab"],
  );
  assertMaterials(sim);
});

// ---------------------------------------------------------------------------
// Endgame crisis: defeat
// ---------------------------------------------------------------------------

test("a crisis with no worlds left is marked defeated and stays in the record", () => {
  const sim = createSimulation(7);
  const api = fakeApi();
  sim.year = 3010;
  sim.era = eraOf(sim).index; // already in the Age of Iron: no era log noise
  sim.nextSeasonYear = 9999;
  assert.ok(intervene(sim, sim.stars[4].id, "seed").ok);
  const crisisFaction = sim.factions[1];
  const home = sim.stars.find((star) => star.id === crisisFaction.home)!;
  sim.crisis = {
    factionId: crisisFaction.id,
    kind: "The Iron Choir",
    startedYear: 3000,
    warned: 3,
    active: true,
  };

  // Still holding a world: stays active, nothing logged.
  const rngBefore = sim.rng;
  const eventsBefore = sim.events.length;
  reviewCrisis(sim, api);
  assert.equal(sim.crisis.active, true);
  assert.equal(sim.crisis.defeatedYear, undefined);
  assert.equal(sim.events.length, eventsBefore);
  assert.equal(sim.rng, rngBefore);

  // Losing its last world ends the crisis.
  home.owner = -1;
  reviewCrisis(sim, api);
  assert.equal(sim.crisis.active, false);
  assert.equal(sim.crisis.defeatedYear, 3010);
  assert.equal(sim.crisis.factionId, crisisFaction.id);
  assert.equal(sim.crisis.kind, "The Iron Choir");
  const log = eventWith(
    sim,
    `${crisisFaction.name} has been broken; the galaxy endures.`,
  );
  assert.ok(log, "defeat logged");
  assert.equal(log!.type, "crisis");
  assert.equal(sim.events.length, eventsBefore + 1);
  assert.equal(sim.rng, rngBefore);

  // Later reviews keep the record and do not re-log or respawn.
  const count = sim.events.length;
  sim.year = 3050;
  reviewCrisis(sim, api);
  assert.equal(sim.events.length, count);
  assert.equal(sim.crisis.active, false);
  assert.equal(sim.crisis.defeatedYear, 3010);
  assert.equal(crisisOf(sim)?.factionId, crisisFaction.id);
});

test("save and load roundtrip preserves a warning-phase crisis record", () => {
  const sim = createSimulation(7);
  sim.year = 2620;
  sim.crisis = {
    factionId: -1,
    kind: "The Hollow Tide",
    startedYear: 2620,
    warned: 2,
    active: false,
  };
  const loaded = loadSimulation(saveSimulation(sim));
  assert.ok(loaded);
  assert.deepEqual(loaded.crisis, sim.crisis);
  assert.equal(loaded.crisis!.factionId, -1);
  assert.equal(loaded.crisis!.active, false);
  assert.equal(loaded.crisis!.warned, 2);
  assert.equal(loaded.crisis!.kind, "The Hollow Tide");
  assert.equal(loaded.crisis!.startedYear, 2620);
});

test("crisis spawn is invariant to tick chunking and refreshes newly founded worlds", () => {
  const base = createSimulation(7);
  base.year = 3000;
  base.era = eraOf(base).index;
  base.nextAutonomy = 3000;
  base.nextWarReview = 1e9;
  base.nextSeasonYear = 1e9;
  base.crisis = {
    factionId: -1,
    kind: "The Hollow Tide",
    startedYear: 3000,
    warned: 2,
    active: false,
  };
  const a = JSON.parse(JSON.stringify(base)) as Simulation;
  const b = JSON.parse(JSON.stringify(base)) as Simulation;

  tick(a, 2, { autoPropulsion: true });
  for (let i = 0; i < 20; i++) tick(b, 0.1, { autoPropulsion: true });

  assert.equal(a.remainder, b.remainder);
  assert.deepEqual(a, b);
  assert.ok(a.crisis?.active, "the crisis spawned during the run");
  const crisisStar = a.stars.find(
    (star) => star.owner === a.crisis!.factionId,
  );
  assert.equal(crisisStar?.id, a.factions[a.crisis!.factionId]!.home);
  assert.notEqual(
    crisisStar!.population,
    400,
    "the newly founded crisis home (spawn pop 400) was simulated in the same tick after autonomy",
  );
});
