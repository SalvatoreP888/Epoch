/**
 * Eras, telegraphed mid-game seasons and the endgame crisis faction.
 *
 * Runs inside the 12-year autonomy review (`reviewCrisis`) and is completely
 * deterministic: every new roll comes from hashInt/hashUnit, never sim.rng.
 * Resource grants (the crisis beachhead's facilities) are entered into
 * sim.ledger.produced so the material conservation invariant holds; soldier
 * and population injections mirror the existing seed intervention and are
 * not ledgered.
 */
import {
  emptyCargo,
  getInventory,
  RESOURCES,
  type Cargo,
  type Facility,
  type FacilityKind,
  type Faction,
  type Resource,
  type Simulation,
  type Star,
} from "./sim";
import {
  hashInt,
  type CrisisState,
  type FactionIdentity,
  type Leader,
  type SimApi,
} from "./simApi";
import { leaderOf } from "./leaders";
import { onCrisisDefeated, onCrisisSpawned } from "./story";
import { preferredWorld, syncWorlds } from "./worlds";

// ---------------------------------------------------------------------------
// Eras
// ---------------------------------------------------------------------------

interface EraDefinition {
  name: string;
  blurb: string;
  startYear: number;
}

const ERAS: readonly EraDefinition[] = [
  {
    name: "Age of Sail",
    blurb: "The first voyages between the stars.",
    startYear: 0,
  },
  {
    name: "Age of Iron",
    blurb: "Industry and steel decide the fate of worlds.",
    startYear: 2600,
  },
  {
    name: "Age of Fire",
    blurb: "War becomes the natural state of the galaxy.",
    startYear: 3200,
  },
  {
    name: "Age of Ashes",
    blurb: "Only the war machines remain.",
    startYear: 4200,
  },
];

export function eraOf(sim: Simulation): {
  index: number;
  name: string;
  blurb: string;
} {
  const year = Number.isFinite(sim.year) ? sim.year : 0;
  let index = 0;
  for (let i = 1; i < ERAS.length; i++) {
    if (year >= ERAS[i].startYear) index = i;
  }
  return { index, name: ERAS[index].name, blurb: ERAS[index].blurb };
}

export function crisisOf(sim: Simulation): CrisisState | undefined {
  return sim.crisis;
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

const clamp = (value: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, value));

const finiteOr = (value: number | undefined, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** Owned, undestroyed systems of one faction. */
function ownedStarsOf(sim: Simulation, factionId: number): Star[] {
  return sim.stars.filter((star) => !star.destroyed && star.owner === factionId);
}

/** System count per known faction id, ignoring destroyed worlds. */
function ownedCounts(sim: Simulation): Map<number, number> {
  const counts = new Map<number, number>();
  for (const faction of sim.factions) counts.set(faction.id, 0);
  for (const star of sim.stars) {
    if (star.destroyed) continue;
    const current = counts.get(star.owner);
    if (current !== undefined) counts.set(star.owner, current + 1);
  }
  return counts;
}

/** Largest empire by owned systems; ties keep the lower faction id. */
function largestFaction(
  sim: Simulation,
  counts: Map<number, number>,
): Faction | undefined {
  let best: Faction | undefined;
  let bestCount = 0;
  for (const faction of sim.factions) {
    const count = counts.get(faction.id) ?? 0;
    if (count > bestCount) {
      best = faction;
      bestCount = count;
    }
  }
  return best;
}

/** A faction's capital star, falling back to any system it still owns. */
function capitalStarOf(sim: Simulation, faction: Faction): Star | undefined {
  return (
    sim.stars.find((star) => star.id === faction.home && !star.destroyed) ??
    sim.stars.find((star) => !star.destroyed && star.owner === faction.id)
  );
}

function homeStarId(sim: Simulation, faction: Faction): string | undefined {
  return sim.stars.some((star) => star.id === faction.home)
    ? faction.home
    : undefined;
}

function factionAtWar(sim: Simulation, factionId: number): boolean {
  return sim.relations.some(
    (relation) =>
      relation.status === "war" &&
      (relation.factions[0] === factionId ||
        relation.factions[1] === factionId),
  );
}

/** The living ruler of a faction (defensive about the leaders module). */
function rulerOf(sim: Simulation, factionId: number): Leader | undefined {
  let fromModule: Leader | undefined;
  try {
    fromModule = leaderOf(sim, factionId, "ruler");
  } catch {
    fromModule = undefined;
  }
  if (
    fromModule &&
    fromModule.alive &&
    fromModule.role === "ruler" &&
    fromModule.factionId === factionId
  ) {
    return fromModule;
  }
  return sim.leaders?.find(
    (leader) =>
      leader.factionId === factionId &&
      leader.role === "ruler" &&
      leader.alive,
  );
}

// ---------------------------------------------------------------------------
// Era sync
// ---------------------------------------------------------------------------

function syncEra(sim: Simulation, api: SimApi): void {
  const era = eraOf(sim);
  const stored = Number.isFinite(sim.era)
    ? Math.max(0, Math.floor(sim.era))
    : era.index;
  if (era.index > stored) {
    sim.era = era.index;
    const largest = largestFaction(sim, ownedCounts(sim));
    const capital = largest ? capitalStarOf(sim, largest) : undefined;
    api.log(
      sim,
      "crisis",
      `The galaxy enters the ${era.name}. ${era.blurb}`,
      capital?.id,
    );
  } else if (stored !== sim.era || era.index < stored) {
    sim.era = era.index;
  }
}

// ---------------------------------------------------------------------------
// Mid-game seasons
// ---------------------------------------------------------------------------

type SeasonKind = "plague" | "succession" | "trade boom" | "war surge" | "golden age";

const SEASON_PICK_HASH = 0x5ea50;
const SEASON_ACTOR_HASH = 0x5ea51;

function reviewSeason(sim: Simulation, api: SimApi): void {
  if (
    !Number.isFinite(sim.nextSeasonYear) ||
    sim.year + 1e-8 < sim.nextSeasonYear
  )
    return;

  const counts = ownedCounts(sim);
  const isLiving = (faction: Faction) => (counts.get(faction.id) ?? 0) > 0;
  const plagueFactions = sim.factions.filter(
    (faction) => (counts.get(faction.id) ?? 0) >= 2,
  );
  const rulers: Array<{ faction: Faction; ruler: Leader }> = [];
  for (const faction of sim.factions) {
    if (!isLiving(faction)) continue;
    const ruler = rulerOf(sim, faction.id);
    if (ruler) rulers.push({ faction, ruler });
  }
  const boomFactions = sim.factions.filter(
    (faction) => faction.mods !== undefined && isLiving(faction),
  );
  let golden: Faction | undefined;
  let goldenCount = 0;
  for (const faction of sim.factions) {
    if (!faction.mods) continue;
    const count = counts.get(faction.id) ?? 0;
    if (count <= 0 || count <= goldenCount) continue;
    if (factionAtWar(sim, faction.id)) continue;
    golden = faction;
    goldenCount = count;
  }

  // Pool order is fixed so the hash pick is stable for a given galaxy state.
  const pool: SeasonKind[] = [];
  if (plagueFactions.length) pool.push("plague");
  if (rulers.length) pool.push("succession");
  if (boomFactions.length) pool.push("trade boom");
  pool.push("war surge");
  if (golden) pool.push("golden age");

  const picked =
    pool[hashInt(sim.seed, pool.length, sim.year, SEASON_PICK_HASH)] ??
    "war surge";
  const pickActorHash = (count: number) =>
    hashInt(sim.seed, count, sim.year, SEASON_ACTOR_HASH);

  let chosen: SeasonKind = picked;

  if (chosen === "plague" && plagueFactions.length) {
    const faction = plagueFactions[pickActorHash(plagueFactions.length)];
    const stars = ownedStarsOf(sim, faction.id);
    if (stars.length) {
      // Most populous owned system; ties keep the earlier star in galaxy order.
      let target = stars[0];
      let targetPop = finiteOr(target.population, 0);
      for (let i = 1; i < stars.length; i++) {
        const pop = finiteOr(stars[i].population, 0);
        if (pop > targetPop) {
          target = stars[i];
          targetPop = pop;
        }
      }
      target.population = Math.max(0, targetPop * 0.93);
      target.troops = Math.min(
        target.population,
        Math.max(0, finiteOr(target.troops, 0) * 0.95),
      );
      api.log(
        sim,
        "event",
        `A wasting fever sweeps ${faction.name}; ${target.name} buries its dead.`,
        target.id,
      );
    } else chosen = "war surge";
  } else if (chosen === "succession" && rulers.length) {
    const { faction, ruler } = rulers[pickActorHash(rulers.length)];
    ruler.stress = Math.min(100, Math.max(0, finiteOr(ruler.stress, 0) + 30));
    api.log(
      sim,
      "event",
      `A succession crisis grips ${faction.name} as rivals circle the throne of ${ruler.name}.`,
      homeStarId(sim, faction),
    );
  } else if (chosen === "trade boom" && boomFactions.length) {
    const faction = boomFactions[pickActorHash(boomFactions.length)];
    const mods = faction.mods;
    if (mods) {
      mods.mineOutput = Math.min(2, finiteOr(mods.mineOutput, 1) * 1.06);
      mods.growth = Math.min(2, finiteOr(mods.growth, 1) * 1.05);
      mods.expansion = Math.min(1.5, finiteOr(mods.expansion, 1) * 1.05);
      api.log(
        sim,
        "event",
        `A boom in ${faction.name}: workshops blaze and the ports overflow.`,
        homeStarId(sim, faction),
      );
    } else chosen = "war surge";
  } else if (chosen === "golden age" && golden?.mods) {
    golden.mods.growth = Math.min(
      2,
      finiteOr(golden.mods.growth, 1) * 1.08,
    );
    api.log(
      sim,
      "event",
      `A golden age dawns in ${golden.name}.`,
      homeStarId(sim, golden),
    );
  } else if (chosen !== "war surge") {
    chosen = "war surge";
  }

  if (chosen === "war surge") {
    for (const faction of sim.factions) {
      if (!isLiving(faction)) continue;
      // War fervour lifts public support for the fight (exhaustion is
      // 100 - warSupport, so higher support means a more willing empire).
      faction.warSupport = clamp(
        finiteOr(faction.warSupport, 60) + 8,
        5,
        95,
      );
      faction.militarization = clamp(
        finiteOr(faction.militarization, 0) + 0.05,
        0,
        1,
      );
    }
    api.log(sim, "event", "War fervour sweeps the galaxy; old grievances sharpen.");
  }

  // Fire at most one season per review; a lagging schedule is pulled forward
  // rather than firing a backlog.
  sim.nextSeasonYear =
    Math.max(finiteOr(sim.nextSeasonYear, sim.year), sim.year) + 120;
}

// ---------------------------------------------------------------------------
// Endgame crisis
// ---------------------------------------------------------------------------

const CRISIS_KINDS = [
  "The Hollow Tide",
  "The Iron Choir",
  "The Devouring Swarm",
] as const;

const CRISIS_KIND_HASH = 0xc7151;
const CRISIS_DESCRIPTION =
  "An ancient hunger from beyond the rim. It does not negotiate.";
const CRISIS_PORT_STOCK: Partial<Record<Resource, number>> = {
  metal: 5000,
  fuel: 2000,
  food: 3000,
};

const CRISIS_MODS = {
  mineOutput: 1.6,
  farmOutput: 1.5,
  growth: 1.8,
  shipStrength: 1.35,
  garrisonCap: 1.3,
  expansion: 1.5,
  aggression: 1.6,
  fortBuild: 1.2,
  fleetCap: 1.5,
};
const CRISIS_LEADER_MODS = {
  aggression: 1.2,
  garrisonCap: 1.2,
  shipStrength: 1.2,
};
const crisisIdentity = (): FactionIdentity => ({
  originId: "beyond-the-rim",
  origin: "Beyond the Rim",
  civics: ["Endless Hunger"],
  traits: ["Unknowable", "Relentless"],
  doctrine: "raider",
  techDeck: ["Void-Tech"],
});

const WARNING_LINES = [
  "Strange gravitic readings bloom at the galactic rim...",
  "Rim worlds fall silent. Fleets go missing.",
] as const;

const FACILITY_ORDER: FacilityKind[] = [
  "mine",
  "refinery",
  "farm",
  "port",
  "lab",
];

const FACILITY_BASE: Record<
  FacilityKind,
  {
    name: string;
    inventory: Partial<Cargo>;
    production: number;
    reserves?: number;
  }
> = {
  mine: {
    name: "Mantle extraction complex",
    inventory: { ore: 380 },
    production: 24,
    reserves: 120000,
  },
  refinery: {
    name: "Planetary foundry",
    inventory: { ore: 100, metal: 60, fuel: 30 },
    production: 14,
  },
  farm: {
    name: "Biosphere cultivators",
    inventory: { food: 480 },
    production: 22,
  },
  port: {
    name: "Orbital freight terminal",
    inventory: { metal: 1450, fuel: 650, food: 850 },
    production: 0,
  },
  lab: {
    name: "Applied sciences institute",
    inventory: { metal: 180, fuel: 85, food: 90, science: 120 },
    production: 2.8,
  },
};

/**
 * Give a freshly claimed crisis system the full facility set it needs to
 * function. Missing facilities are built mirroring the foundation's
 * developed template; every unit of stock they (or the topped-up port) hold
 * is booked to sim.ledger.produced so material totals stay balanced.
 */
function ensureCrisisFacilities(sim: Simulation, star: Star): void {
  if (!Array.isArray(star.facilities)) star.facilities = [];
  for (const kind of FACILITY_ORDER) {
    if (star.facilities.some((facility) => facility.kind === kind)) continue;
    const base = FACILITY_BASE[kind];
    const inventory = { ...emptyCargo(), ...base.inventory };
    const facility: Facility = {
      id: `${star.id}-${kind}`,
      kind,
      name: base.name,
      inventory,
      production: base.production,
      worldIndex: preferredWorld(star, kind),
      location: kind === "port" ? "orbit" : "surface",
    };
    if (base.reserves !== undefined) facility.reserves = base.reserves;
    star.facilities.push(facility);
    for (const resource of RESOURCES) {
      sim.ledger.produced[resource] += inventory[resource];
    }
  }
  const port = star.facilities.find((facility) => facility.kind === "port");
  if (port) {
    for (const resource of RESOURCES) {
      const target = CRISIS_PORT_STOCK[resource];
      if (target === undefined) continue;
      const have = finiteOr(port.inventory[resource], 0);
      if (have < target) {
        port.inventory[resource] = target;
        sim.ledger.produced[resource] += target - have;
      }
    }
  }
  star.stocks = getInventory(star);
  syncWorlds(star);
}

interface SpawnPick {
  star: Star;
  /** Set when no unclaimed world existed and the crisis took a rim system. */
  stolenFrom?: Faction;
}

function pickSpawnStar(
  sim: Simulation,
  counts: Map<number, number>,
): SpawnPick | undefined {
  const largest = largestFaction(sim, counts);
  const reference = largest ? capitalStarOf(sim, largest) : undefined;
  const distanceSq = (star: Star) =>
    reference
      ? (star.x - reference.x) * (star.x - reference.x) +
        (star.y - reference.y) * (star.y - reference.y)
      : 0;

  const farthest = (pool: Star[]): Star => {
    let best = pool[0];
    let bestDistance = distanceSq(best);
    for (let i = 1; i < pool.length; i++) {
      const distance = distanceSq(pool[i]);
      if (distance > bestDistance) {
        best = pool[i];
        bestDistance = distance;
      }
    }
    return best;
  };

  // Preferred: an unclaimed, undestroyed primary star at the galactic rim.
  const unclaimedPrimaries = sim.stars.filter(
    (star) =>
      !star.destroyed &&
      star.owner < 0 &&
      !star.id.startsWith("survey-"),
  );
  if (unclaimedPrimaries.length) return { star: farthest(unclaimedPrimaries) };

  // No unclaimed primary world left: tear a non-capital rim system from the
  // smallest empire that still owns at least two systems. A one-system empire
  // is never stripped of its last world.
  let weakest: Faction | undefined;
  let weakestCount = Infinity;
  for (const faction of sim.factions) {
    const count = counts.get(faction.id) ?? 0;
    if (count >= 2 && count < weakestCount) {
      weakest = faction;
      weakestCount = count;
    }
  }
  if (weakest) {
    const owned = ownedStarsOf(sim, weakest.id);
    const nonHome = owned.filter((star) => star.id !== weakest.home);
    const preferred = nonHome.length ? nonHome : owned;
    const unbesieged = preferred.filter((star) => !star.invasion);
    const pool = unbesieged.length ? unbesieged : preferred;
    if (pool.length) return { star: farthest(pool), stolenFrom: weakest };
  }

  // Survey entries are used only when nothing else exists at all.
  const surveyStars = sim.stars.filter(
    (star) => !star.destroyed && star.owner < 0 && star.id.startsWith("survey-"),
  );
  if (surveyStars.length) return { star: farthest(surveyStars) };

  return undefined;
}

function spawnCrisis(sim: Simulation, api: SimApi, crisis: CrisisState): void {
  const counts = ownedCounts(sim);
  const pick = pickSpawnStar(sim, counts);
  if (!pick) return;
  const { star, stolenFrom } = pick;
  const kind = crisis.kind;
  const faction = api.foundFaction(sim, star, {
    kind: "crisis",
    name: kind,
    description: CRISIS_DESCRIPTION,
    drive: 160,
    color: "#c0392b",
    lineage: "alien",
    disposition: "Militarist",
  });

  // Identity/leader initialization ran inside foundFaction; override with the
  // crisis profile so the endgame threat is consistent.
  faction.identity = crisisIdentity();
  faction.mods = { ...CRISIS_MODS };
  faction.leaderMods = { ...CRISIS_LEADER_MODS };
  faction.militarization = 1;
  faction.warSupport = 95;

  const population = Math.max(finiteOr(star.population, 0), 400);
  star.population = population;
  star.troops = Math.max(
    finiteOr(star.troops, 0),
    Math.min(400, population * 0.5),
  );
  star.warships = Math.max(finiteOr(star.warships, 0), 8);
  star.fleetHealth = Math.max(finiteOr(star.fleetHealth, 0), 800);
  star.defense = Math.max(finiteOr(star.defense, 0), 200);
  star.fortifications = Math.max(finiteOr(star.fortifications, 0), 100);
  delete star.occupation;
  if (stolenFrom) {
    // A stolen world drops any siege in progress; its landed supplies leave
    // the material ledger the same way a consumed invasion does.
    if (star.invasion) {
      for (const resource of RESOURCES) {
        sim.ledger.consumed[resource] += finiteOr(
          star.invasion.supplies?.[resource],
          0,
        );
      }
      delete star.invasion;
    }
  }
  ensureCrisisFacilities(sim, star);

  sim.crisis = {
    factionId: faction.id,
    kind,
    startedYear: sim.year,
    warned: 3,
    active: true,
  };
  onCrisisSpawned(sim, faction, kind);

  // foundation's foundCivilization already logged the normal spawn headline
  // ("<kind> emerged from the dark at <star>."). Only the theft path adds a
  // distinct line, and exactly one of it.
  if (stolenFrom) {
    api.log(
      sim,
      "crisis",
      `${kind} erupts from ${star.name}, tearing the world from ${stolenFrom.name}.`,
      star.id,
      "settlement",
    );
  }

  // Total war: every other empire that still holds a world is at war at once.
  for (const other of sim.factions) {
    if (other.id === faction.id) continue;
    if (!ownedStarsOf(sim, other.id).length) continue;
    const relation = api.relationFor(sim, faction.id, other.id);
    if (!relation || relation.status === "war") continue;
    api.changeRelation(
      sim,
      relation,
      "war",
      `${kind} declares war on ${other.name}.`,
      star.id,
    );
  }
}

function reviewEndgame(sim: Simulation, api: SimApi): void {
  // The three-power hyperlane galaxy has no endgame crisis faction: its
  // roster is permanently the Terran Union, Cogitum and the Great Hive.
  if (sim.galaxy === "chain") return;
  const counts = ownedCounts(sim);
  let crisis = sim.crisis;

  if (!crisis) {
    const totalOwned = [...counts.values()].reduce((sum, n) => sum + n, 0);
    const largest = largestFaction(sim, counts);
    const largestCount = largest ? counts.get(largest.id) ?? 0 : 0;
    // Maturity guard: an infant galaxy where one empire happens to hold the
    // first three colonies is not a dominant hegemony yet.
    const dominant =
      sim.year >= 2600 &&
      totalOwned >= 8 &&
      largestCount >= 3 &&
      totalOwned > 0 &&
      largestCount / totalOwned >= 0.3;
    const timeUp = sim.year >= 3000;
    if (!dominant && !timeUp) return;
    const kind =
      CRISIS_KINDS[hashInt(sim.seed, CRISIS_KINDS.length, sim.year, CRISIS_KIND_HASH)];
    crisis = {
      factionId: -1,
      kind,
      startedYear: sim.year,
      warned: 0,
      active: false,
    };
    sim.crisis = crisis;
  }

  if (!crisis.active) {
    // A finished record of a defeated crisis stays in the save for the almanac.
    if (crisis.defeatedYear !== undefined) return;
    const warned = Math.max(0, Math.floor(finiteOr(crisis.warned, 0)));
    if (warned < 3) {
      const next = warned + 1;
      crisis.warned = next;
      const line =
        next === 1
          ? WARNING_LINES[0]
          : next === 2
            ? WARNING_LINES[1]
            : `${crisis.kind} is coming.`;
      api.log(sim, "crisis", line);
    } else if (crisis.warned !== 3) {
      crisis.warned = 3;
    }
    // Once the final warning has been spoken, every review retries the spawn
    // silently until a valid world exists — the warning line never repeats.
    if (crisis.warned >= 3) spawnCrisis(sim, api, crisis);
    return;
  }

  // Active crisis: it survives as long as it holds at least one world.
  const faction = sim.factions[crisis.factionId];
  const held = faction ? ownedStarsOf(sim, faction.id) : [];
  if (!faction || held.length === 0) {
    crisis.active = false;
    crisis.defeatedYear = sim.year;
    api.log(
      sim,
      "crisis",
      `${faction?.name ?? crisis.kind} has been broken; the galaxy endures.`,
    );
    onCrisisDefeated(sim);
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function reviewCrisis(sim: Simulation, api: SimApi): void {
  syncEra(sim, api);
  reviewSeason(sim, api);
  reviewEndgame(sim, api);
}
