/**
 * War upkeep and ground combat.
 *
 * Troops are a labeled subset of `Star.population` in the same units
 * (1.0 = 1,000,000 people): raising a garrison only relabels people,
 * while supply and battle losses remove people from both counts.
 * Orbital `defense` points are built works: they only change when
 * metal is actually spent from the port stockpile.
 *
 * Everything here is deterministic (no RNG draws) so chunked ticks and
 * whole ticks produce identical outcomes.
 */
import type { Cargo, Resource, Simulation, Star, ActionResult } from "./sim";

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

/** Ground-battle loss rates: troops lost per opposing troop-unit per year (deterministic). */
export const GROUND_INVADER_LOSS_PER_DEFENDER_YEAR = 0.3;
export const GROUND_DEFENDER_LOSS_PER_INVADER_YEAR = 0.2;
/** Civilian deaths as a fraction of total military deaths in a ground battle. */
export const GROUND_COLLATERAL_FRACTION = 0.25;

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
 * garrison and a landed invasion. Both sides lose soldiers in
 * proportion to the opposing force (defenders inflict more), and
 * civilians die separately as collateral. The world only changes
 * hands when the garrison collapses; surviving invaders then become
 * the new garrison and their remaining supplies enter the port.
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
    // Defender collapse: the survivors take the world as the new garrison.
    const supplies = invasion.supplies;
    star.owner = invasion.factionId;
    star.troops = invaders;
    delete star.invasion;
    settleInvasionSupplies(sim, star, supplies);
  }
}
