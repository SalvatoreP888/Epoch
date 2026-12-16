import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation, emptyCargo } from "./sim";
import type { Facility, Faction, SimEvent, Simulation, Star } from "./sim";
import type { FactionRelation } from "./diplomacy";
import type { Leader, SimApi, SiteKind } from "./simApi";
import {
  ANOMALY_TITLES,
  DIG_TITLES,
  RELICS,
  activeSites,
  placeSite,
  reviewEvents,
} from "./events";
import { habitableWorldIndex } from "./worlds";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function makeApi(logs: SimEvent[]): SimApi {
  return {
    log(sim, type, message, starId) {
      const event: SimEvent = {
        id: sim.nextId++,
        year: sim.year,
        type,
        message,
        ...(starId ? { starId } : {}),
      };
      logs.push(event);
      return event;
    },
    changeRelation() {},
    ports() {
      return new Map<number, { star: Star; terminal: Facility }[]>();
    },
    relationFor(sim, a, b) {
      return sim.relations.find(
        (relation) =>
          (relation.factions[0] === a && relation.factions[1] === b) ||
          (relation.factions[0] === b && relation.factions[1] === a),
      );
    },
    foundFaction() {
      throw new Error("foundFaction should not be called by events");
    },
    rnd() {
      throw new Error("events must never consume the simulation RNG");
    },
  };
}

function setFacilities(
  star: Star,
  opts: { lab?: number; port?: { food: number; fuel: number; metal: number } },
): void {
  const facilities: Facility[] = [];
  if (opts.port) {
    facilities.push({
      id: `${star.id}-port`,
      kind: "port",
      name: "Orbital terminal",
      inventory: { ...emptyCargo(), ...opts.port },
      production: 0,
      worldIndex: 0,
      location: "orbit",
    });
  }
  if (opts.lab !== undefined) {
    facilities.push({
      id: `${star.id}-lab`,
      kind: "lab",
      name: "Applied sciences institute",
      inventory: { ...emptyCargo(), science: opts.lab, metal: 40, fuel: 20, food: 20 },
      production: 1,
      worldIndex: 0,
      location: "surface",
    });
  }
  star.facilities = facilities;
  star.stocks = { ...emptyCargo(), ...(opts.port ?? {}), science: opts.lab ?? 0 };
}

/** Lightweight two-faction galaxy (Sol + Vega) with labs and ports. */
function baseTwoFactionSim(): { sim: Simulation; sol: Star; vega: Star } {
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  const vega = structuredClone(sim.stars[4]);
  vega.id = "vega";
  vega.name = "Vega";
  vega.owner = 1;
  vega.destroyed = false;
  vega.population = 1200;
  vega.troops = 0;
  vega.warships = 0;
  vega.fleetHealth = 0;
  vega.salvageMetal = 0;
  vega.invasion = undefined;
  vega.settlement = undefined;
  vega.occupation = undefined;
  vega.fleetHonors = undefined;
  vega.fleetVeterancy = undefined;
  vega.haulers = [];
  sol.haulers = [];
  setFacilities(sol, {
    lab: 100,
    port: { food: 800, fuel: 400, metal: 1000 },
  });
  setFacilities(vega, {
    lab: 40,
    port: { food: 500, fuel: 250, metal: 600 },
  });

  sim.stars = [sol, vega];
  sim.ships = [];
  sim.events = [];
  sim.almanac = [];
  sim.sites = [];
  sim.leaders = [];
  sim.wars = [];
  sim.battles = [];
  sim.relations = [];

  const vegaFaction: Faction = {
    id: 1,
    name: "Vega Compact",
    color: "#ffffff",
    description: "Test civilization",
    home: "vega",
    disposition: "Cooperative",
    militarization: 0.2,
    lineage: "alien",
    warSupport: 60,
    homeFront: { battles: 0, systems: 0 },
  };
  sim.factions.push(vegaFaction);
  return { sim, sol, vega };
}

function warRelation(a: number, b: number, year: number): FactionRelation {
  return {
    factions: [a, b],
    status: "war",
    sinceYear: year,
    pressure: 0,
    grievance: 0,
    stalemateReviews: 0,
    exchanges: 0,
    battles: 0,
    quietReviews: 0,
    battlesAtReview: 0,
  };
}

function addRuler(
  sim: Simulation,
  factionId: number,
  name: string,
  stress = 30,
): Leader {
  const leader: Leader = {
    id: sim.leaders.length + 1,
    factionId,
    name,
    role: "ruler",
    trait: "Bold",
    ambition: "Glory",
    stress,
    age: 42,
    bornYear: sim.year - 42,
    fame: 0,
    deeds: [],
    alive: true,
  };
  sim.leaders.push(leader);
  return leader;
}

function snapshot(sim: Simulation) {
  const labs = new Map<string, number>();
  const ports = new Map<string, { food: number; fuel: number; metal: number }>();
  for (const star of sim.stars) {
    const lab = star.facilities.find((facility) => facility.kind === "lab");
    if (lab) labs.set(star.id, lab.inventory.science);
    const port = star.facilities.find((facility) => facility.kind === "port");
    if (port) {
      ports.set(star.id, {
        food: port.inventory.food,
        fuel: port.inventory.fuel,
        metal: port.inventory.metal,
      });
    }
  }
  return {
    labs,
    ports,
    producedScience: sim.ledger.produced.science,
    consumed: { ...sim.ledger.consumed },
    leaders: sim.leaders.map((leader) => ({
      alive: leader.alive,
      stress: leader.stress,
      deathYear: leader.deathYear,
      cause: leader.cause,
    })),
    warSupport: sim.factions.map((faction) => faction.warSupport),
  };
}

// ---------------------------------------------------------------------------
// placeSite / activeSites
// ---------------------------------------------------------------------------

test("placeSite validates stars, owners, kinds, duplicates and active cap", () => {
  const sim = createSimulation(7);

  assert.equal(placeSite(sim, "missing-star", "dig"), false);
  // Unowned star with no explicit owner fails.
  assert.equal(placeSite(sim, "star-4", "dig"), false);
  // Unknown owner faction fails.
  assert.equal(placeSite(sim, "star-4", "dig", 99), false);

  assert.equal(placeSite(sim, "sol", "dig"), true);
  const first = sim.sites[0];
  assert.equal(first.owner, 0);
  assert.equal(first.kind, "dig");
  assert.equal(first.chapter, 0);
  assert.ok(first.chapters >= 3 && first.chapters <= 5);
  assert.ok(
    (DIG_TITLES as readonly string[]).some(
      (title) => title.replace("<star>", "Sol") === first.title,
    ),
  );
  assert.equal(first.startedYear, sim.year);
  assert.equal(first.lastYear, sim.year);
  assert.equal(first.outcome, undefined);

  // Duplicate active site on the same star fails.
  assert.equal(placeSite(sim, "sol", "anomaly"), false);

  // Destroyed star fails even when owned.
  const destroyed = sim.stars.find((star) => star.id === "star-4")!;
  destroyed.owner = 0;
  destroyed.destroyed = true;
  assert.equal(placeSite(sim, "star-4", "dig"), false);

  // Explicit owner works on an undestroyed unowned star; bad kind rejected.
  const unowned = sim.stars.find((star) => star.id === "star-5")!;
  unowned.owner = -1;
  unowned.destroyed = false;
  assert.equal(placeSite(sim, "star-5", "bogus" as SiteKind), false);
  assert.equal(placeSite(sim, "star-5", "dig", 0), true);
  const second = sim.sites[sim.sites.length - 1];
  assert.equal(second.owner, 0);
  assert.ok(second.chapters >= 3 && second.chapters <= 5);

  // Anomaly chapters are 2-3 with a title from the anomaly pool.
  const thirdStar = sim.stars.find((star) => star.id === "star-6")!;
  thirdStar.owner = 0;
  thirdStar.destroyed = false;
  assert.equal(placeSite(sim, "star-6", "anomaly"), true);
  const anomaly = sim.sites[sim.sites.length - 1];
  assert.equal(anomaly.owner, 0);
  assert.ok(anomaly.chapters >= 2 && anomaly.chapters <= 3);
  assert.ok((ANOMALY_TITLES as readonly string[]).includes(anomaly.title));

  // Fill the remaining normal slots up to 12 active (currently 3 active).
  for (let i = 7; i <= 15; i++) {
    const star = sim.stars[i];
    star.owner = 0;
    star.destroyed = false;
    assert.equal(placeSite(sim, star.id, i % 2 ? "dig" : "anomaly"), true);
  }
  assert.equal(activeSites(sim).length, 12);
  assert.equal(activeSites(sim, 0).length, 12);
  assert.equal(activeSites(sim, 1).length, 0);

  // 13th normal active site is rejected.
  const thirteenth = sim.stars[16];
  thirteenth.owner = 0;
  thirteenth.destroyed = false;
  assert.equal(placeSite(sim, thirteenth.id, "anomaly"), false);
});

test("myth site is once per galaxy and outside the normal active cap", () => {
  const sim = createSimulation(7);
  for (let i = 0; i < 12; i++) {
    const star = sim.stars[i];
    star.owner = 0;
    star.destroyed = false;
    assert.equal(placeSite(sim, star.id, i % 2 ? "dig" : "anomaly"), true);
  }
  assert.equal(activeSites(sim).length, 12);

  const mythStar = sim.stars[12];
  mythStar.owner = 0;
  mythStar.destroyed = false;
  assert.equal(placeSite(sim, mythStar.id, "myth"), true);
  const myth = sim.sites[sim.sites.length - 1];
  assert.equal(myth.kind, "myth");
  assert.equal(myth.title, "The Silence");
  assert.equal(myth.chapters, 5);
  assert.equal(myth.chapter, 0);
  assert.equal(myth.owner, 0);

  // Second myth is rejected while active...
  assert.equal(placeSite(sim, mythStar.id, "myth"), false);
  const other = sim.stars[13];
  other.owner = 0;
  other.destroyed = false;
  assert.equal(placeSite(sim, other.id, "myth"), false);

  // ...and still rejected after the first myth has completed.
  myth.outcome = "The Silence answered";
  assert.equal(placeSite(sim, other.id, "myth"), false);
  assert.equal(sim.sites.filter((site) => site.kind === "myth").length, 1);
  // Completed myth is not active; normal cap is still full.
  assert.equal(activeSites(sim).length, 12);
  assert.equal(placeSite(sim, other.id, "dig"), false);
});

test("activeSites filters by owner, excludes completed and sorts oldest first", () => {
  const { sim } = baseTwoFactionSim();
  assert.equal(placeSite(sim, "sol", "dig", 0), true);
  sim.year = 2210;
  assert.equal(placeSite(sim, "vega", "anomaly", 1), true);

  assert.deepEqual(
    activeSites(sim).map((site) => site.starId),
    ["sol", "vega"],
  );
  assert.deepEqual(
    activeSites(sim, 1).map((site) => site.starId),
    ["vega"],
  );
  assert.deepEqual(activeSites(sim, 0).map((site) => site.starId), ["sol"]);

  sim.sites[0].outcome = "Mapped the signal — +40 research";
  assert.deepEqual(
    activeSites(sim).map((site) => site.starId),
    ["vega"],
  );
});

// ---------------------------------------------------------------------------
// Site progress and rewards
// ---------------------------------------------------------------------------

test("anomaly site progresses to completion, grants science and updates the ledger", () => {
  const run = () => {
    const sim = createSimulation(7);
    const lab = sim.stars[0].facilities.find((facility) => facility.kind === "lab")!;
    const beforeScience = lab.inventory.science;
    const beforeProduced = sim.ledger.produced.science;
    assert.equal(placeSite(sim, "sol", "anomaly"), true);
    const site = sim.sites[0];
    site.chapters = 1; // one chapter: the first passing progress roll completes it
    const logs: SimEvent[] = [];
    const api = makeApi(logs);
    let reviews = 0;
    while (!site.outcome && reviews < 20) {
      sim.year += 12;
      reviews++;
      const rngBefore = sim.rng;
      reviewEvents(sim, api);
      assert.equal(sim.rng, rngBefore);
    }
    return { sim, lab, beforeScience, beforeProduced, site, logs, reviews };
  };

  const first = run();
  assert.ok(first.site.outcome, "anomaly should complete within 20 reviews");
  const match = /^Mapped the signal — \+(\d+) research$/.exec(first.site.outcome!);
  assert.ok(match, `unexpected outcome: ${first.site.outcome}`);
  const reward = Number(match[1]);
  assert.ok(reward >= 40 && reward <= 120);
  assert.equal(first.lab.inventory.science, first.beforeScience + reward);
  assert.equal(first.sim.ledger.produced.science, first.beforeProduced + reward);
  const completionLogs = first.logs.filter((event) =>
    event.message.includes(first.site.title),
  );
  assert.equal(completionLogs.length, 1);
  assert.equal(completionLogs[0].type, "event");
  assert.equal(completionLogs[0].starId, "sol");
  assert.match(completionLogs[0].message, /Scholars complete their study/);
  assert.equal(activeSites(first.sim).includes(first.site), false);

  // Same seed and fixture reproduce the same chapters, outcome and log text.
  const second = run();
  assert.equal(second.site.outcome, first.site.outcome);
  assert.equal(second.reviews, first.reviews);
  assert.equal(second.site.chapters, first.site.chapters);
  assert.equal(second.logs.length, first.logs.length);
  assert.deepEqual(
    second.logs.map((event) => event.message),
    first.logs.map((event) => event.message),
  );
});

test("dig completion recovers a relic, grants science and boosts a faction modifier", () => {
  const sim = createSimulation(7);
  const faction = sim.factions[0];
  faction.mods = {
    mineOutput: 1,
    farmOutput: 1,
    growth: 1,
    shipStrength: 1,
    garrisonCap: 1,
    expansion: 1,
    aggression: 1,
    fortBuild: 1,
    fleetCap: 1,
  };
  const lab = sim.stars[0].facilities.find((facility) => facility.kind === "lab")!;
  const beforeScience = lab.inventory.science;
  const beforeProduced = sim.ledger.produced.science;
  assert.equal(placeSite(sim, "sol", "dig"), true);
  const site = sim.sites[0];
  site.chapters = 1;
  const logs: SimEvent[] = [];
  const api = makeApi(logs);
  let guard = 0;
  while (!site.outcome && guard++ < 20) {
    sim.year += 12;
    reviewEvents(sim, api);
  }
  assert.ok(site.outcome?.startsWith("Recovered relic: "));
  const relic = site.outcome!.slice("Recovered relic: ".length);
  assert.ok((RELICS as readonly string[]).includes(relic));

  const gained = lab.inventory.science - beforeScience;
  assert.ok(gained >= 80 && gained <= 160);
  assert.equal(sim.ledger.produced.science - beforeProduced, gained);

  const shipBoosted = faction.mods.shipStrength !== 1;
  const mineBoosted = faction.mods.mineOutput !== 1;
  assert.equal(Number(shipBoosted) + Number(mineBoosted), 1);
  const boosted = shipBoosted ? faction.mods.shipStrength : faction.mods.mineOutput;
  assert.ok(boosted >= 1.03 - 1e-9 && boosted <= 1.05 + 1e-9, `boost ${boosted}`);
  if (shipBoosted) assert.equal(faction.mods.mineOutput, 1);
  else assert.equal(faction.mods.shipStrength, 1);

  const log = logs.find((event) => event.message.includes(relic));
  assert.ok(log);
  assert.equal(log.type, "event");
  assert.equal(log.starId, "sol");
  assert.ok(log.message.includes(site.title));
  assert.ok(log.message.includes("Archaeologists finish"));
});

test("reviewEvents spawns normal sites over many reviews and logs them", () => {
  const sim = createSimulation(7);
  const logs: SimEvent[] = [];
  const api = makeApi(logs);
  const isSpawnLog = (event: SimEvent) =>
    event.starId === "sol" &&
    (event.message.startsWith("Scholars report an anomaly at Sol") ||
      event.message.startsWith("Explorers report ruins at Sol"));
  for (let i = 0; i < 1000 && !logs.some(isSpawnLog); i++) {
    sim.year += 12;
    reviewEvents(sim, api);
  }
  assert.ok(sim.sites.length > 0, "at least one site should spawn");
  const spawnLog = logs.find(isSpawnLog);
  assert.ok(spawnLog);
  assert.equal(spawnLog.type, "event");
  const spawned = sim.sites.find((site) => site.starId === "sol");
  assert.ok(spawned);
  assert.ok(spawnLog.message.includes(spawned.title));
  assert.ok(logs.some((event) => event.type === "event"));
});

test("myth site spawns only from year 2500 with a rare roll", () => {
  const base = baseTwoFactionSim().sim;

  // Before the unlock year, 100 seeds never produce a myth site.
  for (let seed = 1; seed <= 100; seed++) {
    const sim = structuredClone(base);
    sim.seed = seed;
    sim.year = 2499;
    reviewEvents(sim, makeApi([]));
    assert.equal(sim.sites.some((site) => site.kind === "myth"), false);
  }

  // At year 2500, some seed eventually triggers the one-time myth spawn.
  let spawnedSim: Simulation | undefined;
  for (let seed = 1; seed <= 100 && !spawnedSim; seed++) {
    const sim = structuredClone(base);
    sim.seed = seed;
    sim.year = 2500;
    const logs: SimEvent[] = [];
    reviewEvents(sim, makeApi(logs));
    if (sim.sites.some((site) => site.kind === "myth")) spawnedSim = sim;
  }
  assert.ok(spawnedSim, "myth site should spawn within 100 seeds at year 2500");
  const myths = spawnedSim.sites.filter((site) => site.kind === "myth");
  assert.equal(myths.length, 1);
  assert.equal(myths[0].title, "The Silence");
  assert.equal(myths[0].chapters, 5);
  assert.equal(myths[0].owner, 0);
  assert.equal(myths[0].starId, "sol");
});

// ---------------------------------------------------------------------------
// Ownership, destruction, myth completion, pruning
// ---------------------------------------------------------------------------

test("site transfers owner on capture and is lost when its star is destroyed", () => {
  const { sim, sol } = baseTwoFactionSim();
  assert.equal(placeSite(sim, "sol", "dig"), true);
  const site = sim.sites[0];
  site.chapters = 2; // cannot complete in a single passing review
  const logs: SimEvent[] = [];
  const api = makeApi(logs);

  sol.owner = 1; // captured by Vega Compact
  sim.year += 12;
  reviewEvents(sim, api);
  assert.equal(site.owner, 1);
  assert.equal(site.outcome, undefined);
  assert.ok(site.chapter === 0 || site.chapter === 1);
  assert.ok(activeSites(sim, 1).includes(site));
  assert.equal(activeSites(sim, 0).includes(site), false);

  sol.destroyed = true;
  sim.year += 12;
  reviewEvents(sim, api);
  assert.ok(site.outcome);
  assert.match(site.outcome!, /destroyed/i);
  assert.equal(activeSites(sim).includes(site), false);
  assert.ok(
    logs.some(
      (event) =>
        event.type === "event" &&
        event.starId === "sol" &&
        event.message.includes("was lost when Sol was destroyed"),
    ),
  );
});

test("unowned sites are abandoned rather than progressed", () => {
  const { sim, sol } = baseTwoFactionSim();
  assert.equal(placeSite(sim, "sol", "anomaly", 0), true);
  const site = sim.sites[0];
  site.chapters = 1;
  sol.owner = -1;
  reviewEvents(sim, makeApi([]));
  assert.ok(site.outcome);
  assert.match(site.outcome!, /Abandoned|abandoned/);
  assert.equal(activeSites(sim).includes(site), false);
});

test("myth completion transforms the capital, identity traits and mods, and logs it", () => {
  const sim = createSimulation(7);
  const sol = sim.stars[0];
  const faction = sim.factions[0];
  const identity = faction.identity!;
  const mods = faction.mods!;
  const oldHab = sol.habitability;
  const oldPop = sol.population;
  const oldMods = { ...mods };
  const traitsBefore = [...identity.traits];
  const habitableWorld = sol.worlds.find(
    (world) => world.index === habitableWorldIndex(sol),
  );
  assert.ok(habitableWorld, "capital has a generated habitable world");

  assert.equal(placeSite(sim, "sol", "myth"), true);
  const site = sim.sites[0];
  site.chapters = 1;
  const logs: SimEvent[] = [];
  const api = makeApi(logs);
  let guard = 0;
  while (!site.outcome && guard++ < 20) {
    sim.year += 12;
    const rngBefore = sim.rng;
    reviewEvents(sim, api);
    assert.equal(sim.rng, rngBefore);
  }

  assert.equal(site.outcome, "The Silence answered");
  assert.ok(Math.abs(sol.habitability - Math.min(1, oldHab + 0.15)) < 1e-9);
  assert.ok(Math.abs(sol.population - oldPop * 1.05) < 1e-6);
  assert.ok(
    Math.abs(habitableWorld!.habitability - sol.habitability) < 1e-9,
    "habitable world habitability synced to the transformed capital",
  );
  const worldPopulation = sol.worlds.reduce(
    (sum, world) => sum + world.population,
    0,
  );
  assert.ok(
    Math.abs(worldPopulation - sol.population) < 1e-5,
    "world population shares sum to the new capital population",
  );
  assert.ok(identity.traits.includes("Touched by the Silence"));
  assert.equal(identity.traits.length, Math.min(6, traitsBefore.length + 1));
  assert.ok(Math.abs(mods.shipStrength - oldMods.shipStrength * 1.08) < 1e-9);
  assert.ok(Math.abs(mods.growth - oldMods.growth * 1.05) < 1e-9);
  assert.equal(mods.mineOutput, oldMods.mineOutput);

  const mythLogs = logs.filter((event) => event.message.includes("answers the Silence"));
  assert.equal(mythLogs.length, 1);
  assert.equal(mythLogs[0].type, "event");
  assert.equal(mythLogs[0].starId, "sol");
  assert.ok(mythLogs[0].message.startsWith(`${faction.name} answers the Silence.`));
  assert.ok(mythLogs[0].message.includes("Sol"));

  // The myth site is retained forever and never completes twice.
  sim.year += 12;
  reviewEvents(sim, api);
  assert.ok(sim.sites.includes(site));
  assert.equal(logs.filter((event) => event.message.includes("answers the Silence")).length, 1);
  assert.equal(sim.sites.filter((candidate) => candidate.kind === "myth").length, 1);
});

test("myth trait grant respects the identity trait cap", () => {
  const sim = createSimulation(7);
  const faction = sim.factions[0];
  const traits = ["A", "B", "C", "D", "E", "F"];
  faction.identity!.traits = [...traits];
  assert.equal(placeSite(sim, "sol", "myth"), true);
  const site = sim.sites[0];
  site.chapters = 1;
  const api = makeApi([]);
  let guard = 0;
  while (!site.outcome && guard++ < 20) {
    sim.year += 12;
    reviewEvents(sim, api);
  }
  assert.equal(faction.identity!.traits.length, 6);
  assert.ok(faction.identity!.traits.includes("Touched by the Silence"));
});

test("completed non-myth sites are pruned to 8 oldest-first while myth stays", () => {
  const sim = createSimulation(7);
  for (let i = 0; i < 10; i++) {
    sim.sites.push({
      id: `old-${i}`,
      starId: "sol",
      owner: 0,
      kind: "dig",
      title: `Old Dig ${i}`,
      chapter: 3,
      chapters: 3,
      startedYear: 2200 + i,
      lastYear: 2201 + i,
      outcome: "Recovered relic: Brass Heart",
    });
  }
  sim.sites.push({
    id: "myth-old",
    starId: "sol",
    owner: 0,
    kind: "myth",
    title: "The Silence",
    chapter: 5,
    chapters: 5,
    startedYear: 2200,
    lastYear: 2300,
    outcome: "The Silence answered",
  });
  sim.sites.push({
    id: "active",
    starId: "sol",
    owner: 0,
    kind: "dig",
    title: "Active Dig",
    chapter: 0,
    chapters: 3,
    startedYear: 2400,
    lastYear: 2400,
  });

  reviewEvents(sim, makeApi([]));
  const completed = sim.sites.filter(
    (site) => site.kind !== "myth" && site.outcome !== undefined,
  );
  assert.equal(completed.length, 8);
  assert.equal(sim.sites.some((site) => site.id === "old-0"), false);
  assert.equal(sim.sites.some((site) => site.id === "old-1"), false);
  assert.equal(sim.sites.some((site) => site.id === "old-2"), true);
  assert.equal(sim.sites.some((site) => site.id === "old-9"), true);
  assert.equal(sim.sites.some((site) => site.id === "myth-old"), true);
  assert.equal(sim.sites.some((site) => site.id === "active"), true);
});

// ---------------------------------------------------------------------------
// Espionage black swans
// ---------------------------------------------------------------------------

type OpKind = "assassinated" | "botched" | "theft" | "sabotage" | "coup";

function classifyOp(message: string): OpKind | undefined {
  if (/^.+?'s ruler .+? was assassinated by agents of .+?\.$/.test(message)) {
    return "assassinated";
  }
  if (/^.+? agents botched an attempt on .+?\.$/.test(message)) return "botched";
  if (/^Secrets stolen from .+?: .+? gains \d+ research\.$/.test(message)) return "theft";
  if (/^Saboteurs strike .+?'s stockpiles\./.test(message)) return "sabotage";
  if (/^A coup attempt shakes .+?\. Ruler .+? clings to power/.test(message)) {
    return "coup";
  }
  return undefined;
}

test("espionage black swans fire at most once per review and mutate state cleanly", () => {
  const { sim: base } = baseTwoFactionSim();
  addRuler(base, 0, "Chancellor Aria", 30);
  addRuler(base, 1, "Premier Vex", 30);
  base.relations = [warRelation(0, 1, 2300)];
  const counts: Record<OpKind, number> = {
    assassinated: 0,
    botched: 0,
    theft: 0,
    sabotage: 0,
    coup: 0,
  };

  for (let seed = 1; seed <= 800; seed++) {
    const sim = structuredClone(base);
    sim.seed = seed;
    sim.year = 2300;
    const logs: SimEvent[] = [];
    const api = makeApi(logs);
    const rngBefore = sim.rng;
    const before = snapshot(sim);

    reviewEvents(sim, api);
    assert.equal(sim.rng, rngBefore, "reviewEvents must not consume sim.rng");

    const opLogs = logs.filter((event) => classifyOp(event.message) !== undefined);
    assert.ok(opLogs.length <= 1, "at most one espionage op per review");
    if (!opLogs.length) continue;

    const log = opLogs[0];
    assert.equal(log.type, "event");
    assert.equal(log.year, sim.year);
    const kind = classifyOp(log.message)!;
    counts[kind]++;

    if (kind === "assassinated") {
      const match =
        /^(.+?)'s ruler (.+?) was assassinated by agents of (.+?)\.$/.exec(
          log.message,
        )!;
      const target = sim.factions.find((faction) => faction.name === match[1])!;
      const actor = sim.factions.find((faction) => faction.name === match[3])!;
      const leader = sim.leaders.find(
        (candidate) =>
          candidate.name === match[2] && candidate.factionId === target.id,
      )!;
      assert.equal(leader.alive, false);
      assert.equal(leader.deathYear, sim.year);
      assert.equal(leader.cause, `assassinated by ${actor.name} agents`);
      assert.equal(log.starId, target.home);
      const other = sim.leaders.find(
        (candidate) => candidate.factionId !== target.id,
      )!;
      assert.equal(other.alive, true);
    } else if (kind === "botched") {
      const match = /^(.+?) agents botched an attempt on (.+?)\.$/.exec(
        log.message,
      )!;
      const leader = sim.leaders.find((candidate) => candidate.name === match[2])!;
      assert.equal(leader.alive, true);
      assert.equal(log.starId, sim.factions[leader.factionId].home);
      assert.ok(sim.leaders.every((candidate) => candidate.alive));
    } else if (kind === "theft") {
      const match = /^Secrets stolen from (.+?): (.+?) gains (\d+) research\.$/.exec(
        log.message,
      )!;
      const target = sim.factions.find((faction) => faction.name === match[1])!;
      const actor = sim.factions.find((faction) => faction.name === match[2])!;
      const reward = Number(match[3]);
      assert.ok(reward >= 60 && reward <= 140);
      const actorLab = sim.stars
        .find((star) => star.id === actor.home)!
        .facilities.find((facility) => facility.kind === "lab")!;
      const targetLab = sim.stars
        .find((star) => star.id === target.home)!
        .facilities.find((facility) => facility.kind === "lab")!;
      assert.equal(
        actorLab.inventory.science - before.labs.get(actor.home)!,
        reward,
      );
      assert.equal(targetLab.inventory.science, before.labs.get(target.home));
      assert.equal(sim.ledger.produced.science - before.producedScience, reward);
      assert.equal(log.starId, actor.home);
    } else if (kind === "sabotage") {
      const match = /^Saboteurs strike (.+?)'s stockpiles\./.exec(log.message)!;
      const star = sim.stars.find((candidate) => candidate.name === match[1])!;
      const port = star.facilities.find((facility) => facility.kind === "port")!;
      const beforePort = before.ports.get(star.id)!;
      for (const resource of ["food", "fuel", "metal"] as const) {
        const expectedAfter = beforePort[resource] * 0.8;
        assert.ok(
          Math.abs(port.inventory[resource] - expectedAfter) < 1e-9,
          `${resource} stock should fall by 20%`,
        );
        const removed = beforePort[resource] - port.inventory[resource];
        assert.ok(Math.abs(removed - beforePort[resource] * 0.2) < 1e-9);
        const consumedDelta =
          sim.ledger.consumed[resource] - before.consumed[resource];
        assert.ok(
          Math.abs(consumedDelta - removed) < 1e-9,
          `${resource} consumption must balance the removed stock`,
        );
      }
      assert.equal(sim.ledger.consumed.ore, before.consumed.ore);
      assert.equal(sim.ledger.consumed.science, before.consumed.science);
      assert.equal(sim.ledger.produced.science, before.producedScience);
      const otherStar = sim.stars.find((candidate) => candidate.id !== star.id)!;
      const otherPort = otherStar.facilities.find(
        (facility) => facility.kind === "port",
      )!;
      for (const resource of ["food", "fuel", "metal"] as const) {
        assert.equal(
          otherPort.inventory[resource],
          before.ports.get(otherStar.id)![resource],
        );
      }
      assert.equal(log.starId, star.id);
      // Both rulers untouched by sabotage.
      assert.ok(sim.leaders.every((candidate) => candidate.alive));
    } else if (kind === "coup") {
      const match =
        /^A coup attempt shakes (.+?)\. Ruler (.+?) clings to power/.exec(
          log.message,
        )!;
      const target = sim.factions.find((faction) => faction.name === match[1])!;
      const ruler = sim.leaders.find(
        (candidate) => candidate.factionId === target.id && candidate.role === "ruler",
      )!;
      assert.equal(ruler.name, match[2]);
      const rulerIndex = sim.leaders.indexOf(ruler);
      assert.equal(ruler.stress, before.leaders[rulerIndex].stress + 25);
      assert.equal(target.warSupport, 50);
      const other = sim.factions.find((faction) => faction.id !== target.id)!;
      assert.equal(other.warSupport, 60);
      assert.equal(log.starId, target.home);
    }
  }

  assert.ok(counts.assassinated > 0, "expected at least one assassination");
  assert.ok(counts.theft > 0, "expected at least one tech theft");
  assert.ok(counts.sabotage > 0, "expected at least one sabotage");
  assert.ok(counts.coup > 0, "expected at least one coup");
});

test("espionage ignores pairs without war or rivalry and needs living factions", () => {
  const { sim, vega } = baseTwoFactionSim();
  addRuler(sim, 0, "Chancellor Aria", 30);
  addRuler(sim, 1, "Premier Vex", 30);
  sim.relations = [warRelation(0, 1, 2300)];
  sim.relations[0].status = "truce";
  const logs: SimEvent[] = [];
  const api = makeApi(logs);
  for (let seed = 1; seed <= 100; seed++) {
    sim.seed = seed;
    sim.year = 2300 + seed;
    reviewEvents(sim, api);
  }
  assert.equal(logs.filter((event) => classifyOp(event.message)).length, 0);
  assert.equal(sim.leaders.every((leader) => leader.alive), true);

  // A faction that owns no stars is treated as dead and never targeted.
  const { sim: sim2 } = baseTwoFactionSim();
  addRuler(sim2, 0, "Chancellor Aria", 30);
  addRuler(sim2, 1, "Premier Vex", 30);
  sim2.relations = [warRelation(0, 1, 2300)];
  sim2.stars.find((star) => star.id === "vega")!.owner = -1;
  const logs2: SimEvent[] = [];
  const api2 = makeApi(logs2);
  for (let seed = 1; seed <= 200; seed++) {
    sim2.seed = seed;
    sim2.year = 2300 + seed;
    reviewEvents(sim2, api2);
  }
  assert.equal(logs2.filter((event) => classifyOp(event.message)).length, 0);
  assert.equal(sim2.leaders.every((leader) => leader.alive), true);
});

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

test("reviewEvents is deterministic and never consumes sim.rng", () => {
  const { sim: base } = baseTwoFactionSim();
  addRuler(base, 0, "Chancellor Aria", 30);
  addRuler(base, 1, "Premier Vex", 30);
  base.relations = [warRelation(0, 1, 2300)];
  assert.equal(placeSite(base, "sol", "dig", 0), true);
  assert.equal(placeSite(base, "vega", "anomaly", 1), true);
  base.sites[0].chapters = 2;
  base.sites[1].chapters = 2;
  base.year = 2500;
  base.seed = 42;

  const a = structuredClone(base);
  const b = structuredClone(base);
  const logsA: SimEvent[] = [];
  const logsB: SimEvent[] = [];
  const rngA = a.rng;
  const rngB = b.rng;

  reviewEvents(a, makeApi(logsA));
  reviewEvents(b, makeApi(logsB));

  assert.equal(a.rng, rngA);
  assert.equal(b.rng, rngB);
  assert.equal(a.rng, base.rng);
  assert.deepEqual(a.sites, b.sites);
  assert.deepEqual(
    a.sites.map((site) => site.id),
    base.sites.map((site) => site.id),
  );
  assert.deepEqual(logsA, logsB);
  assert.equal(a.ledger.produced.science, b.ledger.produced.science);
  assert.deepEqual(a.leaders, b.leaders);
});
