/** Long-horizon galaxy simulation. All material moves through explicit inventories. */
import {
  buildRelationIndex,
  canExport,
  diplomaticRangeYears,
  dispositionMilitarizationFloor,
  freighterSupplies,
  indexedRelationFor,
  initialRelations,
  newRelation,
  offerFor,
  relationFor,
  relationPairKey,
  warEnemiesOf,
  type DiplomaticEvent,
  type FactionRelation,
  type MilitaryOrder,
  type RelationIndex,
  type RelationStatus,
  type TradeOffer,
  type TradeVoyage,
} from "./diplomacy";
import {
  LIGHT_YEARS_PER_UNIT,
  LEGACY_SYSTEM_COUNT,
  PRIMARY_SYSTEM_COUNT,
  SURVEY_CAPACITY,
  initialLocation,
} from "./galacticSpace";
export {
  LIGHT_YEARS_PER_UNIT,
  GALAXY_DIAMETER_LY,
  GALAXY_RADIUS,
} from "./galacticSpace";
import { generateChainGalaxy, type ChainHomeSlot, type ChainStarSeed } from "./chainGalaxy";
import { initIdentity } from "./identity";
import { initialAlienRoster, startingChainPowers } from "./initialGalaxy";
import { initLeaders, onLeaderCapture, reviewLeaders } from "./leaders";
import {
  noteEvent,
  onCapture,
  onFactionFounded,
  onFirstContact,
  onRelationChange,
  onWorldConsumed,
} from "./story";
import { reviewEvents } from "./events";
import { occupationOutputFactor, reviewHomeFront } from "./homefront";
import { reviewCrisis } from "./crisis";
import { FACTION_CROWDING_CAP } from "./simApi";
import { applyNudge, type NudgeKind } from "./nudges";
import type {
  AlmanacEntry,
  BattleRecord,
  CrisisState,
  FactionIdentity,
  HomeFrontMeta,
  IdentityModifiers,
  Leader,
  LeaderMods,
  Occupation,
  SimApi,
  Site,
  WarRecord,
} from "./simApi";
export type {
  AlmanacEntry,
  BattleRecord,
  CrisisState,
  FactionIdentity,
  HomeFrontMeta,
  IdentityModifiers,
  Leader,
  LeaderMods,
  LeaderRole,
  Occupation,
  SimApi,
  Site,
  WarRecord,
} from "./simApi";
import {
  getWorlds,
  getFacilityWorld,
  getHaulerRoute,
  habitableWorldIndex,
  preferredWorld,
  shipActiveLeg,
  syncWorlds,
  worldPhase,
  makeOrbitEndpoint,
} from "./worlds";
import type {
  World,
  InterstellarRoute,
  RouteHop,
  TransportMode,
} from "./worlds";
import {
  canRefuelAt,
  chainJumpYears,
  chainJumpYearsForSpeed,
  fuelCapacityForKind,
  hopDistance,
  hopDistancesFrom,
  hopNetworkFor,
  laneGraph,
  planVoyage,
  planVoyagesFrom,
} from "./hyperlanes";
import {
  BEACHHEAD_SUPPLY_HORIZON_YEARS,
  BORDER_PRESSURE_PER_REVIEW,
  buildWarship,
  clampedGarrisonTroops,
  COLONY_METAL_FLOOR,
  consumeMilitarySupplies,
  consumeTransportSupplies,
  equipTroops,
  DEFENSE_METAL_PER_POINT,
  EXHAUSTION_REVIEWS_REQUIRED,
  EXHAUSTION_TRUCE_YEARS,
  FLEET_REPAIR_PER_YEAR,
  FORTIFICATION_BUILD_PER_YEAR,
  FORTIFICATION_CAP,
  factionMilitarization,
  fieldableForce,
  type FieldableForce,
  FRONTIER_NEIGHBOUR_COUNT,
  FRONT_PORT_FOOD_TARGET,
  FRONT_PORT_FUEL_TARGET,
  FRONT_PORT_METAL_TARGET,
  garrisonCapFractionWithNeighbours,
  GRIEVANCE_DECAY_PER_REVIEW,
  HOME_DEFENCE_CAP_RESERVE_FRACTION,
  HOME_DEFENCE_RESERVE_FRACTION,
  isFrontierStarWithNeighbours,
  MAX_INVASION_ORIGINS,
  MAX_TROOP_TRANSPORT_WAVES_PER_REVIEW,
  MILITARIZATION_DECAY_PER_REVIEW,
  MIN_HOME_DEFENCE_RESERVE,
  MIN_STAGING_POPULATION,
  nearestNeighbourSystems,
  nearestNeighbourSystemsMany,
  ORBITAL_BLOCKADE_THRESHOLD,
  REIGNITION_MILITARIZATION_WEIGHT,
  REIGNITION_PRESSURE_WEIGHT,
  REIGNITION_SCORE_THRESHOLD,
  RIVALRY_GRIEVANCE_EASE_THRESHOLD,
  RIVALRY_MILITARIZATION_EASE_THRESHOLD,
  repairOrbitalDefense,
  requiredEscortsForInvasion,
  sanitizedFortifications,
  stationedFleetHealth,
  syncFleetHealth,
  resolveGroundBattle,
  resolveOrbitalBattle,
  SALVAGE_RECOVERY_PER_YEAR,
  STALEMATE_QUIET_REVIEWS_REQUIRED,
  STATIONED_WARSHIP_CAP,
  stationedHulls,
  SUPPLY_CONVOYS_PER_REVIEW,
  SUPPLY_ORIGIN_FOOD_RESERVE,
  SUPPLY_ORIGIN_FUEL_RESERVE,
  SUPPLY_ORIGIN_METAL_RESERVE,
  reserveFlooredAdditionalTroops,
  suppliedTroopLimit,
  TROOP_FUEL_PER_YEAR,
  TROOP_FOOD_PER_YEAR,
  TROOP_METAL_PER_YEAR,
  troopTransportCargo,
  TROOP_TRANSPORT_CAPACITY,
  WAR_REVIEW_INTERVAL_YEARS,
  WARSHIP_BUILD_FUEL_RESERVE,
  WARSHIP_BUILD_METAL_RESERVE,
  WARSHIP_FUEL_COST,
  WARSHIP_METAL_COST,
} from "./war";
export {
  getWorlds,
  getFacilityWorld,
  getHaulerRoute,
  worldPhase,
  orbitalPosition,
} from "./worlds";
export type {
  World,
  WorldType,
  InterstellarRoute,
  OrbitEndpoint,
  TransportMode,
} from "./worlds";
export const RESOURCES = ["ore", "metal", "fuel", "food", "science"] as const;
export type Resource = (typeof RESOURCES)[number];
export type Cargo = Record<Resource, number>;
export const resourceLabels: Record<Resource, string> = {
  ore: "Raw ore",
  metal: "Alloys",
  fuel: "Deuterium",
  food: "Organics",
  science: "Research",
};
export const resourceUnits: Record<Resource, string> = {
  ore: "kt",
  metal: "kt",
  fuel: "kt",
  food: "kt",
  science: "RP",
};
export interface TerranTechFlags {
  "dyson-swarms": boolean;
  "synthetic-biology": boolean;
  "closed-cycle": boolean;
  "stellar-forges": boolean;
  "orbital-foundries": boolean;
  "helium-breeding": boolean;
  "deep-core": boolean;
  "posthuman": boolean;
  "distributed-minds": boolean;
  "autonomous-haulers": boolean;
  "fusion-torch": boolean;
  "ion-drives": boolean;
  "relativistic-weapons": boolean;
  "railgun-batteries": boolean;
}
export type FacilityKind = "mine" | "refinery" | "farm" | "port" | "lab";
export type ShipKind = "freighter" | "colony" | "warship" | "troopTransport";
export type Intervention =
  | "seed"
  | "independence"
  | "enrich"
  | "supernova"
  | "omen"
  | "relic"
  | "plague"
  | "blockade"
  | "whisper";
export type EventType =
  | "logistics"
  | "diplomacy"
  | "colony"
  | "founding"
  | "conflict"
  | "research"
  | "god"
  | "system"
  | "leader"
  | "event"
  | "crisis";
export interface Facility {
  id: string;
  kind: FacilityKind;
  name: string;
  inventory: Cargo;
  production: number;
  reserves?: number;
  worldIndex: number;
  location: "surface" | "orbit";
}
export interface Hauler {
  id: string;
  origin: string;
  destination: string;
  cargo: Cargo;
  progress: number;
  totalYears: number;
  name: string;
  originWorld: number;
  destinationWorld: number;
  mode: TransportMode;
  departureYear: number;
  arrivalYear: number;
  originPhase: number;
  destinationPhase: number;
}
export interface CargoReceipt {
  id: string;
  year: number;
  carrierId: string;
  carrierName: string;
  origin: string;
  destination: string;
  originWorld: number;
  destinationWorld: number;
  cargo: Cargo;
  mode: TransportMode | "interstellar";
}
export interface Invasion {
  factionId: number;
  troops: number;
  supplies: Cargo;
  /** Whole-siege invader battle losses since landing (battle-loss block only). */
  casualtiesTaken?: number;
  /** Whole-siege defender battle losses since landing (battle-loss block only). */
  defenderLossesDealt?: number;
  /** Whole-siege collateral civilian deaths since landing. */
  collateralTaken?: number;
  /** Whole-siege equipment salvage (kt) credited since landing. */
  salvageRecovered?: number;
  /** Sim year of the first landing that opened this siege. */
  landedYear?: number;
}
export interface Star {
  id: string;
  name: string;
  x: number;
  y: number;
  region: string;
  regionName: string;
  owner: number;
  type: string;
  planets: number;
  population: number;
  /** Stationed soldiers: a labeled subset of population, in the same million-person units. */
  troops: number;
  /** Stationed warship hulls held in orbit at this system. */
  warships: number;
  /** Total health points of the stationed hulls (100 per full hull); see stationedFleetHealth. */
  fleetHealth: number;
  /** Scavenged wreck/equipment metal (kt) pooled at this system; recovered through its port. Counted in materialTotals, never in stocks. */
  salvageMetal: number;
  /** Landed enemy force, present from Task 2 invasions; its troops count in population. */
  invasion?: Invasion;
  humanShare: number;
  stocks: Cargo;
  facilities: Facility[];
  haulers: Hauler[];
  richness: number;
  habitability: number;
  /** Built orbital-defence points. Only metal spending changes them; never free growth. */
  defense: number;
  /** Ground fortification points (cap 200). Built with port metal; eroded by sieges, halved by capture. */
  fortifications: number;
  destroyed: boolean;
  worlds: World[];
  receipts: CargoReceipt[];
  settlement?: { factionId: number; originId: string; event: SimEvent };
  /** Occupation state on a captured world; absent on normally held systems. */
  occupation?: Occupation;
  /** Named-fleet battle honors awarded to this system's defenders. */
  fleetHonors?: string[];
  /** 0..100 fleet experience level accumulated from battles. */
  fleetVeterancy?: number;
}
/** Chain galaxies use the three-power rules (no new factions, no crisis spawns). */
export function isThreePowerGalaxy(sim: Simulation): boolean {
  return sim.galaxy === "chain";
}

/** True for the Great Hive (ravenous Tyranid-style swarm) in a three-power galaxy. */
export function isHiveFaction(faction: Faction | undefined): boolean {
  return faction?.archetype === "hive";
}

export interface Faction {
  id: number;
  name: string;
  color: string;
  description: string;
  home: string;
  disposition: string;
  /** Militarization in [0,1]: ratchets up with fighting, decays slowly in peace to the disposition floor. */
  militarization: number;
  lineage: "human" | "alien";
  /** Starting archetype in the three-power chain galaxy; legacy factions leave it unset. */
  archetype?: "human" | "machine" | "hive";
  drive?: number;
  founding?: { parentId?: number; event: SimEvent };
  /** Empire identity card (origin, civics, traits, doctrine, tech deck). */
  identity?: FactionIdentity;
  /** Multiplicative identity/doctrine modifiers; all 1 = neutral. */
  mods?: IdentityModifiers;
  /** Multiplicative leader modifiers; all 1 = neutral. */
  leaderMods?: LeaderMods;
  /** 0..100 public support for war; 60 is the neutral default. */
  warSupport?: number;
  /** Snapshot the home-front module carries between two-year reviews. */
  homeFront?: HomeFrontMeta;
}
export interface Ship {
  id: string;
  name: string;
  origin: string;
  destination: string;
  owner: number;
  kind: ShipKind;
  cargo: Cargo;
  progress: number;
  totalYears: number;
  population: number;
  /** Embarked soldiers in population units; only troop transports carry these. */
  troops?: number;
  humanShare: number;
  health: number;
  originWorld: number;
  destinationWorld: number;
  departureYear: number;
  arrivalYear: number;
  route: InterstellarRoute;
  trade?: TradeVoyage;
  militaryOrder?: MilitaryOrder;
  /** Hyperlane jump charges remaining (absent on legacy direct crossings). */
  fuel?: number;
  /** Maximum hyperlane jump charges carried. */
  fuelCapacity?: number;
  /** True while waiting at a waypoint for deuterium to refuel. */
  waitingForFuel?: boolean;
}
export interface SimEvent {
  id: number;
  year: number;
  type: EventType;
  message: string;
  starId?: string;
  phenomenon?: "nova" | "settlement" | "engagement" | "enrichment";
  diplomacy?: DiplomaticEvent;
}
export interface Tech {
  id: string;
  name: string;
  category: "Propulsion" | "Industry" | "Society" | "Warfare";
  tier: number;
  prerequisites: string[];
  cost: Cargo;
  duration: number;
  description: string;
  cruiseSpeed?: number;
}
export const SIMULATION_VERSION = 6;
export interface Simulation {
  version: typeof SIMULATION_VERSION;
  /** Present on the new hyperlane-web spiral galaxy; legacy saves omit it. */
  galaxy?: "chain";
  seed: number;
  rng: number;
  year: number;
  stars: Star[];
  factions: Faction[];
  relations: FactionRelation[];
  ships: Ship[];
  events: SimEvent[];
  techs: Tech[];
  research: { active: string | null; progress: number; completed: string[] };
  ledger: { initial: Cargo; produced: Cargo; consumed: Cargo };
  /** Cumulative soldiers lost, in population units (1.0 = 1,000,000 people). */
  troopsLost: number;
  /** Cumulative kt of ore mined by breaking down barren worlds (finite mantles). */
  barrenOreExtracted: number;
  /** Cumulative civilians lost to war, in population units. */
  civilianWarDeaths: number;
  conflicts: number;
  nextId: number;
  remainder: number;
  nextAutonomy: number;
  /** Year of the next two-year war review (mobilization, invasions, supply, war termination/reignition). */
  nextWarReview: number;
  almanac: AlmanacEntry[];
  leaders: Leader[];
  sites: Site[];
  wars: WarRecord[];
  battles: BattleRecord[];
  era: number;
  nextSeasonYear: number;
  crisis?: CrisisState;
}
export interface ActionResult {
  ok: boolean;
  message: string;
}
export interface Stats {
  population: number;
  inhabited: number;
  ships: number;
  inTransit: number;
  stockpile: number;
  year: number;
  conflicts: number;
  researched: number;
  /**
   * Troops under arms in population units: garrisons on undestroyed worlds
   * plus landed invasion troops plus troops embarked aboard ships.
   */
  troops: number;
  /** Warship hulls: stationed in orbit plus warship ships in transit or returning. */
  warships: number;
  /** Cumulative soldier losses in population units, from the simulation counter. */
  troopsLost: number;
  /** Cumulative civilian war deaths in population units, from the simulation counter. */
  civilianWarDeaths: number;
  /** Cumulative kt of ore mined by breaking down barren worlds, from the simulation counter. */
  barrenOreExtracted: number;
  /** Worlds broken down for materials: derived count of consumed worlds across all stars. */
  barrenWorldsConsumed: number;
}
export const emptyCargo = (): Cargo => ({
  ore: 0,
  metal: 0,
  fuel: 0,
  food: 0,
  science: 0,
});
const cargo = (value: Partial<Cargo>): Cargo => ({ ...emptyCargo(), ...value });
const sumCargo = (a: Cargo) => RESOURCES.reduce((n, k) => n + a[k], 0);
const rnd = (s: Simulation) => {
  let t = (s.rng += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const distanceLY = (
  a: Pick<Star, "x" | "y">,
  b: Pick<Star, "x" | "y">,
) => Math.hypot(a.x - b.x, a.y - b.y) * LIGHT_YEARS_PER_UNIT;
export function shipSpeed(sim: Simulation, owner = 0): number {
  if (owner !== 0) return sim.factions[owner]?.drive ?? 0.23;
  return sim.techs.reduce(
    (speed, tech) => tech.cruiseSpeed && sim.research.completed.includes(tech.id)
      ? Math.max(speed, tech.cruiseSpeed)
      : speed,
    0.2,
  );
}
export function yearsFrom(distance: number, speed: number): number {
  return Math.max(2, distance / speed);
}
export function travelYears(
  sim: Simulation,
  origin: Star,
  destination: Star,
  owner = origin.owner,
): number {
  if (sim.galaxy === "chain") {
    const hops = hopDistance(sim, origin.id, destination.id);
    if (Number.isFinite(hops))
      return hops === 0 ? 0 : hops * chainJumpYears(sim, owner);
  }
  return yearsFrom(distanceLY(origin, destination), shipSpeed(sim, owner));
}
export function getInventory(star: Star): Cargo {
  const c = emptyCargo();
  for (const f of star.facilities)
    for (const r of RESOURCES) c[r] += f.inventory[r];
  return c;
}
/** Salvage pool read sanitized (finite, >= 0): a corrupt pool counts as empty everywhere. */
const sanitizedSalvageMetal = (star: Star): number =>
  Number.isFinite(star.salvageMetal) ? Math.max(0, star.salvageMetal) : 0;
export function materialTotals(sim: Simulation): Cargo {
  const c = emptyCargo();
  const add = (v: Cargo) =>
    RESOURCES.forEach((r) => {
      c[r] += v[r];
    });
  for (const star of sim.stars) {
    star.facilities.forEach((f) => add(f.inventory));
    star.haulers.forEach((h) => add(h.cargo));
    if (star.invasion) add(star.invasion.supplies);
    // Pooled salvage is real metal in the world (un-consumed at credit
    // time), so it counts here — but never as a facility stock.
    c.metal += sanitizedSalvageMetal(star);
  }
  sim.ships.forEach((s) => add(s.cargo));
  return c;
}
function produce(
  sim: Simulation,
  into: Cargo,
  resource: Resource,
  amount: number,
) {
  into[resource] += amount;
  sim.ledger.produced[resource] += amount;
}
function consume(
  sim: Simulation,
  from: Cargo,
  resource: Resource,
  amount: number,
) {
  const v = Math.min(from[resource], amount);
  from[resource] -= v;
  sim.ledger.consumed[resource] += v;
  return v;
}
let storyNoteActive = false;
function log(
  sim: Simulation,
  type: EventType,
  message: string,
  starId?: string,
  phenomenon?: SimEvent["phenomenon"],
  diplomacy?: DiplomaticEvent,
) {
  const event: SimEvent = {
    id: sim.nextId++,
    year: sim.year,
    type,
    message,
    ...(starId && { starId }),
    ...(phenomenon && { phenomenon }),
    ...(diplomacy && { diplomacy }),
  };
  sim.events.unshift(event);
  if (sim.events.length > 120) sim.events.length = 120;
  // Story hook: noteEvent must never call api.log (it runs inside log). The
  // re-entrancy guard also skips nested hook calls if a module logs anyway.
  if (!storyNoteActive) {
    storyNoteActive = true;
    try {
      noteEvent(sim, event);
    } finally {
      storyNoteActive = false;
    }
  }
  return event;
}
function facilities(id: string, developed = false): Facility[] {
  const result: Array<Omit<Facility, "worldIndex" | "location">> = [
    {
      id: `${id}-mine`,
      kind: "mine",
      name: "Mantle extraction complex",
      inventory: cargo({ ore: developed ? 380 : 70 }),
      production: developed ? 24 : 8,
      reserves: developed ? 120000 : 45000,
    },
    {
      id: `${id}-refinery`,
      kind: "refinery",
      name: "Planetary foundry",
      inventory: cargo({ ore: 100, metal: 60, fuel: 30 }),
      production: developed ? 14 : 6,
    },
    {
      id: `${id}-farm`,
      kind: "farm",
      name: "Biosphere cultivators",
      inventory: cargo({ food: developed ? 480 : 160 }),
      production: developed ? 22 : 10,
    },
    {
      id: `${id}-port`,
      kind: "port",
      name: "Orbital freight terminal",
      inventory: cargo({
        metal: developed ? 1450 : 500,
        fuel: developed ? 650 : 250,
        food: developed ? 850 : 350,
      }),
      production: 0,
    },
    {
      id: `${id}-lab`,
      kind: "lab",
      name: "Applied sciences institute",
      inventory: cargo({
        metal: developed ? 180 : 45,
        fuel: developed ? 85 : 25,
        food: 90,
        science: developed ? 120 : 25,
      }),
      production: developed ? 2.8 : 0.8,
    },
  ];
  return result.map((f) => ({
    ...f,
    worldIndex: 0,
    location: f.kind === "port" ? "orbit" : "surface",
  }));
}
function placeFacilities(star: Star): void {
  for (const f of star.facilities) {
    f.worldIndex = preferredWorld(star, f.kind);
    f.location = f.kind === "port" ? "orbit" : "surface";
  }
  syncWorlds(star);
}
function portWorld(star: Star): number {
  const port = star.facilities.find((f) => f.kind === "port");
  return port ? getFacilityWorld(star, port) : preferredWorld(star, "port");
}
function routeFields(
  sim: Simulation,
  origin: Star,
  destination: Star,
  departureYear: number,
  totalYears: number,
  hops?: RouteHop[],
) {
  const originWorld = portWorld(origin),
    destinationWorld = portWorld(destination),
    arrivalYear = departureYear + totalYears;
  return {
    originWorld,
    destinationWorld,
    departureYear,
    arrivalYear,
    route: {
      origin: makeOrbitEndpoint(origin, originWorld, departureYear),
      destination: makeOrbitEndpoint(
        destination,
        destinationWorld,
        arrivalYear,
      ),
      ...(hops !== undefined && {
        hops: hops.map((hop) => ({
          from: hop.from,
          to: hop.to,
          years: hop.years,
        })),
      }),
    },
  };
}
export function getShipRemainingDistance(sim: Simulation, ship: Ship): number {
  if (sim.galaxy === "chain") {
    const jumpYears = chainJumpYears(sim, ship.owner);
    const hops = ship.route?.hops;
    if (Array.isArray(hops) && hops.length > 0) {
      const leg = shipActiveLeg(ship);
      let remainingHops = 0;
      for (let i = leg.index; i < hops.length; i++)
        remainingHops += i === leg.index ? 1 - leg.progress : 1;
      return remainingHops * jumpYears;
    }
    return Math.max(0, 1 - ship.progress) * jumpYears;
  }
  const hops = ship.route?.hops;
  if (Array.isArray(hops) && hops.length > 0) {
    const byId = new Map(sim.stars.map((star) => [star.id, star]));
    const leg = shipActiveLeg(ship);
    let remaining = 0;
    for (let i = leg.index; i < hops.length; i++) {
      const from = byId.get(hops[i].from);
      const to = byId.get(hops[i].to);
      if (!from || !to) continue;
      const distance = distanceLY(from, to);
      remaining += i === leg.index ? distance * (1 - leg.progress) : distance;
    }
    return remaining;
  }
  const origin = sim.stars.find((s) => s.id === ship.origin),
    destination = sim.stars.find((s) => s.id === ship.destination);
  return origin && destination
    ? distanceLY(origin, destination) * Math.max(0, 1 - ship.progress)
    : 0;
}
function receipt(star: Star, value: CargoReceipt) {
  star.receipts.unshift(value);
  if (star.receipts.length > 24) star.receipts.length = 24;
}
const TECH_DATA: Array<
  [string, string, Tech["category"], number, string[], number, string]
> = [
  [
    "closed-cycle",
    "Closed-cycle habitats",
    "Society",
    1,
    [],
    35,
    "Recycle atmospheric and biological resources. Population consumes 30% less food.",
  ],
  [
    "autonomous-haulers",
    "Autonomous haulers",
    "Industry",
    1,
    [],
    30,
    "Double surface cargo capacity. Every shipment still travels between facilities.",
  ],
  [
    "deep-vein-prospecting",
    "Deep-vein prospecting",
    "Industry",
    1,
    [],
    25,
    "Survey crews find deeper ore veins everywhere. Every mine produces 50% more ore, and worked-out veins slowly refill.",
  ],
  [
    "orbital-strip-mining",
    "Orbital strip mining",
    "Industry",
    2,
    ["deep-vein-prospecting"],
    45,
    "Open-pit mining from orbit doubles ore production. Every mine in the galaxy gains 5,000 kt of newly mapped reserves.",
  ],
  [
    "planetary-shattering",
    "Planetary shattering",
    "Industry",
    3,
    ["orbital-strip-mining"],
    75,
    "Break down barren, useless worlds to harvest their ore instead of leaving them empty. Every mine gains 20,000 kt of reserves, and unclaimed systems grow richer.",
  ],
  [
    "mantle-forge-harvesting",
    "Mantle forge harvesting",
    "Industry",
    4,
    ["planetary-shattering"],
    115,
    "Breaking down barren worlds yields twice as much ore, and empty veins refill faster.",
  ],
  [
    "galactic-quarry-network",
    "Galactic quarry network",
    "Industry",
    5,
    ["mantle-forge-harvesting"],
    165,
    "Breaking down barren worlds across the whole galaxy yields three times as much ore. Empty veins refill fastest of all.",
  ],
  [
    "orbital-foundries",
    "Orbital foundries",
    "Industry",
    2,
    ["autonomous-haulers"],
    65,
    "Improve planetary alloy conversion by 50%. Feedstock must reach a refinery.",
  ],
  [
    "generation-ships",
    "Generation vessels",
    "Society",
    2,
    ["closed-cycle"],
    90,
    "Sustainable ships carry four times as many colonists across generations.",
  ],
  [
    "railgun-batteries",
    "Railgun batteries",
    "Warfare",
    1,
    [],
    45,
    "Fortify every inhabited Terran system against incoming hostile fleets.",
  ],
  [
    "deep-core",
    "Deep-core extraction",
    "Industry",
    2,
    ["autonomous-haulers"],
    70,
    "Mine through the planetary crust. Raw ore extraction increases by 60%.",
  ],
  [
    "helium-breeding",
    "Helium-3 breeding",
    "Industry",
    3,
    ["orbital-foundries", "deep-core"],
    120,
    "Recover twice as much fuel per batch of refined ore.",
  ],
  [
    "synthetic-biology",
    "Synthetic biospheres",
    "Society",
    3,
    ["generation-ships"],
    135,
    "Engineered ecosystems double food production across settled worlds.",
  ],
  [
    "kinetic-fleets",
    "Kinetic fleet doctrine",
    "Warfare",
    2,
    ["railgun-batteries", "ion-drives"],
    95,
    "Terran warships gain a decisive combat advantage in contested systems.",
  ],
  [
    "stellar-forges",
    "Stellar forges",
    "Industry",
    4,
    ["helium-breeding", "synthetic-biology"],
    290,
    "Highly automated orbital industry triples metal yield from delivered ore.",
  ],
  [
    "distributed-minds",
    "Distributed minds",
    "Society",
    4,
    ["synthetic-biology", "fusion-torch"],
    250,
    "A network of autonomous research civilizations doubles scientific production.",
  ],
  [
    "relativistic-weapons",
    "Relativistic projectiles",
    "Warfare",
    3,
    ["kinetic-fleets", "fusion-torch"],
    210,
    "Planetary defense power doubles at a terrible material cost.",
  ],
  [
    "dyson-swarms",
    "Dyson swarms",
    "Industry",
    4,
    ["stellar-forges", "antimatter"],
    500,
    "Vast collector constellations accelerate all industrial production by 50%.",
  ],
  [
    "posthuman",
    "Posthuman diaspora",
    "Society",
    4,
    ["distributed-minds", "antimatter"],
    600,
    "A civilization capable of thriving across millennia. Population growth doubles.",
  ],
];
const PROPULSION_DATA = [
  {
    id: "ion-drives",
    name: "Ion propulsion",
    cruiseSpeed: 0.4,
    duration: 20,
    cost: { metal: 50, fuel: 22, science: 60 },
    description: "Electrostatic drives halve the cruise time of new Terran crossing legs.",
  },
  {
    id: "nuclear-pulse",
    name: "Nuclear pulse engines",
    cruiseSpeed: 0.75,
    duration: 30,
    cost: { metal: 75, fuel: 30, science: 85 },
    description: "Pulse engines bring neighboring systems within a few years of departure.",
  },
  {
    id: "fusion-torch",
    name: "Fusion torch drives",
    cruiseSpeed: 0.95,
    duration: 45,
    cost: { metal: 100, fuel: 40, science: 120 },
    description: "A sustained fusion torch carries new Terran flights close to light speed.",
  },
  {
    id: "antimatter",
    name: "Antimatter drive",
    cruiseSpeed: 120,
    duration: 60,
    cost: { metal: 140, fuel: 50, science: 160 },
    description: "Antimatter containment powers the first faster-than-light crossings between regions.",
  },
  {
    id: "warp-drive",
    name: "Warp drive",
    cruiseSpeed: 1500,
    duration: 75,
    cost: { metal: 170, fuel: 65, science: 180 },
    description: "A sustained warp field opens routes across the full galactic disk.",
  },
];
function technologies(): Tech[] {
  const propulsion = PROPULSION_DATA.map<Tech>((tech, i) => ({
    ...tech,
    category: "Propulsion",
    tier: i + 1,
    prerequisites: i > 0 ? [PROPULSION_DATA[i - 1].id] : [],
    cost: cargo(tech.cost),
  }));
  const other = TECH_DATA.map<Tech>(([id, name, category, tier, prerequisites, duration, description]) => ({
    id, name, category, tier, prerequisites: [...prerequisites], duration, description,
    cost: cargo({
      metal: Math.round(65 * tier ** 2.2),
      fuel: Math.round(28 * tier ** 2.3),
      science: Math.round(90 * tier ** 2.5),
    }),
  }));
  return [...propulsion, ...other].sort((a, b) => a.tier - b.tier);
}
const stellarTypes = [
  "G-type main sequence",
  "K-type orange dwarf",
  "M-type red dwarf",
  "F-type main sequence",
  "A-type white star",
  "B-type blue giant",
] as const;

export interface SurveySystem {
  id: string;
  name: string;
  x: number;
  y: number;
  type: string;
  planets: number;
  richness: number;
  habitability: number;
  region?: string;
  regionName?: string;
}

export function createUnclaimedSystem(seed: number, data: SurveySystem): Star {
  const star: Star = {
    ...data,
    region: data.region ?? "outer-survey",
    regionName: data.regionName ?? "Outer Survey",
    owner: -1,
    population: 0,
    troops: 0,
    warships: 0,
    fleetHealth: 0,
    salvageMetal: 0,
    humanShare: 0,
    defense: 0,
    fortifications: 0,
    destroyed: false,
    facilities: [],
    haulers: [],
    worlds: [],
    receipts: [],
    stocks: emptyCargo(),
  };
  getWorlds({ seed }, star);
  return star;
}

/** Materialize a catalog entry for inspection or dispatch. Repeated visits retain its history. */
export function surveySystem(sim: Simulation, data: SurveySystem): Star {
  if (!/^survey-[a-z0-9-]+$/i.test(data.id))
    throw new RangeError("Invalid survey designation");
  const known = sim.stars.find((s) => s.id === data.id);
  if (known) return known;
  if (
    !data.name ||
    !data.type ||
    !Number.isFinite(data.x) ||
    !Number.isFinite(data.y) ||
    !Number.isInteger(data.planets) ||
    data.planets < 1 ||
    data.planets > 12 ||
    !Number.isFinite(data.richness) ||
    data.richness < 0 ||
    !Number.isFinite(data.habitability) ||
    data.habitability < 0 ||
    data.habitability > 1
  )
    throw new RangeError("Invalid survey system");
  if (sim.stars.length >= PRIMARY_SYSTEM_COUNT + SURVEY_CAPACITY)
    throw new RangeError("Survey catalog is full");
  const star = createUnclaimedSystem(sim.seed, data);
  sim.stars.push(star);
  return star;
}

function addOuterBeacons(sim: Simulation) {
  const names = [
    "Ilyra",
    "Solas",
    "Taygeta",
    "Rhen",
    "Cyrene",
    "Matar",
    "Nashira",
    "Orison",
    "Sadalachbia",
    "Zaurak",
    "Cursa",
    "Kitalpha",
    "Dabih",
    "Heze",
    "Sarin",
    "Asellus",
    "Kuma",
    "Alwaid",
    "Gienah",
    "Dheneb",
    "Tureis",
    "Misam",
    "Talitha",
    "Ancha",
    "Tarazed",
    "Tania",
    "Baten",
    "Gomeisa",
    "Albali",
    "Sulafat",
    "Thabit",
    "Nembus",
    "Merga",
    "Kornephoros",
    "Kraz",
    "Eltarf",
    "Tyl",
    "Homam",
    "Sualocin",
    "Denebola Minor",
    "Alfirk",
    "Biham",
    "Izar",
    "Alula",
    "Mintaka",
    "Dalim",
    "Yed",
    "Alya",
    "Maia",
    "Electra",
    "Celaeno",
    "Pleione",
    "Merope",
    "Sterope",
    "Atlas",
    "Alcyone",
    "Sabik",
    "Grafias",
    "Botein",
    "Alphirk",
    "Wazn",
    "Unurgunite",
    "Turais",
    "Eltanin Minor",
  ];
  for (let i = LEGACY_SYSTEM_COUNT; i < PRIMARY_SYSTEM_COUNT; i++) {
    // Survey generation uses an independent seed stream and never changes simulation events.
    let state = (sim.seed ^ Math.imul(i + 1, 1640531527)) >>> 0;
    const draw = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const n = i - LEGACY_SYSTEM_COUNT;
    sim.stars.push(
      createUnclaimedSystem(sim.seed, {
        id: `beacon-${n}`,
        name: names[n],
        ...initialLocation(sim.seed, i),
        type: stellarTypes[Math.floor(draw() * stellarTypes.length)],
        planets: 1 + Math.floor(draw() * 9),
        richness: 0.65 + draw() * 1.2,
        habitability: draw() * 0.85,
      }),
    );
  }
}

/**
 * Seed the nine starting alien civilizations (3 major home powers + 6 minor
 * single-world pockets) from the fixed deterministic roster. Never draws from
 * `sim.rng`: identities and rulers hash seed + faction id, and all roster data
 * is static. Invalid, duplicate or already-claimed home stars are skipped.
 */
function seedInitialAlienCivilizations(sim: Simulation): void {
  const claimed = new Set<number>();
  for (const entry of initialAlienRoster(sim.seed)) {
    if (
      !Number.isInteger(entry.starIndex) ||
      entry.starIndex < 0 ||
      entry.starIndex >= PRIMARY_SYSTEM_COUNT ||
      claimed.has(entry.starIndex)
    )
      continue;
    const star = sim.stars[entry.starIndex];
    if (!star || star.id !== entry.starId || star.owner >= 0 || star.destroyed)
      continue;
    claimed.add(entry.starIndex);
    const id = sim.factions.length;
    star.owner = id;
    star.population = entry.population;
    star.troops = 0;
    star.warships = 0;
    star.fleetHealth = 0;
    star.fortifications = 0;
    star.humanShare = 0;
    star.defense = entry.defense;
    delete star.invasion;
    star.salvageMetal = 0;
    star.haulers = [];
    star.receipts = [];
    star.facilities = facilities(star.id, entry.developed);
    placeFacilities(star);
    star.habitability = Math.max(0.75, star.habitability);
    syncHabitableWorld(star);
    star.stocks = getInventory(star);
    syncWorlds(star);
    const faction: Faction = {
      id,
      name: entry.name,
      color: entry.color,
      description: entry.description,
      home: star.id,
      disposition: entry.disposition,
      militarization: dispositionMilitarizationFloor(entry.disposition),
      lineage: "alien",
      drive: entry.drive,
      warSupport: 60,
      homeFront: { battles: 0, systems: 0 },
    };
    for (const existing of sim.factions)
      sim.relations.push(newRelation(existing.id, id, sim.year));
    sim.factions.push(faction);
    const event = log(
      sim,
      "founding",
      `${entry.name} holds ${star.name}, an old power of ${star.regionName}.`,
      star.id,
      "settlement",
    );
    faction.founding = { event };
    initIdentity(sim, faction);
    initLeaders(sim, faction);
    onFactionFounded(sim, faction, star);
  }
}

export function createSimulation(
  seed = 7,
  options: { initialAliens?: boolean } = {},
): Simulation {
  const sim: Simulation = {
    version: SIMULATION_VERSION,
    seed,
    rng: seed,
    year: 2200,
    stars: [],
    factions: [
      {
        id: 0,
        name: "Terran Union",
        color: "#8bc5b1",
        description:
          "Humanity’s first interstellar civilization, founded in the Solar System.",
        home: "sol",
        disposition: "Expansionist",
        militarization: dispositionMilitarizationFloor("Expansionist"),
        lineage: "human",
        homeFront: { battles: 0, systems: 0 },
      },
    ],
    relations: [],
    ships: [],
    events: [],
    techs: technologies(),
    research: { active: null, progress: 0, completed: [] },
    ledger: {
      initial: emptyCargo(),
      produced: emptyCargo(),
      consumed: emptyCargo(),
    },
    troopsLost: 0,
    barrenOreExtracted: 0,
    civilianWarDeaths: 0,
    conflicts: 0,
    nextId: 1,
    remainder: 0,
    nextAutonomy: 2212,
    nextWarReview: 2202,
    almanac: [],
    leaders: [],
    sites: [],
    wars: [],
    battles: [],
    era: 0,
    nextSeasonYear: 2360,
  };
  initIdentity(sim, sim.factions[0]);
  initLeaders(sim, sim.factions[0]);
  sim.factions[0].warSupport ??= 60;
  const names = [
    "Sol",
    "Arcturus",
    "Vega",
    "Tau Ceti",
    "Proxima Centauri",
    "Alpha Centauri",
    "Sirius",
    "Barnard’s Star",
    "Epsilon Eridani",
    "Ross 128",
    "Luyten",
    "Wolf 359",
    "Kepler-186",
    "Altair",
    "Rigel",
    "Deneb",
    "Antares",
    "Aldebaran",
    "Capella",
    "Procyon",
    "Betelgeuse",
    "Achernar",
    "Fomalhaut",
    "Bellatrix",
    "Polaris",
    "Spica",
    "Algol",
    "Mira",
    "Alnilam",
    "Castor",
    "Pollux",
    "Regulus",
    "Alhena",
    "Shaula",
    "Sargas",
    "Dubhe",
    "Mizar",
    "Alcor",
    "Alkaid",
    "Alioth",
    "Merak",
    "Phecda",
    "Megrez",
    "Rasalhague",
    "Enif",
    "Markab",
    "Scheat",
    "Algenib",
    "Alpheratz",
    "Mirach",
    "Almach",
    "Hamal",
    "Sheratan",
    "Menkar",
    "Diphda",
    "Sadalmelik",
    "Sadalsuud",
    "Ankaa",
    "Caph",
    "Schedar",
    "Ruchbah",
    "Segin",
    "Navi",
    "Eltanin",
    "Rastaban",
    "Thuban",
    "Kochab",
    "Pherkad",
    "Zosma",
    "Denebola",
    "Algieba",
    "Vindemiatrix",
    "Porrima",
    "Zavijava",
    "Zubenelgenubi",
    "Zubeneschamali",
    "Dschubba",
    "Acrab",
    "Girtab",
    "Kaus Australis",
    "Nunki",
    "Ascella",
    "Alnair",
    "Peacock",
    "Atria",
    "Rigil Kentaurus",
    "Hadar",
    "Mimosa",
    "Acrux",
    "Gacrux",
    "Naos",
    "Wezen",
    "Adhara",
    "Aludra",
    "Muliphein",
    "Unukalhai",
  ];
  for (let i = 0; i < LEGACY_SYSTEM_COUNT; i++) {
    const id = i < 4 ? ["sol", "arcturus", "vega", "tau-ceti"][i] : `star-${i}`;
    const home = i === 0;
    const star: Star = {
      id,
      name: names[i],
      ...initialLocation(seed, i),
      owner: home ? 0 : -1,
      type:
        i === 0
          ? stellarTypes[0]
          : stellarTypes[Math.floor(rnd(sim) * stellarTypes.length)],
      planets: i === 0 ? 8 : 1 + Math.floor(rnd(sim) * 9),
      population: home ? 8400 : 0,
      troops: 0,
      warships: 0,
      fleetHealth: 0,
      salvageMetal: 0,
      humanShare: home ? 1 : 0,
      stocks: emptyCargo(),
      facilities: home ? facilities(id, true) : [],
      haulers: [],
      richness: 0.65 + rnd(sim) * 1.2,
      habitability: i === 0 ? 0.96 : 0.12 + rnd(sim) * 0.85,
      defense: home ? 125 : 0,
      fortifications: 0,
      destroyed: false,
      worlds: [],
      receipts: [],
    };
    getWorlds(sim, star);
    placeFacilities(star);
    star.stocks = getInventory(star);
    sim.stars.push(star);
  }
  addOuterBeacons(sim);
  const sol = sim.stars[0];
  dispatchShip(sim, sol.id, sim.stars[4].id, "colony");
  const byKind = (kind: FacilityKind) =>
    sol.facilities.find((f) => f.kind === kind)!;
  startHauler(sim, sol, byKind("mine"), byKind("refinery"), HAULER_ORE_MANIFEST, 180);
  startHauler(sim, sol, byKind("refinery"), byKind("port"), HAULER_REFINERY_PORT_MANIFEST);
  // Task 8: mirrors the raised farm->port food ceiling in simulateWorld.
  startHauler(sim, sol, byKind("farm"), byKind("port"), HAULER_FOOD_MANIFEST, 6000);
  sol.haulers.forEach((h, i) => {
    h.progress = 0.18 + i * 0.19;
    h.departureYear = sim.year - h.progress * h.totalYears;
    h.arrivalYear = h.departureYear + h.totalYears;
    h.originPhase = worldPhase(sol.worlds[h.originWorld], h.departureYear);
    h.destinationPhase = worldPhase(sol.worlds[h.destinationWorld], h.arrivalYear);
  });
  sol.stocks = getInventory(sol);
  sim.events = [];
  if (options.initialAliens) {
    // dispatchShip already drew the colony ship's passengers from Sol; refresh
    // Sol's world summary so a fresh seeded galaxy round-trips through saves.
    syncWorlds(sol);
    seedInitialAlienCivilizations(sim);
  }
  const beginning = log(
    sim,
    "founding",
    "The Long Dawn begins in Sol, the birthplace of humanity.",
    sol.id,
  );
  sim.factions[0].founding = { event: beginning };
  log(
    sim,
    "research",
    "The Terran institute is online. Its local reserves can fund a foundational discovery.",
    "sol",
  );
  log(
    sim,
    "logistics",
    `${sim.ships[0].name} departed Sol for Proxima Centauri on humanity’s first colony voyage.`,
    "sol",
  );
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
  return sim;
}

function chainStarFromSeed(seedStar: ChainStarSeed): Star {
  return {
    id: seedStar.id,
    name: seedStar.name,
    x: seedStar.x,
    y: seedStar.y,
    region: seedStar.region,
    regionName: seedStar.regionName,
    owner: -1,
    type: seedStar.type,
    planets: seedStar.planets,
    population: 0,
    troops: 0,
    warships: 0,
    fleetHealth: 0,
    salvageMetal: 0,
    humanShare: 0,
    stocks: emptyCargo(),
    facilities: [],
    haulers: [],
    richness: seedStar.richness,
    habitability: seedStar.habitability,
    defense: 0,
    fortifications: 0,
    destroyed: false,
    worlds: [],
    receipts: [],
  };
}

/**
 * Fresh hyperlane-web spiral galaxy: every star sits on a sparse Stellaris-style
 * hyperlane web, with exactly three powers on generator-placed homes — the
 * Terran Union, the Cogitum machine intelligence, and the ravenous Great Hive.
 * Never draws from `sim.rng`.
 */
function createChainSimulation(seed = 7): Simulation {
  const plan = generateChainGalaxy(seed);
  const sim: Simulation = {
    version: SIMULATION_VERSION,
    galaxy: "chain",
    seed,
    rng: seed,
    year: 2200,
    stars: plan.stars.map(chainStarFromSeed),
    factions: [],
    relations: [],
    ships: [],
    events: [],
    techs: technologies(),
    research: { active: null, progress: 0, completed: [] },
    ledger: {
      initial: emptyCargo(),
      produced: emptyCargo(),
      consumed: emptyCargo(),
    },
    troopsLost: 0,
    barrenOreExtracted: 0,
    civilianWarDeaths: 0,
    conflicts: 0,
    nextId: 1,
    remainder: 0,
    nextAutonomy: 2212,
    nextWarReview: 2202,
    almanac: [],
    leaders: [],
    sites: [],
    wars: [],
    battles: [],
    era: 0,
    nextSeasonYear: 2360,
  };
  const terran: Faction = {
    id: 0,
    name: "Terran Union",
    color: "#8bc5b1",
    description:
      "Humanity’s first interstellar civilization, founded in the Solar System.",
    home: "sol",
    disposition: "Expansionist",
    militarization: dispositionMilitarizationFloor("Expansionist"),
    lineage: "human",
    archetype: "human",
    homeFront: { battles: 0, systems: 0 },
  };
  sim.factions.push(terran);
  initIdentity(sim, terran);
  initLeaders(sim, terran);
  terran.warSupport ??= 60;

  const homeBySlot = new Map<number, ChainHomeSlot>();
  for (const home of plan.homes) homeBySlot.set(home.factionSlot, home);
  const terranHome = homeBySlot.get(0);
  const sol =
    (terranHome ? sim.stars[terranHome.starIndex] : undefined) ??
    sim.stars.find((star) => star.id === "sol");
  if (!sol) throw new Error(`Chain galaxy seed ${seed} has no Terran home star.`);
  terran.home = sol.id;
  sol.owner = 0;
  sol.population = 8400;
  sol.troops = 0;
  sol.warships = 0;
  sol.fleetHealth = 0;
  sol.fortifications = 0;
  sol.salvageMetal = 0;
  sol.humanShare = 1;
  sol.defense = 125;
  delete sol.invasion;
  sol.haulers = [];
  sol.receipts = [];
  sol.habitability = Math.max(0.96, sol.habitability);
  getWorlds(sim, sol);
  sol.facilities = facilities(sol.id, true);
  placeFacilities(sol);
  syncHabitableWorld(sol);
  syncWorlds(sol);
  sol.stocks = getInventory(sol);

  const powers = startingChainPowers();
  const rivalHomes: Array<{ faction: Faction; star: Star }> = [];
  for (let slot = 1; slot <= powers.length; slot++) {
    const entry = powers[slot - 1];
    const home = homeBySlot.get(slot);
    if (!entry || !home) continue;
    const star = sim.stars[home.starIndex];
    if (!star) continue;
    const id = sim.factions.length;
    star.owner = id;
    star.population = entry.population;
    star.troops = 0;
    star.warships = 0;
    star.fleetHealth = 0;
    star.fortifications = 0;
    star.salvageMetal = 0;
    star.humanShare = 0;
    star.defense = entry.defense;
    delete star.invasion;
    star.haulers = [];
    star.receipts = [];
    star.habitability = Math.max(0.75, star.habitability);
    getWorlds(sim, star);
    star.facilities = facilities(star.id, entry.developed);
    placeFacilities(star);
    syncHabitableWorld(star);
    syncWorlds(star);
    star.stocks = getInventory(star);
    const faction: Faction = {
      id,
      name: entry.name,
      color: entry.color,
      description: entry.description,
      home: star.id,
      disposition: entry.disposition,
      militarization: dispositionMilitarizationFloor(entry.disposition),
      lineage: "alien",
      archetype: entry.archetype,
      drive: entry.drive,
      warSupport: 60,
      homeFront: { battles: 0, systems: 0 },
    };
    // The three powers begin unaware of one another: no diplomacy relations
    // exist until a first-contact review establishes them on meeting.
    sim.factions.push(faction);
    initIdentity(sim, faction);
    initLeaders(sim, faction);
    rivalHomes.push({ faction, star });
  }

  // Humanity's first colony voyage: an unclaimed web neighbour of Sol (prefer
  // higher habitability, then richness, tie by id); if every neighbour is
  // claimed, BFS outward up to 3 hyperlane hops for a feasible unclaimed star.
  const graph = laneGraph(sim);
  const sortColonyCandidates = (a: Star, b: Star) =>
    b.habitability - a.habitability ||
    b.richness - a.richness ||
    a.id.localeCompare(b.id);
  const unownedWebNeighbors: Star[] = [];
  for (const neighbor of graph.neighbors.get(sol.id) ?? []) {
    const star = sim.stars.find((candidate) => candidate.id === neighbor.to);
    if (star && star.owner < 0 && !star.destroyed)
      unownedWebNeighbors.push(star);
  }
  unownedWebNeighbors.sort(sortColonyCandidates);
  let colonyTarget: Star | undefined = unownedWebNeighbors[0];
  if (!colonyTarget) {
    const hopsFromSol = hopDistancesFrom(sim, sol.id);
    for (let hops = 1; hops <= 3 && !colonyTarget; hops++) {
      const candidates = sim.stars
        .filter(
          (star) =>
            star.owner < 0 &&
            !star.destroyed &&
            hopsFromSol.get(star.id) === hops,
        )
        .sort(sortColonyCandidates);
      for (const candidate of candidates) {
        if (planVoyage(sim, sol, candidate, 0, "colony").ok) {
          colonyTarget = candidate;
          break;
        }
      }
    }
  }
  if (!colonyTarget)
    colonyTarget = sim.stars.find((star) => star.owner < 0 && !star.destroyed);
  if (!colonyTarget)
    throw new Error(`Chain galaxy seed ${seed} has no unclaimed colony target.`);
  dispatchShip(sim, sol.id, colonyTarget.id, "colony");
  const colonyShip = sim.ships[sim.ships.length - 1];
  const byKind = (kind: FacilityKind) =>
    sol.facilities.find((facility) => facility.kind === kind)!;
  startHauler(sim, sol, byKind("mine"), byKind("refinery"), HAULER_ORE_MANIFEST, 180);
  startHauler(sim, sol, byKind("refinery"), byKind("port"), HAULER_REFINERY_PORT_MANIFEST);
  startHauler(sim, sol, byKind("farm"), byKind("port"), HAULER_FOOD_MANIFEST, 6000);
  sol.haulers.forEach((h, i) => {
    h.progress = 0.18 + i * 0.19;
    h.departureYear = sim.year - h.progress * h.totalYears;
    h.arrivalYear = h.departureYear + h.totalYears;
    h.originPhase = worldPhase(sol.worlds[h.originWorld], h.departureYear);
    h.destinationPhase = worldPhase(sol.worlds[h.destinationWorld], h.arrivalYear);
  });
  sol.stocks = getInventory(sol);
  // Refresh Sol's world summary after the colony ship drew passengers and
  // cargo, so a fresh hyperlane galaxy round-trips through saves.
  syncWorlds(sol);
  sim.events = [];
  for (const { faction, star } of rivalHomes) {
    const event = log(
      sim,
      "founding",
      `${faction.name} ${faction.archetype === "hive" ? "stirs" : "wakes"} in ${star.name}, an old power in ${star.regionName}.`,
      star.id,
      "settlement",
    );
    faction.founding = { event };
    onFactionFounded(sim, faction, star);
  }
  const beginning = log(
    sim,
    "founding",
    "The Long Dawn begins in Sol, the birthplace of humanity.",
    sol.id,
  );
  sim.factions[0].founding = { event: beginning };
  log(
    sim,
    "research",
    "The Terran institute is online. Its local reserves can fund a foundational discovery.",
    sol.id,
  );
  log(
    sim,
    "logistics",
    `${colonyShip.name} departed Sol for ${colonyTarget.name} on humanity’s first colony voyage.`,
    sol.id,
  );
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
  return sim;
}

/** Fresh game galaxy: hyperlane-web spiral with the Terran Union, Cogitum machine intelligence and the Great Hive. */
export function createNewGalaxy(seed = 7): Simulation {
  return createChainSimulation(seed);
}

const shipSupplies: Record<ShipKind, Cargo> = {
  freighter: cargo(freighterSupplies),
  colony: cargo({ metal: 220, fuel: 100, food: 140 }),
  warship: cargo({ metal: 190, fuel: 90 }),
  // Troop-transport cargo is computed per voyage in dispatchTroops; the
  // generic dispatch path refuses this kind, so no fixed manifest applies.
  troopTransport: cargo({}),
};
const crossingCrew = 0.0004;
const populationReserve = 0.01;

function passengersFor(sim: Simulation, owner: number, kind: ShipKind) {
  if (kind !== "colony") return crossingCrew;
  // Galaxy-depth Task 1: 20.0M settlers per colony ship (80.0M on generation
  // ships); was 2.0 / 8.0 (Task 2 scale-up from 0.2 / 0.8). Dispatch still
  // reserves 0.01 at the origin, so it refuses origins below passengers+0.01.
  return owner === 0 && sim.research.completed.includes("generation-ships")
    ? 80.0
    : 20.0;
}

function operatingPort(star: Star | undefined) {
  if (star && !star.destroyed && star.owner >= 0)
    return star.facilities.find((facility) => facility.kind === "port");
}

function recordDiplomacy(
  sim: Simulation,
  relation: FactionRelation,
  kind: DiplomaticEvent["kind"],
  message: string,
  starId?: string,
  shipId?: string,
) {
  const event = log(sim, "diplomacy", message, starId, undefined, {
    factions: relation.factions,
    kind,
    ...(shipId && { shipId }),
  });
  relation.latest = event;
  return event;
}

function rememberPorts(
  relation: FactionRelation,
  origin: Star,
  destination: Star,
) {
  relation.ports =
    origin.owner === relation.factions[0]
      ? [origin.id, destination.id]
      : [destination.id, origin.id];
}

function changeRelation(
  sim: Simulation,
  relation: FactionRelation,
  status: RelationStatus,
  message: string,
  starId?: string,
  shipId?: string,
) {
  const previous = relation.status;
  relation.status = status;
  relation.sinceYear = sim.year;
  if (status === "war") {
    relation.battles = 0;
    relation.battlesAtReview = 0;
    relation.quietReviews = 0;
  }
  if (status === "war" || status === "truce") relation.stalemateReviews = 0;
  if (status === "truce") {
    relation.quietReviews = 0;
    relation.battlesAtReview = Number.isFinite(relation.battles) ? relation.battles : 0;
  }
  if (status === "truce" || status === "neutral") {
    // Pressure clears with the guns; grievance deliberately does not — it is
    // the memory that can reignite the war after an exhaustion armistice.
    relation.pressure = 0;
    delete relation.lastIncident;
  }
  relation.lastChange = recordDiplomacy(
    sim,
    relation,
    status,
    message,
    starId,
    shipId,
  );
  onRelationChange(sim, relation, previous, status);
}

interface LaunchVoyageOptions {
  totalYears?: number;
  hops?: RouteHop[];
  fuel?: number;
  fuelCapacity?: number;
}

function launchVessel(
  sim: Simulation,
  origin: Star,
  destination: Star,
  terminal: Facility,
  launch: Pick<
    Ship,
    "kind" | "cargo" | "population" | "trade" | "militaryOrder" | "troops"
  >,
  options: LaunchVoyageOptions = {},
) {
  const { troops: embarkedTroops, ...vessel } = launch;
  for (const resource of RESOURCES)
    terminal.inventory[resource] -= launch.cargo[resource];
  const id = sim.nextId++;
  const names = [
    "Wayfarer",
    "Peregrine",
    "Long Horizon",
    "Endeavour",
    "Pale Fire",
    "Odyssey",
    "Meridian",
    "Albatross",
    "Venture",
    "Far Shore",
  ];
  const totalYears =
    options.totalYears ?? travelYears(sim, origin, destination);
  const faction = sim.factions[origin.owner];
  const prefix = faction.id === 0
    ? "TSS"
    : faction.name.split(" ").slice(0, 2).map((word) => word[0]).join("") + "S";
  // Keep active ship names readable: if the cyclic name is already flying,
  // add a running hull number instead of showing duplicate labels in Fleets.
  let baseName = `${prefix} ${names[id % names.length]}`;
  let shipName = baseName;
  if (sim.ships.some((existing) => existing.name === shipName)) {
    let serial = Math.floor(id / names.length) + 1;
    do {
      shipName = `${baseName} ${serial}`;
      serial++;
    } while (sim.ships.some((existing) => existing.name === shipName));
  }
  const ship: Ship = {
    ...vessel,
    id: `ship-${id}`,
    name: shipName,
    origin: origin.id,
    destination: destination.id,
    owner: origin.owner,
    cargo: { ...launch.cargo },
    progress: 0,
    totalYears,
    health: 100,
    humanShare: origin.humanShare,
    ...routeFields(sim, origin, destination, sim.year, totalYears, options.hops),
  };
  if (options.hops !== undefined) {
    const capacity = options.fuelCapacity ?? fuelCapacityForKind(launch.kind);
    ship.fuelCapacity = capacity;
    ship.fuel = options.fuel ?? capacity;
  } else {
    if (options.fuel !== undefined) ship.fuel = options.fuel;
    if (options.fuelCapacity !== undefined)
      ship.fuelCapacity = options.fuelCapacity;
  }
  if (embarkedTroops !== undefined) {
    ship.troops = embarkedTroops;
    origin.troops = Math.max(
      0,
      (Number.isFinite(origin.troops) ? origin.troops : 0) - embarkedTroops,
    );
  }
  origin.population -= ship.population;
  // No syncWorlds here (derive-on-read, Task 4): world population shares are
  // refreshed on the selected star at render, not on every launch.
  sim.ships.push(ship);
  origin.stocks = getInventory(origin);
  return ship;
}

export function dispatchShip(
  sim: Simulation,
  originId: string,
  destinationId: string,
  kind: ShipKind = "freighter",
): ActionResult {
  return dispatch(sim, originId, destinationId, kind, "deliberate");
}

function dispatch(
  sim: Simulation,
  originId: string,
  destinationId: string,
  kind: ShipKind,
  intent: "deliberate" | "autonomous",
): ActionResult {
  if (kind === "troopTransport")
    return {
      ok: false,
      message:
        "Troop transports are launched with dispatchTroops so their cargo can be sized to the voyage.",
    };
  const origin = starById(sim, originId),
    destination = starById(sim, destinationId);
  if (!origin || !destination || origin === destination)
    return { ok: false, message: "Choose two different star systems." };
  if (origin.owner < 0 || origin.destroyed || destination.destroyed)
    return {
      ok: false,
      message: "A functioning colony and destination are required.",
    };
  if (kind === "colony" && destination.owner >= 0)
    return {
      ok: false,
      message: "Colony vessels require an unclaimed destination.",
    };
  // A freighter may also run supplies to this faction's own landed beachhead
  // on an enemy world; every other enemy destination stays closed to freight.
  const beachheadSupply =
    kind === "freighter"
    && destination.owner >= 0
    && destination.owner !== origin.owner
    && destination.invasion?.factionId === origin.owner;
  if (kind === "freighter" && destination.owner !== origin.owner && !beachheadSupply)
    return {
      ok: false,
      message:
        "Freighters need a friendly orbital terminal at their destination.",
    };
  if (
    kind === "warship" &&
    (destination.owner < 0 || destination.owner === origin.owner)
  )
    return { ok: false, message: "Warships must target another civilization." };
  const relation =
    kind === "warship" || beachheadSupply
      ? relationFor(sim, origin.owner, destination.owner)
      : undefined;
  if (
    kind === "warship" &&
    (!relation || (intent === "autonomous" && relation.status !== "war"))
  )
    return {
      ok: false,
      message: "This military crossing requires an active war.",
    };
  if (
    beachheadSupply &&
    intent === "autonomous" &&
    relation?.status !== "war"
  )
    return {
      ok: false,
      message: "Supplying a beachhead autonomously requires an active war.",
    };
  const port = operatingPort(origin);
  if (!port)
    return { ok: false, message: "This system has no orbital terminal." };
  const plan = planVoyage(sim, origin, destination, origin.owner, kind, {
    reserveReturn: kind === "warship" || beachheadSupply,
  });
  if (!plan.ok)
    return {
      ok: false,
      message:
        plan.reason ?? "No fuelled hyperlane route to that destination.",
    };
  // A stationed hull leaves orbit as-is (its build material was spent when
  // it was built); with none stationed, dispatch builds-and-launches, so
  // the hull's metal/fuel must be in the port and travels aboard.
  const useStationedHull = kind === "warship" && stationedHulls(origin) > 0;
  const requirements = useStationedHull ? emptyCargo() : shipSupplies[kind];
  const passengers = passengersFor(sim, origin.owner, kind);
  if (origin.population < passengers + populationReserve)
    return {
      ok: false,
      message: `${origin.name} has too few residents to crew this vessel while sustaining its settlement.`,
    };
  for (const r of RESOURCES) {
    // Non-finite stocks read as zero, mirroring dispatchTroops: NaN must
    // never satisfy the check and launch on credit.
    const available = Number.isFinite(port.inventory[r])
      ? Math.max(0, port.inventory[r])
      : 0;
    if (available + 1e-9 < requirements[r])
      return {
        ok: false,
        message: `${origin.name} orbital terminal needs ${Math.ceil(requirements[r] - available)} more ${resourceLabels[r].toLowerCase()}. Surface material must arrive by hauler.`,
      };
  }
  let dispatchedHullHealth = 100;
  if (useStationedHull) {
    // The best hull leaves: 100 health points leave the stationed pool
    // (a lone damaged hull takes its damage with it aboard the ship).
    const healthBefore = stationedFleetHealth(origin);
    dispatchedHullHealth = Math.min(100, healthBefore);
    origin.warships = stationedHulls(origin) - 1;
    origin.fleetHealth = Math.max(0, healthBefore - 100);
    syncFleetHealth(origin);
  }
  const ship = launchVessel(
    sim,
    origin,
    destination,
    port,
    {
      kind,
      cargo: requirements,
      population: passengers,
    },
    {
      totalYears: plan.totalYears,
      hops: plan.hops,
      fuel: plan.startingFuel,
      fuelCapacity: plan.fuelCapacity,
    },
  );
  if (kind === "warship" && useStationedHull) ship.health = dispatchedHullHealth;
  if (kind === "warship" && relation) {
    rememberPorts(relation, origin, destination);
    if (relation.status !== "war")
      changeRelation(
        sim,
        relation,
        "war",
        `${sim.factions[origin.owner].name} opened hostilities with ${sim.factions[destination.owner].name} by dispatching ${ship.name} to ${destination.name}.`,
        destination.id,
        ship.id,
      );
    const targetFactionId = destination.owner;
    ship.militaryOrder =
      intent === "deliberate"
        ? { kind: "deliberate", targetFactionId }
        : { kind: "autonomous", targetFactionId, warSince: relation.sinceYear };
  }
  if (beachheadSupply && relation) {
    // A deliberate supply run to a beachhead is a hostile act like any other
    // military crossing; an autonomous one was already gated on active war.
    rememberPorts(relation, origin, destination);
    if (intent === "deliberate" && relation.status !== "war")
      changeRelation(
        sim,
        relation,
        "war",
        `${sim.factions[origin.owner].name} opened hostilities with ${sim.factions[destination.owner].name} by dispatching ${ship.name} with supplies for its beachhead at ${destination.name}.`,
        destination.id,
        ship.id,
      );
  }
  log(
    sim,
    "logistics",
    `${ship.name} departed ${origin.name} for ${destination.name}. Estimated transit: ${Math.ceil(ship.totalYears)} years.`,
    origin.id,
  );
  return {
    ok: true,
    message: `${ship.name} launched. ${Math.ceil(ship.totalYears)} years to ${destination.name}. Cargo is aboard; no resources teleport.`,
  };
}
const troopCountFormatter = new Intl.NumberFormat("en-US");
/** Exact people count for log text (population units are millions). */
function formatTroopCount(n: number): string {
  return troopCountFormatter.format(Math.round(n * 1_000_000));
}
/**
 * Launch one troop transport carrying `troops` stationed soldiers from the
 * origin to a claimed destination. The soldiers and the ship's crew leave
 * the origin's population (and garrison) at launch; nobody arrives until
 * the crossing completes. Launching at an enemy deliberately opens war,
 * mirroring a warship dispatch.
 */
export function dispatchTroops(
  sim: Simulation,
  originId: string,
  destinationId: string,
  troops: number,
): ActionResult {
  return launchTroopTransport(sim, originId, destinationId, troops, "deliberate");
}

function launchTroopTransport(
  sim: Simulation,
  originId: string,
  destinationId: string,
  troops: number,
  intent: "deliberate" | "autonomous",
): ActionResult {
  const origin = starById(sim, originId),
    destination = starById(sim, destinationId);
  if (!origin || !destination || origin === destination)
    return { ok: false, message: "Choose two different star systems." };
  if (origin.owner < 0 || origin.destroyed || destination.destroyed)
    return {
      ok: false,
      message: "A functioning colony and destination are required.",
    };
  if (destination.owner < 0)
    return {
      ok: false,
      message:
        "Troop transports need a claimed destination; unclaimed systems take colony ships.",
    };
  if (!Number.isFinite(troops) || troops <= 0)
    return { ok: false, message: "Choose a positive number of troops to embark." };
  if (troops > TROOP_TRANSPORT_CAPACITY)
    return {
      ok: false,
      message: `One troop transport carries at most ${TROOP_TRANSPORT_CAPACITY} troops; launch several transports for a larger force.`,
    };
  const population = Number.isFinite(origin.population)
    ? Math.max(0, origin.population)
    : 0;
  const stationed = Math.min(
    population,
    Number.isFinite(origin.troops) ? Math.max(0, origin.troops) : 0,
  );
  if (troops > stationed)
    return {
      ok: false,
      message: `${origin.name} has ${stationed} troops stationed; raise more before embarking ${troops}.`,
    };
  const passengers = troops + crossingCrew;
  if (population < passengers + populationReserve)
    return {
      ok: false,
      message: `${origin.name} has too few residents to crew this vessel while sustaining its settlement.`,
    };
  const enemy = destination.owner !== origin.owner;
  const relation = enemy
    ? relationFor(sim, origin.owner, destination.owner)
    : undefined;
  if (enemy && !relation)
    return {
      ok: false,
      message: "This military crossing has no known opposing civilization.",
    };
  if (enemy && intent === "autonomous" && relation!.status !== "war")
    return {
      ok: false,
      message: "This military crossing requires an active war.",
    };
  const port = operatingPort(origin);
  if (!port)
    return { ok: false, message: "This system has no orbital terminal." };
  const plan = planVoyage(
    sim,
    origin,
    destination,
    origin.owner,
    "troopTransport",
    { reserveReturn: destination.owner !== origin.owner },
  );
  if (!plan.ok)
    return {
      ok: false,
      message:
        plan.reason ?? "No fuelled hyperlane route to that destination.",
    };
  // Cargo is sized before launch from the computed voyage, exactly like
  // dispatch() validates the origin port — nothing sails on credit.
  const requirements = troopTransportCargo(troops, plan.totalYears);
  for (const r of RESOURCES) {
    // Non-finite stocks read as zero: NaN must never satisfy the check and launch on credit.
    const available = Number.isFinite(port.inventory[r])
      ? Math.max(0, port.inventory[r])
      : 0;
    if (available + 1e-9 < requirements[r])
      return {
        ok: false,
        message: `${origin.name} orbital terminal needs ${Math.ceil(requirements[r] - available)} more ${resourceLabels[r].toLowerCase()}. Surface material must arrive by hauler.`,
      };
  }
  const ship = launchVessel(
    sim,
    origin,
    destination,
    port,
    {
      kind: "troopTransport",
      cargo: requirements,
      population: passengers,
      troops,
    },
    {
      totalYears: plan.totalYears,
      hops: plan.hops,
      fuel: plan.startingFuel,
      fuelCapacity: plan.fuelCapacity,
    },
  );
  if (enemy && relation) {
    rememberPorts(relation, origin, destination);
    if (intent === "deliberate" && relation.status !== "war")
      changeRelation(
        sim,
        relation,
        "war",
        `${sim.factions[origin.owner].name} opened hostilities with ${sim.factions[destination.owner].name} by dispatching ${ship.name} with embarked troops to ${destination.name}.`,
        destination.id,
        ship.id,
      );
    ship.militaryOrder =
      intent === "deliberate"
        ? { kind: "deliberate", targetFactionId: destination.owner }
        : {
            kind: "autonomous",
            targetFactionId: destination.owner,
            warSince: relation.sinceYear,
          };
  }
  log(
    sim,
    "logistics",
    `${ship.name} departed ${origin.name} for ${destination.name} with ${formatTroopCount(troops)} troops aboard. Estimated transit: ${Math.ceil(ship.totalYears)} years.`,
    origin.id,
  );
  return {
    ok: true,
    message: `${ship.name} launched with ${formatTroopCount(troops)} troops aboard. ${Math.ceil(ship.totalYears)} years to ${destination.name}. The soldiers leave ${origin.name} now and arrive only with the ship.`,
  };
}
export function nextPropulsionTech(sim: Simulation): Tech | undefined {
  return sim.techs.find(
    (tech) => tech.cruiseSpeed && !sim.research.completed.includes(tech.id),
  );
}
// --- Galaxy-scale mining tech tree ---
// Completed mining knowledge applies to every faction (knowledge diffusion),
// unlike the Terran-only complete() boosts in simulateWorld.
export const MINING_TECH_IDS = [
  "deep-vein-prospecting",
  "orbital-strip-mining",
  "planetary-shattering",
  "mantle-forge-harvesting",
  "galactic-quarry-network",
] as const;
/** Hard cap on any mine's reserves: regen and completion grants alike. */
export const MINE_RESERVE_CAP = 1000000;
/** Reserve regen per mine per year, indexed by highest completed mining tier (0 = none). */
export const MINE_REGEN_PER_YEAR = [0, 2, 6, 25, 60, 150] as const;
/** Per-tier ore production multipliers, cumulative: x1.5, x2, x1.5, x2, x2 (x18 at T5). */
const MINING_PRODUCTION_MULTIPLIERS = [1.5, 2, 1.5, 2, 2] as const;
/**
 * Barren-world breakdown yield: kt of ore per year per AU of orbit radius,
 * summed over a star's worlds with habitability < 0.3. At 3, Sol's six barren
 * worlds (~65 AU) yield ~195 kt/yr at T3, x2 at T4 and x3 at T5.
 */
export const BARREN_ORE_PER_AU_PER_YEAR = 3;
/**
 * Finite mantle per barren world: kt of ore per AU of orbit radius, lazily
 * applied (radiusAU * MANTLE_KT_PER_AU) on first extraction. Against the
 * 3 kt/yr/AU T3 rate a lone world lasts ~2,667 years at T3 (~889 at T5);
 * Sol's ~65 barren AU hold ~520,000 kt total.
 */
export const MANTLE_KT_PER_AU = 8000;
/** Highest completed mining tier (0-5). Real play completes the chain in order. */
export function miningTier(sim: Simulation): number {
  let tier = 0;
  MINING_TECH_IDS.forEach((id, i) => {
    if (sim.research.completed.includes(id)) tier = i + 1;
  });
  return tier;
}
/** Reserve regen per mine per year at the highest completed tier (not summed across tiers). */
export function mineRegenPerYear(sim: Simulation): number {
  return MINE_REGEN_PER_YEAR[miningTier(sim)];
}
/** Cumulative mine ore production multiplier for an explicit tier (tick-level hoist; see MiningRates). */
function mineProductionMultiplierForTier(tier: number): number {
  let multiplier = 1;
  for (let i = 0; i < tier; i++) multiplier *= MINING_PRODUCTION_MULTIPLIERS[i];
  return multiplier;
}
/** Cumulative mine ore production multiplier for the highest completed tier. */
export function mineProductionMultiplier(sim: Simulation): number {
  return mineProductionMultiplierForTier(miningTier(sim));
}
/**
 * Ore per year from breaking down a star's REMAINING barren worlds at an
 * explicit tier (World.habitability < 0.3, scaled by World.radiusAU). A world
 * counts while unconsumed with mantle left; mantleLeft === undefined counts
 * in full (the finite mantle is lazy-initialised on first extraction, so this
 * helper never mutates). Zero before T3; T4 doubles the base rate and T5
 * triples it. Arithmetic order matches the exported helper exactly so cached
 * tick rates are bit-identical.
 */
function barrenOrePerYearForTier(tier: number, star: Star): number {
  if (tier < 3) return 0;
  const tierFactor = tier >= 5 ? 3 : tier === 4 ? 2 : 1;
  let orbitAU = 0;
  for (const world of star.worlds || [])
    if (
      world.habitability < 0.3 &&
      !world.consumed &&
      (world.mantleLeft === undefined || world.mantleLeft > 0)
    )
      orbitAU += world.radiusAU;
  return BARREN_ORE_PER_AU_PER_YEAR * orbitAU * tierFactor;
}
/**
 * Ore per year from breaking down a star's REMAINING barren worlds
 * (World.habitability < 0.3, scaled by World.radiusAU; consumed worlds and
 * drained mantles drop out). Zero before T3; T4 doubles the base rate and T5
 * triples it. Pure read: it does not lazy-initialise mantles.
 */
export function barrenOrePerYear(sim: Simulation, star: Star): number {
  return barrenOrePerYearForTier(miningTier(sim), star);
}
/**
 * Mining rates hoisted to tick level: computed once per tick() call and
 * refreshed only when a research completes (the only in-tick event that can
 * change the tier). Per-star barren rates are cached in `barrenByStar` on
 * first use within the tick; world habitability/radius never change during
 * ticks (only god interventions between ticks mutate them), and the cache is
 * cleared on refresh, so values are bit-identical to per-star recomputation.
 * One in-tick event does change a star's barren rate: a world being consumed
 * drops its radiusAU from the remaining-worlds sum, so extraction deletes
 * that star's cache entry on consumption and the next step recomputes.
 */
interface MiningRates {
  tier: number;
  multiplier: number;
  regenPerYear: number;
}
interface MiningTickState {
  rates: MiningRates;
  barrenByStar: Map<Star, number>;
}
function miningRatesForTier(tier: number): MiningRates {
  return {
    tier,
    multiplier: mineProductionMultiplierForTier(tier),
    regenPerYear: MINE_REGEN_PER_YEAR[tier],
  };
}
function freshMiningTickState(sim: Simulation): MiningTickState {
  return {
    rates: miningRatesForTier(miningTier(sim)),
    barrenByStar: new Map(),
  };
}
function refreshMiningTickState(sim: Simulation, state: MiningTickState): void {
  state.rates = miningRatesForTier(miningTier(sim));
  state.barrenByStar.clear();
}
/** Next incomplete mining tech in chain order, mirroring nextPropulsionTech. */
export function nextMiningTech(sim: Simulation): Tech | undefined {
  for (const id of MINING_TECH_IDS) {
    if (sim.research.completed.includes(id)) continue;
    const tech = sim.techs.find((t) => t.id === id);
    if (tech) return tech;
  }
  return undefined;
}
/**
 * One-off grants fired exactly once when a mining tech completes (the tick
 * completion block runs once per completion): T2 maps +5,000 reserves into
 * every mine; T3 adds +20,000 and richens every unclaimed primary system by
 * 1, capped at the existing richness maximum of 8.
 */
function applyMiningCompletionGrant(sim: Simulation, techId: string) {
  const grantReserves = (amount: number) => {
    for (const star of sim.stars)
      for (const facility of star.facilities)
        if (facility.kind === "mine")
          facility.reserves = Math.min(
            MINE_RESERVE_CAP,
            (facility.reserves || 0) + amount,
          );
  };
  if (techId === "orbital-strip-mining") {
    grantReserves(5000);
  } else if (techId === "planetary-shattering") {
    grantReserves(20000);
    for (const star of sim.stars)
      if (star.owner < 0 && !star.destroyed && !star.id.startsWith("survey-"))
        star.richness = Math.min(8, star.richness + 1);
  }
}

/**
 * The institute that funds queued research (Task 8 relocation): Sol's lab
 * while Sol is Terran-held (preserves early-game behaviour), else faction
 * 0's home-star lab while faction 0 holds it, else the owned lab richest
 * in science anywhere in the galaxy — so research survives Sol's fall and
 * even faction 0's extinction. Undefined when no owned, undestroyed star
 * has a lab. Ties keep the earliest star in chart order (deterministic).
 */
export function researchInstitute(
  sim: Simulation,
): { star: Star; lab: Facility } | undefined {
  const labOf = (star: Star | undefined) =>
    star && !star.destroyed && star.owner >= 0
      ? star.facilities.find((f) => f.kind === "lab")
      : undefined;
  const sol = sim.stars.find((s) => s.id === "sol");
  const solLab = sol?.owner === 0 ? labOf(sol) : undefined;
  if (sol && solLab) return { star: sol, lab: solLab };
  const homeId = sim.factions[0]?.home;
  const home = homeId
    ? sim.stars.find((s) => s.id === homeId)
    : undefined;
  const homeLab = home?.owner === 0 ? labOf(home) : undefined;
  if (home && homeLab) return { star: home, lab: homeLab };
  let best: { star: Star; lab: Facility; science: number } | undefined;
  for (const star of sim.stars) {
    const lab = labOf(star);
    if (!lab) continue;
    const science = Number.isFinite(lab.inventory.science)
      ? lab.inventory.science
      : 0;
    if (!best || science > best.science) best = { star, lab, science };
  }
  return best;
}

export function researchAvailability(
  sim: Simulation,
  tech: Tech,
): { lab: Facility; star: Star } | { message: string } {
  if (sim.research.active)
    return {
      message: "Finish the current research program before beginning another.",
    };
  if (sim.research.completed.includes(tech.id))
    return {
      message: "This technology has already been discovered.",
    };
  if (tech.prerequisites.some((id) => !sim.research.completed.includes(id)))
    return {
      message: "Complete the prerequisite technologies first.",
    };
  const institute = researchInstitute(sim);
  if (!institute)
    return {
      message: "No owned research institute is available.",
    };
  const { star, lab } = institute;
  for (const r of RESOURCES)
    if (lab.inventory[r] + 1e-9 < tech.cost[r])
      return {
        message: `${star.name} research institute needs ${Math.ceil(tech.cost[r] - lab.inventory[r])} more ${resourceLabels[r].toLowerCase()}. Haulers must deliver supplies from the orbital terminal.`,
      };
  return { lab, star };
}
export function queueResearch(sim: Simulation, techId: string): ActionResult {
  const tech = sim.techs.find((t) => t.id === techId);
  if (!tech) return { ok: false, message: "Unknown research project." };
  const availability = researchAvailability(sim, tech);
  if ("message" in availability) return { ok: false, message: availability.message };
  const { lab, star } = availability;
  for (const r of RESOURCES) consume(sim, lab.inventory, r, tech.cost[r]);
  sim.research.active = tech.id;
  sim.research.progress = 0;
  log(
    sim,
    "research",
    `${tech.name} research initiated. Expected program duration: ${tech.duration} years.`,
    star.id,
  );
  return {
    ok: true,
    message: `Research begun: ${tech.name}. ${tech.duration} years of work ahead.`,
  };
}
const HAULER_ORE_MANIFEST: Resource[] = ["ore"];
const HAULER_REFINERY_PORT_MANIFEST: Resource[] = ["metal", "fuel"];
const HAULER_FUEL_MANIFEST: Resource[] = ["fuel"];
const HAULER_FOOD_MANIFEST: Resource[] = ["food"];
const HAULER_PORT_LAB_MANIFEST: Resource[] = ["metal", "fuel", "food"];

function startHauler(
  sim: Simulation,
  star: Star,
  from: Facility,
  to: Facility,
  resources: Resource[],
  target: number | Partial<Cargo> = Infinity,
  terranFlags?: TerranTechFlags,
) {
  for (let i = 0; i < star.haulers.length; i++) {
    const h = star.haulers[i];
    if (h.origin === from.id && h.destination === to.id) return;
  }
  // Allocation-free eligibility check (mirrors the manifest filter below
  // exactly): when no requested resource is eligible, the manifest would load
  // zero and refund itself — return before any allocation/mutation.
  const targetIsNumber = typeof target === "number";
  const numericTarget = target as number;
  const partialTarget = target as Partial<Cargo>;
  let eligibleMask = 0;
  let eligibleCount = 0;
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    const ceiling = targetIsNumber ? numericTarget : (partialTarget[r] ?? Infinity);
    if (from.inventory[r] > 0.001 && to.inventory[r] < ceiling) {
      eligibleMask |= 1 << i;
      eligibleCount++;
    }
  }
  if (eligibleCount === 0) return;
  const originWorld = getFacilityWorld(star, from),
    destinationWorld = getFacilityWorld(star, to);
  const mode: TransportMode =
    originWorld !== destinationWorld
      ? "interplanetary"
      : from.location !== to.location
        ? "ascent"
        : "ground";
  const load = emptyCargo();
  let capacity =
    (mode === "interplanetary" ? 72 : mode === "ascent" ? 24 : 12) *
    (terranComplete(sim, star, "autonomous-haulers", terranFlags) ? 2 : 1);
  // Share the manifest between requested resources so food and fuel cannot be
  // starved indefinitely by a long-running alloy delivery.
  let remaining = eligibleCount;
  for (let i = 0; i < resources.length; i++) {
    if (!(eligibleMask & (1 << i))) continue;
    const r = resources[i];
    const ceiling = targetIsNumber ? numericTarget : (partialTarget[r] ?? Infinity);
    const needed = Math.max(0, ceiling - to.inventory[r]);
    const amount = Math.min(from.inventory[r], capacity / remaining, needed);
    load[r] = amount;
    from.inventory[r] -= amount;
    capacity -= amount;
    remaining--;
  }
  if (sumCargo(load) < 0.1) {
    for (const r of RESOURCES) from.inventory[r] += load[r];
    return;
  }
  const id = sim.nextId++;
  const originBody = star.worlds[originWorld],
    destinationBody = star.worlds[destinationWorld];
  const transferBoost =
    star.owner === 0
      ? terranComplete(sim, star, "fusion-torch", terranFlags)
        ? 1.8
        : terranComplete(sim, star, "ion-drives", terranFlags)
          ? 1.2
          : 1
      : 1;
  const totalYears =
    mode === "interplanetary"
      ? Math.max(
          0.25,
          0.12 +
            (0.5 *
              Math.sqrt(
                ((originBody.radiusAU + destinationBody.radiusAU) / 2) ** 3,
              )) /
              transferBoost,
        )
      : mode === "ascent"
        ? 0.22
        : 0.14;
  star.haulers.push({
    id: `hauler-${id}`,
    name: `${mode === "interplanetary" ? "System cutter" : mode === "ascent" ? "Orbital shuttle" : "Surface convoy"} ${id.toString(36).toUpperCase()}`,
    origin: from.id,
    destination: to.id,
    cargo: load,
    progress: 0,
    totalYears,
    originWorld,
    destinationWorld,
    mode,
    departureYear: sim.year,
    arrivalYear: sim.year + totalYears,
    originPhase: worldPhase(originBody, sim.year),
    destinationPhase: worldPhase(destinationBody, sim.year + totalYears),
  });
}
const defaultLabTarget = { metal: 120, fuel: 60, food: 120 };
type LabTarget = { metal: number; fuel: number; food: number };
const labTargetCache = new WeakMap<
  Simulation,
  {
    completed: readonly string[];
    count: number;
    last: string | undefined;
    target: LabTarget;
  }
>();
function researchLabTarget(sim: Simulation): LabTarget {
  const completed = sim.research.completed;
  const last = completed[completed.length - 1];
  const cached = labTargetCache.get(sim);
  if (
    cached &&
    cached.completed === completed &&
    cached.count === completed.length &&
    cached.last === last
  )
    return cached.target;
  const candidates = sim.techs.filter(
    (t) =>
      !completed.includes(t.id) &&
      t.prerequisites.every((p) => completed.includes(p)),
  );
  const target: LabTarget = {
    metal: Math.max(120, ...candidates.map((t) => t.cost.metal * 1.15 + 20)),
    fuel: Math.max(60, ...candidates.map((t) => t.cost.fuel * 1.15 + 15)),
    food: 120,
  };
  labTargetCache.set(sim, {
    completed,
    count: completed.length,
    last,
    target,
  });
  return target;
}
/**
 * Fraction of farm carrying capacity (production / per-capita food term)
 * at which adequate-food population growth fades to zero (Task 9; was 0.9).
 * At 0.9 the equilibrium food need (1.2 base + 0.9*production) exceeded
 * typical farm output, so surplus never reached the port and garrisons
 * starved; at 0.7 the surplus (0.3*production - 1.2) stays positive.
 */
export const FOOD_SATURATION_FRACTION = 0.7;

/**
 * Galaxy-depth Task 1: farm workforce scaling. More people work the farms,
 * so output is multiplied by min(cap, 1 + sqrt(population/scale)), computed
 * from the star's current population each production step (population units
 * are millions: Sol's start 8400 gives ~2.3x; pop 20000 gives 3x; the cap
 * binds from pop 45000 up). The saturation capacity below reuses the same
 * boosted step amount, so the Task 9 surplus logic stays consistent.
 */
export const FARM_WORKFORCE_CAP = 4;
export const FARM_WORKFORCE_POPULATION_SCALE = 5000;
export function farmWorkforceFactor(population: number) {
  return Math.min(
    FARM_WORKFORCE_CAP,
    1 + Math.sqrt(Math.max(0, population) / FARM_WORKFORCE_POPULATION_SCALE),
  );
}

function terranTechFlags(sim: Simulation): TerranTechFlags {
  const completed = sim.research.completed;
  return {
    "dyson-swarms": completed.includes("dyson-swarms"),
    "synthetic-biology": completed.includes("synthetic-biology"),
    "closed-cycle": completed.includes("closed-cycle"),
    "stellar-forges": completed.includes("stellar-forges"),
    "orbital-foundries": completed.includes("orbital-foundries"),
    "helium-breeding": completed.includes("helium-breeding"),
    "deep-core": completed.includes("deep-core"),
    "posthuman": completed.includes("posthuman"),
    "distributed-minds": completed.includes("distributed-minds"),
    "autonomous-haulers": completed.includes("autonomous-haulers"),
    "fusion-torch": completed.includes("fusion-torch"),
    "ion-drives": completed.includes("ion-drives"),
    "relativistic-weapons": completed.includes("relativistic-weapons"),
    "railgun-batteries": completed.includes("railgun-batteries"),
  };
}

/**
 * Terran-only completed-tech check, replicating the complete() closure inside
 * simulateWorld for the standalone rate helpers below (owner 0 only).
 */
function terranComplete(
  sim: Simulation,
  star: Star,
  id: keyof TerranTechFlags,
  flags?: TerranTechFlags,
) {
  if (star.owner !== 0) return false;
  return flags ? flags[id] : sim.research.completed.includes(id);
}

/** Farm food production per year (kt/yr): the single formula simulateWorld produces with (times dt there). */
export function farmFoodRatePerYear(
  sim: Simulation,
  star: Star,
  farmArg?: Facility,
  flags?: TerranTechFlags,
): number {
  const farm = farmArg ?? star.facilities.find((f) => f.kind === "farm");
  if (!farm) return 0;
  const boost = terranComplete(sim, star, "dyson-swarms", flags) ? 1.5 : 1;
  return (
    farm.production *
    star.habitability *
    boost *
    (terranComplete(sim, star, "synthetic-biology", flags) ? 2 : 1) *
    farmWorkforceFactor(star.population)
  );
}

/** Civilian food need per year (kt/yr) at current population, closed-cycle discounted; simulateWorld consumes this times dt. */
export function civilianFoodNeedPerYear(
  sim: Simulation,
  star: Star,
  flags?: TerranTechFlags,
): number {
  return (1.2 + star.population * 0.00025) * (terranComplete(sim, star, "closed-cycle", flags) ? 0.7 : 1);
}

/**
 * Refinery inflow rates per year at full ore supply: ore consumed is the
 * refinery production times the dyson boost, metal is 45% of that ore times
 * the forge factor (stellar-forges 3, else orbital-foundries 1.5, Terran-only),
 * fuel is 19% of that ore (doubled by helium-breeding). simulateWorld scales
 * metal/fuel by the fraction of ore actually refined each step.
 */
export function refineryRatesPerYear(
  sim: Simulation,
  star: Star,
  refineryArg?: Facility,
  flags?: TerranTechFlags,
): { ore: number; metal: number; fuel: number } {
  const refinery = refineryArg ?? star.facilities.find((f) => f.kind === "refinery");
  if (!refinery) return { ore: 0, metal: 0, fuel: 0 };
  const ore = refinery.production * (terranComplete(sim, star, "dyson-swarms", flags) ? 1.5 : 1);
  const metal =
    ore *
    0.45 *
    (terranComplete(sim, star, "stellar-forges", flags)
      ? 3
      : terranComplete(sim, star, "orbital-foundries", flags)
        ? 1.5
        : 1);
  const fuel = ore * 0.19 * (terranComplete(sim, star, "helium-breeding", flags) ? 2 : 1);
  return { ore, metal, fuel };
}

/**
 * Troops (population units) a star's own farm/refinery inflows can sustain
 * forever: the minimum of the food-surplus, fuel-inflow and metal-inflow
 * bounds, each divided by the yearly troop upkeep of that resource. Zero for
 * farm-less, refinery-less, destroyed or unowned stars. The war planner
 * equips toward this plus a 25%-of-supplied surge (see reviewWar).
 */
export function sustainableTroopLimit(sim: Simulation, star: Star): number {
  if (!star || star.destroyed || star.owner < 0) return 0;
  const farm = star.facilities.find((f) => f.kind === "farm");
  const refinery = star.facilities.find((f) => f.kind === "refinery");
  if (!farm || !refinery) return 0;
  // Match actual farm production: empire farmOutput modifier and occupation
  // unrest both scale the food output that feeds the garrison.
  const farmOutput =
    (sim.factions[star.owner]?.mods?.farmOutput ?? 1) *
    occupationOutputFactor(star);
  const foodSurplus = Math.max(
    0,
    farmFoodRatePerYear(sim, star, farm) * farmOutput -
      civilianFoodNeedPerYear(sim, star),
  );
  const rates = refineryRatesPerYear(sim, star, refinery);
  const limit = Math.min(
    foodSurplus / TROOP_FOOD_PER_YEAR,
    rates.fuel / TROOP_FUEL_PER_YEAR,
    rates.metal / TROOP_METAL_PER_YEAR,
  );
  return Number.isFinite(limit) ? Math.max(0, limit) : 0;
}

function simulateWorld(
  sim: Simulation,
  star: Star,
  dt: number,
  playerLabTarget: Partial<Cargo>,
  mining: MiningTickState,
  flags: TerranTechFlags,
  instituteLabId?: string,
) {
  if (star.owner < 0 || star.destroyed) return;
  const terran = star.owner === 0;
  const boost = terran && flags["dyson-swarms"] ? 1.5 : 1;
  let mine: Facility | undefined,
    refinery: Facility | undefined,
    farm: Facility | undefined,
    port: Facility | undefined,
    lab: Facility | undefined;
  for (let i = 0; i < star.facilities.length; i++) {
    const f = star.facilities[i];
    switch (f.kind) {
      case "mine":
        if (!mine) mine = f;
        break;
      case "refinery":
        if (!refinery) refinery = f;
        break;
      case "farm":
        if (!farm) farm = f;
        break;
      case "port":
        if (!port) port = f;
        break;
      case "lab":
        if (!lab) lab = f;
        break;
    }
  }
  if (!mine || !refinery || !farm || !port || !lab) return;
  // Mining-tech multipliers apply galaxy-wide (knowledge diffusion), unlike
  // the owner-gated complete() boosts above and below.
  const ore = Math.min(
    mine.reserves || 0,
    mine.production *
      star.richness *
      dt *
      boost *
      (terran && flags["deep-core"] ? 1.6 : 1) *
      mining.rates.multiplier *
      (sim.factions[star.owner]?.mods?.mineOutput ?? 1) *
      occupationOutputFactor(star),
  );
  mine.reserves = (mine.reserves || 0) - ore;
  produce(sim, mine.inventory, "ore", ore);
  // Barren-world breaking (T3+): finite mantles (lazy-initialised to
  // radiusAU * MANTLE_KT_PER_AU on first extraction) are drawn largest-first
  // (tie-break lowest world index) up to this step's desired amount — the
  // remaining-worlds rate, cached per star per tick (see MiningTickState).
  // The total goes to the mine inventory through the ledger in one produce()
  // call and into sim.barrenOreExtracted; a drained world is consumed, logged
  // once, and drops out of the rate from the next step. No rnd draws.
  let barrenRate = mining.barrenByStar.get(star);
  if (barrenRate === undefined) {
    barrenRate = barrenOrePerYearForTier(mining.rates.tier, star);
    mining.barrenByStar.set(star, barrenRate);
  }
  const barrenOre = barrenRate * dt;
  if (barrenOre > 0) {
    const worlds = star.worlds || [];
    // Lazy-init every barren world's mantle, then drain largest-first. An
    // allocation-free repeated-max selection replaces the per-step candidate
    // array + sort: the same (mantleLeft desc, index asc) order and arithmetic,
    // without sorting thousands of stars' world lists ten times a year.
    for (let wi = 0; wi < worlds.length; wi++) {
      const world = worlds[wi];
      if (world.habitability >= 0.3 || world.consumed) continue;
      if (world.mantleLeft === undefined)
        world.mantleLeft = world.radiusAU * MANTLE_KT_PER_AU;
    }
    let amountLeft = barrenOre;
    let solid = 0;
    let consumedAny = false;
    while (amountLeft > 0) {
      let pick: World | undefined;
      for (let wi = 0; wi < worlds.length; wi++) {
        const world = worlds[wi];
        if (world.habitability >= 0.3 || world.consumed) continue;
        const left = world.mantleLeft;
        if (left === undefined || !(left > 0)) continue;
        if (
          !pick ||
          left > pick.mantleLeft! ||
          (left === pick.mantleLeft! && world.index < pick.index)
        )
          pick = world;
      }
      if (!pick) break;
      const take = Math.min(pick.mantleLeft!, amountLeft);
      pick.mantleLeft! -= take;
      solid += take;
      amountLeft -= take;
      if (pick.mantleLeft! <= 1e-9) {
        pick.mantleLeft = 0;
        if (!pick.consumed) {
          pick.consumed = true;
          consumedAny = true;
          log(
            sim,
            "system",
            `${star.name}'s ${pick.name} has been broken down for materials.`,
            star.id,
          );
          onWorldConsumed(sim, star, pick.name);
        }
      }
    }
    if (solid > 0) {
      produce(sim, mine.inventory, "ore", solid);
      sim.barrenOreExtracted += solid;
    }
    if (consumedAny) mining.barrenByStar.delete(star);
  }
  // New veins refill worked-out reserves after extraction. Reserves are not
  // inventory, so regen is ledger-free, capped at MINE_RESERVE_CAP.
  const reserveRegen = mining.rates.regenPerYear * dt;
  if (reserveRegen > 0)
    mine.reserves = Math.min(
      MINE_RESERVE_CAP,
      (mine.reserves || 0) + reserveRegen,
    );
  // Galaxy-depth Task 2: refinery and farm production call the shared rate
  // helpers above (times dt) so simulateWorld, the saturation capacity and
  // sustainableTroopLimit all read one formula. Metal/fuel scale with the
  // ore actually refined this step: when refinery ore runs short, refined is
  // below the ideal ore rate and outputs scale by the same fraction.
  const refineryRates = refineryRatesPerYear(sim, star, refinery, flags);
  const refined = consume(sim, refinery.inventory, "ore", refineryRates.ore * dt);
  const refinedFraction =
    refineryRates.ore > 0 && dt > 0 ? refined / (refineryRates.ore * dt) : 0;
  produce(sim, refinery.inventory, "metal", refineryRates.metal * dt * refinedFraction);
  produce(sim, refinery.inventory, "fuel", refineryRates.fuel * dt * refinedFraction);
  // Galaxy-depth Task 1 workforce factor lives inside farmFoodRatePerYear
  // (from CURRENT population), so the saturation capacity below
  // (farmFoodProduced/dt) uses the boosted rate Task 9 surplus logic expects.
  const farmFoodProduced =
    farmFoodRatePerYear(sim, star, farm, flags) *
    dt *
    (sim.factions[star.owner]?.mods?.farmOutput ?? 1) *
    occupationOutputFactor(star);
  produce(sim, farm.inventory, "food", farmFoodProduced);
  const closedCycleFactor = terran && flags["closed-cycle"] ? 0.7 : 1;
  const foodNeeded = civilianFoodNeedPerYear(sim, star, flags) * dt;
  const ate = consume(sim, farm.inventory, "food", foodNeeded);
  const adequate = ate + 1e-8 >= foodNeeded;
  // Task 8 food saturation: carrying capacity from this step's farm output
  // rate (reusing the produced amount, not a second formula) over the
  // per-population food term (base 1.2/yr term ignored), so adequate-food
  // growth fades to zero at FOOD_SATURATION_FRACTION of capacity. Task 9
  // lowered that fraction 0.9 -> 0.7: at 0.9 the equilibrium need
  // (1.2 + 0.9*production) exceeded typical farm output, leaving no surplus
  // for the port; at 0.7 the surplus (0.3*production - 1.2) stays positive.
  // Zero production means zero capacity and zero growth (no division by 0);
  // the starvation branch below is unchanged.
  const foodProductionRate = dt > 0 ? farmFoodProduced / dt : 0;
  const foodCapacity =
    foodProductionRate / (0.00025 * closedCycleFactor);
  const saturationFactor =
    foodCapacity > 0
      ? Math.min(
          1,
          Math.max(0, 1 - star.population / (foodCapacity * FOOD_SATURATION_FRACTION)),
        )
      : 0;
  // Galaxy-depth Task 1: adequate food grows 0.008/yr (was 0.003, Task 2
  // scale-up from +0.0007); starvation still falls 0.003/yr (was -0.006);
  // the posthuman x2 is unchanged. Saturation multiplies the new rate.
  const growthMod = sim.factions[star.owner]?.mods?.growth ?? 1;
  star.population *= Math.exp(
    (adequate ? 0.008 * saturationFactor * growthMod : -0.003) *
      dt *
      (terran && flags["posthuman"] ? 2 : 1),
  );
  // Stationed troops then draw their own food/fuel/metal from the port;
  // any shortfall starves soldiers out of both troops and population.
  consumeMilitarySupplies(sim, star, dt, port);
  const work = Math.min(
    lab.production * dt,
    lab.inventory.metal / 0.12,
    lab.inventory.fuel / 0.03,
    lab.inventory.food / 0.15,
  );
  consume(sim, lab.inventory, "metal", work * 0.12);
  consume(sim, lab.inventory, "fuel", work * 0.03);
  consume(sim, lab.inventory, "food", work * 0.15);
  produce(
    sim,
    lab.inventory,
    "science",
    work * (terran && flags["distributed-minds"] ? 2 : 1),
  );
  for (const h of star.haulers) {
    h.progress += dt / h.totalYears;
    if (h.progress >= 1 - 1e-9) {
      h.progress = 1;
      const to = star.facilities.find((f) => f.id === h.destination);
      if (to) {
        for (const r of RESOURCES) to.inventory[r] += h.cargo[r];
        receipt(star, {
          id: `receipt-${h.id}`,
          year: sim.year,
          carrierId: h.id,
          carrierName: h.name,
          origin: h.origin,
          destination: h.destination,
          originWorld: h.originWorld,
          destinationWorld: h.destinationWorld,
          cargo: { ...h.cargo },
          mode: h.mode,
        });
      } else for (const r of RESOURCES) sim.ledger.consumed[r] += h.cargo[r];
    }
  }
  // Only allocate a fresh haulers array when something actually arrived.
  let haulerArrived = false;
  for (let i = 0; i < star.haulers.length; i++)
    if (star.haulers[i].progress >= 1) {
      haulerArrived = true;
      break;
    }
  if (haulerArrived)
    star.haulers = star.haulers.filter((h) => h.progress < 1);
  startHauler(sim, star, mine, refinery, HAULER_ORE_MANIFEST, 180, flags);
  startHauler(sim, star, refinery, port, HAULER_REFINERY_PORT_MANIFEST, Infinity, flags);
  // Fuel would otherwise be crowded out by alloy. A distinct manifest keeps both moving.
  // Task 8: the relocated institute lab (researchInstitute, hoisted per tick
  // by tick()) is fed at the player target even when an alien star hosts it,
  // so its stockpile can actually reach queued tech costs; every other
  // non-Terran lab keeps the default target.
  const labTarget =
    terran || lab.id === instituteLabId
      ? playerLabTarget
      : defaultLabTarget;
  startHauler(sim, star, refinery, lab, HAULER_FUEL_MANIFEST, labTarget, flags);
  // Task 8: raised farm->port food ceiling (was 1800) so the saturation
  // surplus above can reach port stockpiles for troop upkeep.
  startHauler(sim, star, farm, port, HAULER_FOOD_MANIFEST, 6000, flags);
  startHauler(sim, star, port, lab, HAULER_PORT_LAB_MANIFEST, labTarget, flags);
  // Salvage recovery: wrecks pooled at this star are worked back into
  // port metal at SALVAGE_RECOVERY_PER_YEAR. Pool and port both count in
  // materialTotals, so the transfer needs no ledger entry.
  const salvagePool = sanitizedSalvageMetal(star);
  if (salvagePool > 0) {
    const recovered = Math.min(salvagePool, SALVAGE_RECOVERY_PER_YEAR * dt);
    star.salvageMetal = salvagePool - recovered;
    port.inventory.metal += recovered;
  }
  // Fleet repair (Task 11): damaged stationed hulls are patched at
  // 1 kt of port metal per health point, up to FLEET_REPAIR_PER_YEAR
  // points/yr, spending only metal above the colony floor. The lazy
  // health read means untracked full fleets correctly skip this.
  const fleetHulls = stationedHulls(star);
  if (fleetHulls > 0) {
    const health = stationedFleetHealth(star);
    const missing = fleetHulls * 100 - health;
    if (missing > 0) {
      const metalNow = Number.isFinite(port.inventory.metal)
        ? Math.max(0, port.inventory.metal)
        : 0;
      const aboveFloor = Math.max(0, metalNow - COLONY_METAL_FLOOR);
      const wanted = Math.min(missing, FLEET_REPAIR_PER_YEAR * dt);
      const paid = consume(
        sim,
        port.inventory,
        "metal",
        Math.min(wanted, aboveFloor),
      );
      if (paid > 0) star.fleetHealth = health + paid;
    }
  }
  // Orbital defence is built works: it only grows by spending port metal.
  repairOrbitalDefense(sim, star, dt, port, flags);
  // Ground fortifications (Task 11): built beside orbital defence at
  // DEFENSE_METAL_PER_POINT kt/point, up to the cap at
  // FORTIFICATION_BUILD_PER_YEAR points/yr, only from port metal above
  // the colony floor. Every owned port world above the floor builds.
  {
    const current = sanitizedFortifications(star);
    if (current < FORTIFICATION_CAP) {
      const metalNow = Number.isFinite(port.inventory.metal)
        ? Math.max(0, port.inventory.metal)
        : 0;
      const aboveFloor = Math.max(0, metalNow - COLONY_METAL_FLOOR);
      const wantedPoints = Math.min(
        FORTIFICATION_CAP - current,
        FORTIFICATION_BUILD_PER_YEAR *
          dt *
          (sim.factions[star.owner]?.mods?.fortBuild ?? 1),
      );
      const paid = consume(
        sim,
        port.inventory,
        "metal",
        Math.min(wantedPoints * DEFENSE_METAL_PER_POINT, aboveFloor),
      );
      if (paid > 0)
        star.fortifications = current + paid / DEFENSE_METAL_PER_POINT;
    }
  }
}
export type CrossingOutcome = "arrived" | "lost";
type Arrival = CrossingOutcome | "return";

/**
 * Refuel a ship at `starId` when the star has an operating port owned by the
 * ship's faction or an accord partner. Jump charges are the ship's own lane
 * fuel and refill to `capacity` on docking; no port deuterium is consumed, so
 * crowded ports never strand fleets waiting in a refuelling queue.
 */
function refuelShipAtPort(
  sim: Simulation,
  ship: Ship,
  starId: string,
  fuel: number,
  capacity: number,
): number {
  if (fuel >= capacity) return fuel;
  const star = starByIdMap(sim).get(starId);
  if (!star || !canRefuelAt(sim, star, ship.owner)) return fuel;
  const port = star.facilities.find((facility) => facility?.kind === "port");
  if (!port) return fuel;
  return capacity;
}

export function redirectVessel(
  sim: Simulation,
  ship: Ship,
  from: Star,
  to: Star,
) {
  // Legacy ships (no jump tank) keep the original direct crossing untouched.
  if (ship.fuelCapacity === undefined) {
    ship.origin = from.id;
    ship.destination = to.id;
    ship.progress = 0;
    ship.totalYears = travelYears(sim, from, to, ship.owner);
    Object.assign(ship, routeFields(sim, from, to, sim.year, ship.totalYears));
    return;
  }
  const capacity =
    Number.isFinite(ship.fuelCapacity) && ship.fuelCapacity > 0
      ? Math.max(1, Math.floor(ship.fuelCapacity))
      : fuelCapacityForKind(ship.kind);
  let fuel = Number.isFinite(ship.fuel)
    ? Math.max(0, Math.min(capacity, ship.fuel!))
    : capacity;
  let plan = planVoyage(sim, from, to, ship.owner, ship.kind, { fuel });
  if (!plan.ok && fuel < capacity) {
    // A ship docking at an owned or accord port tops up its jump tank before
    // routing home.
    const fromStar = starById(sim, from.id);
    if (fromStar && canRefuelAt(sim, fromStar, ship.owner)) {
      const trial = planVoyage(sim, from, to, ship.owner, ship.kind, {
        fuel: capacity,
      });
      if (trial.ok) {
        fuel = capacity;
        plan = trial;
      }
    }
  }
  if (!plan.ok && sim.galaxy === "chain") {
    // Chain-galaxy redirects stay on the hyperlane web: try a full tank, then
    // a hop-by-hop emergency route. Never use a direct cross-galaxy crossing.
    if (fuel < capacity) {
      const trial = planVoyage(sim, from, to, ship.owner, ship.kind, {
        fuel: capacity,
      });
      if (trial.ok) {
        fuel = capacity;
        plan = trial;
      }
    }
    if (!plan.ok) {
      const emergency = planVoyage(sim, from, to, ship.owner, ship.kind, {
        fuel,
        allowEmergency: true,
      });
      if (emergency.ok) plan = emergency;
    }
  }
  if (plan.ok) {
    ship.origin = from.id;
    ship.destination = to.id;
    ship.progress = 0;
    ship.totalYears = plan.totalYears;
    Object.assign(
      ship,
      routeFields(sim, from, to, sim.year, plan.totalYears, plan.hops),
    );
    ship.fuel = plan.startingFuel;
    ship.fuelCapacity = capacity;
    ship.waitingForFuel = false;
    return;
  }
  if (sim.galaxy === "chain") {
    // A connected web always yields an emergency hop route for valid stars;
    // never fall through to the legacy direct crossing in a chain galaxy.
    return;
  }
  // No fuelled lane route: fall back to the legacy direct crossing so an
  // already-launched ship can still divert home.
  ship.origin = from.id;
  ship.destination = to.id;
  ship.progress = 0;
  ship.totalYears = travelYears(sim, from, to, ship.owner);
  Object.assign(ship, routeFields(sim, from, to, sim.year, ship.totalYears));
  ship.fuel = fuel;
  ship.fuelCapacity = capacity;
  ship.waitingForFuel = false;
}

function hopBoundaryIndex(frac: number[], progress: number): number {
  const count = frac.length - 1;
  if (count <= 0) return -1;
  let best = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < count; i++) {
    const diff = Math.abs(frac[i] - progress);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  if (bestDiff <= 1e-6) return best;
  let index = -1;
  for (let i = 0; i < count; i++)
    if (frac[i] <= progress + 1e-9) index = i;
  return index;
}

/**
 * Advance a ship one fixed tick. Legacy ships (no route.hops) keep the exact
 * linear progress rule. Hopped ships advance along their hop legs, burn one
 * jump charge at each hop boundary and refill their jump tank at owned or
 * accord ports. A waypoint that changed hands grants an emergency charge.
 */
function advanceShip(sim: Simulation, ship: Ship, dt: number): boolean {
  const hops = ship.route?.hops;
  if (!Array.isArray(hops) || hops.length === 0) {
    ship.progress += dt / ship.totalYears;
    return ship.progress >= 1;
  }
  const n = hops.length;
  const yearList = hops.map((hop) =>
    Number.isFinite(hop.years) && hop.years > 0 ? hop.years : 0,
  );
  let sumYears = 0;
  for (const years of yearList) sumYears += years;
  if (!(sumYears > 0)) {
    ship.progress += dt / ship.totalYears;
    return ship.progress >= 1;
  }
  const frac: number[] = [];
  let cumulative = 0;
  for (let i = 0; i < n; i++) {
    cumulative += yearList[i];
    frac.push(i === n - 1 ? 1 : cumulative / sumYears);
  }
  const rawCapacity = ship.fuelCapacity;
  const capacity =
    Number.isFinite(rawCapacity) && rawCapacity! >= 1
      ? Math.max(1, Math.floor(rawCapacity!))
      : fuelCapacityForKind(ship.kind);
  let fuel = Number.isFinite(ship.fuel)
    ? Math.max(0, Math.min(capacity, ship.fuel!))
    : capacity;
  ship.fuelCapacity = capacity;
  const totalYears =
    Number.isFinite(ship.totalYears) && ship.totalYears > 0
      ? ship.totalYears
      : sumYears;
  let progress = Number.isFinite(ship.progress)
    ? Math.max(0, Math.min(1, ship.progress))
    : 0;

  if (ship.waitingForFuel) {
    const boundary = hopBoundaryIndex(frac, progress);
    if (boundary >= 0 && boundary < n - 1) {
      fuel = refuelShipAtPort(
        sim,
        ship,
        hops[boundary].to,
        fuel,
        capacity,
      );
      if (fuel < 1) fuel = 1;
      ship.waitingForFuel = false;
      progress = frac[boundary];
    } else {
      ship.waitingForFuel = false;
    }
  }

  let remaining = dt / totalYears;
  let hopIndex = 0;
  while (hopIndex < n && frac[hopIndex] <= progress + 1e-12) hopIndex++;
  if (hopIndex >= n) {
    ship.progress = 1;
    ship.fuel = fuel;
    return true;
  }
  let guard = 0;
  while (remaining > 1e-15 && hopIndex < n && guard++ < n * 2 + 8) {
    const gap = frac[hopIndex] - progress;
    if (remaining >= gap - 1e-12) {
      remaining = Math.max(0, remaining - Math.max(0, gap));
      progress = frac[hopIndex];
      fuel = Math.max(0, fuel - 1);
      ship.fuel = fuel;
      if (hopIndex === n - 1) {
        ship.progress = 1;
        ship.fuel = fuel;
        return true;
      }
      const waypointId = hops[hopIndex].to;
      fuel = refuelShipAtPort(sim, ship, waypointId, fuel, capacity);
      if (fuel < 1) {
        // Safety valve for a waypoint that changed hands mid-flight: every
        // ship can jury-rig one emergency jump rather than strand forever.
        const star = starById(sim, waypointId);
        fuel = 1;
        log(
          sim,
          "logistics",
          `${ship.name} draws on an emergency jump charge at ${star?.name ?? waypointId}.`,
          waypointId,
        );
      }
      ship.fuel = fuel;
      hopIndex++;
      ship.progress = progress;
      continue;
    }
    progress += remaining;
    remaining = 0;
  }
  if (progress > 1) progress = 1;
  ship.progress = progress;
  ship.fuel = fuel;
  return false;
}

function friendlyTerminal(
  sim: Simulation,
  ship: Ship,
  from: Star,
  homeId: string,
) {
  const home = starById(sim, homeId);
  if (home?.owner === ship.owner && operatingPort(home)) return home;
  if (sim.galaxy === "chain") {
    const hopsFromMap = hopDistancesFrom(sim, from.id);
    const hopsFrom = (star: Star): number =>
      hopsFromMap.get(star.id) ?? Infinity;
    return sim.stars
      .filter((star) => star.owner === ship.owner && operatingPort(star))
      .sort((a, b) => {
        const ha = hopsFrom(a);
        const hb = hopsFrom(b);
        return (ha < hb ? -1 : ha > hb ? 1 : 0) || a.id.localeCompare(b.id);
      })[0];
  }
  return sim.stars
    .filter((star) => star.owner === ship.owner && operatingPort(star))
    .sort(
      (a, b) =>
        distanceLY(from, a) - distanceLY(from, b) || a.id.localeCompare(b.id),
    )[0];
}

function loseCargo(sim: Simulation, ship: Ship): "lost" {
  for (const resource of RESOURCES)
    sim.ledger.consumed[resource] += ship.cargo[resource];
  if (ship.kind === "troopTransport") {
    // Every embarked soldier aboard a lost transport is accounted as lost,
    // exactly once: this path runs once per terminal crossing.
    const embarked = Math.max(0, Number.isFinite(ship.troops) ? ship.troops! : 0);
    const aboard = Math.max(
      0,
      Number.isFinite(ship.population) ? ship.population : 0,
    );
    sim.troopsLost += Math.min(embarked, aboard);
  }
  return "lost";
}

function unloadCargo(star: Star, port: Facility, ship: Ship, year: number) {
  for (const resource of RESOURCES)
    port.inventory[resource] += ship.cargo[resource];
  receipt(star, {
    id: `receipt-${ship.id}${ship.trade ? `-${ship.trade.leg}` : ""}`,
    year,
    carrierId: ship.id,
    carrierName: ship.name,
    origin: ship.origin,
    destination: port.id,
    originWorld: ship.originWorld,
    destinationWorld: getFacilityWorld(star, port),
    cargo: { ...ship.cargo },
    mode: "interstellar",
  });
}

function receivePassengers(star: Star, ship: Ship) {
  const residents = star.population + ship.population;
  if (residents > 0) {
    star.humanShare =
      (star.population * star.humanShare + ship.population * ship.humanShare) /
      residents;
  }
  star.population = residents;
}

function addBorderPressure(
  sim: Simulation,
  relation: FactionRelation,
  star: Star,
  points: number,
  message: string,
  shipId: string,
) {
  if (relation.status !== "truce") {
    relation.pressure += points;
    relation.lastIncident = { year: sim.year, starId: star.id };
  }
  recordDiplomacy(sim, relation, "border", message, star.id, shipId);
}

function recordFrontierSettlement(sim: Simulation, star: Star, ship: Ship) {
  const foreignPorts = new Map<number, { star: Star; distance: number }>();
  if (sim.galaxy === "chain") {
    const hopsFromStar = hopDistancesFrom(sim, star.id);
    for (const neighbor of sim.stars) {
      if (neighbor.owner === star.owner || !operatingPort(neighbor)) continue;
      const hops = hopsFromStar.get(neighbor.id) ?? Infinity;
      if (hops > 4) continue;
      const previous = foreignPorts.get(neighbor.owner);
      if (!previous || hops < previous.distance)
        foreignPorts.set(neighbor.owner, { star: neighbor, distance: hops });
    }
  } else {
    for (const neighbor of sim.stars) {
      if (neighbor.owner === star.owner || !operatingPort(neighbor)) continue;
      const distance = distanceLY(star, neighbor);
      if (distance > 16) continue;
      const previous = foreignPorts.get(neighbor.owner);
      if (!previous || distance < previous.distance)
        foreignPorts.set(neighbor.owner, { star: neighbor, distance });
    }
  }
  for (const { star: neighbor } of foreignPorts.values()) {
    const relation = relationFor(sim, star.owner, neighbor.owner);
    if (!relation) continue;
    rememberPorts(relation, star, neighbor);
    addBorderPressure(
      sim,
      relation,
      star,
      2,
      `${sim.factions[star.owner].name} settled ${star.name} near the ${sim.factions[neighbor.owner].name} terminal at ${neighbor.name}, raising border concerns.`,
      ship.id,
    );
  }
}

/** Same-tick arrival order at one destination: warships, transports, then the rest. */
const ARRIVAL_KIND_PRIORITY: Record<ShipKind, number> = {
  warship: 0,
  troopTransport: 1,
  freighter: 2,
  colony: 3,
};

function arriveTrade(
  sim: Simulation,
  ship: Ship,
  target: Star,
  trade: TradeVoyage,
): Arrival {
  const relation = relationFor(sim, ship.owner, trade.partnerId)!;
  const terminal = operatingPort(target);
  if (trade.leg !== "outbound" && terminal && target.owner === ship.owner) {
    unloadCargo(target, terminal, ship, sim.year);
    receivePassengers(target, ship);
    target.stocks = getInventory(target);
    syncWorlds(target);
    recordDiplomacy(
      sim,
      relation,
      "return",
      `${ship.name} delivered ${trade.leg === "return" ? "its imports" : "its original cargo"} to ${target.name}.`,
      target.id,
      ship.id,
    );
    return "arrived";
  }
  const home = friendlyTerminal(sim, ship, target, trade.homeId);
  if (!home) {
    recordDiplomacy(
      sim,
      relation,
      "refused",
      `${ship.name} lost its cargo and crew after it could find no operating friendly terminal near ${target.name}.`,
      target.id,
      ship.id,
    );
    return loseCargo(sim, ship);
  }
  if (trade.leg !== "outbound") {
    recordDiplomacy(
      sim,
      relation,
      "refused",
      `${target.name} could no longer accept ${ship.name}. The freighter diverted to ${home.name}.`,
      target.id,
      ship.id,
    );
  } else {
    const accordOpen =
      relation.status === "accord" && relation.sinceYear === trade.accordSince;
    if (
      terminal &&
      target.owner === trade.partnerId &&
      accordOpen &&
      canExport(
        {
          ...terminal.inventory,
          [trade.offered]: terminal.inventory[trade.offered] + trade.quantity,
        },
        trade.requested,
        trade.quantity,
      )
    ) {
      unloadCargo(target, terminal, ship, sim.year);
      terminal.inventory[trade.requested] -= trade.quantity;
      ship.cargo = cargo({ [trade.requested]: trade.quantity });
      target.stocks = getInventory(target);
      trade.leg = "return";
      relation.exchanges++;
      relation.lastExchangeYear = sim.year;
      relation.pressure = Math.max(0, relation.pressure - 1);
      recordDiplomacy(
        sim,
        relation,
        "exchange",
        `${ship.name} exchanged ${trade.quantity} kt of ${resourceLabels[trade.offered].toLowerCase()} for ${trade.quantity} kt of ${resourceLabels[trade.requested].toLowerCase()} at ${target.name}.`,
        target.id,
        ship.id,
      );
    } else {
      trade.leg = "refused";
      const reason = !accordOpen
        ? "the trade accord closed"
        : target.owner !== trade.partnerId || !terminal
          ? "the partner terminal changed hands or closed"
          : "the partner terminal needed to keep its remaining reserves";
      recordDiplomacy(
        sim,
        relation,
        "refused",
        `${ship.name} could not exchange cargo at ${target.name} because ${reason}. The freighter is returning to ${home.name}.`,
        target.id,
        ship.id,
      );
    }
  }
  redirectVessel(sim, ship, target, home);
  return "return";
}

function permittedBattle(sim: Simulation, ship: Ship, target: Star) {
  const order = ship.militaryOrder;
  if (
    !order ||
    order.kind === "returning" ||
    order.targetFactionId !== target.owner
  )
    return;
  const relation = relationFor(sim, ship.owner, target.owner);
  if (!relation) return;
  if (order.kind === "autonomous")
    return relation.status === "war" && relation.sinceYear === order.warSince
      ? relation
      : undefined;
  if (relation.status !== "war") {
    const origin = starById(sim, ship.origin);
    if (origin?.owner === ship.owner) rememberPorts(relation, origin, target);
    changeRelation(
      sim,
      relation,
      "war",
      `${ship.name} arrived at ${target.name} under a standing military order, opening hostilities between ${sim.factions[ship.owner].name} and ${sim.factions[target.owner].name}.`,
      target.id,
      ship.id,
    );
  }
  return relation;
}

function arriveTroopTransport(
  sim: Simulation,
  ship: Ship,
  target: Star,
): Arrival {
  const aboard = Math.max(
    0,
    Number.isFinite(ship.population) ? ship.population : 0,
  );
  const embarked = Math.min(
    aboard,
    Math.max(0, Number.isFinite(ship.troops) ? ship.troops! : 0),
  );
  ship.population = aboard;
  ship.troops = embarked;
  if (target.owner === ship.owner) {
    const port = operatingPort(target);
    if (!port) return loseCargo(sim, ship);
    unloadCargo(target, port, ship, sim.year);
    receivePassengers(target, ship);
    const capacity = Math.max(
      0,
      target.population - Math.max(0, target.invasion?.troops || 0),
    );
    const garrison = Math.max(0, Number.isFinite(target.troops) ? target.troops : 0);
    const stationed = garrison + embarked;
    if (stationed > capacity) sim.troopsLost += stationed - capacity;
    target.troops = Math.min(stationed, capacity);
    target.stocks = getInventory(target);
    syncWorlds(target);
    // Chronicle the troops actually stationed after the capacity clamp,
    // not the embarked count: any excess was already recorded as lost.
    const stationedDelta = Math.max(0, target.troops - garrison);
    log(
      sim,
      "logistics",
      `${ship.name} delivered ${stationedDelta} troops to ${target.name}.`,
      target.id,
    );
    return "arrived";
  }
  const home = friendlyTerminal(sim, ship, target, ship.origin);
  const divertHome = (): Arrival => {
    if (!home) {
      log(
        sim,
        "conflict",
        `${ship.name} could not land at ${target.name} and was lost without a friendly terminal.`,
        target.id,
      );
      return loseCargo(sim, ship);
    }
    ship.militaryOrder = { kind: "returning" };
    redirectVessel(sim, ship, target, home);
    log(
      sim,
      "logistics",
      `${ship.name} could not land at ${target.name} and is returning to ${home.name} with its troops aboard.`,
      target.id,
    );
    return "return";
  };
  if (target.owner < 0) return divertHome();
  const relation = permittedBattle(sim, ship, target);
  if (!relation) return divertHome();
  if (target.invasion && target.invasion.factionId !== ship.owner)
    return divertHome();
  // Blockade: while stationed defender hulls remain, or orbital defence
  // points remain above the suppression threshold, the transport cannot
  // land — including reinforcements for this faction's own beachhead.
  // It turns for home with troops and cargo aboard (never destroyed for
  // this). Friendly destinations are handled above and never reach here.
  const defensePoints = Number.isFinite(target.defense)
    ? Math.max(0, target.defense)
    : 0;
  if (
    stationedHulls(target) > 0 ||
    defensePoints > ORBITAL_BLOCKADE_THRESHOLD
  )
    return divertHome();
  // Enemy landing: the survivors join the world's people and form (or
  // reinforce) the invasion with the ship's remaining cargo as supply.
  // Ownership never changes here — resolveGroundBattle owns capture.
  receivePassengers(target, ship);
  const existing = Math.max(0, target.invasion?.troops || 0);
  const capacity = Math.max(
    0,
    target.population -
      Math.max(0, Number.isFinite(target.troops) ? target.troops : 0) -
      existing,
  );
  const landing = Math.min(embarked, capacity);
  if (landing < embarked) sim.troopsLost += embarked - landing;
  if (!target.invasion)
    target.invasion = {
      factionId: ship.owner,
      troops: 0,
      supplies: emptyCargo(),
      casualtiesTaken: 0,
      defenderLossesDealt: 0,
      collateralTaken: 0,
      salvageRecovered: 0,
      landedYear: sim.year,
    };
  target.invasion.troops = existing + landing;
  for (const r of RESOURCES)
    target.invasion.supplies[r] += Math.max(
      0,
      Number.isFinite(ship.cargo[r]) ? ship.cargo[r] : 0,
    );
  target.stocks = getInventory(target);
  syncWorlds(target);
  log(
    sim,
    "conflict",
    `${sim.factions[ship.owner].name} landed ${landing} troops at ${target.name} aboard ${ship.name}. The defenders still hold the world.`,
    target.id,
    "engagement",
  );
  return "arrived";
}

function arrive(sim: Simulation, ship: Ship): Arrival {
  const target = starById(sim, ship.destination)!;
  if (target.destroyed) {
    const message = `${ship.name} was lost in the remnants of ${target.name}.`;
    if (ship.trade)
      recordDiplomacy(
        sim,
        relationFor(sim, ship.owner, ship.trade.partnerId)!,
        "refused",
        message,
        target.id,
        ship.id,
      );
    else log(sim, "conflict", message, target.id);
    return loseCargo(sim, ship);
  }
  if (ship.trade) return arriveTrade(sim, ship, target, ship.trade);
  if (ship.kind === "troopTransport")
    return arriveTroopTransport(sim, ship, target);
  if (ship.kind === "warship" && target.owner !== ship.owner) {
    const relation = permittedBattle(sim, ship, target);
    if (!relation) {
      const order = ship.militaryOrder;
      const pair =
        order && order.kind !== "returning"
          ? relationFor(sim, ship.owner, order.targetFactionId)
          : undefined;
      const home = friendlyTerminal(sim, ship, target, ship.origin);
      if (!home) {
        log(
          sim,
          "conflict",
          `${ship.name} stood down at ${target.name} and was lost without a friendly terminal.`,
          target.id,
        );
        return loseCargo(sim, ship);
      }
      ship.militaryOrder = { kind: "returning" };
      redirectVessel(sim, ship, target, home);
      const message = `${ship.name} stood down at ${target.name} and is returning to ${home.name}.`;
      if (pair)
        recordDiplomacy(sim, pair, "refused", message, target.id, ship.id);
      else log(sim, "logistics", message, target.id);
      return "return";
    }
    // Orbital battle against the stationed hulls and defence points.
    // A warship never captures a world by itself: ownership changes only
    // when landed ground troops collapse the garrison. The surviving
    // hull cannot dock or station at a hostile world either, so it
    // fights, then redirects home; transports arriving later (including
    // later in this same tick) meet whatever defence remains.
    const battle = resolveOrbitalBattle(sim, target, ship.owner, 1, ship.health);
    if (battle.attackerHullsLost === 0) ship.health = battle.attackerHealthAfter;
    const orbitalLosses = `${battle.defenderHullsLost} defender hulls and ${Math.round(battle.orbitalDamage)} orbital-defence points destroyed`;
    const battleReport = `Battle report: attacker hulls lost: ${battle.attackerHullsLost}; defender hulls lost: ${battle.defenderHullsLost}; defence damage: ${Math.round(battle.orbitalDamage)}; salvage credited: ${Math.round(battle.attackerSalvageMetal + battle.defenderSalvageMetal)} kt.`;
    const survivorHealth =
      battle.attackerHullsLost === 0
        ? ` Attacker ship health: ${Math.round(battle.attackerHealthAfter)}%.`
        : "";
    if (battle.attackerHullsLost > 0) {
      log(
        sim,
        "conflict",
        `${ship.name} was destroyed in the battle of ${target.name} (${orbitalLosses}). The defenders held. ${battleReport} Attacker ship health: ${Math.round(battle.attackerHealthAfter)}%.`,
        target.id,
        "engagement",
      );
      return loseCargo(sim, ship);
    }
    const home = friendlyTerminal(sim, ship, target, ship.origin);
    if (!home) {
      log(
        sim,
        "conflict",
        `${ship.name} survived the battle of ${target.name} (${orbitalLosses}) but was lost without a friendly terminal. ${battleReport}${survivorHealth}`,
        target.id,
        "engagement",
      );
      return loseCargo(sim, ship);
    }
    ship.militaryOrder = { kind: "returning" };
    redirectVessel(sim, ship, target, home);
    const suppressed =
      stationedHulls(target) === 0 &&
      (Number.isFinite(target.defense) ? Math.max(0, target.defense) : 0) <=
        ORBITAL_BLOCKADE_THRESHOLD;
    log(
      sim,
      "conflict",
      suppressed
        ? `${ship.name} suppressed the defences of ${target.name} in orbit (${orbitalLosses}) and is returning to ${home.name}. The defenders still hold the world. ${battleReport}${survivorHealth}`
        : `${ship.name} fought at ${target.name} (${orbitalLosses}) and is returning to ${home.name}. The defenders still hold the world. ${battleReport}${survivorHealth}`,
      target.id,
      "engagement",
    );
    return "return";
  }
  if (
    ship.kind === "freighter" &&
    target.owner !== ship.owner &&
    target.invasion?.factionId === ship.owner
  ) {
    // Beachhead resupply: the cargo joins the invasion's landed supplies,
    // never the defender's port — unless the orbit is still blockaded when
    // the freighter arrives (warships arriving this same tick resolved
    // first), in which case it turns for home with cargo and crew preserved.
    const defensePoints = Number.isFinite(target.defense)
      ? Math.max(0, target.defense)
      : 0;
    if (
      stationedHulls(target) > 0 ||
      defensePoints > ORBITAL_BLOCKADE_THRESHOLD
    ) {
      const home = friendlyTerminal(sim, ship, target, ship.origin);
      if (!home) {
        log(
          sim,
          "conflict",
          `${ship.name} could not deliver supplies to the beachhead at ${target.name} and was lost without a friendly terminal.`,
          target.id,
        );
        return loseCargo(sim, ship);
      }
      redirectVessel(sim, ship, target, home);
      log(
        sim,
        "logistics",
        `${ship.name} could not deliver supplies to the beachhead at ${target.name} and is returning to ${home.name} with its cargo aboard.`,
        target.id,
      );
      return "return";
    }
    const invasion = target.invasion;
    for (const resource of RESOURCES)
      invasion.supplies[resource] += Math.max(
        0,
        Number.isFinite(ship.cargo[resource]) ? ship.cargo[resource] : 0,
      );
    receivePassengers(target, ship);
    target.stocks = getInventory(target);
    syncWorlds(target);
    log(
      sim,
      "logistics",
      `${ship.name} delivered supplies to the ${sim.factions[ship.owner].name} beachhead at ${target.name}.`,
      target.id,
    );
    return "arrived";
  }
  if (ship.kind === "colony" && target.owner < 0) {
    target.owner = ship.owner;
    getWorlds(sim, target);
    target.facilities = facilities(target.id, false);
    placeFacilities(target);
    for (const f of target.facilities) f.inventory = emptyCargo();
    target.defense = 15;
    target.troops = 0;
    target.warships = 0;
    target.fleetHealth = 0;
    target.fortifications = 0;
    if (target.invasion) {
      for (const r of RESOURCES)
        sim.ledger.consumed[r] += target.invasion.supplies[r];
      delete target.invasion;
    }
    // Defensive sink, mirroring the invasion-supplies sink above: an
    // unclaimed star organically holds no pool, but never let one ride
    // into the new colony unaccounted — it is lost, recorded as consumed.
    sim.ledger.consumed.metal += sanitizedSalvageMetal(target);
    target.salvageMetal = 0;
    const origin = starById(sim, ship.origin)!;
    const event = log(
      sim,
      "colony",
      `${sim.factions[ship.owner].name} established a settlement in ${target.name}. Its first settlers arrived from ${origin.name} aboard ${ship.name}.`,
      target.id,
      "settlement",
    );
    target.settlement = { factionId: ship.owner, originId: origin.id, event };
    recordFrontierSettlement(sim, target, ship);
  } else if (ship.kind === "colony" && target.owner !== ship.owner) {
    const destination = starById(sim, ship.origin);
    const relation = relationFor(sim, ship.owner, target.owner);
    if (relation) {
      if (destination?.owner === ship.owner)
        rememberPorts(relation, destination, target);
      addBorderPressure(
        sim,
        relation,
        target,
        3,
        `${ship.name} reached ${target.name} after the ${sim.factions[target.owner].name} had claimed it, creating a settlement dispute.`,
        ship.id,
      );
    }
  }
  if (target.owner !== ship.owner) {
    const home = friendlyTerminal(sim, ship, target, ship.origin);
    if (home) {
      redirectVessel(sim, ship, target, home);
      log(sim, "logistics", `${ship.name} could not dock at ${target.name} and diverted to ${home.name}.`, target.id);
      return "return";
    }
    log(sim, "logistics", `${ship.name} was unable to find a friendly port after reaching ${target.name}.`, target.id);
    return loseCargo(sim, ship);
  }
  const port = target.facilities.find((f) => f.kind === "port");
  if (port) {
    unloadCargo(target, port, ship, sim.year);
    receivePassengers(target, ship);
    // A surviving warship stations in orbit instead of vanishing into
    // its crew. Build-and-launch hulls unload their cargo above; hulls
    // dispatched from station arrive empty-handed by construction. A
    // damaged hull joins the stationed fleet damaged.
    if (ship.kind === "warship") {
      const healthBefore = stationedFleetHealth(target);
      const arrivingHullHealth =
        typeof ship.health === "number" && Number.isFinite(ship.health)
          ? Math.min(100, Math.max(0, ship.health))
          : 100;
      target.warships = stationedHulls(target) + 1;
      target.fleetHealth = healthBefore + arrivingHullHealth;
      syncFleetHealth(target);
    }
    target.stocks = getInventory(target);
    syncWorlds(target);
    if (ship.kind === "freighter")
      log(
        sim,
        "logistics",
        `${ship.name} delivered ${Math.round(sumCargo(ship.cargo))} kt of supplies to ${target.name}.`,
        target.id,
      );
    return "arrived";
  }
  return loseCargo(sim, ship);
}

interface PortSite {
  star: Star;
  terminal: Facility;
}

interface ForeignRoute {
  origin: PortSite;
  destination: PortSite;
  years: number;
}

function portsByFaction(sim: Simulation) {
  const ports = new Map<number, PortSite[]>();
  for (const star of sim.stars) {
    const terminal = operatingPort(star);
    if (!terminal) continue;
    const sites = ports.get(star.owner);
    if (sites) sites.push({ star, terminal });
    else ports.set(star.owner, [{ star, terminal }]);
  }
  return ports;
}

function portStarsFrom(ports: Map<number, PortSite[]>): Star[] {
  const stars: Star[] = [];
  for (const sites of ports.values())
    for (const site of sites) stars.push(site.star);
  return stars;
}

/**
 * Per-review distance matrix over the operating port sites (P <= 160).
 * Legacy galaxies store light-years using the exact `distanceLY` arithmetic
 * (hypot * LIGHT_YEARS_PER_UNIT; hypot is sign-symmetric so the symmetric
 * matrix equals both argument orders) and `yearsBetween` uses `yearsFrom`, the
 * same max(2, distance / speed) arithmetic as `travelYears`.
 * Hyperlane-web galaxies (`chain` flag) store unweighted hop counts from the
 * cached BFS hop distances and `yearsBetween` multiplies them by the origin
 * site owner's drive-based jump duration.
 */
const reviewPortTableCache = new WeakMap<
  Simulation,
  {
    stars: Star[];
    owners: number[];
    speeds: Map<number, number>;
    table: PortDistanceTable;
  }
>();
/**
 * Reuse the O(P^2) port distance matrix across two-year war reviews while the
 * operating port list and owner drive speeds are unchanged (the late game has
 * ~1,200 ports and the hop topology never changes).
 */
function cachedReviewPortTable(
  sim: Simulation,
  stars: readonly Star[],
): PortDistanceTable {
  const cached = reviewPortTableCache.get(sim);
  if (cached && cached.stars.length === stars.length) {
    let same = true;
    for (let i = 0; i < stars.length; i++) {
      if (cached.stars[i] !== stars[i] || cached.owners[i] !== stars[i].owner) {
        same = false;
        break;
      }
    }
    if (same) {
      let speedsSame = true;
      for (const [owner, speed] of cached.speeds) {
        if (shipSpeed(sim, owner) !== speed) {
          speedsSame = false;
          break;
        }
      }
      if (speedsSame) return cached.table;
    }
  }
  const table = new PortDistanceTable(sim, stars);
  const speeds = new Map<number, number>();
  for (const [owner, speed] of table.speedByOwner) speeds.set(owner, speed);
  reviewPortTableCache.set(sim, {
    stars: stars.slice(),
    owners: stars.map((star) => star.owner),
    speeds,
    table,
  });
  return table;
}

export class PortDistanceTable {
  readonly stars: readonly Star[];
  readonly index: ReadonlyMap<Star, number>;
  readonly distances: Float64Array;
  readonly speedByOwner: ReadonlyMap<number, number>;
  readonly chain: boolean;
  private readonly speedBySite: Float64Array;

  constructor(sim: Simulation, stars: readonly Star[]) {
    this.stars = stars;
    const p = stars.length;
    const index = new Map<Star, number>();
    const speedByOwner = new Map<number, number>();
    const speedBySite = new Float64Array(p);
    for (let i = 0; i < p; i++) {
      const star = stars[i];
      index.set(star, i);
      let speed = speedByOwner.get(star.owner);
      if (speed === undefined) {
        speed = shipSpeed(sim, star.owner);
        speedByOwner.set(star.owner, speed);
      }
      speedBySite[i] = speed;
    }
    const chain = sim.galaxy === "chain";
    const distances = new Float64Array(p * p);
    if (chain) {
      // Dense numeric hop rows avoid per-pair string Map hashing in the
      // O(P^2) matrix build (P up to hundreds of ports every two years).
      const network = hopNetworkFor(sim);
      const rows: Array<Int16Array | undefined> = new Array(p);
      const columnIndex = new Int32Array(p);
      for (let i = 0; i < p; i++) {
        rows[i] = network.row(stars[i].id);
        columnIndex[i] = network.index.get(stars[i].id) ?? -1;
      }
      for (let i = 0; i < p; i++) {
        const a = stars[i];
        const row = rows[i];
        for (let j = i + 1; j < p; j++) {
          const b = stars[j];
          let distance: number;
          const target = columnIndex[j];
          const hops =
            row && target >= 0 ? row[target] : -1;
          if (hops >= 0) distance = hops;
          else distance = distanceLY(a, b);
          distances[i * p + j] = distance;
          distances[j * p + i] = distance;
        }
      }
    } else {
      for (let i = 0; i < p; i++) {
        const a = stars[i];
        for (let j = i + 1; j < p; j++) {
          const b = stars[j];
          const distance = Math.hypot(a.x - b.x, a.y - b.y) * LIGHT_YEARS_PER_UNIT;
          distances[i * p + j] = distance;
          distances[j * p + i] = distance;
        }
      }
    }
    this.index = index;
    this.distances = distances;
    this.speedByOwner = speedByOwner;
    this.chain = chain;
    this.speedBySite = speedBySite;
  }

  distanceBetween(from: number, to: number): number {
    return this.distances[from * this.stars.length + to];
  }

  yearsBetween(from: number, to: number): number {
    const distance = this.distanceBetween(from, to);
    if (this.chain)
      return distance * chainJumpYearsForSpeed(this.speedBySite[from]);
    return yearsFrom(distance, this.speedBySite[from]);
  }
}

function reachableRoutes(
  sim: Simulation,
  origins: PortSite[],
  destinations: PortSite[],
  spatial?: PortDistanceTable,
) {
  const routes: ForeignRoute[] = [];
  for (const origin of origins) {
    const originIndex = spatial?.index.get(origin.star);
    for (const destination of destinations) {
      const destinationIndex = originIndex === undefined
        ? undefined
        : spatial?.index.get(destination.star);
      const years = spatial && originIndex !== undefined && destinationIndex !== undefined
        ? spatial.yearsBetween(originIndex, destinationIndex)
        : travelYears(sim, origin.star, destination.star);
      if (years <= diplomaticRangeYears)
        routes.push({ origin, destination, years });
    }
  }
  return routes;
}

function byTravelTime(a: ForeignRoute, b: ForeignRoute) {
  return (
    a.years - b.years ||
    a.origin.star.id.localeCompare(b.origin.star.id) ||
    a.destination.star.id.localeCompare(b.destination.star.id)
  );
}

function routesBetween(
  sim: Simulation,
  first: PortSite[],
  second: PortSite[],
  spatial?: PortDistanceTable,
): ForeignRoute[] {
  return [
    ...reachableRoutes(sim, first, second, spatial),
    ...reachableRoutes(sim, second, first, spatial),
  ];
}

/**
 * Single-pass minimum under byTravelTime (optionally among routes satisfying
 * `accept`). byTravelTime is a total order over distinct origin/destination
 * port pairs, so the minimum equals sorted[0] — or the first accepted route
 * in sorted order — without sorting the whole route list.
 */
function minRoute(
  routes: readonly ForeignRoute[],
  accept?: (route: ForeignRoute) => boolean,
): ForeignRoute | undefined {
  let best: ForeignRoute | undefined;
  for (const route of routes) {
    if (accept && !accept(route)) continue;
    if (!best || byTravelTime(route, best) < 0) best = route;
  }
  return best;
}

export function readyWarship(sim: Simulation, { star, terminal }: PortSite) {
  void sim;
  // Ready when a hull can leave now: either one is already stationed, or
  // the port can build-and-launch one from its stocks. No cap on how
  // many warships a faction may have in flight.
  return (
    star.population >= crossingCrew + populationReserve &&
    (stationedHulls(star) > 0 ||
      RESOURCES.every(
        (resource) =>
          terminal.inventory[resource] + 1e-9 >= shipSupplies.warship[resource],
      ))
  );
}

function startExchange(
  sim: Simulation,
  relation: FactionRelation,
  { origin, destination }: ForeignRoute,
  offer: TradeOffer,
): boolean {
  const plan = planVoyage(
    sim,
    origin.star,
    destination.star,
    origin.star.owner,
    "freighter",
  );
  if (!plan.ok) return false;
  const ship = launchVessel(
    sim,
    origin.star,
    destination.star,
    origin.terminal,
    {
      kind: "freighter",
      cargo: cargo({ [offer.offered]: offer.quantity }),
      population: crossingCrew,
      trade: {
        ...offer,
        partnerId: destination.star.owner,
        homeId: origin.star.id,
        accordSince: relation.sinceYear,
        leg: "outbound",
      },
    },
    {
      totalYears: plan.totalYears,
      hops: plan.hops,
      fuel: plan.startingFuel,
      fuelCapacity: plan.fuelCapacity,
    },
  );
  rememberPorts(relation, origin.star, destination.star);
  recordDiplomacy(
    sim,
    relation,
    "dispatch",
    `${ship.name} left ${origin.star.name} for ${destination.star.name} with ${offer.quantity} kt of ${resourceLabels[offer.offered].toLowerCase()} to exchange for ${resourceLabels[offer.requested].toLowerCase()}.`,
    origin.star.id,
    ship.id,
  );
  return true;
}

function announceAccord(
  sim: Simulation,
  relation: FactionRelation,
  { origin, destination }: ForeignRoute,
) {
  rememberPorts(relation, origin.star, destination.star);
  changeRelation(
    sim,
    relation,
    "accord",
    `${sim.factions[origin.star.owner].name} and ${sim.factions[destination.star.owner].name} opened a trade accord between ${origin.star.name} and ${destination.star.name}.`,
    origin.star.id,
  );
}

/**
 * Establish the first diplomatic relation for a pair that has just met.
 * Non-Hive powers begin neutral and learn of one another through a first
 * contact event; the Great Hive immediately falls upon the other power and
 * opens a permanent war. `rememberPorts` runs first so the contact location
 * feeds war aims, events and the Relations panel.
 */
function establishFirstContact(
  sim: Simulation,
  relation: FactionRelation,
  route: ForeignRoute,
) {
  const [firstId, secondId] = relation.factions;
  const first = sim.factions[firstId];
  const second = sim.factions[secondId];
  if (!first || !second) return;
  const origin = route.origin.star;
  const destination = route.destination.star;
  const hive = isHiveFaction(first)
    ? first
    : isHiveFaction(second)
      ? second
      : undefined;
  if (hive) {
    const other = hive.id === firstId ? second : first;
    const hivePort = origin.owner === hive.id ? origin : destination;
    const otherPort = origin.owner === other.id ? origin : destination;
    rememberPorts(relation, hivePort, otherPort);
    changeRelation(
      sim,
      relation,
      "war",
      `${hive.name} falls upon ${other.name} without warning or terms.`,
      otherPort.id,
    );
    return;
  }
  rememberPorts(relation, origin, destination);
  changeRelation(
    sim,
    relation,
    "neutral",
    `${first.name} and ${second.name} made first contact between ${origin.name} and ${destination.name}.`,
    origin.id,
  );
  onFirstContact(sim, relation);
}

/**
 * First-contact review for the three-power galaxy: a pair with no relation
 * has not met yet, and meets once operating ports of both powers come within
 * diplomatic range. Relations are created only here (never at galaxy start),
 * so unmet powers never trade, fight, mobilize against or know one another.
 * Newly established pairs wait for the next diplomacy review to negotiate.
 */
function establishFirstContacts(
  sim: Simulation,
  ports: Map<number, PortSite[]>,
  spatial?: PortDistanceTable,
) {
  if (!isThreePowerGalaxy(sim)) return;
  const count = sim.factions.length;
  for (let firstId = 0; firstId < count; firstId++) {
    if (!sim.factions[firstId]) continue;
    for (let secondId = firstId + 1; secondId < count; secondId++) {
      if (!sim.factions[secondId]) continue;
      if (relationFor(sim, firstId, secondId)) continue;
      const firstPorts = ports.get(firstId);
      const secondPorts = ports.get(secondId);
      if (!firstPorts?.length || !secondPorts?.length) continue;
      const route = minRoute(
        routesBetween(sim, firstPorts, secondPorts, spatial),
      );
      if (!route) continue;
      const relation = newRelation(firstId, secondId, sim.year);
      sim.relations.push(relation);
      establishFirstContact(sim, relation, route);
    }
  }
}

function reviewDiplomacy(
  sim: Simulation,
  ports: Map<number, PortSite[]>,
  index: RelationIndex,
  spatial?: PortDistanceTable,
) {
  // One hoisted lookup per review; first star in array order wins like find.
  const starById = new Map<string, Star>();
  for (const star of sim.stars)
    if (!starById.has(star.id)) starById.set(star.id, star);
  const trading = new Set<FactionRelation>();
  for (const ship of sim.ships) {
    if (!ship.trade) continue;
    const relation = indexedRelationFor(index, ship.owner, ship.trade.partnerId);
    if (relation) trading.add(relation);
  }
  for (const relation of sim.relations) {
    const [firstId, secondId] = relation.factions;
    const hive =
      isHiveFaction(sim.factions[firstId]) ? sim.factions[firstId] :
      isHiveFaction(sim.factions[secondId]) ? sim.factions[secondId] : undefined;
    if (hive) {
      // The Great Hive never negotiates: no accords, trade, rivalry, truce or
      // lapse to neutrality. Any Hive relation remains a permanent war.
      if (relation.status !== "war")
        changeRelation(
          sim,
          relation,
          "war",
          `${hive.name} acknowledges no treaty and falls upon ${sim.factions[firstId === hive.id ? secondId : firstId].name}.`,
          hive.home,
        );
      continue;
    }
    const first = ports.get(firstId);
    const second = ports.get(secondId);
    const pair = `${sim.factions[firstId].name} and ${sim.factions[secondId].name}`;
    if (!first?.length || !second?.length) {
      if (relation.status !== "neutral")
        changeRelation(
          sim,
          relation,
          "neutral",
          `Relations between ${pair} lapsed after a civilization lost its last operating port.`,
          relation.ports?.[0],
        );
      continue;
    }

    const age = sim.year - relation.sinceYear;
    const incident = relation.lastIncident;
    if (incident && sim.year - incident.year >= 36)
      relation.pressure = Math.max(0, relation.pressure - 1);
    const allRoutes = () => routesBetween(sim, first, second, spatial);
    // Sorted iteration is kept only for the accord-trade branch below (it
    // walks routes until an offer fits); the [0]/first-ready branches take a
    // single-pass minimum instead of sorting.
    const routes = () => allRoutes().sort(byTravelTime);

    if (relation.status === "war") {
      // No timer/battle-count truce: wars end only by repeated-review
      // exhaustion (or a side losing its last port, handled above), judged
      // every two years by reviewWar — never by the calendar here.
      continue;
    }
    if (relation.status === "truce" && age < EXHAUSTION_TRUCE_YEARS) continue;

    if (
      relation.status === "neutral" ||
      relation.status === "truce" ||
      (relation.status === "rivalry" && relation.pressure < 3)
    ) {
      const route = minRoute(allRoutes());
      if (route) announceAccord(sim, relation, route);
      else if (relation.status !== "neutral")
        changeRelation(
          sim,
          relation,
          "neutral",
          `${pair} ended their ${relation.status}. A reachable port will be needed to reopen trade.`,
          relation.ports?.[0],
        );
      continue;
    }

    if (relation.status === "rivalry") {
      if (age < 12) continue;
      // Grievance and militarization ease the pressure needed to declare war:
      // a wronged, armed empire needs less provocation than a content one.
      const requiredPressure = (ownerId: number) => {
        const base = sim.factions[ownerId].disposition === "Militarist" ? 6 : 8;
        const ease =
          ((relation.grievance ?? 0) >= RIVALRY_GRIEVANCE_EASE_THRESHOLD ? 1 : 0)
          + ((sim.factions[ownerId].militarization ?? 0) >= RIVALRY_MILITARIZATION_EASE_THRESHOLD ? 1 : 0);
        return Math.max(4, base - ease);
      };
      const route = minRoute(allRoutes(), ({ origin }) =>
        relation.pressure >= requiredPressure(origin.star.owner) &&
        readyWarship(sim, origin),
      );
      if (!route) continue;
      const { origin, destination } = route;
      const dispute =
        (incident ? starById.get(incident.starId) : undefined) ??
        destination.star;
      rememberPorts(relation, origin.star, destination.star);
      changeRelation(
        sim,
        relation,
        "war",
        `${sim.factions[origin.star.owner].name} declared war on ${sim.factions[destination.star.owner].name} after border disputes around ${dispute.name}.`,
        dispute.id,
      );
      dispatch(
        sim,
        origin.star.id,
        destination.star.id,
        "warship",
        "autonomous",
      );
      continue;
    }

    const completedInAccord =
      relation.lastExchangeYear !== undefined &&
      relation.lastExchangeYear >= relation.sinceYear;
    if (relation.pressure >= 3 && age >= (completedInAccord ? 48 : 96)) {
      const site = incident ? starById.get(incident.starId) : undefined;
      changeRelation(
        sim,
        relation,
        "rivalry",
        `${pair} suspended trade after unresolved settlement disputes${site ? ` around ${site.name}` : ""}.`,
        site?.id ?? relation.ports?.[0],
      );
      continue;
    }
    if (trading.has(relation)) continue;
    for (const route of routes()) {
      const { origin, destination } = route;
      if (origin.star.population < crossingCrew + populationReserve) continue;
      const offer = offerFor(
        origin.terminal.inventory,
        destination.terminal.inventory,
      );
      if (!offer) continue;
      if (startExchange(sim, relation, route, offer)) break;
    }
  }
}

const charters = [
  { title: "Republic", disposition: "Cooperative" },
  { title: "Compact", disposition: "Expansionist" },
  { title: "Collective", disposition: "Scientific" },
  { title: "Directorate", disposition: "Militarist" },
  { title: "Assembly", disposition: "Cooperative" },
] as const;

type FoundCivilizationOptions = {
  kind?: "independence" | "revolt" | "crisis" | "seed";
  name?: string;
  description?: string;
  drive?: number;
  color?: string;
  lineage?: "human" | "alien";
  disposition?: string;
};

function foundCivilization(
  sim: Simulation,
  star: Star,
  parent?: Faction,
  intervention = false,
  options: FoundCivilizationOptions = {},
) {
  const id = sim.factions.length;
  const kind = options.kind;
  // Legacy random draws remain unconditional so existing save/seed streams
  // stay bit-identical even when a module supplies option overrides.
  const charter = charters[Math.floor(rnd(sim) * charters.length)];
  const alienNames = ["Ithari", "Nacrean", "Ossari", "Khelt", "Uruun", "Vellari", "Tavren", "Iskari", "Sevrin"];
  const people = parent ? star.name : alienNames[Math.floor(rnd(sim) * alienNames.length)];
  const title = `${people} ${charter.title}`;
  const name = options.name ?? (sim.factions.some((faction) => faction.name === title)
    ? `${people} ${star.name} ${charter.title}`
    : title);
  // Periphery breakaways can be founded on stars without a recorded
  // settlement event; avoid interpolating `undefined` into the message.
  const age = star.settlement
    ? Math.max(0, Math.floor(sim.year - star.settlement.event.year))
    : undefined;
  const message =
    kind === "revolt"
      ? `After years under foreign rule, the people of ${star.name} rose in revolt and founded the ${name}.`
      : kind === "crisis"
        ? `${name} emerged from the dark at ${star.name}.`
        : parent
          ? intervention
            ? `An intervention granted ${star.name} independence from the ${parent.name}. The ${name} took control of its orbital port.`
            : age !== undefined
              ? `After ${age} years of settlement, ${star.name} declared independence from the ${parent.name} and founded the ${name}.`
              : `${star.name} declared independence from the ${parent.name} and founded the ${name}.`
          : `An intervention founded the ${name}, an alien empire with its first inhabited worlds in ${star.name}.`;
  const eventType: EventType =
    kind === "crisis"
      ? "crisis"
      : kind === "revolt"
        ? "founding"
        : intervention || !parent
          ? "god"
          : "founding";
  const event = log(sim, eventType, message, star.id, "settlement");
  const hue = (164 + 137.508 * id + Math.floor(rnd(sim) * 15)) % 360;
  const disposition =
    options.disposition ??
    (kind === "crisis"
      ? "Militarist"
      : kind === "revolt"
        ? (parent?.disposition ?? "Cooperative")
        : charter.disposition);
  const faction: Faction = {
    id,
    name,
    color: options.color ?? `hsl(${hue.toFixed(1)}, 52%, 69%)`,
    description: options.description ?? (
      kind === "crisis"
        ? `A hostile power that emerged from the dark at ${star.name}.`
        : kind === "revolt"
          ? `An independent civilization born from a revolt in ${star.name}.`
          : parent
            ? `An independent civilization founded by the settlers of ${star.name}.`
            : `An alien civilization whose first orbital port opened in ${star.name}.`),
    home: star.id,
    disposition,
    militarization: dispositionMilitarizationFloor(disposition),
    lineage:
      options.lineage ??
      (parent?.lineage ?? (kind === "revolt" ? "human" : "alien")),
    drive: options.drive ?? (parent ? shipSpeed(sim, parent.id) : 120),
    founding: parent ? { parentId: parent.id, event } : { event },
  };
  for (const other of sim.factions)
    sim.relations.push(newRelation(other.id, id, sim.year));
  sim.factions.push(faction);
  initIdentity(sim, faction);
  initLeaders(sim, faction);
  faction.warSupport ??= 60;
  faction.homeFront ??= { battles: 0, systems: 0 };
  if (
    sim.galaxy === "chain" &&
    (!Array.isArray(star.worlds) || star.worlds.length === 0)
  )
    getWorlds(sim, star);
  star.owner = id;
  // The world's existing garrison and hulls stay with the world under its new owner.
  star.troops ??= 0;
  star.warships ??= 0;
  onFactionFounded(sim, faction, star, parent);
  return faction;
}

function reviewIndependence(sim: Simulation, ports: Map<number, PortSite[]>) {
  // Every new EPOCH galaxy is a fixed three-power struggle (Terran, machine
  // intelligence, Hive): colonies never declare independence and no fourth
  // civilization can ever appear. Legacy galaxies keep their old review.
  if (isThreePowerGalaxy(sim)) return false;
  const seats = new Set(sim.factions.map((faction) => faction.home));
  for (const [owner, sites] of ports) {
    if (sites.length < 3) continue;
    const parent = sim.factions[owner];
    if (sim.factions.some((faction) =>
      faction.founding?.parentId === owner && sim.year - faction.founding.event.year < 60
    )) continue;
    for (const { star, terminal } of sites) {
      const settlement = star.settlement;
      if (!settlement || settlement.factionId !== owner || seats.has(star.id)) continue;
      const age = sim.year - settlement.event.year;
      if (age < 60 || star.population < 0.2 || !RESOURCES.every((resource) =>
        terminal.inventory[resource] >= shipSupplies.freighter[resource]
      )) continue;
      if (rnd(sim) >= Math.min(0.7, 0.22 + (age - 60) / 180)) continue;
      foundCivilization(sim, star, parent);
      return true;
    }
  }
  return false;
}

/**
 * Troops a staging port may embark while keeping its home-defence reserve and
 * never dropping the settlement below the staging population floor (crew for
 * this review's waves included). When the planner supplies the port's
 * garrison cap, the reserve is 25% of that cap (floored), clamped to half the
 * troops actually present so a population-scaled cap far above the
 * sustainable garrison cannot strand every soldier at home (Task 10);
 * otherwise it falls back to half the current garrison (floored), as before
 * multi-origin assembly.
 */
function invasionBudget(star: Star, garrisonCapTroops?: number): number {
  const population = Number.isFinite(star.population) ? Math.max(0, star.population) : 0;
  const troops = Math.min(
    population,
    Number.isFinite(star.troops) ? Math.max(0, star.troops) : 0,
  );
  const reserve =
    garrisonCapTroops !== undefined && Number.isFinite(garrisonCapTroops)
      ? Math.max(
          MIN_HOME_DEFENCE_RESERVE,
          // The cap-based reserve assumes the garrison was actually raised
          // toward the cap. Population-scaled caps (Task 1) can exceed the
          // inflow-sustainable garrison by orders of magnitude, which would
          // strand the whole garrison at home forever; never reserve more
          // than half the troops actually present.
          Math.min(
            Math.max(0, garrisonCapTroops) * HOME_DEFENCE_CAP_RESERVE_FRACTION,
            troops * HOME_DEFENCE_RESERVE_FRACTION,
          ),
        )
      : Math.max(MIN_HOME_DEFENCE_RESERVE, troops * HOME_DEFENCE_RESERVE_FRACTION);
  const byPop = Math.max(
    0,
    population - MIN_STAGING_POPULATION - crossingCrew * MAX_TROOP_TRANSPORT_WAVES_PER_REVIEW,
  );
  return Math.max(0, Math.min(troops - reserve, byPop));
}

/**
 * Send one invasion group from a single staging port: warship escorts first
 * (stationed hulls, or build-and-launch when the port holds a surplus above
 * the reserve floors; count sized to the target by
 * `requiredEscortsForInvasion`, Task 10), then troop-transport waves. Escorts are sent only when
 * opts.escorts is true (the default for single-origin calls); multi-origin
 * groups send escorts from the nearest origin only, so that origin's escorts
 * and transports share one computed voyage and co-arrive (arrivals resolve
 * warships first). Later origins' transports arrive staggered and divert if
 * the blockade still stands — existing arrival logic handles that.
 */
function dispatchInvasionFrom(
  sim: Simulation,
  originSite: PortSite,
  target: Star,
  garrisonCapTroops?: number,
  opts: { escorts?: boolean } = {},
) {
  const origin = originSite.star;
  let budget = invasionBudget(origin, garrisonCapTroops);
  if (budget <= 1e-12) return;
  if (opts.escorts !== false) {
    // Escort count scales with the target's orbital strength (Task 10) so a
    // capped garrison plus repaired defence can actually be suppressed to
    // the blockade threshold; zero when the target holds no blockade.
    const escortCount = requiredEscortsForInvasion(sim, origin.owner, target);
    for (let i = 0; i < escortCount; i++) {
      if (stationedHulls(origin) > 0) {
        if (!dispatch(sim, origin.id, target.id, "warship", "autonomous").ok) break;
        continue;
      }
      const terminal = originSite.terminal;
      if (
        terminal.inventory.metal + 1e-9 < WARSHIP_METAL_COST + WARSHIP_BUILD_METAL_RESERVE ||
        terminal.inventory.fuel + 1e-9 < WARSHIP_FUEL_COST + WARSHIP_BUILD_FUEL_RESERVE
      )
        break;
      if (!dispatch(sim, origin.id, target.id, "warship", "autonomous").ok) break;
    }
  }
  for (let wave = 0; wave < MAX_TROOP_TRANSPORT_WAVES_PER_REVIEW; wave++) {
    // Recompute the allowance per wave (launches deduct troops/population),
    // as the per-wave stationed count already was.
    budget = Math.min(budget, invasionBudget(origin, garrisonCapTroops));
    const population = Number.isFinite(origin.population) ? Math.max(0, origin.population) : 0;
    const stationed = Math.min(
      population,
      Number.isFinite(origin.troops) ? Math.max(0, origin.troops) : 0,
    );
    const amount = Math.min(TROOP_TRANSPORT_CAPACITY, budget, stationed);
    if (amount <= 1e-12) break;
    if (!launchTroopTransport(sim, origin.id, target.id, amount, "autonomous").ok) break;
    budget -= amount;
  }
}

/**
 * Up to MAX_INVASION_ORIGINS own ports that can embark above their
 * home-defence reserve for `target`, nearest first (travel years, then star
 * id — a total deterministic order; no RNG draws in the planner).
 */
function originsFor(
  sim: Simulation,
  ownSites: PortSite[],
  target: Star,
  garrisonCapByStar?: Map<Star, number>,
  spatial?: PortDistanceTable,
  targetIndex?: number,
): PortSite[] {
  const entries: Array<{ site: PortSite; years: number }> = [];
  const tableTargetIndex = targetIndex ?? spatial?.index.get(target);
  for (const site of ownSites) {
    const siteIndex = spatial?.index.get(site.star);
    const years = spatial && siteIndex !== undefined && tableTargetIndex !== undefined
      ? spatial.yearsBetween(siteIndex, tableTargetIndex)
      : travelYears(sim, site.star, target);
    if (!(years <= diplomaticRangeYears)) continue;
    if (invasionBudget(site.star, garrisonCapByStar?.get(site.star)) <= 1e-12) continue;
    entries.push({ site, years });
  }
  entries.sort(
    (a, b) =>
      a.years - b.years || a.site.star.id.localeCompare(b.site.star.id),
  );
  return entries.slice(0, MAX_INVASION_ORIGINS).map(({ site }) => site);
}

/** Dispatch one invasion group: escorts only from the first (nearest) origin, transports from every gathered origin. */
function dispatchInvasionGroup(
  sim: Simulation,
  origins: PortSite[],
  target: Star,
  garrisonCapByStar?: Map<Star, number>,
) {
  origins.forEach((site, index) => {
    dispatchInvasionFrom(sim, site, target, garrisonCapByStar?.get(site.star), {
      escorts: index === 0,
    });
  });
}

function planInvasion(
  sim: Simulation,
  factionId: number,
  enemyId: number,
  ports: Map<number, PortSite[]>,
  garrisonCapByStar: Map<Star, number> | undefined,
  spatial: PortDistanceTable,
) {
  const ownSites = ports.get(factionId) ?? [];
  const enemySites = ports.get(enemyId) ?? [];
  if (!ownSites.length || !enemySites.length) return;

  // Reinforce existing beachheads first; only start a new landing when none exists.
  const invasions = sim.stars.filter(
    (star) => !star.destroyed && star.owner === enemyId && star.invasion?.factionId === factionId,
  );
  if (invasions.length) {
    for (const target of invasions) {
      const origins = originsFor(sim, ownSites, target, garrisonCapByStar, spatial);
      if (origins.length) dispatchInvasionGroup(sim, origins, target, garrisonCapByStar);
    }
    return;
  }

  // Otherwise the nearest enemy border system reachable from a staging port
  // that can actually embark troops above its home-defence reserve. The
  // exhaustive best-pair search is unchanged in shape: it picks the TARGET,
  // then the group gathers up to MAX_INVASION_ORIGINS ports for that target.
  let best: { origin: PortSite; destination: PortSite; years: number } | undefined;
  for (const origin of ownSites) {
    if (invasionBudget(origin.star, garrisonCapByStar?.get(origin.star)) <= 1e-12) continue;
    const originIndex = spatial.index.get(origin.star)!;
    for (const destination of enemySites) {
      const destinationIndex = spatial.index.get(destination.star)!;
      const years = spatial.yearsBetween(originIndex, destinationIndex);
      if (years > diplomaticRangeYears) continue;
      if (
        !best
        || years < best.years - 1e-9
        || (Math.abs(years - best.years) <= 1e-9
          && (origin.star.id.localeCompare(best.origin.star.id) < 0
            || (origin.star.id === best.origin.star.id
              && destination.star.id.localeCompare(best.destination.star.id) < 0)))
      )
        best = { origin, destination, years };
    }
  }
  if (best) {
    const target = best.destination.star;
    const targetIndex = spatial.index.get(target)!;
    dispatchInvasionGroup(
      sim,
      originsFor(sim, ownSites, target, garrisonCapByStar, spatial, targetIndex),
      target,
      garrisonCapByStar,
    );
  }
}

/** A port can spare a freighter's load while keeping the supply reserve floors. */
function canSpareFreighter(terminal: Facility): boolean {
  return (
    terminal.inventory.food + 1e-9 >= freighterSupplies.food + SUPPLY_ORIGIN_FOOD_RESERVE
    && terminal.inventory.fuel + 1e-9 >= freighterSupplies.fuel + SUPPLY_ORIGIN_FUEL_RESERVE
    && terminal.inventory.metal + 1e-9 >= freighterSupplies.metal + SUPPLY_ORIGIN_METAL_RESERVE
  );
}

function nearestForeignPortDistance(
  sim: Simulation,
  star: Star,
  precomputed?: Map<Star, number>,
): number {
  if (precomputed) return precomputed.get(star) ?? Infinity;
  const hopsFromStar =
    sim.galaxy === "chain" ? hopDistancesFrom(sim, star.id) : undefined;
  let nearest = Infinity;
  for (const other of sim.stars) {
    if (other.owner < 0 || other.owner === star.owner || other.destroyed) continue;
    if (!operatingPort(other)) continue;
    const distance = hopsFromStar
      ? (hopsFromStar.get(other.id) ?? distanceLY(star, other))
      : distanceLY(star, other);
    nearest = Math.min(nearest, distance);
  }
  return nearest;
}

function planSupplyConvoys(
  sim: Simulation,
  ports: Map<number, PortSite[]>,
  index: RelationIndex,
  neighboursByStar: Map<Star, Star[]>,
  spatial: PortDistanceTable,
  nearestForeignDistanceByStar: Map<Star, number>,
) {
  // One O(S) pass buckets starving-invasion targets by invader faction
  // (replacing a full stars.filter per faction). Buckets keep sim.stars order.
  const invasionsByFaction = new Map<number, Star[]>();
  for (const star of sim.stars) {
    if (star.destroyed || star.owner < 0) continue;
    const invasion = star.invasion;
    if (!invasion || invasion.factionId === star.owner) continue;
    const bucket = invasionsByFaction.get(invasion.factionId);
    if (bucket) bucket.push(star);
    else invasionsByFaction.set(invasion.factionId, [star]);
  }
  // One O(H) pass indexes freighter destinations by owner, replacing the
  // per-target sim.ships.some scans; successful dispatches add their key so
  // later checks observe them exactly like the live ships array did.
  const freighterDestinationsByOwner = new Map<number, Set<string>>();
  for (const ship of sim.ships) {
    if (ship.kind !== "freighter") continue;
    let destinations = freighterDestinationsByOwner.get(ship.owner);
    if (!destinations) {
      destinations = new Set();
      freighterDestinationsByOwner.set(ship.owner, destinations);
    }
    destinations.add(ship.destination);
  }
  const hasFreighterTo = (owner: number, destinationId: string): boolean =>
    freighterDestinationsByOwner.get(owner)?.has(destinationId) ?? false;
  const noteFreighterTo = (owner: number, destinationId: string): void => {
    let destinations = freighterDestinationsByOwner.get(owner);
    if (!destinations) {
      destinations = new Set();
      freighterDestinationsByOwner.set(owner, destinations);
    }
    destinations.add(destinationId);
  };
  const p = spatial.stars.length;

  for (const faction of sim.factions) {
    const sites = ports.get(faction.id) ?? [];
    if (!sites.length) continue;

    // Beachheads first: one resupply freighter per starving invasion, from
    // the nearest surplus port. Only in an active war — a truce beachhead is
    // not autonomously resupplied into a new war.
    const invasions = invasionsByFaction.get(faction.id) ?? [];
    for (const target of invasions) {
      const invasion = target.invasion!;
      if (indexedRelationFor(index, faction.id, target.owner)?.status !== "war") continue;
      const needFood = invasion.troops * TROOP_FOOD_PER_YEAR * BEACHHEAD_SUPPLY_HORIZON_YEARS;
      const needFuel = invasion.troops * TROOP_FUEL_PER_YEAR * BEACHHEAD_SUPPLY_HORIZON_YEARS;
      if (invasion.supplies.food >= needFood && invasion.supplies.fuel >= needFuel) continue;
      // One convoy already under way to this beachhead is enough per crossing.
      if (hasFreighterTo(faction.id, target.id)) continue;
      const targetIndex = spatial.index.get(target);
      const candidates: Array<{ site: PortSite; distance: number; years: number }> = [];
      for (const site of sites) {
        if (site.star.id === target.id) continue;
        if (!canSpareFreighter(site.terminal)) continue;
        let distance: number;
        let years: number;
        if (targetIndex !== undefined) {
          const siteIndex = spatial.index.get(site.star)!;
          distance = spatial.distances[siteIndex * p + targetIndex];
          years = spatial.yearsBetween(siteIndex, targetIndex);
        } else {
          distance = distanceLY(site.star, target);
          years = travelYears(sim, site.star, target);
        }
        if (!(years <= diplomaticRangeYears)) continue;
        candidates.push({ site, distance, years });
      }
      candidates.sort(
        (a, b) =>
          a.distance - b.distance
          || a.site.star.id.localeCompare(b.site.star.id),
      );
      for (const candidate of candidates)
        if (dispatchShip(sim, candidate.site.star.id, target.id, "freighter").ok) {
          noteFreighterTo(faction.id, target.id);
          break;
        }
    }

    // Own front ports: ordinary freighters from surplus ports, rear-most
    // (farthest from any foreign port) preferred, nearest tender first.
    const needyFront = sites
      .filter((site) =>
        isFrontierStarWithNeighbours(
          site.star,
          neighboursByStar.get(site.star) ??
            (sim.galaxy === "chain"
              ? chainNeighboursOfStar(sim, site.star)
              : nearestNeighbourSystems(sim, site.star, FRONTIER_NEIGHBOUR_COUNT)),
        ),
      )
      .filter(
        (site) =>
          site.terminal.inventory.food < FRONT_PORT_FOOD_TARGET
          || site.terminal.inventory.fuel < FRONT_PORT_FUEL_TARGET
          || site.terminal.inventory.metal < FRONT_PORT_METAL_TARGET,
      )
      .sort(
        (a, b) =>
          a.terminal.inventory.food + a.terminal.inventory.fuel + a.terminal.inventory.metal
            - (b.terminal.inventory.food + b.terminal.inventory.fuel + b.terminal.inventory.metal)
          || a.star.id.localeCompare(b.star.id),
      );
    let sent = 0;
    for (const destination of needyFront) {
      if (sent >= SUPPLY_CONVOYS_PER_REVIEW) break;
      // A front port with a supply freighter already inbound is not queued again.
      if (hasFreighterTo(faction.id, destination.star.id)) continue;
      const destinationIndex = spatial.index.get(destination.star)!;
      const candidates: Array<{
        site: PortSite;
        distance: number;
        years: number;
        foreignDistance: number;
      }> = [];
      for (const site of sites) {
        if (site.star.id === destination.star.id) continue;
        if (!canSpareFreighter(site.terminal)) continue;
        const siteIndex = spatial.index.get(site.star)!;
        const distance = spatial.distances[siteIndex * p + destinationIndex];
        const years = spatial.yearsBetween(siteIndex, destinationIndex);
        if (!(years <= diplomaticRangeYears)) continue;
        candidates.push({
          site,
          distance,
          years,
          foreignDistance: nearestForeignPortDistance(
            sim,
            site.star,
            nearestForeignDistanceByStar,
          ),
        });
      }
      candidates.sort(
        (a, b) =>
          b.foreignDistance - a.foreignDistance
          || a.distance - b.distance
          || a.site.star.id.localeCompare(b.site.star.id),
      );
      for (const candidate of candidates)
        if (dispatchShip(sim, candidate.site.star.id, destination.star.id, "freighter").ok) {
          noteFreighterTo(faction.id, destination.star.id);
          sent++;
          break;
        }
    }
  }
}

const starLookupCache = new WeakMap<
  Simulation,
  { stars: readonly Star[]; length: number; map: Map<string, Star> }
>();
/** Cached first-wins star-id lookup map for hot chain-galaxy helpers. */
function starByIdMap(sim: Simulation): Map<string, Star> {
  const cached = starLookupCache.get(sim);
  if (
    cached &&
    cached.stars === sim.stars &&
    cached.length === sim.stars.length
  )
    return cached.map;
  const map = new Map<string, Star>();
  for (const candidate of sim.stars)
    if (!map.has(candidate.id)) map.set(candidate.id, candidate);
  starLookupCache.set(sim, {
    stars: sim.stars,
    length: sim.stars.length,
    map,
  });
  return map;
}
/**
 * First-wins star id lookup. Chain galaxies (1,000-1,400 stars) use the cached
 * map in hot dispatch/arrival loops; legacy galaxies keep their exact linear
 * search so old tests and mutation patterns are unchanged.
 */
function starById(sim: Simulation, id: string): Star | undefined {
  if (sim.galaxy === "chain") return starByIdMap(sim).get(id);
  return sim.stars.find((candidate) => candidate.id === id);
}

/** Chain-galaxy frontier neighbourhood: the star's adjacent hyperlane-web systems. */
function chainNeighboursOfStar(
  sim: Simulation,
  star: Star,
  graph = laneGraph(sim),
  byId = starByIdMap(sim),
): Star[] {
  const neighbours: Star[] = [];
  for (const neighbor of graph.neighbors.get(star.id) ?? []) {
    const other = byId.get(neighbor.to);
    if (other && !other.destroyed) neighbours.push(other);
  }
  return neighbours;
}

function chainNeighboursByStar(
  sim: Simulation,
  stars: readonly Star[],
): Map<Star, Star[]> {
  const graph = laneGraph(sim);
  const byId = starByIdMap(sim);
  const result = new Map<Star, Star[]>();
  for (const star of stars)
    result.set(star, chainNeighboursOfStar(sim, star, graph, byId));
  return result;
}

/**
 * The two-year war review, run inside the tick's fixed-step loop (see tick)
 * independently of the 12-year autonomy review. Fully deterministic: it
 * never draws from the seeded stream, so chunked and whole ticks agree.
 *
 * Phases: mobilize garrisons and build stationed hulls; judge war
 * termination (exhaustion only — no timer) and reignition
 * (grievance + pressure + militarization + fieldable force); decay
 * militarization in genuine peace; then launch invasions and supply
 * convoys under the statuses judged above.
 */
/**
 * Hive devouring: on capturing a world, the Great Hive consumes a quarter of
 * the surviving civilians (never the newly landed troops). Devoured people
 * count as civilian war deaths, and a quarter of their number (kt) becomes
 * food in the captured port through the normal production ledger.
 */
export function devourCapturedSystem(sim: Simulation, star: Star): void {
  const population = Number.isFinite(star.population)
    ? Math.max(0, star.population)
    : 0;
  const troops = Math.min(
    population,
    Number.isFinite(star.troops) ? Math.max(0, star.troops) : 0,
  );
  const civilians = Math.max(0, population - troops);
  const devoured = civilians * 0.25;
  if (!(devoured > 1e-9)) return;
  star.population = Math.max(0, population - devoured);
  sim.civilianWarDeaths = (Number.isFinite(sim.civilianWarDeaths)
    ? sim.civilianWarDeaths
    : 0) + devoured;
  const port = star.facilities.find((facility) => facility.kind === "port");
  const food = devoured * 0.25;
  if (port && Number.isFinite(food) && food > 0)
    produce(sim, port.inventory, "food", food);
  const faction = sim.factions[star.owner];
  const people = Number(devoured.toFixed(2));
  const kt = Number(food.toFixed(2));
  log(
    sim,
    "conflict",
    port && kt > 0
      ? `${faction?.name ?? "The Hive"} devours ${people} million civilians at ${star.name}; ${kt} kt of biomass becomes food in the captured port.`
      : `${faction?.name ?? "The Hive"} devours ${people} million civilians at ${star.name}.`,
    star.id,
  );
}

export function reviewWar(sim: Simulation) {
  const ports = portsByFaction(sim);
  const portStars = portStarsFrom(ports);
  const spatial = cachedReviewPortTable(sim, portStars);
  // Ephemeral relation/neighbourhood indexes for this one review (Task 4):
  // pair + adjacency maps replace per-faction full-relation scans, and each
  // port's nearest-neighbour list is computed once here and reused by the
  // mobilization caps and supply-convoy planning. Neighbour lists use the
  // public helper unchanged — all undestroyed systems including unowned, so
  // crowd-out semantics are preserved there. (Frontier pairs for border
  // pressure are defined separately below, by nearest foreign port in warp
  // range, precisely so crowd-out cannot freeze them.)
  const index = buildRelationIndex(sim.relations, sim.factions.length);
  const neighboursByStar =
    sim.galaxy === "chain"
      ? chainNeighboursByStar(sim, portStars)
      : nearestNeighbourSystemsMany(sim, portStars, FRONTIER_NEIGHBOUR_COUNT);
  const neighboursOf = (star: Star): Star[] => {
    const cached = neighboursByStar.get(star);
    if (cached) return cached;
    const computed =
      sim.galaxy === "chain"
        ? chainNeighboursOfStar(sim, star)
        : nearestNeighbourSystems(sim, star, FRONTIER_NEIGHBOUR_COUNT);
    neighboursByStar.set(star, computed);
    return computed;
  };
  // Fieldable-force memo, populated lazily in the termination loop below —
  // i.e. only after mobilization, which is the last phase that mutates
  // troops/hulls. That loop itself mutates only relation statuses, so a
  // faction's force cannot change while the memo is in use.
  // Garrison caps computed during mobilization, reused as the home-defence
  // reserve basis when invasion planning gathers staging ports below.
  const garrisonCapByStar = new Map<Star, number>();
  // Per-owner ship totals for this review in one O(H) pass: fieldableForce
  // reads these instead of re-scanning sim.ships for every faction. The map
  // is populated after mobilization (the last phase before fieldable runs).
  const shipTotalsByOwner = new Map<
    number,
    { aboardTroops: number; flightHulls: number }
  >();
  const noShipTotals = { aboardTroops: 0, flightHulls: 0 };
  const fieldableCache = new Map<number, FieldableForce>();
  const fieldableCached = (factionId: number): FieldableForce => {
    let force = fieldableCache.get(factionId);
    if (!force) {
      force = fieldableForce(
        sim,
        factionId,
        shipTotalsByOwner.get(factionId) ?? noShipTotals,
      );
      fieldableCache.set(factionId, force);
    }
    return force;
  };

  // Mobilization and fleet building.
  for (const faction of sim.factions) {
    const sites = ports.get(faction.id) ?? [];
    const factionRelations = index.byFaction[faction.id] ?? [];
    // Hulls are built at war — and at rivalry, as the deterrent that also keeps
    // the port war-ready (a stationed hull needs no build supplies to launch).
    const factionThreatened = factionRelations.some(
      (r) => r.status === "war" || r.status === "rivalry",
    );
    const factionAtWar = factionRelations.some((r) => r.status === "war");
    // War-pair snapshot is exact during mobilization: equipping/building
    // spends port stocks only and cannot flip a relation status.
    const atWarWith = (otherId: number) =>
      otherId >= 0
      && otherId !== faction.id
      && index.warPairs.has(relationPairKey(faction.id, otherId));
    for (const site of sites) {
      const star = site.star;
      const cap = Math.max(0, star.population) * garrisonCapFractionWithNeighbours(
        sim,
        faction,
        star,
        neighboursOf(star),
        atWarWith,
        factionAtWar,
      );
      garrisonCapByStar.set(star, cap);
      const current = Math.min(
        Math.max(0, star.population),
        Number.isFinite(star.troops) ? Math.max(0, star.troops) : 0,
      );
      // Sustainable equip target (Galaxy-depth Task 2), dimensionally split:
      // sustainable is a TOTAL from inflow rates, supplied is ADDITIONAL from
      // current stocks. A stockpile surge may take total troops to
      // sustainable + 25% of supplied per review instead of burning the whole
      // horizon supply at once; the target is then clamped to the cap.
      // equipTroops still bounds the actual raise by supplied internally.
      const sustainable = sustainableTroopLimit(sim, star);
      const supplied = suppliedTroopLimit(sim, star);
      const surgeTotal = sustainable + 0.25 * supplied;
      const targetTotal = Math.min(
        cap,
        Math.max(sustainable, Math.min(current + supplied, surgeTotal)),
      );
      const additional = Math.max(0, targetTotal - current);
      if (additional > 1e-12) {
        // Planner stockpile guard: equipping is capped so TOTAL troops stay
        // within the floor-adjusted bound above a colony ship's supplies.
        // Topping every port up to its bare 15-year supply limit would leave
        // upkeep burning ~1/15 of stocks per year, pinning the equilibrium
        // stockpile below the colony-launch floors (fuel 100 kt) and stalling
        // expansion. Ports under active invasion are exempt — defence
        // equipping is never floor-blocked — and direct equipTroops calls are
        // unaffected. Frontier ports stay guarded: young frontier colonies
        // are the usual launch origins, and exempting them (probed) pins
        // their stocks below launch floors and stalls settlement.
        const affordable = Boolean(star.invasion)
          ? additional
          : Math.min(
            additional,
            reserveFlooredAdditionalTroops(sim, star, shipSupplies.colony),
          );
        if (affordable > 1e-12) equipTroops(sim, star, affordable);
      }
      if (
        factionThreatened
        && isFrontierStarWithNeighbours(star, neighboursOf(star))
        && stationedHulls(star) < STATIONED_WARSHIP_CAP * (faction.mods?.fleetCap ?? 1)
        && site.terminal.inventory.metal + 1e-9 >= WARSHIP_METAL_COST + WARSHIP_BUILD_METAL_RESERVE
        && site.terminal.inventory.fuel + 1e-9 >= WARSHIP_FUEL_COST + WARSHIP_BUILD_FUEL_RESERVE
      )
        buildWarship(sim, star);
    }
  }

  // Per-owner ship totals for fieldableForce, in one O(H) pass after
  // mobilization (which mutates only troops, stocks and stationed hulls).
  for (const ship of sim.ships) {
    let totals = shipTotalsByOwner.get(ship.owner);
    if (!totals) {
      totals = { aboardTroops: 0, flightHulls: 0 };
      shipTotalsByOwner.set(ship.owner, totals);
    }
    if (ship.kind === "troopTransport")
      totals.aboardTroops += Math.max(
        0,
        typeof ship.troops === "number" && Number.isFinite(ship.troops)
          ? ship.troops
          : 0,
      );
    if (ship.kind === "warship") totals.flightHulls++;
  }

  // Adjacent empires grind against each other even without a formal
  // incident. A frontier pair is a faction pair whose nearest foreign
  // operating port lies within diplomatic warp range of one of its ports —
  // NOT a foreign system among a port's nearest neighbours: once a pocket
  // is single-owner, same-owner systems crowd every foreign system out of
  // the nearest-five and pressure (hence reignition) died for good.
  // shipSpeed is recomputed per call by travelYears, so it is resolved once
  // per owner in the port distance table; the arithmetic below is travelYears'
  // own (yearsFrom), with the origin port's owner as the traveller. Ties break
  // by star id. The same O(P^2) pass derives each port's nearest foreign-port
  // distance for the supply-convoy rear-port ordering.
  const frontierPairs = new Set<number>();
  const nearestForeignDistanceByStar = new Map<Star, number>();
  const p = spatial.stars.length;
  if (spatial.chain) {
    // Chain galaxies measure diplomatic range in drive-based jump years: for
    // one origin port every hop has the same year cost, so nearest foreign
    // port by years is exactly nearest by hyperlane hops (ties by star id).
    // Comparing integer hop distances avoids millions of yearsBetween() calls
    // over the O(P^2) port matrix.
    for (let i = 0; i < p; i++) {
      const star = spatial.stars[i];
      const speed = spatial.speedByOwner.get(star.owner) ?? shipSpeed(sim, star.owner);
      const hopYears = chainJumpYearsForSpeed(speed);
      let nearest: Star | undefined;
      let nearestDistance = Infinity;
      const rowOffset = i * p;
      for (let j = 0; j < p; j++) {
        if (j === i) continue;
        const other = spatial.stars[j];
        if (other.owner === star.owner) continue;
        const distance = spatial.distances[rowOffset + j];
        if (
          distance < nearestDistance ||
          (distance === nearestDistance && nearest && other.id < nearest.id)
        ) {
          nearest = other;
          nearestDistance = distance;
        }
      }
      nearestForeignDistanceByStar.set(star, nearestDistance);
      if (nearest && nearestDistance * hopYears <= diplomaticRangeYears)
        frontierPairs.add(relationPairKey(star.owner, nearest.owner));
    }
  } else {
    for (let i = 0; i < p; i++) {
      const star = spatial.stars[i];
      const speed = spatial.speedByOwner.get(star.owner) ?? shipSpeed(sim, star.owner);
      let nearest: Star | undefined;
      let nearestYears = Infinity;
      let nearestDistance = Infinity;
      const rowOffset = i * p;
      for (let j = 0; j < p; j++) {
        if (j === i) continue;
        const other = spatial.stars[j];
        if (other.owner === star.owner) continue;
        const distance = spatial.distances[rowOffset + j];
        nearestDistance = Math.min(nearestDistance, distance);
        const years = yearsFrom(distance, speed);
        if (
          years < nearestYears
          || (years === nearestYears && nearest && other.id < nearest.id)
        ) {
          nearest = other;
          nearestYears = years;
        }
      }
      nearestForeignDistanceByStar.set(star, nearestDistance);
      if (nearest && nearestYears <= diplomaticRangeYears)
        frontierPairs.add(relationPairKey(star.owner, nearest.owner));
    }
  }

  // War termination and reignition.
  for (const relation of sim.relations) {
    const [firstId, secondId] = relation.factions;
    const first = sim.factions[firstId];
    const second = sim.factions[secondId];
    if (!first || !second) continue;
    // Wars with the Great Hive never end in armistice, stalemate peace or
    // truce; the swarm fights until one side is gone.
    if (isHiveFaction(first) || isHiveFaction(second)) continue;
    const pair = `${first.name} and ${second.name}`;
    if (relation.status === "war") {
      const firstForce = fieldableCached(firstId);
      const secondForce = fieldableCached(secondId);
      relation.stalemateReviews = firstForce.canField && secondForce.canField
        ? 0
        : (Number.isFinite(relation.stalemateReviews) ? Math.max(0, relation.stalemateReviews) : 0) + 1;
      // Stalemate turnover: count consecutive war reviews where the orbital
      // battle count is unchanged since the last review and no capture was
      // attributed (resolveGroundBattle resets both counters on a capture).
      // Ground battles deliberately do not reset this — only orbital battles
      // (relation.battles) and captures break a quiet streak.
      const battlesNow = Number.isFinite(relation.battles) ? Math.max(0, relation.battles) : 0;
      const battlesSnapshot = Number.isFinite(relation.battlesAtReview)
        ? relation.battlesAtReview
        : battlesNow;
      relation.quietReviews =
        battlesNow === battlesSnapshot
          ? (Number.isFinite(relation.quietReviews) ? Math.max(0, relation.quietReviews) : 0) + 1
          : 0;
      relation.battlesAtReview = battlesNow;
      if (relation.stalemateReviews >= EXHAUSTION_REVIEWS_REQUIRED)
        changeRelation(
          sim,
          relation,
          "truce",
          `${pair} agreed to a ${EXHAUSTION_TRUCE_YEARS}-year armistice after ${relation.battles} resolved ${relation.battles === 1 ? "battle" : "battles"} left at least one side unable to field forces. The grievances that started the war remain.`,
          relation.lastIncident?.starId ?? relation.ports?.[0],
        );
      else if (relation.quietReviews >= STALEMATE_QUIET_REVIEWS_REQUIRED)
        changeRelation(
          sim,
          relation,
          "truce",
          `${pair} agreed to a ${EXHAUSTION_TRUCE_YEARS}-year armistice after ${STALEMATE_QUIET_REVIEWS_REQUIRED * WAR_REVIEW_INTERVAL_YEARS} years with no resolved orbital battle or capture. The grievances that started the war remain.`,
          relation.lastIncident?.starId ?? relation.ports?.[0],
        );
      continue;
    }

    if (
      (relation.status === "accord" || relation.status === "rivalry" || relation.status === "truce")
      && frontierPairs.has(relationPairKey(firstId, secondId))
    )
      relation.pressure = Math.max(0, Number.isFinite(relation.pressure) ? relation.pressure : 0)
        + BORDER_PRESSURE_PER_REVIEW;

    // Grievance decays slowly only in a quiet truce/accord with no fresh incident.
    const freshIncident = relation.lastIncident
      && sim.year - relation.lastIncident.year < WAR_REVIEW_INTERVAL_YEARS;
    if (
      (relation.status === "truce" || relation.status === "accord")
      && relation.grievance > 0
      && !freshIncident
    )
      relation.grievance = Math.max(0, relation.grievance - GRIEVANCE_DECAY_PER_REVIEW);

    if (
      relation.status !== "truce"
      && relation.status !== "accord"
      && relation.status !== "rivalry"
    )
      continue;
    if (relation.status === "truce" && sim.year - relation.sinceYear < EXHAUSTION_TRUCE_YEARS)
      continue;
    let aggressor: Faction | undefined;
    let defender: Faction | undefined;
    let bestScore = REIGNITION_SCORE_THRESHOLD;
    for (const candidateId of [firstId, secondId]) {
      const candidate = sim.factions[candidateId];
      const other = sim.factions[candidateId === firstId ? secondId : firstId];
      if (!candidate || !other) continue;
      // Reachability before fieldable force: both gates are pure reads, so
      // swapping only saves force scans for unreachable candidates and
      // cannot change which aggressor (if any) the score loop selects.
      const ownSites = ports.get(candidateId) ?? [];
      const enemySites = ports.get(other.id) ?? [];
      const reachable = ownSites.some((own) => {
        const ownIndex = spatial.index.get(own.star);
        return enemySites.some((enemy) => {
          const enemyIndex = spatial.index.get(enemy.star);
          const years = ownIndex !== undefined && enemyIndex !== undefined
            ? spatial.yearsBetween(ownIndex, enemyIndex)
            : travelYears(sim, own.star, enemy.star);
          return years <= diplomaticRangeYears;
        });
      });
      if (!reachable) continue;
      if (!fieldableCached(candidateId).canField) continue;
      const score =
        Math.max(0, Number.isFinite(relation.grievance) ? relation.grievance : 0)
        + Math.max(0, relation.pressure) * REIGNITION_PRESSURE_WEIGHT
        + factionMilitarization(sim, candidateId) * REIGNITION_MILITARIZATION_WEIGHT;
      if (score >= bestScore) {
        bestScore = score;
        aggressor = candidate;
        defender = other;
      }
    }
    if (aggressor && defender) {
      const renewed = relation.status === "truce" || relation.grievance > 0;
      changeRelation(
        sim,
        relation,
        "war",
        `${aggressor.name} ${renewed ? "renewed war" : "declared war"} against ${defender.name}: ${
          renewed
            ? `${Math.round(relation.grievance)} grievances and unresolved border pressure outweighed the armistice.`
            : `years of unresolved border pressure turned rivalry into war.`
        }`,
        relation.lastIncident?.starId ?? relation.ports?.[0],
      );
    }
  }

  // Militarization decays toward the disposition floor only in genuine peace —
  // a rivalry is armed suspicion, not peace, so it holds its militarization.
  for (const faction of sim.factions) {
    if (
      (index.byFaction[faction.id] ?? []).some(
        (r) => r.status === "war" || r.status === "rivalry",
      )
    )
      continue;
    const floor = dispositionMilitarizationFloor(faction.disposition);
    const current = factionMilitarization(sim, faction.id);
    if (current > floor)
      faction.militarization = Math.max(floor, current - MILITARIZATION_DECAY_PER_REVIEW);
  }

  // Invasions and supply, under the statuses judged above. warEnemiesOf
  // reads live relation objects, so reignitions/exhaustions from the loop
  // above are reflected even though the index was built before it.
  for (const faction of sim.factions) {
    const enemyIds = warEnemiesOf(index, faction.id);
    for (const enemyId of enemyIds)
      planInvasion(sim, faction.id, enemyId, ports, garrisonCapByStar, spatial);
  }
  planSupplyConvoys(
    sim,
    ports,
    index,
    neighboursByStar,
    spatial,
    nearestForeignDistanceByStar,
  );
  reviewHomeFront(sim, moduleApi);
}

function autonomy(sim: Simulation) {
  let ports = portsByFaction(sim);
  if (reviewIndependence(sim, ports)) ports = portsByFaction(sim);
  const portStars = portStarsFrom(ports);
  const spatial = new PortDistanceTable(sim, portStars);
  // Built after independence review (which may found a civilization and push
  // relations) and shared with diplomacy + the war-dispatch enemy scan below.
  const relationCountBefore = sim.relations.length;
  let index = buildRelationIndex(sim.relations, sim.factions.length);
  reviewDiplomacy(sim, ports, index, spatial);
  establishFirstContacts(sim, ports, spatial);
  // First contacts can establish new relations (and Hive wars); rebuild the
  // index so same-review war dispatch sees them.
  if (sim.relations.length !== relationCountBefore)
    index = buildRelationIndex(sim.relations, sim.factions.length);
  // Browsing the catalogue should never change the simulation's decisions.
  const free = sim.stars.filter((star) =>
    star.owner < 0 && !star.destroyed && !star.id.startsWith("survey-")
  );
  // One O(H) ship bucket pass serves both colony-count and reserved-destination
  // checks for every faction in this review.
  const colonyShipsByOwner = new Map<
    number,
    { count: number; reserved: Set<string> }
  >();
  for (const ship of sim.ships) {
    if (ship.kind !== "colony") continue;
    let entry = colonyShipsByOwner.get(ship.owner);
    if (!entry) {
      entry = { count: 0, reserved: new Set() };
      colonyShipsByOwner.set(ship.owner, entry);
    }
    entry.count++;
    entry.reserved.add(ship.destination);
  }
  for (const faction of sim.factions) {
    const sites = ports.get(faction.id);
    if (!sites?.length) continue;
    const owned = sites.map(({ star }) => star);
    const origin = owned[Math.floor(rnd(sim) * owned.length)];
    const colonies = colonyShipsByOwner.get(faction.id);
    if (
      free.length &&
      rnd(sim) <
        Math.max(
          0,
          Math.min(
            0.95,
            (faction.disposition === "Expansionist" ? 0.55 : 0.42) *
              (faction.mods?.expansion ?? 1),
          ),
        ) &&
      (colonies?.count ?? 0) < 3
    ) {
      const settlers = passengersFor(sim, faction.id, "colony");
      const ready = sites.filter(({ star, terminal }) =>
        star.population >= settlers + populationReserve &&
        RESOURCES.every((resource) => terminal.inventory[resource] >= shipSupplies.colony[resource])
      );
      if (ready.length) {
        const reserved = colonies?.reserved;
        const departure = ready[Math.floor(rnd(sim) * ready.length)].star;
        const plans = planVoyagesFrom(sim, departure, faction.id, "colony");
        const destinations = free
          .filter(
            (star) =>
              !reserved?.has(star.id) &&
              !star.id.startsWith("survey-") &&
              !star.destroyed,
          )
          .flatMap((star) => {
            const plan = plans.get(star.id);
            return plan?.ok && plan.totalYears <= 210
              ? [{ star, years: plan.totalYears }]
              : [];
          })
          .sort((a, b) =>
            a.years / (1 + a.star.habitability) - b.years / (1 + b.star.habitability) ||
            a.star.id.localeCompare(b.star.id)
          )
          .slice(0, 4);
        if (destinations.length) {
          const { star: target } = destinations[Math.floor(rnd(sim) * destinations.length)];
          dispatchShip(sim, departure.id, target.id, "colony");
        }
      }
    }
    if (owned.length > 1 && rnd(sim) < 0.6) {
      const otherPorts = owned.filter((s) => s.id !== origin.id);
      const regionalPorts = otherPorts.filter(
        (s) => s.region === origin.region,
      );
      const candidates = regionalPorts.length ? regionalPorts : otherPorts;
      const destination = candidates.reduce((poorest, port) =>
        port.stocks.food + port.stocks.metal <
        poorest.stocks.food + poorest.stocks.metal
          ? port
          : poorest,
      );
      dispatchShip(sim, origin.id, destination.id, "freighter");
    }
    const dispatchChance = Math.min(
      0.95,
      Math.max(
        0,
        (faction.disposition === "Militarist" ? 0.55 : 0.18) *
          (faction.mods?.aggression ?? 1) *
          (faction.leaderMods?.aggression ?? 1),
      ),
    );
    if (rnd(sim) < dispatchChance) {
      const ready =
        ports.get(faction.id)?.filter((site) => readyWarship(sim, site)) ?? [];
      // War-enemy ports from the index adjacency (live statuses, so wars
      // declared moments ago in reviewDiplomacy count). Enemy ids ascend —
      // the same order the old factions flatMap produced — and minRoute picks
      // the byTravelTime minimum (a total order over distinct port pairs), so
      // enemy iteration order cannot change the dispatch.
      const enemies = warEnemiesOf(index, faction.id).flatMap(
        (id) => ports.get(id) ?? [],
      );
      const route = minRoute(reachableRoutes(sim, ready, enemies, spatial));
      if (route)
        dispatch(
          sim,
          route.origin.star.id,
          route.destination.star.id,
          "warship",
          "autonomous",
        );
    }
  }
  // Events first so an espionage assassination is followed by succession,
  // leaderMods refresh and the obituary in the same review.
  reviewEvents(sim, moduleApi);
  reviewLeaders(sim, moduleApi);
  reviewCrisis(sim, moduleApi);
}
interface TickOptions {
  autoPropulsion?: boolean;
  onCrossingEnd?: (ship: Ship, outcome: CrossingOutcome) => void;
  /**
   * Maximum number of fixed 0.1-year steps this call may run. Unprocessed
   * years stay in sim.remainder for the next call. Defaults to unlimited.
   */
  stepBudget?: number;
}

export function tick(
  sim: Simulation,
  years: number,
  { autoPropulsion = false, onCrossingEnd, stepBudget = Infinity }: TickOptions = {},
): void {
  if (!Number.isFinite(years) || years <= 0) return;
  sim.remainder += Math.min(years, 5000);
  const dt = 0.1;
  if (sim.remainder + 1e-9 < dt) return;
  let labTarget = researchLabTarget(sim);
  // Task 8: hoist the institute lab id once per tick() (refreshed at research
  // completion alongside labTarget) so simulateWorld can feed it at the
  // player target without rescanning the galaxy every 0.1y step.
  let instituteLabId = researchInstitute(sim)?.lab.id;
  let inhabited = sim.stars.filter((s) => s.owner >= 0 && !s.destroyed);
  // Mining rates are tick-level: computed once for this whole tick() call and
  // refreshed only at research completion below (see MiningTickState).
  const miningState = freshMiningTickState(sim);
  let terranFlags = terranTechFlags(sim);
  // Fixed simulation steps make pause, time acceleration and save restoration deterministic.
  let stepsRun = 0;
  while (sim.remainder + 1e-9 >= dt) {
    // Frame-budget slicing: stop before the next fixed step and leave its
    // remainder untouched so the following call resumes the same sequence.
    if (stepsRun >= stepBudget) break;
    stepsRun++;
    sim.remainder -= dt;
    sim.year = Math.round((sim.year + dt) * 10) / 10;
    const lastStep = sim.remainder + 1e-9 < dt;
    const autonomyDue = sim.year + 1e-8 >= sim.nextAutonomy;
    for (const star of inhabited)
      simulateWorld(sim, star, dt, labTarget, miningState, terranFlags, instituteLabId);
    // Stocks are written per tick (and before autonomy, their only in-sim
    // reader) at the exact point the old per-step write happened: right after
    // the world step, before battle/arrival/research mutations of this step.
    // Per-star getInventory calls drop from every step to once per tick.
    if (lastStep || autonomyDue) {
      for (const star of inhabited) star.stocks = getInventory(star);
    }
    for (const star of inhabited) {
      // resolveGroundBattle is a no-op without an invasion (capture, the only
      // owner-changing path, requires one), so skip it entirely.
      if (!star.invasion) continue;
      const ownerBefore = star.owner;
      const troopsLostBefore = sim.troopsLost;
      const civilianDeathsBefore = sim.civilianWarDeaths;
      // Snapshot the whole-siege totals before this tick's battle: a
      // capture deletes the invasion, so the report must add the
      // returned per-tick summary to these pre-tick values.
      const siegeBefore = {
        casualtiesTaken: Number.isFinite(star.invasion.casualtiesTaken)
          ? Math.max(0, star.invasion.casualtiesTaken!)
          : 0,
        defenderLossesDealt: Number.isFinite(star.invasion.defenderLossesDealt)
          ? Math.max(0, star.invasion.defenderLossesDealt!)
          : 0,
        collateralTaken: Number.isFinite(star.invasion.collateralTaken)
          ? Math.max(0, star.invasion.collateralTaken!)
          : 0,
        salvageRecovered: Number.isFinite(star.invasion.salvageRecovered)
          ? Math.max(0, star.invasion.salvageRecovered!)
          : 0,
        landedYear: Number.isFinite(star.invasion.landedYear)
          ? star.invasion.landedYear!
          : undefined,
      };
      const summary = resolveGroundBattle(sim, star, dt);
      if (star.owner !== ownerBefore && ownerBefore >= 0) {
        // Ownership only changes hands on a garrison collapse inside
        // resolveGroundBattle; chronicling it here keeps the numbers of
        // the final assault (this tick's losses) next to the capture.
        const countLabel = (value: number) => Number(Math.max(0, value).toFixed(2));
        const siegeYears =
          siegeBefore?.landedYear !== undefined
            ? Math.max(0, sim.year - siegeBefore.landedYear)
            : 0;
        log(
          sim,
          "conflict",
          `${sim.factions[star.owner].name} captured ${star.name} from ${sim.factions[ownerBefore].name}. The surviving invaders (${countLabel(star.troops)} troops) now garrison the world; the final assault cost ${countLabel(sim.troopsLost - troopsLostBefore)} troops and ${countLabel(sim.civilianWarDeaths - civilianDeathsBefore)} civilians. Battle losses during the siege: invader ${countLabel((siegeBefore?.casualtiesTaken ?? 0) + summary.invaderLoss)}, defender ${countLabel((siegeBefore?.defenderLossesDealt ?? 0) + summary.defenderLoss)}; civilians ${countLabel((siegeBefore?.collateralTaken ?? 0) + summary.collateral)}; salvage ${countLabel((siegeBefore?.salvageRecovered ?? 0) + summary.salvageMetal)} kt; siege ${countLabel(siegeYears)} years.`,
          star.id,
          "engagement",
        );
        if (!star.destroyed) {
          // Recapture of the prior ruler's world is a liberation, not a new
          // occupation; every other capture installs the default occupation.
          if (star.occupation?.formerOwner === star.owner) delete star.occupation;
          else
            star.occupation = {
              by: star.owner,
              since: sim.year,
              resistance: 35,
              compliance: 10,
              policy: "lenient",
              formerOwner: ownerBefore,
            };
        }
        onCapture(sim, star, ownerBefore, star.owner, {
          invaderLoss: (siegeBefore?.casualtiesTaken ?? 0) + summary.invaderLoss,
          defenderLoss: (siegeBefore?.defenderLossesDealt ?? 0) + summary.defenderLoss,
          collateral: (siegeBefore?.collateralTaken ?? 0) + summary.collateral,
          salvageMetal: (siegeBefore?.salvageRecovered ?? 0) + summary.salvageMetal,
          siegeYears,
        });
        if (isHiveFaction(sim.factions[star.owner]))
          devourCapturedSystem(sim, star);
        onLeaderCapture(sim, star.owner, ownerBefore, star.id);
      }
    }
    let completed: Ship[] | undefined;
    for (const ship of sim.ships) {
      if (ship.kind === "troopTransport")
        consumeTransportSupplies(sim, ship, dt);
      if (advanceShip(sim, ship, dt)) (completed ??= []).push(ship);
    }
    if (completed) {
      // Arrivals at one destination resolve warships first, then troop
      // transports, then freighters/colonies, so an escort can suppress
      // the orbit for a transport landing in the same tick. Destination,
      // kind priority, then ship id keeps the order stable for any
      // tick chunking.
      if (completed.length > 1)
        completed.sort(
          (a, b) =>
            a.destination.localeCompare(b.destination) ||
            ARRIVAL_KIND_PRIORITY[a.kind] - ARRIVAL_KIND_PRIORITY[b.kind] ||
            a.id.localeCompare(b.id),
        );
      // Terminal ships are collected during the sorted arrival loop and
      // removed with one filter afterwards (redirected "return" ships stay).
      // onCrossingEnd still fires in-loop, in the same sorted order.
      let finished: Set<Ship> | undefined;
      for (const ship of completed) {
        const result = arrive(sim, ship);
        if (result === "return") continue;
        (finished ??= new Set<Ship>()).add(ship);
        onCrossingEnd?.(ship, result);
      }
      if (finished) sim.ships = sim.ships.filter((s) => !finished!.has(s));
      let hadColony = false;
      for (let i = 0; i < completed.length; i++)
        if (completed[i].kind === "colony") {
          hadColony = true;
          break;
        }
      if (hadColony)
        inhabited = sim.stars.filter((s) => s.owner >= 0 && !s.destroyed);
    }
    if (sim.research.active) {
      const tech = sim.techs.find((t) => t.id === sim.research.active)!;
      sim.research.progress += dt / tech.duration;
      if (sim.research.progress >= 1 - 1e-9) {
        sim.research.completed.push(tech.id);
        sim.research.active = null;
        sim.research.progress = 0;
        // One-off mining grants (T2 reserves, T3 reserves + richness) fire
        // exactly once, here at the completion moment.
        applyMiningCompletionGrant(sim, tech.id);
        labTarget = researchLabTarget(sim);
        const institute = researchInstitute(sim);
        instituteLabId = institute?.lab.id;
        // A completion is the only in-tick event that can change mining
        // rates or Terran tech boosts; refresh the tick-hoisted values for
        // the next fixed step.
        refreshMiningTickState(sim, miningState);
        terranFlags = terranTechFlags(sim);
        log(
          sim,
          "research",
          `${tech.name} completed. A new chapter begins for the Terran Union.`,
          institute?.star.id ?? "sol",
        );
      }
    }
    if (autoPropulsion && !sim.research.active) {
      // Observer mode researches the lowest-tier incomplete tech across the
      // propulsion and mining chains (propulsion wins ties). If the pick is
      // unaffordable, queueResearch fails cleanly and the other chain's next
      // tech gets its chance before the lab idles. The option keeps its
      // historical autoPropulsion name for API compatibility.
      const propulsion = nextPropulsionTech(sim);
      const mining = nextMiningTech(sim);
      const candidates = [
        propulsion && { tech: propulsion, priority: 0 },
        mining && { tech: mining, priority: 1 },
      ].filter(
        (candidate): candidate is { tech: Tech; priority: number } =>
          Boolean(candidate),
      );
      candidates.sort(
        (a, b) => a.tech.tier - b.tech.tier || a.priority - b.priority,
      );
      for (const { tech } of candidates)
        if (queueResearch(sim, tech.id).ok) break;
    }
    if (sim.year + 1e-8 >= sim.nextWarReview) {
      reviewWar(sim);
      sim.nextWarReview += WAR_REVIEW_INTERVAL_YEARS;
    }
    if (sim.year + 1e-8 >= sim.nextAutonomy) {
      autonomy(sim);
      sim.nextAutonomy += 12;
      // Autonomy hooks (crisis spawns, revolts, breakaways) can found factions
      // on previously unclaimed stars. Refresh the tick-hoisted lists so a
      // single long tick() and chunked ticks simulate the new holdings
      // identically.
      inhabited = sim.stars.filter((s) => s.owner >= 0 && !s.destroyed);
      labTarget = researchLabTarget(sim);
      instituteLabId = researchInstitute(sim)?.lab.id;
    }
  }
  // Budget truncation leaves pending steps (lastStep never fired), so refresh
  // the stocks display cache here; O(S) once per truncated frame.
  if (stepsRun > 0 && sim.remainder + 1e-9 >= dt) {
    for (const star of inhabited) star.stocks = getInventory(star);
  }
  if (Math.abs(sim.remainder) < 1e-8) sim.remainder = 0;
  // Keep the season schedule from lagging behind the calendar (migration
  // clamps stale values upward the same way as nextWarReview).
  if (!Number.isFinite(sim.nextSeasonYear) || sim.nextSeasonYear < sim.year)
    sim.nextSeasonYear = sim.year;
  // No tick-end syncWorlds batch (derive-on-read, Task 4): world shares are
  // derived from star.population/facilities on demand at the App render site
  // for the selected star; placeFacilities/migration/arrivals still sync.
}
/**
 * Keep an already-generated habitable world in step when an intervention
 * raises star.habitability. createWorlds (worlds.ts) gives the habitable
 * world the star's habitability at generation time and draws no random for
 * it, so syncing here makes stripped-save regeneration lossless instead of
 * silently raising that world's habitability after a reload. Sol is exempt:
 * its worlds are a fixed table whose Earth habitability is not star-derived.
 * No-op when worlds were never generated — regeneration reads the star's
 * current habitability anyway.
 */
function syncHabitableWorld(star: Star) {
  if (star.id === "sol" || !star.worlds?.length) return;
  const habitableIndex = habitableWorldIndex(star);
  // Task 8: find by the world's index field, not array position, so a
  // reordered/trimmed worlds array cannot sync the wrong world.
  const world = star.worlds.find((w) => w.index === habitableIndex);
  if (world && world.type !== "Gas giant" && world.type !== "Ice giant")
    world.habitability = star.habitability;
}
export function intervene(
  sim: Simulation,
  starId: string,
  action: Intervention,
): ActionResult {
  const star = sim.stars.find((s) => s.id === starId);
  if (!star) return { ok: false, message: "Select a star system first." };
  if (
    (action === "seed" || action === "independence") &&
    isThreePowerGalaxy(sim)
  )
    return {
      ok: false,
      message:
        "This galaxy is a fixed three-power struggle — no new civilization can be founded.",
    };
  if (star.destroyed)
    return { ok: false, message: "Only the remnants of this system remain." };
  if (
    action === "omen" ||
    action === "relic" ||
    action === "plague" ||
    action === "blockade" ||
    action === "whisper"
  ) {
    const result = applyNudge(sim, starId, action as NudgeKind, moduleApi);
    if (result.ok) {
      star.stocks = getInventory(star);
      syncWorlds(star);
    }
    return result;
  }
  if (action === "seed") {
    if (star.owner >= 0)
      return { ok: false, message: "Choose an unclaimed system for the alien empire." };
    const faction = foundCivilization(sim, star);
    star.population = 150;
    star.troops = 0;
    star.warships = 0;
    star.fleetHealth = 0;
    star.fortifications = 0;
    delete star.invasion;
    // Defensive sink: an unclaimed star organically holds no pool, but a
    // pre-existing one must not survive under the seeded facilities.
    sim.ledger.consumed.metal += sanitizedSalvageMetal(star);
    star.salvageMetal = 0;
    star.humanShare = 0;
    getWorlds(sim, star);
    star.facilities = facilities(star.id, true);
    placeFacilities(star);
    star.defense = 100;
    star.habitability = Math.max(0.75, star.habitability);
    syncHabitableWorld(star);
    for (const f of star.facilities)
      for (const r of RESOURCES) sim.ledger.produced[r] += f.inventory[r];
    star.stocks = getInventory(star);
    syncWorlds(star);
    return { ok: true, message: `The ${faction.name} founded an alien empire in ${star.name}.` };
  } else if (action === "independence") {
    const parent = sim.factions[star.owner];
    if (!parent || !operatingPort(star) || sim.factions.some((faction) => faction.home === star.id))
      return { ok: false, message: "Choose an inhabited colony outside any civilization’s founding system." };
    const faction = foundCivilization(sim, star, parent, true);
    return { ok: true, message: `${star.name} is now the capital of the ${faction.name}.` };
  } else if (action === "enrich") {
    if (star.owner < 0) {
      star.richness = Math.min(8, star.richness + 1.5);
      star.habitability = Math.min(1, star.habitability + 0.25);
      syncHabitableWorld(star);
      log(
        sim,
        "god",
        `${star.name} is blessed with deep mineral seams and a living biosphere.`,
        star.id,
        "enrichment",
      );
    } else {
      const mine = star.facilities.find((f) => f.kind === "mine");
      if (mine) {
        mine.reserves = (mine.reserves || 0) + 50000;
        produce(sim, mine.inventory, "ore", 1500);
      }
      const farm = star.facilities.find((f) => f.kind === "farm");
      if (farm) produce(sim, farm.inventory, "food", 500);
      star.richness = Math.min(8, star.richness + 0.5);
      log(
        sim,
        "god",
        `Deep reservoirs awaken beneath ${star.name}. Surface haulers must carry the bounty.`,
        star.id,
        "enrichment",
      );
    }
  } else {
    for (const f of star.facilities)
      for (const r of RESOURCES) sim.ledger.consumed[r] += f.inventory[r];
    for (const h of star.haulers)
      for (const r of RESOURCES) sim.ledger.consumed[r] += h.cargo[r];
    if (star.invasion)
      for (const r of RESOURCES) sim.ledger.consumed[r] += star.invasion.supplies[r];
    // Any unrecovered salvage pool is lost with the system.
    sim.ledger.consumed.metal += sanitizedSalvageMetal(star);
    star.salvageMetal = 0;
    // Everyone on the lost worlds is accounted: soldiers apart, civilians apart.
    const soldiersLost = Math.min(
      Math.max(0, star.troops || 0),
      Math.max(0, star.population || 0),
    );
    const invadersLost = Math.min(
      Math.max(0, star.invasion?.troops || 0),
      Math.max(0, (star.population || 0) - soldiersLost),
    );
    sim.troopsLost += soldiersLost + invadersLost;
    sim.civilianWarDeaths += Math.max(
      0,
      (star.population || 0) - soldiersLost - invadersLost,
    );
    star.facilities = [];
    star.haulers = [];
    star.owner = -1;
    star.troops = 0;
    star.warships = 0;
    star.fleetHealth = 0;
    star.fortifications = 0;
    delete star.invasion;
    delete star.occupation;
    delete star.fleetHonors;
    delete star.fleetVeterancy;
    star.population = 0;
    star.humanShare = 0;
    star.defense = 0;
    star.destroyed = true;
    star.type = "Supernova remnant";
    log(
      sim,
      "god",
      `${star.name} went supernova. Every world, inhabitant, and surface stockpile was lost.`,
      star.id,
      "nova",
    );
  }
  star.stocks = getInventory(star);
  syncWorlds(star);
  return {
    ok: true,
    message:
      action === "enrich"
          ? `${star.name} enriched. The material remains on the surface.`
          : `${star.name} has become a supernova remnant.`,
  };
}
export function getStats(sim: Simulation): Stats {
  const total = materialTotals(sim);
  // War totals in one pass, skipping destroyed systems entirely: troops are
  // garrisons (clamped to each world's population) + invasion troops +
  // troops aboard ships; warships are stationed hulls + warship ships
  // (outbound or returning, both are simply ships still in transit).
  let troops = 0;
  let warships = 0;
  for (const star of sim.stars) {
    if (star.destroyed) continue;
    troops += clampedGarrisonTroops(star);
    if (star.invasion && Number.isFinite(star.invasion.troops))
      troops += Math.max(0, star.invasion.troops);
    warships += stationedHulls(star);
  }
  for (const ship of sim.ships) {
    if (ship.troops && Number.isFinite(ship.troops)) troops += Math.max(0, ship.troops);
    if (ship.kind === "warship") warships++;
  }
  return {
    population:
      sim.stars.reduce((n, s) => n + s.population, 0) +
      sim.ships.reduce((n, s) => n + s.population, 0),
    inhabited: sim.stars.filter((s) => s.owner >= 0).length,
    ships: sim.ships.length,
    inTransit: sim.ships.reduce((n, s) => n + sumCargo(s.cargo), 0),
    stockpile: RESOURCES.filter((r) => r !== "science").reduce(
      (n, r) => n + total[r],
      0,
    ),
    year: sim.year,
    conflicts: sim.conflicts,
    researched: sim.research.completed.length,
    troops,
    warships,
    troopsLost: Number.isFinite(sim.troopsLost) ? Math.max(0, sim.troopsLost) : 0,
    civilianWarDeaths: Number.isFinite(sim.civilianWarDeaths)
      ? Math.max(0, sim.civilianWarDeaths)
      : 0,
    barrenOreExtracted: Number.isFinite(sim.barrenOreExtracted)
      ? Math.max(0, sim.barrenOreExtracted)
      : 0,
    // Worlds may be [] pre-regen (stripped saves); those stars simply add 0.
    barrenWorldsConsumed: sim.stars.reduce(
      (n, s) => n + (s.worlds || []).filter((w) => w.consumed === true).length,
      0,
    ),
  };
}
export function saveSimulation(sim: Simulation): string {
  return JSON.stringify(sim);
}
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isIntegerNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);
const sanitizedStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
const DOCTRINE_IDS: readonly FactionIdentity["doctrine"][] = [
  "swarm",
  "elite",
  "fortress",
  "mercantile",
  "raider",
];
function sanitizedIdentity(raw: unknown): FactionIdentity | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const identity = raw as Record<string, unknown>;
  const originId =
    typeof identity.originId === "string" ? identity.originId : "neutral";
  const origin =
    typeof identity.origin === "string"
      ? identity.origin
      : "Unwritten Origin";
  // Placeholder cards are treated as missing so migration regenerates a real
  // deterministic identity and matching modifiers.
  if (originId === "neutral" && origin === "Unwritten Origin") return null;
  return {
    originId,
    origin,
    civics: sanitizedStringArray(identity.civics),
    traits: sanitizedStringArray(identity.traits),
    doctrine:
      typeof identity.doctrine === "string" &&
      DOCTRINE_IDS.includes(identity.doctrine as FactionIdentity["doctrine"])
        ? (identity.doctrine as FactionIdentity["doctrine"])
        : "mercantile",
    techDeck: sanitizedStringArray(identity.techDeck),
  };
}
const sanitizedStatMod = (value: unknown): number =>
  isFiniteNumber(value) ? Math.min(3, Math.max(0.1, value)) : 1;
function sanitizedMods(raw: unknown): IdentityModifiers {
  const mods =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    mineOutput: sanitizedStatMod(mods.mineOutput),
    farmOutput: sanitizedStatMod(mods.farmOutput),
    growth: sanitizedStatMod(mods.growth),
    shipStrength: sanitizedStatMod(mods.shipStrength),
    garrisonCap: sanitizedStatMod(mods.garrisonCap),
    expansion: sanitizedStatMod(mods.expansion),
    aggression: sanitizedStatMod(mods.aggression),
    fortBuild: sanitizedStatMod(mods.fortBuild),
    fleetCap: sanitizedStatMod(mods.fleetCap),
  };
}
function sanitizedLeaderMods(raw: unknown): LeaderMods {
  const mods =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    aggression: sanitizedStatMod(mods.aggression),
    garrisonCap: sanitizedStatMod(mods.garrisonCap),
    shipStrength: sanitizedStatMod(mods.shipStrength),
  };
}
const ALMANAC_SANITIZE_CAP = 600;
const ALIVE_LEADERS_CAP = 3;
const DEAD_LEADERS_CAP = 3;
const SITE_ACTIVE_CAP = 12;
const SITE_COMPLETED_CAP = 8;
const BATTLE_SANITIZE_CAP = 240;
const ENDED_WARS_CAP = 40;
const compareIds = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;
function sanitizedAlmanac(raw: unknown, factionCount: number): AlmanacEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: AlmanacEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (
      !isFiniteNumber(entry.id) ||
      !isFiniteNumber(entry.year) ||
      typeof entry.kind !== "string" ||
      typeof entry.headline !== "string" ||
      typeof entry.text !== "string" ||
      !isFiniteNumber(entry.importance)
    )
      continue;
    const cleaned: AlmanacEntry = {
      id: entry.id,
      year: entry.year,
      kind: entry.kind,
      headline: entry.headline,
      text: entry.text,
      factionIds: Array.isArray(entry.factionIds)
        ? entry.factionIds.filter(
            (id): id is number =>
              isIntegerNumber(id) && id >= 0 && id < factionCount,
          )
        : [],
      importance: Math.min(10, Math.max(1, entry.importance)),
    };
    if (typeof entry.starId === "string") cleaned.starId = entry.starId;
    result.push(cleaned);
  }
  return result.length > ALMANAC_SANITIZE_CAP
    ? result.slice(result.length - ALMANAC_SANITIZE_CAP)
    : result;
}
function sanitizedLeaders(raw: unknown, factionCount: number): Leader[] {
  if (!Array.isArray(raw)) return [];
  const roles: readonly Leader["role"][] = ["ruler", "admiral", "governor"];
  const roleOrder: Record<Leader["role"], number> = {
    ruler: 0,
    admiral: 1,
    governor: 2,
  };
  const parsed: Array<{ leader: Leader; index: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (
      !isFiniteNumber(entry.id) ||
      !isIntegerNumber(entry.factionId) ||
      entry.factionId < 0 ||
      entry.factionId >= factionCount ||
      typeof entry.name !== "string" ||
      typeof entry.role !== "string" ||
      !roles.includes(entry.role as Leader["role"]) ||
      typeof entry.trait !== "string" ||
      typeof entry.ambition !== "string" ||
      !isFiniteNumber(entry.stress) ||
      !isFiniteNumber(entry.age) ||
      entry.age < 0 ||
      !isFiniteNumber(entry.bornYear) ||
      !isFiniteNumber(entry.fame)
    )
      continue;
    const leader: Leader = {
      id: entry.id,
      factionId: entry.factionId,
      name: entry.name,
      role: entry.role as Leader["role"],
      trait: entry.trait,
      ambition: entry.ambition,
      stress: Math.min(100, Math.max(0, entry.stress)),
      age: entry.age,
      bornYear: entry.bornYear,
      fame: entry.fame,
      deeds: sanitizedStringArray(entry.deeds),
      alive: !!entry.alive,
    };
    if (isFiniteNumber(entry.deathYear)) leader.deathYear = entry.deathYear;
    if (typeof entry.cause === "string") leader.cause = entry.cause;
    parsed.push({ leader, index: parsed.length });
  }
  // Cap alive and dead leaders per faction deterministically.
  const byFaction = new Map<
    number,
    { alive: typeof parsed; dead: typeof parsed }
  >();
  for (const item of parsed) {
    let bucket = byFaction.get(item.leader.factionId);
    if (!bucket) {
      bucket = { alive: [], dead: [] };
      byFaction.set(item.leader.factionId, bucket);
    }
    if (item.leader.alive) bucket.alive.push(item);
    else bucket.dead.push(item);
  }
  const keep = new Set<number>();
  for (const bucket of byFaction.values()) {
    bucket.alive.sort(
      (a, b) =>
        roleOrder[a.leader.role] - roleOrder[b.leader.role] ||
        a.leader.id - b.leader.id ||
        a.index - b.index,
    );
    for (const item of bucket.alive.slice(0, ALIVE_LEADERS_CAP))
      keep.add(item.index);
    bucket.dead.sort((a, b) => {
      const ay = isFiniteNumber(a.leader.deathYear)
        ? a.leader.deathYear
        : -Infinity;
      const by = isFiniteNumber(b.leader.deathYear)
        ? b.leader.deathYear
        : -Infinity;
      return by - ay || b.leader.id - a.leader.id || b.index - a.index;
    });
    for (const item of bucket.dead.slice(0, DEAD_LEADERS_CAP))
      keep.add(item.index);
  }
  return parsed
    .filter((item) => keep.has(item.index))
    .map((item) => item.leader);
}
function sanitizedSites(
  raw: unknown,
  factionCount: number,
  starIds: Set<string>,
): Site[] {
  if (!Array.isArray(raw)) return [];
  const kinds: readonly Site["kind"][] = ["anomaly", "dig", "myth"];
  const parsed: Array<{ site: Site; index: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (
      typeof entry.id !== "string" ||
      typeof entry.starId !== "string" ||
      !starIds.has(entry.starId) ||
      !isIntegerNumber(entry.owner) ||
      entry.owner < 0 ||
      entry.owner >= factionCount ||
      typeof entry.kind !== "string" ||
      !kinds.includes(entry.kind as Site["kind"]) ||
      typeof entry.title !== "string" ||
      !isIntegerNumber(entry.chapter) ||
      !isIntegerNumber(entry.chapters) ||
      entry.chapters < 1 ||
      !isFiniteNumber(entry.startedYear) ||
      !isFiniteNumber(entry.lastYear)
    )
      continue;
    const site: Site = {
      id: entry.id,
      starId: entry.starId,
      owner: entry.owner,
      kind: entry.kind as Site["kind"],
      title: entry.title,
      chapter: Math.min(entry.chapters, Math.max(0, entry.chapter)),
      chapters: entry.chapters,
      startedYear: entry.startedYear,
      lastYear: entry.lastYear,
    };
    if (typeof entry.outcome === "string") site.outcome = entry.outcome;
    parsed.push({ site, index: parsed.length });
  }
  const myths: typeof parsed = [];
  const activeNormal: typeof parsed = [];
  const completedNormal: typeof parsed = [];
  for (const item of parsed) {
    const site = item.site;
    if (site.kind === "myth") myths.push(item);
    else if (!site.outcome && site.chapter < site.chapters)
      activeNormal.push(item);
    else completedNormal.push(item);
  }
  const keep = new Set<number>();
  myths.sort(
    (a, b) =>
      Number(Boolean(b.site.outcome)) - Number(Boolean(a.site.outcome)) ||
      b.site.chapter - a.site.chapter ||
      b.site.lastYear - a.site.lastYear ||
      b.site.startedYear - a.site.startedYear ||
      compareIds(a.site.id, b.site.id),
  );
  for (const item of myths.slice(0, 1)) keep.add(item.index);
  activeNormal.sort(
    (a, b) =>
      b.site.startedYear - a.site.startedYear ||
      b.site.lastYear - a.site.lastYear ||
      b.site.chapter - a.site.chapter ||
      compareIds(a.site.id, b.site.id),
  );
  for (const item of activeNormal.slice(0, SITE_ACTIVE_CAP))
    keep.add(item.index);
  completedNormal.sort(
    (a, b) =>
      b.site.lastYear - a.site.lastYear ||
      b.site.startedYear - a.site.startedYear ||
      compareIds(a.site.id, b.site.id),
  );
  for (const item of completedNormal.slice(0, SITE_COMPLETED_CAP))
    keep.add(item.index);
  return parsed
    .filter((item) => keep.has(item.index))
    .map((item) => item.site);
}
function sanitizedWars(raw: unknown, factionCount: number): WarRecord[] {
  if (!Array.isArray(raw)) return [];
  const result: WarRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (
      !isFiniteNumber(entry.id) ||
      typeof entry.name !== "string" ||
      !isIntegerNumber(entry.attackerId) ||
      !isIntegerNumber(entry.defenderId) ||
      entry.attackerId < 0 ||
      entry.attackerId >= factionCount ||
      entry.defenderId < 0 ||
      entry.defenderId >= factionCount ||
      !isFiniteNumber(entry.startYear) ||
      !isFiniteNumber(entry.battles) ||
      entry.battles < 0 ||
      !isFiniteNumber(entry.captures) ||
      entry.captures < 0 ||
      !isFiniteNumber(entry.aimProgress) ||
      entry.aimProgress < 0 ||
      (entry.endYear !== undefined && !isFiniteNumber(entry.endYear))
    )
      continue;
    const war: WarRecord = {
      id: entry.id,
      name: entry.name,
      attackerId: entry.attackerId,
      defenderId: entry.defenderId,
      startYear: entry.startYear,
      battles: entry.battles,
      captures: entry.captures,
      aims: sanitizedStringArray(entry.aims),
      aimProgress: entry.aimProgress,
    };
    if (isFiniteNumber(entry.endYear)) war.endYear = entry.endYear;
    result.push(war);
  }
  const ended = result.filter((war) => war.endYear !== undefined);
  if (ended.length <= ENDED_WARS_CAP) return result;
  const keep = new Set(
    [...ended]
      .sort((a, b) => (b.endYear! - a.endYear!) || b.id - a.id)
      .slice(0, ENDED_WARS_CAP),
  );
  return result.filter((war) => war.endYear === undefined || keep.has(war));
}
function sanitizedBattles(raw: unknown, factionCount: number): BattleRecord[] {
  if (!Array.isArray(raw)) return [];
  const kinds: readonly BattleRecord["kind"][] = [
    "orbital",
    "siege",
    "capture",
    "landing",
    "crisis",
  ];
  const outcomes: readonly BattleRecord["outcome"][] = [
    "attacker",
    "defender",
    "ongoing",
  ];
  const numericFields = [
    "year",
    "hullsLostAttacker",
    "hullsLostDefender",
    "troopsLostAttacker",
    "troopsLostDefender",
    "civilians",
    "salvage",
  ] as const;
  const parsed: Array<{ battle: BattleRecord; index: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (
      !isFiniteNumber(entry.id) ||
      typeof entry.name !== "string" ||
      typeof entry.starId !== "string" ||
      !isIntegerNumber(entry.attackerId) ||
      !isIntegerNumber(entry.defenderId) ||
      entry.attackerId < 0 ||
      entry.attackerId >= factionCount ||
      entry.defenderId < 0 ||
      entry.defenderId >= factionCount ||
      typeof entry.kind !== "string" ||
      !kinds.includes(entry.kind as BattleRecord["kind"]) ||
      typeof entry.outcome !== "string" ||
      !outcomes.includes(entry.outcome as BattleRecord["outcome"]) ||
      numericFields.some(
        (field) => !isFiniteNumber(entry[field]) || (entry[field] as number) < 0,
      )
    )
      continue;
    const battle: BattleRecord = {
      id: entry.id,
      name: entry.name,
      year: entry.year as number,
      starId: entry.starId,
      attackerId: entry.attackerId,
      defenderId: entry.defenderId,
      kind: entry.kind as BattleRecord["kind"],
      hullsLostAttacker: entry.hullsLostAttacker as number,
      hullsLostDefender: entry.hullsLostDefender as number,
      troopsLostAttacker: entry.troopsLostAttacker as number,
      troopsLostDefender: entry.troopsLostDefender as number,
      civilians: entry.civilians as number,
      salvage: entry.salvage as number,
      outcome: entry.outcome as BattleRecord["outcome"],
    };
    if (typeof entry.commander === "string") battle.commander = entry.commander;
    parsed.push({ battle, index: parsed.length });
  }
  if (parsed.length <= BATTLE_SANITIZE_CAP)
    return parsed.map((item) => item.battle);
  // Keep the newest 240 by year/id (matching story pruneBattles) while
  // preserving their original append order.
  const keep = new Set(
    [...parsed]
      .sort(
        (a, b) =>
          b.battle.year - a.battle.year || b.battle.id - a.battle.id,
      )
      .slice(0, BATTLE_SANITIZE_CAP),
  );
  return parsed
    .filter((item) => keep.has(item))
    .map((item) => item.battle);
}

/** Bring older saves forward while preserving material and scheduled crossings. */
export function migrateSimulation(value: unknown): Simulation | null {
  const sim = value as Simulation;
  if (
    !sim ||
    !Array.isArray(sim.stars) ||
    (sim.stars.length !== LEGACY_SYSTEM_COUNT &&
      sim.stars.length < PRIMARY_SYSTEM_COUNT) ||
    sim.stars.length > PRIMARY_SYSTEM_COUNT + SURVEY_CAPACITY ||
    sim.stars.some(
      (star) =>
        !star ||
        !star.id ||
        !Number.isFinite(star.x) ||
        !Number.isFinite(star.y),
    ) ||
    new Set(sim.stars.map((star) => star.id)).size !== sim.stars.length ||
    !Array.isArray(sim.factions) ||
    sim.factions.length === 0 ||
    sim.factions.some((faction, index) => faction?.id !== index) ||
    !Array.isArray(sim.events) ||
    !Array.isArray(sim.ships) ||
    !Array.isArray(sim.techs) ||
    !sim.research ||
    !sim.ledger ||
    !Number.isFinite(sim.year) ||
    !Number.isFinite(sim.seed)
  )
    return null;
  if (sim.galaxy !== "chain") delete sim.galaxy;
  const chainGalaxy = sim.galaxy === "chain";
  const version = Number(sim.version);
  if (sim.stars.length === LEGACY_SYSTEM_COUNT && !(version >= 3)) {
    const oldHome = sim.stars.find((star) => star.id === "sol");
    if (!oldHome) return null;
    const oldX = oldHome.x,
      oldY = oldHome.y;
    const home = initialLocation(sim.seed, 0);
    // Old chart coordinates used 70 units per light-year. Embed the entire old chart
    // as one neighborhood so launched vessels keep their original distances and ETAs.
    for (const star of sim.stars) {
      star.x = home.x + (star.x - oldX) / (70 * LIGHT_YEARS_PER_UNIT);
      star.y = home.y + (star.y - oldY) / (70 * LIGHT_YEARS_PER_UNIT);
      star.region = home.region;
      star.regionName = home.regionName;
    }
    addOuterBeacons(sim);
  }
  if (sim.stars.length < PRIMARY_SYSTEM_COUNT) return null;
  // Fun-pass state backfill (no RNG draws): arrays exist before faction/star
  // initialization so module helpers can append safely. Malformed entries are
  // dropped or sanitized so older/corrupt saves cannot break readers.
  sim.almanac = sanitizedAlmanac(sim.almanac, sim.factions.length);
  sim.leaders = sanitizedLeaders(sim.leaders, sim.factions.length);
  sim.sites = sanitizedSites(
    sim.sites,
    sim.factions.length,
    new Set(sim.stars.map((star) => star.id)),
  );
  sim.wars = sanitizedWars(sim.wars, sim.factions.length);
  sim.battles = sanitizedBattles(sim.battles, sim.factions.length);
  sim.era = Number.isFinite(sim.era) ? Math.max(0, Math.floor(sim.era)) : 0;
  sim.nextSeasonYear = Number.isFinite(sim.nextSeasonYear)
    ? Math.max(sim.year, sim.nextSeasonYear)
    : sim.year + 150;
  if (sim.crisis !== undefined) {
    const crisis = sim.crisis as unknown as Record<string, unknown> | null;
    if (
      !crisis ||
      typeof crisis !== "object" ||
      Array.isArray(crisis) ||
      !Number.isInteger(crisis.factionId) ||
      typeof crisis.kind !== "string" ||
      !Number.isFinite(crisis.startedYear) ||
      !Number.isFinite(crisis.warned) ||
      typeof crisis.active !== "boolean" ||
      // Warning-phase records keep factionId -1 until the crisis spawns;
      // spawned and defeated records must point at a real faction.
      (crisis.factionId === -1
        ? crisis.active !== false || crisis.defeatedYear !== undefined
        : (crisis.factionId as number) < 0 ||
          (crisis.factionId as number) >= sim.factions.length)
    )
      delete sim.crisis;
    else {
      crisis.startedYear = crisis.startedYear as number;
      crisis.warned = Math.max(0, Math.floor(crisis.warned as number));
      if (crisis.defeatedYear !== undefined && !Number.isFinite(crisis.defeatedYear))
        delete crisis.defeatedYear;
    }
  }
  for (const faction of sim.factions) {
    if (
      faction.archetype !== "human" &&
      faction.archetype !== "machine" &&
      faction.archetype !== "hive"
    )
      delete faction.archetype;
    faction.lineage ??= "human";
    // Militarization: older saves start at their disposition floor — no invented history.
    faction.militarization = Number.isFinite(faction.militarization)
      ? Math.min(1, Math.max(0, faction.militarization))
      : dispositionMilitarizationFloor(faction.disposition);
    const cleanedIdentity = sanitizedIdentity(faction.identity);
    if (cleanedIdentity) faction.identity = cleanedIdentity;
    else delete faction.identity;
    if (!faction.identity) initIdentity(sim, faction);
    if (
      !faction.mods ||
      typeof faction.mods !== "object" ||
      Array.isArray(faction.mods)
    ) {
      delete faction.mods;
      initIdentity(sim, faction);
    }
    faction.mods = sanitizedMods(faction.mods);
    if (
      !faction.leaderMods ||
      typeof faction.leaderMods !== "object" ||
      Array.isArray(faction.leaderMods)
    ) {
      delete faction.leaderMods;
      initLeaders(sim, faction);
    }
    faction.leaderMods = sanitizedLeaderMods(faction.leaderMods);
    faction.warSupport = Number.isFinite(faction.warSupport)
      ? Math.min(100, Math.max(0, faction.warSupport!))
      : 60;
    faction.homeFront =
      faction.homeFront &&
      Number.isFinite(faction.homeFront.battles) &&
      Number.isFinite(faction.homeFront.systems)
        ? faction.homeFront
        : { battles: 0, systems: 0 };
  }
  for (const star of sim.stars) {
    if (!Array.isArray(star.facilities) || !Array.isArray(star.haulers))
      return null;
    // Compact chain save encoding (persistence.saveGame): facilities and
    // haulers travel as positional tuples; expand them back to full objects
    // before validation/migration below.
    if (
      star.facilities.length > 0 &&
      Array.isArray(star.facilities[0])
    ) {
      star.facilities = (star.facilities as unknown as unknown[][]).map(
        (f) =>
          ({
            id: f[0],
            kind: f[1],
            name: f[2],
            inventory: {
              ore: f[3],
              metal: f[4],
              fuel: f[5],
              food: f[6],
              science: f[7],
            },
            production: f[8],
            ...(f[9] !== null && f[9] !== undefined
              ? { reserves: f[9] }
              : {}),
            worldIndex: f[10],
            location: f[11],
          }) as Facility,
      );
    }
    if (star.haulers.length > 0 && Array.isArray(star.haulers[0])) {
      star.haulers = (star.haulers as unknown as unknown[][]).map(
        (h) =>
          ({
            id: h[0],
            name: h[1],
            origin: h[2],
            destination: h[3],
            cargo: {
              ore: h[4],
              metal: h[5],
              fuel: h[6],
              food: h[7],
              science: h[8],
            },
            progress: h[9],
            totalYears: h[10],
            originWorld: h[11],
            destinationWorld: h[12],
            mode: h[13],
            departureYear: h[14],
            arrivalYear: h[15],
            originPhase: h[16],
            destinationPhase: h[17],
          }) as Hauler,
      );
    }
    const compactMantles = (star as Star & { mantles?: unknown })
      .mantles;
    const hasCompactMantles = Array.isArray(compactMantles);
    // Untouched unclaimed chain-galaxy stars stay lightweight (worlds are
    // generated lazily on first colony/colony-ship arrival); legacy stars and
    // any claimed/active star still regenerate worlds as before.
    const untouchedChainStar =
      chainGalaxy &&
      star.owner < 0 &&
      (!Array.isArray(star.worlds) || star.worlds.length === 0) &&
      !hasCompactMantles &&
      star.facilities.length === 0 &&
      star.haulers.length === 0;
    if (untouchedChainStar) {
      if (!Array.isArray(star.worlds)) star.worlds = [];
    } else {
      getWorlds(sim, star);
      // Restore finite-mantle leftovers/consumed flags compacted out of the
      // worlds array (chain browser saves). Worlds themselves regenerate
      // deterministically from seed + star fields above.
      if (hasCompactMantles) {
        for (const raw of compactMantles as unknown[]) {
          if (!Array.isArray(raw)) continue;
          const worldIndex = raw[0];
          const mantleLeft = raw[1];
          const consumed = raw[2];
          const world = star.worlds.find((w) => w.index === worldIndex);
          if (!world) continue;
          if (typeof mantleLeft === "number" && Number.isFinite(mantleLeft))
            world.mantleLeft = mantleLeft;
          if (consumed === 1) world.consumed = true;
        }
      }
      if (hasCompactMantles) delete (star as Star & { mantles?: unknown }).mantles;
      // Task 8 mantle sanitization: corrupt mantles (negative, null, strings)
      // are dropped back to the lazy undefined state; consumed normalizes to
      // the literal true only — anything else means unconsumed.
      for (const world of star.worlds) {
        if (
          world.mantleLeft !== undefined &&
          !(Number.isFinite(world.mantleLeft) && world.mantleLeft >= 0)
        )
          delete world.mantleLeft;
        if (world.consumed !== true) delete world.consumed;
      }
    }
    star.humanShare ??= star.population > 0 ? 1 : 0;
    // War fields: older saves gain them as zero — never invented troops or hulls.
    const population = Number.isFinite(star.population)
      ? Math.max(0, star.population)
      : 0;
    star.troops = Number.isFinite(star.troops)
      ? Math.min(population, Math.max(0, star.troops))
      : 0;
    star.warships = Number.isFinite(star.warships)
      ? Math.max(0, Math.floor(star.warships))
      : 0;
    // Fleet health (Task 11): missing defaults to full hulls, finite
    // values clamp into [0, warships*100] preserving damaged fleets.
    star.fleetHealth = Number.isFinite(star.fleetHealth)
      ? Math.min(star.warships * 100, Math.max(0, star.fleetHealth))
      : star.warships * 100;
    star.fortifications = Number.isFinite(star.fortifications)
      ? Math.min(FORTIFICATION_CAP, Math.max(0, star.fortifications))
      : 0;
    star.salvageMetal = Number.isFinite(star.salvageMetal) ? Math.max(0, star.salvageMetal) : 0;
    if (star.invasion !== undefined) {
      const invasion = star.invasion;
      if (
        !invasion ||
        !Number.isFinite(invasion.factionId) ||
        !Number.isFinite(invasion.troops) ||
        invasion.troops < 0 ||
        !invasion.supplies
      ) {
        delete star.invasion;
      } else {
        invasion.troops = Math.min(
          invasion.troops,
          Math.max(0, population - star.troops),
        );
        // Siege totals (Task 11): sanitize only when present, so older
        // saves keep their optional shape; readers default missing to 0.
        for (const field of [
          "casualtiesTaken",
          "defenderLossesDealt",
          "collateralTaken",
          "salvageRecovered",
        ] as const) {
          if (invasion[field] !== undefined)
            invasion[field] = Number.isFinite(invasion[field])
              ? Math.max(0, invasion[field]!)
              : 0;
        }
        if (invasion.landedYear !== undefined && !Number.isFinite(invasion.landedYear))
          delete invasion.landedYear;
        for (const r of RESOURCES)
          invasion.supplies[r] = Number.isFinite(invasion.supplies[r])
            ? Math.max(0, invasion.supplies[r])
            : 0;
      }
    }
    if (!Array.isArray(star.receipts)) star.receipts = [];
    if (star.fleetHonors !== undefined) {
      if (Array.isArray(star.fleetHonors))
        star.fleetHonors = sanitizedStringArray(star.fleetHonors);
      else delete star.fleetHonors;
    }
    if (
      star.fleetVeterancy !== undefined &&
      (!isFiniteNumber(star.fleetVeterancy) || star.fleetVeterancy < 0)
    )
      delete star.fleetVeterancy;
    if (star.occupation !== undefined) {
      const occ = star.occupation as unknown as Record<string, unknown> | null;
      const validFactionId = (value: unknown): value is number =>
        isIntegerNumber(value) && value >= 0 && value < sim.factions.length;
      if (
        !occ ||
        typeof occ !== "object" ||
        Array.isArray(occ) ||
        !validFactionId(occ.by) ||
        !isFiniteNumber(occ.since) ||
        (occ.policy !== "harsh" && occ.policy !== "lenient") ||
        (occ.formerOwner !== undefined && !validFactionId(occ.formerOwner))
      )
        delete star.occupation;
      else {
        const clampPct = (value: unknown) =>
          isFiniteNumber(value) ? Math.min(100, Math.max(0, value)) : 0;
        star.occupation = {
          by: occ.by,
          since: occ.since,
          resistance: clampPct(occ.resistance),
          compliance: clampPct(occ.compliance),
          policy: occ.policy as "harsh" | "lenient",
          ...(occ.formerOwner !== undefined && {
            formerOwner: occ.formerOwner as number,
          }),
        };
      }
    }
    for (const f of star.facilities) {
      if (
        !Number.isInteger(f.worldIndex) ||
        f.worldIndex < 0 ||
        f.worldIndex >= star.worlds.length
      )
        f.worldIndex = preferredWorld(star, f.kind);
      if (!f.location) f.location = f.kind === "port" ? "orbit" : "surface";
    }
    for (const h of star.haulers) {
      const route = getHaulerRoute(star, h);
      h.originWorld = route.originWorld;
      h.destinationWorld = route.destinationWorld;
      const from = star.facilities.find((f) => f.id === h.origin),
        to = star.facilities.find((f) => f.id === h.destination);
      h.mode ??=
        h.originWorld !== h.destinationWorld
          ? "interplanetary"
          : from?.location !== to?.location
            ? "ascent"
            : "ground";
      h.name ??= `${h.mode === "interplanetary" ? "System cutter" : h.mode === "ascent" ? "Orbital shuttle" : "Surface convoy"} ${h.id.replace("hauler-", "")}`;
      h.departureYear ??= sim.year - h.progress * h.totalYears;
      h.arrivalYear ??= h.departureYear + h.totalYears;
      h.originPhase ??= worldPhase(
        star.worlds[h.originWorld] || star.worlds[0],
        h.departureYear,
      );
      h.destinationPhase ??= worldPhase(
        star.worlds[h.destinationWorld] || star.worlds[0],
        h.arrivalYear,
      );
    }
    syncWorlds(star);
  }
  for (const ship of sim.ships) {
    ship.humanShare ??= 1;
    // Expand compact chain-save hyperlane routes (hop ids + one uniform hop
    // duration) back into full RouteHop objects before route sanitization.
    {
      const compactRoute = ship.route as unknown as
        | {
            hopIds?: unknown;
            hopYears?: unknown;
            hops?: unknown;
          }
        | undefined;
      if (compactRoute && Array.isArray(compactRoute.hopIds)) {
        const ids = compactRoute.hopIds;
        const hopYears = compactRoute.hopYears;
        if (
          !Array.isArray(compactRoute.hops) &&
          ids.length >= 2 &&
          ids.every((id) => typeof id === "string") &&
          typeof hopYears === "number" &&
          Number.isFinite(hopYears) &&
          hopYears > 0
        ) {
          const hops: RouteHop[] = [];
          for (let i = 1; i < ids.length; i++)
            hops.push({
              from: ids[i - 1] as string,
              to: ids[i] as string,
              years: hopYears,
            });
          compactRoute.hops = hops;
        }
        delete compactRoute.hopIds;
        delete compactRoute.hopYears;
      }
    }
    const origin = sim.stars.find((s) => s.id === ship.origin),
      destination = sim.stars.find((s) => s.id === ship.destination);
    if (!origin || !destination) return null;
    const fields = routeFields(
      sim,
      origin,
      destination,
      ship.departureYear ?? sim.year - ship.progress * ship.totalYears,
      ship.totalYears,
    );
    ship.originWorld ??= fields.originWorld;
    ship.destinationWorld ??= fields.destinationWorld;
    ship.departureYear ??= fields.departureYear;
    ship.arrivalYear ??= fields.arrivalYear;
    ship.route ??= fields.route;
    // Hyperlane travel fields are sanitized only for ships that actually
    // carry a hop route. Legacy direct-crossing ships keep their exact shape
    // without fuel fields.
    const rawHops = ship.route?.hops as unknown;
    if (Array.isArray(rawHops) && rawHops.length > 0) {
      const cleanedHops: RouteHop[] = [];
      for (const rawHop of rawHops) {
        const hop = rawHop as Partial<RouteHop> | null | undefined;
        if (
          hop &&
          typeof hop === "object" &&
          typeof hop.from === "string" &&
          hop.from.length > 0 &&
          typeof hop.to === "string" &&
          hop.to.length > 0 &&
          typeof hop.years === "number" &&
          Number.isFinite(hop.years) &&
          hop.years > 0
        )
          cleanedHops.push({ from: hop.from, to: hop.to, years: hop.years });
      }
      if (cleanedHops.length > 0) {
        ship.route!.hops = cleanedHops;
        const kindCapacity = fuelCapacityForKind(ship.kind);
        let capacity = kindCapacity;
        if (ship.fuelCapacity !== undefined) {
          if (Number.isFinite(ship.fuelCapacity)) {
            capacity = Math.max(
              0,
              Math.min(kindCapacity, ship.fuelCapacity),
            );
          }
          if (ship.fuelCapacity !== capacity) ship.fuelCapacity = capacity;
        } else {
          ship.fuelCapacity = capacity;
        }
        if (ship.fuel === undefined || !Number.isFinite(ship.fuel)) {
          ship.fuel = capacity;
        } else {
          const clampedFuel = Math.max(0, Math.min(capacity, ship.fuel));
          if (clampedFuel !== ship.fuel) ship.fuel = clampedFuel;
        }
        if (
          ship.waitingForFuel !== undefined &&
          typeof ship.waitingForFuel !== "boolean"
        )
          ship.waitingForFuel = false;
      } else {
        delete ship.route!.hops;
        delete ship.fuel;
        delete ship.fuelCapacity;
        delete ship.waitingForFuel;
      }
    } else if (ship.route && "hops" in ship.route) {
      delete ship.route.hops;
      delete ship.fuel;
      delete ship.fuelCapacity;
      delete ship.waitingForFuel;
    }
    if (ship.kind === "troopTransport" || ship.troops !== undefined) {
      const aboard = Number.isFinite(ship.population)
        ? Math.max(0, ship.population)
        : 0;
      ship.troops = Number.isFinite(ship.troops)
        ? Math.min(aboard, Math.max(0, ship.troops!))
        : 0;
    }
    if (
      (ship.kind === "warship" || ship.kind === "troopTransport") &&
      !ship.militaryOrder
    )
      ship.militaryOrder = destination.owner >= 0 && destination.owner !== ship.owner
        ? { kind: "deliberate", targetFactionId: destination.owner }
        : { kind: "returning" };
  }
  if (version < 4 || !Array.isArray(sim.relations))
    sim.relations = initialRelations(sim.factions, sim.year);
  sim.troopsLost = Number.isFinite(sim.troopsLost)
    ? Math.max(0, sim.troopsLost)
    : 0;
  // Barren-mantle counter: older saves gain it as zero — never invented ore.
  sim.barrenOreExtracted = Number.isFinite(sim.barrenOreExtracted)
    ? Math.max(0, sim.barrenOreExtracted)
    : 0;
  sim.civilianWarDeaths = Number.isFinite(sim.civilianWarDeaths)
    ? Math.max(0, sim.civilianWarDeaths)
    : 0;
  if (Array.isArray(sim.relations)) {
    for (const relation of sim.relations) {
      relation.grievance = Number.isFinite(relation.grievance)
        ? Math.max(0, relation.grievance)
        : 0;
      relation.stalemateReviews = Number.isFinite(relation.stalemateReviews)
        ? Math.max(0, relation.stalemateReviews)
        : 0;
      // Stalemate tracking (Galaxy-depth Task 2): old saves gain safe defaults
      // — battles sanitized to a finite count, quietReviews floored at 0, and
      // the battle snapshot clamped into [0, battles] (absent means "now").
      const battlesNow = Number.isFinite(relation.battles) ? Math.max(0, relation.battles) : 0;
      relation.battles = battlesNow;
      relation.quietReviews = Number.isFinite(relation.quietReviews)
        ? Math.max(0, relation.quietReviews)
        : 0;
      const battlesAtReviewRaw =
        typeof relation.battlesAtReview === "number" && Number.isFinite(relation.battlesAtReview)
          ? relation.battlesAtReview
          : battlesNow;
      relation.battlesAtReview = Math.min(battlesNow, Math.max(0, battlesAtReviewRaw));
      // Stripped browser saves (persistence.saveGame) store relation events as
      // ids, since the events array itself is saved in full. Restore the very
      // same event objects from sim.events; an id whose event aged out of the
      // 120-event window simply leaves the field absent (undefined). The id
      // fields are always consumed here so a restored relation is identical
      // in shape to a full-fidelity one and round-trips unchanged. Old saves
      // carry embedded objects and no ids, so they pass through untouched.
      if (relation.latestId !== undefined || relation.lastChangeId !== undefined) {
        if (relation.latestId !== undefined) {
          const latest = sim.events.find((event) => event.id === relation.latestId);
          if (latest) relation.latest = latest;
          else delete relation.latest;
        }
        if (relation.lastChangeId !== undefined) {
          const lastChange = sim.events.find(
            (event) => event.id === relation.lastChangeId,
          );
          if (lastChange) relation.lastChange = lastChange;
          else delete relation.lastChange;
        }
        delete relation.latestId;
        delete relation.lastChangeId;
      }
    }
  }
  // A stale (past) review date clamps up to now; a future one is preserved.
  sim.nextWarReview = Number.isFinite(sim.nextWarReview)
    ? Math.max(sim.year, sim.nextWarReview)
    : sim.year + WAR_REVIEW_INTERVAL_YEARS;
  sim.version = SIMULATION_VERSION;
  sim.techs = technologies();
  return sim;
}
export function loadSimulation(raw: string): Simulation | null {
  try {
    return migrateSimulation(JSON.parse(raw));
  } catch {
    return null;
  }
}
/**
 * Callback bundle handed to fun-pass module hooks. Methods reference the
 * existing internal simulation primitives so modules never need runtime
 * imports from sim.ts (avoiding cycles and keeping the rng stream explicit).
 */
const moduleApi: SimApi = {
  log(sim, type, message, starId, phenomenon) {
    return log(sim, type, message, starId, phenomenon);
  },
  changeRelation(sim, relation, status, message, starId) {
    changeRelation(sim, relation, status, message, starId);
  },
  ports(sim) {
    return portsByFaction(sim);
  },
  relationFor(sim, a, b) {
    return relationFor(sim, a, b);
  },
  foundFaction(sim, star, options = {}) {
    return foundCivilization(
      sim,
      star,
      options.parent,
      options.kind === "crisis" || options.kind === "seed",
      options,
    );
  },
  rnd(sim) {
    return rnd(sim);
  },
};
