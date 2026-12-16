/**
 * Empire identity cards and doctrine modifiers (fun-pass foundation stub).
 *
 * Neutral placeholder: every faction gets a minimal identity and all
 * modifiers at 1, consuming no RNG draws. Wave A replaces this module.
 */
import type { Faction, Simulation } from "./sim";
import type {
  DoctrineId,
  FactionIdentity,
  IdentityModifiers,
} from "./simApi";

export const DOCTRINES: Record<DoctrineId, { name: string; blurb: string }> = {
  swarm: { name: "Swarm", blurb: "Numbers over refinement." },
  elite: { name: "Elite", blurb: "Few hulls, each a hammer." },
  fortress: { name: "Fortress", blurb: "Hold the line and dig in." },
  mercantile: { name: "Mercantile", blurb: "Trade opens every door." },
  raider: { name: "Raider", blurb: "Strike first, strike fast." },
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

const neutralIdentity = (): FactionIdentity => ({
  originId: "neutral",
  origin: "Unwritten Origin",
  civics: [],
  traits: [],
  doctrine: "mercantile",
  techDeck: [],
});

export function initIdentity(sim: Simulation, faction: Faction): void {
  void sim;
  if (!faction.identity) faction.identity = neutralIdentity();
  if (!faction.mods) faction.mods = neutralModifiers();
}

export function identityOf(sim: Simulation, factionId: number): FactionIdentity {
  return sim.factions[factionId]?.identity ?? neutralIdentity();
}

export function doctrineName(id: DoctrineId): string {
  return DOCTRINES[id]?.name ?? id;
}
