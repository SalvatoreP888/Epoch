import {
  createNewGalaxy,
  createUnclaimedSystem,
  migrateSimulation,
  RESOURCES,
  SIMULATION_VERSION,
} from "./sim";
import { lookupSurveySystem } from "./atlas/SurveyCatalog";
import type { FactionRelation } from "./diplomacy";
import type { Simulation, Star } from "./sim";

/**
 * Hyperlane-web galaxies (1,000-1,400 stars) compact browser save encoding.
 *
 * A late-game chain galaxy owns hundreds of stars, each with five facilities,
 * several haulers, generated worlds carrying finite-mantle state, and ships
 * whose hyperlane routes can span dozens of hops. Serializing those objects
 * verbatim overflows the ~5 MB localStorage quota by ~year 6,000. The save
 * payload therefore uses compact positional records for chain galaxies only:
 *  - worlds: omitted; per-world mantle leftovers/consumed flags ride in a
 *    tiny `mantles` tuple list and worlds regenerate deterministically;
 *  - facilities/haulers: positional arrays expanded by migrateSimulation;
 *  - ships: uniform-year hyperlane hop routes become `hopIds` + `hopYears`.
 * Legacy galaxies keep the original stripped JSON shape.
 */
function compactChainStar(star: Star): Star {
  const out = {
    ...star,
    receipts: [],
    worlds: [],
    facilities: (star.facilities || []).map((facility) => [
      facility.id,
      facility.kind,
      facility.name,
      facility.inventory?.ore ?? 0,
      facility.inventory?.metal ?? 0,
      facility.inventory?.fuel ?? 0,
      facility.inventory?.food ?? 0,
      facility.inventory?.science ?? 0,
      facility.production,
      facility.reserves === undefined ? null : facility.reserves,
      facility.worldIndex,
      facility.location,
    ]),
    haulers: (star.haulers || []).map((hauler) => [
      hauler.id,
      hauler.name,
      hauler.origin,
      hauler.destination,
      hauler.cargo?.ore ?? 0,
      hauler.cargo?.metal ?? 0,
      hauler.cargo?.fuel ?? 0,
      hauler.cargo?.food ?? 0,
      hauler.cargo?.science ?? 0,
      hauler.progress,
      hauler.totalYears,
      hauler.originWorld,
      hauler.destinationWorld,
      hauler.mode,
      hauler.departureYear,
      hauler.arrivalYear,
      hauler.originPhase,
      hauler.destinationPhase,
    ]),
  } as unknown as Star & { mantles?: unknown[] };
  const mantles: Array<[number, number | null, number]> = [];
  for (const world of star.worlds || []) {
    if (world.mantleLeft !== undefined || world.consumed === true) {
      mantles.push([
        world.index,
        world.mantleLeft === undefined ? null : world.mantleLeft,
        world.consumed === true ? 1 : 0,
      ]);
    }
  }
  if (mantles.length > 0) out.mantles = mantles;
  else delete out.mantles;
  return out;
}

function compactShipRoute(ship: Simulation["ships"][number]) {
  const route = ship.route;
  const hops = route?.hops;
  if (!Array.isArray(hops) || hops.length <= 1) return ship;
  const firstYears = hops[0].years;
  if (!Number.isFinite(firstYears)) return ship;
  for (let i = 1; i < hops.length; i++) {
    if (hops[i].years !== firstYears || hops[i].from !== hops[i - 1].to)
      return ship;
  }
  const compactRoute = {
    ...route,
    hops: undefined,
    hopIds: [hops[0].from, ...hops.map((hop) => hop.to)],
    hopYears: firstYears,
  };
  return { ...ship, route: compactRoute } as unknown as Simulation["ships"][number];
}

const KEY = "epoch-galaxy-v1";
// An untouched catalog system is fully described by its seed and designation.
// The compact representation preserves exploration order even after thousands of visits.
function saveStar(star: Star, seed: number): Star | string {
  if (
    // Finite-mantle state lives only on the worlds array; never compact a
    // star carrying it away to a bare id (worlds are preserved for such
    // stars in saveGame, and compaction would silently drop them).
    (star.worlds || []).some(
      (w) => w.consumed === true || w.mantleLeft !== undefined,
    ) ||
    !star.id.startsWith("survey-") ||
    star.owner >= 0 ||
    star.destroyed ||
    star.population ||
    star.troops ||
    star.warships ||
    star.fleetHealth ||
    star.fortifications ||
    star.salvageMetal ||
    star.invasion ||
    star.defense ||
    star.facilities.length ||
    star.haulers.length ||
    star.receipts.length ||
    RESOURCES.some((r) => star.stocks[r] !== 0)
  )
    return star;
  const base = lookupSurveySystem(seed, star.id);
  if (
    !base ||
    star.name !== base.name ||
    star.type !== base.type ||
    star.x !== base.x ||
    star.y !== base.y ||
    star.planets !== base.planets ||
    star.richness !== base.richness ||
    star.habitability !== base.habitability ||
    star.region !== base.region ||
    star.regionName !== base.regionName
  )
    return star;
  return star.id;
}
export function loadGame(): Simulation {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (
        [1, 2, 3, 4, 5, SIMULATION_VERSION].includes(data.version) &&
        Array.isArray(data.sim.stars) &&
        Array.isArray(data.sim.techs) &&
        Array.isArray(data.sim.factions) &&
        Array.isArray(data.sim.ships) &&
        Array.isArray(data.sim.events) &&
        data.sim.ledger &&
        data.sim.research
      ) {
        data.sim.stars = data.sim.stars.map((saved: Star | string) => {
          if (typeof saved !== "string") return saved;
          const system = lookupSurveySystem(data.sim.seed, saved);
          if (!system) throw new Error("Unknown survey designation");
          return createUnclaimedSystem(data.sim.seed, system);
        });
        const saved = migrateSimulation(data.sim);
        if (saved) return saved;
      }
    }
  } catch {
    /* Start a fresh universe if storage is unavailable or invalid. */
  }
  return createNewGalaxy(randomGalaxySeed());
}
export function randomGalaxySeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}
/**
 * Autosave failure visibility: warn only on the first failure since the last
 * success (or the first failure ever), never on every 15-second retry.
 * `alreadyWarned` is the App's "failure already reported" flag, reset to
 * false by the next successful save.
 */
export function shouldWarnAutosaveFailure(alreadyWarned: boolean) {
  return !alreadyWarned;
}
export function saveGame(sim: Simulation) {
  try {
    // Strip on a clone only — never the live sim: autosave runs every 15s
    // against the live object, renderers index star.worlds directly, and
    // receipt() unshifts live receipts during ticks. Receipts are
    // display-only history, worlds regenerate deterministically from
    // seed+star on load (migration getWorlds), and relation event objects
    // duplicate entries already kept in sim.events, so all three are safe to
    // drop here and restore (or leave safely absent) in migration.
    // Receipts/worlds are emptied BEFORE saveStar runs, so its
    // receipts.length guard sees [] and a receipt-only survey star can still
    // compact to its id. Facilities (worldIndex drives regen repair),
    // haulers, stocks and everything else pass through untouched.
    // Exception: a star whose worlds carry finite-mantle state (any
    // consumed === true or mantleLeft !== undefined) keeps its worlds array
    // as-is — regenerated worlds would lose that state. The size impact is
    // tiny (a handful of numbers per affected star).
    const chainGalaxy = sim.galaxy === "chain";
    const stars = sim.stars.map((star) => {
      if (chainGalaxy) return saveStar(compactChainStar(star), sim.seed);
      const keepWorlds = (star.worlds || []).some(
        (w) => w.consumed === true || w.mantleLeft !== undefined,
      );
      const stripped = {
        ...star,
        receipts: [],
        worlds: keepWorlds ? star.worlds : [],
      };
      return saveStar(stripped, sim.seed);
    });
    const relations = sim.relations.map((relation) => {
      const stripped: FactionRelation = {
        factions: relation.factions,
        status: relation.status,
        sinceYear: relation.sinceYear,
        pressure: relation.pressure,
        grievance: relation.grievance,
        stalemateReviews: relation.stalemateReviews,
        exchanges: relation.exchanges,
        battles: relation.battles,
        quietReviews: relation.quietReviews,
      };
      if (relation.battlesAtReview !== undefined)
        stripped.battlesAtReview = relation.battlesAtReview;
      if (relation.ports !== undefined) stripped.ports = relation.ports;
      if (relation.lastIncident !== undefined)
        stripped.lastIncident = relation.lastIncident;
      if (relation.lastExchangeYear !== undefined)
        stripped.lastExchangeYear = relation.lastExchangeYear;
      if (relation.latest) stripped.latestId = relation.latest.id;
      else if (relation.latestId !== undefined)
        stripped.latestId = relation.latestId;
      if (relation.lastChange) stripped.lastChangeId = relation.lastChange.id;
      else if (relation.lastChangeId !== undefined)
        stripped.lastChangeId = relation.lastChangeId;
      return stripped;
    });
    localStorage.setItem(
      KEY,
      JSON.stringify({
        version: SIMULATION_VERSION,
        sim: {
          ...sim,
          stars,
          relations,
          ...(chainGalaxy
            ? { ships: sim.ships.map(compactShipRoute) }
            : {}),
        },
      }),
    );
    return true;
  } catch {
    return false;
  }
}
export function formatPopulation(n: number) {
  return n >= 1000
    ? `${(n / 1000).toFixed(1)}B`
    : `${n.toFixed(n < 10 ? 1 : 0)}M`;
}
const peopleFormatter = new Intl.NumberFormat("en-US");
/** Exact people count for small troop numbers (population units are millions). */
export function formatPeople(n: number) {
  if (!Number.isFinite(n) || n <= 0) return "0";
  return peopleFormatter.format(Math.round(n * 1_000_000));
}
/**
 * War Room troop counts: exact people below one million (so 40,000 troops
 * does not round away to "0.0M"), short population form at one million and up.
 */
export function formatTroopsDisplay(n: number) {
  if (!Number.isFinite(n) || n < 1) return formatPeople(n);
  return formatPopulation(n);
}
const tonnesDecimalFormatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
});
const tonnesWholeFormatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0,
});
export function formatTonnes(n: number) {
  return n >= 10000
    ? `${(n / 1000).toFixed(1)}k`
    : (n < 10 ? tonnesDecimalFormatter : tonnesWholeFormatter).format(n);
}
