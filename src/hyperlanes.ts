/**
 * Hyperlane network, multi-hop voyage planning and jump-fuel helpers.
 *
 * Foundation contract: the travel-core implementation replaces the direct-leg
 * fallbacks below while keeping these exports stable for the simulation,
 * renderers and UI.
 */
import { distanceLY, shipSpeed, yearsFrom, type ShipKind, type Simulation, type Star } from "./sim";
import type { RouteHop } from "./worlds";

/** Deuterium (kt) spent from a port's stocks per hyperlane jump refuelled. */
export const FUEL_PER_JUMP = 5;
/** Systems closer than this many light-years are linked by local lanes. */
export const LANE_PROXIMITY_LY = 35;

export interface LaneEdge {
  a: string;
  b: string;
  distanceLY: number;
}
export interface LaneNeighbor {
  to: string;
  distanceLY: number;
}
export interface LaneGraph {
  edges: LaneEdge[];
  neighbors: Map<string, LaneNeighbor[]>;
}
export interface VoyagePlan {
  ok: boolean;
  hops: RouteHop[];
  totalYears: number;
  fuelCapacity: number;
  startingFuel: number;
  refuelStops: string[];
  /** Plain-language failure reason when ok is false. */
  reason?: string;
}

/** Jump charges a freshly launched ship carries before needing a refuel stop. */
export function fuelCapacityForKind(kind: ShipKind): number {
  switch (kind) {
    case "colony":
      return 3;
    case "troopTransport":
      return 3;
    case "warship":
      return 4;
    case "freighter":
    default:
      return 4;
  }
}

/** Deterministic lane edges over the primary (non-survey) stars. */
export function laneEdgesForStars(
  stars: ReadonlyArray<Pick<Star, "id" | "x" | "y">>,
): LaneEdge[] {
  // Replaced by travel-core; empty network until then.
  void stars;
  return [];
}

export function laneGraph(sim: Simulation): LaneGraph {
  const edges = laneEdgesForStars(
    sim.stars.filter((star) => !star.id.startsWith("survey-") && !star.destroyed),
  );
  const neighbors = new Map<string, LaneNeighbor[]>();
  for (const edge of edges) {
    const a = neighbors.get(edge.a);
    if (a) a.push({ to: edge.b, distanceLY: edge.distanceLY });
    else neighbors.set(edge.a, [{ to: edge.b, distanceLY: edge.distanceLY }]);
    const b = neighbors.get(edge.b);
    if (b) b.push({ to: edge.a, distanceLY: edge.distanceLY });
    else neighbors.set(edge.b, [{ to: edge.a, distanceLY: edge.distanceLY }]);
  }
  return { edges, neighbors };
}

export function planVoyage(
  sim: Simulation,
  origin: Star,
  destination: Star,
  owner: number,
  kind: ShipKind,
  options: { fuel?: number; reserveReturn?: boolean } = {},
): VoyagePlan {
  const fuelCapacity = fuelCapacityForKind(kind);
  const startingFuel = Math.max(
    0,
    Math.min(fuelCapacity, options.fuel ?? fuelCapacity),
  );
  const years = yearsFrom(distanceLY(origin, destination), shipSpeed(sim, owner));
  return {
    ok: true,
    hops: [{ from: origin.id, to: destination.id, years }],
    totalYears: years,
    fuelCapacity,
    startingFuel,
    refuelStops: [],
  };
}

export function previewVoyage(
  sim: Simulation,
  originId: string,
  destinationId: string,
  kind: ShipKind,
  owner?: number,
): VoyagePlan {
  const origin = sim.stars.find((star) => star.id === originId);
  const destination = sim.stars.find((star) => star.id === destinationId);
  if (!origin || !destination)
    return {
      ok: false,
      hops: [],
      totalYears: 0,
      fuelCapacity: fuelCapacityForKind(kind),
      startingFuel: 0,
      refuelStops: [],
      reason: "Choose two different star systems.",
    };
  if (origin.id === destination.id)
    return {
      ok: false,
      hops: [],
      totalYears: 0,
      fuelCapacity: fuelCapacityForKind(kind),
      startingFuel: 0,
      refuelStops: [],
      reason: "Choose two different star systems.",
    };
  return planVoyage(sim, origin, destination, owner ?? origin.owner, kind);
}
