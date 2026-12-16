/**
 * Named leaders, traits, stress and succession (fun-pass foundation stub).
 *
 * Neutral placeholder: leader modifiers all 1 and every hook is a no-op.
 * Wave A replaces this module.
 */
import type { Faction, Simulation } from "./sim";
import type { Leader, LeaderMods, LeaderRole, SimApi } from "./simApi";

const neutralLeaderMods = (): LeaderMods => ({
  aggression: 1,
  garrisonCap: 1,
  shipStrength: 1,
});

export function initLeaders(sim: Simulation, faction: Faction): void {
  void sim;
  if (!faction.leaderMods) faction.leaderMods = neutralLeaderMods();
}

export function reviewLeaders(sim: Simulation, api: SimApi): void {
  void sim;
  void api;
}

export function onLeaderBattle(
  sim: Simulation,
  attackerId: number,
  defenderId: number,
  attackerWon: boolean,
  starId: string,
): void {
  void sim;
  void attackerId;
  void defenderId;
  void attackerWon;
  void starId;
}

export function onLeaderCapture(
  sim: Simulation,
  capturerId: number,
  formerOwnerId: number,
  starId: string,
): void {
  void sim;
  void capturerId;
  void formerOwnerId;
  void starId;
}

export function leaderOf(
  sim: Simulation,
  factionId: number,
  role?: LeaderRole,
): Leader | undefined {
  void sim;
  void factionId;
  void role;
  return undefined;
}

export function currentLeaders(sim: Simulation, factionId: number): Leader[] {
  void sim;
  void factionId;
  return [];
}

export function leaderModsOf(sim: Simulation, factionId: number): LeaderMods {
  return sim.factions[factionId]?.leaderMods ?? neutralLeaderMods();
}
