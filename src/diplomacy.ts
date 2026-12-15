import type { Cargo, Faction, SimEvent, Simulation } from "./sim";

export const diplomaticRangeYears = 60;
export const tradeGoods = ["metal", "fuel", "food"] as const;
export const freighterSupplies = { metal: 100, fuel: 45, food: 50 };
const tradeLot = 20;

export type TradeGood = (typeof tradeGoods)[number];
export type FactionPair = [number, number];
export type RelationStatus = "neutral" | "accord" | "rivalry" | "war" | "truce";

export interface TradeOffer {
  offered: TradeGood;
  requested: TradeGood;
  quantity: number;
}

export interface TradeVoyage extends TradeOffer {
  partnerId: number;
  homeId: string;
  accordSince: number;
  leg: "outbound" | "return" | "refused";
}

export type MilitaryOrder =
  | { kind: "deliberate"; targetFactionId: number }
  | { kind: "autonomous"; targetFactionId: number; warSince: number }
  | { kind: "returning" };

export interface DiplomaticEvent {
  factions: FactionPair;
  kind:
    | RelationStatus
    | "border"
    | "dispatch"
    | "exchange"
    | "refused"
    | "return";
  shipId?: string;
}

export interface FactionRelation {
  factions: FactionPair;
  status: RelationStatus;
  sinceYear: number;
  pressure: number;
  /** Outstanding grievance (captured worlds, lost battles); survives truces and decays only in quiet peace. */
  grievance: number;
  /** Consecutive war reviews where at least one side could not field forces; drives exhaustion armistices. */
  stalemateReviews: number;
  exchanges: number;
  battles: number;
  /** Consecutive war reviews with no new orbital battle and no capture; at 50 a stalemate armistice ends the war. */
  quietReviews: number;
  /** relation.battles snapshot taken at the previous war review (or last capture/truce); absent only on pre-Task-2 saves before migration. */
  battlesAtReview?: number;
  ports?: [string, string];
  lastIncident?: { year: number; starId: string };
  lastExchangeYear?: number;
  lastChange?: SimEvent;
  latest?: SimEvent;
  /**
   * Stripped-save transport only: persistence.saveGame replaces the
   * duplicated `latest`/`lastChange` event objects with these ids (the events
   * array itself is always saved), and migration restores the objects from
   * sim.events then deletes the ids. Never present on a live relation.
   */
  latestId?: number;
  lastChangeId?: number;
}

export const relationNames: Record<RelationStatus, string> = {
  neutral: "No accord",
  accord: "Trade accord",
  rivalry: "Rivalry",
  war: "War",
  truce: "Truce",
};

export const tradeLegNames: Record<TradeVoyage["leg"], string> = {
  outbound: "Outbound to exchange",
  return: "Returning with imports",
  refused: "Returning with original cargo",
};

/**
 * Baseline militarization floor for a disposition, in [0,1]. Militarization
 * ratchets up with fighting and decays slowly in peace, but never below
 * this floor — a Militarist Directorate stays armed even at peace.
 */
export function dispositionMilitarizationFloor(disposition: string): number {
  switch (disposition) {
    case "Militarist":
      return 0.5;
    case "Expansionist":
      return 0.3;
    case "Scientific":
    case "Cooperative":
      return 0.15;
    default:
      return 0.15;
  }
}

export function newRelation(first: number, second: number, year: number): FactionRelation {
  return {
    factions: [first, second],
    status: "neutral",
    sinceYear: year,
    pressure: 0,
    grievance: 0,
    stalemateReviews: 0,
    exchanges: 0,
    battles: 0,
    quietReviews: 0,
    battlesAtReview: 0,
  };
}

export function initialRelations(
  factions: Faction[],
  year: number,
): FactionRelation[] {
  const ids = factions.map((faction) => faction.id).sort((a, b) => a - b);
  return ids.flatMap((first, index) =>
    ids.slice(index + 1).map((second) => newRelation(first, second, year)),
  );
}

/**
 * Numeric pair-key radix. Faction ids are assigned sequentially via
 * sim.factions.push, so every live id is a non-negative integer < 1e6 and the
 * key min(a, b) * 1e6 + max(a, b) is collision-free.
 */
const PAIR_KEY_BASE = 1_000_000;

interface RelationLookupCache {
  /** The relations array the map was built from (migration may replace it). */
  relations: readonly FactionRelation[];
  length: number;
  map: Map<number, FactionRelation>;
}

const relationLookupCache = new WeakMap<object, RelationLookupCache>();

function buildRelationLookupMap(
  relations: readonly FactionRelation[],
): Map<number, FactionRelation> {
  const map = new Map<number, FactionRelation>();
  for (const relation of relations) {
    const first = relation.factions[0];
    const second = relation.factions[1];
    // relationFor's scan matched only [min, max]-ordered pairs; malformed or
    // out-of-invariant rows stay reachable through the linear fallback below.
    if (first > second || first < 0 || second >= PAIR_KEY_BASE) continue;
    const key = first * PAIR_KEY_BASE + second;
    // First relation in array order wins, matching Array.prototype.find.
    if (!map.has(key)) map.set(key, relation);
  }
  return map;
}

export function relationFor(
  sim: Pick<Simulation, "relations">,
  a: number,
  b: number,
): FactionRelation | undefined {
  const relations = sim.relations;
  let cached = relationLookupCache.get(sim);
  if (
    !cached
    || cached.relations !== relations
    || cached.length !== relations.length
  ) {
    cached = {
      relations,
      length: relations.length,
      map: buildRelationLookupMap(relations),
    };
    relationLookupCache.set(sim, cached);
  }
  const first = a < b ? a : b;
  const second = a < b ? b : a;
  if (
    first < 0
    || second >= PAIR_KEY_BASE
    || !Number.isInteger(first)
    || !Number.isInteger(second)
  ) {
    // Out-of-invariant inputs preserve the original linear-scan semantics.
    return relations.find(
      (relation) =>
        relation.factions[0] === first && relation.factions[1] === second,
    );
  }
  return cached.map.get(first * PAIR_KEY_BASE + second);
}

/** Order-independent numeric key for an unordered faction pair (ids < 1e6 invariant). */
export function relationPairKey(a: number, b: number): number {
  const first = a < b ? a : b;
  const second = a < b ? b : a;
  if (first < 0 || second >= PAIR_KEY_BASE)
    throw new RangeError(`Faction id outside supported [0, 1e6) range: ${a}, ${b}`);
  return first * PAIR_KEY_BASE + second;
}

export interface RelationIndex {
  /** Numeric pair key -> relation object (the same objects in sim.relations; first wins on duplicates, like relationFor's find). */
  byPair: Map<number, FactionRelation>;
  /** Faction id -> its relations, in sim.relations order (dense-indexed by faction id). */
  byFaction: FactionRelation[][];
  /** War pairs as a snapshot at build time. Callers that must observe later status flips use indexedRelationFor/warEnemiesOf, which read live objects. */
  warPairs: Set<number>;
}

/**
 * Build an ephemeral index over a relations array for one review/programme
 * invocation. It is deliberately NOT persistent: reviews rebuild it each call,
 * so a pair pushed mid-interval by foundCivilization (or an array replaced by
 * migration) is never served stale — callers rebuild once per invocation,
 * after any founding, and the index holds the live relation objects so status
 * mutations made during the review are visible through the adjacency views.
 * `factionCount` pre-sizes the adjacency array; callers with a Simulation pass
 * sim.factions.length.
 */
export function buildRelationIndex(
  relations: readonly FactionRelation[],
  factionCount?: number,
): RelationIndex {
  const byPair = new Map<number, FactionRelation>();
  const byFaction: FactionRelation[][] =
    factionCount !== undefined ? new Array<FactionRelation[]>(factionCount) : [];
  const warPairs = new Set<number>();
  for (const relation of relations) {
    const [first, second] = relation.factions;
    if (first < 0 || second >= PAIR_KEY_BASE)
      throw new RangeError(`Faction id outside supported [0, 1e6) range: ${first}, ${second}`);
    const key = relationPairKey(first, second);
    if (!byPair.has(key)) byPair.set(key, relation);
    const firstList = byFaction[first];
    if (firstList) firstList.push(relation);
    else byFaction[first] = [relation];
    if (second !== first) {
      const secondList = byFaction[second];
      if (secondList) secondList.push(relation);
      else byFaction[second] = [relation];
    }
    if (relation.status === "war") warPairs.add(key);
  }
  return { byPair, byFaction, warPairs };
}

/** Indexed lookup with relationFor semantics (either argument order); misses — including the self pair — are undefined. */
export function indexedRelationFor(
  index: RelationIndex,
  a: number,
  b: number,
): FactionRelation | undefined {
  if (a === b) return undefined;
  return index.byPair.get(relationPairKey(a, b));
}

/** Factions currently at war with `factionId`, ascending. Reads live statuses, so flips made earlier in the same review count. */
export function warEnemiesOf(index: RelationIndex, factionId: number): number[] {
  const relations = index.byFaction[factionId];
  if (!relations) return [];
  const enemies: number[] = [];
  for (const relation of relations) {
    if (relation.status !== "war") continue;
    enemies.push(
      relation.factions[0] === factionId
        ? relation.factions[1]
        : relation.factions[0],
    );
  }
  enemies.sort((a, b) => a - b);
  return enemies;
}

export function canExport(inventory: Cargo, good: TradeGood, quantity: number) {
  return tradeGoods.every(
    (resource) =>
      inventory[resource] + 1e-9 >=
      freighterSupplies[resource] + (resource === good ? quantity : 0),
  );
}

export function offerFor(
  origin: Cargo,
  destination: Cargo,
): TradeOffer | undefined {
  const offered = tradeGoods.find(
    (good) =>
      origin[good] - destination[good] >= 2 * tradeLot &&
      canExport(origin, good, tradeLot),
  );
  if (!offered) return;
  const requested = tradeGoods.find(
    (good) =>
      destination[good] - origin[good] >= 2 * tradeLot &&
      canExport(destination, good, tradeLot),
  );
  if (requested) return { offered, requested, quantity: tradeLot };
}
