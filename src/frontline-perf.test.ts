import assert from "node:assert/strict";
import { test } from "node:test";
import { createSimulation, intervene, surveySystem } from "./sim";
import { relationFor } from "./diplomacy";
import { frontlinePairs } from "./war";

test("frontlinePairs is unchanged and fast after materializing ~5,000 survey stars", () => {
  const sim = createSimulation(7);
  const a = sim.stars[1];
  const b = sim.stars[2];
  assert.ok(intervene(sim, a.id, "seed").ok);
  assert.ok(intervene(sim, b.id, "seed").ok);
  sim.stars.forEach((s, i) => {
    if (s !== a && s !== b) {
      s.x = 100 + i * 10;
      s.y = 100;
    }
  });
  a.x = 0;
  a.y = 0;
  b.x = 0.001;
  b.y = 0;
  const relation = relationFor(sim, a.owner, b.owner)!;
  relation.status = "war";
  relation.sinceYear = sim.year;

  const pairIds = (pairs: Array<[unknown, unknown]>) =>
    pairs.map(([x, y]) => `${(x as { id: string }).id}\u0000${(y as { id: string }).id}`).sort();
  const before = pairIds(frontlinePairs(sim) as Array<[unknown, unknown]>);
  assert.deepEqual(before, [`${a.id}\u0000${b.id}`].sort(), "front exists before materialization");

  // Materialize ~5,000 survey systems crowded right around the front.
  // Unowned survey stars must not crowd the pair out of the neighbourhood
  // nor slow the per-frame neighbour scan.
  for (let i = 0; i < 5000; i++) {
    surveySystem(sim, {
      id: `survey-${i}`,
      name: `EC-${String(i + 1).padStart(5, "0")}`,
      x: 0.0001 * (i % 100),
      y: 0.0001 * Math.floor(i / 100),
      type: "G5 V yellow dwarf",
      planets: 3,
      richness: 1,
      habitability: 0.5,
    });
  }
  assert.ok(sim.stars.length >= 5000, `expected ~5k materialized stars, got ${sim.stars.length}`);

  // Warm up, then take the median of a few runs (generous bound, not flaky-tight).
  frontlinePairs(sim);
  const times: number[] = [];
  let after: ReturnType<typeof frontlinePairs> = frontlinePairs(sim);
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    after = frontlinePairs(sim);
    times.push(performance.now() - t0);
  }
  times.sort((x, y) => x - y);
  const medianMs = times[Math.floor(times.length / 2)];
  assert.deepEqual(pairIds(after as Array<[unknown, unknown]>), before, "same owned-war pairs after materialization");
  assert.ok(medianMs < 50, `frontlinePairs median ${medianMs.toFixed(2)}ms should be well under 50ms with ~5k survey stars`);
});
