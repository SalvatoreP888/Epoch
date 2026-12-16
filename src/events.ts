/**
 * Mystery sites, archaeology digs and galaxy events (fun-pass foundation stub).
 *
 * Neutral placeholder: no sites are placed or progressed. Wave A replaces
 * this module.
 */
import type { Simulation } from "./sim";
import type { SimApi, Site, SiteKind } from "./simApi";

export function reviewEvents(sim: Simulation, api: SimApi): void {
  void sim;
  void api;
}

export function placeSite(
  sim: Simulation,
  starId: string,
  kind: SiteKind = "dig",
  owner?: number,
): boolean {
  void sim;
  void starId;
  void kind;
  void owner;
  return false;
}

export function activeSites(sim: Simulation, factionId?: number): Site[] {
  void sim;
  void factionId;
  return [];
}
