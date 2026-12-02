import type { Hauler, Ship, Simulation, Star } from "../sim";

// The engine commits inventory and arrivals in 0.1-year steps. The atlas can
// draw the fraction of a step already elapsed without advancing the ledger.
function inFlight<T extends Ship | Hauler>(carrier: T, elapsed: number): T {
  return {
    ...carrier,
    progress: Math.min(1, carrier.progress + elapsed / carrier.totalYears),
  };
}

export function presentAtlas(sim: Simulation, star: Star) {
  const elapsed = Math.max(0, sim.remainder);
  if (elapsed === 0) return { sim, star };
  const focus = {
    ...star,
    haulers: star.haulers.map((hauler) => inFlight(hauler, elapsed)),
  };
  return {
    star: focus,
    sim: {
      ...sim,
      year: sim.year + elapsed,
      remainder: 0,
      ships: sim.ships.map((ship) => inFlight(ship, elapsed)),
      stars: sim.stars.map((system) => (system === star ? focus : system)),
    },
  };
}
