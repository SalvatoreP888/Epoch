import test from "node:test";
import assert from "node:assert/strict";
import { newRelation, type FactionRelation } from "./diplomacy";
import {
  occupationOutputFactor,
  reviewHomeFront,
  warAimsFor,
  warExhaustion,
} from "./homefront";
import {
  createSimulation,
  emptyCargo,
  type Faction,
  type Facility,
  type SimEvent,
  type Simulation,
  type Star,
} from "./sim";
import { hashUnit, type DoctrineId, type SimApi, type WarRecord } from "./simApi";
import { warForRelation } from "./story";

/** Mirror of homefront's FNV-1a star-id hash for deterministic roll scans. */
function starHash(id: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function makePort(
  starId: string,
  food = 500,
  fuel = 500,
  metal = 500,
): Facility {
  return {
    id: `${starId}-port`,
    kind: "port",
    name: "Orbital freight terminal",
    inventory: { ore: 0, metal, fuel, food, science: 0 },
    production: 0,
    worldIndex: 0,
    location: "orbit",
  };
}

const neutralMods = () => ({
  mineOutput: 1,
  farmOutput: 1,
  growth: 1,
  shipStrength: 1,
  garrisonCap: 1,
  expansion: 1,
  aggression: 1,
  fortBuild: 1,
  fleetCap: 1,
});

function addFaction(
  sim: Simulation,
  name: string,
  homeStarId: string,
  doctrine: DoctrineId = "mercantile",
): Faction {
  const id = sim.factions.length;
  const faction: Faction = {
    id,
    name,
    color: "#9fb7c9",
    description: "test faction",
    home: homeStarId,
    disposition: "Expansionist",
    militarization: 0.3,
    lineage: "alien",
    warSupport: 60,
    homeFront: { battles: 0, systems: 0 },
    identity: {
      originId: "test",
      origin: "Test Origin",
      civics: [],
      traits: [],
      doctrine,
      techDeck: [],
    },
    mods: neutralMods(),
    leaderMods: { aggression: 1, garrisonCap: 1, shipStrength: 1 },
  };
  sim.factions.push(faction);
  return faction;
}

function claimStar(
  sim: Simulation,
  index: number,
  owner: number,
  population = 100,
  troops = 0,
): Star {
  const star = sim.stars[index];
  star.owner = owner;
  star.population = population;
  star.troops = troops;
  star.humanShare = 1;
  star.destroyed = false;
  star.facilities = [makePort(star.id)];
  return star;
}

interface ApiCalls {
  logs: Array<{ type: SimEvent["type"]; message: string; starId?: string }>;
  relationChanges: Array<{
    status: string;
    message: string;
    starId?: string;
    relation: FactionRelation;
  }>;
  found: Array<{
    star: Star;
    options: Parameters<SimApi["foundFaction"]>[2];
  }>;
}

function makeApi(): { api: SimApi; calls: ApiCalls } {
  const calls: ApiCalls = { logs: [], relationChanges: [], found: [] };
  const api: SimApi = {
    log(sim, type, message, starId) {
      calls.logs.push({ type, message, starId });
      const event: SimEvent = {
        id: sim.nextId++,
        year: sim.year,
        type,
        message,
        ...(starId ? { starId } : {}),
      };
      sim.events.unshift(event);
      return event;
    },
    changeRelation(sim, relation, status, message, starId) {
      calls.relationChanges.push({ status, message, starId, relation });
      relation.status = status;
      relation.sinceYear = sim.year;
      relation.lastChange = {
        id: sim.nextId++,
        year: sim.year,
        type: "diplomacy",
        message,
        ...(starId ? { starId } : {}),
      };
    },
    ports() {
      return new Map();
    },
    relationFor(sim, a, b) {
      return sim.relations.find(
        (relation) =>
          relation.factions[0] === a && relation.factions[1] === b,
      );
    },
    foundFaction(sim, star, options = {}) {
      calls.found.push({ star, options });
      const id = sim.factions.length;
      const faction: Faction = {
        id,
        name: `New Nation ${id}`,
        color: "#ffffff",
        description: "test foundling",
        home: star.id,
        disposition: "Cooperative",
        militarization: 0.15,
        lineage: options.parent?.lineage ?? "human",
        warSupport: 60,
        homeFront: { battles: 0, systems: 0 },
      };
      sim.factions.push(faction);
      star.owner = id;
      return faction;
    },
    rnd() {
      throw new Error("homefront must not draw from sim.rng");
    },
  };
  return { api, calls };
}

function findRevoltYear(
  seed: number,
  starId: string,
  chance: number,
  start = 2300,
): number {
  for (let year = start; year < start + 5000; year++) {
    if (hashUnit(seed, year, starHash(starId), 0x7e007) < chance) return year;
  }
  throw new Error("no revolt roll found");
}

function findBreakawayYear(
  seed: number,
  starIds: string[],
  chance: number,
  start = 2300,
): number {
  for (let year = start; year < start + 200000; year++) {
    if (
      starIds.every(
        (starId) => hashUnit(seed, year, starHash(starId)) < chance,
      )
    )
      return year;
  }
  throw new Error("no breakaway roll found");
}

test("war support falls in a losing war and recovers in peace", () => {
  const sim = createSimulation(7);
  const rival = addFaction(sim, "Vega Compact", sim.stars[2].id);
  claimStar(sim, 2, rival.id, 100);
  const home = sim.factions[0];
  home.homeFront = { battles: 0, systems: 3 }; // currently owns only Sol -> lost 2

  const relation = newRelation(0, rival.id, sim.year);
  relation.status = "war";
  relation.sinceYear = sim.year - 2;
  relation.battles = 3;
  relation.battlesAtReview = 0;
  sim.relations.push(relation);

  const sol = sim.stars[0];
  sol.invasion = { factionId: rival.id, troops: 5, supplies: emptyCargo() };

  const { api } = makeApi();
  reviewHomeFront(sim, api);

  // target = 65 + 0.3*10 - 14 - 8 (invasion) - 2*8 (systems lost) - 3 (battles)
  assert.equal(home.warSupport, 52);
  assert.deepEqual(home.homeFront, { battles: 3, systems: 1 });
  assert.equal(relation.status, "war");

  // Peace: no wars and no invasions -> drift +3 toward 75.
  delete sol.invasion;
  relation.status = "truce";
  relation.battles = 0;
  sim.year += 2;
  reviewHomeFront(sim, api);
  assert.equal(home.warSupport, 55);
  assert.deepEqual(home.homeFront, { battles: 0, systems: 1 });
});

test("negotiated peace fires when exhaustion >= 82 and war age >= 8", () => {
  const sim = createSimulation(7);
  const rival = addFaction(sim, "Vega Compact", sim.stars[1].id);
  const rivalHome = claimStar(sim, 1, rival.id, 100);
  const relation = newRelation(0, rival.id, 2200);
  relation.status = "war";
  relation.sinceYear = 2200;
  relation.grievance = 17;
  relation.battles = 0;
  relation.lastChange = {
    id: 1,
    year: 2200,
    type: "diplomacy",
    message: "test",
    starId: rivalHome.id,
  };
  sim.relations.push(relation);
  const home = sim.factions[0];
  home.warSupport = 5;

  const { api, calls } = makeApi();
  // Age 6: exhausted but too young for an armistice (support 5 -> 9).
  sim.year = 2206;
  reviewHomeFront(sim, api);
  assert.equal(calls.relationChanges.length, 0);
  assert.equal(relation.status, "war");
  assert.equal(home.warSupport, 9);

  // Age 10: still exhausted (support 9 -> 13, exhaustion 87) -> truce.
  sim.year = 2210;
  reviewHomeFront(sim, api);
  assert.equal(calls.relationChanges.length, 1);
  const change = calls.relationChanges[0];
  assert.equal(change.status, "truce");
  assert.equal(
    change.message,
    "Terran Union and Vega Compact agreed to an armistice after 10 years of war: the war-weary Terran Union sued for peace. Grievances remain.",
  );
  assert.equal(change.starId, rivalHome.id);
  assert.equal(relation.status, "truce");
  assert.equal(relation.sinceYear, 2210);
  assert.equal(relation.grievance, 17);
});

test("cumulative war wear drives a long single war to exhaustion and armistice", () => {
  const sim = createSimulation(7);
  const rival = addFaction(sim, "Vega Compact", sim.stars[1].id);
  claimStar(sim, 1, rival.id, 100);
  const relation = newRelation(0, rival.id, 2165);
  relation.status = "war";
  relation.sinceYear = 2165; // 35 years old at first review -> wear cap 36
  sim.relations.push(relation);
  const home = sim.factions[0];
  home.warSupport = 60;
  rival.warSupport = 60;
  const { api, calls } = makeApi();
  let reviews = 0;
  while (relation.status === "war" && reviews < 12) {
    reviewHomeFront(sim, api);
    reviews++;
    sim.year += 2;
  }
  assert.equal(relation.status, "truce");
  assert.equal(calls.relationChanges.length, 1);
  assert.equal(reviews, 6, "gradual downward drift, not an instant armistice");
  assert.equal(home.warSupport, 18);
  assert.equal(rival.warSupport, 18);
  assert.equal(warExhaustion(sim, 0), 82);
  const message = calls.relationChanges[0].message;
  assert.ok(message.includes("armistice after 45 years of war"));
  assert.ok(message.includes("war-weary Terran Union sued for peace"));
});

test("short war does not armistice even once it crosses 8 years", () => {
  const sim = createSimulation(7);
  const rival = addFaction(sim, "Vega Compact", sim.stars[1].id);
  claimStar(sim, 1, rival.id, 100);
  const relation = newRelation(0, rival.id, 2196);
  relation.status = "war";
  relation.sinceYear = 2196; // age 4 at first review
  sim.relations.push(relation);
  const home = sim.factions[0];
  const { api, calls } = makeApi();
  for (let i = 0; i < 3; i++) {
    reviewHomeFront(sim, api);
    sim.year += 2;
  }
  // Reviews at ages 4, 6 and 8: wear is small and support drifts gradually.
  assert.equal(relation.status, "war");
  assert.equal(calls.relationChanges.length, 0);
  assert.ok(Math.abs(home.warSupport - 46.8) < 1e-9);
  assert.ok(warExhaustion(sim, 0) < 82);
});

test("armistice exhaustion threshold is inclusive at support 18, not 19", () => {
  function run(supportBefore: number, militarization: number) {
    const sim = createSimulation(7);
    const rival = addFaction(sim, "Vega Compact", sim.stars[1].id);
    claimStar(sim, 1, rival.id, 100);
    const relation = newRelation(0, rival.id, 2165);
    relation.status = "war";
    relation.sinceYear = 2165; // age 35 -> wear 36
    sim.relations.push(relation);
    const home = sim.factions[0];
    home.warSupport = supportBefore;
    home.militarization = militarization;
    rival.warSupport = 80;
    const { api, calls } = makeApi();
    reviewHomeFront(sim, api);
    return { sim, relation, home, calls };
  }

  // target = 65 + 3 - 14 - 36 = 18; support 22 drifts -4 -> 18 -> exhaustion 82.
  const at82 = run(22, 0.3);
  assert.equal(at82.home.warSupport, 18);
  assert.equal(warExhaustion(at82.sim, 0), 82);
  assert.equal(at82.relation.status, "truce");
  assert.equal(at82.calls.relationChanges.length, 1);

  // target = 65 + 4 - 14 - 36 = 19; support 23 drifts -4 -> 19 -> exhaustion 81.
  const at81 = run(23, 0.4);
  assert.equal(at81.home.warSupport, 19);
  assert.equal(warExhaustion(at81.sim, 0), 81);
  assert.equal(at81.relation.status, "war");
  assert.equal(at81.calls.relationChanges.length, 0);
});

test("harsh occupation breeds resistance, lenient rule decays it", () => {
  const sim = createSimulation(7);
  const raiders = addFaction(sim, "Raiders", sim.stars[1].id, "raider");
  claimStar(sim, 1, raiders.id, 100);
  const merchants = addFaction(
    sim,
    "Merchants",
    sim.stars[4].id,
    "mercantile",
  );
  claimStar(sim, 4, merchants.id, 100);

  // Raider placeholder lenient -> adjusts once to harsh; suppressed garrison.
  const harshSuppressed = claimStar(sim, 2, raiders.id, 100, 0.2);
  harshSuppressed.occupation = {
    by: raiders.id,
    since: 2200,
    resistance: 35,
    compliance: 10,
    policy: "lenient",
    formerOwner: 0,
  };
  // Explicit harsh with no garrison -> unpoliced extra unrest.
  const harshUnpoliced = claimStar(sim, 3, raiders.id, 100, 0);
  harshUnpoliced.occupation = {
    by: raiders.id,
    since: 2200,
    resistance: 35,
    compliance: 10,
    policy: "harsh",
    formerOwner: 0,
  };
  // Mercantile lenient with a suppressing garrison -> resistance decays.
  const lenient = claimStar(sim, 5, merchants.id, 100, 0.2);
  lenient.occupation = {
    by: merchants.id,
    since: 2200,
    resistance: 35,
    compliance: 10,
    policy: "lenient",
    formerOwner: 0,
  };
  // Lenient with a starving port -> low supply adds unrest.
  const lenientStarving = claimStar(sim, 6, merchants.id, 100, 0.2);
  lenientStarving.facilities = [makePort(lenientStarving.id, 10, 500)];
  lenientStarving.occupation = {
    by: merchants.id,
    since: 2200,
    resistance: 35,
    compliance: 10,
    policy: "lenient",
    formerOwner: 0,
  };

  const { api } = makeApi();
  reviewHomeFront(sim, api);

  assert.equal(harshSuppressed.occupation?.policy, "harsh");
  assert.equal(harshSuppressed.occupation?.resistance, 36); // +4 harsh -3 garrison
  assert.equal(harshSuppressed.occupation?.compliance, 11);
  assert.equal(harshUnpoliced.occupation?.resistance, 42); // +4 harsh +3 unpoliced
  assert.equal(harshUnpoliced.occupation?.compliance, 11);
  assert.equal(lenient.occupation?.policy, "lenient");
  assert.equal(lenient.occupation?.resistance, 28); // -4 lenient -3 garrison
  assert.equal(lenient.occupation?.compliance, 13);
  assert.equal(lenientStarving.occupation?.resistance, 30); // -4 -3 +2 low supply
  assert.equal(lenientStarving.occupation?.compliance, 13);
});

test("garrisoned harsh occupation climbs +1 per review, crosses 70 and can revolt", () => {
  let verified = false;
  for (let seed = 1; seed <= 150 && !verified; seed++) {
    const sim = createSimulation(seed);
    const occupiers = addFaction(
      sim,
      "Occupiers",
      sim.stars[1].id,
      "mercantile",
    );
    claimStar(sim, 1, occupiers.id, 100);
    const occupied = claimStar(sim, 2, occupiers.id, 100, 0.2);
    occupied.occupation = {
      by: occupiers.id,
      since: sim.year,
      resistance: 30,
      compliance: 10,
      policy: "harsh",
      formerOwner: 0,
    };
    const { api, calls } = makeApi();
    let sawClimb = false;
    let sawComplianceClimb = false;
    let crossed70 = false;
    let reviews = 0;
    for (let i = 0; i < 65; i++) {
      if (!occupied.occupation) break;
      const resistanceBefore = occupied.occupation.resistance;
      const complianceBefore = occupied.occupation.compliance;
      reviewHomeFront(sim, api);
      reviews++;
      sim.year += 2;
      if (occupied.occupation) {
        if (
          Math.abs(
            occupied.occupation.resistance - resistanceBefore - 1,
          ) < 1e-9
        )
          sawClimb = true;
        if (occupied.occupation.compliance - complianceBefore === 1)
          sawComplianceClimb = true;
        if (occupied.occupation.resistance >= 70) crossed70 = true;
      }
    }
    const revolted = calls.logs.some(
      (log) => log.type === "event" && log.message.includes("rises in revolt"),
    );
    const integrated = calls.logs.some(
      (log) =>
        log.type === "event" && log.message.includes("has been integrated"),
    );
    if (revolted && !integrated) {
      if (revolted) crossed70 = true; // revolt requires resistance >= 70
      assert.ok(sawClimb, "garrisoned harsh resistance climbs +1 per review");
      assert.ok(sawComplianceClimb, "harsh compliance climbs +1 per review");
      assert.ok(crossed70, "harsh resistance crossed the 70 revolt threshold");
      assert.ok(reviews >= 40 && reviews <= 60, `reviews=${reviews}`);
      assert.equal(occupied.occupation, undefined);
      verified = true;
    }
  }
  assert.ok(verified, "expected a seed where harsh rule revolts before integration");
});

test("occupationOutputFactor spans 0.65..1 and is 1 without occupation", () => {
  const sim = createSimulation(7);
  const star = sim.stars[0];
  delete star.occupation;
  assert.equal(occupationOutputFactor(star), 1);
  star.occupation = {
    by: 0,
    since: 2200,
    resistance: 0,
    compliance: 10,
    policy: "lenient",
  };
  assert.equal(occupationOutputFactor(star), 1);
  star.occupation.resistance = 50;
  assert.ok(Math.abs(occupationOutputFactor(star) - 0.825) < 1e-9);
  star.occupation.resistance = 100;
  assert.ok(Math.abs(occupationOutputFactor(star) - 0.65) < 1e-9);
  star.occupation.resistance = 150;
  assert.ok(Math.abs(occupationOutputFactor(star) - 0.65) < 1e-9);
  star.occupation.resistance = -25;
  assert.ok(Math.abs(occupationOutputFactor(star) - 1) < 1e-9);
  star.occupation.resistance = Number.NaN;
  assert.ok(
    occupationOutputFactor(star) >= 0.65 &&
      occupationOutputFactor(star) <= 1,
  );
});

test("compliance 70 ends occupation; stale occupations are cleared", () => {
  const sim = createSimulation(7);
  const occupiers = addFaction(
    sim,
    "Occupiers",
    sim.stars[1].id,
    "mercantile",
  );
  claimStar(sim, 1, occupiers.id, 100);

  const integrated = claimStar(sim, 2, occupiers.id, 100, 0.2);
  integrated.occupation = {
    by: occupiers.id,
    since: 2200,
    resistance: 10,
    compliance: 67,
    policy: "lenient",
    formerOwner: 0,
  };
  const stale = claimStar(sim, 3, occupiers.id, 100, 0.2);
  stale.occupation = {
    by: 0, // not the current owner
    since: 2200,
    resistance: 50,
    compliance: 10,
    policy: "lenient",
    formerOwner: 0,
  };

  const { api, calls } = makeApi();
  reviewHomeFront(sim, api);

  assert.equal(integrated.occupation, undefined);
  assert.equal(stale.occupation, undefined);
  assert.equal(calls.logs.length, 1);
  assert.equal(calls.logs[0].type, "event");
  assert.equal(
    calls.logs[0].message,
    `${integrated.name} has been integrated into Occupiers; the occupation ends.`,
  );
  assert.equal(calls.logs[0].starId, integrated.id);
});

test("revolt restores a living former owner and counts overrun troops", () => {
  const sim = createSimulation(7);
  const occupiers = addFaction(
    sim,
    "Occupiers",
    sim.stars[1].id,
    "mercantile",
  );
  claimStar(sim, 1, occupiers.id, 100);
  const captured = claimStar(sim, 2, occupiers.id, 100, 2);
  captured.defense = 42;
  captured.occupation = {
    by: occupiers.id,
    since: 2200,
    resistance: 99,
    compliance: 20,
    policy: "lenient",
    formerOwner: 0,
  };
  const year = findRevoltYear(sim.seed, captured.id, 0.28);
  sim.year = year;

  const { api, calls } = makeApi();
  reviewHomeFront(sim, api);

  assert.equal(calls.found.length, 0);
  assert.equal(captured.occupation, undefined);
  assert.equal(captured.owner, 0);
  assert.equal(captured.troops, 0);
  assert.ok(Math.abs(captured.population - 98) < 1e-9);
  assert.ok(Math.abs(sim.troopsLost - 2) < 1e-9);
  assert.equal(captured.defense, 42);
  assert.ok(
    calls.logs.some(
      (log) =>
        log.type === "event" &&
        log.message ===
          `${captured.name} rises in revolt and throws off Occupiers rule, returning to Terran Union.` &&
        log.starId === captured.id,
    ),
  );
});

test("revolt with no living former owner founds an independent nation", () => {
  const sim = createSimulation(7);
  const occupiers = addFaction(
    sim,
    "Occupiers",
    sim.stars[1].id,
    "mercantile",
  );
  claimStar(sim, 1, occupiers.id, 100);
  const captured = claimStar(sim, 2, occupiers.id, 100, 1.5);
  captured.occupation = {
    by: occupiers.id,
    since: 2200,
    resistance: 99,
    compliance: 20,
    policy: "lenient",
    formerOwner: 42, // no such faction
  };
  sim.year = findRevoltYear(sim.seed, captured.id, 0.28);

  const { api, calls } = makeApi();
  reviewHomeFront(sim, api);

  assert.equal(calls.found.length, 1);
  assert.equal(calls.found[0].star, captured);
  assert.equal(calls.found[0].options?.kind, "revolt");
  assert.equal(calls.found[0].options?.lineage, "human");
  assert.ok(
    /^(?:.+?) (?:Free State|Republic|Compact|Assembly|League)$/.test(
      calls.found[0].options?.name ?? "",
    ),
    `star-based revolt name, got ${calls.found[0].options?.name}`,
  );
  assert.ok(calls.found[0].options?.name?.startsWith(`${captured.name} `));
  assert.equal(calls.found[0].options?.parent, undefined);
  assert.equal(captured.occupation, undefined);
  assert.equal(captured.troops, 0);
  assert.ok(Math.abs(captured.population - 98.5) < 1e-9);
  assert.ok(Math.abs(sim.troopsLost - 1.5) < 1e-9);
  assert.equal(captured.owner, 2);
  // The foundation's foundFaction logs the revolt founding; homefront adds
  // no duplicate narrative event.
  assert.equal(calls.logs.length, 0);
});

test("revolt founds with star-based name, population lineage and existing former-owner parent", () => {
  const build = (
    humanShare: number,
    formerOwner: "existing" | "invalid" | "capturer",
    extraNames: string[] = [],
  ) => {
    const sim = createSimulation(7);
    const occupiers = addFaction(
      sim,
      "Occupiers",
      sim.stars[1].id,
      "mercantile",
    );
    claimStar(sim, 1, occupiers.id, 100);
    const former = addFaction(sim, "Old Realm", sim.stars[3].id, "mercantile");
    // former owns no stars (lost its last world) but still exists as a record.
    const captured = claimStar(sim, 2, occupiers.id, 100, 1.5);
    captured.humanShare = humanShare;
    captured.occupation = {
      by: occupiers.id,
      since: 2200,
      resistance: 99,
      compliance: 20,
      policy: "lenient",
      formerOwner:
        formerOwner === "existing"
          ? former.id
          : formerOwner === "capturer"
            ? occupiers.id
            : 42,
    };
    for (const name of extraNames) {
      addFaction(sim, name, sim.stars[4].id, "mercantile");
    }
    sim.year = findRevoltYear(sim.seed, captured.id, 0.28);
    const run = makeApi();
    reviewHomeFront(sim, run.api);
    return { sim, captured, former, calls: run.calls };
  };

  // Alien-majority star with a surviving former owner: parent kept, explicit
  // alien lineage and star-based name (no random alienNames draw).
  const alien = build(0, "existing");
  assert.equal(alien.calls.found.length, 1);
  const alienOptions = alien.calls.found[0].options!;
  assert.equal(alienOptions.kind, "revolt");
  assert.equal(alienOptions.lineage, "alien");
  assert.equal(alienOptions.parent, alien.former);
  assert.ok(alienOptions.name!.startsWith(`${alien.captured.name} `));
  assert.match(
    alienOptions.name!,
    / (?:Free State|Republic|Compact|Assembly|League)$/,
  );
  assert.equal(
    ["Ithari", "Nacrean", "Ossari", "Khelt", "Uruun", "Vellari", "Tavren", "Iskari", "Sevrin"].some(
      (name) => alienOptions.name!.startsWith(`${name} `),
    ),
    false,
  );

  // Human-majority star -> human lineage; former owner equal to capturer is
  // omitted rather than passed as a self-parent.
  const human = build(1, "capturer");
  const humanOptions = human.calls.found[0].options!;
  assert.equal(humanOptions.lineage, "human");
  assert.equal(humanOptions.parent, undefined);

  // Duplicate names append II then III deterministically.
  const baseName = alienOptions.name!;
  const dup2 = build(0, "invalid", [baseName]);
  assert.equal(dup2.calls.found[0].options?.name, `${baseName} II`);
  const dup3 = build(0, "invalid", [baseName, `${baseName} II`]);
  assert.equal(dup3.calls.found[0].options?.name, `${baseName} III`);
});

test("breaking away founds one independence when distracted, none in peace", () => {
  const chance = 0.035 * 0.8; // support < 35 is the only distraction
  const year = findBreakawayYear(7, ["tau-ceti", "star-6"], chance);

  // Distracted: two factions each with a home world and a distant periphery.
  const sim = createSimulation(7);
  const terran = sim.factions[0];
  const terranPeriphery = claimStar(sim, 3, 0, 100); // tau-ceti
  const rival = addFaction(sim, "Rim League", sim.stars[1].id);
  claimStar(sim, 1, rival.id, 100);
  const rivalPeriphery = claimStar(sim, 6, rival.id, 100);
  terran.warSupport = 25;
  rival.warSupport = 25;
  sim.year = year;

  const { api, calls } = makeApi();
  reviewHomeFront(sim, api);

  assert.equal(calls.found.length, 1, "only one breakaway per review");
  const found = calls.found[0];
  assert.equal(found.options?.kind, "independence");
  // Faction 0 is considered first and its roll passes for the shared year.
  assert.equal(found.star, terranPeriphery);
  assert.equal(found.options?.parent, terran);
  assert.equal(rivalPeriphery.owner, rival.id);
  assert.equal(terran.warSupport, 28);
  assert.equal(rival.warSupport, 28);

  // Not distracted: same roll, but peace and high war support -> no breakaway.
  const calm = createSimulation(7);
  const calmHome = calm.factions[0];
  claimStar(calm, 3, 0, 100);
  calm.year = year;
  const calmRun = makeApi();
  reviewHomeFront(calm, calmRun.api);
  assert.equal(calmRun.calls.found.length, 0);
  assert.equal(calmHome.warSupport, 63);
  assert.equal(calm.stars[3].owner, 0);
});

test("breakaway skips a star just restored by a revolt this review", () => {
  const seed = 7;
  const breakChance = 0.035 * 0.8;
  let year = -1;
  for (let y = 2300; y < 60000; y++) {
    if (hashUnit(seed, y, starHash("vega"), 0x7e007) >= 0.28) continue;
    if (hashUnit(seed, y, starHash("vega")) >= breakChance) continue;
    if (hashUnit(seed, y, starHash("tau-ceti")) >= breakChance) continue;
    year = y;
    break;
  }
  assert.ok(year > 0);

  const sim = createSimulation(seed);
  const terran = sim.factions[0];
  const sol = sim.stars[0];
  const occupiers = addFaction(
    sim,
    "Occupiers",
    sim.stars[1].id,
    "mercantile",
  );
  claimStar(sim, 1, occupiers.id, 100);
  // Occupied "vega" revolts back to the Terran Union this review; placing it
  // farthest from Sol makes it the breakaway candidate unless it is skipped.
  const restored = claimStar(sim, 2, occupiers.id, 100, 0.2);
  restored.x = sol.x + 100;
  restored.y = sol.y;
  restored.region = "rim-test";
  restored.occupation = {
    by: occupiers.id,
    since: sim.year,
    resistance: 99,
    compliance: 20,
    policy: "lenient",
    formerOwner: 0,
  };
  // A nearer periphery (>60% of the empire's radius) remains available.
  const periphery = claimStar(sim, 3, 0, 100);
  periphery.x = sol.x + 70;
  periphery.y = sol.y;
  periphery.region = "rim-test";
  terran.warSupport = 25; // drifts to 28, still < 35 -> distracted (factor 0.8)
  sim.year = year;

  const { api, calls } = makeApi();
  reviewHomeFront(sim, api);

  assert.equal(calls.found.length, 1);
  assert.equal(restored.owner, 0, "revolt restored star to former owner");
  assert.equal(restored.occupation, undefined);
  assert.equal(calls.found[0].star, periphery);
  assert.equal(calls.found[0].options?.kind, "independence");
  assert.equal(calls.found[0].options?.parent, terran);
  assert.equal(periphery.owner, 2);
});

test("warAimsFor fallback uses defender-owned aims, progress and preview", () => {
  const sim = createSimulation(7);
  const defender = sim.factions[0];
  const attacker = addFaction(sim, "Vega Compact", sim.stars[2].id);
  claimStar(sim, 2, attacker.id, 150);
  const captured = claimStar(sim, 6, attacker.id, 100);
  claimStar(sim, 3, 0, 100);
  claimStar(sim, 4, 0, 100);
  claimStar(sim, 5, 0, 100);
  defender.warSupport = 55; // exhaustion 45
  attacker.warSupport = 80; // exhaustion 20

  const relation = newRelation(0, attacker.id, 2200);
  relation.status = "war";
  relation.sinceYear = 2200;
  relation.ports = [sim.stars[2].id, captured.id];
  // Defender-owned incident star is accepted first in the fallback aims.
  relation.lastChange = {
    id: 1,
    year: 2200,
    type: "diplomacy",
    message: `${attacker.name} declared war against ${defender.name}: test`,
    starId: sim.stars[4].id,
  };
  sim.relations.push(relation);

  const info = warAimsFor(sim, relation);
  assert.equal(info.attackerId, attacker.id);
  assert.equal(info.defenderId, defender.id);
  assert.equal(info.warName, `The ${sim.stars[4].name} War`);
  assert.deepEqual(
    info.aims.map((aim) => aim.starId),
    [sim.stars[4].id, sim.stars[0].id, sim.stars[3].id],
  );
  assert.deepEqual(
    info.aims.map((aim) => aim.captured),
    [false, false, false],
  );
  assert.equal(info.aims[1].name, sim.stars[0].name);
  assert.equal(info.progress, 0);
  assert.equal(info.attackerExhaustion, 20);
  assert.equal(info.defenderExhaustion, 45);
  assert.equal(
    info.peacePreview,
    "If peace holds now: Vega Compact keeps 0 of 3 aims; Terran Union keeps its capital and 2 other claimed systems.",
  );

  // Attacker-held incident star is excluded; defender's first 3 stars fill in.
  relation.lastChange.starId = captured.id;
  const attackerHeld = warAimsFor(sim, relation);
  assert.deepEqual(
    attackerHeld.aims.map((aim) => aim.starId),
    [sim.stars[0].id, sim.stars[3].id, sim.stars[4].id],
  );
  assert.equal(attackerHeld.warName, `The ${sim.stars[0].name} War`);
  assert.equal(attackerHeld.progress, 0);
  assert.equal(
    attackerHeld.peacePreview,
    "If peace holds now: Vega Compact keeps 0 of 3 aims; Terran Union keeps its capital and 2 other claimed systems.",
  );

  // Non-war and missing-faction inputs still return the full shape.
  relation.status = "truce";
  const peaceful = warAimsFor(sim, relation);
  assert.equal(peaceful.warName, "—");
  assert.deepEqual(peaceful.aims, []);
  assert.equal(peaceful.progress, 0);

  const absent = warAimsFor(sim, undefined as never);
  assert.equal(absent.warName, "—");
  assert.deepEqual(absent.aims, []);
  assert.equal(absent.progress, 0);

  const bogus = {
    ...newRelation(0, 99, 2200),
    status: "war",
  } as FactionRelation;
  const missing = warAimsFor(sim, bogus);
  assert.equal(missing.attackerId, 0);
  assert.equal(missing.defenderId, 99);
  assert.deepEqual(missing.aims, []);
  assert.equal(missing.progress, 0);
  assert.equal(missing.attackerExhaustion, 45);
  assert.equal(missing.defenderExhaustion, 40);
  assert.ok(missing.peacePreview.includes("Faction 99"));

  // warExhaustion is 100 - support (default 60 -> 40) clamped 0..100.
  assert.equal(warExhaustion(sim, 0), 45);
  defender.warSupport = 0;
  assert.equal(warExhaustion(sim, 0), 100);
  defender.warSupport = 100;
  assert.equal(warExhaustion(sim, 0), 0);
  delete defender.warSupport;
  assert.equal(warExhaustion(sim, 0), 40);
  assert.equal(warExhaustion(sim, 99), 40);
});

test("warAimsFor parses standing-order war starts with either faction order", () => {
  const sim = createSimulation(7);
  const terran = sim.factions[0];
  const vega = addFaction(sim, "Vega Compact", sim.stars[2].id);
  claimStar(sim, 2, vega.id, 150);
  claimStar(sim, 6, vega.id, 100);
  claimStar(sim, 7, vega.id, 100);
  claimStar(sim, 3, 0, 100);
  claimStar(sim, 4, 0, 100);

  const relation = newRelation(vega.id, terran.id, 2200); // pair order [1, 0]
  relation.status = "war";
  relation.sinceYear = 2200;
  relation.lastChange = {
    id: 1,
    year: 2200,
    type: "diplomacy",
    message:
      "TSS Wayfarer arrived at Sol under a standing military order, opening hostilities between Terran Union and Vega Compact.",
  };
  sim.relations.push(relation);

  // Group A names the Terran Union (second in relation.factions) -> attacker 0.
  const terranAttacks = warAimsFor(sim, relation);
  assert.equal(terranAttacks.attackerId, terran.id);
  assert.equal(terranAttacks.defenderId, vega.id);
  assert.equal(terranAttacks.warName, `The ${sim.stars[2].name} War`);
  assert.deepEqual(
    terranAttacks.aims.map((aim) => aim.starId),
    [sim.stars[2].id, sim.stars[6].id, sim.stars[7].id],
  );
  assert.equal(terranAttacks.progress, 0);
  assert.equal(
    terranAttacks.peacePreview,
    "If peace holds now: Terran Union keeps 0 of 3 aims; Vega Compact keeps its capital and 2 other claimed systems.",
  );

  // Group A names the Vega Compact (first in relation.factions) -> attacker 1.
  relation.lastChange.message =
    "TSS Wayfarer arrived at Sol under a standing military order, opening hostilities between Vega Compact and Terran Union.";
  const vegaAttacks = warAimsFor(sim, relation);
  assert.equal(vegaAttacks.attackerId, vega.id);
  assert.equal(vegaAttacks.defenderId, terran.id);
  assert.equal(vegaAttacks.warName, `The ${sim.stars[0].name} War`);
  assert.deepEqual(
    vegaAttacks.aims.map((aim) => aim.starId),
    [sim.stars[0].id, sim.stars[3].id, sim.stars[4].id],
  );
  assert.equal(
    vegaAttacks.peacePreview,
    "If peace holds now: Vega Compact keeps 0 of 3 aims; Terran Union keeps its capital and 2 other claimed systems.",
  );
});

test("warAimsFor preview reports a lost capital without double-counting", () => {
  const sim = createSimulation(7);
  const defender = sim.factions[0];
  const attacker = addFaction(sim, "Vega Compact", sim.stars[2].id);
  claimStar(sim, 2, attacker.id, 150);
  sim.stars[0].owner = attacker.id; // capital Sol has fallen to the attacker
  claimStar(sim, 3, 0, 100);
  claimStar(sim, 4, 0, 100);
  claimStar(sim, 5, 0, 100);

  const relation = newRelation(0, attacker.id, 2200);
  relation.status = "war";
  relation.sinceYear = 2200;
  relation.lastChange = {
    id: 1,
    year: 2200,
    type: "diplomacy",
    message: `${attacker.name} declared war against ${defender.name}: test`,
    starId: sim.stars[4].id,
  };
  sim.relations.push(relation);

  const info = warAimsFor(sim, relation);
  assert.equal(info.attackerId, attacker.id);
  assert.equal(info.defenderId, defender.id);
  assert.deepEqual(
    info.aims.map((aim) => aim.starId),
    [sim.stars[4].id, sim.stars[3].id, sim.stars[5].id],
  );
  assert.equal(info.progress, 0);
  assert.equal(
    info.peacePreview,
    "If peace holds now: Vega Compact keeps 0 of 3 aims; Terran Union has lost its capital and holds 3 claimed systems.",
  );
});

test("warAimsFor reads a real WarRecord: name, aims, progress, exhaustion and preview", () => {
  const sim = createSimulation(7);
  const defender = sim.factions[0];
  const attacker = addFaction(sim, "Vega Compact", sim.stars[2].id);
  claimStar(sim, 2, attacker.id, 150);
  claimStar(sim, 3, 0, 100);
  claimStar(sim, 5, 0, 100);
  // One aim has already fallen to the attacker: current ownership drives the
  // captured flags while the stored record supplies the 0..1 progress share.
  claimStar(sim, 4, attacker.id, 100);
  const relation = newRelation(0, attacker.id, 2200);
  relation.status = "war";
  relation.sinceYear = 2200;
  sim.relations.push(relation);
  attacker.warSupport = 80;
  defender.warSupport = 30;
  const aims = [sim.stars[0].id, sim.stars[3].id, sim.stars[4].id];
  const war: WarRecord = {
    id: 1_000_000_001,
    name: "The Test War",
    attackerId: attacker.id,
    defenderId: defender.id,
    startYear: 2200,
    battles: 2,
    captures: 1,
    aims,
    aimProgress: 0.3333,
  };
  sim.wars.push(war);
  assert.equal(
    warForRelation(sim, relation),
    war,
    "active story record matches the unordered faction pair",
  );

  const info = warAimsFor(sim, relation);
  assert.equal(info.attackerId, attacker.id);
  assert.equal(info.defenderId, defender.id);
  assert.equal(info.warName, "The Test War");
  assert.deepEqual(
    info.aims.map((aim) => ({
      starId: aim.starId,
      name: aim.name,
      captured: aim.captured,
    })),
    [
      { starId: aims[0], name: sim.stars[0].name, captured: false },
      { starId: aims[1], name: sim.stars[3].name, captured: false },
      { starId: aims[2], name: sim.stars[4].name, captured: true },
    ],
  );
  assert.ok(
    Math.abs(info.progress - 1 / 3) < 1e-9,
    "progress derives from current ownership (1 of 3 captured)",
  );
  assert.equal(info.attackerExhaustion, 20);
  assert.equal(info.defenderExhaustion, 70);
  assert.equal(info.attackerExhaustion, warExhaustion(sim, attacker.id));
  assert.equal(info.defenderExhaustion, warExhaustion(sim, defender.id));
  assert.equal(
    info.peacePreview,
    "If peace holds now: Vega Compact keeps 1 of 3 aims; Terran Union keeps its capital and 1 other claimed system.",
  );
});

test("warAimsFor ignores stale WarRecord.aimProgress when aims exist", () => {
  const sim = createSimulation(7);
  const defender = sim.factions[0];
  const attacker = addFaction(sim, "Vega Compact", sim.stars[2].id);
  claimStar(sim, 2, attacker.id, 150);
  claimStar(sim, 3, 0, 100);
  claimStar(sim, 4, 0, 100);
  claimStar(sim, 5, 0, 100);
  const relation = newRelation(0, attacker.id, 2200);
  relation.status = "war";
  relation.sinceYear = 2200;
  sim.relations.push(relation);
  const aims = [sim.stars[3].id, sim.stars[4].id, sim.stars[5].id];
  sim.wars.push({
    id: 1_000_000_002,
    name: "Stale War",
    attackerId: attacker.id,
    defenderId: defender.id,
    startYear: 2200,
    battles: 0,
    captures: 0,
    aims,
    aimProgress: 1,
  });

  const stale = warAimsFor(sim, relation);
  assert.equal(stale.attackerId, attacker.id);
  assert.equal(stale.defenderId, defender.id);
  assert.equal(stale.aims.length, 3);
  assert.equal(stale.aims.some((aim) => aim.captured), false);
  assert.equal(stale.progress, 0, "stale record.aimProgress=1 is ignored");

  // Current ownership drives progress: 1 of 3 captured.
  sim.stars[3].owner = attacker.id;
  const partial = warAimsFor(sim, relation);
  assert.ok(Math.abs(partial.progress - 1 / 3) < 1e-9);
});

test("mutiny costs troops and ruler stress, gated to once per decade", () => {
  const sim = createSimulation(7);
  const rival = addFaction(sim, "Vega Compact", sim.stars[1].id);
  claimStar(sim, 1, rival.id, 100);
  let year = 2220;
  while (hashUnit(sim.seed, 0, Math.floor(year / 10)) >= 0.5) year += 10;
  sim.year = year;
  const relation = newRelation(0, rival.id, year);
  relation.status = "war";
  relation.sinceYear = year; // age 0: no armistice can intervene
  sim.relations.push(relation);

  const home = sim.factions[0];
  home.warSupport = 5;
  home.homeFront = { battles: 0, systems: 1 };
  const sol = sim.stars[0];
  const populationBefore = sol.population;
  sol.troops = 10;
  sol.invasion = { factionId: rival.id, troops: 1, supplies: emptyCargo() };
  // Replace the foundation-initialized real Terran ruler so this fixture's
  // synthetic ruler is the single source of truth for stress checks.
  sim.leaders = [
    {
      id: 1,
      factionId: 0,
      name: "Ada Voss",
      role: "ruler",
      trait: "Just",
      ambition: "Peace",
      stress: 50,
      age: 40,
      bornYear: year - 40,
      fame: 0,
      deeds: [],
      alive: true,
    },
  ];

  const { api, calls } = makeApi();
  reviewHomeFront(sim, api);

  // Support 5 -> 9 (exhaustion 91); home invasion triggers a mutiny.
  assert.equal(home.warSupport, 9);
  assert.ok(Math.abs(sol.troops - 9.5) < 1e-9);
  assert.ok(Math.abs(sol.population - (populationBefore - 0.5)) < 1e-9);
  assert.ok(Math.abs(sim.troopsLost - 0.5) < 1e-9);
  assert.equal(sim.leaders[0].stress, 65);
  assert.equal(calls.logs.length, 1);
  assert.equal(calls.logs[0].type, "event");
  assert.equal(
    calls.logs[0].message,
    "Terran Union troops mutiny: deserters abandon Sol.",
  );
  assert.equal(relation.status, "war", "young war cannot armistice yet");

  // Two years later in the same decade the mutiny gate is closed even if
  // the home front is still miserable.
  home.warSupport = 5;
  sol.troops = 10;
  sol.population = populationBefore;
  sim.leaders[0].stress = 50;
  sim.year = year + 2;
  reviewHomeFront(sim, api);
  assert.equal(home.warSupport, 9);
  assert.equal(sol.troops, 10);
  assert.ok(Math.abs(sim.troopsLost - 0.5) < 1e-9);
  assert.equal(sim.leaders[0].stress, 50);
  assert.equal(calls.logs.length, 1);
});

test("mutiny failed roll does not retry in the same decade; next decade rolls fresh", () => {
  const seed = 7;
  let failDecade = -1;
  let passDecade = -1;
  for (let decade = 222; decade < 400; decade++) {
    const pass = hashUnit(seed, 0, decade) < 0.5;
    if (!pass && failDecade < 0) failDecade = decade;
    else if (pass && failDecade >= 0) {
      passDecade = decade;
      break;
    }
  }
  assert.ok(failDecade > 0 && passDecade > failDecade);
  const failYear = failDecade * 10;
  const passYear = passDecade * 10;

  const sim = createSimulation(seed);
  const rival = addFaction(sim, "Vega Compact", sim.stars[1].id);
  claimStar(sim, 1, rival.id, 100);
  const relation = newRelation(0, rival.id, failYear);
  relation.status = "war";
  relation.sinceYear = failYear;
  sim.relations.push(relation);
  const home = sim.factions[0];
  home.homeFront = { battles: 0, systems: 1 };
  const sol = sim.stars[0];
  const populationBefore = sol.population;
  sol.troops = 10;
  sol.invasion = { factionId: rival.id, troops: 1, supplies: emptyCargo() };
  sim.leaders.push({
    id: 1,
    factionId: 0,
    name: "Ada Voss",
    role: "ruler",
    trait: "Just",
    ambition: "Peace",
    stress: 50,
    age: 40,
    bornYear: failYear - 40,
    fame: 0,
    deeds: [],
    alive: true,
  });
  const { api, calls } = makeApi();
  const reset = (year: number) => {
    home.warSupport = 5;
    sol.troops = 10;
    sol.population = populationBefore;
    sim.leaders[0].stress = 50;
    sim.year = year;
  };

  // First eligible review of a failed-roll decade: conditions met, no mutiny.
  reset(failYear);
  reviewHomeFront(sim, api);
  assert.equal(home.warSupport, 9);
  assert.equal(sol.troops, 10);
  assert.equal(sim.leaders[0].stress, 50);
  assert.equal(calls.logs.length, 0);

  // Same decade two years later: the failed gate is not retried.
  reset(failYear + 2);
  reviewHomeFront(sim, api);
  assert.equal(home.warSupport, 9);
  assert.equal(sol.troops, 10);
  assert.equal(sim.leaders[0].stress, 50);
  assert.equal(calls.logs.length, 0);

  // Next decade's roll passes: a fresh mutiny fires.
  reset(passYear);
  relation.sinceYear = passYear; // age 0 so armistice cannot interfere
  reviewHomeFront(sim, api);
  assert.equal(home.warSupport, 9);
  assert.ok(Math.abs(sol.troops - 9.5) < 1e-9);
  assert.equal(sim.leaders[0].stress, 65);
  assert.equal(calls.logs.length, 1);
  assert.equal(
    calls.logs[0].message,
    "Terran Union troops mutiny: deserters abandon Sol.",
  );
});

test("reviewHomeFront is deterministic and never consumes sim.rng", () => {
  function fixture(): Simulation {
    const sim = createSimulation(11);
    const rival = addFaction(
      sim,
      "Vega Compact",
      sim.stars[1].id,
      "mercantile",
    );
    claimStar(sim, 1, rival.id, 100);
    const occupied = claimStar(sim, 2, rival.id, 100, 0.2);
    occupied.occupation = {
      by: rival.id,
      since: sim.year,
      resistance: 40,
      compliance: 10,
      policy: "lenient",
      formerOwner: 0,
    };
    const relation = newRelation(0, rival.id, sim.year - 2);
    relation.status = "war";
    relation.sinceYear = sim.year - 2;
    relation.battles = 1;
    sim.relations.push(relation);
    sim.factions[0].warSupport = 50;
    sim.factions[0].homeFront = { battles: 1, systems: 1 };
    return sim;
  }
  const a = fixture();
  const b = fixture();
  const runA = makeApi();
  const runB = makeApi();
  const rngBefore = a.rng;
  reviewHomeFront(a, runA.api);
  reviewHomeFront(b, runB.api);
  assert.equal(a.rng, rngBefore);
  assert.equal(b.rng, rngBefore);
  assert.deepEqual(a, b);
  assert.deepEqual(runA.calls, runB.calls);
  assert.equal(a.factions[0].warSupport, 54);
  assert.equal(a.stars[2].occupation?.resistance, 33);
  assert.equal(a.stars[2].occupation?.compliance, 13);
});
