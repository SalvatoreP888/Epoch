/**
 * Chain-galaxy generation contract.
 *
 * A fresh EPOCH galaxy is a real spiral distribution of stars joined by a
 * deterministic, planar, sparse Stellaris-style hyperlane web: a Delaunay
 * triangulation supplies non-crossing local candidate lanes, its Euclidean
 * minimum spanning tree guarantees one connected network, and the shortest
 * remaining candidate lanes are added up to ~1.38 lanes per star with a
 * degree cap so the map has branches, junctions, loops and chokepoints.
 */
import {
  diskArmPoint,
  diskPoint,
  LIGHT_YEARS_PER_UNIT,
  morphology,
} from "./galacticSpace";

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
  /** Planar hyperlane web over `stars` (input indices; a < b; sorted by a, b). */
  lanes: HyperlaneLink[];
}

/** One hyperlane edge between two points (indices into the input array). */
export interface HyperlaneLink {
  a: number;
  b: number;
  distanceLY: number;
}

/** Lanes per star in the web (average degree = 2 * factor = 2.76). */
const WEB_TARGET_FACTOR = 1.38;
/** Maximum lanes incident to any star (MST bridges are always kept). */
const WEB_MAX_DEGREE = 5;
/** Relative tolerance for the in-circle predicate (cocircular = outside). */
const INCIRCLE_EPSILON = 1e-12;

interface WeightedEdge {
  a: number;
  b: number;
  len2: number;
}

/**
 * True when point p lies strictly inside the circumcircle of the CCW triangle
 * (a, b, c), using a relative tolerance so cocircular points count as outside.
 */
function pointInsideCircumcircle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  px: number,
  py: number,
): boolean {
  const adx = ax - px;
  const ady = ay - py;
  const bdx = bx - px;
  const bdy = by - py;
  const cdx = cx - px;
  const cdy = cy - py;
  const abdet = adx * bdy - bdx * ady;
  const bcdet = bdx * cdy - cdx * bdy;
  const cadet = cdx * ady - adx * cdy;
  const alift = adx * adx + ady * ady;
  const blift = bdx * bdx + bdy * bdy;
  const clift = cdx * cdx + cdy * cdy;
  const det = alift * bcdet + blift * cadet + clift * abdet;
  const permanent =
    alift * (Math.abs(bdx * cdy) + Math.abs(cdx * bdy)) +
    blift * (Math.abs(cdx * ady) + Math.abs(adx * cdy)) +
    clift * (Math.abs(adx * bdy) + Math.abs(bdx * ady));
  return det > INCIRCLE_EPSILON * permanent;
}

/**
 * Deterministic Bowyer-Watson Delaunay triangulation returning unique
 * undirected edge pairs over the input indices. Points must be finite and
 * distinct for a non-degenerate triangulation; duplicate or collinear inputs
 * simply contribute fewer real triangles and are repaired by the MST fallback.
 */
function delaunayEdges(
  xs: Float64Array,
  ys: Float64Array,
): Array<[number, number]> {
  const n = xs.length;
  if (n < 2) return [];
  if (n === 2) return [[0, 1]];
  let minX = xs[0];
  let maxX = xs[0];
  let minY = ys[0];
  let maxY = ys[0];
  for (let i = 1; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const r = span * 64;
  const total = n + 3;
  const vx = new Float64Array(total);
  const vy = new Float64Array(total);
  vx.set(xs);
  vy.set(ys);
  // Super-triangle (CCW) enclosing the bounding box by a wide margin.
  const s0 = n;
  const s1 = n + 1;
  const s2 = n + 2;
  vx[s0] = cx - 2 * r;
  vy[s0] = cy - r;
  vx[s1] = cx + 2 * r;
  vy[s1] = cy - r;
  vx[s2] = cx;
  vy[s2] = cy + 3 * r;

  const capacity = 2 * n + 16;
  const tris = new Int32Array(capacity * 3);
  let triCount = 1;
  tris[0] = s0;
  tris[1] = s1;
  tris[2] = s2;
  // Directed cavity boundary edges keyed by undirected edge (min*total+max).
  const boundary = new Map<number, number>();

  const toggleBoundary = (u: number, v: number): void => {
    const lo = u < v ? u : v;
    const hi = u < v ? v : u;
    const key = lo * total + hi;
    if (boundary.has(key)) boundary.delete(key);
    else boundary.set(key, u * total + v);
  };

  for (let i = 0; i < n; i++) {
    const px = xs[i];
    const py = ys[i];
    boundary.clear();
    let badCount = 0;
    for (let t = 0; t < triCount; ) {
      const base = t * 3;
      const a = tris[base];
      const b = tris[base + 1];
      const c = tris[base + 2];
      if (
        pointInsideCircumcircle(
          vx[a],
          vy[a],
          vx[b],
          vy[b],
          vx[c],
          vy[c],
          px,
          py,
        )
      ) {
        toggleBoundary(a, b);
        toggleBoundary(b, c);
        toggleBoundary(c, a);
        const lastBase = (triCount - 1) * 3;
        tris[base] = tris[lastBase];
        tris[base + 1] = tris[lastBase + 1];
        tris[base + 2] = tris[lastBase + 2];
        triCount--;
        badCount++;
      } else {
        t++;
      }
    }
    if (badCount === 0) continue;
    for (const directed of boundary.values()) {
      const u = Math.floor(directed / total);
      const v = directed % total;
      const cross =
        (vx[v] - vx[u]) * (py - vy[u]) - (vy[v] - vy[u]) * (px - vx[u]);
      let triBase = triCount * 3;
      if (cross > 0) {
        tris[triBase++] = u;
        tris[triBase++] = v;
        tris[triBase] = i;
        triCount++;
      } else if (cross < 0) {
        tris[triBase++] = v;
        tris[triBase++] = u;
        tris[triBase] = i;
        triCount++;
      }
      // cross === 0: degenerate sliver, skip.
    }
  }

  const seen = new Set<number>();
  const pairs: Array<[number, number]> = [];
  const addPair = (u: number, v: number): void => {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = a * n + b;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push([a, b]);
  };
  for (let t = 0; t < triCount; t++) {
    const a = tris[t * 3];
    const b = tris[t * 3 + 1];
    const c = tris[t * 3 + 2];
    if (a >= n || b >= n || c >= n) continue;
    addPair(a, b);
    addPair(b, c);
    addPair(c, a);
  }
  return pairs;
}

/** Complete-graph Prim MST fallback for degenerate triangulations only. */
function completeMstEdges(xs: Float64Array, ys: Float64Array): WeightedEdge[] {
  const n = xs.length;
  const edges: WeightedEdge[] = [];
  if (n <= 1) return edges;
  const inTree = new Uint8Array(n);
  const best = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1);
  inTree[0] = 1;
  for (let j = 1; j < n; j++) {
    const dx = xs[j] - xs[0];
    const dy = ys[j] - ys[0];
    best[j] = dx * dx + dy * dy;
    from[j] = 0;
  }
  for (let added = 1; added < n; added++) {
    let pick = -1;
    for (let j = 0; j < n; j++) {
      if (inTree[j]) continue;
      if (
        pick < 0 ||
        best[j] < best[pick] ||
        (best[j] === best[pick] && j < pick)
      )
        pick = j;
    }
    if (pick < 0) break;
    inTree[pick] = 1;
    const source = from[pick];
    edges.push({
      a: Math.min(source, pick),
      b: Math.max(source, pick),
      len2: best[pick],
    });
    for (let j = 0; j < n; j++) {
      if (inTree[j]) continue;
      const dx = xs[pick] - xs[j];
      const dy = ys[pick] - ys[j];
      const d2 = dx * dx + dy * dy;
      if (d2 < best[j]) {
        best[j] = d2;
        from[j] = pick;
      }
    }
  }
  return edges;
}

/**
 * Stellaris-style hyperlane web: a sparse, planar, connected, deterministic
 * network of lanes between nearby stars.
 *
 *  1. Bowyer-Watson Delaunay triangulation gives non-crossing local candidate
 *     lanes between neighbouring stars.
 *  2. Kruskal's Euclidean MST over those candidates is always kept, so every
 *     star is reachable in one connected network (even sparse rim stars).
 *  3. The shortest remaining Delaunay lanes are added up to
 *     round(WEB_TARGET_FACTOR * N) total lanes, skipping any that would push a
 *     star above WEB_MAX_DEGREE lanes. The result is a planar subset of the
 *     triangulation with branches, junctions, loops and a few rim leaves.
 *
 * Output edges use input indices with a < b, sorted by (a, b), and distanceLY
 * = Euclidean distance * LIGHT_YEARS_PER_UNIT. Topology depends only on point
 * coordinates and indices (never ids or object identity).
 */
export function buildHyperlaneWeb<T extends ChainPoint>(
  points: readonly T[],
): HyperlaneLink[] {
  const n = points.length;
  if (n <= 1) return [];
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = points[i].x;
    ys[i] = points[i].y;
  }
  const edgeKey = (a: number, b: number): number => a * n + b;
  const candidates: WeightedEdge[] = [];
  const seen = new Set<number>();
  for (const [u, v] of delaunayEdges(xs, ys)) {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const dx = xs[a] - xs[b];
    const dy = ys[a] - ys[b];
    const len2 = dx * dx + dy * dy;
    if (!(len2 > 0)) continue;
    const key = edgeKey(a, b);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ a, b, len2 });
  }
  candidates.sort((x, y) => x.len2 - y.len2 || x.a - y.a || x.b - y.b);

  // Kruskal Euclidean MST over the Delaunay candidates.
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (node: number): number => {
    let root = node;
    while (parent[root] !== root) root = parent[root];
    let at = node;
    while (parent[at] !== root) {
      const next = parent[at];
      parent[at] = root;
      at = next;
    }
    return root;
  };
  const mstKeys = new Set<number>();
  const mst: WeightedEdge[] = [];
  for (const edge of candidates) {
    const ra = find(edge.a);
    const rb = find(edge.b);
    if (ra === rb) continue;
    parent[ra] = rb;
    mst.push(edge);
    mstKeys.add(edgeKey(edge.a, edge.b));
    if (mst.length === n - 1) break;
  }
  // Safety net for degenerate inputs (collinear / duplicate coordinates) where
  // the triangulation cannot span every star on its own: extend the forest to
  // a spanning tree with the cheapest complete-graph edges that join separate
  // components (never creates a cycle).
  if (mst.length < n - 1) {
    const fallbackParent = new Int32Array(n);
    for (let i = 0; i < n; i++) fallbackParent[i] = i;
    const fallbackFind = (node: number): number => {
      let root = node;
      while (fallbackParent[root] !== root) root = fallbackParent[root];
      let at = node;
      while (fallbackParent[at] !== root) {
        const next = fallbackParent[at];
        fallbackParent[at] = root;
        at = next;
      }
      return root;
    };
    for (const edge of mst) {
      const ra = fallbackFind(edge.a);
      const rb = fallbackFind(edge.b);
      if (ra !== rb) fallbackParent[ra] = rb;
    }
    const fallback = completeMstEdges(xs, ys).sort(
      (x, y) => x.len2 - y.len2 || x.a - y.a || x.b - y.b,
    );
    for (const edge of fallback) {
      if (mst.length === n - 1) break;
      const key = edgeKey(edge.a, edge.b);
      if (mstKeys.has(key)) continue;
      const ra = fallbackFind(edge.a);
      const rb = fallbackFind(edge.b);
      if (ra === rb) continue;
      fallbackParent[ra] = rb;
      mstKeys.add(key);
      mst.push(edge);
    }
  }

  const chosen: WeightedEdge[] = [];
  const degree = new Int32Array(n);
  for (const edge of mst) {
    chosen.push(edge);
    degree[edge.a]++;
    degree[edge.b]++;
  }
  const target = Math.max(
    chosen.length,
    Math.round(WEB_TARGET_FACTOR * n),
  );
  for (const edge of candidates) {
    if (chosen.length >= target) break;
    if (mstKeys.has(edgeKey(edge.a, edge.b))) continue;
    if (
      degree[edge.a] >= WEB_MAX_DEGREE ||
      degree[edge.b] >= WEB_MAX_DEGREE
    )
      continue;
    chosen.push(edge);
    degree[edge.a]++;
    degree[edge.b]++;
  }
  chosen.sort((x, y) => x.a - y.a || x.b - y.b);
  return chosen.map((edge) => ({
    a: edge.a,
    b: edge.b,
    distanceLY: Math.sqrt(edge.len2) * LIGHT_YEARS_PER_UNIT,
  }));
}

const hopCache = new WeakMap<object, Map<string, Map<string, number>>>();
/**
 * Unweighted hyperlane hop distances from `fromId` over the current lane
 * graph. Cached per graph instance so route/planner calls are O(1) later.
 */
export function hopDistancesFrom(
  graph: {
    neighbors: Map<string, Array<{ to: string }>>;
  },
  fromId: string,
): Map<string, number> {
  let bySource = hopCache.get(graph);
  if (!bySource) {
    bySource = new Map();
    hopCache.set(graph, bySource);
  }
  const cached = bySource.get(fromId);
  if (cached) return cached;
  const distances = new Map<string, number>([[fromId, 0]]);
  const queue: string[] = [fromId];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    const next = (distances.get(current) ?? 0) + 1;
    for (const neighbor of graph.neighbors.get(current) ?? []) {
      if (distances.has(neighbor.to)) continue;
      distances.set(neighbor.to, next);
      queue.push(neighbor.to);
    }
  }
  bySource.set(fromId, distances);
  return distances;
}

/** Deterministic random star count for a seed, within the playable range. */
export function chainGalaxyStarCount(seed: number): number {
  let state = (seed ^ 0x6a09e667) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x45d9f3b) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x45d9f3b) >>> 0;
  const span = CHAIN_GALAXY_MAX_STARS - CHAIN_GALAXY_MIN_STARS + 1;
  return CHAIN_GALAXY_MIN_STARS + ((state >>> 0) % span);
}

type ChainStartMode = "rightmost" | "leftmost" | "topmost" | "bottommost";
const CHAIN_START_MODES: readonly ChainStartMode[] = [
  "rightmost",
  "leftmost",
  "topmost",
  "bottommost",
];
const CHAIN_CANDIDATE_NEIGHBOURS = 24;
const CHAIN_OPT_EPSILON = 1e-9;

/** Deterministic extreme starting star for one greedy nearest-neighbour walk. */
function chainStartIndex<T extends ChainPoint>(
  points: readonly T[],
  mode: ChainStartMode,
  tieKey: (index: number) => string,
): number {
  let start = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i];
    const b = points[start];
    const tie = tieKey(i) < tieKey(start);
    let better: boolean;
    if (mode === "rightmost") {
      better =
        a.x > b.x + 1e-12 ||
        (Math.abs(a.x - b.x) <= 1e-12 &&
          (a.y < b.y - 1e-12 ||
            (Math.abs(a.y - b.y) <= 1e-12 && tie)));
    } else if (mode === "leftmost") {
      better =
        a.x < b.x - 1e-12 ||
        (Math.abs(a.x - b.x) <= 1e-12 &&
          (a.y < b.y - 1e-12 ||
            (Math.abs(a.y - b.y) <= 1e-12 && tie)));
    } else if (mode === "topmost") {
      better =
        a.y > b.y + 1e-12 ||
        (Math.abs(a.y - b.y) <= 1e-12 &&
          (a.x < b.x - 1e-12 ||
            (Math.abs(a.x - b.x) <= 1e-12 && tie)));
    } else {
      better =
        a.y < b.y - 1e-12 ||
        (Math.abs(a.y - b.y) <= 1e-12 &&
          (a.x < b.x - 1e-12 ||
            (Math.abs(a.x - b.x) <= 1e-12 && tie)));
    }
    if (better) start = i;
  }
  return start;
}

/** Greedy nearest-neighbour walk: each step visits the closest unvisited star. */
function greedyNearestNeighborOrder<T extends ChainPoint>(
  points: readonly T[],
  start: number,
  tieKey: (index: number) => string,
): number[] {
  const n = points.length;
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
  return order;
}

/**
 * Exact k nearest neighbours for every point (one O(N^2) pass), stored as a
 * flat n x k table sorted by distance then input index.
 */
function nearestNeighborCandidateLists(
  xs: Float64Array,
  ys: Float64Array,
  k: number,
): Int32Array {
  const n = xs.length;
  const lists = new Int32Array(n * k).fill(-1);
  const dists = new Float64Array(n * k);
  for (let i = 0; i < n; i++) {
    const base = i * k;
    const xi = xs[i];
    const yi = ys[i];
    let count = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const dx = xs[j] - xi;
      const dy = ys[j] - yi;
      const d2 = dx * dx + dy * dy;
      if (count === k && d2 >= dists[base + k - 1]) continue;
      let slot = count < k ? count : k - 1;
      while (slot > 0 && dists[base + slot - 1] > d2) {
        dists[base + slot] = dists[base + slot - 1];
        lists[base + slot] = lists[base + slot - 1];
        slot--;
      }
      dists[base + slot] = d2;
      lists[base + slot] = j;
      if (count < k) count++;
    }
  }
  return lists;
}

function chainOrderLength(
  xs: Float64Array,
  ys: Float64Array,
  order: readonly number[],
): number {
  let total = 0;
  for (let i = 0; i < order.length - 1; i++) {
    const a = order[i];
    const b = order[i + 1];
    const dx = xs[a] - xs[b];
    const dy = ys[a] - ys[b];
    total += Math.sqrt(dx * dx + dy * dy);
  }
  return total;
}

/**
 * Untangle one open path with unbounded (candidate-list) 2-opt plus a
 * single-star relocation pass, iterated until neither finds an improvement.
 *
 * 2-opt reversals considered for the edge (a, b) at position i:
 *  - internal: for c among a's nearest spatial neighbours, reverse the slice
 *    between b and c (both forward and backward along the path), replacing
 *    (a, b) + (c, d) with (a, c) + (b, d);
 *  - endpoint: link the path start to b or a to the path end whenever that
 *    shortens the boundary edge (suffix/prefix reversal).
 * Relocation lifts one star out of the path and reinserts it beside one of
 * its nearest spatial neighbours (or at an end) when total length drops.
 */
function straightenChainOrder(
  xs: Float64Array,
  ys: Float64Array,
  near: Int32Array,
  k: number,
  initialOrder: readonly number[],
): number[] {
  const n = initialOrder.length;
  const order = initialOrder.slice();
  const pos = new Int32Array(n);
  for (let i = 0; i < n; i++) pos[order[i]] = i;
  const EPS = CHAIN_OPT_EPSILON;
  const distance = (a: number, b: number) => {
    const dx = xs[a] - xs[b];
    const dy = ys[a] - ys[b];
    return Math.sqrt(dx * dx + dy * dy);
  };
  const reverse = (left: number, right: number) => {
    let lo = left;
    let hi = right;
    while (lo < hi) {
      const x = order[lo];
      const y = order[hi];
      order[lo] = y;
      order[hi] = x;
      pos[y] = lo;
      pos[x] = hi;
      lo++;
      hi--;
    }
  };

  const twoOptSweep = (): boolean => {
    let improvedAny = false;
    for (let pass = 0; pass < 12; pass++) {
      let improved = false;
      for (let i = 0; i < n - 1; i++) {
        const a = order[i];
        const b = order[i + 1];
        const ab = distance(a, b);
        // Prefix reversal: connect the path start to b instead of (a, b).
        if (i > 0 && distance(order[0], b) + EPS < ab) {
          reverse(0, i);
          improved = true;
          continue;
        }
        // Suffix reversal: connect a to the path end instead of (a, b).
        if (i + 1 < n - 1 && distance(a, order[n - 1]) + EPS < ab) {
          reverse(i + 1, n - 1);
          improved = true;
          continue;
        }
        const base = a * k;
        for (let q = 0; q < k; q++) {
          const c = near[base + q];
          if (c < 0) break;
          const j = pos[c];
          if (j >= i + 2) {
            // Forward reversal of order[i+1..j]: (a, b) + (c, d) -> (a, c) + (b, d).
            if (j === n - 1) {
              if (distance(a, c) + EPS < ab) {
                reverse(i + 1, j);
                improved = true;
                break;
              }
            } else {
              const d = order[j + 1];
              if (
                distance(a, c) + distance(b, d) + EPS <
                ab + distance(c, d)
              ) {
                reverse(i + 1, j);
                improved = true;
                break;
              }
            }
          } else if (j <= i - 2) {
            // Backward reversal of order[j+1..i]: (c, x) + (a, b) -> (c, a) + (x, b).
            const x = order[j + 1];
            if (
              distance(c, a) + distance(x, b) + EPS <
              distance(c, x) + ab
            ) {
              reverse(j + 1, i);
              improved = true;
              break;
            }
          }
        }
      }
      if (!improved) break;
      improvedAny = true;
    }
    return improvedAny;
  };

  const relocateOneSweep = (): boolean => {
    let improvedAny = false;
    for (let pass = 0; pass < 6; pass++) {
      let improved = false;
      for (let p = 0; p < n; p++) {
        const x = order[p];
        const prev = p > 0 ? order[p - 1] : -1;
        const next = p < n - 1 ? order[p + 1] : -1;
        const removeDelta =
          prev >= 0 && next >= 0
            ? distance(prev, next) - distance(prev, x) - distance(x, next)
            : prev >= 0
              ? -distance(prev, x)
              : -distance(x, next);
        let bestDelta = -EPS;
        let bestIndex = -1;
        const considerEdge = (u: number, v: number, uPos: number) => {
          if (u === x || v === x) return;
          const delta =
            removeDelta + distance(u, x) + distance(x, v) - distance(u, v);
          if (delta < bestDelta) {
            bestDelta = delta;
            // Final index of x after lifting it out of position p.
            bestIndex = uPos < p ? uPos + 1 : uPos;
          }
        };
        // Reinsert at either end of the shortened path.
        const firstPos = p === 0 ? 1 : 0;
        const lastPos = p === n - 1 ? n - 2 : n - 1;
        let delta = removeDelta + distance(x, order[firstPos]);
        if (delta < bestDelta) {
          bestDelta = delta;
          bestIndex = 0;
        }
        delta = removeDelta + distance(order[lastPos], x);
        if (delta < bestDelta) {
          bestDelta = delta;
          bestIndex = n - 1;
        }
        // Reinsert beside one of x's nearest spatial neighbours.
        const base = x * k;
        for (let q = 0; q < k; q++) {
          const y = near[base + q];
          if (y < 0) break;
          const yPos = pos[y];
          if (yPos > 0) considerEdge(order[yPos - 1], y, yPos - 1);
          if (yPos < n - 1) considerEdge(y, order[yPos + 1], yPos);
        }
        if (bestIndex >= 0 && bestIndex !== p) {
          if (bestIndex < p) {
            for (let i = p; i > bestIndex; i--) {
              const moved = order[i - 1];
              order[i] = moved;
              pos[moved] = i;
            }
          } else {
            for (let i = p; i < bestIndex; i++) {
              const moved = order[i + 1];
              order[i] = moved;
              pos[moved] = i;
            }
          }
          order[bestIndex] = x;
          pos[x] = bestIndex;
          improved = true;
        }
      }
      if (!improved) break;
      improvedAny = true;
    }
    return improvedAny;
  };

  for (let outer = 0; outer < 6; outer++) {
    const straightened = twoOptSweep();
    const relocated = relocateOneSweep();
    if (!straightened && !relocated) break;
  }
  twoOptSweep();
  return order;
}

/**
 * Build one nearest-neighbour chain through every point: run deterministic
 * nearest-neighbour walks from the four extreme stars (rightmost, leftmost,
 * topmost, bottommost; ties by id/index), straighten each with open-path
 * 2-opt using spatial candidate lists plus single-star relocation, and keep
 * the shortest resulting thread. The result is a permutation visiting every
 * star once (so every star has at most two chain links), reads as a clean
 * winding route with local hops, bridges only where the galaxy leaves real
 * gaps, and is deterministic for the same points/ids.
 */
export function buildNearestNeighborChain<T extends ChainPoint>(
  points: readonly T[],
): number[] {
  const n = points.length;
  if (n <= 1) return points.map((_, index) => index);
  if (n === 2) return [0, 1];
  const tieKey = (index: number) =>
    points[index].id ?? String(index).padStart(9, "0");
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = points[i].x;
    ys[i] = points[i].y;
  }
  const k = Math.min(CHAIN_CANDIDATE_NEIGHBOURS, n - 1);
  const near = nearestNeighborCandidateLists(xs, ys, k);
  let bestOrder: number[] | null = null;
  let bestLength = Infinity;
  const triedStarts = new Set<number>();
  for (const mode of CHAIN_START_MODES) {
    const start = chainStartIndex(points, mode, tieKey);
    if (triedStarts.has(start)) continue;
    triedStarts.add(start);
    const walk = greedyNearestNeighborOrder(points, start, tieKey);
    const order = straightenChainOrder(xs, ys, near, k, walk);
    const length = chainOrderLength(xs, ys, order);
    if (bestOrder === null || length < bestLength - CHAIN_OPT_EPSILON) {
      bestOrder = order;
      bestLength = length;
    }
  }
  return bestOrder ?? points.map((_, index) => index);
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
/**
 * Home-world quality floor: a starting capital must sit on a well-connected
 * local web star (at least two short lanes), never on a sparse leaf behind a
 * long bridge lane. The radius checks in the tests keep homes spread across
 * the wider galaxy.
 */
const HOME_MIN_DEGREE = 2;
const HOME_MAX_LOCAL_LANE_LY = 1500;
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

/** Undirected adjacency lists for the hyperlane web over `n` stars. */
function webAdjacency(n: number, lanes: readonly HyperlaneLink[]): number[][] {
  const adjacency = Array.from({ length: n }, () => [] as number[]);
  for (const lane of lanes) {
    adjacency[lane.a].push(lane.b);
    adjacency[lane.b].push(lane.a);
  }
  return adjacency;
}

/** Shortest unweighted hyperlane hop distance from `start` (BFS). */
function bfsHops(adjacency: readonly number[][], start: number): Int32Array {
  const n = adjacency.length;
  const hops = new Int32Array(n).fill(-1);
  hops[start] = 0;
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const current = queue[head++];
    const next = hops[current] + 1;
    for (const neighbor of adjacency[current]) {
      if (hops[neighbor] !== -1) continue;
      hops[neighbor] = next;
      queue[tail++] = neighbor;
    }
  }
  return hops;
}

/**
 * Graph-aware farthest-point sampling across the web, restricted to a pool of
 * well-connected stars: start from one seeded random candidate, then
 * repeatedly add the candidate whose minimum shortest-path hop distance to
 * every already chosen home is largest (ties broken with the seeded stream).
 * Homes end up spread across the whole network while each capital sits inside
 * a dense local pocket of short lanes rather than on a sparse dead-end rim.
 */
function chooseHomesByWebSpread(
  adjacency: readonly number[][],
  candidates: readonly number[],
  random: Random,
): number[] {
  const n = adjacency.length;
  const chosen: number[] = [];
  if (n === 0 || candidates.length === 0) return chosen;
  const chosenFlag = new Uint8Array(n);
  const first =
    candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
  chosen.push(first);
  chosenFlag[first] = 1;
  let minHops = bfsHops(adjacency, first);
  while (chosen.length < HOME_SLOTS && chosen.length < candidates.length) {
    let bestHops = -1;
    for (const i of candidates) {
      if (chosenFlag[i]) continue;
      if (minHops[i] > bestHops) bestHops = minHops[i];
    }
    if (bestHops < 0) break;
    const tied: number[] = [];
    for (const i of candidates) {
      if (!chosenFlag[i] && minHops[i] === bestHops) tied.push(i);
    }
    const pick = tied[Math.min(tied.length - 1, Math.floor(random() * tied.length))];
    chosen.push(pick);
    chosenFlag[pick] = 1;
    const dist = bfsHops(adjacency, pick);
    const nextMin = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const a = minHops[i];
      const b = dist[i];
      nextMin[i] = a < 0 ? b : b >= 0 && b < a ? b : a;
    }
    minHops = nextMin;
  }
  return chosen;
}

/** Seeded Fisher-Yates shuffle in place. */
function shuffle<T>(items: T[], random: Random): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

function applyHomes(
  baseStars: readonly ChainStarSeed[],
  starIndicesBySlot: readonly number[],
  random: Random,
): { stars: ChainStarSeed[]; homes: ChainHomeSlot[] } {
  const stars = baseStars.map((star) => ({ ...star }));
  const homes: ChainHomeSlot[] = [];
  const slots = Math.min(HOME_SLOTS, starIndicesBySlot.length);
  for (let slot = 0; slot < slots; slot++) {
    const starIndex = starIndicesBySlot[slot];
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

// --- Galaxy generator -------------------------------------------------------

/**
 * Build a deterministic, seed-random spiral galaxy:
 *  - ~17-19% central elongated gaussian bulge/bar (random bar rotation),
 *  - ~57.5-59.5% three logarithmic spiral arms sampled on `diskArmPoint`
 *    (two equal majors + shorter spur), gaussian scatter widening outward,
 *  - remaining ~21-27% smooth exponential inter-arm disk via `diskPoint`.
 * Every star respects a 6.5-8 unit minimum separation (spatial hash with mild
 * deterministic relaxation under crowding), receives one of 13 local sector
 * regions, a unique name and realistic stellar attributes. A planar sparse
 * hyperlane web is built over those stars, and ten shuffled home systems
 * spread across the network by graph hop distance are chosen (slot 0 = Sol,
 * id "sol").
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

  // Build the hyperlane web over the generated stars, then place homes spread
  // across the network by hop distance among well-connected stars: each needs
  // at least two lanes and only short local lanes, so capitals sit inside
  // readable local web clusters (not on sparse dead-end outliers). Slot 0
  // (Terran) becomes Sol ("sol").
  const lanes = buildHyperlaneWeb(stars);
  const adjacency = webAdjacency(count, lanes);
  const degree = new Uint16Array(count);
  const longestLane = new Float64Array(count);
  for (const lane of lanes) {
    degree[lane.a]++;
    degree[lane.b]++;
    if (lane.distanceLY > longestLane[lane.a]) longestLane[lane.a] = lane.distanceLY;
    if (lane.distanceLY > longestLane[lane.b]) longestLane[lane.b] = lane.distanceLY;
  }
  const homeCandidates: number[] = [];
  for (let i = 0; i < count; i++) {
    if (degree[i] >= HOME_MIN_DEGREE && longestLane[i] <= HOME_MAX_LOCAL_LANE_LY)
      homeCandidates.push(i);
  }
  if (homeCandidates.length < HOME_SLOTS) {
    for (let i = 0; i < count; i++) {
      if (degree[i] >= 1) homeCandidates.push(i);
    }
  }
  const homeRandom = seedStream(seed, 0x51ed270b);
  const chosenHomes = chooseHomesByWebSpread(adjacency, homeCandidates, homeRandom);
  const shuffledHomes = shuffle(chosenHomes.slice(), homeRandom);
  const applied = applyHomes(stars, shuffledHomes, homeRandom);

  return {
    starCount: count,
    stars: applied.stars,
    homes: applied.homes,
    lanes,
  };
}
