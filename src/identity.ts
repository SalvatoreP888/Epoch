/**
 * Empire identity cards, doctrines and species technology leanings.
 *
 * Every empire gets a readable identity card (origin, two civics, two or three
 * traits, one doctrine and two technology leanings) plus a flat set of
 * multiplicative `IdentityModifiers` consumed by sim.ts / war.ts. All rolls are
 * derived from `hashInt(seed ^ SALT + faction.id, ...)`: this module never
 * calls `rnd()` and never consumes `sim.rng`.
 */
import type { Faction, Simulation } from "./sim";
import type {
  DoctrineId,
  FactionIdentity,
  IdentityModifiers,
} from "./simApi";
import { hashInt } from "./simApi";

export interface DoctrineInfo {
  name: string;
  blurb: string;
  /** Plain-language what this doctrine is good at. */
  strength: string;
  /** Plain-language what this doctrine gives up. */
  weakness: string;
  /** Signature unit / formation name for viewers. */
  signature: string;
}

export const DOCTRINES: Record<DoctrineId, DoctrineInfo> = {
  swarm: {
    name: "Swarm",
    blurb: "Wins with numbers — cheap, endless armies.",
    strength: "Calls up far larger garrisons and refills them faster.",
    weakness: "Individual ships and crews are second-rate.",
    signature: "Conscript Waves",
  },
  elite: {
    name: "Elite",
    blurb: "Fewer, better — every hull is a precious hammer.",
    strength: "Ships hit well above their numbers.",
    weakness: "Smaller fleets, thinner garrisons and slower fort building.",
    signature: "Dreadnought Line",
  },
  fortress: {
    name: "Fortress",
    blurb: "Dig in, hold the line, make them bleed for every world.",
    strength: "Towering fortifications, steady fleets, strong garrisons.",
    weakness: "Slow to pick fights and slightly softer ships.",
    signature: "Orbital Bastions",
  },
  mercantile: {
    name: "Mercantile",
    blurb: "Trade and settlement open every door.",
    strength: "Rich mines and farms; fast expansion.",
    weakness: "Soft navies and lighter garrisons.",
    signature: "Charter Fleets",
  },
  raider: {
    name: "Raider",
    blurb: "Strike first, strike fast, take what you need.",
    strength: "Aggressive war fleets with sharp hulls and room for more.",
    weakness: "Thin garrisons and fragile holds.",
    signature: "Corsair Squadrons",
  },
};

const DOCTRINE_ORDER: readonly DoctrineId[] = [
  "swarm",
  "elite",
  "fortress",
  "mercantile",
  "raider",
];

const MOD_KEYS = [
  "mineOutput",
  "farmOutput",
  "growth",
  "shipStrength",
  "garrisonCap",
  "expansion",
  "aggression",
  "fortBuild",
  "fleetCap",
] as const satisfies readonly (keyof IdentityModifiers)[];

export type ModifierBounds = Record<keyof IdentityModifiers, [number, number]>;

/** Final clamps applied after multiplying doctrine, civic, trait and tech effects. */
export const MODIFIER_CLAMPS: ModifierBounds = {
  mineOutput: [0.7, 1.5],
  farmOutput: [0.7, 1.5],
  growth: [0.7, 1.5],
  shipStrength: [0.75, 1.35],
  garrisonCap: [0.75, 1.4],
  expansion: [0.6, 1.5],
  aggression: [0.6, 1.5],
  fortBuild: [0.6, 2.0],
  fleetCap: [0.7, 1.6],
};

const neutralModifiers = (): IdentityModifiers => ({
  mineOutput: 1,
  farmOutput: 1,
  growth: 1,
  shipStrength: 1,
  garrisonCap: 1,
  expansion: 1,
  aggression: 1,
  fortBuild: 1,
  fleetCap: 1,
});

const base = (overrides: Partial<IdentityModifiers>): IdentityModifiers => ({
  ...neutralModifiers(),
  ...overrides,
});

/** Doctrine baselines (before civics, traits and tech leanings). */
export const DOCTRINE_MODIFIERS: Record<DoctrineId, IdentityModifiers> = {
  swarm: base({
    growth: 1.1,
    shipStrength: 0.9,
    garrisonCap: 1.25,
    aggression: 1.1,
  }),
  elite: base({
    shipStrength: 1.22,
    garrisonCap: 0.9,
    fortBuild: 0.9,
    fleetCap: 0.85,
  }),
  fortress: base({
    shipStrength: 0.97,
    garrisonCap: 1.15,
    aggression: 0.85,
    fortBuild: 1.6,
    fleetCap: 1.15,
  }),
  mercantile: base({
    mineOutput: 1.12,
    farmOutput: 1.12,
    shipStrength: 0.92,
    garrisonCap: 0.95,
    expansion: 1.15,
  }),
  raider: base({
    shipStrength: 1.06,
    garrisonCap: 0.9,
    expansion: 1.05,
    aggression: 1.3,
    fleetCap: 1.05,
  }),
};

export type IdentityEffect = Partial<IdentityModifiers>;

export interface OriginDef {
  id: string;
  name: string;
  blurb: string;
  /** True for human-descended (breakaway / independence) origin pools. */
  human: boolean;
  /** Relative likelihood of each doctrine for this origin. */
  doctrineWeights: Record<DoctrineId, number>;
  /** Traits this origin tends to roll (weighted 3x against the rest). */
  traitBias: string[];
}

/** Alien origin pool. Non-Terran human factions use HUMAN_ORIGINS instead. */
export const ORIGINS: readonly OriginDef[] = [
  {
    id: "relic-keepers",
    name: "Relic Keepers",
    blurb: "Inheritors of a dead empire, tending its machines and its warnings.",
    human: false,
    doctrineWeights: { swarm: 1, elite: 3, fortress: 4, mercantile: 1, raider: 1 },
    traitBias: ["Patient", "Inventive", "Stoic"],
  },
  {
    id: "hive-ascendancy",
    name: "Hive Ascendancy",
    blurb: "One will, many bodies — a single mind wearing a billion faces.",
    human: false,
    doctrineWeights: { swarm: 5, elite: 1, fortress: 2, mercantile: 1, raider: 1 },
    traitBias: ["Fertile", "Hardy", "Stoic"],
  },
  {
    id: "merchant-league",
    name: "Merchant League",
    blurb: "Charters over fleets: contracts bind what swords cannot.",
    human: false,
    doctrineWeights: { swarm: 1, elite: 1, fortress: 1, mercantile: 5, raider: 2 },
    traitBias: ["Traders", "Cunning", "Adaptable"],
  },
  {
    id: "warrior-clans",
    name: "Warrior Clans",
    blurb: "Honour bound to the war-host, where every feud is remembered.",
    human: false,
    doctrineWeights: { swarm: 1, elite: 3, fortress: 1, mercantile: 1, raider: 4 },
    traitBias: ["Warlike", "Hardy", "Zealous"],
  },
  {
    id: "machine-collective",
    name: "Machine Collective",
    blurb: "A chorus of minds, speaking with one calculated voice.",
    human: false,
    doctrineWeights: { swarm: 1, elite: 4, fortress: 3, mercantile: 1, raider: 1 },
    traitBias: ["Inventive", "Industrious", "Patient"],
  },
  {
    id: "star-nomads",
    name: "Star Nomads",
    blurb: "A people without a homeworld, forever chasing the next harbour.",
    human: false,
    doctrineWeights: { swarm: 3, elite: 1, fortress: 1, mercantile: 2, raider: 3 },
    traitBias: ["Restless", "Adaptable", "Traders"],
  },
  {
    id: "scholarly-order",
    name: "Scholarly Order",
    blurb: "Keepers of the archive, patient readers of a dangerous galaxy.",
    human: false,
    doctrineWeights: { swarm: 1, elite: 2, fortress: 3, mercantile: 3, raider: 1 },
    traitBias: ["Inventive", "Patient", "Cunning"],
  },
  {
    id: "zealot-covenant",
    name: "Zealot Covenant",
    blurb: "Fire for the true star, and no mercy for the unbeliever.",
    human: false,
    doctrineWeights: { swarm: 2, elite: 2, fortress: 1, mercantile: 1, raider: 4 },
    traitBias: ["Zealous", "Warlike", "Stoic"],
  },
];

/**
 * Human-descended origin pool for non-Terran human peoples (breakaway
 * colonies, revolts, independence movements). Selected with a distinct hash
 * salt so the same seed + faction id does not reuse an alien card stream.
 */
export const HUMAN_ORIGINS: readonly OriginDef[] = [
  {
    id: "scattered-kin",
    name: "Scattered Kin",
    blurb: "Colonies that outgrew the homeworld and learned to stand alone.",
    human: true,
    doctrineWeights: { swarm: 2, elite: 2, fortress: 2, mercantile: 3, raider: 1 },
    traitBias: ["Adaptable", "Resilient", "Industrious"],
  },
  {
    id: "frontier-settlers",
    name: "Frontier Settlers",
    blurb: "Self-made worlds of the long frontier, where grit counts for more than pedigree.",
    human: true,
    doctrineWeights: { swarm: 2, elite: 1, fortress: 2, mercantile: 3, raider: 2 },
    traitBias: ["Hardy", "Thrifty", "Adaptable"],
  },
  {
    id: "free-harbours",
    name: "Free Harbours",
    blurb: "Merchant enclaves that answer to no charter and fly their own colours.",
    human: true,
    doctrineWeights: { swarm: 1, elite: 1, fortress: 1, mercantile: 5, raider: 2 },
    traitBias: ["Traders", "Cunning", "Restless"],
  },
];

export interface CivicDef {
  name: string;
  blurb: string;
  effects: IdentityEffect;
  /** Closed-card part: registered for card/modifier use, never randomly rolled. */
  exclusive?: boolean;
}

export const CIVICS: readonly CivicDef[] = [
  {
    name: "Frontier Pioneers",
    blurb: "Settlers first, paperwork later.",
    effects: { expansion: 1.06 },
  },
  {
    name: "Charter of Sol",
    blurb: "Old laws, carefully copied, that keep the colonies supplied.",
    effects: { mineOutput: 1.03, farmOutput: 1.03 },
  },
  {
    name: "Citizen Levy",
    blurb: "Every household keeps a rifle and a uniform.",
    effects: { garrisonCap: 1.06 },
  },
  {
    name: "Guild Charters",
    blurb: "Guilds run the refineries and the granaries alike.",
    effects: { mineOutput: 1.04, farmOutput: 1.04 },
  },
  {
    name: "Admiralty Board",
    blurb: "Professional officers command every squadron.",
    effects: { shipStrength: 1.05, fleetCap: 1.04 },
  },
  {
    name: "Standing Navy",
    blurb: "Harbour slips are always warm, hulls always ready.",
    effects: { fleetCap: 1.1, aggression: 1.04 },
  },
  {
    name: "Fortress Bureaus",
    blurb: "Concrete, steel and orbital guns before anything else.",
    effects: { fortBuild: 1.25 },
  },
  {
    name: "Open Ports",
    blurb: "Any flag may dock, trade and settle.",
    effects: { expansion: 1.05, farmOutput: 1.03 },
  },
  {
    name: "War Host",
    blurb: "The host is the state and the state is at war.",
    effects: { aggression: 1.08 },
  },
  {
    name: "Meritocracy",
    blurb: "Rank follows results, not bloodlines.",
    effects: { shipStrength: 1.04, mineOutput: 1.03 },
  },
  {
    name: "Communal Granaries",
    blurb: "Nobody starves while the silos hold.",
    effects: { farmOutput: 1.07, growth: 1.04 },
  },
  {
    name: "Deep Guilds",
    blurb: "Mining families with generations of tunnel knowledge.",
    effects: { mineOutput: 1.07 },
  },
  {
    name: "War Academy",
    blurb: "Doctrine, drills and a fierce rivalry with the navy.",
    effects: { aggression: 1.06, shipStrength: 1.04 },
  },
  {
    name: "Diplomatic Corps",
    blurb: "Treaties are cheaper than sieges.",
    effects: { expansion: 1.06, aggression: 0.95 },
  },
  {
    name: "Seed Banks",
    blurb: "Millions of worlds' worth of crops kept cold and safe.",
    effects: { growth: 1.08, farmOutput: 1.03 },
  },
  {
    name: "State Shipyards",
    blurb: "Hull keels laid by the dozen on public slipways.",
    effects: { fleetCap: 1.1, fortBuild: 1.05 },
  },
  {
    name: "Endless Broods",
    blurb: "Every spawning pool is a factory and every factory is a womb.",
    effects: { growth: 1.2, garrisonCap: 1.08 },
    exclusive: true,
  },
  {
    name: "Synapse Choir",
    blurb: "A billion lesser minds sing obedience to one hunger.",
    effects: { aggression: 1.14, expansion: 1.14 },
    exclusive: true,
  },
];

export interface TraitDef {
  name: string;
  blurb: string;
  effects: IdentityEffect;
  /** Traits that cannot appear together (checked both ways). */
  excludes?: string[];
  /** Closed-card part: registered for card/modifier use, never randomly rolled. */
  exclusive?: boolean;
}

export const TRAITS: readonly TraitDef[] = [
  {
    name: "Industrious",
    blurb: "Long shifts and deep mines.",
    effects: { mineOutput: 1.12 },
  },
  {
    name: "Fertile",
    blurb: "Large broods and thriving households.",
    effects: { growth: 1.12 },
  },
  {
    name: "Warlike",
    blurb: "A culture that measures worth in campaigns.",
    effects: { aggression: 1.12, shipStrength: 1.03 },
    excludes: ["Stoic"],
  },
  {
    name: "Stoic",
    blurb: "Endure quietly; give ground only when buried.",
    effects: { garrisonCap: 1.08, fortBuild: 1.05, aggression: 0.96 },
    excludes: ["Warlike"],
  },
  {
    name: "Hardy",
    blurb: "Hard winters and thin air breed stubborn defenders.",
    effects: { garrisonCap: 1.1 },
  },
  {
    name: "Inventive",
    blurb: "Tinkerers who improve every hull and bunker.",
    effects: { shipStrength: 1.04, fortBuild: 1.06 },
  },
  {
    name: "Traders",
    blurb: "A caravan in every orbit.",
    effects: { expansion: 1.1, mineOutput: 1.03, farmOutput: 1.03 },
  },
  {
    name: "Zealous",
    blurb: "Conviction turns soldiers into martyrs-in-waiting.",
    effects: { aggression: 1.08, garrisonCap: 1.05 },
    excludes: ["Cunning"],
  },
  {
    name: "Adaptable",
    blurb: "Quick to settle, quick to learn the local weather.",
    effects: { expansion: 1.08, growth: 1.04 },
  },
  {
    name: "Restless",
    blurb: "Never stay put; never wait for orders.",
    effects: { expansion: 1.1, aggression: 1.05, garrisonCap: 0.96 },
    excludes: ["Patient"],
  },
  {
    name: "Cunning",
    blurb: "Win the fight before the first shot is fired.",
    effects: { shipStrength: 1.06, expansion: 1.04 },
    excludes: ["Zealous"],
  },
  {
    name: "Patient",
    blurb: "Time is a weapon; fortifications are its ammunition.",
    effects: { fortBuild: 1.15, fleetCap: 1.08, aggression: 0.95 },
    excludes: ["Restless"],
  },
  {
    name: "Thrifty",
    blurb: "Waste nothing; stockpile everything.",
    effects: { mineOutput: 1.06, farmOutput: 1.06 },
  },
  {
    name: "Resilient",
    blurb: "Bounce back from calamity and fill the ranks again.",
    effects: { growth: 1.06, garrisonCap: 1.05 },
  },
  {
    name: "Hive Tyrant",
    blurb: "A brooding apex-predator whose will drives the swarm outward.",
    effects: { growth: 1.05, aggression: 1.1, expansion: 1.15 },
    exclusive: true,
  },
];

export interface TechDef {
  name: string;
  blurb: string;
  effects: IdentityEffect;
  /** Closed-card part: registered for card/modifier use, never randomly rolled. */
  exclusive?: boolean;
}

export const TECH_LEANINGS: readonly TechDef[] = [
  {
    name: "Deep-Core Mining",
    blurb: "Shafts that reach past the crust into the mantle.",
    effects: { mineOutput: 1.07 },
  },
  {
    name: "Hardened Hulls",
    blurb: "Layered armour plating on every warship.",
    effects: { shipStrength: 1.05 },
  },
  {
    name: "Fast Engines",
    blurb: "Hot drives that reach trouble before it moves.",
    effects: { expansion: 1.06, aggression: 1.04 },
  },
  {
    name: "Orbital Farming",
    blurb: "Sealed ring-farms around every port.",
    effects: { farmOutput: 1.07, growth: 1.03 },
  },
  {
    name: "Trade Lanes",
    blurb: "Beacon-marked shipping lanes and bonded warehouses.",
    effects: { mineOutput: 1.03, farmOutput: 1.03, expansion: 1.04 },
  },
  {
    name: "Gifted Cryptography",
    blurb: "Fleet codes and fire-control ciphers nobody else can read.",
    effects: { shipStrength: 1.04, fleetCap: 1.05 },
  },
  {
    name: "Ion Drives",
    blurb: "Steady ion thrusters for long colony crossings.",
    effects: { expansion: 1.06 },
  },
  {
    name: "Modular Shipyards",
    blurb: "Standard hull sections bolted together in orbit.",
    effects: { fortBuild: 1.1, fleetCap: 1.04 },
  },
  {
    name: "Hydroponic Vaults",
    blurb: "Seed vaults and hydroponic towers in every colony.",
    effects: { growth: 1.06, farmOutput: 1.03 },
  },
  {
    name: "Beacon Grid",
    blurb: "Navigation beacons that chart safe routes outward.",
    effects: { expansion: 1.05, garrisonCap: 1.03 },
  },
  {
    name: "Swarm Migrations",
    blurb: "Bio-ships riding instinct alone hurl whole broods at new stars.",
    effects: { expansion: 1.2, aggression: 1.05 },
    exclusive: true,
  },
];

const CIVIC_BY_NAME = new Map(CIVICS.map((civic) => [civic.name, civic]));
const TRAIT_BY_NAME = new Map(TRAITS.map((trait) => [trait.name, trait]));
const TECH_BY_NAME = new Map(
  TECH_LEANINGS.map((tech) => [tech.name, tech]),
);
// Closed-card parts are registered in the lookups above for modifier and
// Almanac display, but random legacy/founder rolls only draw from the pools
// below so every existing seed's identity card stays bit-for-bit unchanged.
const RANDOM_CIVICS = CIVICS.filter((civic) => !civic.exclusive);
const RANDOM_TRAITS = TRAITS.filter((trait) => !trait.exclusive);
const RANDOM_TECH_LEANINGS = TECH_LEANINGS.filter((tech) => !tech.exclusive);

/**
 * Terran Union card: a mercantile frontier people.
 * Its modifiers are derived through the exact same pipeline as every other
 * empire (mercantile doctrine baseline × civics × traits × tech leanings):
 *   Frontier Pioneers (expansion 1.06), Charter of Sol (mine/farm 1.03),
 *   Adaptable (expansion 1.08, growth 1.04), Hardy (garrisonCap 1.1),
 *   Deep-Core Mining (mine 1.07), Orbital Farming (farm 1.07, growth 1.03)
 * giving expansion 1.3165, mine/farm 1.2344, growth 1.0712,
 * shipStrength 0.92, garrisonCap 1.045, aggression/fortBuild/fleetCap 1.
 */
export const TERRAN_IDENTITY: FactionIdentity = {
  originId: "long-dawn",
  origin: "The Long Dawn",
  civics: ["Frontier Pioneers", "Charter of Sol"],
  traits: ["Adaptable", "Hardy"],
  doctrine: "mercantile",
  techDeck: ["Deep-Core Mining", "Orbital Farming"],
};

/** Terran modifiers via the standard derivation (not hand-tuned). */
export const TERRAN_MODIFIERS: IdentityModifiers =
  modifiersForIdentity(TERRAN_IDENTITY);

/** Closed card for the Cogitum machine intelligence. */
export const MACHINE_IDENTITY: FactionIdentity = {
  originId: "machine-collective",
  origin: "Machine Collective",
  civics: ["Meritocracy", "State Shipyards"],
  traits: ["Inventive", "Industrious", "Patient"],
  doctrine: "elite",
  techDeck: ["Gifted Cryptography", "Modular Shipyards"],
};

/** Closed card for the ravenous Great Hive (max growth/garrison/aggression/expansion). */
export const HIVE_IDENTITY: FactionIdentity = {
  originId: "hive-ascendancy",
  origin: "Hive Ascendancy",
  civics: ["Endless Broods", "Synapse Choir"],
  traits: ["Fertile", "Zealous", "Hive Tyrant"],
  doctrine: "swarm",
  techDeck: ["Hydroponic Vaults", "Swarm Migrations"],
};

const cloneIdentity = (identity: FactionIdentity): FactionIdentity => ({
  originId: identity.originId,
  origin: identity.origin,
  civics: [...identity.civics],
  traits: [...identity.traits],
  doctrine: identity.doctrine,
  techDeck: [...identity.techDeck],
});

const neutralIdentity = (): FactionIdentity => ({
  originId: "neutral",
  origin: "Unwritten Origin",
  civics: [],
  traits: [],
  doctrine: "mercantile",
  techDeck: [],
});

const isPlaceholderIdentity = (identity: FactionIdentity): boolean =>
  identity.originId === "neutral" && identity.origin === "Unwritten Origin";

const areNeutralModifiers = (mods: IdentityModifiers): boolean =>
  MOD_KEYS.every((key) => mods[key] === 1);

const HASH_SALT = 0x51ed270b;
/** Distinct stream salt for human-descended (breakaway / independence) cards. */
const HUMAN_HASH_SALT = 0x2c1b3a5d;

const HASH_PART = {
  ORIGIN: 1,
  DOCTRINE: 2,
  TRAIT_COUNT: 3,
  TRAIT_PICK: 4,
  CIVIC: 5,
  TECH: 6,
} as const;

function identityStream(
  sim: Simulation,
  factionId: number,
  salt: number = HASH_SALT,
): number {
  const rawSeed = Number.isFinite(sim?.seed) ? Math.floor(sim.seed) : 0;
  const rawId = Number.isFinite(factionId) ? Math.floor(factionId) : 0;
  return (((rawSeed ^ salt) >>> 0) + rawId) >>> 0;
}

/**
 * Terran Union (founding human empire, faction 0 / "Terran Union" with no
 * parent) gets the fixed Long Dawn card. Note that createSimulation assigns
 * the Terran a root founding `{ event }` (no parentId) after initIdentity.
 */
function isTerran(faction: Faction): boolean {
  if (faction.founding?.parentId !== undefined) return false;
  if (faction.lineage !== undefined && faction.lineage !== "human") return false;
  return faction.id === 0 || faction.name === "Terran Union";
}

/**
 * Non-Terran human peoples (breakaway colonies, revolts, independence
 * movements) use the human-descended origin pool instead of the alien pool.
 * `sim.ts` stores `lineage: "human" | "alien"` on every Faction and
 * `founding: { parentId?, event }` for breakaways; the fallbacks cover
 * partial/synthetic shapes and parent-lineage lookups.
 */
function isHumanDescended(sim: Simulation, faction: Faction): boolean {
  if (isTerran(faction)) return false;
  if (faction.lineage === "human") return true;
  if (faction.lineage === "alien") return false;
  const founding = faction.founding as
    | (NonNullable<Faction["founding"]> & { kind?: string; lineage?: string })
    | undefined;
  if (founding?.lineage === "human") return true;
  const parentId = founding?.parentId;
  const parent =
    typeof parentId === "number" ? sim?.factions?.[parentId] : undefined;
  if (parent && (parent.lineage === "human" || isTerran(parent))) return true;
  if (founding?.kind === "independence" || founding?.kind === "revolt")
    return !parent || parent.lineage !== "alien";
  return false;
}

function applyEffects(
  mods: IdentityModifiers,
  effects: IdentityEffect | undefined,
): void {
  if (!effects) return;
  for (const key of MOD_KEYS) {
    const factor = effects[key];
    if (factor !== undefined && Number.isFinite(factor)) mods[key] *= factor;
  }
}

function clampModifiers(mods: IdentityModifiers): IdentityModifiers {
  const clamped = { ...mods };
  for (const key of MOD_KEYS) {
    const bounds = MODIFIER_CLAMPS[key];
    const value = Number.isFinite(clamped[key]) ? clamped[key] : 1;
    const bounded = Math.min(bounds[1], Math.max(bounds[0], value));
    clamped[key] = Math.round(bounded * 10000) / 10000;
  }
  return clamped;
}

function pickOrigin(pool: readonly OriginDef[], stream: number): OriginDef {
  return pool[hashInt(stream, pool.length, HASH_PART.ORIGIN)];
}

function pickDoctrine(origin: OriginDef, stream: number): DoctrineId {
  let total = 0;
  for (const doctrine of DOCTRINE_ORDER) {
    const weight = origin.doctrineWeights[doctrine];
    total += Number.isFinite(weight) && weight > 0 ? Math.floor(weight) : 0;
  }
  if (total <= 0) return "mercantile";
  let roll = hashInt(stream, total, HASH_PART.DOCTRINE);
  for (const doctrine of DOCTRINE_ORDER) {
    const raw = origin.doctrineWeights[doctrine];
    const weight = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    roll -= weight;
    if (roll < 0) return doctrine;
  }
  return DOCTRINE_ORDER[DOCTRINE_ORDER.length - 1];
}

function traitsConflict(a: TraitDef, b: TraitDef): boolean {
  return Boolean(a.excludes?.includes(b.name) || b.excludes?.includes(a.name));
}

function pickTraits(origin: OriginDef, stream: number): string[] {
  const count = 2 + hashInt(stream, 2, HASH_PART.TRAIT_COUNT);
  const chosen: TraitDef[] = [];
  while (chosen.length < count) {
    const candidates = RANDOM_TRAITS.filter(
      (trait) =>
        !chosen.includes(trait) &&
        chosen.every((existing) => !traitsConflict(existing, trait)),
    );
    if (candidates.length === 0) break;
    const weights = candidates.map((trait) =>
      origin.traitBias.includes(trait.name) ? 3 : 1,
    );
    let total = 0;
    for (const weight of weights) total += weight;
    let roll = hashInt(
      stream,
      total,
      HASH_PART.TRAIT_PICK,
      chosen.length,
    );
    let picked = candidates[candidates.length - 1];
    for (let i = 0; i < candidates.length; i++) {
      roll -= weights[i];
      if (roll < 0) {
        picked = candidates[i];
        break;
      }
    }
    chosen.push(picked);
  }
  return chosen.map((trait) => trait.name);
}

function pickTwoDistinct<T>(
  pool: readonly T[],
  stream: number,
  salt: number,
): T[] {
  if (pool.length < 2) return pool.slice(0, 2);
  const firstIndex = hashInt(stream, pool.length, salt, 0);
  const rawSecond = hashInt(stream, pool.length - 1, salt, 1);
  const secondIndex = rawSecond >= firstIndex ? rawSecond + 1 : rawSecond;
  return [pool[firstIndex], pool[secondIndex]];
}

function buildIdentity(
  sim: Simulation,
  faction: Faction,
  forcedId?: number,
): FactionIdentity {
  if (isTerran(faction)) return cloneIdentity(TERRAN_IDENTITY);
  if (faction.archetype === "machine")
    return cloneIdentity(MACHINE_IDENTITY);
  if (faction.archetype === "hive") return cloneIdentity(HIVE_IDENTITY);
  const factionId = Number.isFinite(forcedId)
    ? (forcedId as number)
    : Number.isFinite(faction.id)
      ? faction.id
      : 0;
  const humanDescended = isHumanDescended(sim, faction);
  const stream = identityStream(
    sim,
    factionId,
    humanDescended ? HUMAN_HASH_SALT : HASH_SALT,
  );
  const origin = pickOrigin(humanDescended ? HUMAN_ORIGINS : ORIGINS, stream);
  const doctrine = pickDoctrine(origin, stream);
  const civics = pickTwoDistinct(RANDOM_CIVICS, stream, HASH_PART.CIVIC).map(
    (civic) => civic.name,
  );
  const traits = pickTraits(origin, stream);
  const techDeck = pickTwoDistinct(
    RANDOM_TECH_LEANINGS,
    stream,
    HASH_PART.TECH,
  ).map((tech) => tech.name);
  return {
    originId: origin.id,
    origin: origin.name,
    civics,
    traits,
    doctrine,
    techDeck,
  };
}

/**
 * Derive modifiers from an identity card through the standard pipeline:
 * doctrine baseline × civics × traits × tech leanings, then clamp.
 * Terran uses this same derivation; unknown pool names are ignored so
 * sanitized saves stay safe.
 */
export function modifiersForIdentity(identity: FactionIdentity): IdentityModifiers {
  const doctrineBase =
    (DOCTRINE_MODIFIERS as Record<string, IdentityModifiers | undefined>)[
      identity.doctrine
    ] ?? DOCTRINE_MODIFIERS.mercantile;
  const mods: IdentityModifiers = { ...doctrineBase };
  for (const name of identity.civics ?? []) {
    const civic = CIVIC_BY_NAME.get(name);
    if (civic) applyEffects(mods, civic.effects);
  }
  for (const name of identity.traits ?? []) {
    const trait = TRAIT_BY_NAME.get(name);
    if (trait) applyEffects(mods, trait.effects);
  }
  for (const name of identity.techDeck ?? []) {
    const tech = TECH_BY_NAME.get(name);
    if (tech) applyEffects(mods, tech.effects);
  }
  return clampModifiers(mods);
}

/**
 * Initialize an empire's identity card and modifiers. Deterministic from
 * sim.seed + faction.id, consumes no RNG, and is idempotent: existing real
 * identity/mods are left untouched (so later event/relic bonuses survive).
 */
export function initIdentity(sim: Simulation, faction: Faction): void {
  if (!faction) return;
  let rebuilt = false;
  if (!faction.identity || isPlaceholderIdentity(faction.identity)) {
    faction.identity = buildIdentity(sim, faction);
    rebuilt = true;
  }
  if (
    !faction.mods ||
    typeof faction.mods !== "object" ||
    Array.isArray(faction.mods) ||
    (rebuilt && areNeutralModifiers(faction.mods))
  ) {
    faction.mods = modifiersForIdentity(faction.identity!);
  }
}

/**
 * Return a defensive copy of a faction's identity card. Existing factions
 * without an initialized card get a deterministic card built from seed + id
 * without mutating state; unknown/out-of-range faction ids return a safe
 * neutral card.
 */
export function identityOf(sim: Simulation, factionId: number): FactionIdentity {
  const faction = sim?.factions?.[factionId];
  if (!faction) return neutralIdentity();
  if (faction.identity) return cloneIdentity(faction.identity);
  return buildIdentity(sim, faction, factionId);
}

export function doctrineName(id: DoctrineId): string {
  const info = (DOCTRINES as Record<string, DoctrineInfo | undefined>)[id];
  return info?.name ?? id;
}
