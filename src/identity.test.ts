import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation, type Faction, type Simulation } from "./sim";
import {
  CIVICS,
  DOCTRINES,
  DOCTRINE_MODIFIERS,
  MODIFIER_CLAMPS,
  ORIGINS,
  TECH_LEANINGS,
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
  assert.ok(CIVICS.length >= 12, "at least 12 civics");
  assert.ok(TRAITS.length >= 12, "at least 12 traits");
  assert.ok(TECH_LEANINGS.length >= 6, "at least 6 tech leanings");

  const originIds = new Set<string>();
  for (const origin of ORIGINS) {
    assert.ok(origin.id.length > 0 && origin.name.length > 0 && origin.blurb.length > 0);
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

test("Terran Union gets the fixed Long Dawn card and near-neutral mods", () => {
  const sim = createSimulation();
  const terran = sim.factions[0];
  assert.equal(terran.name, "Terran Union");
  const identity = terran.identity;
  assert.ok(identity);
  assert.equal(identity.originId, "long-dawn");
  assert.equal(identity.origin, "The Long Dawn");
  assert.equal(identity.doctrine, "mercantile");
  assert.deepEqual(identity.civics, ["Frontier Pioneers", "Charter of Sol"]);
  assert.deepEqual(identity.traits, ["Adaptable", "Industrious"]);
  assert.deepEqual(identity.techDeck, ["Ion Drives", "Deep-Core Mining"]);

  const mods = terran.mods;
  assert.ok(mods);
  assert.deepEqual(mods, TERRAN_MODIFIERS);
  assert.equal(mods.expansion, 1.12);
  assert.equal(mods.mineOutput, 1.05);
  assert.equal(mods.farmOutput, 1.05);
  assert.equal(mods.shipStrength, 1);
  assert.equal(mods.garrisonCap, 1);
  assert.equal(mods.fortBuild, 1);
  assert.equal(mods.fleetCap, 1);
  assert.equal(mods.aggression, 1);
  assert.equal(mods.growth, 1);

  // identityOf returns the same card for the Terran faction.
  assert.deepEqual(identityOf(sim, 0), identity);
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
