/**
 * Named rulers and admirals: traits, ambitions, stress, aging, death,
 * mental breaks, succession, obituaries and deeds.
 *
 * All randomness comes from hashUnit/hashInt keyed on sim.seed and stable
 * state (faction, leader id, year), so sim.rng is never consumed and the
 * module stays deterministic across saves and chunked ticks.
 */
import type { Faction, Simulation } from "./sim";
import {
  hashInt,
  hashUnit,
  type Leader,
  type LeaderMods,
  type LeaderRole,
  type SimApi,
} from "./simApi";

/** Given-name pool, deliberately distinct from ship names. */
const GIVEN_NAMES = [
  "Vess",
  "Kael",
  "Mirelle",
  "Tarrow",
  "Osric",
  "Ysolde",
  "Dax",
  "Fen",
  "Runa",
  "Castor",
  "Ilyra",
  "Bram",
  "Sable",
  "Orin",
  "Thessaly",
  "Corvin",
  "Nadia",
  "Halden",
  "Eira",
  "Lucan",
  "Mira",
  "Dorian",
  "Sena",
  "Rook",
  "Tamsin",
  "Vale",
];

/** Surname/dynasty pool. */
const SURNAMES = [
  "Varo",
  "Thane",
  "Sorell",
  "Marrow",
  "Kestrel",
  "Draven",
  "Holloway",
  "Aster",
  "Cairn",
  "Vance",
  "Orlov",
  "Sable",
  "Wren",
  "Ferran",
  "Lorne",
  "Quill",
];

const TRAITS = [
  "Bold",
  "Cautious",
  "Cruel",
  "Just",
  "Ambitious",
  "Paranoid",
  "Charismatic",
  "Reckless",
  "Scholar",
  "Zealot",
];

const AMBITIONS = [
  "Unite the home systems",
  "Avenge every lost world",
  "Build a fleet to outlast the stars",
  "Leave a dynasty",
  "Find the first cradle",
  "Win the next war",
  "Make the desert bloom",
  "Outlive every rival",
];

/** Ruler trait -> leader modifiers (clamped to 0.8..1.3 on read). */
const TRAIT_MODS: Record<string, LeaderMods> = {
  Bold: { aggression: 1.18, garrisonCap: 1, shipStrength: 1.02 },
  Cautious: { aggression: 0.88, garrisonCap: 1.05, shipStrength: 1 },
  Cruel: { aggression: 1.05, garrisonCap: 1.05, shipStrength: 1 },
  Just: { aggression: 1, garrisonCap: 1.1, shipStrength: 1 },
  Ambitious: { aggression: 1.08, garrisonCap: 1, shipStrength: 1.06 },
  Paranoid: { aggression: 0.95, garrisonCap: 1.08, shipStrength: 1 },
  Charismatic: { aggression: 1.02, garrisonCap: 1.06, shipStrength: 1.03 },
  Reckless: { aggression: 1.25, garrisonCap: 0.95, shipStrength: 1.03 },
  Scholar: { aggression: 0.97, garrisonCap: 1.03, shipStrength: 0.97 },
  Zealot: { aggression: 1.15, garrisonCap: 1.03, shipStrength: 1 },
};

/** Per-review stress bias for rulers. */
const TRAIT_STRESS_BIAS: Record<string, number> = {
  Bold: -1,
  Cautious: 1,
  Cruel: 0,
  Just: 1,
  Ambitious: 1,
  Paranoid: 2,
  Charismatic: -1,
  Reckless: -1,
  Scholar: -1,
  Zealot: 1,
};

const RULER_AGE_MIN = 28;
const RULER_AGE_MAX = 62;
const SUCCESSOR_AGE_MIN = 25;
const SUCCESSOR_AGE_MAX = 55;
const ADMIRAL_AGE_MIN = 30;
const ADMIRAL_AGE_MAX = 58;
const DYNASTY_REUSE_CHANCE = 0.35;
const BREAK_THRESHOLD = 70;
const MAX_ALIVE_LEADERS = 3;
const MAX_DEAD_LEADERS = 3;
const DEED_CAP = 12;

// Distinct salts keeping every hash stream independent (createLeader uses
// salt+1..salt+5 and the name picker adds its own salt+30 surname stream).
const SALT_RULER = 100;
const SALT_ADMIRAL_LEADER = 200;
const SALT_ADMIRAL_ROLL = 250;
const SALT_SUCCESSOR = 300;
const SALT_SUCCESSION = 350;
const SALT_DEATH = 400;
const SALT_BREAK = 500;
const SALT_BREAK_BRANCH = 600;

const neutralLeaderMods = (): LeaderMods => ({
  aggression: 1,
  garrisonCap: 1,
  shipStrength: 1,
});

/** Endgame crisis leader profile; preserved across reviews. */
const CRISIS_LEADER_MODS: LeaderMods = {
  aggression: 1.2,
  garrisonCap: 1.2,
  shipStrength: 1.2,
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const safeNumber = (value: unknown, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const clampStress = (value: number): number =>
  clamp(safeNumber(value, 0), 0, 100);

const factionMilitarization = (faction: Faction): number =>
  clamp(safeNumber(faction.militarization, 0), 0, 1);

/** Stable 32-bit FNV-1a hash of a string, for hashInt/hashUnit parts. */
function nameHash(name: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function modsForTrait(trait: string): LeaderMods {
  const base = TRAIT_MODS[trait];
  if (!base) return neutralLeaderMods();
  return {
    aggression: clamp(base.aggression, 0.8, 1.3),
    garrisonCap: clamp(base.garrisonCap, 0.8, 1.3),
    shipStrength: clamp(base.shipStrength, 0.8, 1.3),
  };
}

function nextLeaderId(sim: Simulation): number {
  let max = 0;
  for (const leader of sim.leaders) {
    if (Number.isFinite(leader.id) && leader.id > max) max = leader.id;
  }
  return max + 1;
}

/** Generate a name unique among all (alive and dead) leaders of a faction. */
function pickUniqueName(
  sim: Simulation,
  faction: Faction,
  salt: number,
  surnameOverride?: string,
): string {
  const nh = nameHash(faction.name);
  const taken = new Set<string>();
  for (const leader of sim.leaders) {
    if (leader.factionId === faction.id) taken.add(leader.name);
  }
  const counter = sim.leaders.length;
  for (let attempt = 0; attempt < 64; attempt++) {
    const given =
      GIVEN_NAMES[
        hashInt(
          sim.seed,
          GIVEN_NAMES.length,
          salt,
          faction.id,
          nh,
          sim.year,
          counter,
          attempt,
        )
      ];
    const surname =
      surnameOverride && surnameOverride.length > 0
        ? surnameOverride
        : SURNAMES[
            hashInt(
              sim.seed,
              SURNAMES.length,
              salt + 29,
              faction.id,
              nh,
              sim.year,
              counter,
              attempt,
            )
          ];
    const full = `${given} ${surname}`;
    if (!taken.has(full)) return full;
  }
  const given = GIVEN_NAMES[0];
  const surname = surnameOverride || SURNAMES[0];
  let suffix = 2;
  while (taken.has(`${given} ${surname} ${suffix}`)) suffix++;
  return `${given} ${surname} ${suffix}`;
}

function createLeader(
  sim: Simulation,
  faction: Faction,
  role: LeaderRole,
  salt: number,
  ageMin: number,
  ageMax: number,
  surnameOverride?: string,
): Leader {
  if (!Array.isArray(sim.leaders)) sim.leaders = [];
  const nh = nameHash(faction.name);
  const counter = sim.leaders.length;
  const name = pickUniqueName(sim, faction, salt + 1, surnameOverride);
  const trait =
    TRAITS[
      hashInt(sim.seed, TRAITS.length, salt + 2, faction.id, nh, sim.year, counter)
    ];
  const ambition =
    AMBITIONS[
      hashInt(
        sim.seed,
        AMBITIONS.length,
        salt + 3,
        faction.id,
        nh,
        sim.year,
        counter,
      )
    ];
  const age =
    ageMin +
    hashInt(
      sim.seed,
      ageMax - ageMin + 1,
      salt + 4,
      faction.id,
      nh,
      sim.year,
      counter,
    );
  const stress =
    10 +
    hashInt(sim.seed, 16, salt + 5, faction.id, nh, sim.year, counter);
  const leader: Leader = {
    id: nextLeaderId(sim),
    factionId: faction.id,
    name,
    role,
    trait,
    ambition,
    stress,
    age,
    bornYear: sim.year - age,
    fame: 0,
    deeds: [],
    alive: true,
  };
  sim.leaders.push(leader);
  return leader;
}

/** 35% of successors keep the predecessor's surname; others found a new line. */
function createSuccessor(
  sim: Simulation,
  faction: Faction,
  predecessor: Leader,
): Leader {
  const nh = nameHash(faction.name);
  const roll = hashUnit(
    sim.seed,
    SALT_SUCCESSION,
    faction.id,
    nh,
    sim.year,
    predecessor.id,
    sim.leaders.length,
  );
  let surname: string | undefined;
  if (roll < DYNASTY_REUSE_CHANCE) {
    const parts = predecessor.name.trim().split(/\s+/);
    if (parts.length > 1) surname = parts.slice(1).join(" ");
  }
  return createLeader(
    sim,
    faction,
    "ruler",
    SALT_SUCCESSOR,
    SUCCESSOR_AGE_MIN,
    SUCCESSOR_AGE_MAX,
    surname,
  );
}

function addDeed(leader: Leader, deed: string): void {
  if (!Array.isArray(leader.deeds)) leader.deeds = [];
  leader.deeds.push(deed);
  if (leader.deeds.length > DEED_CAP)
    leader.deeds.splice(0, leader.deeds.length - DEED_CAP);
}

function deathPhrase(leader: Leader): string {
  const cause = (leader.cause ?? "").trim();
  if (/assassin/i.test(cause)) return "was assassinated";
  if (/abdicat/i.test(cause)) return "stepped down after a breakdown";
  if (/execut/i.test(cause)) return "was executed";
  if (/coup/i.test(cause)) return "was overthrown in a coup";
  if (/natural/i.test(cause)) return "died of natural causes";
  if (!cause) return "died";
  return `died (${cause})`;
}

function aliveRuler(leaders: Leader[]): Leader | undefined {
  return leaders.find((leader) => leader.alive && leader.role === "ruler");
}

function latestDeadRuler(
  sim: Simulation,
  leaders: Leader[],
): Leader | undefined {
  let best: Leader | undefined;
  let bestYear = -Infinity;
  for (const leader of leaders) {
    if (leader.alive || leader.role !== "ruler") continue;
    const year = Number.isFinite(leader.deathYear)
      ? (leader.deathYear as number)
      : sim.year;
    if (
      year > bestYear ||
      (year === bestYear && best !== undefined && leader.id > best.id)
    ) {
      best = leader;
      bestYear = year;
    }
  }
  return best;
}

function strongestRival(
  sim: Simulation,
  factionId: number,
  powerByFaction: Map<number, number>,
): Faction | undefined {
  let best: Faction | undefined;
  let bestScore = -Infinity;
  for (const other of sim.factions) {
    if (!other || other.id === factionId) continue;
    const score = powerByFaction.get(other.id) ?? 0;
    if (
      score > bestScore ||
      (score === bestScore && best !== undefined && other.id < best.id)
    ) {
      best = other;
      bestScore = score;
    }
  }
  return best;
}

function sendOnPilgrimage(
  sim: Simulation,
  api: SimApi,
  faction: Faction,
  ruler: Leader,
): void {
  ruler.stress = 15;
  ruler.fame = safeNumber(ruler.fame, 0) + 2;
  api.log(
    sim,
    "leader",
    `${faction.name}'s ruler ${ruler.name} departs on a pilgrimage to seek peace; the court rules in their absence.`,
  );
}

function applyMentalBreak(
  sim: Simulation,
  api: SimApi,
  faction: Faction,
  ruler: Leader,
  powerByFaction: Map<number, number>,
  track: (leader: Leader) => Leader,
): void {
  const branch = hashInt(
    sim.seed,
    4,
    SALT_BREAK_BRANCH,
    faction.id,
    ruler.id,
    Math.floor(sim.year),
    Math.round(ruler.stress),
  );
  if (branch === 0) {
    // Purge: the ruler lashes out at the court and turns the realm martial.
    faction.militarization = Math.min(
      1,
      factionMilitarization(faction) + 0.1,
    );
    ruler.stress = 25;
    api.log(
      sim,
      "leader",
      `${faction.name}'s ruler ${ruler.name} orders a purge of rivals and dissidents; the fleet tightens its grip on the realm.`,
    );
    return;
  }
  if (branch === 1) {
    // Abdication: the ruler steps down and a successor takes the throne.
    ruler.alive = false;
    ruler.deathYear = sim.year;
    ruler.cause = "abdicated after a breakdown";
    const successor = track(createSuccessor(sim, faction, ruler));
    refreshLeaderMods(sim, faction);
    api.log(
      sim,
      "leader",
      `${faction.name}'s ruler ${ruler.name} abdicated after a breakdown; ${successor.name} takes the throne.`,
    );
    return;
  }
  if (branch === 2) {
    sendOnPilgrimage(sim, api, faction, ruler);
    return;
  }
  // War of redemption: turn the court's stress outward at the strongest rival.
  const rival = strongestRival(sim, faction.id, powerByFaction);
  const relation = rival
    ? api.relationFor(sim, faction.id, rival.id)
    : undefined;
  if (rival && relation) {
    relation.grievance = Math.max(0, safeNumber(relation.grievance, 0) + 15);
    relation.pressure = Math.max(0, safeNumber(relation.pressure, 0) + 3);
    ruler.stress = 35;
    api.log(
      sim,
      "leader",
      `${faction.name}'s ruler ${ruler.name} vows a war of redemption against ${rival.name}; old grievances harden.`,
    );
    return;
  }
  sendOnPilgrimage(sim, api, faction, ruler);
}

/** Cap dead leaders at 3 per faction, dropping the oldest deaths first. */
function pruneDeadLeaders(
  sim: Simulation,
  skipFactions: Set<number> = new Set(),
): void {
  const deadByFaction = new Map<number, Leader[]>();
  for (const leader of sim.leaders) {
    if (leader.alive || skipFactions.has(leader.factionId)) continue;
    let list = deadByFaction.get(leader.factionId);
    if (!list) {
      list = [];
      deadByFaction.set(leader.factionId, list);
    }
    list.push(leader);
  }
  const removeIds = new Set<number>();
  for (const dead of deadByFaction.values()) {
    if (dead.length <= MAX_DEAD_LEADERS) continue;
    dead.sort(
      (a, b) =>
        safeNumber(a.deathYear, 0) - safeNumber(b.deathYear, 0) ||
        a.id - b.id ||
        a.name.localeCompare(b.name),
    );
    for (let i = 0; i < dead.length - MAX_DEAD_LEADERS; i++)
      removeIds.add(dead[i].id);
  }
  if (removeIds.size === 0) return;
  for (let i = sim.leaders.length - 1; i >= 0; i--) {
    const leader = sim.leaders[i];
    if (!leader.alive && removeIds.has(leader.id)) sim.leaders.splice(i, 1);
  }
}

function refreshStress(
  leader: Leader,
  faction: Faction,
  wars: number,
  invaded: number,
): void {
  const current = safeNumber(leader.stress, 0);
  if (leader.role === "ruler") {
    let delta = wars * 8;
    if (wars === 0) delta -= 5;
    if (invaded > 0) delta += 4 + Math.min(4, invaded - 1) * 2;
    if (factionMilitarization(faction) >= 0.75) delta += 2;
    delta += TRAIT_STRESS_BIAS[leader.trait] ?? 0;
    leader.stress = clampStress(current + delta);
  } else {
    let delta = wars > 0 ? wars * 3 : -2;
    if (invaded > 0) delta += 1;
    leader.stress = clampStress(current + delta);
  }
}

export function initLeaders(sim: Simulation, faction: Faction): void {
  if (!Array.isArray(sim.leaders)) sim.leaders = [];
  if (!leaderOf(sim, faction.id, "ruler")) {
    createLeader(
      sim,
      faction,
      "ruler",
      SALT_RULER,
      RULER_AGE_MIN,
      RULER_AGE_MAX,
    );
  }
  refreshLeaderMods(sim, faction);
}

/** Re-derive faction.leaderMods from the current alive ruler's trait. */
export function refreshLeaderMods(sim: Simulation, faction: Faction): void {
  // The endgame crisis keeps its authored profile regardless of ruler trait.
  if (
    sim.crisis?.factionId === faction.id ||
    faction.identity?.originId === "beyond-the-rim"
  ) {
    faction.leaderMods = { ...CRISIS_LEADER_MODS };
    return;
  }
  const ruler = leaderOf(sim, faction.id, "ruler");
  faction.leaderMods = ruler ? modsForTrait(ruler.trait) : neutralLeaderMods();
}

export function reviewLeaders(sim: Simulation, api: SimApi): void {
  if (!Array.isArray(sim.leaders)) sim.leaders = [];
  const seed = sim.seed;
  const year = sim.year;

  // One bucket pass over leaders, wars and stars keeps the review cheap.
  const leadersByFaction = new Map<number, Leader[]>();
  for (const leader of sim.leaders) {
    let list = leadersByFaction.get(leader.factionId);
    if (!list) {
      list = [];
      leadersByFaction.set(leader.factionId, list);
    }
    list.push(leader);
  }
  const warsByFaction = new Map<number, number>();
  for (const relation of sim.relations) {
    if (!relation || relation.status !== "war") continue;
    const [a, b] = relation.factions;
    warsByFaction.set(a, (warsByFaction.get(a) ?? 0) + 1);
    if (b !== a) warsByFaction.set(b, (warsByFaction.get(b) ?? 0) + 1);
  }
  const invadedByFaction = new Map<number, number>();
  const powerByFaction = new Map<number, number>();
  const livingFactionIds = new Set<number>();
  for (const star of sim.stars) {
    if (star.destroyed || star.owner < 0) continue;
    livingFactionIds.add(star.owner);
    powerByFaction.set(
      star.owner,
      (powerByFaction.get(star.owner) ?? 0) +
        3 +
        safeNumber(star.troops, 0) +
        safeNumber(star.warships, 0) * 2,
    );
    if (star.invasion && star.invasion.factionId !== star.owner) {
      invadedByFaction.set(
        star.owner,
        (invadedByFaction.get(star.owner) ?? 0) + 1,
      );
    }
  }

  const skippedFactions = new Set<number>();
  for (const faction of sim.factions) {
    if (!faction) continue;
    const id = faction.id;
    // Extinct factions (no undestroyed stars) keep their records untouched:
    // no aging, deaths, breaks, admiral generation or succession obituaries.
    if (!livingFactionIds.has(id)) {
      skippedFactions.add(id);
      continue;
    }
    // Factions founded during this review year (breakaways/revolts spawned by
    // earlier passes of the same tick's review) are not aged +12 immediately.
    const foundingYear = faction.founding?.event?.year;
    if (
      typeof foundingYear === "number" &&
      Number.isFinite(foundingYear) &&
      Math.floor(year) <= Math.floor(foundingYear)
    ) {
      skippedFactions.add(id);
      continue;
    }
    const nh = nameHash(faction.name);
    let factionLeaders = leadersByFaction.get(id) ?? [];
    const track = (leader: Leader): Leader => {
      factionLeaders.push(leader);
      return leader;
    };

    // 1. Age every living leader by one 12-year review.
    const agedSnapshot = factionLeaders.filter((leader) => leader.alive);
    for (const leader of agedSnapshot) {
      leader.age = safeNumber(leader.age, 0) + 12;
    }

    // 2. Natural deaths (age >= 58, rising probability, capped at 0.6).
    for (const leader of agedSnapshot) {
      if (!leader.alive) continue;
      if (leader.age < 58) continue;
      const probability = Math.min(0.6, Math.max(0, (leader.age - 55) / 60));
      const roll = hashUnit(
        seed,
        SALT_DEATH,
        id,
        leader.id,
        Math.round(leader.age),
        leader.role === "ruler" ? 1 : 2,
      );
      if (roll >= probability) continue;
      leader.alive = false;
      leader.deathYear = year;
      if (leader.role === "ruler") {
        leader.cause = "natural causes";
        const successor = track(createSuccessor(sim, faction, leader));
        refreshLeaderMods(sim, faction);
        api.log(
          sim,
          "leader",
          `${faction.name}'s ruler ${leader.name} died of natural causes at age ${Math.round(leader.age)}; ${successor.name} takes the throne.`,
        );
      } else {
        leader.cause = "died in office";
        api.log(
          sim,
          "leader",
          `${faction.name}'s ${leader.role} ${leader.name} died in office at age ${Math.round(leader.age)}.`,
        );
      }
    }

    // 3. Succession for rulers killed elsewhere (e.g. espionage) or missing.
    let ruler = aliveRuler(factionLeaders);
    if (!ruler) {
      const deadRuler = latestDeadRuler(sim, factionLeaders);
      if (deadRuler) {
        deadRuler.deathYear ??= year;
        const successor = track(createSuccessor(sim, faction, deadRuler));
        refreshLeaderMods(sim, faction);
        api.log(
          sim,
          "leader",
          `${faction.name}'s ruler ${deadRuler.name} ${deathPhrase(deadRuler)} at age ${Math.round(deadRuler.age)}; ${successor.name} takes the throne.`,
        );
      } else {
        // Faction never got a ruler (e.g. a partial save): elect one quietly.
        track(
          createLeader(
            sim,
            faction,
            "ruler",
            SALT_RULER,
            RULER_AGE_MIN,
            RULER_AGE_MAX,
          ),
        );
        refreshLeaderMods(sim, faction);
      }
      ruler = aliveRuler(factionLeaders);
    }

    // 4. Stress drift from wars, invasions and militarization.
    const wars = warsByFaction.get(id) ?? 0;
    const invaded = invadedByFaction.get(id) ?? 0;
    for (const leader of factionLeaders) {
      if (!leader.alive) continue;
      refreshStress(leader, faction, wars, invaded);
    }

    // 5. Mental break: high-stress rulers may snap (purge/abdicate/pilgrimage/redemption).
    ruler = aliveRuler(factionLeaders);
    if (ruler && ruler.stress >= BREAK_THRESHOLD) {
      const chance = clamp((ruler.stress - 50) / 30, 0, 1);
      const roll = hashUnit(
        seed,
        SALT_BREAK,
        id,
        ruler.id,
        Math.round(ruler.stress),
        Math.floor(year),
      );
      if (roll < chance) {
        applyMentalBreak(sim, api, faction, ruler, powerByFaction, track);
      }
    }
    refreshLeaderMods(sim, faction);

    // 6. Admirals: warring, militarized or Militarist factions raise up to 2.
    const aliveLeaders = factionLeaders.filter((leader) => leader.alive);
    const aliveAdmirals = aliveLeaders.filter(
      (leader) => leader.role === "admiral",
    );
    if (
      aliveLeaders.length < MAX_ALIVE_LEADERS &&
      aliveAdmirals.length < MAX_ALIVE_LEADERS - 1
    ) {
      const militarization = factionMilitarization(faction);
      const eligible =
        wars > 0 ||
        faction.disposition === "Militarist" ||
        militarization >= 0.55;
      if (eligible) {
        let promote = aliveAdmirals.length === 0;
        if (!promote) {
          const roll = hashUnit(
            seed,
            SALT_ADMIRAL_ROLL,
            id,
            nh,
            Math.floor(year),
            factionLeaders.length,
            aliveLeaders.length,
          );
          promote = roll < 0.3;
        }
        if (promote) {
          createLeader(
            sim,
            faction,
            "admiral",
            SALT_ADMIRAL_LEADER,
            ADMIRAL_AGE_MIN,
            ADMIRAL_AGE_MAX,
          );
        }
      }
    }
  }

  pruneDeadLeaders(sim, skippedFactions);
}

export function onLeaderBattle(
  sim: Simulation,
  attackerId: number,
  defenderId: number,
  outcome: "attacker" | "defender" | "ongoing",
  starId: string,
): void {
  if (!Array.isArray(sim.leaders)) return;
  if (attackerId === defenderId) return;
  if (outcome !== "attacker" && outcome !== "defender" && outcome !== "ongoing")
    return;
  const star = sim.stars.find((candidate) => candidate.id === starId);
  const starName = star?.name ?? starId;
  if (outcome === "ongoing") {
    // Inconclusive skirmish: both courts are rattled, but nobody claims glory.
    for (const leader of sim.leaders) {
      if (!leader.alive) continue;
      if (leader.factionId === attackerId || leader.factionId === defenderId) {
        leader.stress = clampStress(safeNumber(leader.stress, 0) + 2);
      }
    }
    return;
  }
  const winnerId = outcome === "attacker" ? attackerId : defenderId;
  const loserId = outcome === "attacker" ? defenderId : attackerId;
  for (const leader of sim.leaders) {
    if (!leader.alive) continue;
    if (leader.factionId === winnerId) {
      leader.fame = safeNumber(leader.fame, 0) + 3;
      leader.stress = clampStress(safeNumber(leader.stress, 0) - 2);
      if (leader.role === "admiral")
        addDeed(leader, `Victory at ${starName} — Year ${sim.year}`);
    } else if (leader.factionId === loserId) {
      leader.stress = clampStress(safeNumber(leader.stress, 0) + 4);
    }
  }
}

export function onLeaderCapture(
  sim: Simulation,
  capturerId: number,
  formerOwnerId: number,
  starId: string,
): void {
  if (!Array.isArray(sim.leaders)) return;
  const star = sim.stars.find((candidate) => candidate.id === starId);
  const starName = star?.name ?? starId;
  for (const leader of sim.leaders) {
    if (!leader.alive) continue;
    if (leader.factionId === capturerId) {
      leader.fame = safeNumber(leader.fame, 0) + 6;
      leader.stress = clampStress(safeNumber(leader.stress, 0) - 3);
      addDeed(leader, `Seized ${starName} — Year ${sim.year}`);
    } else if (
      formerOwnerId !== capturerId &&
      leader.factionId === formerOwnerId &&
      leader.role === "ruler"
    ) {
      leader.stress = clampStress(safeNumber(leader.stress, 0) + 10);
    }
  }
}

export function leaderOf(
  sim: Simulation,
  factionId: number,
  role: LeaderRole = "ruler",
): Leader | undefined {
  if (!Array.isArray(sim.leaders)) return undefined;
  return sim.leaders.find(
    (leader) =>
      leader.alive && leader.factionId === factionId && leader.role === role,
  );
}

const ROLE_ORDER: Record<LeaderRole, number> = {
  ruler: 0,
  admiral: 1,
  governor: 2,
};

export function currentLeaders(sim: Simulation, factionId: number): Leader[] {
  if (!Array.isArray(sim.leaders)) return [];
  return sim.leaders
    .filter((leader) => leader.alive && leader.factionId === factionId)
    .sort(
      (a, b) =>
        (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.id - b.id,
    );
}

export function leaderModsOf(sim: Simulation, factionId: number): LeaderMods {
  return sim.factions[factionId]?.leaderMods ?? neutralLeaderMods();
}
