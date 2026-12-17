/**
 * Chain-galaxy generation contract.
 *
 * A fresh EPOCH galaxy is a real spiral distribution of stars joined by ONE
 * connected nearest-neighbour hyperlane chain: every star has at most two
 * chain links (one incoming, one outgoing) and every star is reachable by
 * hopping from star to star along that single route.
 */
import { diskArmPoint, diskPoint, morphology } from "./galacticSpace";

export const CHAIN_GALAXY_MIN_STARS = 1000;
export const CHAIN_GALAXY_MAX_STARS = 1400;

export interface ChainPoint {
  x: number;
  y: number;
  id?: string;
}

export interface ChainStarSeed {
  id: string;
  name: string;
  x: number;
  y: number;
  region: string;
  regionName: string;
  type: string;
  planets: number;
  richness: number;
  habitability: number;
}

export interface ChainHomeSlot {
  /** 0 = Terran Union; 1..9 = the nine starting alien roster entries in order. */
  factionSlot: number;
  starIndex: number;
  starId: string;
  name: string;
}

export interface ChainGalaxyPlan {
  starCount: number;
  stars: ChainStarSeed[];
  homes: ChainHomeSlot[];
  /** Indices into `stars` in hyperlane-chain order. */
  chain: number[];
}

/** Deterministic random star count for a seed, within the playable range. */
export function chainGalaxyStarCount(seed: number): number {
  let state = (seed ^ 0x6a09e667) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x45d9f3b) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x45d9f3b) >>> 0;
  const span = CHAIN_GALAXY_MAX_STARS - CHAIN_GALAXY_MIN_STARS + 1;
  return CHAIN_GALAXY_MIN_STARS + ((state >>> 0) % span);
}

/**
 * Build one nearest-neighbour chain through every point: each step jumps to
 * the closest not-yet-visited star (ties by id/index), then a small bounded
 * 2-opt pass uncrosses short detours so the single lane reads as a natural
 * thread through the galaxy. Deterministic for the same points/ids.
 */
export function buildNearestNeighborChain<T extends ChainPoint>(
  points: readonly T[],
): number[] {
  const n = points.length;
  if (n <= 1) return points.map((_, index) => index);
  if (n === 2) return [0, 1];
  const tieKey = (index: number) =>
    points[index].id ?? String(index).padStart(9, "0");
  let start = 0;
  for (let i = 1; i < n; i++) {
    const a = points[i];
    const b = points[start];
    if (
      a.x > b.x + 1e-12 ||
      (Math.abs(a.x - b.x) <= 1e-12 &&
        (a.y < b.y - 1e-12 ||
          (Math.abs(a.y - b.y) <= 1e-12 && tieKey(i) < tieKey(start))))
    )
      start = i;
  }
  const visited = new Uint8Array(n);
  const order = new Array<number>(n);
  order[0] = start;
  visited[start] = 1;
  let current = start;
  for (let step = 1; step < n; step++) {
    let best = -1;
    let bestDist = Infinity;
    const cx = points[current].x;
    const cy = points[current].y;
    for (let j = 0; j < n; j++) {
      if (visited[j]) continue;
      const dx = points[j].x - cx;
      const dy = points[j].y - cy;
      const dist = dx * dx + dy * dy;
      if (
        dist < bestDist - 1e-12 ||
        (Math.abs(dist - bestDist) <= 1e-12 &&
          best >= 0 &&
          tieKey(j) < tieKey(best))
      ) {
        bestDist = dist;
        best = j;
      }
    }
    if (best < 0) break;
    order[step] = best;
    visited[best] = 1;
    current = best;
  }
  const dist2 = (i: number, j: number) => {
    const dx = points[order[i]].x - points[order[j]].x;
    const dy = points[order[i]].y - points[order[j]].y;
    return dx * dx + dy * dy;
  };
  // Locally straighten the nearest-neighbour walk (bounded window keeps the
  // graph build fast on a full galaxy while removing visible zig-zags).
  const WINDOW = 24;
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (let i = 0; i < n - 2; i++) {
      for (let j = Math.min(n - 2, i + WINDOW); j >= i + 2; j--) {
        const before = dist2(i, i + 1) + dist2(j, j + 1);
        const after = dist2(i, j) + dist2(i + 1, j + 1);
        if (after + 1e-9 < before) {
          let lo = i + 1;
          let hi = j;
          while (lo < hi) {
            const tmp = order[lo];
            order[lo] = order[hi];
            order[hi] = tmp;
            lo++;
            hi--;
          }
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return order;
}

// ---------------------------------------------------------------------------
// Realistic spiral generator
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;

/** Spiral arm centre-lines stop short of the rim so scatter stays in bounds. */
const ARM_T_MAX = [0.86, 0.91, 0.93] as const;
/** Relative star budget per arm: two equal majors and the shorter spur. */
const ARM_WEIGHT_TOTAL = 2.55;
const MAX_ARM_RADIUS = 980;
const MAX_DISK_RADIUS = 960;
const BULGE_MAX_RADIUS = 170;
const CORE_RADIUS = 180;
const INNER_BAND_END = 540;
const SECTOR_COUNT = 6;
const HOME_SLOTS = 10;
const MIN_CURATED_NAMES = 96;

type Random = () => number;

/** 32-bit integer avalanche used to derive independent PRNG streams. */
function mix32(value: number): number {
  let x = value >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/** Independent mulberry32 stream for a given seed and salt. */
function seedStream(seed: number, salt: number): Random {
  const low = seed >>> 0;
  const high = Math.floor(seed / 4294967296) >>> 0;
  let state = mix32(
    low ^ Math.imul((salt + 1) | 0, 0x9e3779b1) ^ mix32(high + salt),
  );
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal draws (Box-Muller) on top of a uniform stream. */
function createGaussian(random: Random): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    const u = Math.max(random(), 1e-12);
    const v = random();
    const radius = Math.sqrt(-2 * Math.log(u));
    const angle = TAU * v;
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

// --- Regions: core + 2 radial bands x 6 angular sectors ---------------------

interface Region {
  id: string;
  name: string;
}

const CORE_REGION: Region = { id: "core", name: "Galactic Core" };

const INNER_SECTORS: readonly Region[] = [
  { id: "inner-0", name: "Orion Reach" },
  { id: "inner-1", name: "Perseus Verge" },
  { id: "inner-2", name: "Carina Expanse" },
  { id: "inner-3", name: "Cygnus Spur" },
  { id: "inner-4", name: "Vela Frontier" },
  { id: "inner-5", name: "Aquila Deep" },
];

const OUTER_SECTORS: readonly Region[] = [
  { id: "outer-0", name: "Norma Gate" },
  { id: "outer-1", name: "Scutum Rim" },
  { id: "outer-2", name: "Sagittarius Margin" },
  { id: "outer-3", name: "Outer Dark" },
  { id: "outer-4", name: "Helios Verge" },
  { id: "outer-5", name: "Eridanus Expanse" },
];

/**
 * Partition stars into the core disc plus two radial bands, and split each
 * band into six contiguous angular quantile wedges. Every region is a compact
 * wedge (local territory hulls) and stays populated for any arm phase.
 */
function assignRegions(
  positions: readonly { x: number; y: number }[],
): Region[] {
  const regions = new Array<Region>(positions.length);
  const bands: [number[], number[]] = [[], []];
  for (let i = 0; i < positions.length; i++) {
    const { x, y } = positions[i];
    const radius = Math.hypot(x, y);
    if (radius < CORE_RADIUS) regions[i] = CORE_REGION;
    else bands[radius < INNER_BAND_END ? 0 : 1].push(i);
  }
  for (let band = 0; band < 2; band++) {
    const members = bands[band];
    const names = band === 0 ? INNER_SECTORS : OUTER_SECTORS;
    members.sort((a, b) => {
      const angleA = Math.atan2(positions[a].y, positions[a].x);
      const angleB = Math.atan2(positions[b].y, positions[b].x);
      return angleA !== angleB ? angleA - angleB : a - b;
    });
    for (let rank = 0; rank < members.length; rank++) {
      const sector = Math.min(
        SECTOR_COUNT - 1,
        Math.floor((rank * SECTOR_COUNT) / members.length),
      );
      regions[members[rank]] = names[sector];
    }
  }
  return regions;
}

// --- Names ------------------------------------------------------------------

const RESERVED_HOME_NAMES: readonly string[] = [
  "Sol",
  "Arcturus",
  "Vega",
  "Tau Ceti",
  "Mizar",
  "Alcor",
  "Cursa",
  "Nashira",
  "Denebola",
  "Zosma",
];

/**
 * Hand-picked readable names: the legacy 96-star catalogue minus the reserved
 * home names, topped back up to 96 with outer-beacon names. None collide with
 * `RESERVED_HOME_NAMES`.
 */
const CURATED_STAR_NAMES: readonly string[] = [
  "Proxima Centauri",
  "Alpha Centauri",
  "Sirius",
  "Barnard’s Star",
  "Epsilon Eridani",
  "Ross 128",
  "Luyten",
  "Wolf 359",
  "Kepler-186",
  "Altair",
  "Rigel",
  "Deneb",
  "Antares",
  "Aldebaran",
  "Capella",
  "Procyon",
  "Betelgeuse",
  "Achernar",
  "Fomalhaut",
  "Bellatrix",
  "Polaris",
  "Spica",
  "Algol",
  "Mira",
  "Alnilam",
  "Castor",
  "Pollux",
  "Regulus",
  "Alhena",
  "Shaula",
  "Sargas",
  "Dubhe",
  "Alkaid",
  "Alioth",
  "Merak",
  "Phecda",
  "Megrez",
  "Rasalhague",
  "Enif",
  "Markab",
  "Scheat",
  "Algenib",
  "Alpheratz",
  "Mirach",
  "Almach",
  "Hamal",
  "Sheratan",
  "Menkar",
  "Diphda",
  "Sadalmelik",
  "Sadalsuud",
  "Ankaa",
  "Caph",
  "Schedar",
  "Ruchbah",
  "Segin",
  "Navi",
  "Eltanin",
  "Rastaban",
  "Thuban",
  "Kochab",
  "Pherkad",
  "Algieba",
  "Vindemiatrix",
  "Porrima",
  "Zavijava",
  "Zubenelgenubi",
  "Zubeneschamali",
  "Dschubba",
  "Acrab",
  "Girtab",
  "Kaus Australis",
  "Nunki",
  "Ascella",
  "Alnair",
  "Peacock",
  "Atria",
  "Rigil Kentaurus",
  "Hadar",
  "Mimosa",
  "Acrux",
  "Gacrux",
  "Naos",
  "Wezen",
  "Adhara",
  "Aludra",
  "Muliphein",
  "Unukalhai",
  "Ilyra",
  "Solas",
  "Taygeta",
  "Rhen",
  "Cyrene",
  "Matar",
  "Orison",
  "Sadalachbia",
];

const GREEK_LETTERS: readonly string[] = [
  "Alpha",
  "Beta",
  "Gamma",
  "Delta",
  "Epsilon",
  "Zeta",
  "Eta",
  "Theta",
  "Iota",
  "Kappa",
  "Lambda",
  "Mu",
  "Nu",
  "Xi",
  "Omicron",
  "Pi",
  "Rho",
  "Sigma",
  "Tau",
  "Upsilon",
  "Phi",
  "Chi",
  "Psi",
  "Omega",
];

const CONSTELLATION_GENITIVES: readonly string[] = [
  "Andromedae",
  "Aquilae",
  "Arae",
  "Aurigae",
  "Bootis",
  "Cancri",
  "Canis Majoris",
  "Canis Minoris",
  "Carinae",
  "Cassiopeiae",
  "Cephei",
  "Ceti",
  "Columbae",
  "Coronae Borealis",
  "Corvi",
  "Crateris",
  "Crucis",
  "Cygni",
  "Delphini",
  "Draconis",
  "Eridani",
  "Geminorum",
  "Gruis",
  "Herculis",
  "Hydrae",
  "Leonis",
  "Leporis",
  "Librae",
  "Lupi",
  "Lyncis",
  "Lyrae",
  "Ophiuchi",
  "Orionis",
  "Pavonis",
  "Pegasi",
  "Persei",
  "Phoenicis",
  "Piscium",
  "Puppis",
  "Sagittae",
  "Sagittarii",
  "Scorpii",
  "Serpentis",
  "Tauri",
  "Trianguli",
  "Ursae Majoris",
  "Ursae Minoris",
  "Velorum",
  "Virginis",
  "Aquarii",
  "Arietis",
  "Capricorni",
];

/** Deterministic catalogue-style name generator that never repeats a name. */
function createNameFactory(random: Random, used: Set<string>): () => string {
  return () => {
    for (let attempt = 0; attempt < 64; attempt++) {
      let candidate: string;
      switch (Math.floor(random() * 8)) {
        case 0:
          candidate = `Gliese ${1 + Math.floor(random() * 999)}`;
          break;
        case 1:
          candidate = `Kepler-${10 + Math.floor(random() * 9990)}`;
          break;
        case 2:
          candidate = `HD ${100 + Math.floor(random() * 99900)}`;
          break;
        case 3:
          candidate = `LHS ${1 + Math.floor(random() * 9999)}`;
          break;
        case 4:
          candidate = `Ross ${100 + Math.floor(random() * 900)} ${
            "ABCDEF"[Math.floor(random() * 6)]
          }`;
          break;
        case 5:
          candidate = `HIP ${1 + Math.floor(random() * 120000)}`;
          break;
        case 6:
          candidate = `Wolf ${1 + Math.floor(random() * 1999)}`;
          break;
        default:
          candidate = `${GREEK_LETTERS[Math.floor(random() * GREEK_LETTERS.length)]} ${
            CONSTELLATION_GENITIVES[
              Math.floor(random() * CONSTELLATION_GENITIVES.length)
            ]
          }`;
          break;
      }
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
    // Practically unreachable safety net: serial catalogue names never collide
    // with the Gliese 1..999 range above.
    let serial = 9001;
    while (used.has(`Gliese ${serial}`)) serial++;
    const fallback = `Gliese ${serial}`;
    used.add(fallback);
    return fallback;
  };
}

// --- Star attributes --------------------------------------------------------

const SPECTRAL_TYPES: readonly { type: string; weight: number }[] = [
  { type: "M-type red dwarf", weight: 0.42 },
  { type: "K-type orange dwarf", weight: 0.22 },
  { type: "G-type main sequence", weight: 0.16 },
  { type: "F-type main sequence", weight: 0.1 },
  { type: "A-type white star", weight: 0.06 },
  { type: "B-type blue giant", weight: 0.04 },
];

function pickSpectralType(random: Random): string {
  let roll = random();
  for (const entry of SPECTRAL_TYPES) {
    if (roll < entry.weight) return entry.type;
    roll -= entry.weight;
  }
  return SPECTRAL_TYPES[SPECTRAL_TYPES.length - 1].type;
}

// --- Minimum-separation spatial hash ---------------------------------------

/**
 * Fixed 8-unit grid; any star closer than the 6.5-8 unit minimum separation
 * falls in the same or an adjacent bucket, so 3x3 lookups are exact.
 */
class SeparationGrid {
  private static readonly CELL = 8;
  private static readonly OFFSET = 512;
  private static readonly STRIDE = 1024;
  private readonly buckets = new Map<number, number[]>();
  private readonly xs: number[] = [];
  private readonly ys: number[] = [];

  private key(cx: number, cy: number): number {
    return (
      (cx + SeparationGrid.OFFSET) * SeparationGrid.STRIDE +
      (cy + SeparationGrid.OFFSET)
    );
  }

  canPlace(x: number, y: number, separation: number): boolean {
    const cx = Math.floor(x / SeparationGrid.CELL);
    const cy = Math.floor(y / SeparationGrid.CELL);
    const limit = separation * separation;
    for (let ix = -1; ix <= 1; ix++) {
      for (let iy = -1; iy <= 1; iy++) {
        const bucket = this.buckets.get(this.key(cx + ix, cy + iy));
        if (!bucket) continue;
        for (const index of bucket) {
          const dx = this.xs[index] - x;
          const dy = this.ys[index] - y;
          if (dx * dx + dy * dy < limit) return false;
        }
      }
    }
    return true;
  }

  add(x: number, y: number): void {
    const index = this.xs.length;
    this.xs.push(x);
    this.ys.push(y);
    const bucketKey = this.key(
      Math.floor(x / SeparationGrid.CELL),
      Math.floor(y / SeparationGrid.CELL),
    );
    const bucket = this.buckets.get(bucketKey);
    if (bucket) bucket.push(index);
    else this.buckets.set(bucketKey, [index]);
  }
}

// --- Home placement ---------------------------------------------------------

/**
 * Pick one interior chain position per faction slot: ten shuffled windows
 * centred at (k + 0.5) * N / 10 with bounded seeded jitter (so neighbours stay
 * at least ~0.64 windows = 0.064N >= floor(N/18) apart), each window assigned
 * to a randomly shuffled factionSlot.
 */
function chooseHomePositions(chainLength: number, random: Random): number[] {
  const step = chainLength / HOME_SLOTS;
  const margin = Math.max(2, Math.floor(chainLength * 0.02));
  const minGap = Math.max(2, Math.floor(chainLength / 18));
  const jitter = step * 0.18;
  const windowToSlot = Array.from({ length: HOME_SLOTS }, (_, i) => i);
  for (let i = HOME_SLOTS - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = windowToSlot[i];
    windowToSlot[i] = windowToSlot[j];
    windowToSlot[j] = tmp;
  }
  const windows = new Array<number>(HOME_SLOTS);
  for (let window = 0; window < HOME_SLOTS; window++) {
    const base = (window + 0.5) * step;
    const offset = (random() * 2 - 1) * jitter;
    const raw = Math.round(base + offset);
    windows[window] = Math.min(chainLength - 1 - margin, Math.max(margin, raw));
  }
  const positionsBySlot = new Array<number>(HOME_SLOTS);
  for (let window = 0; window < HOME_SLOTS; window++)
    positionsBySlot[windowToSlot[window]] = windows[window];
  if (positionsAreSpread(positionsBySlot, chainLength, minGap))
    return positionsBySlot;
  // Safety net only: jittered windows are spread by construction.
  const fallback = new Array<number>(HOME_SLOTS);
  for (let window = 0; window < HOME_SLOTS; window++) {
    const position = Math.round((window + 0.5) * step);
    fallback[windowToSlot[window]] = Math.min(
      chainLength - 1 - margin,
      Math.max(margin, position),
    );
  }
  return fallback;
}

function positionsAreSpread(
  positionsBySlot: readonly number[],
  chainLength: number,
  minGap: number,
): boolean {
  const sorted = [...positionsBySlot].sort((a, b) => a - b);
  if (sorted[0] <= 0 || sorted[sorted.length - 1] >= chainLength - 1)
    return false;
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i] - sorted[i - 1] < minGap) return false;
  return true;
}

function applyHomes(
  baseStars: readonly ChainStarSeed[],
  chain: readonly number[],
  positionsBySlot: readonly number[],
  random: Random,
): { stars: ChainStarSeed[]; homes: ChainHomeSlot[] } {
  const stars = baseStars.map((star) => ({ ...star }));
  const homes: ChainHomeSlot[] = [];
  for (let slot = 0; slot < HOME_SLOTS; slot++) {
    const starIndex = chain[positionsBySlot[slot]];
    const star = stars[starIndex];
    const name = RESERVED_HOME_NAMES[slot];
    star.name = name;
    if (slot === 0) star.id = "sol";
    star.habitability = Math.max(star.habitability, 0.8 + random() * 0.09);
    star.planets = Math.max(star.planets, 4 + Math.floor(random() * 7));
    star.richness = Math.max(star.richness, 1 + random() * 0.85);
    homes.push({ factionSlot: slot, starIndex, starId: star.id, name });
  }
  return { stars, homes };
}

function sameOrder(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// --- Galaxy generator -------------------------------------------------------

/**
 * Build a deterministic, seed-random spiral galaxy:
 *  - ~17-19% central elongated gaussian bulge/bar (random bar rotation),
 *  - ~57.5-59.5% three logarithmic spiral arms sampled on `diskArmPoint`
 *    (two equal majors + shorter spur), gaussian scatter widening outward,
 *  - remaining ~21-27% smooth exponential inter-arm disk via `diskPoint`.
 * Every star respects a 6.5-8 unit minimum separation (spatial hash with mild
 * deterministic relaxation under crowding), receives one of 13 local sector
 * regions, a unique name and realistic stellar attributes. The single
 * nearest-neighbour chain then hosts ten randomly shuffled, well-spaced,
 * interior home systems (slot 0 = Sol, id "sol").
 */
export function generateChainGalaxy(seed: number): ChainGalaxyPlan {
  const count = chainGalaxyStarCount(seed);
  const random = seedStream(seed, 0x1a2b3c4d);
  const gaussian = createGaussian(random);
  const shape = morphology(seed);

  // Per-galaxy shape parameters (all derived from the independent PRNG).
  const barAngle = random() * Math.PI;
  const cosBar = Math.cos(barAngle);
  const sinBar = Math.sin(barAngle);
  const bulgeSigmaMajor = 80 + random() * 10;
  const bulgeSigmaMinor = 42 + random() * 8;
  const diskScale = 285 + random() * 70;
  const armAlongJitter = 6 + random() * 4;
  const minSeparation = 6.5 + random() * 1.5;
  const bulgeFraction = 0.17 + random() * 0.02;
  const armFraction = 0.575 + random() * 0.02;

  const bulgeCount = Math.round(count * bulgeFraction);
  const armCount = Math.round(count * armFraction);
  const diskCount = count - bulgeCount - armCount;
  const arm0Count = Math.round(armCount / ARM_WEIGHT_TOTAL);
  const arm1Count = Math.round(armCount / ARM_WEIGHT_TOTAL);
  const arm2Count = armCount - arm0Count - arm1Count;

  const bulgeLimit2 = BULGE_MAX_RADIUS * BULGE_MAX_RADIUS;
  const armLimit2 = MAX_ARM_RADIUS * MAX_ARM_RADIUS;
  const diskLimit2 = MAX_DISK_RADIUS * MAX_DISK_RADIUS;

  const drawBulge = (): { x: number; y: number } => {
    let x = 0;
    let y = 0;
    for (let attempt = 0; attempt < 48; attempt++) {
      const major = gaussian() * bulgeSigmaMajor;
      const minor = gaussian() * bulgeSigmaMinor;
      x = major * cosBar - minor * sinBar;
      y = major * sinBar + minor * cosBar;
      if (x * x + y * y <= bulgeLimit2) return { x, y };
    }
    const radius = Math.hypot(x, y) || 1;
    const limit = BULGE_MAX_RADIUS - 0.5;
    return { x: (x / radius) * limit, y: (y / radius) * limit };
  };

  const sampleArmT = (tMax: number): number => {
    for (;;) {
      const t = random() * tMax;
      // Mild weighting toward the inner arm (accept probability 1..0.7).
      if (random() >= 0.3 * (t / tMax)) return t;
    }
  };

  const drawArm = (arm: number): { x: number; y: number } => {
    const tMax = ARM_T_MAX[arm];
    let x = 0;
    let y = 0;
    for (let attempt = 0; attempt < 24; attempt++) {
      const t = sampleArmT(tMax);
      const center = diskArmPoint(seed, arm, t);
      const ahead = diskArmPoint(seed, arm, t + 0.002);
      let tx = ahead.x - center.x;
      let ty = ahead.y - center.y;
      const length = Math.hypot(tx, ty) || 1;
      tx /= length;
      ty /= length;
      const perpendicular = gaussian() * (14 + 36 * t);
      const along = (random() * 2 - 1) * armAlongJitter;
      x = center.x - ty * perpendicular + tx * along;
      y = center.y + tx * perpendicular + ty * along;
      if (x * x + y * y <= armLimit2) return { x, y };
    }
    const radius = Math.hypot(x, y) || 1;
    const limit = MAX_ARM_RADIUS - 4;
    return { x: (x / radius) * limit, y: (y / radius) * limit };
  };

  const drawDisk = (): { x: number; y: number } => {
    for (let attempt = 0; attempt < 64; attempt++) {
      const radius = -diskScale * Math.log(1 - random());
      if (radius > MAX_DISK_RADIUS) continue;
      const angle = random() * TAU;
      const point = diskPoint(
        shape,
        radius * Math.cos(angle),
        radius * Math.sin(angle),
      );
      if (point.x * point.x + point.y * point.y <= diskLimit2) return point;
    }
    const angle = random() * TAU;
    const radius = Math.min(diskScale, MAX_DISK_RADIUS * 0.8);
    return diskPoint(shape, radius * Math.cos(angle), radius * Math.sin(angle));
  };

  // Place every star with rejection against the minimum-separation grid.
  const grid = new SeparationGrid();
  const positions: { x: number; y: number }[] = [];
  const place = (sampler: () => { x: number; y: number }): void => {
    let candidate = sampler();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (attempt > 0) candidate = sampler();
      const separation =
        attempt < 56
          ? minSeparation
          : attempt < 84
            ? minSeparation * 0.82
            : minSeparation * 0.62;
      if (grid.canPlace(candidate.x, candidate.y, separation)) {
        grid.add(candidate.x, candidate.y);
        positions.push(candidate);
        return;
      }
    }
    // Freak-jam fallback: keep the exact requested star count.
    grid.add(candidate.x, candidate.y);
    positions.push(candidate);
  };

  for (let i = 0; i < bulgeCount; i++) place(drawBulge);
  for (let i = 0; i < arm0Count; i++) place(() => drawArm(0));
  for (let i = 0; i < arm1Count; i++) place(() => drawArm(1));
  for (let i = 0; i < arm2Count; i++) place(() => drawArm(2));
  for (let i = 0; i < diskCount; i++) place(drawDisk);

  // Unique readable names: 96 curated names, then generated catalogue names.
  const usedNames = new Set<string>(RESERVED_HOME_NAMES);
  const curated = CURATED_STAR_NAMES.slice(0, MIN_CURATED_NAMES);
  for (let i = curated.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = curated[i];
    curated[i] = curated[j];
    curated[j] = tmp;
  }
  const nextGeneratedName = createNameFactory(random, usedNames);
  const regions = assignRegions(positions);

  const stars: ChainStarSeed[] = [];
  for (let i = 0; i < count; i++) {
    const position = positions[i];
    const region = regions[i];
    let name: string;
    if (i < curated.length) {
      name = curated[i];
      usedNames.add(name);
    } else {
      name = nextGeneratedName();
    }
    stars.push({
      id: `star-${i}`,
      name,
      x: position.x,
      y: position.y,
      region: region.id,
      regionName: region.name,
      type: pickSpectralType(random),
      planets: 1 + Math.floor(random() * 10),
      richness: 0.65 + random() * 1.2,
      habitability: 0.08 + 0.82 * Math.pow(random(), 1.8),
    });
  }

  // Build the chain, place homes, then confirm the Sol id rename leaves the
  // physical chain order untouched (id tie-breaks only matter on exact ties).
  let chain = buildNearestNeighborChain(stars);
  let finalStars = stars;
  let finalHomes: ChainHomeSlot[] = [];
  let finalChain = chain;
  for (let attempt = 0; attempt < 4; attempt++) {
    const homeRandom = seedStream(seed, 0x51ed270b + attempt * 0x9e37);
    const positionsBySlot = chooseHomePositions(count, homeRandom);
    const applied = applyHomes(stars, chain, positionsBySlot, homeRandom);
    const nextChain = buildNearestNeighborChain(applied.stars);
    finalStars = applied.stars;
    finalHomes = applied.homes;
    finalChain = nextChain;
    if (sameOrder(chain, nextChain)) break;
    chain = nextChain;
  }

  return {
    starCount: count,
    stars: finalStars,
    homes: finalHomes,
    chain: finalChain,
  };
}
