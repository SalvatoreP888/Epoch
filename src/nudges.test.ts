import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation, materialTotals, RESOURCES } from "./sim";
import type { Simulation, SimEvent } from "./sim";
import type { Leader, SimApi } from "./simApi";
import { applyNudge, type NudgeKind } from "./nudges";

type LogCall = {
  type: SimEvent["type"];
  message: string;
  starId?: string;
  phenomenon?: SimEvent["phenomenon"];
};

/** Captures log calls and throws if a nudge reaches for shared RNG or diplomacy. */
function stubApi() {
  const logs: LogCall[] = [];
  const api = {
    log(
      sim: Simulation,
      type: SimEvent["type"],
      message: string,
      starId?: string,
      phenomenon?: SimEvent["phenomenon"],
    ): SimEvent {
      logs.push({ type, message, starId, phenomenon });
      return {
        id: sim.nextId++,
        year: sim.year,
        type,
        message,
        ...(starId ? { starId } : {}),
        ...(phenomenon ? { phenomenon } : {}),
      };
    },
    changeRelation(): never {
      throw new Error("nudges must not change relations directly");
    },
    ports(): never {
      throw new Error("nudges must not call ports()");
    },
    relationFor(): undefined {
      return undefined;
    },
    foundFaction(): never {
      throw new Error("nudges must not found factions");
    },
    rnd(): never {
      throw new Error("nudges must not consume sim.rng");
    },
  } as unknown as SimApi;
  return { api, logs };
}

const near = (actual: number, expected: number, tolerance = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
};

const rulerFixture = (overrides: Partial<Leader> = {}): Leader => ({
  id: 1,
  factionId: 0,
  name: "Chancellor Vex",
  role: "ruler",
  trait: "Cautious",
  ambition: "A quiet peace",
  stress: 60,
  age: 52,
  bornYear: 2148,
  fame: 12,
  deeds: [],
  alive: true,
  ...overrides,
});

test("nudges reject unknown and destroyed stars without side effects", () => {
  const sim = createSimulation();
  const { api, logs } = stubApi();
  const kinds: NudgeKind[] = ["omen", "relic", "plague", "blockade", "whisper"];
  for (const kind of kinds) {
    const missing = applyNudge(sim, "no-such-star", kind, api);
    assert.deepEqual(missing, {
      ok: false,
      message: "Choose a star system first.",
    });
  }
  const sol = sim.stars[0];
  const before = {
    population: sol.population,
    warSupport: sim.factions[0].warSupport,
    rng: sim.rng,
  };
  sol.destroyed = true;
  for (const kind of kinds) {
    const result = applyNudge(sim, "sol", kind, api);
    assert.deepEqual(result, {
      ok: false,
      message: "Only the remnants of this system remain.",
    });
  }
  assert.equal(logs.length, 0);
  assert.equal(sol.population, before.population);
  assert.equal(sim.factions[0].warSupport, before.warSupport);
  assert.equal(sim.rng, before.rng);

  sim.stars[0].destroyed = false;
  const unknown = applyNudge(
    sim,
    "sol",
    "meteor" as unknown as NudgeKind,
    api,
  );
  assert.equal(unknown.ok, false);
  assert.equal(logs.length, 0);
});

test("omen raises owner war support and militarization, clamped, and logs a god headline", () => {
  const sim = createSimulation();
  const { api, logs } = stubApi();
  const faction = sim.factions[0];
  faction.militarization = 0.3;
  faction.warSupport = 60;

  const result = applyNudge(sim, "sol", "omen", api);
  assert.equal(result.ok, true);
  assert.equal(
    result.message,
    "Omen sent: Terran Union rallies (+12 war support, +12% militarization).",
  );
  near(faction.militarization, 0.42);
  assert.equal(faction.warSupport, 72);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0], {
    type: "god",
    message:
      "An omen blazes over Sol: the people of Terran Union take it as a sign of destiny.",
    starId: "sol",
    phenomenon: "enrichment",
  });

  // Upper clamps: militarization stops at 1 and war support at 95.
  faction.militarization = 0.95;
  faction.warSupport = 90;
  const clamped = applyNudge(sim, "sol", "omen", api);
  assert.equal(clamped.ok, true);
  assert.equal(faction.militarization, 1);
  assert.equal(faction.warSupport, 95);

  // Unclaimed stars have no people to rally.
  const unowned = applyNudge(sim, "arcturus", "omen", api);
  assert.equal(unowned.ok, false);
  assert.equal(unowned.message, "Arcturus has no people to receive an omen.");
  assert.equal(logs.length, 2);
});

test("relic asks placeSite for a dig; blocked stars return the plain-language failure", () => {
  const sim = createSimulation();
  const { api, logs } = stubApi();
  // A star that already hosts an active mystery must refuse the relic dig.
  sim.sites.push({
    id: "existing-dig",
    starId: "sol",
    owner: 0,
    kind: "dig",
    title: "The Silent Signal",
    chapter: 1,
    chapters: 3,
    startedYear: sim.year,
    lastYear: sim.year,
  });
  const result = applyNudge(sim, "sol", "relic", api);
  assert.equal(result.ok, false);
  assert.equal(
    result.message,
    "Sol already holds an active mystery or cannot host one.",
  );
  assert.equal(logs.length, 0);
});

test("relic honours whichever placement outcome the events module provides", () => {
  const sim = createSimulation();
  const { api, logs } = stubApi();
  const result = applyNudge(sim, "sol", "relic", api);
  if (result.ok) {
    // Real events module accepted the dig.
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0], {
      type: "god",
      message: "A relic surfaces on Sol; scholars rush to study it.",
      starId: "sol",
      phenomenon: "enrichment",
    });
    assert.ok(
      sim.sites.some((site) => site.starId === "sol" && site.kind === "dig"),
      "successful relic nudge should leave a dig site on the star",
    );
  } else {
    // Foundation stub (or any refusal) returns the documented failure text.
    assert.equal(
      result.message,
      "Sol already holds an active mystery or cannot host one.",
    );
    assert.equal(logs.length, 0);
  }
});

test("plague culls population, caps troops, lowers owner war support and logs", () => {
  const sim = createSimulation();
  const { api, logs } = stubApi();
  const sol = sim.stars[0];
  const faction = sim.factions[0];
  sol.population = 1000;
  sol.troops = 950;
  faction.warSupport = 60;

  const result = applyNudge(sim, "sol", "plague", api);
  assert.equal(result.ok, true);
  assert.equal(
    result.message,
    "Plague loosed on Sol: 12% of its people perish.",
  );
  near(sol.population, 880);
  assert.equal(sol.troops, 880);
  assert.equal(faction.warSupport, 52);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0], {
    type: "god",
    message:
      "A plague sweeps Sol; its streets empty and its banners droop.",
    starId: "sol",
    phenomenon: undefined,
  });

  // Troops that fit under the smaller population stay put.
  sol.population = 500;
  sol.troops = 100;
  faction.warSupport = 10;
  const second = applyNudge(sim, "sol", "plague", api);
  assert.equal(second.ok, true);
  near(sol.population, 440);
  assert.equal(sol.troops, 100);
  assert.equal(faction.warSupport, 5);

  // Unowned stars still suffer, but no faction war support changes.
  const arcturus = sim.stars[1];
  arcturus.population = 250;
  arcturus.troops = 10;
  const beforeOwner = arcturus.owner;
  assert.equal(beforeOwner, -1);
  const unowned = applyNudge(sim, "arcturus", "plague", api);
  assert.equal(unowned.ok, true);
  assert.equal(unowned.message, "Plague loosed on Arcturus: 12% of its people perish.");
  near(arcturus.population, 220);
  assert.equal(arcturus.troops, 10);
  assert.equal(faction.warSupport, 5);
  assert.equal(logs.length, 3);
});

test("blockade halves port food/fuel/metal into consumed and weakens the fleet", () => {
  const sim = createSimulation();
  const { api, logs } = stubApi();
  const sol = sim.stars[0];
  const faction = sim.factions[0];
  const port = sol.facilities.find((f) => f.kind === "port")!;
  port.inventory.metal = 1233;
  port.inventory.fuel = 551;
  port.inventory.food = 711;
  port.inventory.ore = 77;
  port.inventory.science = 22;
  sol.fleetHealth = 250;
  const warSupportBefore = faction.warSupport;
  const otherFacilitiesBefore = sol.facilities
    .filter((f) => f !== port)
    .map((f) => ({ id: f.id, inventory: { ...f.inventory } }));
  // Treat the test-fixture stocks as the galaxy's starting material.
  sim.ledger.initial = materialTotals(sim);
  const totalsBefore = materialTotals(sim);
  const consumedBefore = { ...sim.ledger.consumed };

  const result = applyNudge(sim, "sol", "blockade", api);
  assert.equal(result.ok, true);
  assert.equal(
    result.message,
    "Blockade laid on Sol: half its port stocks are lost and its fleet is weakened.",
  );
  assert.equal(port.inventory.metal, 616.5);
  assert.equal(port.inventory.fuel, 275.5);
  assert.equal(port.inventory.food, 355.5);
  // Other resources and facilities are untouched.
  assert.equal(port.inventory.ore, 77);
  assert.equal(port.inventory.science, 22);
  assert.deepEqual(
    sol.facilities
      .filter((f) => f !== port)
      .map((f) => ({ id: f.id, inventory: { ...f.inventory } })),
    otherFacilitiesBefore,
  );
  assert.equal(faction.warSupport, warSupportBefore);
  // Fleet strength drops to 60%.
  near(sol.fleetHealth, 150);
  // Exact drained amounts are booked to the ledger.
  near(sim.ledger.consumed.metal - consumedBefore.metal, 616.5);
  near(sim.ledger.consumed.fuel - consumedBefore.fuel, 275.5);
  near(sim.ledger.consumed.food - consumedBefore.food, 355.5);
  assert.equal(sim.ledger.consumed.ore, consumedBefore.ore);
  assert.equal(sim.ledger.consumed.science, consumedBefore.science);
  // Material totals drop by exactly what was drained so the invariant holds.
  const totalsAfter = materialTotals(sim);
  near(totalsAfter.metal, totalsBefore.metal - 616.5);
  near(totalsAfter.fuel, totalsBefore.fuel - 275.5);
  near(totalsAfter.food, totalsBefore.food - 355.5);
  assert.equal(totalsAfter.ore, totalsBefore.ore);
  assert.equal(totalsAfter.science, totalsBefore.science);
  for (const resource of RESOURCES) {
    near(
      sim.ledger.initial[resource],
      totalsAfter[resource] +
        sim.ledger.consumed[resource] -
        sim.ledger.produced[resource],
      1e-6,
    );
  }
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0], {
    type: "god",
    message:
      "A phantom blockade throttles Sol: convoys turn back and the fleet rusts at anchor.",
    starId: "sol",
    phenomenon: undefined,
  });
});

test("blockade sanitizes non-finite fleet health and refuses stars without a port", () => {
  const withPort = createSimulation();
  const { api, logs } = stubApi();
  withPort.stars[0].fleetHealth = Number.NaN;
  const ok = applyNudge(withPort, "sol", "blockade", api);
  assert.equal(ok.ok, true);
  assert.equal(Number.isFinite(withPort.stars[0].fleetHealth), true);
  assert.equal(withPort.stars[0].fleetHealth, 0);
  assert.equal(logs.length, 1);

  const sim = createSimulation();
  const { api: api2, logs: logs2 } = stubApi();
  const sol = sim.stars[0];
  sol.facilities = sol.facilities.filter((f) => f.kind !== "port");
  sol.fleetHealth = 200;
  const totalsBefore = materialTotals(sim);
  const consumedBefore = { ...sim.ledger.consumed };
  const result = applyNudge(sim, "sol", "blockade", api2);
  assert.equal(result.ok, false);
  assert.equal(result.message, "Sol has no port to blockade.");
  assert.equal(logs2.length, 0);
  assert.equal(sol.fleetHealth, 200);
  assert.deepEqual(materialTotals(sim), totalsBefore);
  assert.deepEqual(sim.ledger.consumed, consumedBefore);
});

test("whisper frays the ruler, lowers war support, clamps, and logs", () => {
  const sim = createSimulation();
  const { api, logs } = stubApi();
  const faction = sim.factions[0];
  faction.warSupport = 60;
  const ruler = rulerFixture();
  // Isolate the synthetic ruler from the real initialized Terran ruler.
  sim.leaders = [ruler];

  const result = applyNudge(sim, "sol", "whisper", api);
  assert.equal(result.ok, true);
  assert.equal(
    result.message,
    "A whisper reaches Terran Union: its ruler is shaken (+25 stress) and war support falls (-15).",
  );
  assert.equal(ruler.stress, 85);
  assert.ok(ruler.deeds.includes("Shaken by a whispered doubt"));
  assert.equal(faction.warSupport, 45);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0], {
    type: "god",
    message:
      "A whispered doubt curls through the court of Terran Union...",
    starId: "sol",
    phenomenon: undefined,
  });

  // Upper stress clamp and lower war-support clamp.
  ruler.stress = 90;
  faction.warSupport = 12;
  const clamped = applyNudge(sim, "sol", "whisper", api);
  assert.equal(clamped.ok, true);
  assert.equal(ruler.stress, 100);
  assert.equal(faction.warSupport, 5);
});

test("repeated whispers do not duplicate the deed and cap deeds at 12", () => {
  const sim = createSimulation();
  const { api } = stubApi();
  const ruler = rulerFixture({ deeds: [] });
  sim.leaders = [ruler];
  for (let i = 0; i < 5; i++) {
    ruler.stress = 0;
    const result = applyNudge(sim, "sol", "whisper", api);
    assert.equal(result.ok, true);
  }
  assert.equal(
    ruler.deeds.filter((deed) => deed === "Shaken by a whispered doubt").length,
    1,
    "whisper deed is not duplicated",
  );
  assert.equal(ruler.deeds.length, 1);

  ruler.deeds = Array.from({ length: 12 }, (_, i) => `Deed ${i}`);
  const result = applyNudge(sim, "sol", "whisper", api);
  assert.equal(result.ok, true);
  assert.equal(ruler.deeds.length, 12, "deeds stay capped at 12");
  assert.equal(ruler.deeds[0], "Deed 1", "oldest deed dropped");
  assert.equal(
    ruler.deeds.filter((deed) => deed === "Shaken by a whispered doubt").length,
    1,
  );
  assert.equal(ruler.deeds[11], "Shaken by a whispered doubt");
});

test("whisper works without a living ruler and refuses unclaimed stars", () => {
  // No leaders at all.
  const bare = createSimulation();
  const { api, logs } = stubApi();
  bare.leaders = [];
  bare.factions[0].warSupport = 60;
  const noRuler = applyNudge(bare, "sol", "whisper", api);
  assert.equal(noRuler.ok, true);
  assert.equal(
    noRuler.message,
    "A whisper reaches Terran Union: war support falls (-15).",
  );
  assert.equal(bare.factions[0].warSupport, 45);
  assert.equal(logs.length, 1);

  // Dead ruler and non-ruler leaders are ignored.
  const dead = createSimulation();
  const { api: api2, logs: logs2 } = stubApi();
  const deadRuler = rulerFixture({ alive: false, stress: 40 });
  const admiral = rulerFixture({
    id: 2,
    name: "Admiral Orr",
    role: "admiral",
    stress: 30,
  });
  dead.leaders = [deadRuler, admiral];
  dead.factions[0].warSupport = 60;
  const ignored = applyNudge(dead, "sol", "whisper", api2);
  assert.equal(ignored.ok, true);
  assert.equal(
    ignored.message,
    "A whisper reaches Terran Union: war support falls (-15).",
  );
  assert.equal(deadRuler.stress, 40);
  assert.equal(admiral.stress, 30);
  assert.equal(dead.factions[0].warSupport, 45);
  assert.equal(logs2.length, 1);

  // Unclaimed star.
  const unowned = applyNudge(dead, "arcturus", "whisper", api2);
  assert.equal(unowned.ok, false);
  assert.equal(unowned.message, "Arcturus has no court to whisper into.");
  assert.equal(logs2.length, 1);
});

test("nudges never consume sim.rng and are deterministic", () => {
  const run = () => {
    const sim = createSimulation();
    const { api, logs } = stubApi();
    sim.stars[0].population = 1000;
    sim.stars[0].troops = 300;
    sim.stars[0].fleetHealth = 240;
    sim.factions[0].militarization = 0.3;
    sim.factions[0].warSupport = 60;
    sim.leaders = [rulerFixture()];
    const rngBefore = sim.rng;
    const results = (["omen", "relic", "plague", "blockade", "whisper"] as NudgeKind[]).map(
      (kind) => applyNudge(sim, "sol", kind, api),
    );
    assert.equal(sim.rng, rngBefore, "nudges must leave sim.rng untouched");
    const port = sim.stars[0].facilities.find((f) => f.kind === "port")!;
    return {
      results,
      logs,
      state: {
        population: sim.stars[0].population,
        troops: sim.stars[0].troops,
        fleetHealth: sim.stars[0].fleetHealth,
        militarization: sim.factions[0].militarization,
        warSupport: sim.factions[0].warSupport,
        stress: sim.leaders[0].stress,
        port: { ...port.inventory },
        consumed: { ...sim.ledger.consumed },
        sites: sim.sites.map((s) => ({ starId: s.starId, kind: s.kind })),
      },
    };
  };
  const first = run();
  const second = run();
  assert.deepEqual(first, second);
});
