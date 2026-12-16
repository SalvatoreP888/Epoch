/**
 * Almanac, war records, battle reports and the Story Director feed
 * (fun-pass foundation stub).
 *
 * Neutral placeholder: every hook is a no-op and every getter returns an
 * empty/default result. Wave A replaces this module. Implementers must keep
 * noteEvent free of api.log calls (it is invoked from inside log()).
 */
import type { Faction, SimEvent, Simulation, Star } from "./sim";
import type { FactionRelation, RelationStatus } from "./diplomacy";
import type {
  AlmanacEntry,
  BattleRecord,
  CaptureSummary,
  HallEntry,
  OrbitalBattleSummary,
  PowerRanking,
  WarRecord,
} from "./simApi";

export function noteEvent(sim: Simulation, event: SimEvent): void {
  void sim;
  void event;
}

export function onOrbitalBattle(
  sim: Simulation,
  star: Star,
  info: OrbitalBattleSummary,
): void {
  void sim;
  void star;
  void info;
}

export function onCapture(
  sim: Simulation,
  star: Star,
  formerOwnerId: number,
  capturerId: number,
  info: CaptureSummary,
): void {
  void sim;
  void star;
  void formerOwnerId;
  void capturerId;
  void info;
}

export function onRelationChange(
  sim: Simulation,
  relation: FactionRelation,
  previous: RelationStatus,
  next: RelationStatus,
): void {
  void sim;
  void relation;
  void previous;
  void next;
}

export function onFactionFounded(
  sim: Simulation,
  faction: Faction,
  star: Star,
  parent?: Faction,
): void {
  void sim;
  void faction;
  void star;
  void parent;
}

export function onWorldConsumed(
  sim: Simulation,
  star: Star,
  worldName: string,
): void {
  void sim;
  void star;
  void worldName;
}

export function onCrisisSpawned(
  sim: Simulation,
  faction: Faction,
  kind: string,
): void {
  void sim;
  void faction;
  void kind;
}

export function onCrisisDefeated(sim: Simulation): void {
  void sim;
}

export function topStories(sim: Simulation, limit = 3): AlmanacEntry[] {
  void sim;
  void limit;
  return [];
}

export function factionTimeline(
  sim: Simulation,
  factionId: number,
  limit = 40,
): AlmanacEntry[] {
  void sim;
  void factionId;
  void limit;
  return [];
}

export function powerRankings(sim: Simulation): PowerRanking[] {
  void sim;
  return [];
}

export function hallOfFame(sim: Simulation): HallEntry[] {
  void sim;
  return [];
}

export function battleReports(sim: Simulation, limit = 40): BattleRecord[] {
  void sim;
  void limit;
  return [];
}

export function warsList(sim: Simulation): WarRecord[] {
  void sim;
  return [];
}

export function warForRelation(
  sim: Simulation,
  relation: FactionRelation,
): WarRecord | undefined {
  void sim;
  void relation;
  return undefined;
}

export function storiesForMap(sim: Simulation): AlmanacEntry[] {
  void sim;
  return [];
}

export function fleetNameFor(sim: Simulation, star: Star): string {
  void sim;
  return `${star?.name ?? "Unnamed"} Fleet`;
}
