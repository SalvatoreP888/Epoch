import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNearestNeighborChain,
  chainGalaxyStarCount,
  CHAIN_GALAXY_MAX_STARS,
  CHAIN_GALAXY_MIN_STARS,
  generateChainGalaxy,
  type ChainGalaxyPlan,
  type ChainPoint,
  type ChainStarSeed,
} from "./chainGalaxy";
import { diskArmPoint, GALAXY_RADIUS } from "./galacticSpace";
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

/** chain position for every star index. */
function chainPositions(plan: ChainGalaxyPlan): number[] {
  const positions = new Array<number>(plan.starCount).fill(-1);
  plan.chain.forEach((starIndex, position) => {
    positions[starIndex] = position;
  });
  return positions;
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
    assert.equal(plan.chain.length, expected);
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
    return `${plan.starCount}#${homes}#${positions}`;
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

test("homes: ten interior, well-spaced chain slots with reserved names; Sol is Terran", () => {
  const reserved = new Set(RESERVED_HOME_NAMES);
  for (const seed of [7, 42, 2026, 1000, 555555, 31337]) {
    const plan = generateChainGalaxy(seed);
    const n = plan.starCount;
    const positions = chainPositions(plan);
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

    const chainSlots = plan.homes.map((home) => positions[home.starIndex]);
    const sorted = [...chainSlots].sort((a, b) => a - b);
    const margin = Math.max(2, Math.floor(n * 0.02));
    assert.ok(sorted[0] >= margin, `first home too close to chain start: ${sorted[0]}`);
    assert.ok(
      sorted[sorted.length - 1] <= n - 1 - margin,
      `last home too close to chain end: ${sorted[sorted.length - 1]}`,
    );
    const minGap = Math.max(2, Math.floor(n / 18));
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i] - sorted[i - 1];
      assert.ok(gap >= minGap, `homes only ${gap} chain steps apart (< ${minGap})`);
      assert.ok(gap <= Math.ceil(n * 0.2), `homes ${gap} chain steps apart (too clustered)`);
    }
    // Roughly every N/10: one home inside each chain decile.
    assert.deepEqual(
      sorted.map((position) => Math.floor((position * 10) / n)),
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    );

    assert.equal(new Set(plan.homes.map((home) => home.starIndex)).size, 10);
    assert.equal(new Set(plan.homes.map((home) => home.starId)).size, 10);
    const homeIndices = new Set(plan.homes.map((home) => home.starIndex));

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
    }
    // Reserved names belong only to home stars and never repeat elsewhere.
    const reservedStars = plan.stars.filter((star) => reserved.has(star.name));
    assert.equal(reservedStars.length, 10);
    for (let i = 0; i < plan.stars.length; i++) {
      if (!homeIndices.has(i)) assert.ok(!reserved.has(plan.stars[i].name));
    }
  }
});

test("home slots are shuffled and Terran lands at a random stretch of the chain", () => {
  const solDeciles = new Set<number>();
  const homeOrders = new Set<string>();
  let minSolFraction = Infinity;
  let maxSolFraction = -Infinity;
  for (let k = 0; k < 25; k++) {
    const seed = 1000 + k * 7919;
    const plan = generateChainGalaxy(seed);
    const positions = chainPositions(plan);
    const n = plan.starCount;
    const solPosition = positions[plan.homes[0].starIndex];
    solDeciles.add(Math.floor((solPosition * 10) / n));
    minSolFraction = Math.min(minSolFraction, solPosition / n);
    maxSolFraction = Math.max(maxSolFraction, solPosition / n);
    const slotByDecile = new Array<number>(10).fill(-1);
    for (const home of plan.homes) {
      const decile = Math.floor((positions[home.starIndex] * 10) / n);
      slotByDecile[decile] = home.factionSlot;
    }
    homeOrders.add(slotByDecile.join(","));
  }
  assert.ok(
    solDeciles.size >= 6,
    `expected Terran to roam the chain, saw only deciles ${[...solDeciles].sort()}`,
  );
  assert.ok(
    maxSolFraction - minSolFraction > 0.5,
    `Terran chain position barely moved: ${minSolFraction}..${maxSolFraction}`,
  );
  assert.ok(
    homeOrders.size >= 20,
    `expected shuffled faction assignments, got ${homeOrders.size} of 25`,
  );
  assert.ok(!homeOrders.has("0,1,2,3,4,5,6,7,8,9"));
});

test("chain is one permutation of every star and survives re-running the builder", () => {
  for (const seed of [7, 42, 500, 1000, 2026]) {
    const plan = generateChainGalaxy(seed);
    const n = plan.starCount;
    assert.equal(plan.chain.length, n);
    const seen = new Uint8Array(n);
    for (const index of plan.chain) {
      assert.ok(Number.isInteger(index) && index >= 0 && index < n);
      assert.equal(seen[index], 0, `duplicate chain index ${index}`);
      seen[index] = 1;
    }
    assert.equal(seen.reduce((sum, flag) => sum + flag, 0), n);
    // Rebuilding from the final stars (including the "sol" rename) must give
    // the exact same physical chain order.
    assert.deepEqual(plan.chain, buildNearestNeighborChain(plan.stars));
  }
});

test("chain links are local, untangled and the chain spans the whole galaxy", () => {
  for (const seed of [7, 424242, 12345, 999, 42, 500, 1000, 2026]) {
    const plan = generateChainGalaxy(seed);
    const { stars, chain, starCount: n } = plan;
    const links: number[] = [];
    for (let i = 0; i < n - 1; i++)
      links.push(distance(stars[chain[i]], stars[chain[i + 1]]));
    assert.ok(links.every((length) => Number.isFinite(length) && length > 0));
    const sortedLinks = [...links].sort((a, b) => a - b);
    const percentile = (p: number) =>
      sortedLinks[Math.min(sortedLinks.length - 1, Math.floor(sortedLinks.length * p))];
    const medianLink = percentile(0.5);
    assert.ok(
      medianLink < 30 && medianLink < GALAXY_RADIUS * 0.03,
      `seed ${seed}: median link ${medianLink.toFixed(1)} is not local`,
    );
    // 2-opt + relocation keep nearly every hop local; only sparse rim stars
    // need bridge lanes, and no hop should cross the whole disk.
    assert.ok(
      percentile(0.9) < 70,
      `seed ${seed}: p90 link ${percentile(0.9).toFixed(1)} too long`,
    );
    assert.ok(
      percentile(0.95) < 95,
      `seed ${seed}: p95 link ${percentile(0.95).toFixed(1)} too long`,
    );
    assert.ok(
      percentile(0.99) < 185,
      `seed ${seed}: p99 link ${percentile(0.99).toFixed(1)} too long`,
    );
    const maxLink = sortedLinks[sortedLinks.length - 1];
    assert.ok(
      maxLink <= 420,
      `seed ${seed}: longest hop ${maxLink.toFixed(0)} units is not a local bridge`,
    );
    const bridgeHops = links.filter((length) => length > 250).length;
    assert.ok(
      bridgeHops <= 4,
      `seed ${seed}: ${bridgeHops} hops longer than 250 units`,
    );
    const shareWithin150 =
      links.filter((length) => length <= 150).length / links.length;
    assert.ok(
      shareWithin150 >= 0.98,
      `seed ${seed}: only ${(shareWithin150 * 100).toFixed(1)}% of links within 150 units`,
    );
    // A clean thread does not cross itself into a web.
    assert.equal(
      pathCrossings(stars, chain),
      0,
      `seed ${seed}: chain links cross each other`,
    );

    // 100 random consecutive links should look local, not like galaxy jumps.
    const random = seededRandom(seed);
    const sampled: number[] = [];
    for (let s = 0; s < 100; s++) {
      const i = 2 + Math.floor(random() * (links.length - 4));
      sampled.push(links[i]);
    }
    const sortedSample = [...sampled].sort((a, b) => a - b);
    assert.ok(
      sortedSample[50] < 40,
      `seed ${seed}: sampled median link ${sortedSample[50].toFixed(1)} too long`,
    );
    assert.ok(
      sampled.filter((length) => length <= 150).length >= 90,
      `seed ${seed}: too few sampled links within 150 units`,
    );
    assert.ok(
      Math.max(...sampled) <= 450,
      `seed ${seed}: absurd jump of ${Math.max(...sampled).toFixed(0)} units`,
    );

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

    // The chain thread itself touches inner, middle and outer galaxy and every quadrant.
    const chainSample = chain.filter((_, position) => position % 25 === 0);
    const sampleRadii = chainSample.map((index) =>
      Math.hypot(stars[index].x, stars[index].y),
    );
    assert.ok(Math.min(...sampleRadii) < 300, `seed ${seed}: chain never nears the core`);
    assert.ok(Math.max(...sampleRadii) > 650, `seed ${seed}: chain never reaches the rim`);
    const sampleQuadrants = new Set(chainSample.map((index) => quadrantOf(stars[index])));
    assert.equal(sampleQuadrants.size, 4, `seed ${seed}: chain misses a quadrant`);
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

test("generation stays fast for 1000-1400 stars", (t) => {
  const seeds = [7, 42, 1000, 2026, 500, 123456, 777777, 31337];
  const timings: number[] = [];
  for (const seed of seeds) {
    const start = performance.now();
    generateChainGalaxy(seed);
    timings.push(performance.now() - start);
  }
  const average = timings.reduce((sum, value) => sum + value, 0) / timings.length;
  t.diagnostic(
    `generateChainGalaxy timings (ms): ${timings.map((value) => value.toFixed(1)).join(", ")}; avg ${average.toFixed(1)}`,
  );
  assert.ok(average < 400, `average generation time ${average.toFixed(1)}ms exceeds 400ms`);
  assert.ok(Math.max(...timings) < 2000);
});

// ---------------------------------------------------------------------------
// buildNearestNeighborChain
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
