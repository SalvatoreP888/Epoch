import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "./sim";
import type { Faction, Simulation, SimEvent } from "./sim";
import type { FactionRelation } from "./diplomacy";
import type { Leader, LeaderMods, SimApi } from "./simApi";
import {
  currentLeaders,
  initLeaders,
  leaderModsOf,
  leaderOf,
  onLeaderBattle,
  onLeaderCapture,
  refreshLeaderMods,
  reviewLeaders,
} from "./leaders";
import { reviewEvents } from "./events";

const EXPECTED_TRAIT_MODS: Record<string, LeaderMods> = {
  Bold: { aggression: 1.18, garrisonCap: 1, shipStrength: 1.02 },
  Cautious: { aggression: 0.88, garrisonCap: 1.05, shipStrength: 1 },
  Cruel: { aggression: 1.05, garrisonCap: 1.05, shipStrength: 1 },
  Just: { aggression: 1, garrisonCap: 1.1, shipStrength: 1 },
  Ambitious: { aggression: 1.08, garrisonCap: 1, shipStrength: 1.06 },
  Paranoid: { aggression: 0.95, garrisonCap: 1.08, shipStrength: 1 },
  Charismatic: { aggression: 1.02, garrisonCap: 1.06, shipStrength: 1.03 },
  Reckless: { aggression: 1.25, garrisonCap: 0.95, shipStrength: 1.03 },
  Scholar: { aggression: 0.97, garrisonCap: 1.03, shipStrength: 0.97 },
  Zealot: { aggression: 1.15, garrisonCap: 1.03, shipStrength: 1 },
};

const NEUTRAL_MODS: LeaderMods = { aggression: 1, garrisonCap: 1, shipStrength: 1 };

interface LogRecord {
  type: string;
  message: string;
  year: number;
}

function makeApi(sim: Simulation): { api: SimApi; logs: LogRecord[] } {
  const logs: LogRecord[] = [];
  const api: SimApi = {
    log(s, type, message, starId, phenomenon) {
      logs.push({ type, message, year: s.year });
      const event: SimEvent = {
        id: s.nextId++,
        year: s.year,
        type,
        message,
        ...(starId ? { starId } : {}),
        ...(phenomenon ? { phenomenon } : {}),
      };
      s.events.unshift(event);
      if (s.events.length > 120) s.events.length = 120;
      return event;
    },
    changeRelation() {
      throw new Error("unexpected changeRelation");
    },
    ports() {
      return new Map();
    },
    relationFor(s, a, b) {
      return s.relations.find(
        (relation) =>
          (relation.factions[0] === a && relation.factions[1] === b) ||
          (relation.factions[0] === b && relation.factions[1] === a),
      );
    },
    foundFaction() {
      throw new Error("unexpected foundFaction");
    },
    rnd() {
      return 0.5;
    },
  };
  return { api, logs };
}

function addFaction(
  sim: Simulation,
  overrides: Pick<Faction, "id" | "name"> & Partial<Faction>,
): Faction {
  const faction: Faction = {
    id: overrides.id,
    name: overrides.name,
    color: "#9fb6d8",
    description: "Test civilization",
    home: "sol",
    disposition: "Scientific",
    militarization: 0.15,
    lineage: "alien",
    ...overrides,
  };
  sim.factions[faction.id] = faction;
  return faction;
}

function linkRelation(
  sim: Simulation,
  a: number,
  b: number,
  patch: Partial<FactionRelation> = {},
): FactionRelation {
  const relation: FactionRelation = {
    factions: [a, b],
    status: "neutral",
    sinceYear: sim.year,
    pressure: 0,
    grievance: 0,
    stalemateReviews: 0,
    exchanges: 0,
    battles: 0,
    quietReviews: 0,
    ...patch,
  };
  sim.relations.push(relation);
  return relation;
}

test("initLeaders is deterministic, derives ruler mods, and consumes no RNG", () => {
  const a = createSimulation(42);
  const b = createSimulation(42);
  const ra = leaderOf(a, 0);
  const rb = leaderOf(b, 0);
  assert.ok(ra && rb);
  assert.deepEqual(ra, rb);
  assert.equal(ra.role, "ruler");
  assert.equal(ra.alive, true);
  assert.ok(ra.age >= 28 && ra.age <= 62);
  assert.ok(ra.stress >= 10 && ra.stress <= 25);
  assert.equal(ra.fame, 0);
  assert.deepEqual(ra.deeds, []);
  assert.ok(ra.ambition.length > 0);
  assert.ok(ra.name.split(" ").length >= 2);
  assert.deepEqual(currentLeaders(a, 0), [ra]);
  assert.equal(leaderModsOf(a, 0).aggression, EXPECTED_TRAIT_MODS[ra.trait].aggression);
  assert.deepEqual(leaderModsOf(a, 0), EXPECTED_TRAIT_MODS[ra.trait]);
  assert.deepEqual(a.factions[0].leaderMods, EXPECTED_TRAIT_MODS[ra.trait]);

  // Re-initialising a stripped fixture yields the same ruler and never moves sim.rng.
  const sim = createSimulation(9);
  const fresh = createSimulation(9);
  const rngBefore = sim.rng;
  sim.leaders = [];
  delete sim.factions[0].leaderMods;
  initLeaders(sim, sim.factions[0]);
  assert.equal(sim.rng, rngBefore);
  assert.deepEqual(leaderOf(sim, 0), leaderOf(fresh, 0));
  const { api } = makeApi(sim);
  sim.year = 2212;
  reviewLeaders(sim, api);
  assert.equal(sim.rng, rngBefore);

  // Calling initLeaders again for a faction that already has a ruler is idempotent.
  const countBefore = sim.leaders.length;
  initLeaders(sim, sim.factions[0]);
  assert.equal(sim.leaders.length, countBefore);
});

test("ruler trait maps to leaderMods within 0.8..1.3 and unknown traits are neutral", () => {
  const sim = createSimulation(5);
  const ruler = leaderOf(sim, 0)!;
  for (const [trait, expected] of Object.entries(EXPECTED_TRAIT_MODS)) {
    ruler.trait = trait;
    refreshLeaderMods(sim, sim.factions[0]);
    assert.deepEqual(leaderModsOf(sim, 0), expected);
    for (const value of Object.values(expected))
      assert.ok(value >= 0.8 && value <= 1.3);
  }
  ruler.trait = "Mystery";
  refreshLeaderMods(sim, sim.factions[0]);
  assert.deepEqual(leaderModsOf(sim, 0), NEUTRAL_MODS);
});

test("reviewLeaders ages leaders; a 90-year-old ruler dies and a successor takes the throne", () => {
  // Aging without death (year past the faction's founding year).
  const aging = createSimulation(3);
  aging.year = 2300;
  const agedRuler = leaderOf(aging, 0)!;
  agedRuler.age = 30;
  agedRuler.stress = 10;
  const { api: agingApi } = makeApi(aging);
  reviewLeaders(aging, agingApi);
  assert.equal(agedRuler.age, 42);
  assert.equal(agedRuler.alive, true);

  // Brute-force a deterministic seed where the 90-year-old ruler dies (p = 0.583).
  let found:
    | { sim: Simulation; dead: Leader; logs: LogRecord[] }
    | undefined;
  for (let seed = 1; seed <= 80 && !found; seed++) {
    const sim = createSimulation(seed);
    sim.year = 2300;
    const ruler = leaderOf(sim, 0)!;
    ruler.age = 78; // ages +12 to 90 in the review
    ruler.bornYear = sim.year - ruler.age;
    ruler.stress = 10;
    const { api, logs } = makeApi(sim);
    reviewLeaders(sim, api);
    if (!ruler.alive) found = { sim, dead: ruler, logs };
  }
  assert.ok(found, "expected a seed where the 90-year-old ruler dies naturally");
  const { sim, dead, logs } = found!;
  assert.equal(dead.cause, "natural causes");
  assert.equal(dead.deathYear, sim.year);
  const successor = leaderOf(sim, 0)!;
  assert.ok(successor);
  assert.notEqual(successor.id, dead.id);
  assert.equal(successor.role, "ruler");
  assert.equal(successor.alive, true);
  assert.ok(successor.age >= 25 && successor.age <= 55);
  assert.ok(successor.stress >= 10 && successor.stress <= 25);
  assert.ok(
    logs.some(
      (entry) =>
        entry.type === "leader" &&
        entry.message.includes(dead.name) &&
        entry.message.includes(successor.name) &&
        entry.message.includes("takes the throne"),
    ),
  );
  assert.deepEqual(leaderModsOf(sim, 0), EXPECTED_TRAIT_MODS[successor.trait]);
  assert.deepEqual(
    currentLeaders(sim, 0).map((leader) => leader.id),
    [successor.id],
  );
});

test("a ruler marked dead elsewhere triggers succession on the next review", () => {
  const sim = createSimulation(12);
  sim.year = 2300;
  const ruler = leaderOf(sim, 0)!;
  ruler.alive = false;
  ruler.cause = "assassinated";
  ruler.deathYear = sim.year;
  const { api, logs } = makeApi(sim);
  reviewLeaders(sim, api);
  assert.equal(ruler.alive, false);
  const successor = leaderOf(sim, 0)!;
  assert.ok(successor);
  assert.notEqual(successor.id, ruler.id);
  assert.equal(successor.alive, true);
  const obit = logs.find(
    (entry) => entry.type === "leader" && entry.message.includes(ruler.name),
  );
  assert.ok(obit);
  assert.match(obit!.message, /assassinated/);
  assert.ok(obit!.message.includes(successor.name));
  assert.ok(obit!.message.includes("takes the throne"));
  assert.deepEqual(leaderModsOf(sim, 0), EXPECTED_TRAIT_MODS[successor.trait]);

  // A following review must not re-run succession for the same dead ruler.
  successor.age = 25;
  successor.stress = 10;
  const logsBefore = logs.length;
  reviewLeaders(sim, api);
  assert.equal(leaderOf(sim, 0)!.id, successor.id);
  assert.equal(
    logs
      .slice(logsBefore)
      .filter((entry) => entry.message.includes("takes the throne")).length,
    0,
  );
});

test("ruler stress break fires at stress >= 70 across all four branches", () => {
  // Stress 60 stays below the break threshold and produces no leader event.
  const calmSim = createSimulation(4);
  const calmRuler = leaderOf(calmSim, 0)!;
  calmRuler.age = 30;
  calmRuler.stress = 60;
  const { api: calmApi, logs: calmLogs } = makeApi(calmSim);
  reviewLeaders(calmSim, calmApi);
  assert.equal(calmLogs.filter((entry) => entry.type === "leader").length, 0);
  assert.ok(calmRuler.stress < 70);

  // Stress 95 guarantees a roll against the break (> threshold after drift).
  const makeBreakFixture = (seed: number) => {
    const sim = createSimulation(seed);
    sim.year = 2300;
    const rival = addFaction(sim, {
      id: 1,
      name: "Korvath Directorate",
      disposition: "Scientific",
      militarization: 0.15,
    });
    initLeaders(sim, rival);
    const relation = linkRelation(sim, 0, 1, { status: "neutral" });
    const ruler = leaderOf(sim, 0)!;
    ruler.age = 30;
    ruler.stress = 95;
    const { api, logs } = makeApi(sim);
    reviewLeaders(sim, api);
    return { sim, relation, ruler, logs };
  };

  const seen = new Set<string>();
  for (let seed = 1; seed <= 160 && seen.size < 4; seed++) {
    const { sim, relation, ruler, logs } = makeBreakFixture(seed);
    const breakLog = logs.find(
      (entry) =>
        entry.type === "leader" &&
        entry.message.includes(ruler.name) &&
        /purge|abdicated after a breakdown|pilgrimage|war of redemption/.test(
          entry.message,
        ),
    );
    assert.ok(breakLog, `seed ${seed}: expected a stress-break event`);
    const message = breakLog!.message;
    if (message.includes("purge")) {
      seen.add("purge");
      assert.equal(ruler.alive, true);
      assert.equal(ruler.stress, 25);
      assert.ok(sim.factions[0].militarization > 0.3 + 1e-9);
    } else if (message.includes("abdicated after a breakdown")) {
      seen.add("abdication");
      assert.equal(ruler.alive, false);
      assert.equal(ruler.cause, "abdicated after a breakdown");
      assert.equal(ruler.deathYear, sim.year);
      const successor = leaderOf(sim, 0)!;
      assert.ok(successor && successor.id !== ruler.id && successor.alive);
      assert.ok(successor.stress < 70);
      assert.ok(message.includes(successor.name));
      assert.deepEqual(leaderModsOf(sim, 0), EXPECTED_TRAIT_MODS[successor.trait]);
    } else if (message.includes("pilgrimage")) {
      seen.add("pilgrimage");
      assert.equal(ruler.alive, true);
      assert.equal(ruler.stress, 15);
      assert.equal(ruler.fame, 2);
    } else {
      seen.add("redemption");
      assert.equal(ruler.alive, true);
      assert.equal(ruler.stress, 35);
      assert.equal(relation.grievance, 15);
      assert.equal(relation.pressure, 3);
      assert.ok(message.includes("Korvath Directorate"));
    }
  }
  assert.equal(seen.size, 4, `expected all four break branches, saw ${[...seen].join(", ")}`);
});

test("battle and capture hooks adjust fame, stress and admiral/ruler deeds", () => {
  const sim = createSimulation(21);
  const rival = addFaction(sim, {
    id: 1,
    name: "Korvath Directorate",
    disposition: "Militarist",
    militarization: 0.5,
  });
  sim.stars[1].owner = rival.id;
  initLeaders(sim, rival);
  const { api } = makeApi(sim);
  sim.year = 2212;
  reviewLeaders(sim, api);

  const terranRuler = leaderOf(sim, 0)!;
  const rivalRuler = leaderOf(sim, 1)!;
  const admiral = leaderOf(sim, 1, "admiral");
  assert.ok(terranRuler && rivalRuler);
  assert.ok(admiral, "Militarist faction should raise an admiral on review");
  const star = sim.stars[0];

  terranRuler.stress = 20;
  rivalRuler.stress = 20;
  admiral!.stress = 20;
  terranRuler.fame = 0;
  rivalRuler.fame = 0;
  admiral!.fame = 0;
  admiral!.deeds = [];

  // Rival attacker wins a battle.
  onLeaderBattle(sim, 1, 0, "attacker", star.id);
  assert.equal(rivalRuler.fame, 3);
  assert.equal(admiral!.fame, 3);
  assert.equal(rivalRuler.stress, 18);
  assert.equal(admiral!.stress, 18);
  assert.deepEqual(admiral!.deeds, [
    `Victory at ${star.name} — Year ${sim.year}`,
  ]);
  assert.equal(terranRuler.fame, 0);
  assert.equal(terranRuler.stress, 24);
  assert.deepEqual(terranRuler.deeds, []);

  // Terran defender wins the next battle: rival admiral is only bruised.
  onLeaderBattle(sim, 1, 0, "defender", star.id);
  assert.equal(terranRuler.fame, 3);
  assert.equal(terranRuler.stress, 22);
  assert.deepEqual(terranRuler.deeds, []);
  assert.equal(rivalRuler.fame, 3);
  assert.equal(admiral!.fame, 3);
  assert.equal(rivalRuler.stress, 22);
  assert.equal(admiral!.stress, 22);
  assert.equal(admiral!.deeds.length, 1);

  // Rival captures the star.
  const rivalLeaders = currentLeaders(sim, 1);
  const before = new Map(
    rivalLeaders.map((leader) => [
      leader.id,
      { fame: leader.fame, stress: leader.stress, deeds: leader.deeds.length },
    ]),
  );
  const terranFame = terranRuler.fame;
  const terranStress = terranRuler.stress;
  onLeaderCapture(sim, 1, 0, star.id);
  for (const leader of rivalLeaders) {
    const prior = before.get(leader.id)!;
    assert.equal(leader.fame, prior.fame + 6);
    assert.equal(leader.stress, Math.max(0, prior.stress - 3));
    assert.equal(leader.deeds.length, prior.deeds + 1);
    assert.equal(
      leader.deeds[leader.deeds.length - 1],
      `Seized ${star.name} — Year ${sim.year}`,
    );
  }
  assert.equal(terranRuler.fame, terranFame);
  assert.equal(terranRuler.stress, Math.min(100, terranStress + 10));

  // Stress clamps at 100 for a losing ruler.
  terranRuler.stress = 99;
  onLeaderBattle(sim, 1, 0, "attacker", star.id);
  assert.equal(terranRuler.stress, 100);
});

test("ongoing orbital battles give no fame or deeds and only small stress to both sides", () => {
  const sim = createSimulation(22);
  const rival = addFaction(sim, {
    id: 1,
    name: "Korvath Directorate",
    disposition: "Militarist",
    militarization: 0.5,
  });
  sim.stars[1].owner = rival.id;
  initLeaders(sim, rival);
  const { api } = makeApi(sim);
  sim.year = 2212;
  reviewLeaders(sim, api);
  const terranRuler = leaderOf(sim, 0)!;
  const rivalRuler = leaderOf(sim, 1)!;
  const admiral = leaderOf(sim, 1, "admiral");
  assert.ok(terranRuler && rivalRuler && admiral);

  for (const leader of currentLeaders(sim, 0).concat(currentLeaders(sim, 1))) {
    leader.fame = 0;
    leader.deeds = [];
    leader.stress = 20;
  }
  onLeaderBattle(sim, 1, 0, "ongoing", sim.stars[0].id);
  for (const leader of currentLeaders(sim, 0).concat(currentLeaders(sim, 1))) {
    assert.equal(leader.fame, 0, "no fame from an inconclusive skirmish");
    assert.deepEqual(leader.deeds, [], "no deeds from an inconclusive skirmish");
    assert.equal(leader.stress, 22, "both sides gain +2 stress");
  }
});

test("Militarist factions raise admirals over reviews, stay capped at 3 alive and consume no RNG", () => {
  const sim = createSimulation(33);
  const rival = addFaction(sim, {
    id: 1,
    name: "Korvath Directorate",
    disposition: "Militarist",
    militarization: 0.5,
  });
  sim.stars[1].owner = rival.id;
  initLeaders(sim, rival);
  const rivalRuler = leaderOf(sim, 1)!;
  const { api } = makeApi(sim);
  const rngBefore = sim.rng;
  assert.equal(leaderOf(sim, 1, "admiral"), undefined);
  assert.equal(currentLeaders(sim, 1).length, 1);

  for (let review = 0; review < 10; review++) {
    sim.year += 12;
    reviewLeaders(sim, api);
    const living = currentLeaders(sim, 1);
    assert.ok(living.length >= 1 && living.length <= 3);
    assert.ok(leaderOf(sim, 1, "ruler"));
    assert.equal(living[0].role, "ruler");
  }
  const admiral = leaderOf(sim, 1, "admiral");
  assert.ok(admiral, "expected at least one admiral after repeated reviews");
  const ordered = currentLeaders(sim, 1);
  const admiralIds = ordered
    .filter((leader) => leader.role === "admiral")
    .map((leader) => leader.id);
  assert.deepEqual(admiralIds, [...admiralIds].sort((x, y) => x - y));
  const names = ordered.map((leader) => leader.name);
  assert.equal(new Set(names).size, names.length);
  // A peaceful non-Militarist empire does not raise admirals.
  assert.ok(currentLeaders(sim, 0).every((leader) => leader.role === "ruler"));
  // The original ruler eventually died or survived, but someone rules.
  assert.notEqual(rivalRuler.id, 0);
  assert.equal(sim.rng, rngBefore);
});

test("dead leaders are pruned to the three most recent per faction", () => {
  const sim = createSimulation(51);
  const rival = addFaction(sim, {
    id: 1,
    name: "Korvath Directorate",
    disposition: "Militarist",
    militarization: 0.5,
  });
  sim.stars[1].owner = rival.id;
  initLeaders(sim, rival);
  const { api } = makeApi(sim);

  // Keep every living leader young and calm so the review creates no new deaths.
  for (const leader of sim.leaders) {
    leader.age = 20;
    leader.stress = 10;
  }
  const manualIds: number[] = [];
  for (let i = 0; i < 6; i++) {
    const id = 9000 + i;
    manualIds.push(id);
    sim.leaders.push({
      id,
      factionId: 1,
      name: `Old Dead ${i}`,
      role: "admiral",
      trait: "Bold",
      ambition: "Win the next war",
      stress: 0,
      age: 80,
      bornYear: sim.year - 160,
      fame: 0,
      deeds: [],
      alive: false,
      deathYear: sim.year + 10 + i,
      cause: "test",
    });
  }
  reviewLeaders(sim, api);
  const dead = sim.leaders
    .filter((leader) => leader.factionId === 1 && !leader.alive)
    .map((leader) => leader.id)
    .sort((x, y) => x - y);
  assert.deepEqual(dead, manualIds.slice(-3));
  for (const faction of sim.factions) {
    const deadForFaction = sim.leaders.filter(
      (leader) => leader.factionId === faction.id && !leader.alive,
    );
    assert.ok(deadForFaction.length <= 3);
  }
});

test("reviewEvents assassination is followed by same-review succession and leaderMods refresh", () => {
  let verified = false;
  for (let seed = 1; seed <= 1200 && !verified; seed++) {
    const sim = createSimulation(seed);
    const rival = addFaction(sim, {
      id: 1,
      name: "Korvath Directorate",
      disposition: "Cooperative",
      militarization: 0.15,
    });
    sim.stars[1].owner = rival.id;
    initLeaders(sim, rival);
    sim.year = 2300;
    linkRelation(sim, 0, 1, { status: "war", sinceYear: sim.year });
    const { api, logs } = makeApi(sim);
    reviewEvents(sim, api);
    const assassination = logs.find((entry) =>
      /'s ruler .+ was assassinated by agents of /.test(entry.message),
    );
    if (!assassination) continue;
    const match =
      /^(.+?)'s ruler (.+?) was assassinated by agents of (.+?)\.$/.exec(
        assassination.message,
      );
    if (!match) continue;
    const target = sim.factions.find((faction) => faction.name === match[1]);
    if (!target) continue;
    const deadRuler = sim.leaders.find(
      (leader) =>
        leader.factionId === target.id &&
        leader.role === "ruler" &&
        leader.name === match[2] &&
        !leader.alive,
    );
    assert.ok(deadRuler, "assassination marks the target ruler dead");
    assert.notEqual(deadRuler!.trait, undefined);
    // Pair the same review ordering used by autonomy: events then leaders.
    reviewLeaders(sim, api);
    const successor = leaderOf(sim, target.id, "ruler");
    assert.ok(successor, "successor takes the throne in the same review");
    assert.equal(successor!.alive, true);
    assert.notEqual(successor!.id, deadRuler!.id);
    assert.deepEqual(
      target.leaderMods,
      EXPECTED_TRAIT_MODS[successor!.trait],
      "leaderMods matches the new ruler's trait, not the dead ruler's",
    );
    assert.ok(
      logs.some(
        (entry) =>
          entry.type === "leader" &&
          entry.message.includes(deadRuler!.name) &&
          entry.message.includes(successor!.name) &&
          entry.message.includes("takes the throne"),
      ),
      "succession obituary logged during reviewLeaders",
    );
    verified = true;
  }
  assert.ok(verified, "expected a seed where reviewEvents assassinates a ruler");
});

test("extinct factions keep their rulers frozen with no aging, obituaries or admirals", () => {
  const sim = createSimulation(77);
  const rival = addFaction(sim, {
    id: 1,
    name: "Ashen Remnant",
    home: sim.stars[1].id,
    disposition: "Militarist",
    militarization: 0.8,
  });
  initLeaders(sim, rival);
  const ruler = leaderOf(sim, 1)!;
  ruler.age = 50;
  ruler.stress = 95;
  const { api, logs } = makeApi(sim);
  const rngBefore = sim.rng;

  reviewLeaders(sim, api);
  assert.equal(ruler.age, 50, "extinct faction ruler is not aged");
  assert.equal(ruler.stress, 95, "extinct faction ruler does not drift or break");
  assert.equal(ruler.alive, true);
  assert.equal(leaderOf(sim, 1, "admiral"), undefined);
  assert.equal(
    logs.some((entry) => entry.message.includes(ruler.name)),
    false,
    "no leader events for extinct factions",
  );

  // Even a dead ruler of an extinct faction gets no succession obituary.
  ruler.alive = false;
  ruler.cause = "assassinated";
  ruler.deathYear = sim.year;
  const factionLeadersBefore = sim.leaders.filter(
    (leader) => leader.factionId === 1,
  ).length;
  const rivalLogsBefore = logs.filter((entry) =>
    entry.message.includes("Ashen Remnant"),
  ).length;
  reviewLeaders(sim, api);
  assert.equal(leaderOf(sim, 1), undefined);
  assert.equal(
    sim.leaders.filter((leader) => leader.factionId === 1).length,
    factionLeadersBefore,
  );
  assert.equal(
    logs.filter((entry) => entry.message.includes("Ashen Remnant")).length,
    rivalLogsBefore,
  );
  assert.equal(sim.rng, rngBefore);
});

test("factions founded in the current review year are not aged until a later review", () => {
  const sim = createSimulation(81);
  sim.year = 2400;
  const founded = addFaction(sim, {
    id: 1,
    name: "Vega Free State",
    home: sim.stars[1].id,
    disposition: "Cooperative",
    militarization: 0.15,
  });
  sim.stars[1].owner = founded.id;
  founded.founding = {
    event: {
      id: sim.nextId++,
      year: sim.year,
      type: "founding",
      message: "Vega rose in revolt and founded the Vega Free State.",
      starId: sim.stars[1].id,
    },
  };
  initLeaders(sim, founded);
  const ruler = leaderOf(sim, 1)!;
  ruler.age = 30;
  ruler.stress = 10;
  const { api, logs } = makeApi(sim);

  reviewLeaders(sim, api);
  assert.equal(ruler.age, 30, "newly founded faction is not aged +12 immediately");
  assert.equal(ruler.stress, 10, "newly founded faction leader does not drift");
  assert.equal(leaderOf(sim, 1)!.id, ruler.id);
  assert.equal(
    logs.some((entry) => entry.message.includes(founded.name)),
    false,
  );

  sim.year += 12;
  reviewLeaders(sim, api);
  assert.equal(ruler.age, 42, "later review ages the faction normally");
});

test("reviewLeaders preserves the crisis leaderMods profile and skips extinct crisis aging", () => {
  const sim = createSimulation(91);
  const crisisFaction = addFaction(sim, {
    id: 1,
    name: "The Hollow Tide",
    home: sim.stars[1].id,
    disposition: "Militarist",
    militarization: 1,
    lineage: "alien",
    identity: {
      originId: "beyond-the-rim",
      origin: "Beyond the Rim",
      civics: ["Endless Hunger"],
      traits: ["Unknowable", "Relentless"],
      doctrine: "raider",
      techDeck: ["Void-Tech"],
    },
    leaderMods: { aggression: 1.2, garrisonCap: 1.2, shipStrength: 1.2 },
  });
  sim.stars[1].owner = crisisFaction.id;
  sim.crisis = {
    factionId: crisisFaction.id,
    kind: "The Hollow Tide",
    startedYear: sim.year,
    warned: 3,
    active: true,
  };
  initLeaders(sim, crisisFaction);
  const ruler = leaderOf(sim, 1)!;
  ruler.trait = "Cautious"; // trait mods would be 0.88 aggression if derived
  ruler.age = 30;
  ruler.stress = 10;
  const { api } = makeApi(sim);

  reviewLeaders(sim, api);
  assert.deepEqual(
    crisisFaction.leaderMods,
    { aggression: 1.2, garrisonCap: 1.2, shipStrength: 1.2 },
    "active crisis keeps its 1.2 leader profile despite ruler trait",
  );

  // A defeated/extinct crisis also stops aging and keeps its profile.
  sim.stars[1].owner = -1;
  const ageWhenExtinct = ruler.age;
  const modsWhenExtinct = { ...crisisFaction.leaderMods! };
  sim.year += 12;
  reviewLeaders(sim, api);
  assert.equal(ruler.age, ageWhenExtinct, "extinct crisis faction is not aged");
  assert.deepEqual(crisisFaction.leaderMods, modsWhenExtinct);
  assert.deepEqual(modsWhenExtinct, {
    aggression: 1.2,
    garrisonCap: 1.2,
    shipStrength: 1.2,
  });
});
