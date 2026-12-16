/**
 * Eras, seasons and the endgame crisis (fun-pass foundation stub).
 *
 * Neutral placeholder: era is fixed at index 0 and no crisis is reviewed or
 * created. Wave A replaces this module.
 */
import type { Simulation } from "./sim";
import type { CrisisState, SimApi } from "./simApi";

export function reviewCrisis(sim: Simulation, api: SimApi): void {
  void sim;
  void api;
}

export function eraOf(sim: Simulation): {
  index: number;
  name: string;
  blurb: string;
} {
  void sim;
  return {
    index: 0,
    name: "Age of Sail",
    blurb: "The first voyages between the stars.",
  };
}

export function crisisOf(sim: Simulation): CrisisState | undefined {
  return sim.crisis;
}
