/**
 * Chain-galaxy generation contract.
 *
 * A fresh EPOCH galaxy is a real spiral distribution of stars joined by ONE
 * connected nearest-neighbour hyperlane chain: every star has at most two
 * chain links (one incoming, one outgoing) and every star is reachable by
 * hopping from star to star along that single route.
 */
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

/**
 * Placeholder contract implementation; the galaxy-generation branch replaces
 * this with the full realistic spiral generator.
 */
export function generateChainGalaxy(seed: number): ChainGalaxyPlan {
  const count = chainGalaxyStarCount(seed);
  const stars: ChainStarSeed[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const angle = t * Math.PI * 2 * 6 + seed * 0.01;
    const radius = 80 + t * 820;
    stars.push({
      id: `star-${i}`,
      name: `Star ${i + 1}`,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius * 0.72,
      region: "sector-0",
      regionName: "Galactic Core",
      type: "G-type main sequence",
      planets: 4,
      richness: 1,
      habitability: 0.5,
    });
  }
  const chain = buildNearestNeighborChain(stars);
  const homes: ChainHomeSlot[] = [];
  for (let slot = 0; slot < 10; slot++) {
    const position = Math.min(
      chain.length - 2,
      Math.max(1, Math.round(((slot + 0.5) * chain.length) / 10)),
    );
    const starIndex = chain[position];
    const star = stars[starIndex];
    if (slot === 0) star.id = "sol";
    homes.push({
      factionSlot: slot,
      starIndex,
      starId: star.id,
      name: slot === 0 ? "Sol" : star.name,
    });
  }
  return { starCount: stars.length, stars, homes, chain };
}
