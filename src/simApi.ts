/**
 * Shared contract for EPOCH's "fun pass" feature modules.
 *
 * Modules import these types (type-only) and are wired from sim.ts / war.ts
 * through the hook functions described below. `src/simApi.ts` itself imports
 * types only, so it is safe to import from anywhere without cycles.
 */
import type { FactionRelation, RelationStatus } from "./diplomacy";
import type {
  ActionResult,
  EventType,
  Facility,
  Faction,
  SimEvent,
  Simulation,
  Star,
} from "./sim";

export type DoctrineId = "swarm" | "elite" | "fortress" | "mercantile" | "raider";

/**
 * Crowding cap on automatically founded successor civilizations (independence
 * reviews, revolts and periphery breakaways). Every new polity adds a
 * diplomacy relation with every existing one, so uncapped foundings make
 * relations, save payloads and reviews grow quadratically. 72 keeps a
 * 1,000-1,400 star galaxy bounded (2,556 relations) while leaving plenty of
 * room for history; god interventions and crises are explicit events outside
 * the cap.
 */
export const FACTION_CROWDING_CAP = 72;

/** Multiplicative modifiers derived from an empire's identity card. 1 = neutral. */
export interface IdentityModifiers {
  mineOutput: number;
  farmOutput: number;
  growth: number;
  shipStrength: number;
  garrisonCap: number;
  expansion: number;
  aggression: number;
  fortBuild: number;
  fleetCap: number;
}

/** An empire's readable identity card: origin story, civics, traits and doctrine. */
export interface FactionIdentity {
  originId: string;
  origin: string;
  civics: string[];
  traits: string[];
  doctrine: DoctrineId;
  /** Species technology leanings: passive bonuses already folded into mods. */
  techDeck: string[];
}

export interface LeaderMods {
  aggression: number;
  garrisonCap: number;
  shipStrength: number;
}

export type LeaderRole = "ruler" | "admiral" | "governor";

export interface Leader {
  id: number;
  factionId: number;
  name: string;
  role: LeaderRole;
  trait: string;
  ambition: string;
  /** 0..100; high stress can trigger a break (purge, abdication, redemption war). */
  stress: number;
  age: number;
  bornYear: number;
  fame: number;
  deeds: string[];
  alive: boolean;
  deathYear?: number;
  cause?: string;
}

export type SiteKind = "anomaly" | "dig" | "myth";

/** A multi-chapter mystery site (anomaly / archaeology dig / once-per-galaxy myth). */
export interface Site {
  id: string;
  starId: string;
  owner: number;
  kind: SiteKind;
  title: string;
  chapter: number;
  chapters: number;
  startedYear: number;
  lastYear: number;
  outcome?: string;
}

export type BattleKind = "orbital" | "siege" | "capture" | "landing" | "crisis";

export interface BattleRecord {
  id: number;
  name: string;
  year: number;
  starId: string;
  attackerId: number;
  defenderId: number;
  kind: BattleKind;
  hullsLostAttacker: number;
  hullsLostDefender: number;
  troopsLostAttacker: number;
  troopsLostDefender: number;
  civilians: number;
  salvage: number;
  outcome: "attacker" | "defender" | "ongoing";
  commander?: string;
}

export interface WarRecord {
  id: number;
  name: string;
  attackerId: number;
  defenderId: number;
  startYear: number;
  endYear?: number;
  battles: number;
  captures: number;
  /** Star ids the attacker set out to take (war aims / claims). */
  aims: string[];
  /** Aim star ids currently held by the attacker. */
  aimProgress: number;
}

export interface AlmanacEntry {
  id: number;
  year: number;
  kind: string;
  headline: string;
  text: string;
  factionIds: number[];
  starId?: string;
  /** 1 (minor) .. 10 (world-shaking); drives the Story Director headline feed. */
  importance: number;
}

export interface Occupation {
  by: number;
  since: number;
  /** 0..100: unrest under occupation; high resistance breeds revolts and sabotage. */
  resistance: number;
  /** 0..100: how far the population accepts the new ruler. */
  compliance: number;
  policy: "harsh" | "lenient";
  /** Previous owner faction id, for revolts that restore or break away. */
  formerOwner?: number;
}

/** Per-faction snapshot the home-front module carries between 2-year reviews. */
export interface HomeFrontMeta {
  battles: number;
  systems: number;
}

export interface CrisisState {
  factionId: number;
  kind: string;
  startedYear: number;
  warned: number;
  active: boolean;
  defeatedYear?: number;
}

export interface WarAimEntry {
  starId: string;
  name: string;
  captured: boolean;
}

export interface WarAimsInfo {
  attackerId: number;
  defenderId: number;
  warName: string;
  aims: WarAimEntry[];
  /** 0..1 share of the attacker's aims currently held. */
  progress: number;
  /** 0..100 war exhaustion (100 = forced armistice). */
  attackerExhaustion: number;
  defenderExhaustion: number;
  peacePreview: string;
}

export interface PowerRanking {
  factionId: number;
  score: number;
  systems: number;
  troops: number;
  warships: number;
  battlesWon: number;
  wars: number;
}

export interface HallEntry {
  label: string;
  holder: string;
  value: string;
  year?: number;
}

/** Callbacks sim.ts hands to module hooks so they can log / change relations safely. */
export interface SimApi {
  log(
    sim: Simulation,
    type: EventType,
    message: string,
    starId?: string,
    phenomenon?: SimEvent["phenomenon"],
  ): SimEvent;
  changeRelation(
    sim: Simulation,
    relation: FactionRelation,
    status: RelationStatus,
    message: string,
    starId?: string,
  ): void;
  ports(sim: Simulation): Map<number, { star: Star; terminal: Facility }[]>;
  relationFor(sim: Simulation, a: number, b: number): FactionRelation | undefined;
  foundFaction(
    sim: Simulation,
    star: Star,
    options?: {
      parent?: Faction;
      kind?: "independence" | "revolt" | "crisis" | "seed";
      name?: string;
      description?: string;
      drive?: number;
      color?: string;
      lineage?: "human" | "alien";
      disposition?: string;
    },
  ): Faction;
  /** The simulation's seeded RNG, for parity with existing systems. Prefer hashUnit for new rolls. */
  rnd(sim: Simulation): number;
}

export interface OrbitalBattleSummary {
  attackerId: number;
  defenderId: number;
  attackerHullsLost: number;
  defenderHullsLost: number;
  orbitalDamage: number;
  salvage: number;
  attackerHealthAfter: number;
  /** True when every attacking hull was lost. */
  attackerDefeated: boolean;
  /** True when the target now has no stationed hulls and orbital defence <= blockade threshold. */
  defenderSuppressed: boolean;
  /** "attacker" when defenderSuppressed; "defender" when attackerDefeated && !defenderSuppressed; else "ongoing". */
  outcome: "attacker" | "defender" | "ongoing";
}

export interface CaptureSummary {
  invaderLoss: number;
  defenderLoss: number;
  collateral: number;
  salvageMetal: number;
  siegeYears: number;
}

/** Deterministic [0, 1) hash roll that does NOT consume sim.rng. */
export function hashUnit(seed: number, ...parts: number[]): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  for (const part of parts) {
    let x = (Number.isFinite(part) ? Math.floor(part) : 0) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    h = (Math.imul(h ^ x, 0x27d4eb2d) + 0x165667b1) >>> 0;
    h ^= h >>> 15;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Deterministic integer in [0, count) derived from the same hash stream. */
export function hashInt(seed: number, count: number, ...parts: number[]): number {
  if (count <= 1) return 0;
  return Math.min(count - 1, Math.floor(hashUnit(seed, ...parts) * count));
}

/** Affordable helper so modules can sanity-check nudge inputs. */
export type NudgeResult = ActionResult;
