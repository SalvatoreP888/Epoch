import test from "node:test";
import assert from "node:assert/strict";
import {
  createSimulation,
  intervene,
  type Faction,
  type Ship,
  type SimEvent,
  type Simulation,
  type Star,
} from "./sim";
import {
  newRelation,
  type DiplomaticEvent,
  type FactionRelation,
} from "./diplomacy";
import {
  hashInt,
  type AlmanacEntry,
  type BattleRecord,
  type Leader,
  type WarRecord,
} from "./simApi";
import {
  battleReports,
  factionTimeline,
  fleetNameFor,
  hallOfFame,
  noteEvent,
  onCapture,
  onCrisisDefeated,
  onCrisisSpawned,
  onFactionFounded,
  onOrbitalBattle,
  onRelationChange,
  onWorldConsumed,
  powerRankings,
  storiesForMap,
  topStories,
  warForRelation,
  warsList,
} from "./story";

function cleanSim(seed = 7): Simulation {
  const sim = createSimulation(seed);
  sim.almanac = [];
  sim.wars = [];
  sim.battles = [];
  sim.events = [];
  sim.leaders = [];
  sim.sites = [];
  delete sim.crisis;
  return sim;
}

function addFaction(sim: Simulation, name: string, homeId: string): Faction {
  const id = sim.factions.length;
  const faction: Faction = {
    id,
    name,
    color: "#ffffff",
    description: "",
    home: homeId,
    disposition: "Cooperative",
    militarization: 0.2,
    lineage: "alien",
    drive: 0.23,
    warSupport: 60,
    homeFront: { battles: 0, systems: 0 },
  };
  sim.factions.push(faction);
  return faction;
}

function diplomacyEvent(
  sim: Simulation,
  message: string,
  kind: DiplomaticEvent["kind"],
  factions: [number, number],
  starId?: string,
): SimEvent {
  return {
    id: sim.nextId++,
    year: sim.year,
    type: "diplomacy",
    message,
    ...(starId ? { starId } : {}),
    diplomacy: { factions, kind },
  };
}

function note(
  sim: Simulation,
  fields: Partial<SimEvent> & { type: SimEvent["type"]; message: string },
): SimEvent {
  const event: SimEvent = {
    id: sim.nextId++,
    year: sim.year,
    ...fields,
  };
  noteEvent(sim, event);
  return event;
}

function lastEntry(sim: Simulation): AlmanacEntry {
  return sim.almanac[sim.almanac.length - 1];
}

function warRecord(id: number, overrides: Partial<WarRecord> = {}): WarRecord {
  return {
    id,
    name: `War ${id}`,
    attackerId: 0,
    defenderId: 1,
    startYear: 2300,
    battles: 0,
    captures: 0,
    aims: [],
    aimProgress: 0,
    ...overrides,
  };
}

function battleRecord(id: number, overrides: Partial<BattleRecord> = {}): BattleRecord {
  return {
    id,
    name: `Battle ${id}`,
    year: 2300,
    starId: "sol",
    attackerId: 0,
    defenderId: 1,
    kind: "orbital",
    hullsLostAttacker: 0,
    hullsLostDefender: 0,
    troopsLostAttacker: 0,
    troopsLostDefender: 0,
    civilians: 0,
    salvage: 0,
    outcome: "ongoing",
    ...overrides,
  };
}

function warFixture() {
  const sim = cleanSim();
  const stars = sim.stars;
  const sol = stars[0];
  const vega = stars[1];
  const altair = stars[2];
  const rigel = stars[3];
  const deneb = stars[4];
  const enemy = addFaction(sim, "Vega Compact", vega.id);
  for (const star of [vega, altair, rigel, deneb]) star.owner = enemy.id;
  return { sim, sol, vega, altair, rigel, deneb, enemy };
}

function declareWar(
  sim: Simulation,
  enemy: Faction,
  incident: Star,
  message?: string,
  previous: "neutral" | "rivalry" | "truce" = "rivalry",
): FactionRelation {
  const relation = newRelation(0, enemy.id, sim.year);
  relation.status = "war";
  relation.lastChange = diplomacyEvent(
    sim,
    message ??
      `Terran Union declared war on ${enemy.name} after border disputes around ${incident.name}.`,
    "war",
    [0, enemy.id],
    incident.id,
  );
  onRelationChange(sim, relation, previous, "war");
  return relation;
}

test("noteEvent skips routine and structured-hook events", () => {
  const sim = cleanSim();
  const enemy = addFaction(sim, "Vega Compact", sim.stars[1].id);
  const skipped: Array<Partial<SimEvent> & { type: SimEvent["type"]; message: string }> = [
    {
      type: "logistics",
      message: "TSS Wayfarer departed Sol for Vega. Estimated transit: 4 years.",
    },
    {
      type: "system",
      message: "Sol's Mercury has been broken down for materials.",
    },
    {
      type: "conflict",
      message:
        "Battle report: attacker hulls lost: 1; defender hulls lost: 0; defence damage: 12; salvage credited: 5 kt.",
      phenomenon: "engagement",
    },
    {
      type: "conflict",
      message:
        "Terran Union captured Vega from Vega Compact. The surviving invaders (2 troops) now garrison the world.",
      starId: sim.stars[1].id,
      phenomenon: "engagement",
    },
    {
      type: "diplomacy",
      message: "Terran Union declared war on Vega Compact after border disputes around Vega.",
      diplomacy: { factions: [0, enemy.id], kind: "war" },
    },
    {
      type: "diplomacy",
      message: "Terran Union and Vega Compact agreed to a 12-year armistice.",
      diplomacy: { factions: [0, enemy.id], kind: "truce" },
    },
    {
      type: "diplomacy",
      message: "Relations between Terran Union and Vega Compact lapsed.",
      diplomacy: { factions: [0, enemy.id], kind: "neutral" },
    },
    {
      type: "diplomacy",
      message: "TSS Wayfarer left Sol for Vega with 20 kt of alloys.",
      diplomacy: { factions: [0, enemy.id], kind: "dispatch" },
    },
    {
      type: "diplomacy",
      message: "TSS Wayfarer exchanged 20 kt of alloys for 20 kt of fuel at Vega.",
      diplomacy: { factions: [0, enemy.id], kind: "exchange" },
    },
    {
      type: "diplomacy",
      message: "TSS Wayfarer delivered its imports to Sol.",
      diplomacy: { factions: [0, enemy.id], kind: "return" },
    },
    {
      type: "diplomacy",
      message: "TSS Wayfarer could not exchange cargo at Vega.",
      diplomacy: { factions: [0, enemy.id], kind: "refused" },
    },
    {
      type: "diplomacy",
      message: "Terran Union settled Vega near the Vega Compact terminal at Altair.",
      diplomacy: { factions: [0, enemy.id], kind: "border" },
    },
    {
      type: "founding",
      message:
        "After 5 years of settlement, Vega declared independence from the Terran Union and founded the Vega Republic.",
      phenomenon: "settlement",
    },
    {
      type: "god",
      message:
        "An intervention founded the Ithari Compact, an alien empire with its first inhabited worlds in Vega.",
      phenomenon: "settlement",
    },
    {
      type: "crisis",
      message: "The Devouring Tide emerged from the dark at Vega.",
      phenomenon: "settlement",
    },
    {
      type: "crisis",
      message: "The Devouring Tide emerged from the dark at Vega.",
    },
    {
      type: "crisis",
      message: "The crisis is broken.",
    },
    {
      type: "crisis",
      message: "The Devouring Tide has been broken at Vega.",
    },
    {
      type: "crisis",
      message: "A new threat erupts from the Ashen Reach.",
    },
    {
      type: "research",
      message: "Ion Drives research initiated. Expected program duration: 5 years.",
    },
  ];
  for (const fields of skipped) note(sim, fields);
  assert.equal(sim.almanac.length, 0);

  // Unrelated crisis-type lines are still recorded.
  note(sim, {
    type: "crisis",
    message: "Dark tidings spread at the rim.",
  });
  assert.equal(sim.almanac.length, 1);
  assert.equal(lastEntry(sim).importance, 9);
});

test("noteEvent curates recorded events with importance, factions and readable headlines", () => {
  const sim = cleanSim();
  const enemy = addFaction(sim, "Vega Compact", sim.stars[1].id);
  sim.stars[1].owner = enemy.id;
  const colonyStar = sim.stars[2];
  colonyStar.owner = 0;

  const dawn = note(sim, {
    type: "founding",
    message: "The Long Dawn begins in Sol, the birthplace of humanity.",
    starId: "sol",
  });
  const e1 = lastEntry(sim);
  assert.equal(e1.id, dawn.id);
  assert.equal(e1.kind, "founding");
  assert.equal(e1.importance, 8);
  assert.equal(e1.headline, "The Long Dawn begins in Sol");
  assert.deepEqual(e1.factionIds, [0]);
  assert.equal(e1.starId, "sol");

  note(sim, {
    type: "diplomacy",
    message: "Terran Union and Vega Compact opened a trade accord between Sol and Vega.",
    diplomacy: { factions: [0, enemy.id], kind: "accord" },
  });
  const e2 = lastEntry(sim);
  assert.equal(e2.importance, 5);
  assert.equal(e2.headline, "Trade accord: Terran Union and Vega Compact");
  assert.deepEqual(e2.factionIds, [0, enemy.id]);

  note(sim, {
    type: "diplomacy",
    message: "Terran Union and Vega Compact suspended trade after unresolved settlement disputes around Vega.",
    diplomacy: { factions: [0, enemy.id], kind: "rivalry" },
    starId: "vega",
  });
  const e3 = lastEntry(sim);
  assert.equal(e3.importance, 5);
  assert.equal(e3.headline, "Trade suspended: Terran Union and Vega Compact");

  note(sim, {
    type: "colony",
    message: `Terran Union established a settlement in ${colonyStar.name}. Its first settlers arrived from Sol aboard TSS Wayfarer.`,
    starId: colonyStar.id,
    phenomenon: "settlement",
  });
  const e4 = lastEntry(sim);
  assert.equal(e4.importance, 4);
  assert.equal(e4.headline, `Terran Union settles ${colonyStar.name}`);
  assert.deepEqual(e4.factionIds, [0]);
  assert.equal(e4.starId, colonyStar.id);

  note(sim, {
    type: "research",
    message: "Ion Drives completed. A new chapter begins for the Terran Union.",
    starId: "sol",
  });
  const e5 = lastEntry(sim);
  assert.equal(e5.importance, 5);
  assert.equal(e5.headline, "Breakthrough: Ion Drives");

  note(sim, {
    type: "god",
    message: `${sim.stars[3].name} went supernova. Every world, inhabitant, and surface stockpile was lost.`,
    starId: sim.stars[3].id,
  });
  const e6 = lastEntry(sim);
  assert.equal(e6.importance, 7);
  assert.equal(e6.headline, `${sim.stars[3].name} goes supernova`);
  assert.deepEqual(e6.factionIds, []);

  note(sim, {
    type: "leader",
    message: "Chancellor Mira of the Vega Compact died at age 88.",
  });
  const e7 = lastEntry(sim);
  assert.equal(e7.importance, 8);
  assert.equal(e7.kind, "leader");
  assert.ok(e7.factionIds.includes(enemy.id));
  assert.equal(e7.headline, "Chancellor Mira of the Vega Compact died at age 88");

  note(sim, {
    type: "event",
    message: "A strange signal echoes from the rim.",
  });
  const e8 = lastEntry(sim);
  assert.equal(e8.importance, 6);
  assert.equal(e8.kind, "event");
  assert.equal(e8.headline, "A strange signal echoes from the rim");

  note(sim, {
    type: "crisis",
    message: "The galaxy enters the Age of Iron.",
    starId: "sol",
  });
  const e9 = lastEntry(sim);
  assert.equal(e9.importance, 9);
  assert.equal(e9.kind, "crisis");
  assert.deepEqual(e9.factionIds, [0]);

  note(sim, {
    type: "crisis",
    message: "The Devouring Tide awakens at the rim.",
  });
  assert.equal(lastEntry(sim).importance, 10);

  // Long text is clipped to compact bounds.
  const longMessage = `A very long chronicle entry ${"word ".repeat(120)}ends here.`;
  note(sim, { type: "event", message: longMessage });
  const clipped = lastEntry(sim);
  assert.ok(clipped.headline.length <= 90);
  assert.ok(clipped.text.length <= 220);
  assert.ok(clipped.text.endsWith("…"));

  // Every almanac id is unique (event ids, no high-range collisions yet).
  const ids = sim.almanac.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("noteEvent importance rubric covers module event and crisis wordings", () => {
  const sim = cleanSim();
  const eventCases: Array<[string, number]> = [
    ["The myth answers the Silence at Sol.", 10],
    ["Silence answered at Sol.", 10],
    ["The station is transformed into a ring of light.", 10],
    ["Chancellor Mira was assassinated by agents of the Vega Compact.", 8],
    ["Saboteurs strike the Vega shipyards.", 7],
    ["A coup attempt shakes the Terran Union.", 7],
    ["Secrets stolen from the Terran lab.", 7],
    ["Rivals botched an attempt to steal reactor plans.", 7],
    ["A wasting fever sweeps the colonies.", 7],
    ["A succession crisis grips the Terran Union.", 7],
    ["A boom in orbital workshops blazes across Vega.", 7],
    ["War fervour sweeps the empire.", 7],
    ["A golden age dawns for the Terran Union.", 7],
    ["A strange signal echoes from the rim.", 6],
  ];
  for (const [message, expected] of eventCases) {
    note(sim, { type: "event", message });
    assert.equal(lastEntry(sim).importance, expected, message);
  }

  const crisisCases: Array<[string, number]> = [
    ["The galaxy enters the Age of Iron.", 9],
    ["The galaxy enters the Age of Fire.", 9],
    ["Strange gravitic readings ripple at the rim.", 9],
    ["Rim worlds fall silent.", 9],
    ["The Devouring Tide is coming.", 9],
    ["Dark tidings spread at the rim.", 9],
    ["The Devouring Tide is broken at last.", 10],
    ["The galaxy endures.", 10],
    ["A new threat awakens at the rim.", 10],
    ["The crisis deepens.", 10],
  ];
  for (const [message, expected] of crisisCases) {
    note(sim, { type: "crisis", message });
    assert.equal(lastEntry(sim).importance, expected, message);
  }
});

test("almanac cap 600 prunes earliest low-importance entries first", () => {
  const sim = cleanSim();
  const colonyStar = sim.stars[2];
  colonyStar.owner = 0;
  const startId = sim.nextId;
  const emit = (type: "colony" | "crisis", index: number) => {
    if (type === "colony") {
      note(sim, {
        type: "colony",
        message: `Terran Union established a settlement in ${colonyStar.name}.`,
        starId: colonyStar.id,
      });
    } else {
      note(sim, {
        type: "crisis",
        message: `The galaxy enters the Age of Iron (${index}).`,
      });
    }
  };
  for (let i = 0; i < 300; i++) emit("colony", i);
  for (let i = 0; i < 350; i++) emit("crisis", i);
  assert.equal(sim.almanac.length, 600);
  assert.equal(sim.almanac.filter((entry) => entry.importance < 7).length, 250);
  // Push 300 more high-importance entries: lows go first, then earliest highs.
  for (let i = 0; i < 300; i++) emit("crisis", 350 + i);
  assert.equal(sim.almanac.length, 600);
  assert.ok(sim.almanac.every((entry) => entry.importance >= 7));
  assert.equal(sim.almanac[0].id, startId + 350);
  assert.equal(sim.almanac[599].id, startId + 949);
  assert.equal(new Set(sim.almanac.map((entry) => entry.id)).size, 600);
});

test("onRelationChange declares war with a named record, aims and almanac entry", () => {
  const { sim, altair, vega, rigel, enemy } = warFixture();
  const relation = declareWar(sim, enemy, altair);
  assert.equal(sim.wars.length, 1);
  const war = sim.wars[0];
  assert.equal(war.attackerId, 0);
  assert.equal(war.defenderId, enemy.id);
  assert.equal(war.name, `The ${altair.name} War`);
  assert.equal(war.startYear, sim.year);
  assert.equal(war.battles, 0);
  assert.equal(war.captures, 0);
  assert.equal(war.aimProgress, 0);
  assert.equal(war.endYear, undefined);
  assert.deepEqual(war.aims, [altair.id, vega.id, rigel.id]);
  assert.equal(war.aims.length, 3);

  const entry = lastEntry(sim);
  assert.equal(entry.kind, "diplomacy");
  assert.equal(entry.importance, 8);
  assert.equal(entry.headline, `Terran Union declares war on ${enemy.name}`);
  assert.deepEqual(entry.factionIds, [0, enemy.id]);
  assert.equal(entry.starId, altair.id);
  assert.ok(entry.text.includes("declared war"));
  assert.equal(warForRelation(sim, relation), war);
  assert.equal(
    warForRelation(sim, { ...relation, factions: [enemy.id, 0] }),
    war,
  );
});

test("onRelationChange detects the declaring side from the message and renewed wars", () => {
  const { sim, sol, enemy } = warFixture();
  const relation = newRelation(0, enemy.id, sim.year);
  relation.status = "war";
  relation.lastChange = diplomacyEvent(
    sim,
    `${enemy.name} renewed war against Terran Union: 30 grievances and unresolved border pressure outweighed the armistice.`,
    "war",
    [0, enemy.id],
    sol.id,
  );
  onRelationChange(sim, relation, "truce", "war");
  const war = sim.wars[0];
  assert.equal(war.attackerId, enemy.id);
  assert.equal(war.defenderId, 0);
  assert.equal(war.name, "The Sol War");
  assert.deepEqual(war.aims, ["sol"]);
  assert.equal(lastEntry(sim).headline, `${enemy.name} renews war on Terran Union`);
});

test("onRelationChange detects the attacker from a standing-order hostilities message", () => {
  const { sim, altair, vega, rigel, enemy } = warFixture();
  const relation = newRelation(0, enemy.id, sim.year);
  relation.status = "war";
  relation.lastChange = diplomacyEvent(
    sim,
    `TSS Wayfarer arrived at ${altair.name} under a standing military order, opening hostilities between Terran Union and ${enemy.name}.`,
    "war",
    [0, enemy.id],
    altair.id,
  );
  // Relation lists the pair in reversed order to prove detection uses the message.
  relation.factions = [enemy.id, 0];
  onRelationChange(sim, relation, "neutral", "war");
  const war = sim.wars[0];
  assert.equal(war.attackerId, 0);
  assert.equal(war.defenderId, enemy.id);
  assert.equal(war.name, `The ${altair.name} War`);
  assert.deepEqual(war.aims, [altair.id, vega.id, rigel.id]);
  assert.equal(lastEntry(sim).headline, `Terran Union declares war on ${enemy.name}`);
});

test("onRelationChange truce and lapse close the war record and slot subsequent wars", () => {
  const { sim, sol, altair, enemy } = warFixture();
  const relation = declareWar(sim, enemy, altair);
  const firstWar = sim.wars[0];
  assert.equal(firstWar.name, `The ${altair.name} War`);

  sim.year += 6;
  relation.status = "truce";
  relation.lastChange = diplomacyEvent(
    sim,
    `Terran Union and ${enemy.name} agreed to a 12-year armistice after 3 resolved battles left at least one side unable to field forces. The grievances that started the war remain.`,
    "truce",
    [0, enemy.id],
    sol.id,
  );
  onRelationChange(sim, relation, "war", "truce");
  assert.equal(firstWar.endYear, sim.year);
  assert.equal(warForRelation(sim, relation), undefined);
  const truceEntry = lastEntry(sim);
  assert.equal(truceEntry.kind, "diplomacy");
  assert.equal(truceEntry.importance, 6);
  assert.equal(truceEntry.headline, `Terran Union and ${enemy.name} agree armistice`);
  assert.deepEqual(truceEntry.factionIds, [0, enemy.id]);
  assert.ok(truceEntry.text.includes("armistice"));

  // A second war at the same star gets the ordinal name.
  sim.year += 12;
  declareWar(sim, enemy, altair, undefined, "truce");
  assert.equal(sim.wars[1].name, `The Second ${altair.name} War`);
  // ...and the third gets "Third".
  const secondWar = sim.wars[1];
  sim.year += 2;
  relation.status = "war";
  relation.lastChange = diplomacyEvent(
    sim,
    `Terran Union renewed war against ${enemy.name}: 20 grievances and unresolved border pressure outweighed the armistice.`,
    "war",
    [0, enemy.id],
    altair.id,
  );
  // Close the second via lapse to neutral (port loss) to exercise that path too.
  relation.status = "neutral";
  relation.lastChange = diplomacyEvent(
    sim,
    "Relations between Terran Union and Vega Compact lapsed after a civilization lost its last operating port.",
    "neutral",
    [0, enemy.id],
    altair.id,
  );
  onRelationChange(sim, relation, "war", "neutral");
  assert.equal(secondWar.endYear, sim.year);
  const lapseEntry = lastEntry(sim);
  assert.equal(lapseEntry.importance, 6);
  assert.equal(lapseEntry.headline, `The Second ${altair.name} War ends`);

  sim.year += 12;
  declareWar(sim, enemy, altair, undefined, "neutral");
  assert.equal(sim.wars[2].name, `The Third ${altair.name} War`);
});

test("onCapture records the fall, updates the war and clears fleet honors", () => {
  const { sim, altair, enemy } = warFixture();
  declareWar(sim, enemy, altair);
  const war = sim.wars[0];
  assert.deepEqual(war.aims, [altair.id, sim.stars[1].id, sim.stars[3].id]);

  altair.fleetHonors = ["Held at Altair"];
  altair.fleetVeterancy = 4;
  sim.year += 3;
  // The sim changes ownership just before calling the hook.
  altair.owner = 0;
  onCapture(sim, altair, enemy.id, 0, {
    invaderLoss: 1.25,
    defenderLoss: 2.5,
    collateral: 0.75,
    salvageMetal: 10.333,
    siegeYears: 2.4,
  });

  assert.equal(sim.battles.length, 1);
  const battle = sim.battles[0];
  assert.equal(battle.name, `Fall of ${altair.name}`);
  assert.equal(battle.kind, "capture");
  assert.equal(battle.outcome, "attacker");
  assert.equal(battle.year, sim.year);
  assert.equal(battle.starId, altair.id);
  assert.equal(battle.attackerId, 0);
  assert.equal(battle.defenderId, enemy.id);
  assert.equal(battle.hullsLostAttacker, 0);
  assert.equal(battle.hullsLostDefender, 0);
  assert.equal(battle.troopsLostAttacker, 1.25);
  assert.equal(battle.troopsLostDefender, 2.5);
  assert.equal(battle.civilians, 0.75);
  assert.equal(battle.salvage, 10.33);

  assert.equal(war.captures, 1);
  assert.equal(war.aimProgress, 0.3333);
  assert.deepEqual(altair.fleetHonors, []);
  assert.equal(altair.fleetVeterancy, 0);

  const entry = lastEntry(sim);
  assert.equal(entry.kind, "capture");
  assert.equal(entry.importance, 8);
  assert.equal(entry.headline, `Terran Union captures ${altair.name}`);
  assert.equal(entry.starId, altair.id);
  assert.deepEqual(entry.factionIds, [0, enemy.id]);
  assert.ok(entry.text.includes(`from ${enemy.name}`));
  assert.ok(entry.text.includes("2.4 years"));
  assert.deepEqual(battleReports(sim, 1), [battle]);
});

test("onCapture tracks aimProgress as a share and ignores defender recaptures", () => {
  const { sim, vega, altair, rigel, enemy } = warFixture();
  declareWar(sim, enemy, altair);
  const war = sim.wars[0];
  assert.deepEqual(war.aims, [altair.id, vega.id, rigel.id]);
  const info = {
    invaderLoss: 1,
    defenderLoss: 1,
    collateral: 0,
    salvageMetal: 0,
    siegeYears: 1,
  };

  // Capture first aim star -> 1/3.
  altair.owner = 0;
  onCapture(sim, altair, enemy.id, 0, info);
  assert.equal(war.captures, 1);
  assert.equal(war.aimProgress, 0.3333);

  // Capture second aim star -> 2/3.
  vega.owner = 0;
  onCapture(sim, vega, enemy.id, 0, info);
  assert.equal(war.captures, 2);
  assert.equal(war.aimProgress, 0.6667);

  // Defender recaptures Altair: no capture credit, share recomputed back to 1/3.
  altair.owner = enemy.id;
  onCapture(sim, altair, 0, enemy.id, info);
  assert.equal(war.captures, 2);
  assert.equal(war.aimProgress, 0.3333);
  assert.equal(sim.battles.length, 3);
  const recapture = sim.battles[sim.battles.length - 1];
  assert.equal(recapture.attackerId, enemy.id);
  assert.equal(recapture.defenderId, 0);
  assert.equal(recapture.kind, "capture");
  assert.equal(recapture.name, `Fall of ${altair.name}`);
  assert.equal(lastEntry(sim).headline, `${enemy.name} captures ${altair.name}`);

  // Attacker retakes Altair (2/3) and takes Rigel (3/3 = 1).
  altair.owner = 0;
  onCapture(sim, altair, enemy.id, 0, info);
  assert.equal(war.captures, 3);
  assert.equal(war.aimProgress, 0.6667);
  rigel.owner = 0;
  onCapture(sim, rigel, enemy.id, 0, info);
  assert.equal(war.captures, 4);
  assert.equal(war.aimProgress, 1);
});

test("onOrbitalBattle records decisive and ongoing battles, honors and almanac entries", () => {
  const { sim, altair, enemy } = warFixture();
  declareWar(sim, enemy, altair);
  const war = sim.wars[0];

  onOrbitalBattle(sim, altair, {
    attackerId: 0,
    defenderId: enemy.id,
    attackerHullsLost: 2,
    defenderHullsLost: 1,
    orbitalDamage: 0,
    salvage: 12.345,
    attackerHealthAfter: 0,
    attackerDefeated: true,
    defenderSuppressed: false,
    outcome: "defender",
  });
  assert.equal(sim.battles.length, 1);
  const first = sim.battles[0];
  assert.equal(first.name, `Battle of ${altair.name}`);
  assert.equal(first.kind, "orbital");
  assert.equal(first.outcome, "defender");
  assert.equal(first.hullsLostAttacker, 2);
  assert.equal(first.hullsLostDefender, 1);
  assert.equal(first.troopsLostAttacker, 0);
  assert.equal(first.troopsLostDefender, 0);
  assert.equal(first.civilians, 0);
  assert.equal(first.salvage, 12.35);
  assert.equal(war.battles, 1);
  assert.deepEqual(altair.fleetHonors, [`Held at ${altair.name}`]);
  assert.equal(altair.fleetVeterancy, 1);
  let entry = lastEntry(sim);
  assert.equal(entry.importance, 6);
  assert.equal(entry.kind, "conflict");
  assert.equal(entry.headline, `Battle of ${altair.name}: Terran Union fleet broken`);
  assert.deepEqual(entry.factionIds, [0, enemy.id]);
  assert.equal(entry.starId, altair.id);

  // Attacker suppresses the defender: "Second Battle" because this war already
  // fought once at this star.
  onOrbitalBattle(sim, altair, {
    attackerId: 0,
    defenderId: enemy.id,
    attackerHullsLost: 0,
    defenderHullsLost: 2,
    orbitalDamage: 15,
    salvage: 5,
    attackerHealthAfter: 70,
    attackerDefeated: false,
    defenderSuppressed: true,
    outcome: "attacker",
  });
  assert.equal(sim.battles.length, 2);
  const second = sim.battles[1];
  assert.equal(second.name, `Second Battle of ${altair.name}`);
  assert.equal(second.outcome, "attacker");
  assert.equal(war.battles, 2);
  assert.deepEqual(altair.fleetHonors, [`Held at ${altair.name}`]);
  assert.equal(altair.fleetVeterancy, 1);
  entry = lastEntry(sim);
  assert.equal(entry.importance, 6);
  assert.equal(
    entry.headline,
    `Battle of ${altair.name}: ${enemy.name} fleet scattered`,
  );

  // Inconclusive fight with losses: battle list only, no almanac entry.
  const almanacBefore = sim.almanac.length;
  onOrbitalBattle(sim, altair, {
    attackerId: 0,
    defenderId: enemy.id,
    attackerHullsLost: 1,
    defenderHullsLost: 0,
    orbitalDamage: 0,
    salvage: 2,
    attackerHealthAfter: 40,
    attackerDefeated: false,
    defenderSuppressed: false,
    outcome: "ongoing",
  });
  assert.equal(sim.battles.length, 3);
  assert.equal(sim.battles[2].name, `Third Battle of ${altair.name}`);
  assert.equal(sim.battles[2].outcome, "ongoing");
  assert.equal(war.battles, 3);
  assert.equal(sim.almanac.length, almanacBefore);

  // No losses and no decisive outcome: ignored entirely.
  onOrbitalBattle(sim, altair, {
    attackerId: 0,
    defenderId: enemy.id,
    attackerHullsLost: 0,
    defenderHullsLost: 0,
    orbitalDamage: 0,
    salvage: 0,
    attackerHealthAfter: 90,
    attackerDefeated: false,
    defenderSuppressed: false,
    outcome: "ongoing",
  });
  assert.equal(sim.battles.length, 3);
  assert.equal(war.battles, 3);
});

test("onOrbitalBattle dedupes honors, caps them at 4 and caps battles at 240", () => {
  const { sim, vega, enemy } = warFixture();
  vega.fleetHonors = ["A", "B", "C", "D"];
  const heldInfo = {
    attackerId: 0,
    defenderId: enemy.id,
    attackerHullsLost: 1,
    defenderHullsLost: 0,
    orbitalDamage: 0,
    salvage: 0,
    attackerHealthAfter: 0,
    attackerDefeated: true,
    defenderSuppressed: false,
    outcome: "defender",
  };
  onOrbitalBattle(sim, vega, heldInfo);
  assert.deepEqual(vega.fleetHonors, ["B", "C", "D", `Held at ${vega.name}`]);
  assert.equal(vega.fleetVeterancy, 1);
  onOrbitalBattle(sim, vega, heldInfo);
  assert.deepEqual(vega.fleetHonors, ["B", "C", "D", `Held at ${vega.name}`]);
  assert.equal(vega.fleetVeterancy, 2);

  const capSim = warFixture();
  const ongoing = {
    attackerId: 0,
    defenderId: capSim.enemy.id,
    attackerHullsLost: 1,
    defenderHullsLost: 0,
    orbitalDamage: 0,
    salvage: 0,
    attackerHealthAfter: 50,
    attackerDefeated: false,
    defenderSuppressed: false,
    outcome: "ongoing",
  };
  for (let i = 0; i < 245; i++) {
    onOrbitalBattle(capSim.sim, capSim.altair, ongoing);
  }
  assert.equal(capSim.sim.battles.length, 240);
  assert.equal(capSim.sim.battles[0].name, "Sixth Battle of " + capSim.altair.name);
  assert.equal(capSim.sim.almanac.length, 0);
  const ids = capSim.sim.battles.map((battle) => battle.id);
  assert.equal(new Set(ids).size, 240);
  assert.ok(ids[0] < ids[239]);
});

test("topStories ranks recent stories by importance, recency and id with all-time fallback", () => {
  const sim = cleanSim();
  sim.year = 2300;
  const push = (id: number, year: number, importance: number, kind = "event") => {
    sim.almanac.push({
      id,
      year,
      kind,
      headline: `Story ${id}`,
      text: "text",
      factionIds: [],
      importance,
    });
  };
  push(1, 2300, 9);
  push(2, 2299, 9);
  push(3, 2299, 9);
  push(4, 2290, 10);
  push(5, 2250, 10); // older than 40 years: excluded while recent stories exist
  push(6, 2295, 8);

  assert.deepEqual(
    topStories(sim, 3).map((entry) => entry.id),
    [4, 1, 3],
  );
  assert.deepEqual(
    topStories(sim, 10).map((entry) => entry.id),
    [4, 1, 3, 2, 6],
  );
  assert.deepEqual(topStories(sim, 0), []);

  // Advance the calendar so the recent window is empty: fall back to all-time.
  sim.year = 2400;
  assert.deepEqual(
    topStories(sim, 2).map((entry) => entry.id),
    [4, 5],
  );
});

test("factionTimeline filters by faction and returns newest first", () => {
  const sim = cleanSim();
  sim.year = 2310;
  const push = (id: number, year: number, factionIds: number[], importance = 5) => {
    sim.almanac.push({
      id,
      year,
      kind: "event",
      headline: `Story ${id}`,
      text: "text",
      factionIds,
      importance,
    });
  };
  push(1, 2300, [1], 8);
  push(2, 2305, [0, 1], 5);
  push(3, 2305, [1], 6);
  push(4, 2290, [0], 6);
  push(5, 2310, [2], 9);

  assert.deepEqual(
    factionTimeline(sim, 1).map((entry) => entry.id),
    [3, 2, 1],
  );
  assert.deepEqual(
    factionTimeline(sim, 1, 2).map((entry) => entry.id),
    [3, 2],
  );
  assert.deepEqual(
    factionTimeline(sim, 0).map((entry) => entry.id),
    [2, 4],
  );
  assert.deepEqual(factionTimeline(sim, 9), []);
  assert.deepEqual(factionTimeline(sim, 1, 0), []);
});

test("powerRankings scores systems, troops, warships, wins and active wars", () => {
  const sim = cleanSim();
  const enemy = addFaction(sim, "Vega Compact", sim.stars[1].id);
  const third = addFaction(sim, "Dead League", sim.stars[5].id);
  const stars = sim.stars;

  stars[0].owner = 0;
  stars[0].troops = 1.5;
  stars[0].warships = 2;
  stars[0].destroyed = false;
  stars[2].owner = 0;
  stars[2].troops = 2;
  stars[2].warships = 1;
  stars[2].destroyed = false;
  stars[2].invasion = {
    factionId: enemy.id,
    troops: 2,
    supplies: { ore: 0, metal: 0, fuel: 0, food: 0, science: 0 },
  };
  stars[1].owner = enemy.id;
  stars[1].troops = 1;
  stars[1].warships = 0;
  stars[1].destroyed = false;
  stars[5].owner = third.id;
  stars[5].destroyed = true;
  stars[5].troops = 0;
  stars[5].warships = 0;

  sim.ships = [
    { id: "ship-w", kind: "warship", owner: 0 } as unknown as Ship,
    { id: "ship-t", kind: "troopTransport", owner: 0, troops: 1 } as unknown as Ship,
  ];
  sim.battles = [
    battleRecord(1, { outcome: "attacker", attackerId: 0, defenderId: enemy.id }),
    battleRecord(2, { outcome: "defender", attackerId: 0, defenderId: enemy.id }),
    battleRecord(3, {
      kind: "capture",
      outcome: "attacker",
      attackerId: 0,
      defenderId: enemy.id,
    }),
    battleRecord(4, { outcome: "ongoing", attackerId: 0, defenderId: enemy.id }),
  ];
  sim.wars = [
    warRecord(10, { attackerId: 0, defenderId: enemy.id }),
    warRecord(11, {
      attackerId: enemy.id,
      defenderId: 0,
      startYear: 2290,
      endYear: 2295,
    }),
  ];

  const rankings = powerRankings(sim);
  assert.equal(rankings.length, 2);
  // Terran: 2 systems (6) + 4.5 troops (9) + 4 warships (6) + 2 wins (4) = 25.
  assert.deepEqual(rankings[0], {
    factionId: 0,
    score: 25,
    systems: 2,
    troops: 4.5,
    warships: 4,
    battlesWon: 2,
    wars: 1,
  });
  // Vega: 1 system (3) + 3 troops (6) + 0 warships + 1 win (2) = 11.
  assert.deepEqual(rankings[1], {
    factionId: enemy.id,
    score: 11,
    systems: 1,
    troops: 3,
    warships: 0,
    battlesWon: 1,
    wars: 1,
  });
  assert.equal(rankings.some((entry) => entry.factionId === third.id), false);
});

test("hallOfFame reports records and is non-empty for a fresh simulation", () => {
  const fresh = createSimulation(7);
  const freshRecords = hallOfFame(fresh);
  assert.ok(freshRecords.length >= 1);
  const freshLargest = freshRecords.find((entry) => entry.label === "Largest empire");
  assert.ok(freshLargest);
  assert.equal(freshLargest.holder, "Terran Union");
  assert.equal(freshLargest.value, "1 system");

  const sim = cleanSim();
  const enemy = addFaction(sim, "Vega Compact", sim.stars[1].id);
  sim.stars[0].owner = 0;
  sim.stars[0].destroyed = false;
  sim.stars[2].owner = 0;
  sim.stars[2].destroyed = false;
  sim.stars[1].owner = enemy.id;
  sim.stars[1].destroyed = false;

  sim.battles = [
    battleRecord(1, {
      name: "Skirmish at Vega",
      year: 2290,
      attackerId: 0,
      defenderId: enemy.id,
      outcome: "attacker",
      hullsLostAttacker: 1,
      hullsLostDefender: 1,
      troopsLostAttacker: 1,
      troopsLostDefender: 1,
      civilians: 1,
    }),
    battleRecord(2, {
      name: "Battle of Altair",
      year: 2305,
      attackerId: 0,
      defenderId: enemy.id,
      outcome: "attacker",
      hullsLostAttacker: 4,
      hullsLostDefender: 3,
      troopsLostAttacker: 2,
      troopsLostDefender: 1,
      civilians: 5,
    }),
    battleRecord(3, {
      name: "Raid on Sol",
      year: 2300,
      attackerId: enemy.id,
      defenderId: 0,
      outcome: "attacker",
      hullsLostAttacker: 1,
    }),
  ];
  sim.wars = [
    warRecord(1, { attackerId: 0, defenderId: enemy.id, endYear: 2295 }),
    warRecord(2, { attackerId: enemy.id, defenderId: 0 }),
  ];
  sim.leaders = [
    {
      id: 1,
      factionId: 0,
      name: "Elena",
      role: "ruler",
      trait: "Just",
      ambition: "",
      stress: 0,
      age: 72,
      bornYear: 2228,
      fame: 0,
      deeds: [],
      alive: true,
    },
    {
      id: 2,
      factionId: enemy.id,
      name: "Vex",
      role: "ruler",
      trait: "Bold",
      ambition: "",
      stress: 0,
      age: 60,
      bornYear: 2240,
      fame: 0,
      deeds: [],
      alive: true,
    },
    {
      id: 3,
      factionId: 0,
      name: "Old Ghost",
      role: "ruler",
      trait: "Cautious",
      ambition: "",
      stress: 0,
      age: 101,
      bornYear: 2199,
      fame: 0,
      deeds: [],
      alive: false,
      deathYear: 2300,
    },
  ] satisfies Leader[];
  sim.stars[1].worlds = [{ consumed: true } as unknown as Star["worlds"][number]];
  sim.barrenOreExtracted = 1234.5;

  const records = hallOfFame(sim);
  const byLabel = new Map(records.map((entry) => [entry.label, entry]));
  assert.equal(byLabel.get("Largest empire")?.holder, "Terran Union");
  assert.equal(byLabel.get("Largest empire")?.value, "2 systems");
  assert.equal(byLabel.get("Most battle honours")?.holder, "Terran Union");
  assert.equal(byLabel.get("Most battle honours")?.value, "2 victories");
  assert.equal(byLabel.get("Deadliest battle")?.holder, "Battle of Altair");
  assert.equal(byLabel.get("Deadliest battle")?.year, 2305);
  assert.equal(
    byLabel.get("Deadliest battle")?.value,
    "7 hulls, 3 troops, 5 civilians",
  );
  assert.equal(byLabel.get("Oldest serving ruler")?.holder, "Elena (Terran Union)");
  assert.equal(byLabel.get("Oldest serving ruler")?.value, "72 years old");
  assert.equal(byLabel.has("Longest-reigning ruler"), false);
  assert.equal(
    byLabel.get("Worlds broken down")?.value,
    "1 world, 1234.5 kt ore",
  );
  assert.equal(byLabel.get("Wars fought")?.value, "2 wars");
});

test("hallOfFame oldest serving ruler excludes rulers of extinct factions", () => {
  const sim = cleanSim();
  const living = sim.factions[0];
  const extinct = addFaction(sim, "Dead Empire", sim.stars[1].id);
  // Only the living faction owns any star.
  sim.stars[0].owner = living.id;
  sim.stars[0].destroyed = false;
  sim.stars[1].owner = -1;
  sim.leaders = [
    {
      id: 1,
      factionId: living.id,
      name: "Elena",
      role: "ruler",
      trait: "Just",
      ambition: "",
      stress: 0,
      age: 72,
      bornYear: 2228,
      fame: 0,
      deeds: [],
      alive: true,
    },
    {
      id: 2,
      factionId: extinct.id,
      name: "Vex",
      role: "ruler",
      trait: "Bold",
      ambition: "",
      stress: 0,
      age: 140,
      bornYear: 2160,
      fame: 0,
      deeds: [],
      alive: true,
    },
  ] satisfies Leader[];
  let records = hallOfFame(sim);
  assert.equal(
    records.find((entry) => entry.label === "Oldest serving ruler")?.holder,
    `Elena (${living.name})`,
  );

  // With no living ruler, the extinct faction's ruler is not reported.
  sim.leaders[0].alive = false;
  sim.leaders[0].deathYear = sim.year;
  records = hallOfFame(sim);
  assert.equal(
    records.some((entry) => entry.label === "Oldest serving ruler"),
    false,
  );
});

test("battleReports and warsList sort newest first and respect caps", () => {
  const sim = cleanSim();
  sim.battles = [
    battleRecord(10, { year: 2300 }),
    battleRecord(11, { year: 2305 }),
    battleRecord(12, { year: 2305 }),
    battleRecord(13, { year: 2290 }),
  ];
  assert.deepEqual(
    battleReports(sim, 2).map((battle) => battle.id),
    [12, 11],
  );
  assert.deepEqual(
    battleReports(sim, 10).map((battle) => battle.id),
    [12, 11, 10, 13],
  );
  assert.deepEqual(battleReports(sim, 0), []);

  sim.wars = [
    warRecord(5, { startYear: 2300, attackerId: 0, defenderId: 1 }),
    warRecord(3, { startYear: 2305, attackerId: 0, defenderId: 1 }),
    warRecord(7, { startYear: 2305, attackerId: 0, defenderId: 1 }),
    warRecord(1, { startYear: 2280, endYear: 2300, attackerId: 0, defenderId: 1 }),
    warRecord(2, { startYear: 2282, endYear: 2305, attackerId: 0, defenderId: 1 }),
    warRecord(4, { startYear: 2284, endYear: 2305, attackerId: 0, defenderId: 1 }),
  ];
  assert.deepEqual(
    warsList(sim).map((war) => war.id),
    [7, 3, 5, 4, 2, 1],
  );

  // Cap: active wars first, then the 40 most recently ended wars (max 60 total).
  const capped = cleanSim();
  capped.wars = [warRecord(1000, { startYear: 2400, attackerId: 0, defenderId: 1 })];
  for (let i = 0; i < 80; i++) {
    capped.wars.push(
      warRecord(2000 + i, {
        startYear: 2200 + i,
        endYear: 2210 + i,
        attackerId: 0,
        defenderId: 1,
      }),
    );
  }
  const listed = warsList(capped);
  assert.equal(listed.length, 60);
  assert.equal(listed[0].id, 1000);
  assert.equal(listed[0].endYear, undefined);
  assert.ok(listed.slice(1).every((war) => war.endYear !== undefined));
  assert.equal(listed[1].id, 2079);
});

test("onRelationChange prunes ended wars to 40 while keeping all active wars", () => {
  const { sim, altair, enemy } = warFixture();
  const relation = declareWar(sim, enemy, altair);
  // Pre-fill 45 ended wars; the next truce triggers pruning.
  sim.wars = [
    ...sim.wars,
    ...Array.from({ length: 45 }, (_, i) =>
      warRecord(100 + i, {
        name: `Old War ${i}`,
        startYear: 2100 + i,
        endYear: 2150 + i,
        attackerId: 0,
        defenderId: enemy.id,
      }),
    ),
  ];
  sim.year += 5;
  relation.status = "truce";
  relation.lastChange = diplomacyEvent(sim, "", "truce", [0, enemy.id]);
  onRelationChange(sim, relation, "war", "truce");
  const ended = sim.wars.filter((war) => war.endYear !== undefined);
  assert.equal(ended.length, 40);
  assert.equal(sim.wars.some((war) => war.endYear === undefined), false);
  // The newest ended war survives; the oldest ended wars were dropped.
  assert.ok(ended.some((war) => war.name === `The ${altair.name} War`));
  assert.equal(ended.some((war) => war.name === "Old War 0"), false);
  assert.equal(ended.some((war) => war.name === "Old War 44"), true);
});

test("warForRelation picks the latest active war and ignores ended ones", () => {
  const sim = cleanSim();
  const enemy = addFaction(sim, "Vega Compact", sim.stars[1].id);
  const relation = newRelation(0, enemy.id, sim.year);
  sim.wars = [
    warRecord(1, { startYear: 2280, endYear: 2290, attackerId: enemy.id, defenderId: 0 }),
    warRecord(2, { startYear: 2300, attackerId: 0, defenderId: enemy.id }),
    warRecord(3, { startYear: 2304, attackerId: enemy.id, defenderId: 0 }),
  ];
  const active = warForRelation(sim, relation);
  assert.equal(active?.id, 3);
  sim.wars[2].endYear = 2310;
  assert.equal(warForRelation(sim, relation)?.id, 2);
  sim.wars[1].endYear = 2312;
  assert.equal(warForRelation(sim, relation), undefined);
});

test("storiesForMap returns recent, important, star-anchored entries unique per star", () => {
  const sim = cleanSim();
  sim.year = 2400;
  const stars = sim.stars;
  const push = (
    id: number,
    year: number,
    importance: number,
    starId: string | undefined,
    kind = "event",
  ) => {
    sim.almanac.push({
      id,
      year,
      kind,
      headline: `Story ${id}`,
      text: "text",
      factionIds: [],
      importance,
      ...(starId ? { starId } : {}),
    });
  };
  push(1, 2400, 8, stars[1].id);
  push(2, 2399, 7, stars[1].id); // duplicate star, lower importance
  push(3, 2398, 8, stars[2].id);
  push(4, 2397, 9, stars[3].id);
  push(5, 2396, 6, stars[4].id);
  push(6, 2395, 8, stars[5].id);
  push(7, 2394, 7, stars[6].id);
  push(8, 2393, 8, stars[7].id);
  push(9, 2392, 6, stars[8].id);
  push(10, 2389, 10, stars[9].id); // too old (>10 years)
  push(11, 2400, 5, stars[10].id); // too minor
  push(12, 2400, 10, undefined); // no star anchor

  const stories = storiesForMap(sim);
  assert.deepEqual(
    stories.map((entry) => entry.id),
    [4, 1, 3, 6, 8, 7],
  );
  assert.equal(new Set(stories.map((entry) => entry.starId)).size, 6);
  assert.ok(stories.every((entry) => entry.importance >= 6));
  assert.ok(stories.every((entry) => entry.starId));

  // A star-pinned crisis at exactly 10 years old is included; older is not.
  sim.almanac = [];
  push(20, 2390, 9, stars[3].id, "crisis");
  push(21, 2389, 10, stars[4].id, "crisis");
  assert.deepEqual(
    storiesForMap(sim).map((entry) => entry.id),
    [20],
  );
});

test("fleetNameFor is deterministic, home fleets use 1st Fleet and others hash epithets", () => {
  const sim = cleanSim();
  const sol = sim.stars[0];
  sol.owner = 0;
  assert.equal(fleetNameFor(sim, sol), "Sol 1st Fleet");
  assert.equal(fleetNameFor(sim, sol), "Sol 1st Fleet");

  const epithets = [
    "Vanguard",
    "Home Guard",
    "Strike Group",
    "Iron Watch",
    "Tide Wardens",
    "Ashen Fleet",
    "Star Lancers",
  ];
  const star = sim.stars[1];
  star.owner = 0;
  const name = fleetNameFor(sim, star);
  assert.equal(fleetNameFor(sim, star), name);
  const parts = [0, star.id.length, ...[...star.id].map((ch) => ch.charCodeAt(0))];
  const expected = `${star.name} ${epithets[hashInt(sim.seed, epithets.length, ...parts)]}`;
  assert.equal(name, expected);

  const unclaimed = sim.stars[2];
  unclaimed.owner = -1;
  const u1 = fleetNameFor(sim, unclaimed);
  assert.equal(fleetNameFor(sim, unclaimed), u1);
  assert.ok(u1.startsWith(`${unclaimed.name} `));
});

test("onFactionFounded, onCrisisSpawned/Defeated and onWorldConsumed curate entries", () => {
  const sim = cleanSim();
  const parent = sim.factions[0];
  const star = sim.stars[1];

  const seedFaction = addFaction(sim, "Ithari Compact", star.id);
  star.owner = seedFaction.id;
  onFactionFounded(sim, seedFaction, star);
  let entry = lastEntry(sim);
  assert.equal(entry.kind, "founding");
  assert.equal(entry.importance, 8);
  assert.equal(entry.headline, "New power rises: Ithari Compact");
  assert.equal(entry.starId, star.id);
  assert.deepEqual(entry.factionIds, [seedFaction.id]);

  const star2 = sim.stars[2];
  const independent = addFaction(sim, "Vega Republic", star2.id);
  const foundingEvent: SimEvent = {
    id: sim.nextId++,
    year: sim.year - 2,
    type: "founding",
    message: `After 40 years of settlement, ${star2.name} declared independence from the ${parent.name} and founded the ${independent.name}.`,
    starId: star2.id,
    phenomenon: "settlement",
  };
  independent.founding = { parentId: parent.id, event: foundingEvent };
  onFactionFounded(sim, independent, star2, parent);
  entry = lastEntry(sim);
  assert.equal(entry.importance, 8);
  assert.equal(entry.year, sim.year - 2);
  assert.ok(entry.headline.includes("breaks away"));
  assert.deepEqual(entry.factionIds, [independent.id, parent.id]);

  const star4 = sim.stars[4];
  const revolt = addFaction(sim, "Rhen Free State", star4.id);
  revolt.founding = {
    parentId: parent.id,
    event: {
      id: sim.nextId++,
      year: sim.year,
      type: "founding",
      message: `After years under foreign rule, the people of ${star4.name} rose in revolt and founded the ${revolt.name}.`,
      starId: star4.id,
      phenomenon: "settlement",
    },
  };
  onFactionFounded(sim, revolt, star4, parent);
  entry = lastEntry(sim);
  assert.ok(entry.headline.startsWith("Revolt in"));
  assert.deepEqual(entry.factionIds, [revolt.id, parent.id]);

  // Crisis founding: onFactionFounded and noteEvent both stay silent;
  // onCrisisSpawned owns the importance-10 entry.
  const crisisStar = sim.stars[3];
  const crisisFaction = addFaction(sim, "The Devouring Tide", crisisStar.id);
  const crisisEvent: SimEvent = {
    id: sim.nextId++,
    year: sim.year,
    type: "crisis",
    message: `${crisisFaction.name} emerged from the dark at ${crisisStar.name}.`,
    starId: crisisStar.id,
    phenomenon: "settlement",
  };
  crisisFaction.founding = { event: crisisEvent };
  crisisStar.owner = crisisFaction.id;
  const beforeCrisis = sim.almanac.length;
  onFactionFounded(sim, crisisFaction, crisisStar);
  noteEvent(sim, crisisEvent);
  assert.equal(sim.almanac.length, beforeCrisis);

  onCrisisSpawned(sim, crisisFaction, "tide");
  entry = lastEntry(sim);
  assert.equal(entry.kind, "crisis");
  assert.equal(entry.importance, 10);
  assert.equal(entry.headline, `${crisisFaction.name} rises from the dark`);
  assert.equal(entry.starId, crisisStar.id);
  assert.deepEqual(entry.factionIds, [crisisFaction.id]);
  assert.ok(entry.text.includes("tide"));

  sim.crisis = {
    factionId: crisisFaction.id,
    kind: "tide",
    startedYear: sim.year,
    warned: 3,
    active: false,
    defeatedYear: sim.year,
  };
  onCrisisDefeated(sim);
  entry = lastEntry(sim);
  assert.equal(entry.kind, "crisis");
  assert.equal(entry.importance, 10);
  assert.equal(entry.headline, "The crisis is broken");
  assert.deepEqual(entry.factionIds, [crisisFaction.id]);

  const before = sim.almanac.length;
  onWorldConsumed(sim, star2, "Barren World II");
  assert.equal(sim.almanac.length, before);
});

test("intervene seed creates exactly one almanac founding entry (no noteEvent duplicate)", () => {
  const sim = createSimulation(11);
  sim.almanac = [];
  const target = sim.stars.find((star) => star.owner < 0)!;
  const result = intervene(sim, target.id, "seed");
  assert.ok(result.ok);
  const foundings = sim.almanac.filter(
    (entry) => entry.kind === "founding" && entry.starId === target.id,
  );
  assert.equal(foundings.length, 1);
  assert.equal(foundings[0].importance, 8);
  assert.ok(foundings[0].text.includes("founded the"));
  assert.ok(foundings[0].headline.startsWith("New power rises:"));
});
