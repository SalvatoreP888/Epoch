/**
 * War support, negotiated peace, occupation and war aims
 * (fun-pass foundation stub).
 *
 * Neutral placeholder: occupation never affects output and war support is
 * left untouched. Wave A replaces this module.
 */
import type { Simulation, Star } from "./sim";
import type { FactionRelation } from "./diplomacy";
import type { SimApi, WarAimsInfo } from "./simApi";

export function reviewHomeFront(sim: Simulation, api: SimApi): void {
  void sim;
  void api;
}

export function occupationOutputFactor(star: Star): number {
  void star;
  return 1;
}

export function warExhaustion(sim: Simulation, factionId: number): number {
  const support = sim.factions[factionId]?.warSupport;
  const value =
    typeof support === "number" && Number.isFinite(support) ? support : 60;
  return Math.max(0, Math.min(100, 100 - value));
}

export function warAimsFor(
  sim: Simulation,
  relation: FactionRelation,
): WarAimsInfo {
  const attackerId = relation?.factions?.[0] ?? 0;
  const defenderId = relation?.factions?.[1] ?? 0;
  return {
    attackerId,
    defenderId,
    warName: "War",
    aims: [],
    progress: 0,
    attackerExhaustion: warExhaustion(sim, attackerId),
    defenderExhaustion: warExhaustion(sim, defenderId),
    peacePreview: "",
  };
}
