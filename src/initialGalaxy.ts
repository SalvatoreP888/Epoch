/**
 * Fixed roster for a fresh galaxy's nine starting alien civilizations:
 * three major home powers on the other galactic home centres and six
 * single-world minor pockets (two in each alien home region).
 *
 * Everything here is static, deterministic data. Seeding never draws from
 * `sim.rng`; identities and rulers are derived from seed + faction id.
 */

export type InitialAlienTier = "major" | "minor";

export interface InitialAlienEntry {
  /** Index into `sim.stars` / `PRIMARY_SYSTEM_COUNT` primary systems. */
  readonly starIndex: number;
  /** Deterministic primary-system id for `starIndex`. */
  readonly starId: string;
  readonly name: string;
  readonly color: string;
  readonly disposition: string;
  readonly drive: number;
  readonly population: number;
  readonly defense: number;
  readonly description: string;
  readonly tier: InitialAlienTier;
  /** Major home powers start with developed facilities; minor pockets do not. */
  readonly developed: boolean;
}

interface InitialAlienSeed {
  starIndex: number;
  name: string;
  color: string;
  disposition: string;
  drive: number;
  population: number;
  defense: number;
  description: string;
  tier: InitialAlienTier;
}

const PRIMARY_IDS = ["sol", "arcturus", "vega", "tau-ceti"] as const;

/** Deterministic primary-system id for a star index (mirrors createSimulation). */
export function primaryStarId(index: number): string {
  return PRIMARY_IDS[index] ?? `star-${index}`;
}

const ROSTER: readonly InitialAlienSeed[] = [
  {
    starIndex: 1,
    name: "Ithari Dominion",
    color: "#e09a5a",
    disposition: "Militarist",
    drive: 0.27,
    population: 5600,
    defense: 125,
    description:
      "A martial star-power whose clan-fleets hold the Ashen Reach.",
    tier: "major",
  },
  {
    starIndex: 2,
    name: "Vellari Concord",
    color: "#8f9bff",
    disposition: "Scientific",
    drive: 0.24,
    population: 5200,
    defense: 110,
    description:
      "Patient star-scholars who chart the Lyra Passage from Vega.",
    tier: "major",
  },
  {
    starIndex: 3,
    name: "Ossari Compact",
    color: "#d987c9",
    disposition: "Cooperative",
    drive: 0.26,
    population: 5000,
    defense: 110,
    description:
      "A close-knit federation of guilds and farms in the Cetus Shoal.",
    tier: "major",
  },
  {
    starIndex: 17,
    name: "Khelt Freeholds",
    color: "#e6c35c",
    disposition: "Cooperative",
    drive: 0.2,
    population: 1200,
    defense: 60,
    description:
      "Independent homesteaders who farm the ash-fiords of the Ashen Reach under loose common law.",
    tier: "minor",
  },
  {
    starIndex: 25,
    name: "Tavren Remnant",
    color: "#67c9d8",
    disposition: "Cooperative",
    drive: 0.18,
    population: 900,
    defense: 55,
    description:
      "The last holdouts of a shattered armada, still guarding the old arsenals of the Ashen Reach.",
    tier: "minor",
  },
  {
    starIndex: 18,
    name: "Sevrin Choir",
    color: "#e07a7a",
    disposition: "Scientific",
    drive: 0.2,
    population: 1100,
    defense: 55,
    description:
      "A contemplative order whose observatories sing the Lyra Passage into harmony.",
    tier: "minor",
  },
  {
    starIndex: 26,
    name: "Uruun Clans",
    color: "#a7d36b",
    disposition: "Militarist",
    drive: 0.2,
    population: 1000,
    defense: 65,
    description:
      "Blood-sworn raider clans who carve their histories into the moons of the Lyra Passage.",
    tier: "minor",
  },
  {
    starIndex: 19,
    name: "Nacrean League",
    color: "#b99cf0",
    disposition: "Expansionist",
    drive: 0.21,
    population: 1300,
    defense: 60,
    description:
      "Pearl-fleets and tide-guilds bound by charter across the shallows of the Cetus Shoal.",
    tier: "minor",
  },
  {
    starIndex: 27,
    name: "Iskari Pilgrims",
    color: "#d8b38a",
    disposition: "Scientific",
    drive: 0.19,
    population: 850,
    defense: 55,
    description:
      "Wanderers following an ancestral beacon through the scattered isles of the Cetus Shoal.",
    tier: "minor",
  },
];

/**
 * Pure initial alien roster, fixed across seeds. Star indices resolve to their
 * primary-system ids deterministically; callers validate those stars against
 * the simulation before applying anything. Returns fresh copies so callers
 * cannot mutate the shared roster.
 */
export function initialAlienRoster(seed: number): InitialAlienEntry[] {
  // The roster is seed-invariant; accepted for API symmetry and future use.
  void seed;
  return ROSTER.map((entry) => ({
    ...entry,
    starId: primaryStarId(entry.starIndex),
    developed: entry.tier === "major",
  }));
}
