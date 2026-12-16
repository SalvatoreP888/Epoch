/**
 * War upkeep and ground combat.
 *
 * Troops are a labeled subset of `Star.population` in the same units
 * (1.0 = 1,000,000 people): raising a garrison only relabels people,
 * while supply and battle losses remove people from both counts.
 * Orbital `defense` points are built works: they only change when
 * metal is actually spent from the port stockpile (or destroyed in an
 * orbital battle, then rebuilt only by spending metal again).
 *
 * Ground combat is fully deterministic. The one seeded draw in this
 * module is the attacker roll inside `resolveOrbitalBattle`, which runs
 * only during arrival processing in a tick step, so chunked ticks and
 * whole ticks produce identical outcomes.
 */
import type {
  Cargo,
  Faction,
  Resource,
  Ship,
  Simulation,
  Star,
  ActionResult,
  Facility,
  TerranTechFlags,
} from "./sim";
import { LIGHT_YEARS_PER_UNIT } from "./galacticSpace";
import {
  buildRelationIndex,
  dispositionMilitarizationFloor,
  relationFor,
  relationPairKey,
} from "./diplomacy";
import { onOrbitalBattle } from "./story";
import { onLeaderBattle } from "./leaders";
import type { OrbitalBattleSummary } from "./simApi";

// The launch itself lives in sim.ts beside launchVessel; re-exported here so
// war callers (planner, tests) need only this module for troop movement.
// The two-year war planner/review lives in sim.ts beside autonomy, for the
// same reason, and is re-exported here as the single war-facing entry point.
export { dispatchTroops, reviewWar } from "./sim";

/**
 * Yearly upkeep per 1.0 population-units of stationed troops, in kt.
 *
 * Calibration against existing production: a farm yields roughly
 * 10-22 food/yr, a refinery roughly 3-6 metal/yr (and ~1-3 fuel/yr),
 * and an orbital port starts with 350-850 food. A 100k garrison (0.1)
 * therefore eats 0.5 food/yr, 0.5 fuel/yr and 2 metal/yr: real logistics
 * pressure, but a stocked port (350 food, 250 fuel, 500 metal) feeds it
 * for well over a century before imports — and a farm surplus at
 * carrying-capacity saturation (sim.ts, Task 9) can sustain it outright.
 * Task 8 cut upkeep from 100 food / 25 fuel / 50 metal per year to
 * 20 / 10 / 20, which still starved garrisons once civilian food demand
 * reached farm output; Task 9 cuts food/fuel again to 5 / 5 (metal stays 20).
 */
export const TROOP_FOOD_PER_YEAR = 5;
export const TROOP_FUEL_PER_YEAR = 5;
export const TROOP_METAL_PER_YEAR = 20;

/** Fraction of a completely unsupplied garrison lost per year, scaled by the supply shortfall. */
export const STARVED_TROOP_ATTRITION_PER_YEAR = 0.25;

export const TROOP_SUPPLY_PER_YEAR: Record<"food" | "fuel" | "metal", number> = {
  food: TROOP_FOOD_PER_YEAR,
  fuel: TROOP_FUEL_PER_YEAR,
  metal: TROOP_METAL_PER_YEAR,
};
const TROOP_SUPPLY_RESOURCES = ["food", "fuel", "metal"] as const;
const TROOP_MOBILIZATION_RESOURCES = ["food", "fuel"] as const;
const ALL_CARGO_RESOURCES = ["ore", "metal", "fuel", "food", "science"] as const;

/** Metal (kt) that must be spent from the port per orbital-defence point repaired/built. */
export const DEFENSE_METAL_PER_POINT = 2;
/** Maximum orbital-defence points one world can repair/build per year. */
export const DEFENSE_REPAIR_PER_YEAR = 5;

/**
 * Task 11 constants. The colony metal floor (220 kt, the metal a colony
 * ship carries) is the reserve fleet repair and fortification building
 * never spend below. Fleet repair costs 1 kt per health point, up to
 * `FLEET_REPAIR_PER_YEAR` points/yr. Ground fortifications cap at 200
 * points, build at `FORTIFICATION_BUILD_PER_YEAR` points/yr for
 * `DEFENSE_METAL_PER_POINT` kt each, multiply defender effectiveness by
 * `(1 + fortifications / FORTIFICATION_CAP)`, and erode under siege by
 * `FORTIFICATION_SIEGE_DAMAGE_PER_INVADER_YEAR` points per pre-battle
 * invader troop-unit per year. Harsh terrain adds
 * `(1 - habitability) * TERRAIN_DEFENDER_BONUS` to the defender
 * multiplier, multiplicatively with the fortification factor.
 */
export const COLONY_METAL_FLOOR = 220;
export const FLEET_REPAIR_PER_YEAR = 20;
export const FORTIFICATION_CAP = 200;
export const FORTIFICATION_BUILD_PER_YEAR = 5;
export const TERRAIN_DEFENDER_BONUS = 0.5;
export const FORTIFICATION_SIEGE_DAMAGE_PER_INVADER_YEAR = 0.5;
/** Survivor-damage scale for a surviving orbital attacker (health points at even odds). */
export const ORBITAL_SURVIVOR_DAMAGE_MAX = 60;
/** A surviving attacker always keeps at least this much hull health. */
export const ORBITAL_SURVIVOR_MIN_HEALTH = 5;

/** Metal (kt) spent from the port stockpile to build one stationed warship hull. */
export const WARSHIP_METAL_COST = 190;
/** Fuel (kt) spent from the port stockpile to build one stationed warship hull. */
export const WARSHIP_FUEL_COST = 90;
/** Metal (kt) scavenged per destroyed warship hull: 40% of build metal (76 kt at 190). */
export const SALVAGE_METAL_PER_HULL = WARSHIP_METAL_COST * 0.4;
/** Fraction of a dead troop's equipment metal (kt) recovered as salvage. */
export const SALVAGE_EQUIPMENT_FRACTION = 0.25;
/** Salvage pool (kt) a port recovers into stock per year at its star. */
export const SALVAGE_RECOVERY_PER_YEAR = 20;
/** Strength contributed by one hull in an orbital battle, before the tech factor. */
export const ORBITAL_HULL_STRENGTH = 100;
/**
 * A troop transport may not land at an enemy world while its defender
 * strength is above this: any stationed hulls, or more than this many
 * orbital-defence points, turn the transport back toward home.
 */
export const ORBITAL_BLOCKADE_THRESHOLD = 10;

/** Ground-battle loss rates: troops lost per opposing troop-unit per year (deterministic). */
export const GROUND_INVADER_LOSS_PER_DEFENDER_YEAR = 0.3;
export const GROUND_DEFENDER_LOSS_PER_INVADER_YEAR = 0.2;
/** Civilian deaths as a fraction of total military deaths in a ground battle. */
export const GROUND_COLLATERAL_FRACTION = 0.25;

/**
 * One troop transport carries at most this many troops, in population units
 * (0.1 = 100,000 embarked soldiers, plus a 0.0004 crew that is not counted here).
 */
export const TROOP_TRANSPORT_CAPACITY = 0.1;
/** Extra food fraction loaded beyond the exact en-route need, for delays. */
export const TROOP_TRANSPORT_FOOD_BUFFER_FRACTION = 0.25;
/** One-off equipment metal (kt) loaded per 1.0 troop-units embarked. */
export const TROOP_TRANSPORT_METAL_PER_TROOP = 500;
/** Hull fuel (kt) loaded for any troop-transport voyage, before distance fuel. */
export const TROOP_TRANSPORT_BASE_FUEL = 40;
/** Hull fuel (kt) loaded per voyage year. */
export const TROOP_TRANSPORT_FUEL_PER_YEAR = 5;

// --- Task 4: mobilization, supply convoys, endless-war evolution ---

/** War planner cadence: reviewWar runs this often inside the tick loop, independent of the 12-year autonomy review. */
export const WAR_REVIEW_INTERVAL_YEARS = 2;
/** Equipment metal (kt) spent from the port per 1.0 troop-units raised by the planner (in addition to yearly upkeep). Task 2 scale-up: 100 (was 200). */
export const TROOP_EQUIPMENT_METAL_PER_UNIT = 100;
/** Civilians (population units) always left behind when raising troops: a settlement is never fully emptied into its garrison. */
export const TROOP_CIVILIAN_RESERVE = 0.01;
/**
 * Years of upkeep the port stockpile must cover — for the existing garrison
 * and for any troops being raised — before the planner raises more (15 years
 * since the Task 2 scale-up; was 50). At this shorter horizon a garrison
 * topped up to the bare supply limit burns roughly 1/15 of its stocks per
 * year in upkeep, so the planner additionally holds ports to the
 * colony-floor guard (`reserveFlooredAdditionalTroops`); ports under active
 * invasion are exempt so defence equipping is never floor-blocked.
 */
export const MOBILIZATION_SUPPLY_HORIZON_YEARS = 15;
/** Garrison cap as a population fraction in peace (Galaxy-depth Task 2: 4%, was 2%). */
export const MOBILIZATION_PEACE_FRACTION = 0.04;
/** Garrison cap fraction at war for a faction with zero militarization (Galaxy-depth Task 2: 5%, was 3%). */
export const MOBILIZATION_WAR_BASE_FRACTION = 0.05;
/** Hard garrison cap fraction at war, reached at militarization 1 (Galaxy-depth Task 2: 20%, was 12%; war fraction is BASE + mil*(MAX-BASE), so 5%+mil*15%). */
export const MOBILIZATION_MAX_FRACTION = 0.2;
/** Neighbourhood size used to decide whether a system is on a frontier. */
export const FRONTIER_NEIGHBOUR_COUNT = 5;
/** Port metal (kt) kept in reserve above a warship hull's cost before the planner builds another hull. */
export const WARSHIP_BUILD_METAL_RESERVE = 300;
/** Port fuel (kt) kept in reserve above a warship hull's cost before the planner builds another hull. */
export const WARSHIP_BUILD_FUEL_RESERVE = 150;
/** Stationed-hull ceiling the planner builds toward at one threatened port. */
export const STATIONED_WARSHIP_CAP = 3;
/** Warship escorts dispatched from the staging port ahead of one invasion wave group. */
export const ESCORT_WARSHIPS_PER_INVASION = 2;
/**
 * Hard ceiling on escorts sized for one invasion target (Task 10). Late-game
 * targets hold up to STATIONED_WARSHIP_CAP hulls plus hundreds of defence
 * points, so the old flat pair could never suppress the blockade; sizing now
 * scales with the defender's strength but stops here so one wave cannot
 * strip a whole navy.
 */
export const MAX_ESCORTS_PER_INVASION = 12;
/** Troop transports launched per invasion target per war review. */
export const MAX_TROOP_TRANSPORT_WAVES_PER_REVIEW = 3;
/** Fraction of a staging port's current garrison that stays home as its defence reserve (fallback when no garrison cap is supplied). */
export const HOME_DEFENCE_RESERVE_FRACTION = 0.5;
/**
 * Fraction of a staging port's garrison CAP kept home as its defence reserve
 * when the planner supplies the cap (Galaxy-depth Task 2: 25% of cap, instead
 * of half the current garrison — a port raised only to its sustainable level
 * can still embark above this smaller reserve).
 */
export const HOME_DEFENCE_CAP_RESERVE_FRACTION = 0.25;
/** Absolute floor (population units) for the troops left defending a staging port. */
export const MIN_HOME_DEFENCE_RESERVE = 0.01;
/**
 * Population floor for an invasion staging port: the planner never embarks a
 * settlement below this population (plus crossing crew per wave). Galaxy-depth
 * Task 2 lowered it 2.01 -> 0.21 so small late-game colonies can still
 * contribute invasion lift instead of being locked out entirely; the home
 * defence reserve above still guards every staging port.
 */
export const MIN_STAGING_POPULATION = 0.21;
/** Own ports gathered for one invasion target per war review (nearest first, star id tie-break); only the nearest also sends escorts. */
export const MAX_INVASION_ORIGINS = 3;
/** Port food (kt) kept in reserve above a freighter's load before the planner sends it as a supply convoy. */
export const SUPPLY_ORIGIN_FOOD_RESERVE = 100;
/** Port fuel (kt) kept in reserve above a freighter's load before the planner sends it as a supply convoy. */
export const SUPPLY_ORIGIN_FUEL_RESERVE = 60;
/** Port metal (kt) kept in reserve above a freighter's load before the planner sends it as a supply convoy. */
export const SUPPLY_ORIGIN_METAL_RESERVE = 150;
/** A front port below this food stock (kt) is considered needy and queued for a supply convoy. */
export const FRONT_PORT_FOOD_TARGET = 200;
/** A front port below this fuel stock (kt) is considered needy and queued for a supply convoy. */
export const FRONT_PORT_FUEL_TARGET = 100;
/** A front port below this metal stock (kt) is considered needy and queued for a supply convoy. */
export const FRONT_PORT_METAL_TARGET = 200;
/** Own-front supply convoys sent per faction per war review. */
export const SUPPLY_CONVOYS_PER_REVIEW = 2;
/** Years of invasion upkeep a beachhead's supplies must cover before the planner resupplies it. */
export const BEACHHEAD_SUPPLY_HORIZON_YEARS = 4;
/** Grievance added to the victim's relation when one of its worlds is captured. */
export const GRIEVANCE_PER_CAPTURE = 30;
/** Grievance shed per war review during a quiet truce/accord (never during war or rivalry). */
export const GRIEVANCE_DECAY_PER_REVIEW = 1;
/** Length of an exhaustion armistice. There is no timer/battle-count truce; wars otherwise persist. */
export const EXHAUSTION_TRUCE_YEARS = 12;
/** Consecutive war reviews with a side unable to field forces required before an exhaustion armistice. */
export const EXHAUSTION_REVIEWS_REQUIRED = 3;
/**
 * Consecutive war reviews (2y each, so 100 years) with no new orbital battle
 * and no capture attributed to the pair required before a stalemate armistice
 * ends their war. Ground battles deliberately do not reset this counter —
 * only the orbital-battle count (relation.battles) and captures do.
 */
export const STALEMATE_QUIET_REVIEWS_REQUIRED = 50;
/**
 * Troop strength (population units) below which a faction counts as having
 * near-zero fieldable force, absent ships or a rebuild path. Also the
 * minimum force a port must be able to (re)equip — supplies and civilians
 * above the reserve considered jointly — for its rebuild path to count.
 */
export const FIELDABLE_MIN_TROOPS = 0.01;
/** Reignition score (grievance + weighted pressure + weighted militarization) that restarts a truce/accord/rivalry into war. */
export const REIGNITION_SCORE_THRESHOLD = 110;
/** Score points per point of border pressure when reignition is judged. */
export const REIGNITION_PRESSURE_WEIGHT = 4;
/** Score points per unit of militarization (0..1) of the would-be aggressor when reignition is judged. */
export const REIGNITION_MILITARIZATION_WEIGHT = 20;
/** Militarization gained by both belligerents per resolved orbital battle. */
export const MILITARIZATION_PER_ORBITAL_BATTLE = 0.02;
/** Militarization gained by both belligerents per year of active ground battle. */
export const MILITARIZATION_PER_GROUND_BATTLE_YEAR = 0.05;
/** Militarization gained by both sides involved in a capture. */
export const MILITARIZATION_PER_CAPTURE = 0.08;
/** Militarization shed per war review in genuine peace, down to the disposition floor. */
export const MILITARIZATION_DECAY_PER_REVIEW = 0.02;
/** Border pressure gained per war review by adjacent empires in accord, rivalry or truce: living on a shared frontier grinds, even without a formal incident. */
export const BORDER_PRESSURE_PER_REVIEW = 1;
/** Grievance at or above which the rivalry-to-war pressure threshold eases by one point. */
export const RIVALRY_GRIEVANCE_EASE_THRESHOLD = 25;
/** Militarization at or above which the rivalry-to-war pressure threshold eases by one point. */
export const RIVALRY_MILITARIZATION_EASE_THRESHOLD = 0.6;

/**
 * Cargo a troop transport must load at its origin port: food for the whole
 * voyage (plus buffer, since embarked troops eat from the hold in transit),
 * equipment metal scaled to the embarked force, and hull fuel scaled to the
 * voyage length. Computed from the voyage years before anything is launched,
 * so an understocked port refuses the launch instead of stranding troops.
 */
export function troopTransportCargo(troops: number, years: number): Cargo {
  const embarked = Math.max(0, finiteOrZero(troops));
  const voyage = Math.max(0, finiteOrZero(years));
  return {
    ore: 0,
    metal: Math.ceil(embarked * TROOP_TRANSPORT_METAL_PER_TROOP),
    fuel: Math.ceil(
      TROOP_TRANSPORT_BASE_FUEL + TROOP_TRANSPORT_FUEL_PER_YEAR * voyage,
    ),
    food: Math.ceil(
      embarked *
        TROOP_FOOD_PER_YEAR *
        voyage *
        (1 + TROOP_TRANSPORT_FOOD_BUFFER_FRACTION),
    ),
    science: 0,
  };
}

const finiteOrZero = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/**
 * Draw up to `amount` of one resource, recording it in the simulation
 * ledger exactly like the material helpers in sim.ts, so cargo
 * conservation (initial + produced - consumed = in the world) holds.
 */
function consumeFrom(
  sim: Simulation,
  from: Cargo,
  resource: Resource,
  amount: number,
): number {
  const available = Math.max(0, finiteOrZero(from[resource]));
  const taken = Math.min(available, Math.max(0, finiteOrZero(amount)));
  from[resource] = available - taken;
  sim.ledger.consumed[resource] += taken;
  return taken;
}

/**
 * Add scavenged metal to a star's salvage pool, un-consuming exactly the
 * added amount: the pooled metal was already recorded as consumed when
 * the hull/equipment was built, so recovery re-enters the world totals
 * through the pool without new production. The amount is deliberately
 * not clamped to `ledger.consumed` — conservation is the identity
 * (pool counted in totals, consumed lowered by the same amount), and
 * recovery can never exceed 40%/25% of what the casualties embodied.
 */
function addSalvage(sim: Simulation, star: Star, amount: number): number {
  const added = Math.max(0, finiteOrZero(amount));
  if (added === 0) return 0;
  star.salvageMetal =
    (Number.isFinite(star.salvageMetal) ? Math.max(0, star.salvageMetal) : 0) + added;
  sim.ledger.consumed.metal -= added;
  return added;
}

/**
 * Read-only sanitized garrison count: troops clamped inside population,
 * non-finite values read as zero. This is the one clamp shared by galaxy
 * stats and the inspector, so displayed garrisons never exceed the people
 * on the world. (Unlike `clampGarrison`, this records no losses.)
 */
export function clampedGarrisonTroops(star: Star): number {
  if (!star) return 0;
  const population = Math.max(0, finiteOrZero(star.population));
  return Math.min(population, Math.max(0, finiteOrZero(star.troops)));
}

/** Keep the troops subset inside population; excess (missing) soldiers are recorded as lost. */
function clampGarrison(sim: Simulation, star: Star): void {
  const population = Math.max(0, finiteOrZero(star.population));
  let troops = Math.max(0, finiteOrZero(star.troops));
  if (troops > population) {
    sim.troopsLost += troops - population;
    troops = population;
  }
  star.troops = troops;
}

/**
 * Raise `amount` more stationed troops by relabeling civilians.
 * Total population never changes. Raises as many as the remaining
 * civilian population allows; fails when nobody can be raised.
 */
export function raiseTroops(
  sim: Simulation,
  star: Star,
  amount: number,
): ActionResult {
  void sim;
  if (!star || star.destroyed)
    return { ok: false, message: "This system cannot raise troops." };
  if (star.owner < 0)
    return { ok: false, message: "An unclaimed system has no one to raise." };
  if (!Number.isFinite(amount) || amount <= 0)
    return { ok: false, message: "Choose a positive number of troops to raise." };
  const population = Math.max(0, finiteOrZero(star.population));
  const current = Math.min(population, Math.max(0, finiteOrZero(star.troops)));
  const available = population - current;
  if (available <= 0)
    return {
      ok: false,
      message: `${star.name} has no remaining civilians to raise as troops.`,
    };
  const raised = Math.min(amount, available);
  star.troops = current + raised;
  return {
    ok: true,
    message: `Raised ${raised} troops in ${star.name} (${star.troops} stationed of ${population} population).`,
  };
}

/** Sanitized militarization of a faction: finite values clamp to [0,1]; missing values fall back to the disposition floor. */
export function factionMilitarization(sim: Simulation, factionId: number): number {
  const faction = sim.factions[factionId];
  if (!faction) return 0;
  const value = faction.militarization;
  return Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : dispositionMilitarizationFloor(faction.disposition);
}

/** Ratchet a faction's militarization by `amount` (clamped to [0,1]); the grimdark ratchet has no reverse gear in wartime. */
export function addMilitarization(sim: Simulation, factionId: number, amount: number): void {
  const faction = sim.factions[factionId];
  if (!faction || !Number.isFinite(amount)) return;
  faction.militarization = Math.min(
    1,
    Math.max(0, factionMilitarization(sim, factionId) + amount),
  );
}

/**
 * Single-pass top-k nearest systems among `candidates` to `star`, nearest
 * first (ties broken by system id for determinism). Distance is computed
 * exactly as the old full sort did (hypot, scaled), so tie behaviour is
 * bit-identical; only the current top-k (and its worst entry) is retained
 * — no full-map/sort copy of every candidate.
 */
function nearestAmong(
  candidates: Iterable<Star>,
  star: Star,
  count: number,
  accept: (other: Star) => boolean,
): Star[] {
  const wanted = Math.floor(count);
  if (wanted <= 0) return [];
  const best: Array<{ other: Star; distance: number }> = [];
  let worstIndex = -1;
  const compare = (
    a: { other: Star; distance: number },
    b: { other: Star; distance: number },
  ) => a.distance - b.distance || a.other.id.localeCompare(b.other.id);
  const refreshWorst = () => {
    worstIndex = -1;
    for (let i = 0; i < best.length; i++)
      if (worstIndex < 0 || compare(best[i], best[worstIndex]) > 0) worstIndex = i;
  };
  for (const other of candidates) {
    if (other.id === star.id || !accept(other)) continue;
    const entry = {
      other,
      distance: Math.hypot(other.x - star.x, other.y - star.y) * LIGHT_YEARS_PER_UNIT,
    };
    if (best.length < wanted) {
      best.push(entry);
      if (worstIndex < 0 || compare(entry, best[worstIndex]) > 0) worstIndex = best.length - 1;
    } else if (compare(entry, best[worstIndex]) < 0) {
      best[worstIndex] = entry;
      refreshWorst();
    }
  }
  return best.sort(compare).map(({ other }) => other);
}

/**
 * Nearest other systems to `star` by distance, nearest first (ties broken by
 * system id for determinism). Destroyed systems are excluded. This is the
 * one border/frontier helper shared by the war planner and the visuals.
 *
 * Candidate restriction note: frontier/war-cap callers below intentionally
 * keep this all-undestroyed neighbourhood. Restricting them to owned
 * systems would NOT be semantics-preserving — unclaimed systems currently
 * crowd the nearest-K list, and removing that crowd-out would flag more
 * stars as frontier/belligerent-adjacent. They gain only the single-pass
 * top-k above. `frontlinePairs` is the caller that restricts candidates
 * (to owned systems), where survey materialization must not matter.
 */
interface NeighbourCache {
  signatureA: number;
  signatureB: number;
  byStar: Map<Star, Map<number, Star[]>>;
}

/**
 * Persistent per-Simulation neighbour cache. The validation signature hashes
 * stars.length, every star's destroyed flag, id characters and exact x/y bits
 * (numeric only, no signature strings) in array order, so direct test or sim
 * mutations to positions/destruction/membership invalidate the cache. Results
 * are still produced only by `nearestAmong`, keeping its distance and id
 * tie-break semantics exactly.
 */
const neighbourCaches = new WeakMap<Simulation, NeighbourCache>();
const neighbourSignatureFloat = new Float64Array(1);
const neighbourSignatureBits = new Uint32Array(neighbourSignatureFloat.buffer);
let neighbourSignatureA = 0;
let neighbourSignatureB = 0;

function computeNeighbourSignature(sim: Simulation): void {
  const stars = sim.stars;
  let h1 = 0x811c9dc5 | 0;
  let h2 = 0x9e3779b9 | 0;
  h1 = Math.imul(h1 ^ stars.length, 16777619);
  h2 = Math.imul(h2 ^ stars.length, 2246822519);
  const f64 = neighbourSignatureFloat;
  const u32 = neighbourSignatureBits;
  for (let i = 0; i < stars.length; i++) {
    const star = stars[i];
    const destroyed = star.destroyed ? 0x85ebca6b : 0x27d4eb2f;
    h1 = Math.imul(h1 ^ destroyed, 16777619);
    h2 = Math.imul(h2 ^ destroyed, 2246822519);
    f64[0] = star.x;
    h1 = Math.imul(h1 ^ u32[0], 16777619);
    h2 = Math.imul(h2 ^ u32[0], 2246822519);
    h1 = Math.imul(h1 ^ u32[1], 16777619);
    h2 = Math.imul(h2 ^ u32[1], 2246822519);
    f64[0] = star.y;
    h1 = Math.imul(h1 ^ u32[0], 16777619);
    h2 = Math.imul(h2 ^ u32[0], 2246822519);
    h1 = Math.imul(h1 ^ u32[1], 16777619);
    h2 = Math.imul(h2 ^ u32[1], 2246822519);
    const id = star.id;
    h1 = Math.imul(h1 ^ id.length, 16777619);
    h2 = Math.imul(h2 ^ id.length, 2246822519);
    for (let k = 0; k < id.length; k++) {
      const code = id.charCodeAt(k);
      h1 = Math.imul(h1 ^ code, 16777619);
      h2 = Math.imul(h2 ^ code, 2246822519);
    }
  }
  neighbourSignatureA = h1;
  neighbourSignatureB = h2;
}

function validatedNeighbourCache(sim: Simulation): NeighbourCache {
  let cache = neighbourCaches.get(sim);
  if (!cache) {
    cache = {
      signatureA: Number.NaN,
      signatureB: Number.NaN,
      byStar: new Map(),
    };
    neighbourCaches.set(sim, cache);
  }
  computeNeighbourSignature(sim);
  if (
    cache.signatureA !== neighbourSignatureA
    || cache.signatureB !== neighbourSignatureB
  ) {
    cache.signatureA = neighbourSignatureA;
    cache.signatureB = neighbourSignatureB;
    cache.byStar.clear();
  }
  return cache;
}

function cachedNearestNeighbourSystems(
  sim: Simulation,
  star: Star,
  wanted: number,
  cache: NeighbourCache,
): Star[] {
  let counts = cache.byStar.get(star);
  let list = counts?.get(wanted);
  if (!list) {
    list = nearestAmong(sim.stars, star, wanted, (other) => !other.destroyed);
    if (counts) counts.set(wanted, list);
    else {
      counts = new Map();
      counts.set(wanted, list);
      cache.byStar.set(star, counts);
    }
  }
  return list;
}

export function nearestNeighbourSystems(sim: Simulation, star: Star, count: number): Star[] {
  if (!star || !Number.isFinite(count)) return [];
  const wanted = Math.floor(count);
  if (wanted <= 0) return [];
  const cache = validatedNeighbourCache(sim);
  return cachedNearestNeighbourSystems(sim, star, wanted, cache).slice();
}

/**
 * Batched form of `nearestNeighbourSystems`: validates the shared cache once
 * for the whole review, then serves/builds each star's list from the same
 * cache. Values are identical to individual calls.
 */
export function nearestNeighbourSystemsMany(
  sim: Simulation,
  stars: readonly Star[],
  count: number,
): Map<Star, Star[]> {
  const result = new Map<Star, Star[]>();
  if (!Number.isFinite(count)) return result;
  const wanted = Math.floor(count);
  if (wanted <= 0) return result;
  const cache = validatedNeighbourCache(sim);
  for (const star of stars)
    result.set(star, cachedNearestNeighbourSystems(sim, star, wanted, cache).slice());
  return result;
}

/** Neighbourhood size scanned for frontlines (each end must list the other, or be listed by it, within this many nearest systems). */
export const FRONTLINE_NEIGHBOUR_COUNT = 6;

/**
 * Frontline segments for the atlas: unordered pairs of distinct-owner,
 * undestroyed, owned systems whose factions are at war and which sit in
 * each other's nearest neighbourhood. A pair qualifies when either end
 * lists the other among its `FRONTLINE_NEIGHBOUR_COUNT` nearest systems
 * (neighbours are usually mutual; the either-direction rule keeps fronts
 * readable at the ragged edges of a border). Pairs are deduped and
 * returned in a stable id order.
 *
 * The neighbourhood here is among owned, undestroyed systems only: the
 * owned list is built once and scanned per owned star, so materializing
 * tens of thousands of unowned survey stars can neither crowd a front out
 * of the nearest-K list nor slow this per-frame helper. The pair
 * definition itself (distinct owners, at war, undestroyed, either-end
 * nearest) is unchanged.
 */
export function frontlinePairs(sim: Simulation): Array<[Star, Star]> {
  const pairs = new Map<string, [Star, Star]>();
  const owned = sim.stars.filter((star) => !star.destroyed && star.owner >= 0);
  // Ephemeral war-pair index for this call (no relation statuses change here).
  const warPairs = buildRelationIndex(sim.relations, sim.factions.length).warPairs;
  for (const star of owned) {
    for (const other of nearestAmong(owned, star, FRONTLINE_NEIGHBOUR_COUNT, () => true)) {
      if (other.owner === star.owner) continue;
      if (!warPairs.has(relationPairKey(star.owner, other.owner))) continue;
      const [first, second] =
        star.id.localeCompare(other.id) <= 0 ? [star, other] : [other, star];
      pairs.set(`${first.id}\u0000${second.id}`, [first, second]);
    }
  }
  return [...pairs.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, pair]) => pair);
}

/**
 * Frontier test against an already-computed nearest-neighbour list (the
 * war review computes each port's list once and reuses it here). The list
 * must be `nearestNeighbourSystems(sim, star, FRONTIER_NEIGHBOUR_COUNT)` —
 * all undestroyed systems, unowned included, exactly as the public helper
 * scans — so the crowd-out semantics stay identical.
 */
export function isFrontierStarWithNeighbours(
  star: Star,
  neighbours: readonly Star[],
): boolean {
  if (!star || star.owner < 0 || star.destroyed) return false;
  return neighbours.some(
    (other) => other.owner >= 0 && other.owner !== star.owner,
  );
}

/** True when a claimed foreign system sits in `star`'s nearest neighbourhood: this world is on a frontier. */
export function isFrontierStar(sim: Simulation, star: Star): boolean {
  if (!star || star.owner < 0 || star.destroyed) return false;
  return isFrontierStarWithNeighbours(
    star,
    nearestNeighbourSystems(sim, star, FRONTIER_NEIGHBOUR_COUNT),
  );
}

/**
 * Shared garrison-cap arithmetic. `neighbours` and `factionAtWar` are thunks
 * so each wrapper pays only for the checks the short-circuit order reaches:
 * invasion first, then the frontier neighbourhood, then the empire-wide war.
 */
function garrisonCapFractionCore(
  militarization: number,
  star: Star,
  neighbours: () => readonly Star[],
  atWarWith: (otherId: number) => boolean,
  factionAtWar: () => boolean,
): number {
  const warFraction = Math.min(
    MOBILIZATION_MAX_FRACTION,
    MOBILIZATION_WAR_BASE_FRACTION
      + militarization * (MOBILIZATION_MAX_FRACTION - MOBILIZATION_WAR_BASE_FRACTION),
  );
  if (star.invasion && atWarWith(star.invasion.factionId)) return warFraction;
  if (neighbours().some((other) => atWarWith(other.owner))) return warFraction;
  return factionAtWar()
    ? MOBILIZATION_PEACE_FRACTION
      + (warFraction - MOBILIZATION_PEACE_FRACTION) * 0.25
    : MOBILIZATION_PEACE_FRACTION;
}

/**
 * Garrison cap for `star` as a population fraction. Peace is lean
 * (`MOBILIZATION_PEACE_FRACTION`). A frontier world facing a belligerent
 * neighbour — or under invasion by one — mobilizes at war fraction
 * `WAR_BASE + militarization * (MAX - WAR_BASE)`, hard-capped at `MAX`.
 * Rear worlds of a belligerent empire mobilize a quarter of the way there.
 */
export function garrisonCapFraction(sim: Simulation, faction: Faction, star: Star): number {
  if (!faction || !star || star.owner < 0) return MOBILIZATION_PEACE_FRACTION;
  const atWarWith = (otherId: number) =>
    otherId >= 0
    && otherId !== faction.id
    && relationFor(sim, faction.id, otherId)?.status === "war";
  return (
    garrisonCapFractionCore(
      factionMilitarization(sim, faction.id),
      star,
      () => nearestNeighbourSystems(sim, star, FRONTIER_NEIGHBOUR_COUNT),
      atWarWith,
      () =>
        sim.relations.some(
          (relation) => relation.status === "war" && relation.factions.includes(faction.id),
        ),
    ) *
    (faction.mods?.garrisonCap ?? 1) *
    (faction.leaderMods?.garrisonCap ?? 1)
  );
}

/**
 * Review-path variant of `garrisonCapFraction`: the caller supplies the
 * port's once-computed neighbour list, an O(1) war check, and the
 * precomputed empire-at-war flag, so a war review scans neither the
 * neighbourhood nor the relations array per port. Semantics (arithmetic,
 * short-circuit order, neighbour crowd-out) are the public helper's.
 */
export function garrisonCapFractionWithNeighbours(
  sim: Simulation,
  faction: Faction,
  star: Star,
  neighbours: readonly Star[],
  atWarWith: (otherId: number) => boolean,
  factionAtWar: boolean,
): number {
  if (!faction || !star || star.owner < 0) return MOBILIZATION_PEACE_FRACTION;
  return (
    garrisonCapFractionCore(
      factionMilitarization(sim, faction.id),
      star,
      () => neighbours,
      atWarWith,
      () => factionAtWar,
    ) *
    (faction.mods?.garrisonCap ?? 1) *
    (faction.leaderMods?.garrisonCap ?? 1)
  );
}

/** Garrison cap for `star` in population units. */
export function garrisonCap(sim: Simulation, star: Star): number {
  const faction = star ? sim.factions[star.owner] : undefined;
  if (!faction) return 0;
  return Math.max(0, finiteOrZero(star.population)) * garrisonCapFraction(sim, faction, star);
}

/**
 * How many further troops `star`'s port could equip right now: bounded by
 * equipment metal plus `MOBILIZATION_SUPPLY_HORIZON_YEARS` of food, fuel and
 * metal upkeep, all drawn from current port stocks. Civilians are not counted here.
 */
export function suppliedTroopLimit(sim: Simulation, star: Star): number {
  void sim;
  if (!star || star.destroyed || star.owner < 0) return 0;
  const port = star.facilities.find((f) => f.kind === "port");
  if (!port) return 0;
  const horizon = MOBILIZATION_SUPPLY_HORIZON_YEARS;
  // The existing garrison's horizon upkeep is spoken for first; only the
  // uncommitted remainder of each stockpile can equip and feed new troops.
  const population = Math.max(0, finiteOrZero(star.population));
  const existing = Math.min(population, Math.max(0, finiteOrZero(star.troops)));
  const availableFood = Math.max(
    0,
    finiteOrZero(port.inventory.food) - existing * TROOP_FOOD_PER_YEAR * horizon,
  );
  const availableFuel = Math.max(
    0,
    finiteOrZero(port.inventory.fuel) - existing * TROOP_FUEL_PER_YEAR * horizon,
  );
  const availableMetal = Math.max(
    0,
    finiteOrZero(port.inventory.metal) - existing * TROOP_METAL_PER_YEAR * horizon,
  );
  const limits = [
    availableFood / (TROOP_FOOD_PER_YEAR * horizon),
    availableFuel / (TROOP_FUEL_PER_YEAR * horizon),
    availableMetal / (TROOP_EQUIPMENT_METAL_PER_UNIT + TROOP_METAL_PER_YEAR * horizon),
  ];
  return Math.min(...limits);
}

/**
 * Maximum ADDITIONAL troops the planner may raise at `star` while keeping
 * port stocks at or above `floors` after equipment plus
 * `MOBILIZATION_SUPPLY_HORIZON_YEARS` of upkeep for the existing garrison
 * plus the new troops. Per resource: additional <= (stocks - floor -
 * existing*upkeep*horizon) / (upkeep*horizon), with the metal denominator
 * also carrying the one-off equipment cost per unit (as in
 * `suppliedTroopLimit`). Floored at 0. Direct `equipTroops` calls do not use
 * this helper — only the planner's stockpile guard does.
 */
export function reserveFlooredAdditionalTroops(
  sim: Simulation,
  star: Star,
  floors: Partial<Record<"food" | "fuel" | "metal", number>>,
): number {
  void sim;
  if (!star || star.destroyed || star.owner < 0) return 0;
  const port = star.facilities.find((f) => f.kind === "port");
  if (!port) return 0;
  const horizon = MOBILIZATION_SUPPLY_HORIZON_YEARS;
  const population = Math.max(0, finiteOrZero(star.population));
  const existing = Math.min(population, Math.max(0, finiteOrZero(star.troops)));
  const limits: number[] = [];
  for (const r of TROOP_MOBILIZATION_RESOURCES) {
    const upkeep = TROOP_SUPPLY_PER_YEAR[r] * horizon;
    const available = Math.max(
      0,
      finiteOrZero(port.inventory[r])
        - Math.max(0, finiteOrZero(floors[r]))
        - existing * upkeep,
    );
    limits.push(available / upkeep);
  }
  const metalUpkeep = TROOP_SUPPLY_PER_YEAR.metal * horizon;
  const availableMetal = Math.max(
    0,
    finiteOrZero(port.inventory.metal)
      - Math.max(0, finiteOrZero(floors.metal))
      - existing * metalUpkeep,
  );
  limits.push(
    availableMetal / (TROOP_EQUIPMENT_METAL_PER_UNIT + metalUpkeep),
  );
  return Math.min(...limits);
}

/**
 * Raise up to `amount` troops the honest way (the planner's entry point):
 * equipment metal is spent from the port through the ledger first, the
 * raise is bounded by civilians above `TROOP_CIVILIAN_RESERVE` and by what
 * the port's food/fuel/metal reserves can support over the mobilization
 * horizon. Nobody is raised on credit, and total population never changes.
 */
export function equipTroops(sim: Simulation, star: Star, amount: number): ActionResult {
  if (!star || star.destroyed)
    return { ok: false, message: "This system cannot raise troops." };
  if (star.owner < 0)
    return { ok: false, message: "An unclaimed system has no one to raise." };
  if (!Number.isFinite(amount) || amount <= 0)
    return { ok: false, message: "Choose a positive number of troops to raise." };
  const port = star.facilities.find((f) => f.kind === "port");
  if (!port)
    return { ok: false, message: `${star.name} has no orbital terminal to equip troops.` };
  const population = Math.max(0, finiteOrZero(star.population));
  const current = Math.min(population, Math.max(0, finiteOrZero(star.troops)));
  const civilianAvailable = Math.max(0, population - current - TROOP_CIVILIAN_RESERVE);
  const raised = Math.min(amount, civilianAvailable, suppliedTroopLimit(sim, star));
  if (raised <= 1e-12)
    return {
      ok: false,
      message: `${star.name} cannot equip new troops: it needs civilians above its reserve and port food, fuel and metal for equipment and upkeep.`,
    };
  const equipmentMetal = raised * TROOP_EQUIPMENT_METAL_PER_UNIT;
  consumeFrom(sim, port.inventory, "metal", equipmentMetal);
  const result = raiseTroops(sim, star, raised);
  if (!result.ok) {
    // Roll the equipment spend back through the ledger so a refused raise spends nothing.
    port.inventory.metal += equipmentMetal;
    sim.ledger.consumed.metal -= equipmentMetal;
    return result;
  }
  return {
    ok: true,
    message: `Equipped and raised ${raised} troops in ${star.name} (${star.troops} stationed of ${population} population); ${equipmentMetal} kt of equipment metal was spent.`,
  };
}

export interface FieldableForce {
  ports: number;
  troops: number;
  warships: number;
  invasionTroops: number;
  canField: boolean;
}

/**
 * What a faction can actually put in the field (or rebuild this review):
 * operating ports, stationed + invading + embarked troops, stationed +
 * in-flight hulls, and — failing all of those — a port that could still
 * equip at least `FIELDABLE_MIN_TROOPS` more (bounded jointly by its
 * supplies and its civilians above the reserve) or build a hull.
 * `canField` is false only when the force is near zero on every axis;
 * wars end by exhaustion only after repeated reviews in that state,
 * never by timer.
 */
export function fieldableForce(
  sim: Simulation,
  factionId: number,
  shipTotals?: { aboardTroops: number; flightHulls: number },
): FieldableForce {
  let ports = 0;
  let stationedTroops = 0;
  let stationed = 0;
  let canRebuild = false;
  let invasionTroops = 0;
  for (const star of sim.stars) {
    if (star.destroyed) continue;
    if (star.invasion?.factionId === factionId) {
      const invasion = Math.max(0, finiteOrZero(star.invasion.troops));
      stationedTroops += invasion;
      invasionTroops += invasion;
    }
    if (star.owner !== factionId) continue;
    const population = Math.max(0, finiteOrZero(star.population));
    stationedTroops += Math.min(population, Math.max(0, finiteOrZero(star.troops)));
    stationed += stationedHulls(star);
    const port = star.facilities.find((f) => f.kind === "port");
    if (!port) continue;
    ports++;
    // A rebuild path must be able to field a real minimum force, not an
    // epsilon: jointly bounded by what the port can equip and by the
    // civilians it may actually raise above its reserve.
    const civilianAvailable = Math.max(
      0,
      population
        - Math.min(population, Math.max(0, finiteOrZero(star.troops)))
        - TROOP_CIVILIAN_RESERVE,
    );
    const rebuildableTroops = Math.min(suppliedTroopLimit(sim, star), civilianAvailable);
    if (
      rebuildableTroops >= FIELDABLE_MIN_TROOPS
      || (Math.max(0, finiteOrZero(port.inventory.metal)) >= WARSHIP_METAL_COST
        && Math.max(0, finiteOrZero(port.inventory.fuel)) >= WARSHIP_FUEL_COST)
    )
      canRebuild = true;
  }
  let aboardTroops = 0;
  let flightHulls = 0;
  if (shipTotals) {
    aboardTroops = shipTotals.aboardTroops;
    flightHulls = shipTotals.flightHulls;
  } else {
    for (const ship of sim.ships) {
      if (ship.owner !== factionId) continue;
      if (ship.kind === "troopTransport")
        aboardTroops += Math.max(0, finiteOrZero(ship.troops));
      if (ship.kind === "warship") flightHulls++;
    }
  }
  const troopsTotal = stationedTroops + aboardTroops;
  const warshipsTotal = stationed + flightHulls;
  const nearZero = troopsTotal < FIELDABLE_MIN_TROOPS
    && warshipsTotal === 0
    && invasionTroops <= 0
    && !canRebuild;
  return {
    ports,
    troops: troopsTotal,
    warships: warshipsTotal,
    invasionTroops,
    canField: ports > 0 && !nearZero,
  };
}

export interface FactionMilitaryTotals {
  /** Troops stationed on the faction's own undestroyed worlds (population subset). */
  garrisonTroops: number;
  /** Troops of this faction landed as invasions anywhere. */
  invasionTroops: number;
  /** Troops embarked aboard this faction's ships right now. */
  embarkedTroops: number;
  /** garrisonTroops + invasionTroops + embarkedTroops, in population units. */
  totalTroops: number;
  /** Warship hulls stationed in orbit at the faction's worlds. */
  stationedWarships: number;
  /** Warship ships in transit or returning home. */
  warshipsInFlight: number;
  /** stationedWarships + warshipsInFlight. */
  totalWarships: number;
}

/**
 * One-pass exact military ledger for a faction, for panels and stats:
 * garrison troops are clamped to their world's population (the same
 * sanitization as `fieldableForce`), destroyed systems count for nobody,
 * and unknown faction ids read as all zeros.
 */
export function factionMilitaryTotals(sim: Simulation, factionId: number): FactionMilitaryTotals {
  let garrisonTroops = 0;
  let invasionTroops = 0;
  let embarkedTroops = 0;
  let stationedWarships = 0;
  let warshipsInFlight = 0;
  for (const star of sim.stars) {
    if (star.destroyed) continue;
    if (star.invasion?.factionId === factionId)
      invasionTroops += Math.max(0, finiteOrZero(star.invasion.troops));
    if (star.owner !== factionId) continue;
    const population = Math.max(0, finiteOrZero(star.population));
    garrisonTroops += Math.min(population, Math.max(0, finiteOrZero(star.troops)));
    stationedWarships += stationedHulls(star);
  }
  for (const ship of sim.ships) {
    if (ship.owner !== factionId) continue;
    embarkedTroops += Math.max(0, finiteOrZero(ship.troops));
    if (ship.kind === "warship") warshipsInFlight++;
  }
  return {
    garrisonTroops,
    invasionTroops,
    embarkedTroops,
    totalTroops: garrisonTroops + invasionTroops + embarkedTroops,
    stationedWarships,
    warshipsInFlight,
    totalWarships: stationedWarships + warshipsInFlight,
  };
}

/**
 * Feed and equip the stationed garrison from the port stockpile.
 * Called from the world simulation right after civilians eat, so the
 * simulation's stocks refresh at the end of the step covers the cache.
 * Any shortfall starves the garrison: those soldiers are people lost,
 * so both `troops` and `population` fall and `troopsLost` records them.
 */
export function consumeMilitarySupplies(
  sim: Simulation,
  star: Star,
  dt: number,
  portArg?: Facility,
): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  clampGarrison(sim, star);
  if (star.destroyed || star.owner < 0 || star.troops <= 0) return;

  const port = portArg ?? star.facilities.find((f) => f.kind === "port");
  let supplied = 1;
  for (const resource of TROOP_SUPPLY_RESOURCES) {
    const need = star.troops * TROOP_SUPPLY_PER_YEAR[resource] * dt;
    if (need <= 0) continue;
    const taken = port
      ? consumeFrom(sim, port.inventory, resource, need)
      : 0;
    supplied = Math.min(supplied, taken / need);
  }

  const deficit = Math.max(0, 1 - supplied);
  if (deficit <= 0) return;
  const loss = Math.min(
    star.troops,
    star.troops * STARVED_TROOP_ATTRITION_PER_YEAR * deficit * dt,
  );
  star.troops -= loss;
  star.population = Math.max(0, finiteOrZero(star.population) - loss);
  sim.troopsLost += loss;
}

/**
 * Feed embarked troops from the transport's own hold while it crosses.
 * Any food shortfall starves soldiers: `ship.troops` and the ship's
 * population fall together and `troopsLost` records them, exactly like a
 * starving garrison. Called from the tick progress loop in sim.ts.
 */
export function consumeTransportSupplies(
  sim: Simulation,
  ship: Ship,
  dt: number,
): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const population = Math.max(0, finiteOrZero(ship.population));
  let troops = Math.max(0, finiteOrZero(ship.troops));
  if (troops > population) troops = population;
  ship.troops = troops;
  if (troops <= 0) return;
  const need = troops * TROOP_FOOD_PER_YEAR * dt;
  if (need <= 0) return;
  const taken = consumeFrom(sim, ship.cargo, "food", need);
  const deficit = Math.max(0, 1 - taken / need);
  if (deficit <= 0) return;
  const loss = Math.min(
    troops,
    troops * STARVED_TROOP_ATTRITION_PER_YEAR * deficit * dt,
  );
  ship.troops = troops - loss;
  ship.population = Math.max(0, population - loss);
  sim.troopsLost += loss;
}

/** Orbital-defence ceiling for a world, mirroring the research-gated caps in sim.ts. */
export function orbitalDefenseCap(
  sim: Simulation,
  star: Star,
  terranFlags?: TerranTechFlags,
): number {
  if (star.owner !== 0) return 125;
  if (terranFlags)
    return terranFlags["relativistic-weapons"]
      ? 350
      : terranFlags["railgun-batteries"]
        ? 200
        : 125;
  const completed = sim.research.completed;
  return completed.includes("relativistic-weapons")
    ? 350
    : completed.includes("railgun-batteries")
      ? 200
      : 125;
}

/**
 * Repair/build orbital defence by spending port metal. Points above
 * the current cap are trimmed; points below it are only ever bought
 * with metal — never regenerated for free.
 */
export function repairOrbitalDefense(
  sim: Simulation,
  star: Star,
  dt: number,
  portArg?: Facility,
  terranFlags?: TerranTechFlags,
): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const cap = orbitalDefenseCap(sim, star, terranFlags);
  let defense = Math.max(0, finiteOrZero(star.defense));
  if (defense >= cap) {
    star.defense = cap;
    return;
  }
  const port = portArg ?? star.facilities.find((f) => f.kind === "port");
  if (!port) {
    star.defense = defense;
    return;
  }
  const wanted = Math.min(cap - defense, DEFENSE_REPAIR_PER_YEAR * dt);
  const paid = consumeFrom(
    sim,
    port.inventory,
    "metal",
    wanted * DEFENSE_METAL_PER_POINT,
  );
  defense += paid / DEFENSE_METAL_PER_POINT;
  star.defense = defense;
}

/** Sanitized stationed-hull count: finite, non-negative, whole hulls only. */
export function stationedHulls(star: Star): number {
  return Math.floor(Math.max(0, finiteOrZero(star.warships)));
}

/**
 * Total health points of the stationed fleet (100 per full hull), read
 * lazily and clamped into the invariant range
 * `[(hulls-1)*100, hulls*100]`: missing/non-finite values and values
 * at/above the top read as a full fleet, an under-floor positive value
 * clamps up to the floor (e.g. a damaged hull stationing into a
 * damaged fleet), and a consistent damaged fleet reads as-is. The one
 * extra rule: zero with hulls present reads full — zero is the
 * creation default every untracked `warships` assignment starts from,
 * and a genuine zero-health fleet has zero hulls, so the count wins.
 * Pure read: mutating nothing, so round-trip equality is untouched.
 */
export function stationedFleetHealth(star: Star): number {
  if (!star) return 0;
  const hulls = stationedHulls(star);
  if (hulls <= 0) return 0;
  const raw = star.fleetHealth;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return hulls * 100;
  if (raw >= hulls * 100) return hulls * 100;
  return Math.max(raw, (hulls - 1) * 100);
}

/**
 * Materialize `fleetHealth` from the lazy read so the stored fields
 * satisfy the invariant `((hulls-1)*100, hulls*100]` (or 0 with no
 * hulls). Called at mutation sites after both fields are adjusted;
 * consistent states are unchanged by it.
 */
export function syncFleetHealth(star: Star): number {
  if (!star) return 0;
  star.warships = stationedHulls(star);
  star.fleetHealth = stationedFleetHealth(star);
  return star.fleetHealth;
}

/** Sanitized ground-fortification points: finite, clamped to `[0, FORTIFICATION_CAP]`. */
export function sanitizedFortifications(star: Star): number {
  if (!star) return 0;
  const raw = star.fortifications;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  return Math.min(FORTIFICATION_CAP, Math.max(0, raw));
}

/**
 * Ground-defender effectiveness multiplier: harsh terrain
 * (`1 + (1 - habitability) * TERRAIN_DEFENDER_BONUS`, up to +50% on a
 * lifeless world) times the fortification factor
 * `(1 + fortifications / FORTIFICATION_CAP)`, up to x2 at the cap.
 * Multiplicative by construction; both factors are 1 on a mild,
 * unfortified world.
 */
export function groundDefenderMultiplier(star: Star): number {
  if (!star) return 1;
  const habitability = Math.min(1, Math.max(0, finiteOrZero(star.habitability)));
  const terrainFactor = 1 + (1 - habitability) * TERRAIN_DEFENDER_BONUS;
  const fortFactor = 1 + sanitizedFortifications(star) / FORTIFICATION_CAP;
  return terrainFactor * fortFactor;
}

/**
 * Build one warship hull in orbit, paid for from the port stockpile:
 * exactly `WARSHIP_METAL_COST` metal and `WARSHIP_FUEL_COST` fuel leave
 * the port (recorded in the ledger) and `star.warships` grows by one.
 * The hull can then be dispatched without carrying its build supplies.
 */
export function buildWarship(sim: Simulation, star: Star): ActionResult {
  if (!star || star.destroyed)
    return { ok: false, message: "This system cannot build warships." };
  if (star.owner < 0)
    return { ok: false, message: "An unclaimed system has no port authority to build warships." };
  const port = star.facilities.find((f) => f.kind === "port");
  if (!port)
    return { ok: false, message: `${star.name} has no orbital terminal to build warships.` };
  const metal = Math.max(0, finiteOrZero(port.inventory.metal));
  const fuel = Math.max(0, finiteOrZero(port.inventory.fuel));
  if (metal + 1e-9 < WARSHIP_METAL_COST || fuel + 1e-9 < WARSHIP_FUEL_COST)
    return {
      ok: false,
      message: `${star.name} orbital terminal needs ${WARSHIP_METAL_COST} metal and ${WARSHIP_FUEL_COST} fuel to build a warship.`,
    };
  consumeFrom(sim, port.inventory, "metal", WARSHIP_METAL_COST);
  consumeFrom(sim, port.inventory, "fuel", WARSHIP_FUEL_COST);
  const healthBefore = stationedFleetHealth(star);
  star.warships = stationedHulls(star) + 1;
  star.fleetHealth = healthBefore + 100;
  syncFleetHealth(star);
  return {
    ok: true,
    message: `Built one warship hull in orbit at ${star.name} (${star.warships} stationed).`,
  };
}

/** Tech strength multiplier for a faction's hulls, as in the original single-ship battle. */
export function warshipTechFactor(sim: Simulation, factionId: number): number {
  const base =
    factionId === 0 && sim.research.completed.includes("kinetic-fleets")
      ? 2.2
      : 1.25;
  return (
    base *
    (sim.factions[factionId]?.mods?.shipStrength ?? 1) *
    (sim.factions[factionId]?.leaderMods?.shipStrength ?? 1)
  );
}

/**
 * Escorts an invasion of `target` should dispatch so the orbital blockade
 * can actually be suppressed (Galaxy-depth Task 10): the defender's full
 * orbital strength — stationed hulls at their tech factor plus current
 * defence points, the same terms as `resolveOrbitalBattle` — divided by one
 * attacker hull's strength at the attacker's tech factor, rounded up, plus
 * one buffer hull. A target with no blockade (no hulls and defence at or
 * below `ORBITAL_BLOCKADE_THRESHOLD`) needs none; any capable target keeps
 * at least the historical `ESCORT_WARSHIPS_PER_INVASION` floor, and the
 * count never exceeds `MAX_ESCORTS_PER_INVASION`. Pure state read: no RNG
 * draws, so escort counts stay deterministic.
 */
export function requiredEscortsForInvasion(
  sim: Simulation,
  attackerFactionId: number,
  target: Star,
): number {
  const defenderHulls = stationedHulls(target);
  const defensePoints = Math.max(0, finiteOrZero(target.defense));
  if (defenderHulls <= 0 && defensePoints <= ORBITAL_BLOCKADE_THRESHOLD) return 0;
  const requiredPower =
    stationedFleetHealth(target) * warshipTechFactor(sim, target.owner) +
    defensePoints;
  const attackerHullPower = ORBITAL_HULL_STRENGTH * warshipTechFactor(sim, attackerFactionId);
  const required = Math.ceil(requiredPower / attackerHullPower) + 1;
  return Math.min(
    MAX_ESCORTS_PER_INVASION,
    Math.max(ESCORT_WARSHIPS_PER_INVASION, required),
  );
}

/**
 * The simulation's seeded stream (same algorithm as `rnd` in sim.ts),
 * advanced on `sim.rng`. Used only for the attacker roll in
 * `resolveOrbitalBattle`, which runs during tick arrival processing.
 */
function seededDraw(sim: Simulation): number {
  let t = (sim.rng += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export interface OrbitalBattleResult {
  attackerHullsLost: number;
  defenderHullsLost: number;
  /** Orbital-defence points actually destroyed (added damage past the hulls). */
  orbitalDamage: number;
  /** Metal (kt) scavenged from destroyed attacker hulls into the target pool. */
  attackerSalvageMetal: number;
  /** Metal (kt) scavenged from destroyed defender hulls into the target pool. */
  defenderSalvageMetal: number;
  /** Attacker hull health after the battle (0 when destroyed; the arriving health when no battle ran). */
  attackerHealthAfter: number;
}

const noOrbitalBattle: OrbitalBattleResult = {
  attackerHullsLost: 0,
  defenderHullsLost: 0,
  orbitalDamage: 0,
  attackerSalvageMetal: 0,
  defenderSalvageMetal: 0,
  attackerHealthAfter: 100,
};

/**
 * Resolve one orbital battle at `target` between the arriving attacker
 * hulls and the world's defenders (stationed hulls plus orbital-defence
 * points). Called once per arriving warship during arrival processing,
 * after the military-order checks in sim.ts.
 *
 * Strengths: each hull contributes `ORBITAL_HULL_STRENGTH` (100) times
 * its owner's tech factor (Terran kinetic fleets 2.2, otherwise 1.25).
 * The attacker power is rolled once with the seeded stream
 * (`0.85 + rnd() * 0.5`, the original battle roll) and scaled by
 * `arrivingHealth / 100` (default 100, i.e. unscaled); defender power
 * is the stationed fleet's total health (`stationedFleetHealth`, 100
 * per full hull) times the defender factor plus its current defence
 * points.
 *
 * Defender damage is dealt in health points:
 * `damage = attackerPower / defenderFactor`. Hulls lost are
 * `before - ceil(max(0, healthBefore - damage) / 100)`, damage past
 * the fleet's total health overflows to orbital points at the same
 * rate (`excess * defenderFactor`) only once every hull is gone, and
 * the surviving fleet's remaining health persists in
 * `target.fleetHealth` with `target.warships` set to the surviving
 * hull count. For a full-health fleet this is arithmetically the old
 * whole-hull formula (`floor(attackerPower / (100 * defenderFactor))`
 * hulls, overflow `attackerPower - hulls * 100 * defenderFactor`):
 * the new remainder that used to be discarded now stays as damaged
 * health instead. Defender damage destroys attacker hulls at
 * `100 * attackerFactor` each; a surviving attacker (production
 * calls arrive one ship at a time) takes
 * `(defenderPower / max(1, attackerPower + defenderPower)) * 60`
 * health damage capped so at least 5 health remains, reported as
 * `attackerHealthAfter` (0 when destroyed) for the caller to persist
 * on the ship. Defence damage persists in `target.defense` and is
 * rebuilt only by metal spending. Every hull destroyed on either
 * side salvages 40% of its build metal into the target star's pool
 * (un-consumed in the ledger); the caller accounts for attacker
 * hulls but must not re-credit their salvage.
 *
 * Counts exactly one battle: `relation.battles` and `sim.conflicts`
 * each rise by one per call with arriving hulls (once per arriving ship).
 */
export function resolveOrbitalBattle(
  sim: Simulation,
  target: Star,
  attackerFactionId: number,
  arrivingWarships: number,
  arrivingHealth: number = 100,
): OrbitalBattleResult {
  const arriving = Math.floor(Math.max(0, finiteOrZero(arrivingWarships)));
  const healthArriving =
    typeof arrivingHealth === "number" && Number.isFinite(arrivingHealth)
      ? Math.min(100, Math.max(0, arrivingHealth))
      : 100;
  if (
    !target ||
    target.destroyed ||
    target.owner < 0 ||
    attackerFactionId === target.owner ||
    !Number.isInteger(attackerFactionId) ||
    attackerFactionId < 0 ||
    arriving <= 0
  )
    return { ...noOrbitalBattle, attackerHealthAfter: healthArriving };

  const attackerFactor = warshipTechFactor(sim, attackerFactionId);
  const defenderFactor = warshipTechFactor(sim, target.owner);
  const defenderHulls = stationedHulls(target);
  const healthBefore = stationedFleetHealth(target);
  const pointsBefore = Math.max(0, finiteOrZero(target.defense));

  const attackerRoll = 0.85 + seededDraw(sim) * 0.5;
  const attackerPower =
    arriving *
    ORBITAL_HULL_STRENGTH *
    attackerFactor *
    attackerRoll *
    (healthArriving / 100);
  const defenderPower = healthBefore * defenderFactor + pointsBefore;

  // Damage in defender health points; surviving hulls are the ceil of
  // what remains. At full health this reproduces the old discrete
  // hull-loss and overflow amounts exactly (see the doc comment).
  const damageToDefenders =
    defenderFactor > 0 ? attackerPower / defenderFactor : 0;
  const afterHealth = Math.max(0, healthBefore - damageToDefenders);
  const afterHulls =
    afterHealth <= 0 ? 0 : Math.ceil(afterHealth / ORBITAL_HULL_STRENGTH);
  const defenderHullsLost = Math.max(0, defenderHulls - afterHulls);
  // Overflow reaches the orbital guns only once all defender hulls are
  // destroyed; while any survive, the remainder stays as fleet damage.
  const excessDamage = Math.max(0, damageToDefenders - healthBefore);
  const orbitalDamage =
    afterHulls > 0
      ? 0
      : Math.min(pointsBefore, Math.max(0, excessDamage * defenderFactor));
  const attackerHullsLost = Math.min(
    arriving,
    Math.floor(defenderPower / (ORBITAL_HULL_STRENGTH * attackerFactor)),
  );
  const attackerHealthAfter =
    attackerHullsLost >= arriving
      ? 0
      : healthArriving -
        Math.min(
          (defenderPower / Math.max(1, attackerPower + defenderPower)) *
            ORBITAL_SURVIVOR_DAMAGE_MAX,
          Math.max(0, healthArriving - ORBITAL_SURVIVOR_MIN_HEALTH),
        );

  target.warships = afterHulls;
  target.fleetHealth =
    afterHulls === 0
      ? 0
      : Math.min(afterHulls * ORBITAL_HULL_STRENGTH, afterHealth);
  target.defense = Math.max(0, pointsBefore - orbitalDamage);

  // Wrecks from BOTH sides scavenge once, here at the battle star: 40%
  // of each destroyed hull's build metal enters the pool (un-consumed).
  const attackerSalvageMetal = attackerHullsLost * SALVAGE_METAL_PER_HULL;
  const defenderSalvageMetal = defenderHullsLost * SALVAGE_METAL_PER_HULL;
  addSalvage(sim, target, attackerSalvageMetal + defenderSalvageMetal);

  const relation = relationFor(sim, attackerFactionId, target.owner);
  if (relation) relation.battles++;
  sim.conflicts++;
  // Fighting militarizes both belligerents, win or lose.
  addMilitarization(sim, attackerFactionId, MILITARIZATION_PER_ORBITAL_BATTLE);
  addMilitarization(sim, target.owner, MILITARIZATION_PER_ORBITAL_BATTLE);

  const defenderId = target.owner;
  const defenderSuppressed =
    stationedHulls(target) === 0 &&
    target.defense <= ORBITAL_BLOCKADE_THRESHOLD;
  const attackerDefeated = attackerHullsLost >= arriving;
  const outcome: OrbitalBattleSummary["outcome"] = defenderSuppressed
    ? "attacker"
    : attackerDefeated
      ? "defender"
      : "ongoing";
  const result: OrbitalBattleResult = {
    attackerHullsLost,
    defenderHullsLost,
    orbitalDamage,
    attackerSalvageMetal,
    defenderSalvageMetal,
    attackerHealthAfter,
  };
  // A zero-defence arrival (no stationed hulls and defence at/below the
  // blockade threshold before the fight) is a bloodless walk-in, not a
  // battle: skip battle/almanac/leader hooks while leaving route and arrival
  // counters above untouched.
  const hadCombat =
    defenderHulls > 0 ||
    pointsBefore > ORBITAL_BLOCKADE_THRESHOLD ||
    defenderHullsLost > 0 ||
    attackerHullsLost > 0 ||
    orbitalDamage > 0;
  if (hadCombat) {
    onOrbitalBattle(sim, target, {
      attackerId: attackerFactionId,
      defenderId,
      attackerHullsLost,
      defenderHullsLost,
      orbitalDamage,
      salvage: attackerSalvageMetal + defenderSalvageMetal,
      attackerHealthAfter,
      attackerDefeated,
      defenderSuppressed,
      outcome,
    });
    onLeaderBattle(
      sim,
      attackerFactionId,
      defenderId,
      outcome,
      target.id,
    );
  }
  return result;
}

/** Per-call ground-battle outcome (this tick only; whole-siege totals live on `Invasion`). */
export interface GroundBattleSummary {
  defenderLoss: number;
  invaderLoss: number;
  collateral: number;
  /** Equipment salvage (kt) credited this tick from battle casualties. */
  salvageMetal: number;
  durationYears: number;
}

const noGroundBattle = (durationYears: number): GroundBattleSummary => ({
  defenderLoss: 0,
  invaderLoss: 0,
  collateral: 0,
  salvageMetal: 0,
  durationYears,
});

function settleInvasionSupplies(sim: Simulation, star: Star, supplies: Cargo): void {
  const port = star.facilities.find((f) => f.kind === "port");
  if (port) {
    for (const resource of ALL_CARGO_RESOURCES)
      port.inventory[resource] += Math.max(0, finiteOrZero(supplies[resource]));
  } else {
    for (const resource of ALL_CARGO_RESOURCES)
      sim.ledger.consumed[resource] += Math.max(0, finiteOrZero(supplies[resource]));
  }
}

/**
 * One deterministic tick of ground combat between the stationed
 * garrison and a landed invasion. Invaders first eat and maintain from
 * their own landed supplies (`invasion.supplies`, never the defender's
 * port — garrison upkeep already ran in the world simulation); any
 * shortfall attrites invaders before battle losses are struck. Both
 * sides then lose soldiers in proportion to the opposing force
 * (defenders inflict more), and civilians die separately as collateral.
 * The world only changes hands when the garrison collapses; surviving
 * invaders then become the new garrison (clamped to the remaining
 * population) and their remaining supplies enter the port. The former
 * owner's stationed hulls are destroyed in the collapse (`warships`
 * cleared to zero) and never transfer intact; 40% of each hull's build
 * metal is salvaged into the star pool (un-consumed), where the new
 * owner's port recovers it. Battle-loss casualties likewise salvage
 * 25% of their equipment metal; starvation attrition, collateral
 * civilians, clamp excesses and phantom capture excesses salvage
 * nothing. Defender effectiveness is multiplied by
 * `groundDefenderMultiplier` (terrain times fortifications), so
 * invader battle losses scale with it while defender losses do not.
 * Fortifications erode by `invadersPreBattle *
 * FORTIFICATION_SIEGE_DAMAGE_PER_INVADER_YEAR * dt` each battle tick
 * (pre-battle invaders = after upkeep, before losses) and are halved
 * (floored) by a capture. Battle losses, collateral and equipment
 * salvage accumulate into the invasion's whole-siege totals
 * (`casualtiesTaken`, `defenderLossesDealt`, `collateralTaken`,
 * `salvageRecovered`), cleared when the invasion deletes. Returns
 * this call's summary; early exits return zeroes.
 * A star with no invasion is untouched.
 */
export function resolveGroundBattle(
  sim: Simulation,
  star: Star,
  dt: number,
): GroundBattleSummary {
  if (!Number.isFinite(dt) || dt <= 0) return noGroundBattle(0);
  const invasion = star.invasion;
  if (!invasion || star.destroyed) return noGroundBattle(dt);
  clampGarrison(sim, star);
  let invaders = Math.max(0, finiteOrZero(invasion.troops));
  if (
    !Number.isInteger(invasion.factionId) ||
    invasion.factionId < 0 ||
    invasion.factionId >= sim.factions.length
  ) {
    settleInvasionSupplies(sim, star, invasion.supplies);
    delete star.invasion;
    return noGroundBattle(dt);
  }
  if (invasion.factionId === star.owner || invaders <= 0) {
    // A same-faction invasion is already home (or there is nobody left to
    // invade with): its landed supplies settle into the port/ledger and
    // the invasion clears, exactly like a destroyed invasion's leftovers.
    settleInvasionSupplies(sim, star, invasion.supplies);
    delete star.invasion;
    return noGroundBattle(dt);
  }

  // Invader upkeep draws only on the invasion's own landed supplies.
  let supplied = 1;
  for (const resource of TROOP_SUPPLY_RESOURCES) {
    const need = invaders * TROOP_SUPPLY_PER_YEAR[resource] * dt;
    if (need <= 0) continue;
    const taken = consumeFrom(sim, invasion.supplies, resource, need);
    supplied = Math.min(supplied, taken / need);
  }
  const deficit = Math.max(0, 1 - supplied);
  if (deficit > 0) {
    const attrition = Math.min(
      invaders,
      invaders * STARVED_TROOP_ATTRITION_PER_YEAR * deficit * dt,
    );
    invaders -= attrition;
    invasion.troops = invaders;
    star.population = Math.max(0, finiteOrZero(star.population) - attrition);
    sim.troopsLost += attrition;
    if (invaders <= 0) {
      settleInvasionSupplies(sim, star, invasion.supplies);
      delete star.invasion;
      return noGroundBattle(dt);
    }
  }

  const invadersPreBattle = invaders;
  const defenders = star.troops;
  const defenderLoss = Math.min(
    defenders,
    invaders * GROUND_DEFENDER_LOSS_PER_INVADER_YEAR * dt,
  );
  const invaderLoss = Math.min(
    invaders,
    defenders *
      GROUND_INVADER_LOSS_PER_DEFENDER_YEAR *
      dt *
      groundDefenderMultiplier(star),
  );
  const civilians = Math.max(
    0,
    finiteOrZero(star.population) - defenders - invaders,
  );
  const collateral = Math.min(
    civilians,
    (defenderLoss + invaderLoss) * GROUND_COLLATERAL_FRACTION,
  );

  star.troops = defenders - defenderLoss;
  invaders -= invaderLoss;
  invasion.troops = invaders;
  star.population = Math.max(
    0,
    finiteOrZero(star.population) - defenderLoss - invaderLoss - collateral,
  );
  sim.troopsLost += defenderLoss + invaderLoss;
  // Only battle-loss casualties scavenge equipment salvage (25% of each
  // casualty's equipment metal, un-consumed). Starvation attrition above,
  // collateral civilians, the clamp excesses and the phantom capture
  // excess below recover nothing.
  const salvageMetal = addSalvage(
    sim,
    star,
    (defenderLoss + invaderLoss) *
      TROOP_EQUIPMENT_METAL_PER_UNIT *
      SALVAGE_EQUIPMENT_FRACTION,
  );
  // Whole-siege totals for the capture report (battle losses only).
  invasion.casualtiesTaken =
    Math.max(0, finiteOrZero(invasion.casualtiesTaken)) + invaderLoss;
  invasion.defenderLossesDealt =
    Math.max(0, finiteOrZero(invasion.defenderLossesDealt)) + defenderLoss;
  invasion.collateralTaken =
    Math.max(0, finiteOrZero(invasion.collateralTaken)) + collateral;
  invasion.salvageRecovered =
    Math.max(0, finiteOrZero(invasion.salvageRecovered)) + salvageMetal;
  // Siege erosion: the landed force grinds the works down every battle tick.
  star.fortifications = Math.max(
    0,
    sanitizedFortifications(star) -
      invadersPreBattle * FORTIFICATION_SIEGE_DAMAGE_PER_INVADER_YEAR * dt,
  );
  const summary: GroundBattleSummary = {
    defenderLoss,
    invaderLoss,
    collateral,
    salvageMetal,
    durationYears: dt,
  };
  sim.civilianWarDeaths += collateral;
  if (defenderLoss + invaderLoss > 0) {
    // Sustained ground combat militarizes both armies in proportion to time in battle.
    addMilitarization(sim, star.owner, MILITARIZATION_PER_GROUND_BATTLE_YEAR * dt);
    addMilitarization(sim, invasion.factionId, MILITARIZATION_PER_GROUND_BATTLE_YEAR * dt);
  }

  if (invaders <= 0) {
    // The invasion was destroyed or starved out; its leftover supplies stay on-world.
    settleInvasionSupplies(sim, star, invasion.supplies);
    delete star.invasion;
    return summary;
  }
  if (star.troops <= 0) {
    // Defender collapse: the survivors take the world as the new garrison,
    // clamped to the people actually left; phantom excess counts as lost.
    // The former owner's stationed hulls are destroyed with the collapse
    // and never transfer intact; their salvage goes to the pool below.
    const supplies = invasion.supplies;
    const formerOwner = star.owner;
    const capturer = invasion.factionId;
    const capturedHulls = stationedHulls(star);
    // A lost world is the deepest grievance there is; it outlives any truce.
    const relation = relationFor(sim, formerOwner, capturer);
    if (relation) {
      relation.grievance = Math.max(0, finiteOrZero(relation.grievance)) + GRIEVANCE_PER_CAPTURE;
      // Capture attribution: a capture breaks any stalemate quiet streak for
      // this belligerent pair (attacker and victim share the one relation),
      // so the next war review re-snapshots from the current battle count.
      // Ground battles short of capture deliberately do not reset this.
      relation.quietReviews = 0;
      relation.battlesAtReview = Number.isFinite(relation.battles) ? relation.battles : 0;
    }
    addMilitarization(sim, capturer, MILITARIZATION_PER_CAPTURE);
    addMilitarization(sim, formerOwner, MILITARIZATION_PER_CAPTURE);
    star.owner = capturer;
    star.warships = 0;
    star.fleetHealth = 0;
    // The works that survived the siege pass to the new owner, halved.
    star.fortifications = Math.floor(sanitizedFortifications(star) / 2);
    // Cleared stationed hulls scavenge 40% of build metal each into the
    // pool, which stays on the star for its new owner (un-consumed). The
    // invaders' leftover supplies are NOT salvage: settleInvasionSupplies
    // below already transfers them as counted stock, so no double credit.
    addSalvage(sim, star, capturedHulls * SALVAGE_METAL_PER_HULL);
    const capacity = Math.max(0, finiteOrZero(star.population));
    const stationed = Math.min(invaders, capacity);
    if (stationed < invaders) sim.troopsLost += invaders - stationed;
    star.troops = stationed;
    delete star.invasion;
    settleInvasionSupplies(sim, star, supplies);
  }
  return summary;
}
