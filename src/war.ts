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
  Resource,
  Ship,
  Simulation,
  Star,
  ActionResult,
} from "./sim";
import { relationFor } from "./diplomacy";

// The launch itself lives in sim.ts beside launchVessel; re-exported here so
// war callers (planner, tests) need only this module for troop movement.
export { dispatchTroops } from "./sim";

/**
 * Yearly upkeep per 1.0 population-units of stationed troops, in kt.
 *
 * Calibration against existing production: a farm yields roughly
 * 10-22 food/yr, a refinery roughly 3-6 metal/yr (and ~1-3 fuel/yr),
 * and an orbital port starts with 350-850 food. A 100k garrison (0.1)
 * therefore eats 10 food/yr — about one farm's output — 2.5 fuel/yr
 * and 5 metal/yr: meaningful logistics pressure, but a stocked port
 * (350 food, 250 fuel, 500 metal) feeds it for decades before imports.
 */
export const TROOP_FOOD_PER_YEAR = 100;
export const TROOP_FUEL_PER_YEAR = 25;
export const TROOP_METAL_PER_YEAR = 50;

/** Fraction of a completely unsupplied garrison lost per year, scaled by the supply shortfall. */
export const STARVED_TROOP_ATTRITION_PER_YEAR = 0.25;

export const TROOP_SUPPLY_PER_YEAR: Record<"food" | "fuel" | "metal", number> = {
  food: TROOP_FOOD_PER_YEAR,
  fuel: TROOP_FUEL_PER_YEAR,
  metal: TROOP_METAL_PER_YEAR,
};

/** Metal (kt) that must be spent from the port per orbital-defence point repaired/built. */
export const DEFENSE_METAL_PER_POINT = 2;
/** Maximum orbital-defence points one world can repair/build per year. */
export const DEFENSE_REPAIR_PER_YEAR = 5;

/** Metal (kt) spent from the port stockpile to build one stationed warship hull. */
export const WARSHIP_METAL_COST = 190;
/** Fuel (kt) spent from the port stockpile to build one stationed warship hull. */
export const WARSHIP_FUEL_COST = 90;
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
): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  clampGarrison(sim, star);
  if (star.destroyed || star.owner < 0 || star.troops <= 0) return;

  const port = star.facilities.find((f) => f.kind === "port");
  let supplied = 1;
  for (const resource of ["food", "fuel", "metal"] as const) {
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
export function orbitalDefenseCap(sim: Simulation, star: Star): number {
  const has = (id: string) =>
    star.owner === 0 && sim.research.completed.includes(id);
  return has("relativistic-weapons") ? 350 : has("railgun-batteries") ? 200 : 125;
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
): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const cap = orbitalDefenseCap(sim, star);
  let defense = Math.max(0, finiteOrZero(star.defense));
  if (defense >= cap) {
    star.defense = cap;
    return;
  }
  const port = star.facilities.find((f) => f.kind === "port");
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
  star.warships = stationedHulls(star) + 1;
  return {
    ok: true,
    message: `Built one warship hull in orbit at ${star.name} (${star.warships} stationed).`,
  };
}

/** Tech strength multiplier for a faction's hulls, as in the original single-ship battle. */
function warshipTechFactor(sim: Simulation, factionId: number): number {
  return factionId === 0 && sim.research.completed.includes("kinetic-fleets")
    ? 2.2
    : 1.25;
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
}

const noOrbitalBattle: OrbitalBattleResult = {
  attackerHullsLost: 0,
  defenderHullsLost: 0,
  orbitalDamage: 0,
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
 * (`0.85 + rnd() * 0.5`, the original battle roll); defender power is
 * its hulls' strength plus its current defence points.
 *
 * Attrition is mutual and discrete in whole hulls: attacker damage
 * destroys defender hulls at `100 * defenderFactor` damage each, and
 * only once every defender hull is destroyed does any remaining
 * overflow damage destroy orbital points one-for-one (floored at zero
 * defence) — while hulls survive, the remainder is discarded (partial
 * damage to the next hull is not tracked); defender damage destroys
 * attacker hulls at `100 * attackerFactor` each. Destroyed defender
 * hulls decrement
 * `target.warships`; the caller accounts for destroyed attacker hulls
 * (its ships and their cargo). Defence damage persists in
 * `target.defense` and is rebuilt only by metal spending.
 *
 * Counts exactly one battle: `relation.battles` and `sim.conflicts`
 * each rise by one per call with arriving hulls (once per arriving ship).
 */
export function resolveOrbitalBattle(
  sim: Simulation,
  target: Star,
  attackerFactionId: number,
  arrivingWarships: number,
): OrbitalBattleResult {
  const arriving = Math.floor(Math.max(0, finiteOrZero(arrivingWarships)));
  if (
    !target ||
    target.destroyed ||
    target.owner < 0 ||
    attackerFactionId === target.owner ||
    !Number.isInteger(attackerFactionId) ||
    attackerFactionId < 0 ||
    arriving <= 0
  )
    return { ...noOrbitalBattle };

  const attackerFactor = warshipTechFactor(sim, attackerFactionId);
  const defenderFactor = warshipTechFactor(sim, target.owner);
  const defenderHulls = stationedHulls(target);
  const pointsBefore = Math.max(0, finiteOrZero(target.defense));

  const attackerRoll = 0.85 + seededDraw(sim) * 0.5;
  const attackerPower = arriving * ORBITAL_HULL_STRENGTH * attackerFactor * attackerRoll;
  const defenderPower =
    defenderHulls * ORBITAL_HULL_STRENGTH * defenderFactor + pointsBefore;

  const hullDamageThreshold = ORBITAL_HULL_STRENGTH * defenderFactor;
  const defenderHullsLost = Math.min(
    defenderHulls,
    Math.floor(attackerPower / hullDamageThreshold),
  );
  // Overflow reaches the orbital guns only once all defender hulls are
  // destroyed; while any survive, the remainder is discarded.
  const overflowDamage =
    defenderHullsLost < defenderHulls
      ? 0
      : attackerPower - defenderHullsLost * hullDamageThreshold;
  const orbitalDamage = Math.min(pointsBefore, Math.max(0, overflowDamage));
  const attackerHullsLost = Math.min(
    arriving,
    Math.floor(defenderPower / (ORBITAL_HULL_STRENGTH * attackerFactor)),
  );

  target.warships = defenderHulls - defenderHullsLost;
  target.defense = Math.max(0, pointsBefore - orbitalDamage);

  const relation = relationFor(sim, attackerFactionId, target.owner);
  if (relation) relation.battles++;
  sim.conflicts++;

  return { attackerHullsLost, defenderHullsLost, orbitalDamage };
}

function settleInvasionSupplies(sim: Simulation, star: Star, supplies: Cargo): void {
  const port = star.facilities.find((f) => f.kind === "port");
  if (port) {
    for (const resource of ["ore", "metal", "fuel", "food", "science"] as const)
      port.inventory[resource] += Math.max(0, finiteOrZero(supplies[resource]));
  } else {
    for (const resource of ["ore", "metal", "fuel", "food", "science"] as const)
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
 * cleared to zero): hulls are bare counts whose build materials were
 * already recorded as consumed at build/dispatch time, so clearing the
 * count needs no ledger entry and invents no material.
 * A star with no invasion is untouched.
 */
export function resolveGroundBattle(
  sim: Simulation,
  star: Star,
  dt: number,
): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const invasion = star.invasion;
  if (!invasion || star.destroyed) return;
  clampGarrison(sim, star);
  let invaders = Math.max(0, finiteOrZero(invasion.troops));
  if (
    !Number.isInteger(invasion.factionId) ||
    invasion.factionId < 0 ||
    invasion.factionId >= sim.factions.length
  ) {
    settleInvasionSupplies(sim, star, invasion.supplies);
    delete star.invasion;
    return;
  }
  if (invasion.factionId === star.owner || invaders <= 0) {
    if (invaders <= 0) {
      settleInvasionSupplies(sim, star, invasion.supplies);
      delete star.invasion;
    }
    return;
  }

  // Invader upkeep draws only on the invasion's own landed supplies.
  let supplied = 1;
  for (const resource of ["food", "fuel", "metal"] as const) {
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
      return;
    }
  }

  const defenders = star.troops;
  const defenderLoss = Math.min(
    defenders,
    invaders * GROUND_DEFENDER_LOSS_PER_INVADER_YEAR * dt,
  );
  const invaderLoss = Math.min(
    invaders,
    defenders * GROUND_INVADER_LOSS_PER_DEFENDER_YEAR * dt,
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
  sim.civilianWarDeaths += collateral;

  if (invaders <= 0) {
    // The invasion was destroyed or starved out; its leftover supplies stay on-world.
    settleInvasionSupplies(sim, star, invasion.supplies);
    delete star.invasion;
    return;
  }
  if (star.troops <= 0) {
    // Defender collapse: the survivors take the world as the new garrison,
    // clamped to the people actually left; phantom excess counts as lost.
    // The former owner's stationed hulls are destroyed with the collapse
    // and never transfer intact (their build materials were consumed at
    // build time, so no ledger entry is due for the cleared count).
    const supplies = invasion.supplies;
    star.owner = invasion.factionId;
    star.warships = 0;
    const capacity = Math.max(0, finiteOrZero(star.population));
    const stationed = Math.min(invaders, capacity);
    if (stationed < invaders) sim.troopsLost += invaders - stationed;
    star.troops = stationed;
    delete star.invasion;
    settleInvasionSupplies(sim, star, supplies);
  }
}
