import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation, type Faction, type Simulation } from "./sim";
import {
  CIVICS,
  DOCTRINES,
  DOCTRINE_MODIFIERS,
  HIVE_IDENTITY,
  HUMAN_ORIGINS,
  MACHINE_IDENTITY,
  MODIFIER_CLAMPS,
  ORIGINS,
  TECH_LEANINGS,
  TERRAN_IDENTITY,
  TERRAN_MODIFIERS,
  TRAITS,
  doctrineName,
  identityOf,
  initIdentity,
  modifiersForIdentity,
} from "./identity";
import type {
  DoctrineId,
  FactionIdentity,
  IdentityModifiers,
} from "./simApi";

const DOCTRINE_IDS: readonly DoctrineId[] = [
  "swarm",
  "elite",
  "fortress",
  "mercantile",
  "raider",
];

const MOD_KEYS: readonly (keyof IdentityModifiers)[] = [
  "mineOutput",
  "farmOutput",
  "growth",
  "shipStrength",
  "garrisonCap",
  "expansion",
  "aggression",
  "fortBuild",
  "fleetCap",
];

function alienFaction(id: number, overrides: Partial<Faction> = {}): Faction {
  return {
    id,
    name: `Alien Power ${id}`,
    color: "#ffffff",
    description: "synthetic test faction",
    home: `home-${id}`,
    disposition: "Cooperative",
    militarization: 0.2,
    lineage: "alien",
    ...overrides,
  };
}

function humanFaction(id: number, overrides: Partial<Faction> = {}): Faction {
  return {
    id,
    name: `Human Breakaway ${id}`,
    color: "#ffffff",
    description: "synthetic human test faction",
    home: `home-${id}`,
    disposition: "Cooperative",
    militarization: 0.2,
    lineage: "human",
    ...overrides,
  };
}

function shellSim(seed: number, factions: Faction[] = []): Simulation {
  return { seed, factions } as unknown as Simulation;
}

function sampleFactions(seed: number, count: number): Faction[] {
  const sim = shellSim(seed, []);
  const factions: Faction[] = [];
  for (let id = 1; id <= count; id++) {
    const faction = alienFaction(id);
    initIdentity(sim, faction);
    factions.push(faction);
  }
  return factions;
}

test("identity pools meet minimum sizes and have valid display data", () => {
  assert.ok(ORIGINS.length >= 8, "at least 8 alien origins");
  assert.ok(HUMAN_ORIGINS.length >= 3, "at least 3 human-descended origins");
  assert.ok(CIVICS.length >= 12, "at least 12 civics");
  assert.ok(TRAITS.length >= 12, "at least 12 traits");
  assert.ok(TECH_LEANINGS.length >= 6, "at least 6 tech leanings");

  const originIds = new Set<string>();
  const pools: [readonly (typeof ORIGINS)[number][], boolean][] = [
    [ORIGINS, false],
    [HUMAN_ORIGINS, true],
  ];
  for (const [pool, expectedHuman] of pools) {
    for (const origin of pool) {
      assert.ok(origin.id.length > 0 && origin.name.length > 0 && origin.blurb.length > 0);
      assert.equal(origin.human, expectedHuman, `${origin.name} human flag`);
      assert.ok(!originIds.has(origin.id), `duplicate origin id ${origin.id}`);
      originIds.add(origin.id);
      for (const doctrine of DOCTRINE_IDS) {
        assert.ok(
          Number.isFinite(origin.doctrineWeights[doctrine]) &&
            origin.doctrineWeights[doctrine] > 0,
          `${origin.name} needs a positive weight for ${doctrine}`,
        );
      }
      for (const bias of origin.traitBias) {
        assert.ok(
          TRAITS.some((trait) => trait.name === bias),
          `${origin.name} bias ${bias} is a real trait`,
        );
      }
    }
  }
  assert.ok(ORIGINS.every((origin) => !origin.human));
  assert.ok(HUMAN_ORIGINS.every((origin) => origin.human));

  const civicNames = new Set(CIVICS.map((civic) => civic.name));
  assert.equal(civicNames.size, CIVICS.length, "civic names are distinct");
  for (const civic of CIVICS) {
    assert.ok(civic.blurb.length > 0);
    assert.ok(Object.keys(civic.effects).length > 0);
  }

  const traitNames = new Set(TRAITS.map((trait) => trait.name));
  assert.equal(traitNames.size, TRAITS.length, "trait names are distinct");
  for (const trait of TRAITS) {
    assert.ok(trait.blurb.length > 0);
    assert.ok(Object.keys(trait.effects).length > 0);
    for (const excluded of trait.excludes ?? []) {
      assert.ok(traitNames.has(excluded), `${trait.name} excludes known ${excluded}`);
    }
  }

  const techNames = new Set(TECH_LEANINGS.map((tech) => tech.name));
  assert.equal(techNames.size, TECH_LEANINGS.length, "tech names are distinct");
  for (const tech of TECH_LEANINGS) {
    assert.ok(tech.blurb.length > 0);
    assert.ok(Object.keys(tech.effects).length > 0);
  }
});

test("DOCTRINES has all five doctrines with non-empty display fields", () => {
  for (const id of DOCTRINE_IDS) {
    const info = DOCTRINES[id];
    assert.ok(info, `doctrine ${id} exists`);
    for (const field of ["name", "blurb", "strength", "weakness", "signature"] as const) {
      assert.equal(typeof info[field], "string");
      assert.ok(info[field].trim().length > 0, `${id}.${field} is non-empty`);
    }
    assert.equal(doctrineName(id), info.name);
  }
  assert.equal(
    doctrineName("not-a-doctrine" as DoctrineId),
    "not-a-doctrine",
    "unknown doctrine ids fall back safely",
  );
});

test("doctrine baselines are exact for base values", () => {
  const neutral = (overrides: Partial<IdentityModifiers> = {}): IdentityModifiers => ({
    mineOutput: 1,
    farmOutput: 1,
    growth: 1,
    shipStrength: 1,
    garrisonCap: 1,
    expansion: 1,
    aggression: 1,
    fortBuild: 1,
    fleetCap: 1,
    ...overrides,
  });
  assert.deepEqual(
    DOCTRINE_MODIFIERS,
    {
      swarm: neutral({
        garrisonCap: 1.25,
        shipStrength: 0.9,
        growth: 1.1,
        aggression: 1.1,
      }),
      elite: neutral({
        shipStrength: 1.22,
        garrisonCap: 0.9,
        fleetCap: 0.85,
        fortBuild: 0.9,
      }),
      fortress: neutral({
        garrisonCap: 1.15,
        fortBuild: 1.6,
        fleetCap: 1.15,
        aggression: 0.85,
        shipStrength: 0.97,
      }),
      mercantile: neutral({
        mineOutput: 1.12,
        farmOutput: 1.12,
        expansion: 1.15,
        shipStrength: 0.92,
        garrisonCap: 0.95,
      }),
      raider: neutral({
        aggression: 1.3,
        shipStrength: 1.06,
        garrisonCap: 0.9,
        expansion: 1.05,
        fleetCap: 1.05,
      }),
    },
  );
  for (const id of DOCTRINE_IDS) {
    for (const key of MOD_KEYS) {
      const [lo, hi] = MODIFIER_CLAMPS[key];
      const value = DOCTRINE_MODIFIERS[id][key];
      assert.ok(value >= lo && value <= hi, `${id}.${key} baseline within clamps`);
    }
  }
});

test("Terran Union gets the Long Dawn card with mods derived from its own elements", () => {
  const sim = createSimulation();
  const terran = sim.factions[0];
  assert.equal(terran.name, "Terran Union");
  const identity = terran.identity;
  assert.ok(identity);
  assert.deepEqual(identity, TERRAN_IDENTITY);
  assert.equal(identity.originId, "long-dawn");
  assert.equal(identity.origin, "The Long Dawn");
  assert.equal(identity.doctrine, "mercantile");

  // Every card element exists in the exported pools and matches its effects.
  const civicByName = new Map(CIVICS.map((civic) => [civic.name, civic]));
  const traitByName = new Map(TRAITS.map((trait) => [trait.name, trait]));
  const techByName = new Map(TECH_LEANINGS.map((tech) => [tech.name, tech]));
  assert.equal(identity.civics.length, 2);
  assert.equal(identity.traits.length, 2);
  assert.equal(identity.techDeck.length, 2);
  for (const civic of identity.civics) assert.ok(civicByName.has(civic));
  for (const trait of identity.traits) assert.ok(traitByName.has(trait));
  for (const tech of identity.techDeck) assert.ok(techByName.has(tech));

  // Derive the expected numbers externally: mercantile base × elements, clamped.
  const expected: IdentityModifiers = { ...DOCTRINE_MODIFIERS.mercantile };
  const effects = [
    ...identity.civics.map((name) => civicByName.get(name)!.effects),
    ...identity.traits.map((name) => traitByName.get(name)!.effects),
    ...identity.techDeck.map((name) => techByName.get(name)!.effects),
  ];
  for (const effect of effects) {
    for (const key of MOD_KEYS) {
      const factor = effect[key];
      if (factor !== undefined) expected[key] *= factor;
    }
  }
  for (const key of MOD_KEYS) {
    const [lo, hi] = MODIFIER_CLAMPS[key];
    const bounded = Math.min(hi, Math.max(lo, expected[key]));
    expected[key] = Math.round(bounded * 10000) / 10000;
  }

  const mods = terran.mods;
  assert.ok(mods);
  assert.deepEqual(TERRAN_MODIFIERS, expected);
  assert.deepEqual(mods, expected);
  assert.deepEqual(mods, modifiersForIdentity(TERRAN_IDENTITY));

  // Readable mercantile-people identity within the suggested intent bands.
  assert.ok(mods.expansion >= 1.2 && mods.expansion <= 1.35, `expansion ${mods.expansion}`);
  assert.ok(mods.mineOutput >= 1.1 && mods.mineOutput <= 1.25);
  assert.ok(mods.farmOutput >= 1.1 && mods.farmOutput <= 1.25);
  assert.ok(mods.growth >= 1.04 && mods.growth <= 1.1);
  assert.ok(mods.shipStrength >= 0.92 && mods.shipStrength <= 0.98);
  assert.ok(mods.garrisonCap >= 0.95 && mods.garrisonCap <= 1.05);
  assert.ok(mods.aggression >= 0.98 && mods.aggression <= 1.02);
  assert.ok(mods.fortBuild >= 0.98 && mods.fortBuild <= 1.02);
  assert.ok(mods.fleetCap >= 0.95 && mods.fleetCap <= 1.05);
  for (const key of MOD_KEYS) {
    const [lo, hi] = MODIFIER_CLAMPS[key];
    assert.ok(Number.isFinite(mods[key]) && mods[key] >= lo && mods[key] <= hi);
  }

  // identityOf returns an equal (defensive copy) card for the Terran faction.
  assert.deepEqual(identityOf(sim, 0), identity);

  // The real Terran has a root founding { event } (no parentId); it must still
  // be recognised as Terran when its card/mods are rebuilt from scratch.
  const stripped = createSimulation(5);
  assert.ok(stripped.factions[0].founding);
  delete stripped.factions[0].identity;
  delete stripped.factions[0].mods;
  assert.deepEqual(identityOf(stripped, 0), TERRAN_IDENTITY);
  initIdentity(stripped, stripped.factions[0]);
  assert.deepEqual(stripped.factions[0].identity, TERRAN_IDENTITY);
  assert.deepEqual(stripped.factions[0].mods, modifiersForIdentity(TERRAN_IDENTITY));
});

test("initIdentity is deterministic, seed/faction-sensitive and never touches sim.rng", () => {
  const simA = createSimulation(31415);
  const simB = createSimulation(31415);
  for (let id = 1; id <= 24; id++) {
    simA.factions[id] = alienFaction(id);
    simB.factions[id] = alienFaction(id);
  }
  const rngA = simA.rng;
  const rngB = simB.rng;
  for (let id = 1; id <= 24; id++) {
    initIdentity(simA, simA.factions[id]);
    initIdentity(simB, simB.factions[id]);
  }
  assert.equal(simA.rng, rngA, "initIdentity must not consume sim.rng");
  assert.equal(simB.rng, rngB);

  for (let id = 1; id <= 24; id++) {
    assert.deepEqual(simA.factions[id].identity, simB.factions[id].identity);
    assert.deepEqual(simA.factions[id].mods, simB.factions[id].mods);
    assert.deepEqual(
      simA.factions[id].mods,
      modifiersForIdentity(simA.factions[id].identity!),
    );
  }

  // A JSON clone stripped of identity/mods rebuilds the exact same card.
  const clone = JSON.parse(JSON.stringify(simA)) as Simulation;
  const rngClone = clone.rng;
  for (let id = 1; id <= 24; id++) {
    delete clone.factions[id].identity;
    delete clone.factions[id].mods;
    initIdentity(clone, clone.factions[id]);
    assert.deepEqual(clone.factions[id].identity, simA.factions[id].identity);
    assert.deepEqual(clone.factions[id].mods, simA.factions[id].mods);
  }
  assert.equal(clone.rng, rngClone);

  // Different seeds and different faction ids produce variety.
  const simC = createSimulation(27182);
  for (let id = 1; id <= 24; id++) simC.factions[id] = alienFaction(id);
  for (let id = 1; id <= 24; id++) initIdentity(simC, simC.factions[id]);
  let differing = 0;
  for (let id = 1; id <= 24; id++) {
    if (JSON.stringify(simC.factions[id].identity) !== JSON.stringify(simA.factions[id].identity))
      differing++;
  }
  assert.ok(differing > 15, "different seeds should change most empires");
  const distinctCards = new Set(
    Array.from({ length: 24 }, (_, i) =>
      JSON.stringify(simA.factions[i + 1].identity),
    ),
  );
  assert.ok(distinctCards.size >= 18, "different faction ids produce varied cards");
});

test("initIdentity is idempotent/stable and preserves event-boosted mods", () => {
  const sim = createSimulation(99);
  const faction = alienFaction(1);
  sim.factions[1] = faction;
  const rngBefore = sim.rng;
  initIdentity(sim, faction);
  const identityJson = JSON.stringify(faction.identity);
  const modsJson = JSON.stringify(faction.mods);
  initIdentity(sim, faction);
  assert.equal(JSON.stringify(faction.identity), identityJson);
  assert.equal(JSON.stringify(faction.mods), modsJson);
  assert.equal(sim.rng, rngBefore);

  // Later relic/event bonuses written to mods are not overwritten by a re-init.
  faction.mods!.shipStrength = 1.2345;
  initIdentity(sim, faction);
  assert.equal(faction.mods!.shipStrength, 1.2345);
  assert.equal(JSON.stringify(faction.identity), identityJson);
});

test("60 synthetic factions cover all five doctrines with finite clamped mods", () => {
  const factions = sampleFactions(7, 60);
  const seenDoctrines = new Set<DoctrineId>();
  const seenOrigins = new Set<string>();
  const originIds = new Set(ORIGINS.map((origin) => origin.id));
  const originNames = new Map(ORIGINS.map((origin) => [origin.id, origin.name]));
  const civicNames = new Set(CIVICS.map((civic) => civic.name));
  const traitByName = new Map(TRAITS.map((trait) => [trait.name, trait]));
  const techNames = new Set(TECH_LEANINGS.map((tech) => tech.name));

  for (const faction of factions) {
    const identity = faction.identity!;
    const mods = faction.mods!;
    assert.ok(identity, "faction has a card");
    assert.ok(mods, "faction has mods");
    assert.ok(originIds.has(identity.originId));
    assert.equal(identity.origin, originNames.get(identity.originId));
    assert.ok(DOCTRINE_IDS.includes(identity.doctrine));
    seenDoctrines.add(identity.doctrine);
    seenOrigins.add(identity.originId);

    assert.equal(identity.civics.length, 2);
    assert.equal(new Set(identity.civics).size, 2, "two distinct civics");
    for (const civic of identity.civics) assert.ok(civicNames.has(civic));

    assert.ok(identity.traits.length >= 2 && identity.traits.length <= 3);
    assert.equal(
      new Set(identity.traits).size,
      identity.traits.length,
      "distinct traits",
    );
    for (const name of identity.traits) assert.ok(traitByName.has(name));
    for (let i = 0; i < identity.traits.length; i++) {
      for (let j = i + 1; j < identity.traits.length; j++) {
        const a = traitByName.get(identity.traits[i])!;
        const b = traitByName.get(identity.traits[j])!;
        assert.ok(!a.excludes?.includes(b.name), `${a.name} conflicts with ${b.name}`);
        assert.ok(!b.excludes?.includes(a.name), `${b.name} conflicts with ${a.name}`);
      }
    }

    assert.equal(identity.techDeck.length, 2);
    assert.equal(new Set(identity.techDeck).size, 2, "two distinct techs");
    for (const tech of identity.techDeck) assert.ok(techNames.has(tech));

    for (const key of MOD_KEYS) {
      const [lo, hi] = MODIFIER_CLAMPS[key];
      const value = mods[key];
      assert.ok(Number.isFinite(value), `${key} finite`);
      assert.ok(value >= lo && value <= hi, `${key}=${value} within [${lo}, ${hi}]`);
    }
  }

  assert.equal(seenDoctrines.size, 5, "all five doctrines appear across the sample");
  assert.ok(seenOrigins.size >= 6, "varied origins across the sample");
});

test("all mods stay clamped even for extreme combinations", () => {
  // Every combination of doctrine + random cards must respect the clamp table.
  for (let seed = 1; seed <= 8; seed++) {
    for (const faction of sampleFactions(seed * 101, 80)) {
      for (const key of MOD_KEYS) {
        const [lo, hi] = MODIFIER_CLAMPS[key];
        const value = faction.mods![key];
        assert.ok(Number.isFinite(value) && value >= lo && value <= hi);
      }
    }
  }
});

test("origins bias doctrines and traits in aggregate", () => {
  const counts = new Map<string, Record<DoctrineId, number>>();
  const traitBiasHits = new Map<string, { hits: number; total: number }>();
  const sim = shellSim(7, []);
  let total = 0;
  // One seed with 1600 sequential faction ids gives independent hash streams.
  for (let id = 1; id <= 1600; id++) {
    const faction = alienFaction(id);
    initIdentity(sim, faction);
    const identity = faction.identity!;
    let byDoctrine = counts.get(identity.originId);
    if (!byDoctrine) {
      byDoctrine = { swarm: 0, elite: 0, fortress: 0, mercantile: 0, raider: 0 };
      counts.set(identity.originId, byDoctrine);
    }
    byDoctrine[identity.doctrine]++;
    const origin = ORIGINS.find((candidate) => candidate.id === identity.originId)!;
    const bias = traitBiasHits.get(origin.id) ?? { hits: 0, total: 0 };
    bias.total++;
    if (identity.traits.some((trait) => origin.traitBias.includes(trait))) bias.hits++;
    traitBiasHits.set(origin.id, bias);
    total++;
  }
  assert.ok(total >= 1000);

  const rate = (originId: string, doctrines: DoctrineId[]): number => {
    const row = counts.get(originId);
    assert.ok(row, `origin ${originId} was sampled`);
    const n = DOCTRINE_IDS.reduce((sum, d) => sum + row[d], 0);
    assert.ok(n >= 60, `origin ${originId} has enough samples (${n})`);
    return doctrines.reduce((sum, d) => sum + row[d], 0) / n;
  };
  const top = (originId: string): DoctrineId => {
    const row = counts.get(originId)!;
    return DOCTRINE_IDS.reduce((best, d) => (row[d] > row[best] ? d : best), "swarm");
  };

  // Relic Keepers: fortress / elite
  assert.ok(rate("relic-keepers", ["fortress", "elite"]) > 0.55);
  assert.ok(
    rate("relic-keepers", ["fortress", "elite"]) >
      rate("relic-keepers", ["swarm", "raider", "mercantile"]),
  );
  // Hive Ascendancy: swarm
  assert.equal(top("hive-ascendancy"), "swarm");
  assert.ok(rate("hive-ascendancy", ["swarm"]) > 0.35);
  // Merchant League: mercantile
  assert.equal(top("merchant-league"), "mercantile");
  assert.ok(rate("merchant-league", ["mercantile"]) > 0.35);
  // Warrior Clans: raider / elite
  assert.ok(["raider", "elite"].includes(top("warrior-clans")));
  assert.ok(rate("warrior-clans", ["raider", "elite"]) > 0.55);
  // Machine Collective: elite / fortress
  assert.ok(["elite", "fortress"].includes(top("machine-collective")));
  assert.ok(rate("machine-collective", ["elite", "fortress"]) > 0.55);
  // Star Nomads: raider / swarm
  assert.ok(["raider", "swarm"].includes(top("star-nomads")));
  assert.ok(rate("star-nomads", ["raider", "swarm"]) > 0.45);
  // Scholarly Order: mercantile / fortress
  assert.ok(rate("scholarly-order", ["mercantile", "fortress"]) > 0.45);
  assert.ok(
    rate("scholarly-order", ["mercantile", "fortress"]) >
      rate("scholarly-order", ["swarm", "raider"]),
  );
  // Zealot Covenant: raider
  assert.equal(top("zealot-covenant"), "raider");
  assert.ok(rate("zealot-covenant", ["raider"]) > 0.25);

  // Every origin's biased traits show up far more often than chance.
  for (const origin of ORIGINS) {
    const stat = traitBiasHits.get(origin.id);
    assert.ok(stat && stat.total >= 60, `origin ${origin.id} sampled for traits`);
    assert.ok(
      stat.hits / stat.total > 0.6,
      `${origin.name} biased traits appear in most cards`,
    );
  }
});

test("identityOf never throws for missing faction ids and backfills deterministically", () => {
  const sim = createSimulation(55);
  for (const missingId of [1, 42, 9999, -1, 1.5]) {
    let card: FactionIdentity | undefined;
    assert.doesNotThrow(() => {
      card = identityOf(sim, missingId);
    });
    assert.ok(card);
    assert.ok(card.originId.length > 0);
    assert.ok(card.origin.length > 0);
    assert.ok(DOCTRINE_IDS.includes(card.doctrine));
    assert.ok(Array.isArray(card.civics));
    assert.ok(Array.isArray(card.traits));
    assert.ok(Array.isArray(card.techDeck));
  }
  const emptySim = { seed: 55, factions: [] } as unknown as Simulation;
  assert.doesNotThrow(() => identityOf(emptySim, 3));
  assert.equal(identityOf(emptySim, 3).originId, "neutral");

  // Existing faction with no stored card gets a deterministic card without mutation.
  const simA = createSimulation(55);
  const simB = createSimulation(55);
  const uninitialized = alienFaction(1);
  simA.factions[1] = uninitialized;
  const fromOf = identityOf(simA, 1);
  assert.equal(uninitialized.identity, undefined, "identityOf does not mutate");
  assert.deepEqual(identityOf(simA, 1), fromOf, "identityOf is stable");
  const twin = alienFaction(1);
  simB.factions[1] = twin;
  initIdentity(simB, twin);
  assert.deepEqual(fromOf, twin.identity);
  initIdentity(simA, uninitialized);
  assert.deepEqual(uninitialized.identity, twin.identity);
  assert.deepEqual(uninitialized.mods, twin.mods);

  // identityOf returns a defensive clone: mutating it cannot alter the stored card.
  const stored = simB.factions[1].identity!;
  const copy = identityOf(simB, 1);
  assert.notEqual(copy, stored);
  copy.origin = "Mutated";
  copy.civics.push("Mutated Civic");
  copy.traits.length = 0;
  copy.techDeck.push("Mutated Tech");
  assert.equal(simB.factions[1].identity!.origin, stored.origin);
  assert.notEqual(simB.factions[1].identity!.origin, "Mutated");
  assert.deepEqual(simB.factions[1].identity!.civics, twin.identity!.civics);
  assert.deepEqual(simB.factions[1].identity!.traits, twin.identity!.traits);
  assert.deepEqual(simB.factions[1].identity!.techDeck, twin.identity!.techDeck);
});

test("human breakaway factions use human-descended origins; aliens stay alien", () => {
  const humanIds = new Set(HUMAN_ORIGINS.map((origin) => origin.id));
  const alienIds = new Set(ORIGINS.map((origin) => origin.id));
  assert.equal(
    [...humanIds].some((id) => alienIds.has(id)),
    false,
    "human and alien origin ids are disjoint",
  );

  // Actual sim.ts breakaway shape: lineage "human", founding.parentId = Terran.
  const simA = createSimulation(777);
  const simB = createSimulation(777);
  const breakawayA = humanFaction(1, {
    founding: { parentId: 0, event: simA.events[0] },
  });
  const breakawayB = humanFaction(1, {
    founding: { parentId: 0, event: simB.events[0] },
  });
  simA.factions[1] = breakawayA;
  simB.factions[1] = breakawayB;
  const rngBefore = simA.rng;
  const rngBeforeB = simB.rng;
  initIdentity(simA, breakawayA);
  initIdentity(simB, breakawayB);
  assert.equal(simA.rng, rngBefore, "human card init consumes no rng");
  assert.equal(simB.rng, rngBeforeB);
  assert.deepEqual(breakawayA.identity, breakawayB.identity, "deterministic");
  assert.ok(humanIds.has(breakawayA.identity!.originId));
  assert.ok(!alienIds.has(breakawayA.identity!.originId));
  const humanOrigin = HUMAN_ORIGINS.find(
    (origin) => origin.id === breakawayA.identity!.originId,
  )!;
  assert.equal(breakawayA.identity!.origin, humanOrigin.name);
  assert.equal(breakawayA.identity!.civics.length, 2);
  assert.ok(
    breakawayA.identity!.traits.length >= 2 &&
      breakawayA.identity!.traits.length <= 3,
  );
  assert.equal(new Set(breakawayA.identity!.traits).size, breakawayA.identity!.traits.length);
  assert.equal(breakawayA.identity!.techDeck.length, 2);
  assert.deepEqual(
    breakawayA.mods,
    modifiersForIdentity(breakawayA.identity!),
  );

  // Human revolt shape (lineage "human", no stored parentId) -> human pool.
  const revoltSim = shellSim(777, []);
  const revolt = humanFaction(2);
  initIdentity(revoltSim, revolt);
  assert.ok(humanIds.has(revolt.identity!.originId));

  // Defensive fallbacks for synthetic/partial shapes: parent lineage lookup
  // and founding kind hints (independence/revolt).
  const parent = simA.factions[0];
  const partialSim = shellSim(42, [parent]);
  const parentLookup = {
    ...humanFaction(1),
    lineage: undefined,
  } as unknown as Faction;
  parentLookup.founding = { parentId: 0, event: simA.events[0] };
  initIdentity(partialSim, parentLookup);
  assert.ok(humanIds.has(parentLookup.identity!.originId));

  const kindHint = {
    ...humanFaction(2),
    lineage: undefined,
  } as unknown as Faction;
  kindHint.founding = {
    kind: "revolt",
    event: simA.events[0],
  } as Faction["founding"];
  initIdentity(partialSim, kindHint);
  assert.ok(humanIds.has(kindHint.identity!.originId));

  // Alien seed faction (lineage alien) still draws only from the alien pool.
  const alienSim = shellSim(777, []);
  const alien = alienFaction(1);
  initIdentity(alienSim, alien);
  assert.ok(alienIds.has(alien.identity!.originId));
  assert.ok(!humanIds.has(alien.identity!.originId));
  assert.notDeepEqual(
    alien.identity,
    breakawayA.identity,
    "distinct hash salts separate human and alien streams",
  );

  // identityOf fallback for an uninitialized human breakaway stays human.
  const ofFaction = humanFaction(3);
  const ofSim = shellSim(777, [
    parent,
    humanFaction(1),
    humanFaction(2),
    ofFaction,
  ]);
  const fallback = identityOf(ofSim, 3);
  assert.ok(humanIds.has(fallback.originId));
  assert.equal(ofFaction.identity, undefined, "identityOf does not mutate");

  // Human origin doctrine and trait biases hold loosely in aggregate.
  const counts = new Map<string, Record<DoctrineId, number>>();
  const biasHits = new Map<string, { hits: number; total: number }>();
  const sim = shellSim(31, []);
  for (let id = 1; id <= 900; id++) {
    const faction = humanFaction(id);
    initIdentity(sim, faction);
    const identity = faction.identity!;
    assert.ok(humanIds.has(identity.originId), `${identity.originId} is a human origin`);
    let row = counts.get(identity.originId);
    if (!row) {
      row = { swarm: 0, elite: 0, fortress: 0, mercantile: 0, raider: 0 };
      counts.set(identity.originId, row);
    }
    row[identity.doctrine]++;
    const origin = HUMAN_ORIGINS.find(
      (candidate) => candidate.id === identity.originId,
    )!;
    const stat = biasHits.get(origin.id) ?? { hits: 0, total: 0 };
    stat.total++;
    if (identity.traits.some((trait) => origin.traitBias.includes(trait)))
      stat.hits++;
    biasHits.set(origin.id, stat);
  }
  assert.equal(counts.size, HUMAN_ORIGINS.length, "every human origin is sampled");
  for (const origin of HUMAN_ORIGINS) {
    const row = counts.get(origin.id)!;
    const n = DOCTRINE_IDS.reduce((sum, d) => sum + row[d], 0);
    assert.ok(n >= 100, `human origin ${origin.id} has enough samples (${n})`);
    const top = DOCTRINE_IDS.reduce(
      (best, doctrine) => (row[doctrine] > row[best] ? doctrine : best),
      "swarm",
    );
    assert.equal(top, "mercantile", `${origin.name} leans mercantile in aggregate`);
    assert.ok(row.mercantile / n > 0.22);
    if (origin.id === "free-harbours") assert.ok(row.mercantile / n > 0.35);
    const stat = biasHits.get(origin.id)!;
    assert.ok(stat.hits / stat.total > 0.6, `${origin.name} biased traits are common`);
  }
});

test("modifiersForIdentity clamps over-stacked cards and ignores unknown pool names", () => {
  const overstackedHigh: FactionIdentity = {
    originId: "synthetic-high",
    origin: "Synthetic High",
    doctrine: "raider",
    civics: Array.from({ length: 8 }, () => "Fortress Bureaus"),
    traits: Array.from({ length: 8 }, () => "Industrious"),
    techDeck: Array.from({ length: 8 }, () => "Fast Engines"),
  };
  const high = modifiersForIdentity(overstackedHigh);
  assert.equal(high.fortBuild, MODIFIER_CLAMPS.fortBuild[1]);
  assert.equal(high.mineOutput, MODIFIER_CLAMPS.mineOutput[1]);
  assert.equal(high.aggression, MODIFIER_CLAMPS.aggression[1]);
  assert.equal(high.expansion, MODIFIER_CLAMPS.expansion[1]);
  for (const key of MOD_KEYS) {
    const [lo, hi] = MODIFIER_CLAMPS[key];
    assert.ok(Number.isFinite(high[key]));
    assert.ok(high[key] >= lo && high[key] <= hi, `${key} within clamps`);
  }

  const overstackedLow: FactionIdentity = {
    originId: "synthetic-low",
    origin: "Synthetic Low",
    doctrine: "mercantile",
    civics: Array.from({ length: 20 }, () => "Diplomatic Corps"),
    traits: Array.from({ length: 20 }, () => "Restless"),
    techDeck: Array.from({ length: 20 }, () => "Hardened Hulls"),
  };
  const low = modifiersForIdentity(overstackedLow);
  assert.equal(low.garrisonCap, MODIFIER_CLAMPS.garrisonCap[0]);
  for (const key of MOD_KEYS) {
    const [lo, hi] = MODIFIER_CLAMPS[key];
    assert.ok(Number.isFinite(low[key]));
    assert.ok(low[key] >= lo && low[key] <= hi, `${key} within clamps`);
  }

  const lowAggression = modifiersForIdentity({
    originId: "synthetic-low-aggression",
    origin: "Synthetic Low Aggression",
    doctrine: "mercantile",
    civics: [],
    traits: Array.from({ length: 20 }, () => "Stoic"),
    techDeck: [],
  });
  assert.equal(lowAggression.aggression, MODIFIER_CLAMPS.aggression[0]);
  for (const key of MOD_KEYS) {
    const [lo, hi] = MODIFIER_CLAMPS[key];
    assert.ok(Number.isFinite(lowAggression[key]));
    assert.ok(lowAggression[key] >= lo && lowAggression[key] <= hi, `${key} within clamps`);
  }

  // Unknown pool names are ignored; the doctrine baseline remains intact.
  const unknownNames: FactionIdentity = {
    originId: "unknown-card",
    origin: "Unknown Card",
    doctrine: "swarm",
    civics: ["Nonexistent Civic", "Also Fake"],
    traits: ["Fictional Trait"],
    techDeck: ["Phantom Tech"],
  };
  assert.deepEqual(modifiersForIdentity(unknownNames), DOCTRINE_MODIFIERS.swarm);
});

test("machine and Hive use fixed closed cards; legacy random cards never draw closed parts", () => {
  const hive = modifiersForIdentity(HIVE_IDENTITY);
  assert.equal(hive.growth, 1.5);
  assert.equal(hive.garrisonCap, 1.4);
  assert.equal(hive.aggression, 1.5);
  assert.equal(hive.expansion, 1.5);
  assert.equal(hive.shipStrength, 0.9);
  const machine = modifiersForIdentity(MACHINE_IDENTITY);
  assert.equal(machine.shipStrength, 1.35);
  assert.equal(MACHINE_IDENTITY.origin, "Machine Collective");
  assert.equal(MACHINE_IDENTITY.doctrine, "elite");
  assert.equal(HIVE_IDENTITY.origin, "Hive Ascendancy");
  assert.equal(HIVE_IDENTITY.doctrine, "swarm");

  // Closed Hive parts are registered for card display/modifiers only.
  const exclusive = new Set(
    [
      ...CIVICS.filter((c) => c.exclusive).map((c) => c.name),
      ...TRAITS.filter((t) => t.exclusive).map((t) => t.name),
      ...TECH_LEANINGS.filter((t) => t.exclusive).map((t) => t.name),
    ],
  );
  assert.ok(exclusive.has("Endless Broods"));
  assert.ok(exclusive.has("Synapse Choir"));
  assert.ok(exclusive.has("Hive Tyrant"));
  assert.ok(exclusive.has("Swarm Migrations"));
  // Legacy rolls across many seeds never pick an exclusive part, while the
  // random pools still exist and fill two civics / 2-3 traits / two techs.
  for (const seed of [7, 42, 2026, 1000, 31337, 424242, 555555]) {
    const sim = createSimulation(seed, { initialAliens: true });
    assert.equal(sim.factions.length, 10);
    for (const faction of sim.factions.slice(1)) {
      assert.ok(faction.identity);
      for (const part of [
        ...faction.identity!.civics,
        ...faction.identity!.traits,
        ...faction.identity!.techDeck,
      ])
        assert.ok(!exclusive.has(part), `legacy faction rolled closed part ${part}`);
    }
  }
});

test("placeholder identities are upgraded to real cards and mods", () => {
  const sim = shellSim(123, []);
  const faction = alienFaction(1);
  faction.identity = {
    originId: "neutral",
    origin: "Unwritten Origin",
    civics: [],
    traits: [],
    doctrine: "mercantile",
    techDeck: [],
  };
  faction.mods = {
    mineOutput: 1,
    farmOutput: 1,
    growth: 1,
    shipStrength: 1,
    garrisonCap: 1,
    expansion: 1,
    aggression: 1,
    fortBuild: 1,
    fleetCap: 1,
  };
  initIdentity(sim, faction);
  assert.notEqual(faction.identity!.originId, "neutral");
  assert.ok(faction.identity!.civics.length === 2);
  assert.ok(faction.identity!.techDeck.length === 2);
  assert.deepEqual(faction.mods, modifiersForIdentity(faction.identity!));
});
