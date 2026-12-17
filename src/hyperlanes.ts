/**
 * Hyperlane network, multi-hop voyage planning and jump-fuel helpers.
 *
 * Two network topologies exist:
 *  - legacy galaxies use proximity lanes between every pair within
 *    LANE_PROXIMITY_LY plus a minimum spanning tree over all primary stars;
 *  - `galaxy === "chain"` galaxies use the sparse Stellaris-style hyperlane
 *    web returned by `buildHyperlaneWeb` (connected, branching, deterministically
 *    derived from star positions and ids).
 * Voyages are planned with Dijkstra over (star, jumps used since last refuel)
 * states so jump capacity, owned/accord refuel ports and return reserves are
 * respected on any graph.
 */
import {
  buildHyperlaneWeb,
  hopDistancesFrom as cachedHopDistancesFrom,
} from "./chainGalaxy";
import { LIGHT_YEARS_PER_UNIT } from "./galacticSpace";
import {
  distanceLY,
  shipSpeed,
  yearsFrom,
  type ShipKind,
  type Simulation,
  type Star,
} from "./sim";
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
  /**
   * Legacy chain-order fields, retained only so old readers compile. Hyperlane
   * web graphs have no linear order and leave both unset.
   */
  order?: string[];
  index?: Map<string, number>;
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
export interface VoyageOptions {
  fuel?: number;
  reserveReturn?: boolean;
  /** Hyperlane-web galaxies only: route hop-by-hop ignoring fuel/capacity limits. */
  allowEmergency?: boolean;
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

/**
 * Years one hyperlane-web hop takes at a given drive speed. Slower drives
 * make every hop take longer (0.2 ly/y -> ~9.32 years, warp -> 3 years),
 * independent of spatial distance, so crossing the web takes many hops
 * and centuries.
 */
export function chainJumpYearsForSpeed(speed: number): number {
  if (Number.isNaN(speed)) return 12;
  const cached = chainJumpYearsCache.get(speed);
  if (cached !== undefined) return cached;
  let years: number;
  if (speed <= 1)
    years = Math.max(6, 12 - 6 * Math.sqrt(Math.max(0, speed)));
  else years = Math.max(3, 6 - Math.log10(speed));
  if (chainJumpYearsCache.size > 256) chainJumpYearsCache.clear();
  chainJumpYearsCache.set(speed, years);
  return years;
}
const chainJumpYearsCache = new Map<number, number>();

/** Years one hyperlane-web hop takes for `owner`'s current drive. */
export function chainJumpYears(sim: Simulation, owner = 0): number {
  return chainJumpYearsForSpeed(shipSpeed(sim, owner));
}

type LaneStar = Pick<Star, "id" | "x" | "y">;

const starDistanceLY = (a: LaneStar, b: LaneStar): number =>
  Math.hypot(a.x - b.x, a.y - b.y) * LIGHT_YEARS_PER_UNIT;

const undirectedKey = (a: string, b: string): string =>
  a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;

function primaryLaneNodes(
  stars: ReadonlyArray<Pick<Star, "id" | "x" | "y">>,
): LaneStar[] {
  const nodes: LaneStar[] = [];
  const seen = new Set<string>();
  for (const star of stars) {
    if (!star || typeof star.id !== "string" || !star.id) continue;
    if (star.id.startsWith("survey-") || seen.has(star.id)) continue;
    if (!Number.isFinite(star.x) || !Number.isFinite(star.y)) continue;
    seen.add(star.id);
    nodes.push(star);
  }
  return nodes;
}

/**
 * Sparse hyperlane web over the primary stars: `buildHyperlaneWeb` returns
 * index pairs into `nodes`; convert them to star-id edges, dedupe undirected
 * pairs and sort deterministically by (a, b).
 */
function chainLanePlan(
  stars: ReadonlyArray<Pick<Star, "id" | "x" | "y">>,
): { edges: LaneEdge[] } {
  const nodes = primaryLaneNodes(stars);
  const links = buildHyperlaneWeb(nodes);
  const edges = new Map<string, LaneEdge>();
  for (const link of links) {
    const first = nodes[link.a];
    const second = nodes[link.b];
    if (!first || !second || first.id === second.id) continue;
    const [a, b] = first.id < second.id ? [first, second] : [second, first];
    const key = undirectedKey(a.id, b.id);
    if (edges.has(key)) continue;
    edges.set(key, {
      a: a.id,
      b: b.id,
      distanceLY: starDistanceLY(a, b),
    });
  }
  return {
    edges: [...edges.values()].sort(
      (x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b),
    ),
  };
}

/** Deterministic lane edges over the primary (non-survey) stars. */
export function laneEdgesForStars(
  stars: ReadonlyArray<Pick<Star, "id" | "x" | "y">>,
  mode: "proximity" | "chain" = "proximity",
): LaneEdge[] {
  if (mode === "chain") return chainLanePlan(stars).edges;
  const nodes = primaryLaneNodes(stars);
  nodes.sort((a, b) => a.id.localeCompare(b.id));
  const edges = new Map<string, LaneEdge>();
  const addEdge = (a: LaneStar, b: LaneStar) => {
    if (a.id === b.id) return;
    const [first, second] = a.id < b.id ? [a, b] : [b, a];
    const key = undirectedKey(first.id, second.id);
    if (edges.has(key)) return;
    edges.set(key, {
      a: first.id,
      b: second.id,
      distanceLY: starDistanceLY(first, second),
    });
  };
  // Local proximity lanes between every pair within the threshold.
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (starDistanceLY(nodes[i], nodes[j]) <= LANE_PROXIMITY_LY)
        addEdge(nodes[i], nodes[j]);
    }
  }
  // Prim MST backbone over all nodes: deterministic start/tie-break by star id.
  const n = nodes.length;
  if (n > 1) {
    const inTree = new Array<boolean>(n).fill(false);
    const bestDist = new Array<number>(n).fill(Infinity);
    const bestFrom = new Array<number>(n).fill(-1);
    inTree[0] = true;
    for (let j = 1; j < n; j++) {
      bestDist[j] = starDistanceLY(nodes[0], nodes[j]);
      bestFrom[j] = 0;
    }
    for (let added = 1; added < n; added++) {
      let pick = -1;
      for (let j = 0; j < n; j++) {
        if (inTree[j]) continue;
        if (
          pick === -1 ||
          bestDist[j] < bestDist[pick] ||
          (bestDist[j] === bestDist[pick] &&
            nodes[j].id.localeCompare(nodes[pick].id) < 0)
        )
          pick = j;
      }
      if (pick === -1) break;
      inTree[pick] = true;
      if (bestFrom[pick] >= 0) addEdge(nodes[bestFrom[pick]], nodes[pick]);
      for (let j = 0; j < n; j++) {
        if (inTree[j]) continue;
        const d = starDistanceLY(nodes[pick], nodes[j]);
        if (
          d < bestDist[j] ||
          (d === bestDist[j] &&
            (bestFrom[j] < 0 ||
              nodes[pick].id.localeCompare(nodes[bestFrom[j]].id) < 0))
        ) {
          bestDist[j] = d;
          bestFrom[j] = pick;
        }
      }
    }
  }
  return [...edges.values()].sort(
    (x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b),
  );
}

const laneGraphCache = new WeakMap<
  Simulation,
  {
    signature: string;
    graph: LaneGraph;
  }
>();
const chainGraphCache = new WeakMap<
  Simulation,
  {
    stars: readonly Star[];
    length: number;
    graph: LaneGraph;
  }
>();

interface ChainHopNetwork {
  index: Map<string, number>;
  row(fromId: string): Int16Array | undefined;
}
const chainHopNetworkCache = new WeakMap<
  LaneGraph,
  {
    api: ChainHopNetwork;
    n: number;
    index: Map<string, number>;
    neighbors: Int32Array[];
    matrix: Int16Array;
    filled: Uint8Array;
  }
>();
function chainHopNetworkForGraph(graph: LaneGraph): ChainHopNetwork {
  const cached = chainHopNetworkCache.get(graph);
  if (cached) return cached.api;
  const ids = [...graph.neighbors.keys()];
  const n = ids.length;
  const index = new Map<string, number>();
  for (let i = 0; i < n; i++) index.set(ids[i], i);
  const neighbors: Int32Array[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const idsOut = (graph.neighbors.get(ids[i]) ?? []).map(
      (neighbor) => index.get(neighbor.to) ?? -1,
    );
    const clean = idsOut.filter((to) => to >= 0);
    neighbors[i] = Int32Array.from(clean);
  }
  const matrix = new Int16Array(n * n);
  matrix.fill(-1);
  const filled = new Uint8Array(n);
  const queue = new Int32Array(n);
  const api: ChainHopNetwork = {
    index,
    row(fromId: string): Int16Array | undefined {
      const source = index.get(fromId);
      if (source === undefined) return undefined;
      const base = source * n;
      if (!filled[source]) {
        const row = matrix.subarray(base, base + n);
        // BFS in the web graph; n <= 1,400 so an Int16 row is ample.
        let head = 0;
        let tail = 0;
        queue[tail++] = source;
        row[source] = 0;
        while (head < tail) {
          const current = queue[head++];
          const next = row[current] + 1;
          const adj = neighbors[current];
          for (let k = 0; k < adj.length; k++) {
            const to = adj[k];
            if (row[to] !== -1) continue;
            row[to] = next;
            queue[tail++] = to;
          }
        }
        filled[source] = 1;
      }
      return matrix.subarray(base, base + n);
    },
  };
  chainHopNetworkCache.set(graph, {
    api,
    n,
    index,
    neighbors,
    matrix,
    filled,
  });
  return api;
}

/** Unweighted lane-hop distances from `fromId` (cached per live lane graph). */
export function hopDistancesFrom(
  sim: Simulation,
  fromId: string,
): Map<string, number> {
  return cachedHopDistancesFrom(laneGraph(sim), fromId);
}

/** Unweighted lane hops between two stars; Infinity when disconnected. */
export function hopDistance(
  sim: Simulation,
  fromId: string,
  toId: string,
): number {
  if (fromId === toId) return 0;
  if (sim.galaxy === "chain") {
    const network = chainHopNetworkForGraph(laneGraph(sim));
    const target = network.index.get(toId);
    if (target === undefined) return Infinity;
    const row = network.row(fromId);
    if (!row) return Infinity;
    const hops = row[target];
    return hops >= 0 ? hops : Infinity;
  }
  return hopDistancesFrom(sim, fromId).get(toId) ?? Infinity;
}

/** Dense numeric hop-distance network for chain galaxies (hot table loops). */
export function hopNetworkFor(sim: Simulation): ChainHopNetwork {
  return chainHopNetworkForGraph(laneGraph(sim));
}

export { buildHyperlaneWeb };

/**
 * Cached hyperlane-web lane graph for chain galaxies. Star positions and ids
 * are fixed when the galaxy is created and destroyed stars stay in the web,
 * so the graph depends only on the `sim.stars` list identity/length: O(1)
 * lookup, stable graph identity, and warm hop-distance caches.
 */
function chainLaneGraph(sim: Simulation): LaneGraph {
  const stars = sim.stars;
  const cached = chainGraphCache.get(sim);
  if (cached && cached.stars === stars && cached.length === stars.length)
    return cached.graph;
  // Include destroyed stars so the hyperlane web stays connected; only
  // survey entries stay off the lane graph.
  const chainNodes = stars.filter((star) => !star.id.startsWith("survey-"));
  const edges = chainLanePlan(chainNodes).edges;
  const neighbors = new Map<string, LaneNeighbor[]>();
  for (const edge of edges) {
    const a = neighbors.get(edge.a);
    if (a) a.push({ to: edge.b, distanceLY: edge.distanceLY });
    else neighbors.set(edge.a, [{ to: edge.b, distanceLY: edge.distanceLY }]);
    const b = neighbors.get(edge.b);
    if (b) b.push({ to: edge.a, distanceLY: edge.distanceLY });
    else neighbors.set(edge.b, [{ to: edge.a, distanceLY: edge.distanceLY }]);
  }
  for (const star of chainNodes)
    if (!neighbors.has(star.id)) neighbors.set(star.id, []);
  for (const list of neighbors.values())
    list.sort((x, y) => x.to.localeCompare(y.to));
  const graph: LaneGraph = { edges, neighbors };
  chainGraphCache.set(sim, { stars, length: stars.length, graph });
  return graph;
}

export function laneGraph(sim: Simulation): LaneGraph {
  if (sim.galaxy === "chain") return chainLaneGraph(sim);
  let signature = "";
  for (const star of sim.stars) {
    if (star.id.startsWith("survey-")) continue;
    signature += `${star.id}:${star.x}:${star.y}:${star.destroyed ? 1 : 0};`;
  }
  const cached = laneGraphCache.get(sim);
  if (cached && cached.signature === signature) return cached.graph;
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
  for (const list of neighbors.values())
    list.sort((x, y) => x.to.localeCompare(y.to));
  const graph: LaneGraph = { edges, neighbors };
  laneGraphCache.set(sim, { signature, graph });
  return graph;
}

/**
 * True when `star` has an operating port whose owner is `owner` or has an
 * "accord" relation with `owner`. This is the hyperlane refuelling rule.
 */
export function canRefuelAt(
  sim: Simulation,
  star: Star | undefined,
  owner: number,
): boolean {
  if (!star || star.destroyed || star.owner < 0) return false;
  if (
    !Array.isArray(star.facilities) ||
    !star.facilities.some((facility) => facility?.kind === "port")
  )
    return false;
  if (star.owner === owner) return true;
  for (const relation of sim.relations ?? []) {
    if (relation?.status !== "accord" || !Array.isArray(relation.factions))
      continue;
    const [a, b] = relation.factions;
    if ((a === owner && b === star.owner) || (b === owner && a === star.owner))
      return true;
  }
  return false;
}

const normalizeStartingFuel = (
  fuel: number | undefined,
  capacity: number,
): number => {
  const raw = fuel === undefined ? capacity : fuel;
  if (!Number.isFinite(raw)) return capacity;
  return Math.max(0, Math.min(capacity, raw));
};

const emptyPlan = (
  capacity: number,
  startingFuel: number,
  reason: string,
): VoyagePlan => ({
  ok: false,
  hops: [],
  totalYears: 0,
  fuelCapacity: capacity,
  startingFuel,
  refuelStops: [],
  reason,
});

interface PlannerContext {
  nodes: Star[];
  indexById: Map<string, number>;
  stride: number;
  capacity: number;
  startingFuel: number;
  startState: number;
  speed: number;
  chain: boolean;
  jumpYears: number;
  dist: Float64Array;
  prev: Int32Array;
  refuelCap: boolean[];
}

interface HeapEntry {
  cost: number;
  state: number;
}

class MinHeap {
  private items: HeapEntry[] = [];
  get size() {
    return this.items.length;
  }
  private less(a: HeapEntry, b: HeapEntry) {
    return a.cost < b.cost || (a.cost === b.cost && a.state < b.state);
  }
  push(entry: HeapEntry) {
    const items = this.items;
    items.push(entry);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }
  pop(): HeapEntry | undefined {
    const items = this.items;
    if (!items.length) return undefined;
    const top = items[0];
    const last = items.pop()!;
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && this.less(items[left], items[smallest]))
          smallest = left;
        if (right < items.length && this.less(items[right], items[smallest]))
          smallest = right;
        if (smallest === i) break;
        [items[i], items[smallest]] = [items[smallest], items[i]];
        i = smallest;
      }
    }
    return top;
  }
}

interface PlannerSetup {
  capacity: number;
  startingFuel: number;
  nodes: Star[];
  indexById: Map<string, number>;
  adjacency: Array<Array<{ to: number; distanceLY: number }>>;
  refuelCap: boolean[];
  speed: number;
  chain: boolean;
  jumpYears: number;
}

interface PlannerBase {
  nodes: Star[];
  indexById: Map<string, number>;
  adjacency: Array<Array<{ to: number; distanceLY: number }>>;
}
const plannerBaseCache = new WeakMap<LaneGraph, PlannerBase>();
/** Stable sorted node list + id index + adjacency per cached chain web graph. */
function chainPlannerBase(sim: Simulation, graph: LaneGraph): PlannerBase {
  const cached = plannerBaseCache.get(graph);
  if (cached) return cached;
  const nodes = sim.stars
    .filter((star) => !star.id.startsWith("survey-"))
    .sort((a, b) => a.id.localeCompare(b.id));
  const indexById = new Map<string, number>();
  for (let i = 0; i < nodes.length; i++) indexById.set(nodes[i].id, i);
  const adjacency = nodes.map((star) => {
    const list = graph.neighbors.get(star.id) ?? [];
    const result: Array<{ to: number; distanceLY: number }> = [];
    for (const neighbor of list) {
      const to = indexById.get(neighbor.to);
      if (to !== undefined) result.push({ to, distanceLY: neighbor.distanceLY });
    }
    result.sort((x, y) => nodes[x.to].id.localeCompare(nodes[y.to].id));
    return result;
  });
  const base = { nodes, indexById, adjacency };
  plannerBaseCache.set(graph, base);
  return base;
}

const starLookupCache = new WeakMap<
  readonly Star[],
  { length: number; map: Map<string, Star> }
>();
function starLookupMap(sim: Simulation): Map<string, Star> {
  const cached = starLookupCache.get(sim.stars);
  if (cached && cached.length === sim.stars.length) return cached.map;
  const map = new Map<string, Star>();
  for (const star of sim.stars) if (!map.has(star.id)) map.set(star.id, star);
  starLookupCache.set(sim.stars, { length: sim.stars.length, map });
  return map;
}

function preparePlanner(
  sim: Simulation,
  owner: number,
  kind: ShipKind,
  options: VoyageOptions,
): PlannerSetup {
  const capacity = fuelCapacityForKind(kind);
  const startingFuel = normalizeStartingFuel(options.fuel, capacity);
  const chain = sim.galaxy === "chain";
  const graph = laneGraph(sim);
  let nodes: Star[];
  let indexById: Map<string, number>;
  let adjacency: Array<Array<{ to: number; distanceLY: number }>>;
  if (chain) {
    // Hyperlane-web galaxies never remove destroyed stars from the network;
    // the sorted node list, id index and adjacency are shared across every
    // voyage plan until the lane graph itself changes.
    const base = chainPlannerBase(sim, graph);
    nodes = base.nodes;
    indexById = base.indexById;
    adjacency = base.adjacency;
  } else {
    nodes = sim.stars
      .filter((star) => !star.id.startsWith("survey-") && !star.destroyed)
      .sort((a, b) => a.id.localeCompare(b.id));
    indexById = new Map<string, number>();
    for (let i = 0; i < nodes.length; i++) indexById.set(nodes[i].id, i);
    adjacency = nodes.map((star) => {
      const list = graph.neighbors.get(star.id) ?? [];
      const result: Array<{ to: number; distanceLY: number }> = [];
      for (const neighbor of list) {
        const to = indexById.get(neighbor.to);
        if (to !== undefined) result.push({ to, distanceLY: neighbor.distanceLY });
      }
      result.sort((x, y) => nodes[x.to].id.localeCompare(nodes[y.to].id));
      return result;
    });
  }
  const allowedOwners = new Set<number>();
  if (Number.isInteger(owner) && owner >= 0) {
    allowedOwners.add(owner);
    const relations = sim.relations;
    if (relations && relations.length > 0) {
      for (let i = 0; i < relations.length; i++) {
        const relation = relations[i];
        if (relation?.status !== "accord" || !Array.isArray(relation.factions))
          continue;
        const [a, b] = relation.factions;
        if (a === owner) allowedOwners.add(b);
        else if (b === owner) allowedOwners.add(a);
      }
    }
  }
  const refuelCap = new Array<boolean>(nodes.length);
  for (let ni = 0; ni < nodes.length; ni++) {
    const star = nodes[ni];
    let canRefuel = false;
    if (!star.destroyed && star.owner >= 0 && allowedOwners.has(star.owner)) {
      const facilities = star.facilities;
      for (let fi = 0; fi < facilities.length; fi++) {
        if (facilities[fi]?.kind === "port") {
          canRefuel = true;
          break;
        }
      }
    }
    refuelCap[ni] = canRefuel;
  }
  const speed = shipSpeed(sim, owner);
  return {
    capacity,
    startingFuel,
    nodes,
    indexById,
    adjacency,
    refuelCap,
    speed,
    chain,
    jumpYears: chain ? chainJumpYearsForSpeed(speed) : 0,
  };
}

function runDijkstra(
  setup: PlannerSetup,
  originIndex: number,
  stopNodeIndex?: number,
): PlannerContext | null {
  const { capacity, startingFuel, nodes, adjacency, refuelCap, speed } = setup;
  const stride = capacity + 1;
  const stateCount = nodes.length * stride;
  if (stateCount <= 0) return null;
  // Integer jumps-used states: starting fuel f allows floor(f) jumps.
  const startingUsed = Math.min(
    capacity,
    Math.max(0, Math.ceil(capacity - startingFuel - 1e-9)),
  );
  const startState = originIndex * stride + startingUsed;
  const dist = new Float64Array(stateCount).fill(Infinity);
  const prev = new Int32Array(stateCount).fill(-1);
  dist[startState] = 0;
  const heap = new MinHeap();
  heap.push({ cost: 0, state: startState });
  while (heap.size) {
    const entry = heap.pop()!;
    if (entry.cost !== dist[entry.state]) continue;
    const node = Math.floor(entry.state / stride);
    const used = entry.state % stride;
    if (stopNodeIndex !== undefined && node === stopNodeIndex) continue;
    if (used + 1 > capacity) continue;
    for (const edge of adjacency[node]) {
      const nextNode = edge.to;
      const nextUsed = refuelCap[nextNode] ? 0 : used + 1;
      const years = setup.chain
        ? setup.jumpYears
        : yearsFrom(edge.distanceLY, speed);
      const nextCost = entry.cost + years;
      const nextState = nextNode * stride + nextUsed;
      if (nextCost < dist[nextState]) {
        dist[nextState] = nextCost;
        prev[nextState] = entry.state;
        heap.push({ cost: nextCost, state: nextState });
      }
    }
  }
  return {
    nodes,
    indexById: setup.indexById,
    stride,
    capacity,
    startingFuel,
    startState,
    speed,
    chain: setup.chain,
    jumpYears: setup.jumpYears,
    dist,
    prev,
    refuelCap,
  };
}

function pickGoalState(
  ctx: PlannerContext,
  destinationIndex: number,
  reserveReturn: boolean,
): number | null {
  const destRefuel = ctx.refuelCap[destinationIndex];
  const maxUsed =
    reserveReturn && !destRefuel ? ctx.capacity - 1 : ctx.capacity;
  if (maxUsed < 0) return null;
  const base = destinationIndex * ctx.stride;
  let bestState: number | null = null;
  let bestCost = Infinity;
  for (let used = 0; used <= maxUsed; used++) {
    const state = base + used;
    const cost = ctx.dist[state];
    if (Number.isFinite(cost) && cost < bestCost) {
      bestCost = cost;
      bestState = state;
    }
  }
  return bestState;
}

function reconstructPath(
  ctx: PlannerContext,
  goalState: number,
): number[] | null {
  const nodes: number[] = [];
  let current = goalState;
  let guard = 0;
  while (current !== -1 && guard++ <= ctx.nodes.length * ctx.stride + 2) {
    nodes.push(Math.floor(current / ctx.stride));
    if (current === ctx.startState) break;
    current = ctx.prev[current];
  }
  if (current !== ctx.startState) return null;
  nodes.reverse();
  return nodes;
}

function buildPlanFromPath(
  ctx: PlannerContext,
  nodePath: number[],
): VoyagePlan {
  const hops: RouteHop[] = [];
  for (let i = 1; i < nodePath.length; i++) {
    const from = ctx.nodes[nodePath[i - 1]];
    const to = ctx.nodes[nodePath[i]];
    hops.push({
      from: from.id,
      to: to.id,
      years: ctx.chain
        ? ctx.jumpYears
        : yearsFrom(distanceLY(from, to), ctx.speed),
    });
  }
  let totalYears = 0;
  for (const hop of hops) totalYears += hop.years;
  const refuelStops: string[] = [];
  for (let i = 1; i < nodePath.length - 1; i++) {
    if (ctx.refuelCap[nodePath[i]]) refuelStops.push(ctx.nodes[nodePath[i]].id);
  }
  return {
    ok: true,
    hops,
    totalYears,
    fuelCapacity: ctx.capacity,
    startingFuel: ctx.startingFuel,
    refuelStops,
  };
}

/**
 * Chain-mode emergency route over the hyperlane web: reconstruct the shortest
 * hop path from a BFS predecessor table, with normal per-hop jump years but no
 * fuel/capacity limits.
 */
function emergencyPlanFromPrev(
  setup: PlannerSetup,
  prev: Int32Array,
  destinationIndex: number,
): VoyagePlan | null {
  if (prev[destinationIndex] === -2) return null;
  const nodePath: number[] = [];
  for (let at = destinationIndex; at !== -1; at = prev[at])
    nodePath.push(at);
  nodePath.reverse();
  const hops: RouteHop[] = [];
  for (let i = 1; i < nodePath.length; i++) {
    const from = setup.nodes[nodePath[i - 1]];
    const to = setup.nodes[nodePath[i]];
    hops.push({ from: from.id, to: to.id, years: setup.jumpYears });
  }
  const refuelStops: string[] = [];
  for (let i = 1; i < nodePath.length - 1; i++)
    if (setup.refuelCap[nodePath[i]]) refuelStops.push(setup.nodes[nodePath[i]].id);
  return {
    ok: true,
    hops,
    totalYears: setup.jumpYears * hops.length,
    fuelCapacity: setup.capacity,
    startingFuel: setup.startingFuel,
    refuelStops,
  };
}

function emergencyPrev(setup: PlannerSetup, originIndex: number): Int32Array {
  const prev = new Int32Array(setup.nodes.length).fill(-2);
  prev[originIndex] = -1;
  const queue = [originIndex];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    for (const edge of setup.adjacency[current]) {
      if (prev[edge.to] !== -2) continue;
      prev[edge.to] = current;
      queue.push(edge.to);
    }
  }
  return prev;
}

function starAvailabilityReason(
  sim: Simulation,
  star: Star | undefined,
  role: "origin" | "destination",
  indexById?: Map<string, number>,
): string | null {
  if (!star || typeof star.id !== "string" || !star.id)
    return "Choose two different star systems.";
  if (star.id.startsWith("survey-"))
    return `${star.name ?? star.id} is not connected to the hyperlane network.`;
  if (star.destroyed)
    return `${star.name ?? star.id} is not connected to the hyperlane network.`;
  const actual = starLookupMap(sim).get(star.id);
  if (!actual || actual.destroyed || actual.id.startsWith("survey-"))
    return `${star.name ?? star.id} is not connected to the hyperlane network.`;
  if (indexById && !indexById.has(star.id))
    return `${star.name ?? star.id} is not connected to the hyperlane network.`;
  void role;
  return null;
}

export function planVoyage(
  sim: Simulation,
  origin: Star,
  destination: Star,
  owner: number,
  kind: ShipKind,
  options: VoyageOptions = {},
): VoyagePlan {
  const capacity = fuelCapacityForKind(kind);
  const startingFuel = normalizeStartingFuel(options.fuel, capacity);
  if (!origin || !destination || origin.id === destination.id)
    return emptyPlan(
      capacity,
      startingFuel,
      "Choose two different star systems.",
    );
  const originProblem = starAvailabilityReason(sim, origin, "origin");
  if (originProblem) return emptyPlan(capacity, startingFuel, originProblem);
  const destinationProblem = starAvailabilityReason(
    sim,
    destination,
    "destination",
  );
  if (destinationProblem)
    return emptyPlan(capacity, startingFuel, destinationProblem);
  const setup = preparePlanner(sim, owner, kind, options);
  const originIndex = setup.indexById.get(origin.id);
  const destinationIndex = setup.indexById.get(destination.id);
  if (originIndex === undefined)
    return emptyPlan(
      capacity,
      startingFuel,
      `${origin.name ?? origin.id} is not connected to the hyperlane network.`,
    );
  if (destinationIndex === undefined)
    return emptyPlan(
      capacity,
      startingFuel,
      `${destination.name ?? destination.id} is not connected to the hyperlane network.`,
    );
  if (setup.chain && options.allowEmergency) {
    const emergency = emergencyPlanFromPrev(
      setup,
      emergencyPrev(setup, originIndex),
      destinationIndex,
    );
    if (emergency) return emergency;
    return emptyPlan(
      capacity,
      startingFuel,
      `No hyperlane route to ${destination.name}.`,
    );
  }
  const ctx = runDijkstra(setup, originIndex, destinationIndex);
  if (!ctx)
    return emptyPlan(
      capacity,
      startingFuel,
      `No fuelled hyperlane route to ${destination.name}.`,
    );
  const goalState = pickGoalState(ctx, destinationIndex, !!options.reserveReturn);
  if (goalState === null)
    return emptyPlan(
      capacity,
      startingFuel,
      `No fuelled hyperlane route to ${destination.name}.`,
    );
  const nodePath = reconstructPath(ctx, goalState);
  if (!nodePath)
    return emptyPlan(
      capacity,
      startingFuel,
      `No fuelled hyperlane route to ${destination.name}.`,
    );
  return buildPlanFromPath(ctx, nodePath);
}

export function planVoyagesFrom(
  sim: Simulation,
  origin: Star | string,
  owner: number,
  kind: ShipKind,
  options: VoyageOptions = {},
): Map<string, VoyagePlan> {
  const plans = new Map<string, VoyagePlan>();
  const capacity = fuelCapacityForKind(kind);
  const startingFuel = normalizeStartingFuel(options.fuel, capacity);
  const originStar =
    typeof origin === "string"
      ? sim.stars.find((star) => star.id === origin)
      : origin;
  if (!originStar) return plans;
  const originProblem = starAvailabilityReason(sim, originStar, "origin");
  if (originProblem) return plans;
  const setup = preparePlanner(sim, owner, kind, options);
  const originIndex = setup.indexById.get(originStar.id);
  if (originIndex === undefined) return plans;
  if (setup.chain && options.allowEmergency) {
    const prev = emergencyPrev(setup, originIndex);
    for (let i = 0; i < setup.nodes.length; i++) {
      if (i === originIndex) continue;
      const destination = setup.nodes[i];
      if (destination.id.startsWith("survey-") || destination.destroyed) continue;
      const plan = emergencyPlanFromPrev(setup, prev, i);
      if (plan) plans.set(destination.id, plan);
    }
    return plans;
  }
  const ctx = runDijkstra(setup, originIndex);
  if (!ctx) return plans;
  const reserveReturn = !!options.reserveReturn;
  for (let i = 0; i < setup.nodes.length; i++) {
    if (i === originIndex) continue;
    const destination = setup.nodes[i];
    if (destination.id.startsWith("survey-") || destination.destroyed) continue;
    const goalState = pickGoalState(ctx, i, reserveReturn);
    if (goalState === null) continue;
    const nodePath = reconstructPath(ctx, goalState);
    if (!nodePath) continue;
    // A reserve-return route must not use the destination as an intermediate
    // waypoint; recompute that rare case with the destination terminal.
    if (
      reserveReturn &&
      !ctx.refuelCap[i] &&
      nodePath.slice(1, -1).includes(i)
    ) {
      const single = planVoyage(
        sim,
        setup.nodes[originIndex],
        destination,
        owner,
        kind,
        options,
      );
      if (single.ok) plans.set(destination.id, single);
      continue;
    }
    plans.set(destination.id, buildPlanFromPath(ctx, nodePath));
  }
  return plans;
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
