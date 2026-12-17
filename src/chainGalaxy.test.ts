import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHyperlaneWeb,
  buildNearestNeighborChain,
  chainGalaxyStarCount,
  CHAIN_GALAXY_MAX_STARS,
  CHAIN_GALAXY_MIN_STARS,
  generateChainGalaxy,
  hopDistancesFrom,
  type ChainPoint,
  type ChainStarSeed,
  type HyperlaneLink,
} from "./chainGalaxy";
import {
  diskArmPoint,
  GALAXY_RADIUS,
  LIGHT_YEARS_PER_UNIT,
} from "./galacticSpace";
import { startingAlienSpecies } from "./initialGalaxy";

const ALLOWED_TYPES = [
  "G-type main sequence",
  "K-type orange dwarf",
  "M-type red dwarf",
  "F-type main sequence",
  "A-type white star",
  "B-type blue giant",
];

/** Expected approximate share of each spectral type across a full galaxy. */
const EXPECTED_TYPE_SHARES: Record<string, number> = {
  "M-type red dwarf": 0.42,
  "K-type orange dwarf": 0.22,
  "G-type main sequence": 0.16,
  "F-type main sequence": 0.1,
  "A-type white star": 0.06,
  "B-type blue giant": 0.04,
};

const RESERVED_HOME_NAMES = [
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

const INNER_SECTOR_NAMES = [
  "Orion Reach",
  "Perseus Verge",
  "Carina Expanse",
  "Cygnus Spur",
  "Vela Frontier",
  "Aquila Deep",
];

const OUTER_SECTOR_NAMES = [
  "Norma Gate",
  "Scutum Rim",
  "Sagittarius Margin",
  "Outer Dark",
  "Helios Verge",
  "Eridanus Expanse",
];

const ALL_REGION_NAMES = [
  "Galactic Core",
  ...INNER_SECTOR_NAMES,
  ...OUTER_SECTOR_NAMES,
];

/** Deterministic LCG used only to pick test samples. */
function seededRandom(seed: number): () => number {
  let state = (seed ^ 0x2545f491) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function distance(
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function quadrantOf(star: { x: number; y: number }): number {
  const angle = Math.atan2(star.y, star.x);
  if (angle >= 0) return angle < Math.PI / 2 ? 0 : 1;
  return angle < -Math.PI / 2 ? 2 : 3;
}

function nearestNeighborDistance(
  stars: readonly ChainStarSeed[],
  index: number,
): number {
  let best = Infinity;
  const { x, y } = stars[index];
  for (let j = 0; j < stars.length; j++) {
    if (j === index) continue;
    const dx = stars[j].x - x;
    const dy = stars[j].y - y;
    const squared = dx * dx + dy * dy;
    if (squared < best) best = squared;
  }
  return Math.sqrt(best);
}

// --- Web topology helpers ---------------------------------------------------

function adjacencyFromLanes(
  n: number,
  lanes: readonly HyperlaneLink[],
): number[][] {
  const adjacency = Array.from({ length: n }, () => [] as number[]);
  for (const lane of lanes) {
    adjacency[lane.a].push(lane.b);
    adjacency[lane.b].push(lane.a);
  }
  return adjacency;
}

function bfsHops(adjacency: readonly number[][], start: number): Int32Array {
  const n = adjacency.length;
  const hops = new Int32Array(n).fill(-1);
  hops[start] = 0;
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    for (const neighbor of adjacency[current]) {
      if (hops[neighbor] !== -1) continue;
      hops[neighbor] = hops[current] + 1;
      queue.push(neighbor);
    }
  }
  return hops;
}

function degreeCounts(
  n: number,
  lanes: readonly HyperlaneLink[],
): Int32Array {
  const degree = new Int32Array(n);
  for (const lane of lanes) {
    degree[lane.a]++;
    degree[lane.b]++;
  }
  return degree;
}

/**
 * Count proper interior crossings between non-adjacent lane segments using
 * strict orientation tests and bounding-box rejection.
 */
function webCrossings(
  points: readonly { x: number; y: number }[],
  lanes: ReadonlyArray<{ a: number; b: number }>,
): number {
  const segments = lanes.map((edge) => {
    const a = points[edge.a];
    const b = points[edge.b];
    return {
      a: edge.a,
      b: edge.b,
      ax: a.x,
      ay: a.y,
      bx: b.x,
      by: b.y,
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    };
  });
  let crossings = 0;
  for (let i = 0; i < segments.length; i++) {
    const p = segments[i];
    for (let j = i + 1; j < segments.length; j++) {
      const q = segments[j];
      if (p.a === q.a || p.a === q.b || p.b === q.a || p.b === q.b) continue;
      if (
        q.minX > p.maxX ||
        q.maxX < p.minX ||
        q.minY > p.maxY ||
        q.maxY < p.minY
      )
        continue;
      const o1 = (p.bx - p.ax) * (q.ay - p.ay) - (p.by - p.ay) * (q.ax - p.ax);
      const o2 = (p.bx - p.ax) * (q.by - p.ay) - (p.by - p.ay) * (q.bx - p.ax);
      const o3 = (q.bx - q.ax) * (p.ay - q.ay) - (q.by - q.ay) * (p.ax - q.ax);
      const o4 = (q.bx - q.ax) * (p.by - q.ay) - (q.by - q.ay) * (p.bx - q.ax);
      if (
        ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
        ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))
      )
        crossings++;
    }
  }
  return crossings;
}

function kruskalMstWeight(
  n: number,
  edges: ReadonlyArray<{ a: number; b: number; weight: number }>,
): number {
  const sorted = [...edges].sort(
    (x, y) => x.weight - y.weight || x.a - y.a || x.b - y.b,
  );
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== root) {
      const next = parent[x];
      parent[x] = root;
      x = next;
    }
    return root;
  };
  let total = 0;
  let used = 0;
  for (const edge of sorted) {
    const ra = find(edge.a);
    const rb = find(edge.b);
    if (ra === rb) continue;
    parent[ra] = rb;
    total += edge.weight;
    used++;
  }
  return used === n - 1 ? total : Infinity;
}

/** Euclidean MST weight over the complete graph (Prim), in spatial units. */
function completeMstWeight(
  points: readonly { x: number; y: number }[],
): number {
  const n = points.length;
  if (n <= 1) return 0;
  const inTree = new Uint8Array(n);
  const best = new Float64Array(n).fill(Infinity);
  inTree[0] = 1;
  for (let j = 1; j < n; j++) best[j] = distance(points[0], points[j]);
  let total = 0;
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
    inTree[pick] = 1;
    total += best[pick];
    for (let j = 0; j < n; j++) {
      if (inTree[j]) continue;
      const candidate = distance(points[pick], points[j]);
      if (candidate < best[j]) best[j] = candidate;
    }
  }
  return total;
}

function webMstWeight(
  points: readonly { x: number; y: number }[],
  lanes: ReadonlyArray<{ a: number; b: number }>,
): number {
  return kruskalMstWeight(
    points.length,
    lanes.map((edge) => ({
      a: edge.a,
      b: edge.b,
      weight: distance(points[edge.a], points[edge.b]),
    })),
  );
}

function assertValidWeb(
  n: number,
  points: readonly { x: number; y: number }[],
  lanes: readonly HyperlaneLink[],
  label: string,
): void {
  let previousA = -1;
  let previousB = -1;
  const seen = new Set<number>();
  for (const lane of lanes) {
    assert.ok(
      Number.isInteger(lane.a) && Number.isInteger(lane.b),
      `${label}: non-integer edge ${lane.a}-${lane.b}`,
    );
    assert.ok(
      lane.a >= 0 && lane.b < n && lane.a < lane.b,
      `${label}: edge out of range or not normalized: ${lane.a}-${lane.b}`,
    );
    assert.ok(
      lane.a > previousA || (lane.a === previousA && lane.b > previousB),
      `${label}: lanes not sorted at ${lane.a}-${lane.b}`,
    );
    previousA = lane.a;
    previousB = lane.b;
    const key = lane.a * n + lane.b;
    assert.ok(!seen.has(key), `${label}: duplicate edge ${lane.a}-${lane.b}`);
    seen.add(key);
    const expected =
      distance(points[lane.a], points[lane.b]) * LIGHT_YEARS_PER_UNIT;
    assert.ok(expected > 0, `${label}: zero-length edge ${lane.a}-${lane.b}`);
    assert.ok(
      Number.isFinite(lane.distanceLY) &&
        Math.abs(lane.distanceLY - expected) <=
          1e-6 * Math.max(1, expected),
      `${label}: bad distanceLY for ${lane.a}-${lane.b}`,
    );
  }
}

function assertWebConnected(
  n: number,
  lanes: readonly HyperlaneLink[],
  label: string,
): void {
  if (n <= 1) return;
  const adjacency = adjacencyFromLanes(n, lanes);
  const seen = new Uint8Array(n);
  const queue = [0];
  seen[0] = 1;
  for (let head = 0; head < queue.length; head++) {
    for (const neighbor of adjacency[queue[head]]) {
      if (seen[neighbor]) continue;
      seen[neighbor] = 1;
      queue.push(neighbor);
    }
  }
  assert.equal(queue.length, n, `${label}: web disconnected (${queue.length}/${n})`);
}

function assertFixturesFastAndDeterministic(
  points: readonly ChainPoint[],
  label: string,
): HyperlaneLink[] {
  const lanes = buildHyperlaneWeb(points);
  assertValidWeb(points.length, points, lanes, label);
  assertWebConnected(points.length, lanes, label);
  assert.deepEqual(buildHyperlaneWeb(points), lanes, `${label}: not deterministic`);
  const rewritten = points.map((point, index) => ({
    id: `renamed-${index}`,
    y: point.y,
    x: point.x,
  }));
  assert.deepEqual(
    buildHyperlaneWeb(rewritten),
    lanes,
    `${label}: output changed when point objects/ids changed`,
  );
  return lanes;
}

function assertFixtureProperties(
  points: readonly ChainPoint[],
  label: string,
): HyperlaneLink[] {
  const lanes = assertFixturesFastAndDeterministic(points, label);
  const n = points.length;
  assert.equal(webCrossings(points, lanes), 0, `${label}: lanes cross`);
  const degree = degreeCounts(n, lanes);
  for (let i = 0; i < n; i++) {
    assert.ok(degree[i] >= 1, `${label}: star ${i} has no lanes`);
    assert.ok(degree[i] <= 5, `${label}: star ${i} degree ${degree[i]} > 5`);
  }
  const fullWeight = completeMstWeight(points);
  const weight = webMstWeight(points, lanes);
  assert.ok(
    Math.abs(weight - fullWeight) <= 1e-6 * Math.max(1, fullWeight),
    `${label}: web MST weight ${weight} != complete MST ${fullWeight}`,
  );
  return lanes;
}

// --- Legacy nearest-neighbour chain helpers (kept for the helper builder) ---

function pathLength(
  points: readonly ChainPoint[],
  order: readonly number[],
): number {
  let total = 0;
  for (let i = 1; i < order.length; i++)
    total += distance(points[order[i - 1]], points[order[i]]);
  return total;
}

function pathMaxHop(
  points: readonly ChainPoint[],
  order: readonly number[],
): number {
  let max = 0;
  for (let i = 1; i < order.length; i++)
    max = Math.max(max, distance(points[order[i - 1]], points[order[i]]));
  return max;
}

/** Proper interior intersections between non-adjacent path segments. */
function pathCrossings(
  points: readonly ChainPoint[],
  order: readonly number[],
): number {
  const segments: number[][] = [];
  for (let i = 0; i < order.length - 1; i++) {
    const a = points[order[i]];
    const b = points[order[i + 1]];
    segments.push([a.x, a.y, b.x, b.y]);
  }
  let count = 0;
  for (let i = 0; i < segments.length; i++) {
    const [ax, ay, bx, by] = segments[i];
    for (let j = i + 2; j < segments.length; j++) {
      const [cx, cy, dx, dy] = segments[j];
      const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
      const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
      const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
      if (d1 * d2 < 0 && d3 * d4 < 0) count++;
    }
  }
  return count;
}

/** Pure greedy nearest-neighbour walk from the rightmost star (no 2-opt). */
function rawNearestNeighborWalk(points: readonly ChainPoint[]): number[] {
  const n = points.length;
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
  const visited = new Set<number>([start]);
  const order = [start];
  let current = start;
  while (order.length < n) {
    let best = -1;
    let bestDistance = Infinity;
    for (let j = 0; j < n; j++) {
      if (visited.has(j)) continue;
      const dx = points[j].x - points[current].x;
      const dy = points[j].y - points[current].y;
      const squared = dx * dx + dy * dy;
      if (
        squared < bestDistance - 1e-12 ||
        (Math.abs(squared - bestDistance) <= 1e-12 &&
          best >= 0 &&
          tieKey(j) < tieKey(best))
      ) {
        bestDistance = squared;
        best = j;
      }
    }
    visited.add(best);
    order.push(best);
    current = best;
  }
  return order;
}

// ---------------------------------------------------------------------------
// Galaxy generation, star attributes and spiral structure
// ---------------------------------------------------------------------------

test("same seed rebuilds the exact same galaxy", () => {
  for (const seed of [7, 42, 2026, -12345]) {
    assert.deepEqual(generateChainGalaxy(seed), generateChainGalaxy(seed));
  }
});

test("star counts are random within the playable range and match chainGalaxyStarCount", () => {
  const seeds = [
    7,
    42,
    2026,
    ...Array.from({ length: 60 }, (_, i) => i * 1013 - 20000),
  ];
  const counts = new Set<number>();
  let min = Infinity;
  let max = -Infinity;
  for (const seed of seeds) {
    const plan = generateChainGalaxy(seed);
    const expected = chainGalaxyStarCount(seed);
    assert.ok(
      expected >= CHAIN_GALAXY_MIN_STARS && expected <= CHAIN_GALAXY_MAX_STARS,
    );
    assert.equal(plan.starCount, expected);
    assert.equal(plan.stars.length, expected);
    assert.ok(
      plan.lanes.length >= Math.round(expected * 1.35) &&
        plan.lanes.length <= Math.round(expected * 1.45),
      `seed ${seed}: ${plan.lanes.length} lanes for ${expected} stars`,
    );
    counts.add(expected);
    min = Math.min(min, expected);
    max = Math.max(max, expected);
  }
  assert.ok(min <= 1050, `counts should reach the low end (saw ${min})`);
  assert.ok(max >= 1350, `counts should reach the high end (saw ${max})`);
  assert.ok(counts.size >= 40, `expected varied counts, got ${counts.size}`);
});

test("different seeds produce clearly different galaxies, counts, layouts and homes", () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 123456, 2026];
  const plans = seeds.map((seed) => generateChainGalaxy(seed));
  const fingerprints = plans.map((plan) => {
    const homes = plan.homes
      .map(
        (home) =>
          `${home.factionSlot}:${home.starIndex}:${home.starId}:${plan.stars[home.starIndex].x.toFixed(4)},${plan.stars[home.starIndex].y.toFixed(4)}`,
      )
      .join("|");
    const positions = plan.stars
      .map((star) => `${star.x.toFixed(3)},${star.y.toFixed(3)}`)
      .join(";");
    const lanes = plan.lanes
      .map((lane) => `${lane.a}-${lane.b}`)
      .join(",");
    return `${plan.starCount}#${homes}#${positions}#${lanes}`;
  });
  assert.equal(new Set(fingerprints).size, seeds.length);
  const counts = new Set(plans.map((plan) => plan.starCount));
  assert.ok(counts.size >= 8, `expected varied counts, got ${counts.size}`);
  for (let i = 0; i < plans.length; i++) {
    for (let j = i + 1; j < plans.length; j++) {
      assert.notDeepEqual(
        plans[i].homes,
        plans[j].homes,
        `seeds ${seeds[i]} and ${seeds[j]} share home placement`,
      );
    }
  }
});

test("stars have unique ids and readable names, allowed types and realistic attributes", () => {
  const seeds = [7, 42, 500, 1000, 2026];
  const typeCounts = new Map<string, number>();
  let total = 0;
  let planetsSum = 0;
  let richnessSum = 0;
  let habitabilitySum = 0;
  const greekPattern = new RegExp(
    `^(Alpha|Beta|Gamma|Delta|Epsilon|Zeta|Eta|Theta|Iota|Kappa|Lambda|Mu|Nu|Xi|Omicron|Pi|Rho|Sigma|Tau|Upsilon|Phi|Chi|Psi|Omega) [A-Z][a-z]+`,
  );
  for (const seed of seeds) {
    const plan = generateChainGalaxy(seed);
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const star of plan.stars) {
      assert.ok(star.id.length > 0);
      assert.ok(!ids.has(star.id), `duplicate id ${star.id}`);
      ids.add(star.id);
      assert.equal(typeof star.name, "string");
      assert.ok(star.name.trim().length > 0, "star name must not be empty");
      assert.ok(!names.has(star.name), `duplicate name ${star.name}`);
      names.add(star.name);
      assert.ok(Number.isFinite(star.x) && Number.isFinite(star.y));
      assert.ok(
        Math.hypot(star.x, star.y) <= 980 + 1e-6,
        `star ${star.id} escaped the galaxy rim`,
      );
      assert.ok(
        (ALLOWED_TYPES as string[]).includes(star.type),
        `unexpected stellar type ${star.type}`,
      );
      assert.ok(
        Number.isInteger(star.planets) && star.planets >= 1 && star.planets <= 10,
        `planets out of range for ${star.id}: ${star.planets}`,
      );
      assert.ok(
        star.richness >= 0.65 && star.richness <= 1.85,
        `richness out of range for ${star.id}: ${star.richness}`,
      );
      assert.ok(
        star.habitability >= 0.08 && star.habitability <= 0.9,
        `habitability out of range for ${star.id}: ${star.habitability}`,
      );
      assert.ok(star.region.length > 0);
      assert.ok(star.regionName.length > 0);
      typeCounts.set(star.type, (typeCounts.get(star.type) ?? 0) + 1);
      total++;
      planetsSum += star.planets;
      richnessSum += star.richness;
      habitabilitySum += star.habitability;
    }
    assert.equal(ids.size, plan.starCount);
    assert.equal(names.size, plan.starCount);
    // Ids are star-<index> except Sol, which becomes "sol" and frees its old id.
    const solStars = plan.stars.filter((star) => star.id === "sol");
    assert.equal(solStars.length, 1);
    for (const star of plan.stars) {
      if (star.id === "sol") continue;
      const match = /^star-(\d+)$/.exec(star.id);
      assert.ok(match, `unexpected star id ${star.id}`);
      const index = Number(match[1]);
      assert.ok(index >= 0 && index < plan.starCount);
    }
    // Curated real names and catalogue-style generated names both appear.
    const curatedPresent = ["Sirius", "Alpha Centauri", "Proxima Centauri", "Rigel", "Altair"].filter(
      (name) => names.has(name),
    );
    assert.equal(curatedPresent.length, 5);
    const numericCatalogNames = plan.stars.filter((star) =>
      /^(Gliese \d+|Kepler-\d+|HD \d+|LHS \d+|Ross \d+ [A-F]|HIP \d+|Wolf \d+)$/.test(
        star.name,
      ),
    ).length;
    const greekNames = plan.stars.filter((star) => greekPattern.test(star.name)).length;
    assert.ok(greekNames >= 5, `expected Greek-letter names, got ${greekNames}`);
    const generatedNames = numericCatalogNames + greekNames;
    assert.ok(
      generatedNames >= plan.starCount - 110,
      `expected catalogue-style names for ~N-96 stars, got ${generatedNames} of ${plan.starCount}`,
    );
  }
  // Aggregate attribute distributions follow realistic weights.
  for (const type of ALLOWED_TYPES) {
    const share = (typeCounts.get(type) ?? 0) / total;
    const expected = EXPECTED_TYPE_SHARES[type];
    assert.ok(
      Math.abs(share - expected) <= 0.06,
      `${type} share ${share.toFixed(3)} drifted from ${expected}`,
    );
  }
  assert.ok(planetsSum / total > 4.5 && planetsSum / total < 6.5);
  assert.ok(richnessSum / total > 1.1 && richnessSum / total < 1.4);
  // Habitability is skewed low (most worlds hostile-ish) before home boosts.
  assert.ok(habitabilitySum / total > 0.3 && habitabilitySum / total < 0.45);
});

test("thirteen region sectors cover the galaxy with compact, populated wedges", () => {
  for (const seed of [7, 42, 500, 2026]) {
    const plan = generateChainGalaxy(seed);
    const counts = new Map<string, number>();
    const namesById = new Map<string, string>();
    let coreCount = 0;
    for (const star of plan.stars) {
      counts.set(star.regionName, (counts.get(star.regionName) ?? 0) + 1);
      namesById.set(star.region, star.regionName);
      const radius = Math.hypot(star.x, star.y);
      if (star.regionName === "Galactic Core") {
        coreCount++;
        assert.equal(star.region, "core");
        assert.ok(radius < 180);
      } else if (INNER_SECTOR_NAMES.includes(star.regionName)) {
        assert.ok(star.region.startsWith("inner-"));
        assert.ok(radius >= 180 && radius < 540);
      } else if (OUTER_SECTOR_NAMES.includes(star.regionName)) {
        assert.ok(star.region.startsWith("outer-"));
        assert.ok(radius >= 540);
      } else {
        assert.fail(`unknown region name ${star.regionName}`);
      }
    }
    assert.deepEqual(
      [...counts.keys()].sort(),
      [...ALL_REGION_NAMES].sort(),
      "every one of the 13 sectors should be used",
    );
    assert.equal(namesById.size, 13);
    assert.equal(new Set(namesById.values()).size, 13);
    const nonCore = ALL_REGION_NAMES.filter(
      (name) => name !== "Galactic Core",
    ).map((name) => counts.get(name)!);
    for (const count of nonCore) {
      assert.ok(count >= 20, `sector starved with only ${count} stars`);
    }
    const maxNonCore = Math.max(...nonCore);
    const minNonCore = Math.min(...nonCore);
    assert.ok(
      maxNonCore <= 3 * minNonCore + 5,
      `sectors wildly unbalanced: ${minNonCore}..${maxNonCore}`,
    );
    const coreShare = coreCount / plan.starCount;
    assert.ok(coreShare > 0.2 && coreShare < 0.45, `core share ${coreShare}`);
  }
});

test("spiral stars fill inner, middle and outer radii, every quadrant and radial bin", () => {
  for (const seed of [7, 424242, 12345, 999, 42, 500, 1000, 2026]) {
    const plan = generateChainGalaxy(seed);
    const { stars, starCount: n } = plan;

    // No pockets: sampled stars have close neighbours at a healthy median.
    const nnRandom = seededRandom(seed ^ 0x5bd1e995);
    const nearest: number[] = [];
    for (let s = 0; s < 80; s++)
      nearest.push(nearestNeighborDistance(stars, Math.floor(nnRandom() * n)));
    nearest.sort((a, b) => a - b);
    assert.ok(
      nearest[40] < 60,
      `seed ${seed}: median nearest-neighbour distance ${nearest[40].toFixed(1)} suggests pockets`,
    );
    assert.ok(nearest[72] < 150, `seed ${seed}: 90th percentile NN ${nearest[72].toFixed(1)}`);
    assert.ok(nearest[79] < 400, `seed ${seed}: max NN ${nearest[79].toFixed(1)}`);

    // Stars fill inner, middle and outer radii, every quadrant and every bin.
    let inner = 0;
    let mid = 0;
    let outer = 0;
    let far = 0;
    const quadrants = [0, 0, 0, 0];
    const radialBins = new Array<number>(10).fill(0);
    for (const star of stars) {
      const radius = Math.hypot(star.x, star.y);
      if (radius < 180) inner++;
      if (radius >= 180 && radius < 540) mid++;
      if (radius >= 540) outer++;
      if (radius > 800) far++;
      radialBins[Math.min(9, Math.floor(radius / 100))]++;
      quadrants[quadrantOf(star)]++;
    }
    assert.ok(inner / n >= 0.2, `seed ${seed}: inner galaxy only ${inner}/${n}`);
    assert.ok(mid / n >= 0.2 && mid / n <= 0.55, `seed ${seed}: mid band ${mid}/${n}`);
    assert.ok(outer / n >= 0.18, `seed ${seed}: outer galaxy only ${outer}/${n}`);
    assert.ok(far / n >= 0.01, `seed ${seed}: rim (>800) only ${far}/${n}`);
    for (let bin = 0; bin < 9; bin++)
      assert.ok(radialBins[bin] >= 5, `seed ${seed}: radial bin ${bin} has ${radialBins[bin]} stars`);
    assert.ok(radialBins[9] >= 1, `seed ${seed}: outermost bin empty`);
    for (const count of quadrants)
      assert.ok(count / n >= 0.1, `seed ${seed}: quadrant has only ${count}/${n} stars`);

    // The lane web touches every star, core, rim and all four quadrants.
    const endpoints = new Set<number>();
    for (const lane of plan.lanes) {
      endpoints.add(lane.a);
      endpoints.add(lane.b);
    }
    assert.equal(endpoints.size, n, `seed ${seed}: some stars have no lanes`);
    const endpointStars = [...endpoints].map((index) => stars[index]);
    const radii = endpointStars.map((star) => Math.hypot(star.x, star.y));
    assert.ok(Math.min(...radii) < 300, `seed ${seed}: web never nears the core`);
    assert.ok(Math.max(...radii) > 650, `seed ${seed}: web never reaches the rim`);
    const endpointQuadrants = new Set(endpointStars.map((star) => quadrantOf(star)));
    assert.equal(endpointQuadrants.size, 4, `seed ${seed}: web misses a quadrant`);
  }
});

test("spiral structure: dense central bulge, continuous arms and outer disk", () => {
  const armLimits = [0.86, 0.91, 0.93];
  for (const seed of [7, 42, 500, 1000, 2026]) {
    const plan = generateChainGalaxy(seed);
    const n = plan.starCount;
    const central = plan.stars.filter(
      (star) => Math.hypot(star.x, star.y) <= 170,
    ).length;
    assert.ok(
      central / n >= 0.15 && central / n <= 0.45,
      `seed ${seed}: central bulge share ${(central / n).toFixed(3)}`,
    );

    // Arms should be continuous: every one of 10 stretches along each arm
    // centre-line has several stars scattered around it.
    for (let arm = 0; arm < 3; arm++) {
      const bins = 10;
      const counts = new Array<number>(bins).fill(0);
      const points = Array.from({ length: bins + 1 }, (_, bin) =>
        diskArmPoint(seed, arm, (bin / bins) * armLimits[arm]),
      );
      for (const star of plan.stars) {
        for (let bin = 0; bin < bins; bin++) {
          const a = points[bin];
          const b = points[bin + 1];
          const tx = b.x - a.x;
          const ty = b.y - a.y;
          const span = Math.hypot(tx, ty) || 1;
          const ux = tx / span;
          const uy = ty / span;
          const dx = star.x - a.x;
          const dy = star.y - a.y;
          const along = dx * ux + dy * uy;
          const perpendicular = Math.abs(-dx * uy + dy * ux);
          const tMid = ((bin + 0.5) / bins) * armLimits[arm];
          const sigma = 14 + 36 * tMid;
          if (
            along >= -4 &&
            along <= span + 4 &&
            perpendicular <= Math.max(14, 2.2 * sigma)
          )
            counts[bin]++;
        }
      }
      for (let bin = 0; bin < bins; bin++) {
        assert.ok(
          counts[bin] >= 2,
          `seed ${seed} arm ${arm} stretch ${bin} has only ${counts[bin]} stars`,
        );
      }
    }
  }
});

test("fully random every time: many seeds give distinct layouts, orientations and counts", () => {
  const seeds = Array.from({ length: 30 }, (_, k) => 3 + k * 104729);
  const fingerprints = new Set<string>();
  const counts = new Set<number>();
  const coreAngles: number[] = [];
  for (const seed of seeds) {
    const plan = generateChainGalaxy(seed);
    const fingerprint = `${plan.starCount}:${plan.stars
      .slice(0, 40)
      .map((star) => `${star.x.toFixed(2)},${star.y.toFixed(2)}`)
      .join(";")}:${plan.homes.map((home) => home.starIndex).join(",")}`;
    fingerprints.add(fingerprint);
    counts.add(plan.starCount);
    // Principal axis of the crowded inner galaxy tracks the random bar angle.
    const core = plan.stars.filter((star) => Math.hypot(star.x, star.y) <= 120);
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const star of core) {
      sx += star.x;
      sy += star.y;
      sxx += star.x * star.x;
      syy += star.y * star.y;
      sxy += star.x * star.y;
    }
    const count = core.length;
    const mx = sx / count;
    const my = sy / count;
    const cxx = sxx / count - mx * mx;
    const cyy = syy / count - my * my;
    const cxy = sxy / count - mx * my;
    coreAngles.push(
      ((0.5 * Math.atan2(2 * cxy, cxx - cyy)) % Math.PI + Math.PI) % Math.PI,
    );
  }
  assert.equal(fingerprints.size, seeds.length);
  assert.ok(counts.size >= 20, `expected varied star counts, got ${counts.size}`);
  const spread = Math.max(...coreAngles) - Math.min(...coreAngles);
  assert.ok(spread > 1.2, `core orientation barely varies across seeds (${spread.toFixed(2)} rad)`);
});

// ---------------------------------------------------------------------------
// Homes
// ---------------------------------------------------------------------------

test("homes: ten well-spread web stars with reserved names; Sol is Terran", () => {
  const reserved = new Set(RESERVED_HOME_NAMES);
  for (const seed of [7, 42, 2026, 1000, 555555, 31337]) {
    const plan = generateChainGalaxy(seed);
    const n = plan.starCount;
    assert.equal(plan.homes.length, 10);
    assert.deepEqual(
      plan.homes.map((home) => home.factionSlot),
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    );
    assert.deepEqual(
      plan.homes.map((home) => home.name),
      RESERVED_HOME_NAMES,
    );
    // Nine alien slots + Terran slot 0.
    assert.equal(startingAlienSpecies().length, 9);

    assert.equal(new Set(plan.homes.map((home) => home.starIndex)).size, 10);
    assert.equal(new Set(plan.homes.map((home) => home.starId)).size, 10);
    const homeIndices = plan.homes.map((home) => home.starIndex);
    const homeIndexSet = new Set(homeIndices);

    // Graph-aware spread: homes are well separated by hyperlane hops.
    const adjacency = adjacencyFromLanes(n, plan.lanes);
    let minHops = Infinity;
    for (const start of homeIndices) {
      const hops = bfsHops(adjacency, start);
      for (const other of homeIndices) {
        if (other === start) continue;
        assert.ok(hops[other] >= 0, `seed ${seed}: home unreachable from home`);
        minHops = Math.min(minHops, hops[other]);
      }
    }
    assert.ok(
      minHops >= 4,
      `seed ${seed}: homes only ${minHops} hops apart`,
    );

    // Spatial spread across the galaxy radius and quadrants.
    const radii = homeIndices.map((index) =>
      Math.hypot(plan.stars[index].x, plan.stars[index].y),
    );
    const minRadius = Math.min(...radii);
    const maxRadius = Math.max(...radii);
    assert.ok(
      maxRadius >= 500,
      `seed ${seed}: homes never reach the outer galaxy (max radius ${maxRadius.toFixed(0)})`,
    );
    assert.ok(
      minRadius <= 650,
      `seed ${seed}: homes all hug the rim (min radius ${minRadius.toFixed(0)})`,
    );
    assert.ok(
      maxRadius - minRadius >= 250,
      `seed ${seed}: home radii barely spread (${minRadius.toFixed(0)}..${maxRadius.toFixed(0)})`,
    );
    const homeQuadrants = new Set(
      homeIndices.map((index) => quadrantOf(plan.stars[index])),
    );
    assert.ok(
      homeQuadrants.size >= 3,
      `seed ${seed}: homes cover only ${homeQuadrants.size} quadrants`,
    );

    const sol = plan.homes[0];
    assert.equal(sol.name, "Sol");
    assert.equal(sol.starId, "sol");
    assert.equal(plan.stars[sol.starIndex].id, "sol");
    assert.equal(plan.stars[sol.starIndex].name, "Sol");
    assert.equal(plan.stars.filter((star) => star.name === "Sol").length, 1);
    assert.ok(
      !plan.stars.some((star) => star.id === `star-${sol.starIndex}`),
      "Sol's original star-<n> id should be freed",
    );

    for (const home of plan.homes) {
      const star = plan.stars[home.starIndex];
      assert.ok(star, `home star index ${home.starIndex} out of range`);
      assert.ok(home.starIndex >= 0 && home.starIndex < n);
      assert.equal(home.starId, star.id);
      assert.equal(home.name, star.name);
      assert.ok(star.habitability >= 0.8 && star.habitability <= 0.9);
      assert.ok(star.planets >= 4 && star.planets <= 10);
      assert.ok(star.richness >= 1 && star.richness <= 1.85);
      // Capitals sit on well-connected local web stars: at least two lanes,
      // and every lane touching a home is a short local link (no long bridge).
      const incident = plan.lanes.filter(
        (lane) => lane.a === home.starIndex || lane.b === home.starIndex,
      );
      assert.ok(
        incident.length >= 2,
        `seed ${seed}: home ${home.name} is a web dead-end (${incident.length} lanes)`,
      );
      for (const lane of incident)
        assert.ok(
          lane.distanceLY <= 1500,
          `seed ${seed}: home ${home.name} sits behind a ${lane.distanceLY.toFixed(0)} ly lane`,
        );
    }
    // Reserved names belong only to home stars and never repeat elsewhere.
    const reservedStars = plan.stars.filter((star) => reserved.has(star.name));
    assert.equal(reservedStars.length, 10);
    for (let i = 0; i < plan.stars.length; i++) {
      if (!homeIndexSet.has(i)) assert.ok(!reserved.has(plan.stars[i].name));
    }
  }
});

test("home slots are shuffled and Terran lands at varied spots across the web", () => {
  const solQuadrants = new Set<number>();
  const solStars = new Set<number>();
  const solRadii: number[] = [];
  const homeOrders = new Set<string>();
  for (let k = 0; k < 25; k++) {
    const seed = 1000 + k * 7919;
    const plan = generateChainGalaxy(seed);
    const sol = plan.homes[0];
    const solStar = plan.stars[sol.starIndex];
    solQuadrants.add(quadrantOf(solStar));
    solStars.add(sol.starIndex);
    solRadii.push(Math.hypot(solStar.x, solStar.y));
    const slotByStarOrder = [...plan.homes]
      .sort((a, b) => a.starIndex - b.starIndex)
      .map((home) => home.factionSlot)
      .join(",");
    homeOrders.add(slotByStarOrder);
  }
  assert.ok(
    solQuadrants.size >= 3,
    `expected Terran to roam the galaxy, saw only quadrants ${[...solQuadrants].sort()}`,
  );
  const radiusSpread = Math.max(...solRadii) - Math.min(...solRadii);
  assert.ok(
    radiusSpread > 300,
    `Terran radius barely moved: ${Math.min(...solRadii).toFixed(0)}..${Math.max(...solRadii).toFixed(0)}`,
  );
  assert.ok(
    solStars.size >= 20,
    `expected Terran to land on different stars, saw ${solStars.size} of 25`,
  );
  assert.ok(
    homeOrders.size >= 20,
    `expected shuffled faction assignments, got ${homeOrders.size} of 25`,
  );
  assert.ok(!homeOrders.has("0,1,2,3,4,5,6,7,8,9"));
});

// ---------------------------------------------------------------------------
// Hyperlane web: full galaxies
// ---------------------------------------------------------------------------

test("galaxy lanes match buildHyperlaneWeb on final stars and are id-independent", () => {
  for (const seed of [7, 424242, 12345, 999]) {
    const plan = generateChainGalaxy(seed);
    assert.ok(plan.lanes.length > 0);
    assert.deepEqual(plan.lanes, buildHyperlaneWeb(plan.stars));
    // Renaming every star (including Sol) must not change lane topology.
    const renamed = plan.stars.map((star, index) => ({
      ...star,
      id: `renamed-${index}`,
      name: `Renamed ${index}`,
    }));
    assert.deepEqual(
      buildHyperlaneWeb(renamed).map(({ a, b }) => ({ a, b })),
      plan.lanes.map(({ a, b }) => ({ a, b })),
    );
    // Attribute/home boosts do not move stars or alter the web.
    const mutated = plan.stars.map((star) => ({ ...star }));
    const solStar = mutated[plan.homes[0].starIndex];
    solStar.name = "Not Sol";
    solStar.habitability = 0.1;
    assert.deepEqual(buildHyperlaneWeb(mutated), plan.lanes);
  }
});

test("full galaxies form connected sparse planar webs with branches and loops", (t) => {
  for (const seed of [7, 424242, 12345, 999]) {
    const plan = generateChainGalaxy(seed);
    const { stars, lanes, starCount: n } = plan;
    assertValidWeb(n, stars, lanes, `seed ${seed}`);
    assertWebConnected(n, lanes, `seed ${seed}`);

    const degree = degreeCounts(n, lanes);
    let minDegree = Infinity;
    let maxDegree = 0;
    let branchNodes = 0;
    let leaves = 0;
    for (let i = 0; i < n; i++) {
      minDegree = Math.min(minDegree, degree[i]);
      maxDegree = Math.max(maxDegree, degree[i]);
      if (degree[i] >= 3) branchNodes++;
      if (degree[i] === 1) leaves++;
    }
    const edgeRatio = lanes.length / n;
    const averageDegree = (2 * lanes.length) / n;
    const cycles = lanes.length - n + 1;
    assert.ok(
      edgeRatio >= 1.35 && edgeRatio <= 1.45,
      `seed ${seed}: edge ratio ${edgeRatio.toFixed(3)} outside 1.35..1.45`,
    );
    assert.ok(
      averageDegree >= 2.6 && averageDegree <= 3.0,
      `seed ${seed}: average degree ${averageDegree.toFixed(3)} outside 2.6..3.0`,
    );
    assert.ok(minDegree >= 1, `seed ${seed}: isolated star`);
    assert.ok(maxDegree <= 5, `seed ${seed}: degree ${maxDegree} exceeds cap 5`);
    assert.ok(
      branchNodes / n >= 0.25,
      `seed ${seed}: only ${(100 * branchNodes / n).toFixed(1)}% branch nodes (degree >= 3)`,
    );
    assert.ok(
      cycles >= 0.25 * n,
      `seed ${seed}: only ${cycles} loops (${(cycles / n).toFixed(2)}N)`,
    );
    assert.ok(
      leaves >= 1 && leaves / n <= 0.35,
      `seed ${seed}: ${leaves} leaves (${(100 * leaves / n).toFixed(1)}%)`,
    );

    // Planarity: a subset of the Delaunay triangulation has no crossings.
    assert.equal(
      webCrossings(stars, lanes),
      0,
      `seed ${seed}: hyperlanes cross`,
    );

    // Locality: most lanes are short local hops in light-years.
    const lengths = lanes.map((lane) => lane.distanceLY).sort((a, b) => a - b);
    const percentile = (p: number) =>
      lengths[Math.min(lengths.length - 1, Math.floor(lengths.length * p))];
    const medianLY = percentile(0.5);
    const p90LY = percentile(0.9);
    const p95LY = percentile(0.95);
    const p99LY = percentile(0.99);
    const maxLY = lengths[lengths.length - 1];
    assert.ok(
      medianLY < GALAXY_RADIUS * LIGHT_YEARS_PER_UNIT * 0.02,
      `seed ${seed}: median lane ${medianLY.toFixed(0)} ly is not local`,
    );
    assert.ok(p90LY < 2200, `seed ${seed}: p90 lane ${p90LY.toFixed(0)} ly too long`);
    assert.ok(p95LY < 3000, `seed ${seed}: p95 lane ${p95LY.toFixed(0)} ly too long`);
    assert.ok(p99LY < 7500, `seed ${seed}: p99 lane ${p99LY.toFixed(0)} ly too long`);
    assert.ok(maxLY < 20000, `seed ${seed}: tangle lane ${maxLY.toFixed(0)} ly too long`);

    // Nearest-neighbour locality: each star links to a close neighbour.
    const laneKeys = new Set(lanes.map((lane) => lane.a * n + lane.b));
    const laneKey = (i: number, j: number) =>
      Math.min(i, j) * n + Math.max(i, j);
    let topThreeLinked = 0;
    let nearestLinked = 0;
    for (let i = 0; i < n; i++) {
      let best1 = -1;
      let best2 = -1;
      let best3 = -1;
      let d1 = Infinity;
      let d2 = Infinity;
      let d3 = Infinity;
      const xi = stars[i].x;
      const yi = stars[i].y;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const dx = xi - stars[j].x;
        const dy = yi - stars[j].y;
        const squared = dx * dx + dy * dy;
        if (
          squared < d1 ||
          (squared === d1 && (best1 < 0 || j < best1))
        ) {
          best3 = best2;
          d3 = d2;
          best2 = best1;
          d2 = d1;
          best1 = j;
          d1 = squared;
        } else if (
          squared < d2 ||
          (squared === d2 && (best2 < 0 || j < best2))
        ) {
          best3 = best2;
          d3 = d2;
          best2 = j;
          d2 = squared;
        } else if (
          squared < d3 ||
          (squared === d3 && (best3 < 0 || j < best3))
        ) {
          best3 = j;
          d3 = squared;
        }
      }
      if (laneKeys.has(laneKey(i, best1))) nearestLinked++;
      if (
        laneKeys.has(laneKey(i, best1)) ||
        (best2 >= 0 && laneKeys.has(laneKey(i, best2))) ||
        (best3 >= 0 && laneKeys.has(laneKey(i, best3)))
      )
        topThreeLinked++;
    }
    assert.ok(
      nearestLinked / n >= 0.9,
      `seed ${seed}: only ${(100 * nearestLinked / n).toFixed(1)}% of stars link to their nearest neighbour`,
    );
    assert.ok(
      topThreeLinked / n >= 0.95,
      `seed ${seed}: only ${(100 * topThreeLinked / n).toFixed(1)}% of stars link to a top-3 neighbour`,
    );

    // The web always contains a Euclidean MST (MST weight equals the full
    // complete-graph MST weight, so the cheapest bridges cannot be missing).
    const fullMst = completeMstWeight(stars);
    const webMst = webMstWeight(stars, lanes);
    assert.ok(
      Math.abs(webMst - fullMst) <= 1e-6 * Math.max(1, fullMst),
      `seed ${seed}: web MST weight ${webMst.toFixed(3)} != complete MST ${fullMst.toFixed(3)}`,
    );

    t.diagnostic(
      `seed ${seed}: N=${n} lanes=${lanes.length} (${edgeRatio.toFixed(3)}N) avgDeg=${averageDegree.toFixed(2)} deg[min=${minDegree},max=${maxDegree}] branches=${(100 * branchNodes / n).toFixed(1)}% cycles=${cycles} median=${medianLY.toFixed(0)}ly p95=${p95LY.toFixed(0)}ly max=${maxLY.toFixed(0)}ly NN=${(100 * nearestLinked / n).toFixed(0)}%`,
    );
  }
});

test("hopDistancesFrom walks the generated lane graph (BFS, cached)", () => {
  const plan = generateChainGalaxy(7);
  const neighbors = new Map<string, Array<{ to: string }>>();
  for (const star of plan.stars) neighbors.set(star.id, []);
  for (const lane of plan.lanes) {
    const a = plan.stars[lane.a].id;
    const b = plan.stars[lane.b].id;
    neighbors.get(a)!.push({ to: b });
    neighbors.get(b)!.push({ to: a });
  }
  const graph = { neighbors };
  const solHops = hopDistancesFrom(graph, "sol");
  assert.equal(solHops.size, plan.starCount);
  assert.equal(solHops.get("sol"), 0);
  for (const lane of plan.lanes) {
    const a = plan.stars[lane.a].id;
    const b = plan.stars[lane.b].id;
    assert.ok(
      Math.abs((solHops.get(a) ?? Infinity) - (solHops.get(b) ?? Infinity)) <= 1,
      "adjacent stars must differ by at most one hop",
    );
  }
  // Cached: repeated calls return the same map instance.
  assert.equal(hopDistancesFrom(graph, "sol"), solHops);
  const home = plan.homes[3].starId;
  const homeHops = hopDistancesFrom(graph, home);
  assert.equal(homeHops.get(home), 0);
  assert.ok((homeHops.get("sol") ?? Infinity) >= 4);
});

test("generation stays fast for 1000-1400 stars", (t) => {
  const seeds = [7, 42, 1000, 2026, 500, 123456, 777777, 31337];
  const timings: number[] = [];
  for (const seed of seeds) {
    const start = performance.now();
    generateChainGalaxy(seed);
    timings.push(performance.now() - start);
  }
  const average = timings.reduce((sum, value) => sum + value, 0) / timings.length;
  const plan = generateChainGalaxy(7);
  const webTimings: number[] = [];
  for (let k = 0; k < 3; k++) {
    const start = performance.now();
    buildHyperlaneWeb(plan.stars);
    webTimings.push(performance.now() - start);
  }
  const webAverage =
    webTimings.reduce((sum, value) => sum + value, 0) / webTimings.length;
  t.diagnostic(
    `generateChainGalaxy timings (ms): ${timings.map((value) => value.toFixed(1)).join(", ")}; avg ${average.toFixed(1)}; buildHyperlaneWeb avg ${webAverage.toFixed(1)}ms`,
  );
  // Generous sanity ceilings (typical: galaxy ~15ms, web ~10ms) so CI noise
  // cannot fail the suite while a pathological slowdown still trips it.
  assert.ok(average < 1500, `average generation time ${average.toFixed(1)}ms exceeds 1500ms`);
  assert.ok(Math.max(...timings) < 4000);
  assert.ok(webAverage < 1500, `average web build time ${webAverage.toFixed(1)}ms exceeds 1500ms`);
});

// ---------------------------------------------------------------------------
// buildHyperlaneWeb unit fixtures
// ---------------------------------------------------------------------------

test("buildHyperlaneWeb handles empty, single, pair, triangle and collinear inputs", () => {
  assert.deepEqual(buildHyperlaneWeb([]), []);
  assert.deepEqual(buildHyperlaneWeb([{ x: 5, y: -2 }]), []);
  assert.deepEqual(buildHyperlaneWeb([{ x: 0, y: 0 }, { x: 3, y: 4 }]), [
    { a: 0, b: 1, distanceLY: 5 * LIGHT_YEARS_PER_UNIT },
  ]);

  const triangle: ChainPoint[] = [
    { x: 0, y: 0 },
    { x: 4, y: 0 },
    { x: 0, y: 3 },
  ];
  const triangleLanes = assertFixtureProperties(triangle, "triangle");
  assert.equal(triangleLanes.length, 3);

  // Degenerate all-collinear cloud still yields a connected non-crossing web.
  const collinear: ChainPoint[] = Array.from({ length: 12 }, (_, i) => ({
    x: i * 5,
    y: 2,
  }));
  const collinearLanes = assertFixtureProperties(collinear, "collinear");
  assert.equal(collinearLanes.length, 11);
});

test("buildHyperlaneWeb fixture: 6x6 grid is connected, planar, capped and deterministic", () => {
  const grid: ChainPoint[] = [];
  for (let ix = 0; ix < 6; ix++)
    for (let iy = 0; iy < 6; iy++) grid.push({ x: ix * 10, y: iy * 10 });
  const lanes = assertFixtureProperties(grid, "grid");
  const n = grid.length;
  assert.ok(lanes.length / n >= 1.35 && lanes.length / n <= 1.45);
  const degree = degreeCounts(n, lanes);
  assert.ok(Math.max(...degree) <= 5);
});

test("buildHyperlaneWeb fixture: clustered points connect across gaps without crossings", () => {
  const random = seededRandom(24680);
  const clusters: ChainPoint[] = [];
  const centers = [
    { x: 0, y: 0 },
    { x: 300, y: 0 },
    { x: 0, y: 200 },
    { x: 300, y: 200 },
  ];
  for (const center of centers) {
    for (let k = 0; k < 12; k++) {
      clusters.push({
        x: center.x + random() * 40,
        y: center.y + random() * 40,
      });
    }
  }
  const lanes = assertFixtureProperties(clusters, "clusters");
  const n = clusters.length;
  assert.ok(lanes.length / n >= 1.35 && lanes.length / n <= 1.45);
});

test("buildHyperlaneWeb fixture: 100 random points contain an MST, no crossings, degree cap", () => {
  const random = seededRandom(13579);
  const points: ChainPoint[] = [];
  for (let k = 0; k < 100; k++)
    points.push({ x: random() * 500, y: random() * 500 });
  const lanes = assertFixtureProperties(points, "random100");
  const n = points.length;
  assert.equal(lanes.length, Math.round(1.38 * n));
  const degree = degreeCounts(n, lanes);
  assert.ok(Math.max(...degree) <= 5);
  assert.equal(new Set(lanes.map((lane) => `${lane.a}-${lane.b}`)).size, lanes.length);
});

// ---------------------------------------------------------------------------
// buildNearestNeighborChain (kept helper; no longer defines the galaxy)
// ---------------------------------------------------------------------------

test("buildNearestNeighborChain handles empty, single and pair inputs", () => {
  assert.deepEqual(buildNearestNeighborChain([]), []);
  assert.deepEqual(buildNearestNeighborChain([{ x: 5, y: -2 }]), [0]);
  assert.deepEqual(
    buildNearestNeighborChain([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ]),
    [0, 1],
  );
});

test("buildNearestNeighborChain walks star to nearest unvisited star", () => {
  // Rightmost star e(7) starts the walk: e(7) -> d(6) -> c(2.2) -> b(1) -> a(0).
  const points: ChainPoint[] = [
    { x: 0, y: 0, id: "a" },
    { x: 1, y: 0, id: "b" },
    { x: 2.2, y: 0, id: "c" },
    { x: 6, y: 0, id: "d" },
    { x: 7, y: 0, id: "e" },
  ];
  assert.deepEqual(buildNearestNeighborChain(points), [4, 3, 2, 1, 0]);

  // A shuffled permutation of the same points yields the same walk order.
  const shuffled = [points[2], points[0], points[4], points[1], points[3]];
  assert.deepEqual(
    buildNearestNeighborChain(shuffled).map((index) => shuffled[index].id),
    ["e", "d", "c", "b", "a"],
  );
});

test("buildNearestNeighborChain breaks exact ties by id and leaves input untouched", () => {
  // Rightmost is c; a and b are equidistant, so the smaller id "a" is visited first.
  const tiedNeighbours: ChainPoint[] = [
    { x: 0, y: 0, id: "b" },
    { x: 0, y: 0, id: "a" },
    { x: 2, y: 0, id: "c" },
  ];
  assert.deepEqual(buildNearestNeighborChain(tiedNeighbours), [2, 1, 0]);

  // Rightmost pair coincides at the start; the smaller id "a" starts the walk.
  const tiedStart: ChainPoint[] = [
    { x: 5, y: 0, id: "b" },
    { x: 5, y: 0, id: "a" },
    { x: 0, y: 0, id: "c" },
  ];
  const snapshot = tiedStart.map((point) => ({ ...point }));
  assert.deepEqual(buildNearestNeighborChain(tiedStart), [1, 0, 2]);
  assert.deepEqual(tiedStart, snapshot);
});

test("candidate-list 2-opt untangles the nearest-neighbour walk deterministically", () => {
  const points: ChainPoint[] = [
    { x: 99, y: 66, id: "a" },
    { x: 42, y: 50, id: "b" },
    { x: 29, y: 42, id: "c" },
    { x: 68, y: 16, id: "d" },
    { x: 9, y: 85, id: "e" },
    { x: 31, y: 1, id: "f" },
    { x: 46, y: 29, id: "g" },
    { x: 57, y: 96, id: "h" },
    { x: 2, y: 78, id: "i" },
    { x: 30, y: 32, id: "j" },
    { x: 95, y: 55, id: "k" },
    { x: 67, y: 66, id: "l" },
    { x: 62, y: 16, id: "m" },
  ];
  const pointsById = [...points].sort((a, b) => a.id!.localeCompare(b.id!));
  const nearestOnly = rawNearestNeighborWalk(points);

  const chain = buildNearestNeighborChain(points);
  assert.deepEqual(
    [...chain].sort((a, b) => a - b),
    points.map((_, index) => index),
  );
  const before = pathLength(points, nearestOnly);
  const after = pathLength(points, chain);
  assert.ok(
    after < before - 1,
    `expected 2-opt to shorten the walk (${before.toFixed(2)} -> ${after.toFixed(2)})`,
  );
  assert.ok(
    pathMaxHop(points, chain) < pathMaxHop(points, nearestOnly),
    "2-opt should trim the longest hop",
  );
  // Deterministic and independent of call order.
  assert.deepEqual(buildNearestNeighborChain(points), chain);
  assert.deepEqual(buildNearestNeighborChain(pointsById).length, points.length);
});

test("open-path 2-opt removes crossings and greedy tail jumps on a spiral fixture", () => {
  // Deterministic two-arm spiral cloud with light scatter; the raw greedy
  // nearest-neighbour walk crosses itself and ends in a long tail jump.
  let state = 987654321;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const points: ChainPoint[] = [];
  for (let i = 0; i < 80; i++) {
    const arm = i % 2;
    const t = random();
    const angle = arm * Math.PI + 3.2 * t + (random() - 0.5) * 0.12;
    const radius = 40 + t * 320 + (random() - 0.5) * 18;
    points.push({
      x: Math.cos(angle) * radius + (random() - 0.5) * 20,
      y: Math.sin(angle) * radius + (random() - 0.5) * 20,
      id: `s${String(i).padStart(3, "0")}`,
    });
  }
  const raw = rawNearestNeighborWalk(points);
  const chain = buildNearestNeighborChain(points);
  assert.deepEqual(
    [...chain].sort((a, b) => a - b),
    points.map((_, index) => index),
  );
  assert.ok(pathLength(points, chain) < pathLength(points, raw) * 0.9);
  assert.ok(pathMaxHop(points, chain) < pathMaxHop(points, raw) * 0.5);
  assert.ok(pathCrossings(points, raw) > 0, "fixture should provoke a raw crossing");
  assert.equal(pathCrossings(points, chain), 0);
  assert.deepEqual(buildNearestNeighborChain(points), chain);
});
