import assert from "node:assert/strict";
import { test } from "node:test";
import { createSimulation, materialTotals, RESOURCES, tick } from "./sim";

/**
 * Seeded long run (seed 7, 2200 -> 3800) exercising the whole endless-war
 * loop: frontier pressure ignites first wars, mobilization fields garrisons,
 * invasions capture worlds, exhaustion truces grievance-driven reignitions
 * in time. Assertions carry generous margins around the measured values
 * (first war 2456, war in 100% of sampled reviews after it, 140 declarations,
 * 92 truces, 64 reignitions, 36 captures, peak troops 1.09, 111 orbital
 * conflicts, ~1e-6 material drift, ~3s local). Values recalibrated for the
 * galaxy-scaling mining tree (Task 1), which interleaves observer research
 * and boosts every mine galaxy-wide, then for the Task 2 population/army
 * scale-up (bigger colonies, garrisons and 12% war caps; assertions unchanged,
 * margins grew); Task 6 re-measures at year 40,000.
 */
test("seeded long run: wars ignite, recur after truces, fronts move, nothing is invented", () => {
  const sim = createSimulation(7);
  const observer = { autoPropulsion: true };
  let firstWarYear: number | undefined;
  let warSamples = 0;
  let samplesAfterFirst = 0;
  let warDeclarations = 0;
  let reignitions = 0;
  let truceEntries = 0;
  const everTruce = new Set<string>();
  let captures = 0;
  let peakTroops = 0;
  let peakGrievance = 0;
  const prevStatus = new Map<string, string>();
  const prevOwner = new Map<string, number>();
  for (const s of sim.stars) prevOwner.set(s.id, s.owner);
  for (const r of sim.relations) prevStatus.set(r.factions.join("-"), r.status);

  const troopsNow = () => {
    let n = 0;
    for (const s of sim.stars) {
      n += s.troops || 0;
      if (s.invasion) n += s.invasion.troops || 0;
    }
    for (const sh of sim.ships) if (sh.troops) n += sh.troops;
    return n;
  };

  while (sim.year < 3800 - 1e-9) {
    tick(sim, 2, observer);

    const prevOwned = new Set<number>();
    for (const o of prevOwner.values()) if (o >= 0) prevOwned.add(o);
    for (const s of sim.stars) {
      const prev = prevOwner.get(s.id);
      // A capture hands a world to an already-existing empire; foundings
      // (independence/seeding) hand it to a brand-new one and are not fronts moving.
      if (prev !== undefined && prev >= 0 && s.owner >= 0 && s.owner !== prev && prevOwned.has(s.owner))
        captures++;
      prevOwner.set(s.id, s.owner);
    }

    let anyWar = false;
    for (const r of sim.relations) {
      const key = r.factions.join("-");
      const prev = prevStatus.get(key);
      if (prev !== undefined && prev !== r.status) {
        if (r.status === "war") {
          warDeclarations++;
          if (everTruce.has(key)) reignitions++;
        }
        if (r.status === "truce") {
          truceEntries++;
          everTruce.add(key);
        }
      }
      prevStatus.set(key, r.status);
      peakGrievance = Math.max(peakGrievance, r.grievance);
      if (r.status === "war") anyWar = true;
    }
    if (anyWar && firstWarYear === undefined) firstWarYear = sim.year;
    if (firstWarYear !== undefined) {
      samplesAfterFirst++;
      if (anyWar) warSamples++;
    }
    peakTroops = Math.max(peakTroops, troopsNow());
  }

  // Wars ignite organically from frontier pressure and then never really stop.
  assert.ok(firstWarYear !== undefined && firstWarYear <= 2500, `firstWarYear=${firstWarYear}`);
  assert.ok(samplesAfterFirst > 0);
  assert.ok(
    warSamples / samplesAfterFirst >= 0.8,
    `war fraction after first war = ${warSamples / samplesAfterFirst}`,
  );
  assert.ok(warDeclarations >= 10, `warDeclarations=${warDeclarations}`);
  assert.ok(truceEntries >= 1, `truceEntries=${truceEntries}`);
  assert.ok(reignitions >= 1, `reignitions=${reignitions}`);

  // Fronts actually move and armies exist. troopsLost aggregates starvation
  // and battle losses alike; civilianWarDeaths isolates ground-battle
  // collateral, so its threshold (measured 0.0855 on this seed after the
  // Task 2 scale-up; 0.0029 after Task 1, 0.035 before it) proves real
  // fighting, not just hungry garrisons.
  assert.ok(captures >= 2, `captures=${captures}`);
  assert.ok(peakTroops > 0.2, `peakTroops=${peakTroops}`);
  assert.ok(troopsNow() > 0, "troops still fielded at the end");
  assert.ok(sim.troopsLost > 1, `troopsLost=${sim.troopsLost}`);
  assert.ok(sim.civilianWarDeaths > 0.001, `civilianWarDeaths=${sim.civilianWarDeaths}`);
  assert.ok(sim.conflicts >= 20, `conflicts=${sim.conflicts}`);
  assert.ok(sim.factions.some((f) => f.militarization >= 0.8), "militarization ratcheted up somewhere");
  // Grievance is remembered during the run (peak 30 measured). By year 3800
  // on this timeline every relation has decayed back to zero, so the
  // remembered peak — not the end state — carries the assertion.
  assert.ok(peakGrievance > 0, "grievance remembered somewhere");

  // No phantom winner: territory is spread across several empires at the end.
  const inhabited = sim.stars.filter((s) => s.owner >= 0 && !s.destroyed).length;
  const largest = Math.max(
    ...sim.factions.map((f) => sim.stars.filter((s) => s.owner === f.id && !s.destroyed).length),
  );
  assert.ok(inhabited >= 20, `inhabited=${inhabited}`);
  assert.ok(largest < inhabited, `largest empire holds ${largest} of ${inhabited}`);

  // Conservation and subset invariants hold after 1,600 years of war.
  const totals = materialTotals(sim);
  for (const r of RESOURCES) {
    const expected = sim.ledger.initial[r] + sim.ledger.produced[r] - sim.ledger.consumed[r];
    assert.ok(Math.abs(totals[r] - expected) < 1e-3, `${r}: ${totals[r]} vs ${expected}`);
    assert.ok(totals[r] >= -1e-8, `${r} negative`);
  }
  for (const s of sim.stars) {
    assert.ok(Number.isFinite(s.population) && s.population >= 0);
    assert.ok(s.troops >= -1e-9 && s.troops <= s.population + 1e-9, `${s.id} troops outside population`);
    if (s.invasion)
      assert.ok(s.troops + s.invasion.troops <= s.population + 1e-6, `${s.id} invasion outside population`);
  }
  for (const sh of sim.ships)
    assert.ok((sh.troops ?? 0) <= sh.population + 1e-9, `${sh.id} embarked troops outside ship population`);
});
