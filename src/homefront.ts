/**
 * Home front: war support & exhaustion, mutiny and negotiated peace,
 * occupation (resistance vs compliance), periphery breakaways and the
 * War Board's war-aims/exhaustion/peace-preview data.
 *
 * All rolls use hashUnit from simApi so the seeded sim.rng stream is never
 * touched by this module (foundFaction's existing legacy draws aside).
 * Hooks run at the two-year war review cadence only.
 */
import type { FactionRelation } from "./diplomacy";
import { leaderOf } from "./leaders";
import type { Faction, Simulation, Star } from "./sim";
import type {
  Leader,
  Occupation,
  SimApi,
  WarAimsInfo,
  WarRecord,
} from "./simApi";
import { FACTION_CROWDING_CAP, hashInt, hashUnit } from "./simApi";
import { warForRelation } from "./story";

// --- War support / exhaustion -------------------------------------------------
const WAR_SUPPORT_DEFAULT = 60;
const WAR_SUPPORT_MIN = 5;
const WAR_SUPPORT_MAX = 95;
const WAR_SUPPORT_BASE = 65;
const PEACE_SUPPORT_TARGET = 75;
const WAR_PENALTY_PER_WAR = 14;
const WAR_PENALTY_CAP = 28;
const MILITARIZATION_WEIGHT = 10;
const INVASION_PENALTY = 8;
const SYSTEM_LOST_PENALTY = 8;
const BATTLE_PENALTY = 3;
const WAR_WEAR_CAP = 36;
const WAR_WEAR_GRACE_YEARS = 2;
const WAR_WEAR_PER_YEAR = 1.2;
const WAR_TARGET_MIN = 5;
const WAR_TARGET_MAX = 95;
const WAR_DOWN_STEP = 8;
const WAR_UP_STEP = 4;
const PEACE_STEP = 3;

// --- Negotiated peace / mutiny ------------------------------------------------
const ARMISTICE_MIN_AGE = 8;
const ARMISTICE_EXHAUSTION = 82;
const MUTINY_SUPPORT_CEILING = 12;
const MUTINY_STRESS = 15;
const MUTINY_DESERTION_FRACTION = 0.05;
const MUTINY_DECADE_SLOT_YEARS = 2;

// --- Occupation ---------------------------------------------------------------
const OCCUPATION_HARSH_RESISTANCE = 4;
const OCCUPATION_HARSH_COMPLIANCE = 1;
const OCCUPATION_LENIENT_RESISTANCE = -4;
const OCCUPATION_LENIENT_COMPLIANCE = 3;
const GARRISON_SUPPRESSION = -3;
const UNPOLICED_UNREST = 3;
const LOW_SUPPLY_UNREST = 2;
const LOW_SUPPLY_FLOOR = 20;
const GARRISON_PRESENCE_THRESHOLD = 0.1;
const INTEGRATION_COMPLIANCE = 70;
const REVOLT_RESISTANCE = 70;
const REVOLT_BASE_CHANCE = 0.28;
const REVOLT_DISTRACTION_BONUS = 0.25;
const DISTRACTED_SUPPORT = 35;
const OCCUPATION_OUTPUT_PENALTY = 0.35;

// --- Breaking away ------------------------------------------------------------
const BREAKAWAY_BASE_CHANCE = 0.035;
const PERIPHERY_DISTANCE_FRACTION = 0.6;
// New periphery nations stop forming once the galaxy is already crowded:
// each new polity adds a relation with every other one, so uncapped foundings
// make late-game saves grow quadratically (localStorage quota is ~5 MB).
// Shares the same crowding cap as the core independence review and revolts.
const BREAKAWAY_FACTION_CAP = FACTION_CROWDING_CAP;

// --- Revolt name generation ---------------------------------------------------
const REVOLT_NAME_SUFFIXES = [
  "Free State",
  "Republic",
  "Compact",
  "Assembly",
  "League",
] as const;
const REVOLT_NAME_SALT = 0x7e008;
const DUPLICATE_NAME_SUFFIXES = [
  "II",
  "III",
  "IV",
  "V",
  "VI",
  "VII",
  "VIII",
  "IX",
  "X",
] as const;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Stable non-negative hash for star ids (FNV-1a, 32-bit). */
function hashString(value: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Calendar year of a review. Review ticks can fire a hair before the integer
 * year (2209.999999...), so round through the same tiny epsilon the tick uses.
 */
function reviewYear(sim: Simulation): number {
  return Math.floor(sim.year + 1e-6);
}

function supportOf(faction: Faction | undefined): number {
  const raw = faction?.warSupport;
  return typeof raw === "number" && Number.isFinite(raw)
    ? clamp(raw, 0, 100)
    : WAR_SUPPORT_DEFAULT;
}

function aliveRuler(sim: Simulation, factionId: number): Leader | undefined {
  let ruler: Leader | undefined;
  if (typeof leaderOf === "function") {
    try {
      ruler = leaderOf(sim, factionId, "ruler");
    } catch {
      ruler = undefined;
    }
  }
  if (ruler && ruler.alive !== false) return ruler;
  return sim.leaders.find(
    (leader) =>
      leader.factionId === factionId &&
      leader.role === "ruler" &&
      leader.alive,
  );
}

function findCapital(sim: Simulation, faction: Faction): Star | undefined {
  const home = sim.stars.find((star) => star.id === faction.home);
  if (home && home.owner === faction.id && !home.destroyed) return home;
  return sim.stars.find(
    (star) => star.owner === faction.id && !star.destroyed,
  );
}

function ownsAnyStar(sim: Simulation, factionId: number): boolean {
  return sim.stars.some(
    (star) => star.owner === factionId && !star.destroyed,
  );
}

function portHasLowSupply(star: Star): boolean {
  const port = star.facilities?.find((facility) => facility.kind === "port");
  if (!port) return true;
  const food = Number.isFinite(port.inventory?.food) ? port.inventory.food : 0;
  const fuel = Number.isFinite(port.inventory?.fuel) ? port.inventory.fuel : 0;
  return food < LOW_SUPPLY_FLOOR || fuel < LOW_SUPPLY_FLOOR;
}

/** Deterministic, human-readable and unique revolt state name for a star. */
function revoltName(sim: Simulation, star: Star, calendarYear: number): string {
  const index = hashInt(
    sim.seed,
    REVOLT_NAME_SUFFIXES.length,
    hashString(star.id),
    calendarYear,
    REVOLT_NAME_SALT,
  );
  const base = `${star.name} ${REVOLT_NAME_SUFFIXES[index]}`;
  const taken = new Set(
    sim.factions.filter(Boolean).map((faction) => faction.name),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix =
      DUPLICATE_NAME_SUFFIXES[n - 2] !== undefined
        ? DUPLICATE_NAME_SUFFIXES[n - 2]
        : String(n);
    const candidate = `${base} ${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function chooseOccupationPolicy(
  sim: Simulation,
  star: Star,
  occupation: Occupation,
): "harsh" | "lenient" {
  const doctrine = sim.factions[occupation.by]?.identity?.doctrine;
  if (doctrine === "raider" || doctrine === "fortress") return "harsh";
  if (doctrine === "mercantile" || doctrine === "swarm") return "lenient";
  if (doctrine === "elite") {
    return hashUnit(
      sim.seed,
      hashString(star.id),
      Math.floor(occupation.since),
      0x0cc,
    ) < 0.5
      ? "harsh"
      : "lenient";
  }
  return "lenient";
}

interface FactionReviewInfo {
  faction: Faction;
  systems: number;
  systemsLost: number;
  battlesDelta: number;
  warCount: number;
  invaded: boolean;
  homeInvaded: boolean;
  support: number;
}

/** Two-year home-front review, called at the end of reviewWar. */
export function reviewHomeFront(sim: Simulation, api: SimApi): void {
  const calendarYear = reviewYear(sim);
  const factions = [...sim.factions];

  // Snapshot the systems and active-war battle totals each faction has now,
  // and look for enemy invasions.
  const ownedStarsByFaction = new Map<number, Star[]>();
  const invadedByFaction = new Map<number, boolean>();
  const homeInvadedByFaction = new Map<number, boolean>();
  for (const star of sim.stars) {
    if (star.owner < 0 || star.destroyed) continue;
    let owned = ownedStarsByFaction.get(star.owner);
    if (!owned) {
      owned = [];
      ownedStarsByFaction.set(star.owner, owned);
    }
    owned.push(star);
    if (star.invasion && star.invasion.factionId !== star.owner) {
      invadedByFaction.set(star.owner, true);
      if (sim.factions[star.owner]?.home === star.id)
        homeInvadedByFaction.set(star.owner, true);
    }
  }

  const warCountByFaction = new Map<number, number>();
  const warBattlesByFaction = new Map<number, number>();
  const warWearByFaction = new Map<number, number>();
  for (const relation of sim.relations) {
    if (relation.status !== "war") continue;
    const [firstId, secondId] = relation.factions;
    const battles = Number.isFinite(relation.battles)
      ? Math.max(0, relation.battles)
      : 0;
    const ageYears = Math.max(0, calendarYear - relation.sinceYear);
    const wear = Math.min(
      WAR_WEAR_CAP,
      Math.max(0, ageYears - WAR_WEAR_GRACE_YEARS) * WAR_WEAR_PER_YEAR,
    );
    const ids = firstId === secondId ? [firstId] : [firstId, secondId];
    for (const id of ids) {
      warCountByFaction.set(id, (warCountByFaction.get(id) ?? 0) + 1);
      warBattlesByFaction.set(id, (warBattlesByFaction.get(id) ?? 0) + battles);
      warWearByFaction.set(id, (warWearByFaction.get(id) ?? 0) + wear);
    }
  }

  const infos: FactionReviewInfo[] = [];
  for (const faction of factions) {
    const owned = ownedStarsByFaction.get(faction.id) ?? [];
    const systems = owned.length;
    const battlesNow = warBattlesByFaction.get(faction.id) ?? 0;
    const previous = faction.homeFront;
    const previousSystems =
      previous && Number.isFinite(previous.systems)
        ? Math.max(0, previous.systems)
        : systems;
    const previousBattles =
      previous && Number.isFinite(previous.battles)
        ? Math.max(0, previous.battles)
        : battlesNow;
    const systemsLost = Math.max(0, previousSystems - systems);
    const battlesDelta = Math.max(0, battlesNow - previousBattles);
    faction.homeFront = { battles: battlesNow, systems };

    const warCount = warCountByFaction.get(faction.id) ?? 0;
    const invaded = invadedByFaction.get(faction.id) ?? false;
    const homeInvaded = homeInvadedByFaction.get(faction.id) ?? false;
    const supportBefore = supportOf(faction);
    let support = supportBefore;
    if (systems > 0) {
      const inConflict = warCount > 0 || invaded;
      if (!inConflict) {
        support = clamp(
          supportBefore +
            clamp(
              PEACE_SUPPORT_TARGET - supportBefore,
              -PEACE_STEP,
              PEACE_STEP,
            ),
          WAR_SUPPORT_MIN,
          WAR_SUPPORT_MAX,
        );
      } else {
        const militarization = Number.isFinite(faction.militarization)
          ? clamp(faction.militarization, 0, 1)
          : 0;
        const warPenalty = Math.min(
          WAR_PENALTY_CAP,
          WAR_PENALTY_PER_WAR * warCount,
        );
        const warWear = Math.min(
          WAR_WEAR_CAP,
          warWearByFaction.get(faction.id) ?? 0,
        );
        const target = clamp(
          WAR_SUPPORT_BASE +
            militarization * MILITARIZATION_WEIGHT -
            warPenalty -
            (invaded ? INVASION_PENALTY : 0) -
            systemsLost * SYSTEM_LOST_PENALTY -
            (battlesDelta > 0 ? BATTLE_PENALTY : 0) -
            warWear,
          WAR_TARGET_MIN,
          WAR_TARGET_MAX,
        );
        const delta = clamp(
          target - supportBefore,
          -WAR_DOWN_STEP,
          WAR_UP_STEP,
        );
        support = clamp(
          supportBefore + delta,
          WAR_SUPPORT_MIN,
          WAR_SUPPORT_MAX,
        );
      }
      faction.warSupport = support;
    }
    infos.push({
      faction,
      systems,
      systemsLost,
      battlesDelta,
      warCount,
      invaded,
      homeInvaded,
      support,
    });
  }

  // Mutiny before armistice: a war-weary army on a losing front can break in
  // the same review its government finally sues for peace. At most one
  // opportunity per faction per decade (the 2-year review sees exactly one
  // year with calendar year % 10 < 2 per decade).
  const decade = Math.floor(calendarYear / 10);
  const decadeSlot = calendarYear - decade * 10;
  for (const info of infos) {
    if (info.systems === 0) continue;
    if (info.support > MUTINY_SUPPORT_CEILING) continue;
    if ((warCountByFaction.get(info.faction.id) ?? 0) <= 0) continue;
    if (info.systemsLost < 2 && !info.homeInvaded) continue;
    if (decadeSlot >= MUTINY_DECADE_SLOT_YEARS) continue;
    if (hashUnit(sim.seed, info.faction.id, decade) >= 0.5) continue;
    const capital = findCapital(sim, info.faction);
    if (!capital) continue;
    const troops = Number.isFinite(capital.troops)
      ? Math.max(0, capital.troops)
      : 0;
    const population = Number.isFinite(capital.population)
      ? Math.max(0, capital.population)
      : 0;
    const loss = Math.min(
      troops * MUTINY_DESERTION_FRACTION,
      population,
    );
    if (loss <= 0) continue;
    capital.troops = Math.max(0, troops - loss);
    capital.population = Math.max(0, population - loss);
    sim.troopsLost += loss;
    const ruler = aliveRuler(sim, info.faction.id);
    if (ruler) {
      const stress = Number.isFinite(ruler.stress) ? ruler.stress : 0;
      ruler.stress = clamp(stress + MUTINY_STRESS, 0, 100);
    }
    api.log(
      sim,
      "event",
      `${info.faction.name} troops mutiny: deserters abandon ${capital.name}.`,
      capital.id,
    );
  }

  // Negotiated peace: an old war whose side is exhausted (war support <= 18)
  // ends in an armistice. changeRelation keeps the grievance, so the truce
  // can reignite once the existing truce timer allows it.
  for (const relation of sim.relations) {
    if (relation.status !== "war") continue;
    const [firstId, secondId] = relation.factions;
    if (firstId === secondId) continue;
    const first = sim.factions[firstId];
    const second = sim.factions[secondId];
    if (!first || !second) continue;
    const age = Math.max(0, calendarYear - relation.sinceYear);
    if (!Number.isFinite(age) || age < ARMISTICE_MIN_AGE) continue;
    const firstExhaustion = warExhaustion(sim, firstId);
    const secondExhaustion = warExhaustion(sim, secondId);
    if (
      firstExhaustion < ARMISTICE_EXHAUSTION &&
      secondExhaustion < ARMISTICE_EXHAUSTION
    )
      continue;
    const weary = firstExhaustion >= secondExhaustion ? first : second;
    const pair = `${first.name} and ${second.name}`;
    api.changeRelation(
      sim,
      relation,
      "truce",
      `${pair} agreed to an armistice after ${Math.round(age)} years of war: the war-weary ${weary.name} sued for peace. Grievances remain.`,
      relation.lastChange?.starId ?? relation.ports?.[0],
    );
  }

  // War counts after any armistices just signed: used by the occupation
  // revolt distraction check and the breakaway pass.
  const warCountAfterArmistices = new Map<number, number>();
  for (const relation of sim.relations) {
    if (relation.status !== "war") continue;
    const [firstId, secondId] = relation.factions;
    const ids = firstId === secondId ? [firstId] : [firstId, secondId];
    for (const id of ids)
      warCountAfterArmistices.set(
        id,
        (warCountAfterArmistices.get(id) ?? 0) + 1,
      );
  }

  // Occupation: evolve resistance/compliance, integrate willing worlds and
  // let angry ones revolt. Stale occupations (not the current owner) are
  // simply cleared.
  const revoltTouchedStars = new Set<string>();
  for (const star of sim.stars) {
    const occupation = star.occupation;
    if (!occupation) continue;
    if (
      star.destroyed ||
      star.owner < 0 ||
      occupation.by !== star.owner ||
      !sim.factions[star.owner]
    ) {
      delete star.occupation;
      continue;
    }
    const owner = sim.factions[star.owner];
    if (occupation.policy !== "harsh" && occupation.policy !== "lenient")
      occupation.policy = "lenient";
    // The capture path installs "lenient" as a placeholder. Adjust it once to
    // the capturer's deterministic policy; an explicit "harsh" is respected.
    if (occupation.policy === "lenient") {
      const chosen = chooseOccupationPolicy(sim, star, occupation);
      if (chosen === "harsh") occupation.policy = "harsh";
    }
    const policy = occupation.policy;
    let resistance = clamp(
      Number.isFinite(occupation.resistance) ? occupation.resistance : 0,
      0,
      100,
    );
    let compliance = clamp(
      Number.isFinite(occupation.compliance) ? occupation.compliance : 0,
      0,
      100,
    );
    if (policy === "harsh") {
      resistance += OCCUPATION_HARSH_RESISTANCE;
      compliance += OCCUPATION_HARSH_COMPLIANCE;
    } else {
      resistance += OCCUPATION_LENIENT_RESISTANCE;
      compliance += OCCUPATION_LENIENT_COMPLIANCE;
    }
    const garrison = Number.isFinite(star.troops)
      ? Math.max(0, star.troops)
      : 0;
    if (garrison >= GARRISON_PRESENCE_THRESHOLD)
      resistance += GARRISON_SUPPRESSION;
    else if (garrison <= 1e-9) resistance += UNPOLICED_UNREST;
    if (portHasLowSupply(star)) resistance += LOW_SUPPLY_UNREST;
    resistance = clamp(resistance, 0, 100);
    compliance = clamp(compliance, 0, 100);
    occupation.resistance = resistance;
    occupation.compliance = compliance;

    if (compliance >= INTEGRATION_COMPLIANCE) {
      delete star.occupation;
      api.log(
        sim,
        "event",
        `${star.name} has been integrated into ${owner.name}; the occupation ends.`,
        star.id,
      );
      continue;
    }
    if (resistance < REVOLT_RESISTANCE) continue;
    const distracted =
      supportOf(owner) < DISTRACTED_SUPPORT ||
      (warCountAfterArmistices.get(owner.id) ?? 0) >= 2;
    const chance =
      REVOLT_BASE_CHANCE + (distracted ? REVOLT_DISTRACTION_BONUS : 0);
    const roll = hashUnit(
      sim.seed,
      calendarYear,
      hashString(star.id),
      0x7e007,
    );
    if (roll >= chance) continue;

    // Revolt: the garrison is overrun, the occupation ends and the world
    // either returns to its former owner or founds an independent nation.
    const formerOwnerId = occupation.formerOwner;
    const capturer = owner;
    const former =
      typeof formerOwnerId === "number"
        ? sim.factions[formerOwnerId]
        : undefined;
    const returnsToFormer = Boolean(
      former &&
        former.id === formerOwnerId &&
        former.id !== capturer.id &&
        ownsAnyStar(sim, former.id),
    );
    // A revolt that would found a brand-new polity respects the crowding cap
    // on chain galaxies: if the former owner is gone, the review simply fails
    // like a missed roll and the occupation continues.
    if (
      !returnsToFormer &&
      sim.galaxy === "chain" &&
      sim.factions.length >= FACTION_CROWDING_CAP
    )
      continue;
    revoltTouchedStars.add(star.id);
    delete star.occupation;
    const overrun = Number.isFinite(star.troops)
      ? Math.max(0, star.troops)
      : 0;
    star.troops = 0;
    if (overrun > 0) {
      const population = Number.isFinite(star.population)
        ? Math.max(0, star.population)
        : 0;
      star.population = Math.max(0, population - overrun);
      sim.troopsLost += overrun;
    }
    if (returnsToFormer && former) {
      star.owner = former.id;
      api.log(
        sim,
        "event",
        `${star.name} rises in revolt and throws off ${capturer.name} rule, returning to ${former.name}.`,
        star.id,
      );
    } else {
      // The foundation's revolt founding logs the "rose in revolt and
      // founded" event itself; no duplicate narrative is logged here.
      // A former owner that still exists as a faction record is kept as the
      // parent (even if it holds no stars); explicit lineage/name keep revolts
      // grounded in the star's population rather than random alien draws.
      const parent =
        former && former.id === formerOwnerId && former.id !== capturer.id
          ? former
          : undefined;
      const lineage: "human" | "alien" =
        (star.humanShare ?? 1) >= 0.5 ? "human" : "alien";
      api.foundFaction(sim, star, {
        kind: "revolt",
        name: revoltName(sim, star, calendarYear),
        lineage,
        ...(parent ? { parent } : {}),
      });
    }
  }

  // Breaking Away: one periphery system galaxy-wide per review may leave a
  // distracted metropole (>= 2 wars, low war support or a home invasion).
  // Once the galaxy already holds a healthy crowd of powers, stop founding
  // more: every new faction adds a relation with every other one, which makes
  // late-game saves grow quadratically.
  const ownedNowByFaction = new Map<number, Star[]>();
  for (const star of sim.stars) {
    if (star.owner < 0 || star.destroyed) continue;
    const owned = ownedNowByFaction.get(star.owner);
    if (owned) owned.push(star);
    else ownedNowByFaction.set(star.owner, [star]);
  }
  let breakawayFounded = false;
  for (const faction of [...sim.factions]) {
    if (breakawayFounded) break;
    if (sim.factions.length >= BREAKAWAY_FACTION_CAP) break;
    const owned = ownedNowByFaction.get(faction.id) ?? [];
    if (owned.length < 2) continue;
    const support = supportOf(faction);
    const wars = warCountAfterArmistices.get(faction.id) ?? 0;
    const invaded = owned.some(
      (star) => star.invasion && star.invasion.factionId !== faction.id,
    );
    if (wars < 2 && support >= DISTRACTED_SUPPORT && !invaded) continue;
    // Only measure distance from the home star while it is still ours; a
    // lost or destroyed capital's coordinates must not anchor the periphery.
    const homeStar = sim.stars.find(
      (star) =>
        star.id === faction.home &&
        star.owner === faction.id &&
        !star.destroyed,
    );
    const reference = homeStar ?? owned[0];
    if (!reference) continue;
    let maxDistance = 0;
    for (const star of owned) {
      const distance = Math.hypot(star.x - reference.x, star.y - reference.y);
      if (distance > maxDistance) maxDistance = distance;
    }
    // One periphery candidate per faction: the farthest system that is
    // distant (>60% of the empire's radius) or in another region than home.
    let candidate: Star | undefined;
    let candidateDistance = -1;
    for (const star of sim.stars) {
      if (star.owner !== faction.id || star.destroyed) continue;
      if (star === reference || star.id === faction.home) continue;
      if (star.occupation) continue;
      if (revoltTouchedStars.has(star.id)) continue;
      const distance = Math.hypot(star.x - reference.x, star.y - reference.y);
      const differentRegion = star.region !== reference.region;
      const distant =
        maxDistance > 0 &&
        distance > PERIPHERY_DISTANCE_FRACTION * maxDistance;
      if (!distant && !differentRegion) continue;
      if (distance > candidateDistance) {
        candidate = star;
        candidateDistance = distance;
      }
    }
    if (!candidate) continue;
    let distractionFactor = 0.5;
    if (wars >= 2)
      distractionFactor += 0.3 + 0.1 * Math.min(2, wars - 2);
    if (support < DISTRACTED_SUPPORT) distractionFactor += 0.3;
    if (invaded) distractionFactor += 0.3;
    distractionFactor = clamp(distractionFactor, 0.5, 1.5);
    const chance = BREAKAWAY_BASE_CHANCE * distractionFactor;
    const roll = hashUnit(sim.seed, calendarYear, hashString(candidate.id));
    if (roll >= chance) continue;
    api.foundFaction(sim, candidate, {
      kind: "independence",
      parent: faction,
    });
    breakawayFounded = true;
  }
}

/** Output multiplier from occupation unrest: 1 (calm) down to 0.65 (100 resistance). */
export function occupationOutputFactor(star: Star): number {
  const occupation = star.occupation;
  if (!occupation) return 1;
  const resistance = Number.isFinite(occupation.resistance)
    ? clamp(occupation.resistance, 0, 100)
    : 0;
  return 1 - OCCUPATION_OUTPUT_PENALTY * (resistance / 100);
}

/** 0..100 war exhaustion for a faction; 100 means the home front is spent. */
export function warExhaustion(sim: Simulation, factionId: number): number {
  return clamp(100 - supportOf(sim.factions[factionId]), 0, 100);
}

/**
 * War Board data for one relation: war name, claimed systems with current
 * capture state, progress, both sides' exhaustion and a plain-language
 * "if peace holds now" preview. Prefers the story module's WarRecord and
 * derives a shape-compatible fallback when it is absent.
 */
export function warAimsFor(
  sim: Simulation,
  relation: FactionRelation,
): WarAimsInfo {
  const relationFactions = relation?.factions;
  const firstId = relationFactions?.[0] ?? 0;
  const secondId = relationFactions?.[1] ?? firstId;
  if (!relation || relation.status !== "war") {
    return {
      attackerId: firstId,
      defenderId: secondId,
      warName: "—",
      aims: [],
      progress: 0,
      attackerExhaustion: warExhaustion(sim, firstId),
      defenderExhaustion: warExhaustion(sim, secondId),
      peacePreview: "",
    };
  }

  let record: WarRecord | undefined;
  if (typeof warForRelation === "function") {
    try {
      record = warForRelation(sim, relation);
    } catch {
      record = undefined;
    }
  }

  let attackerId = firstId;
  let defenderId = secondId;
  if (firstId !== secondId) {
    const firstFaction = sim.factions[firstId];
    const secondFaction = sim.factions[secondId];
    const message = relation.lastChange?.message ?? "";
    const standingOrder = message.match(
      /opening hostilities between (.+?) and (.+?)\.?$/,
    );
    if (standingOrder && firstFaction && secondFaction) {
      // Standing-order war start names the aggressor after "between": the
      // attacker is the faction matching group A, whichever pair order the
      // relation happens to use.
      const aggressorName = standingOrder[1].trim();
      if (aggressorName === secondFaction.name) {
        attackerId = secondId;
        defenderId = firstId;
      } else if (aggressorName === firstFaction.name) {
        attackerId = firstId;
        defenderId = secondId;
      }
    } else if (firstFaction && secondFaction) {
      if (message.startsWith(`${secondFaction.name} `)) {
        attackerId = secondId;
        defenderId = firstId;
      } else if (message.startsWith(`${firstFaction.name} `)) {
        attackerId = firstId;
        defenderId = secondId;
      }
    }
  }
  if (
    record &&
    Number.isInteger(record.attackerId) &&
    Number.isInteger(record.defenderId) &&
    record.attackerId !== record.defenderId
  ) {
    attackerId = record.attackerId;
    defenderId = record.defenderId;
  }

  const starById = new Map(sim.stars.map((star) => [star.id, star]));
  const aimIds: string[] = [];
  const addAim = (starId: string | undefined, limit: number) => {
    if (!starId || aimIds.includes(starId)) return;
    if (aimIds.length >= limit) return;
    aimIds.push(starId);
  };
  if (record && Array.isArray(record.aims)) {
    // Story fix round: record.aimProgress is a 0..1 fraction (held / max(1,
    // aims.length)), so clamping it to 0..1 below is already the right scale.
    for (const starId of record.aims)
      addAim(typeof starId === "string" ? starId : undefined, Infinity);
  } else {
    // Fallback claims only include systems the defender actually owns: the
    // incident starId counts only when it belongs to the defender, never an
    // attacker-held or third-party world.
    const lastChangeStarId = relation.lastChange?.starId;
    if (lastChangeStarId) {
      const lastStar = starById.get(lastChangeStarId);
      if (lastStar && lastStar.owner === defenderId)
        addAim(lastChangeStarId, 3);
    }
    for (const star of sim.stars) {
      if (star.owner === defenderId && !star.destroyed) addAim(star.id, 3);
    }
    for (const star of sim.stars) {
      if (star.owner === defenderId) addAim(star.id, 3);
    }
  }

  const aims = aimIds.map((starId) => {
    const star = starById.get(starId);
    return {
      starId,
      name: star?.name ?? starId,
      captured: star ? star.owner === attackerId : false,
    };
  });
  const totalAims = aims.length;
  const capturedCount = aims.filter((aim) => aim.captured).length;
  // Derive progress from current ownership; only fall back to a stored
  // WarRecord.aimProgress when there are no aims to inspect.
  const progress =
    totalAims > 0
      ? capturedCount / totalAims
      : record && Number.isFinite(record.aimProgress)
        ? clamp(record.aimProgress, 0, 1)
        : 0;

  const firstAimStar = starById.get(aimIds[0]);
  const warName =
    record && typeof record.name === "string" && record.name.trim().length > 0
      ? record.name
      : firstAimStar
        ? `The ${firstAimStar.name} War`
        : "War";

  const attackerName =
    sim.factions[attackerId]?.name ?? `Faction ${attackerId}`;
  const defenderName =
    sim.factions[defenderId]?.name ?? `Faction ${defenderId}`;
  let attackerSystems = 0;
  let defenderSystems = 0;
  for (const star of sim.stars) {
    if (star.destroyed) continue;
    if (star.owner === attackerId) attackerSystems++;
    else if (star.owner === defenderId) defenderSystems++;
  }
  const defenderFaction = sim.factions[defenderId];
  const defenderHomeId = defenderFaction?.home;
  const defenderHome = defenderHomeId
    ? starById.get(defenderHomeId)
    : undefined;
  const defenderHoldsCapital = defenderHome
    ? defenderHome.owner === defenderId
    : defenderSystems > 0;
  let peacePreview: string;
  if (totalAims > 0) {
    // Count defender-held aims excluding its capital so a surviving capital
    // is never double-counted as both "its capital" and a claimed system.
    let otherDefenderClaims = 0;
    for (const aim of aims) {
      if (aim.starId === defenderHomeId) continue;
      if (starById.get(aim.starId)?.owner === defenderId)
        otherDefenderClaims++;
    }
    const aimWord = totalAims === 1 ? "aim" : "aims";
    const claimWord = otherDefenderClaims === 1 ? "system" : "systems";
    if (defenderHoldsCapital) {
      peacePreview = `If peace holds now: ${attackerName} keeps ${capturedCount} of ${totalAims} ${aimWord}; ${defenderName} keeps its capital and ${otherDefenderClaims} other claimed ${claimWord}.`;
    } else {
      peacePreview = `If peace holds now: ${attackerName} keeps ${capturedCount} of ${totalAims} ${aimWord}; ${defenderName} has lost its capital and holds ${otherDefenderClaims} claimed ${claimWord}.`;
    }
  } else {
    peacePreview = `If peace holds now: ${attackerName} keeps ${attackerSystems} systems and ${defenderName} keeps ${defenderSystems} systems.`;
  }

  return {
    attackerId,
    defenderId,
    warName,
    aims,
    progress,
    attackerExhaustion: warExhaustion(sim, attackerId),
    defenderExhaustion: warExhaustion(sim, defenderId),
    peacePreview,
  };
}
