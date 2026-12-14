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

export function relationFor(
  sim: Pick<Simulation, "relations">,
  a: number,
  b: number,
) {
  const first = Math.min(a, b);
  const second = Math.max(a, b);
  return sim.relations.find(
    (relation) =>
      relation.factions[0] === first && relation.factions[1] === second,
  );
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
