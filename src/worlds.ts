import type { Facility, FacilityKind, Hauler, Simulation, Star } from "./sim";

/** Orbital phase is measured in radians at the simulation epoch, 2200 CE. */
export const ORBIT_EPOCH = 2200;
export type WorldType =
  | "Terrestrial world"
  | "Ocean world"
  | "Desert world"
  | "Rocky world"
  | "Ice world"
  | "Lava world"
  | "Gas giant"
  | "Ice giant";
export interface World {
  id: string;
  index: number;
  name: string;
  type: WorldType;
  radiusAU: number;
  periodYears: number;
  phase: number;
  radiusKm: number;
  color: string;
  population: number;
  habitability: number;
  traits: string[];
  specialization: string;
  settled: boolean;
  /**
   * Remaining barren-world mantle in kt of ore. Lazily initialised on first
   * extraction (radiusAU * MANTLE_KT_PER_AU in sim.ts); habitable worlds
   * (habitability >= 0.3) never gain one and the field stays undefined.
   */
  mantleLeft?: number;
  /** True once a barren world's mantle has been fully broken down for materials. */
  consumed?: boolean;
}
export interface OrbitEndpoint {
  starId: string;
  worldIndex: number;
  orbitAU: number;
  phase: number;
}
export interface RouteHop {
  from: string;
  to: string;
  years: number;
}
export interface InterstellarRoute {
  origin: OrbitEndpoint;
  destination: OrbitEndpoint;
  /**
   * Hyperlane legs for voyages launched on the lane network. Older saves and
   * single-leg fixtures omit this and keep the original direct crossing.
   */
  hops?: RouteHop[];
}
export interface ActiveLeg {
  index: number;
  from: string;
  to: string;
  /** 0..1 progress within this leg. */
  progress: number;
  years: number;
}
const clampLegProgress = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
/**
 * Current lane leg for a ship at an overall voyage progress (0..1). Ships
 * without `route.hops` are legacy single-leg crossings from origin to
 * destination; a one-hop route behaves the same way.
 */
export function shipActiveLeg(
  ship: {
    origin: string;
    destination: string;
    progress: number;
    totalYears: number;
    route?: InterstellarRoute;
  },
  progress = ship.progress,
): ActiveLeg {
  const hops = Array.isArray(ship.route?.hops) ? ship.route!.hops : [];
  const clamped = clampLegProgress(progress);
  if (!hops.length) {
    return {
      index: 0,
      from: ship.origin,
      to: ship.destination,
      progress: clamped,
      years: Number.isFinite(ship.totalYears) ? Math.max(0, ship.totalYears) : 0,
    };
  }
  let sum = 0;
  for (const hop of hops) sum += Math.max(0, Number.isFinite(hop.years) ? hop.years : 0);
  const total =
    Number.isFinite(ship.totalYears) && ship.totalYears > 0 ? ship.totalYears : sum;
  const elapsed = clamped * total;
  let cumulative = 0;
  for (let i = 0; i < hops.length; i++) {
    const hop = hops[i];
    const years = Math.max(0, Number.isFinite(hop.years) ? hop.years : 0);
    const isLast = i === hops.length - 1;
    if (isLast || elapsed < cumulative + years - 1e-9) {
      const legProgress =
        years > 0
          ? Math.max(0, Math.min(1, (elapsed - cumulative) / years))
          : isLast
            ? 1
            : 0;
      return { index: i, from: hop.from, to: hop.to, progress: legProgress, years };
    }
    cumulative += years;
  }
  const last = hops[hops.length - 1];
  return {
    index: hops.length - 1,
    from: last.from,
    to: last.to,
    progress: 1,
    years: last.years,
  };
}
export type TransportMode = "ground" | "ascent" | "interplanetary";
const TAU = Math.PI * 2;
const COLORS: Record<WorldType, string> = {
  "Terrestrial world": "#73b6aa",
  "Ocean world": "#518fbc",
  "Desert world": "#cba773",
  "Rocky world": "#b09684",
  "Ice world": "#afcad6",
  "Lava world": "#ca7956",
  "Gas giant": "#c5a17d",
  "Ice giant": "#81b7cc",
};
function hash(text: string) {
  let n = 2166136261;
  for (const char of text) {
    n ^= char.charCodeAt(0);
    n = Math.imul(n, 16777619);
  }
  return n >>> 0;
}
function generator(seed: number) {
  let n = seed;
  return () => {
    let t = (n += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function worldPhase(world: World, year: number): number {
  return (
    (((world.phase + (TAU * (year - ORBIT_EPOCH)) / world.periodYears) % TAU) +
      TAU) %
    TAU
  );
}
export function orbitalPosition(world: World, year: number) {
  const phase = worldPhase(world, year);
  return {
    x: Math.cos(phase) * world.radiusAU,
    y: Math.sin(phase) * world.radiusAU,
  };
}
/**
 * Index of a star's habitable world: the ~30% orbital slot, clamped into the
 * generated count (1..12 worlds). Shared by createWorlds (generation) and
 * sim.ts syncHabitableWorld (post-intervention sync) so the two can never
 * disagree about which world carries the star's habitability.
 */
export function habitableWorldIndex(star: Star): number {
  const count = Math.max(1, Math.min(12, star.planets));
  return Math.min(count - 1, Math.max(0, Math.round(count * 0.3)));
}
function createWorlds(seed: number, star: Star): World[] {
  const random = generator(hash(`${seed}:${star.id}:planets`));
  if (star.id === "sol") {
    const bodies: Array<
      [string, WorldType, number, number, number, string, number, string[]]
    > = [
      [
        "Mercury",
        "Rocky world",
        0.387,
        0.241,
        2439,
        "#a79783",
        0.01,
        ["Airless", "Metal-rich crust", "Extreme thermal cycling"],
      ],
      [
        "Venus",
        "Desert world",
        0.723,
        0.615,
        6052,
        "#d4b987",
        0.03,
        ["Crushing atmosphere", "Sulfuric clouds", "Volcanic plains"],
      ],
      [
        "Earth",
        "Terrestrial world",
        1,
        1,
        6371,
        "#79b4b2",
        0.96,
        ["Liquid oceans", "Breathable atmosphere", "Terran cradle"],
      ],
      [
        "Mars",
        "Rocky world",
        1.524,
        1.881,
        3390,
        "#bc8065",
        0.32,
        ["Iron-rich regolith", "Thin atmosphere", "Industrial frontier"],
      ],
      [
        "Jupiter",
        "Gas giant",
        5.203,
        11.862,
        69911,
        "#c3a78b",
        0,
        ["Hydrogen atmosphere", "Deep gravity well", "Radiation belts"],
      ],
      [
        "Saturn",
        "Gas giant",
        9.537,
        29.457,
        58232,
        "#d5bf8d",
        0,
        ["Icy ring system", "Helium reservoirs", "Many moons"],
      ],
      [
        "Uranus",
        "Ice giant",
        19.191,
        84.02,
        25362,
        "#97cbd0",
        0,
        ["Methane clouds", "Extreme axial tilt", "Frozen outer system"],
      ],
      [
        "Neptune",
        "Ice giant",
        30.069,
        164.8,
        24622,
        "#719bc4",
        0,
        ["Supersonic winds", "Deep blue atmosphere", "Outer-system frontier"],
      ],
    ];
    return bodies.map(
      (
        [
          name,
          type,
          radiusAU,
          periodYears,
          radiusKm,
          color,
          habitability,
          traits,
        ],
        index,
      ) => ({
        id: `${star.id}-world-${index}`,
        index,
        name,
        type,
        radiusAU,
        periodYears,
        phase: random() * TAU,
        radiusKm,
        color,
        population: 0,
        habitability,
        traits,
        specialization: "Unsettled",
        settled: false,
      }),
    );
  }
  const count = Math.max(1, Math.min(12, star.planets));
  const habitableIndex = habitableWorldIndex(star);
  const offset = 0.82 + random() * 0.4;
  return Array.from({ length: count }, (_, index) => {
    const radiusAU =
      count === 1
        ? 0.82 + random() * 0.4
        : (0.22 + random() * 0.045) * 1.8 ** index * offset;
    let type: WorldType =
      index === habitableIndex
        ? random() < 0.23
          ? "Ocean world"
          : random() < 0.35
            ? "Desert world"
            : "Terrestrial world"
        : radiusAU < 0.35
          ? random() < 0.5
            ? "Lava world"
            : "Rocky world"
          : radiusAU > 9
            ? random() < 0.55
              ? "Ice giant"
              : "Ice world"
            : radiusAU > 2.8 && random() < 0.6
              ? "Gas giant"
              : radiusAU > 1.8
                ? "Ice world"
                : "Rocky world";
    const giant = type === "Gas giant" || type === "Ice giant";
    const habitability = giant
      ? 0
      : index === habitableIndex
        ? star.habitability
        : 0.01 + random() * 0.13;
    const radiusKm = giant ? 22000 + random() * 50000 : 1800 + random() * 5800;
    const traits =
      type === "Terrestrial world"
        ? ["Temperate climate", "Stable atmosphere", "Liquid water"]
        : type === "Ocean world"
          ? ["Global ocean", "Aquatic biosphere", "Few landmasses"]
          : type === "Desert world"
            ? ["Arid climate", "Subsurface ice", "Silicate dunes"]
            : type === "Lava world"
              ? ["Molten surface", "Active volcanism", "Rare metal deposits"]
              : type === "Gas giant"
                ? [
                    "Hydrogen atmosphere",
                    "Helium reservoirs",
                    "Deep gravity well",
                  ]
                : type === "Ice giant"
                  ? ["Methane atmosphere", "Frozen mantle", "Distant orbit"]
                  : type === "Ice world"
                    ? [
                        "Frozen surface",
                        "Subsurface ocean",
                        "Volatile deposits",
                      ]
                    : [
                        "Airless surface",
                        "Exposed mineral seams",
                        "Cratered terrain",
                      ];
    return {
      id: `${star.id}-world-${index}`,
      index,
      name: `${star.name} ${["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"][index]}`,
      type,
      radiusAU,
      periodYears: Math.sqrt(radiusAU ** 3),
      phase: random() * TAU,
      radiusKm,
      color: COLORS[type],
      population: 0,
      habitability,
      traits,
      specialization: "Unsettled",
      settled: false,
    };
  });
}
export function getWorlds(sim: Pick<Simulation, "seed">, star: Star): World[] {
  if (!Array.isArray(star.worlds) || star.worlds.length === 0)
    star.worlds = createWorlds(sim.seed, star);
  return star.worlds;
}
export function preferredWorld(star: Star, kind: FacilityKind): number {
  const worlds = star.worlds || [];
  if (worlds.length <= 1) return 0;
  if (star.id === "sol")
    return kind === "mine" ? 0 : kind === "refinery" ? 3 : 2;
  const home =
    [...worlds].sort((a, b) => b.habitability - a.habitability)[0]?.index ?? 0;
  const rocky = worlds.filter(
    (w) => w.type !== "Gas giant" && w.type !== "Ice giant",
  );
  const mine = rocky.find((w) => w.index !== home)?.index ?? home;
  const refinery =
    rocky.find((w) => w.index !== home && w.index !== mine)?.index ?? home;
  return kind === "mine" ? mine : kind === "refinery" ? refinery : home;
}
export function getFacilityWorld(star: Star, facility: Facility): number {
  const index = facility.worldIndex;
  return Number.isInteger(index) &&
    index >= 0 &&
    index < (star.worlds?.length || star.planets)
    ? index
    : preferredWorld(star, facility.kind);
}
export function getHaulerRoute(
  star: Star,
  hauler: Hauler,
): { originWorld: number; destinationWorld: number } {
  const origin = star.facilities.find((f) => f.id === hauler.origin),
    destination = star.facilities.find((f) => f.id === hauler.destination);
  return {
    originWorld:
      hauler.originWorld ?? (origin ? getFacilityWorld(star, origin) : 0),
    destinationWorld:
      hauler.destinationWorld ??
      (destination ? getFacilityWorld(star, destination) : 0),
  };
}
/** Facilities and population stay on their assigned worlds. Only this view summary is derived. */
export function syncWorlds(star: Star): void {
  if (!star.worlds) return;
  const labels: Record<FacilityKind, string> = {
    mine: "Mining",
    refinery: "Heavy industry",
    farm: "Agriculture",
    port: "Orbital trade",
    lab: "Research",
  };
  const weights = new Map<number, number>();
  for (const f of star.facilities) {
    const index = getFacilityWorld(star, f);
    weights.set(
      index,
      (weights.get(index) || 0) +
        (f.kind === "farm"
          ? 80
          : f.kind === "refinery"
            ? 12
            : f.kind === "mine"
              ? 4
              : f.kind === "lab"
                ? 3
                : 1),
    );
  }
  const total = [...weights.values()].reduce((n, v) => n + v, 0);
  for (const world of star.worlds) {
    const fs = star.facilities.filter(
      (f) => getFacilityWorld(star, f) === world.index,
    );
    world.settled = fs.length > 0 && !star.destroyed;
    world.specialization = world.settled
      ? [...new Set(fs.map((f) => labels[f.kind]))].join(" · ")
      : star.destroyed
        ? "Lost world"
        : "Unsettled";
    world.population =
      total > 0
        ? (star.population * (weights.get(world.index) || 0)) / total
        : 0;
  }
}
export function makeOrbitEndpoint(
  star: Star,
  worldIndex: number,
  year: number,
): OrbitEndpoint {
  const world = star.worlds[worldIndex] || star.worlds[0];
  return {
    starId: star.id,
    worldIndex: world?.index ?? 0,
    orbitAU: world?.radiusAU ?? 1,
    phase: world ? worldPhase(world, year) : 0,
  };
}
