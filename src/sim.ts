/** Long-horizon galaxy simulation. All material moves through explicit inventories. */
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
import {
  getWorlds,
  getFacilityWorld,
  getHaulerRoute,
  preferredWorld,
  syncWorlds,
  worldPhase,
  makeOrbitEndpoint,
} from "./worlds";
import type { World, InterstellarRoute, TransportMode } from "./worlds";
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
export type FacilityKind = "mine" | "refinery" | "farm" | "port" | "lab";
export type ShipKind = "freighter" | "colony" | "warship";
export type EventType =
  | "logistics"
  | "colony"
  | "conflict"
  | "research"
  | "god"
  | "system";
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
  stocks: Cargo;
  facilities: Facility[];
  haulers: Hauler[];
  richness: number;
  habitability: number;
  defense: number;
  destroyed: boolean;
  worlds: World[];
  receipts: CargoReceipt[];
}
export interface Faction {
  id: number;
  name: string;
  color: string;
  description: string;
  home: string;
  disposition: string;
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
  health: number;
  originWorld: number;
  destinationWorld: number;
  departureYear: number;
  arrivalYear: number;
  route: InterstellarRoute;
}
export interface SimEvent {
  id: number;
  year: number;
  type: EventType;
  message: string;
  starId?: string;
  phenomenon?: "nova" | "settlement" | "engagement" | "enrichment";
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
export interface Simulation {
  version: 3;
  seed: number;
  rng: number;
  year: number;
  stars: Star[];
  factions: Faction[];
  ships: Ship[];
  events: SimEvent[];
  techs: Tech[];
  research: { active: string | null; progress: number; completed: string[] };
  ledger: { initial: Cargo; produced: Cargo; consumed: Cargo };
  conflicts: number;
  nextId: number;
  remainder: number;
  nextAutonomy: number;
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
  if (owner !== 0) return 0.23;
  return sim.techs.reduce(
    (speed, tech) => tech.cruiseSpeed && sim.research.completed.includes(tech.id)
      ? Math.max(speed, tech.cruiseSpeed)
      : speed,
    0.2,
  );
}
export function travelYears(
  sim: Simulation,
  origin: Star,
  destination: Star,
  owner = origin.owner,
): number {
  return Math.max(2, distanceLY(origin, destination) / shipSpeed(sim, owner));
}
export function getInventory(star: Star): Cargo {
  const c = emptyCargo();
  for (const f of star.facilities)
    for (const r of RESOURCES) c[r] += f.inventory[r];
  return c;
}
export function materialTotals(sim: Simulation): Cargo {
  const c = emptyCargo();
  const add = (v: Cargo) =>
    RESOURCES.forEach((r) => {
      c[r] += v[r];
    });
  for (const star of sim.stars) {
    star.facilities.forEach((f) => add(f.inventory));
    star.haulers.forEach((h) => add(h.cargo));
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
function log(
  sim: Simulation,
  type: EventType,
  message: string,
  starId?: string,
  phenomenon?: SimEvent["phenomenon"],
) {
  sim.events.unshift({
    id: sim.nextId++,
    year: sim.year,
    type,
    message,
    ...(starId && { starId }),
    ...(phenomenon && { phenomenon }),
  });
  if (sim.events.length > 120) sim.events.length = 120;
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
    },
  };
}
export function getShipRemainingDistance(sim: Simulation, ship: Ship): number {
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
    defense: 0,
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

export function createSimulation(seed = 7): Simulation {
  const sim: Simulation = {
    version: 3,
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
          "The first diaspora. Patient, industrial, and bound to their homeworld.",
        home: "sol",
        disposition: "Expansionist",
      },
      {
        id: 1,
        name: "Ashen Directorate",
        color: "#cf9b65",
        description:
          "A militarized frontier society, forged in the foundries of Arcturus.",
        home: "arcturus",
        disposition: "Militarist",
      },
      {
        id: 2,
        name: "Veyran Collective",
        color: "#a09ac8",
        description:
          "Independent habitats united by science and shared memory.",
        home: "vega",
        disposition: "Scientific",
      },
      {
        id: 3,
        name: "Verdant Assembly",
        color: "#99ac77",
        description:
          "Ecological engineers seeking to seed life among the stars.",
        home: "tau-ceti",
        disposition: "Cooperative",
      },
    ],
    ships: [],
    events: [],
    techs: technologies(),
    research: { active: null, progress: 0, completed: [] },
    ledger: {
      initial: emptyCargo(),
      produced: emptyCargo(),
      consumed: emptyCargo(),
    },
    conflicts: 0,
    nextId: 1,
    remainder: 0,
    nextAutonomy: 2212,
  };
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
    const homeIdx = i < 4 ? i : i < 24 ? (i - 4) % 4 : -1;
    const id = i < 4 ? ["sol", "arcturus", "vega", "tau-ceti"][i] : `star-${i}`;
    const owned = homeIdx >= 0;
    const developed = i < 4;
    const star: Star = {
      id,
      name: names[i],
      ...initialLocation(seed, i),
      owner: homeIdx,
      type:
        i === 0
          ? stellarTypes[0]
          : stellarTypes[Math.floor(rnd(sim) * stellarTypes.length)],
      planets: i === 0 ? 8 : 1 + Math.floor(rnd(sim) * 9),
      population: owned
        ? i === 0
          ? 8400
          : developed
            ? 1500 + rnd(sim) * 2400
            : 40 + rnd(sim) * 420
        : 0,
      stocks: emptyCargo(),
      facilities: owned ? facilities(id, developed) : [],
      haulers: [],
      richness: 0.65 + rnd(sim) * 1.2,
      habitability: i === 0 ? 0.96 : 0.12 + rnd(sim) * 0.85,
      defense: owned ? (developed ? 125 : 35) : 0,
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
  // The first view is an inhabited galaxy, with cargo already physically aboard vessels.
  for (let f = 0; f < 4; f++) {
    const owned = sim.stars.filter((s) => s.owner === f);
    dispatchShip(sim, owned[0].id, owned[1].id, "freighter");
    dispatchShip(sim, owned[2].id, owned[0].id, "freighter");
  }
  sim.ships.forEach((ship, i) => {
    ship.progress = 0.12 + (i % 4) * 0.17;
    const origin = sim.stars.find((s) => s.id === ship.origin)!,
      destination = sim.stars.find((s) => s.id === ship.destination)!;
    Object.assign(
      ship,
      routeFields(
        sim,
        origin,
        destination,
        sim.year - ship.progress * ship.totalYears,
        ship.totalYears,
      ),
    );
  });
  // Existing inhabited systems already have finite loads in their local freight network.
  for (const star of sim.stars.filter((s) => s.owner >= 0)) {
    const byKind = (kind: FacilityKind) =>
      star.facilities.find((f) => f.kind === kind)!;
    startHauler(sim, star, byKind("mine"), byKind("refinery"), ["ore"], 180);
    startHauler(sim, star, byKind("refinery"), byKind("port"), [
      "metal",
      "fuel",
    ]);
    startHauler(sim, star, byKind("farm"), byKind("port"), ["food"], 1800);
    star.haulers.forEach((h, i) => {
      h.progress = 0.18 + i * 0.19;
      h.departureYear = sim.year - h.progress * h.totalYears;
      h.arrivalYear = h.departureYear + h.totalYears;
      h.originPhase = worldPhase(star.worlds[h.originWorld], h.departureYear);
      h.destinationPhase = worldPhase(
        star.worlds[h.destinationWorld],
        h.arrivalYear,
      );
    });
    star.stocks = getInventory(star);
  }
  sim.events = [];
  log(
    sim,
    "system",
    "The Long Dawn begins. Four civilizations look toward the stars.",
  );
  log(
    sim,
    "research",
    "The Terran institute is online. Its local reserves can fund a foundational discovery.",
    "sol",
  );
  log(
    sim,
    "logistics",
    `${sim.ships[0].name} departed Sol on its first interstellar crossing.`,
    "sol",
  );
  sim.ledger = {
    initial: materialTotals(sim),
    produced: emptyCargo(),
    consumed: emptyCargo(),
  };
  return sim;
}
export function dispatchShip(
  sim: Simulation,
  originId: string,
  destinationId: string,
  kind: ShipKind = "freighter",
): ActionResult {
  const origin = sim.stars.find((s) => s.id === originId),
    destination = sim.stars.find((s) => s.id === destinationId);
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
  if (kind === "freighter" && destination.owner !== origin.owner)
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
  const port = origin.facilities.find((f) => f.kind === "port");
  if (!port)
    return { ok: false, message: "This system has no orbital terminal." };
  const requirements: Cargo =
    kind === "colony"
      ? cargo({ metal: 220, fuel: 100, food: 140 })
      : kind === "warship"
        ? cargo({ metal: 190, fuel: 90 })
        : cargo({ metal: 100, fuel: 45, food: 50 });
  const passengers =
    kind === "colony"
      ? sim.research.completed.includes("generation-ships") &&
        origin.owner === 0
        ? 0.8
        : 0.2
      : 0.0004;
  if (origin.population < passengers + 0.01)
    return {
      ok: false,
      message: `${origin.name} has too few residents to crew this vessel while sustaining its settlement.`,
    };
  for (const r of RESOURCES)
    if (port.inventory[r] + 1e-9 < requirements[r])
      return {
        ok: false,
        message: `${origin.name} orbital terminal needs ${Math.ceil(requirements[r] - port.inventory[r])} more ${resourceLabels[r].toLowerCase()}. Surface material must arrive by hauler.`,
      };
  const load = emptyCargo();
  for (const r of RESOURCES) {
    port.inventory[r] -= requirements[r];
    load[r] = requirements[r];
  }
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
  const totalYears = travelYears(sim, origin, destination);
  const ship: Ship = {
    id: `ship-${id}`,
    name: `${origin.owner === 0 ? "TSS" : origin.owner === 1 ? "ADS" : origin.owner === 2 ? "VCS" : "VAS"} ${names[id % names.length]}`,
    origin: origin.id,
    destination: destination.id,
    owner: origin.owner,
    kind,
    cargo: load,
    progress: 0,
    totalYears,
    population: passengers,
    health: 100,
    ...routeFields(
      sim,
      origin,
      destination,
      sim.year,
      totalYears,
    ),
  };
  origin.population -= ship.population;
  syncWorlds(origin);
  sim.ships.push(ship);
  origin.stocks = getInventory(origin);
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
export function nextPropulsionTech(sim: Simulation): Tech | undefined {
  return sim.techs.find(
    (tech) => tech.cruiseSpeed && !sim.research.completed.includes(tech.id),
  );
}
export function researchAvailability(sim: Simulation, tech: Tech): { lab: Facility } | { message: string } {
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
  const sol = sim.stars.find((s) => s.id === "sol"),
    lab = sol?.facilities.find((f) => f.kind === "lab");
  if (!lab || sol?.owner !== 0 || sol.destroyed)
    return {
      message: "The Terran research institute at Sol is unavailable.",
    };
  for (const r of RESOURCES)
    if (lab.inventory[r] + 1e-9 < tech.cost[r])
      return {
        message: `Sol research institute needs ${Math.ceil(tech.cost[r] - lab.inventory[r])} more ${resourceLabels[r].toLowerCase()}. Haulers must deliver supplies from the orbital terminal.`,
      };
  return { lab };
}
export function queueResearch(sim: Simulation, techId: string): ActionResult {
  const tech = sim.techs.find((t) => t.id === techId);
  if (!tech) return { ok: false, message: "Unknown research project." };
  const availability = researchAvailability(sim, tech);
  if ("message" in availability) return { ok: false, message: availability.message };
  const { lab } = availability;
  for (const r of RESOURCES) consume(sim, lab.inventory, r, tech.cost[r]);
  sim.research.active = tech.id;
  sim.research.progress = 0;
  log(
    sim,
    "research",
    `${tech.name} research initiated. Expected program duration: ${tech.duration} years.`,
    "sol",
  );
  return {
    ok: true,
    message: `Research begun: ${tech.name}. ${tech.duration} years of work ahead.`,
  };
}
function startHauler(
  sim: Simulation,
  star: Star,
  from: Facility,
  to: Facility,
  resources: Resource[],
  target: number | Partial<Cargo> = Infinity,
) {
  if (star.haulers.some((h) => h.origin === from.id && h.destination === to.id))
    return;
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
    (star.owner === 0 && sim.research.completed.includes("autonomous-haulers")
      ? 2
      : 1);
  const ceiling = (r: Resource) =>
    typeof target === "number" ? target : (target[r] ?? Infinity);
  const eligible = resources.filter(
    (r) => from.inventory[r] > 0.001 && to.inventory[r] < ceiling(r),
  );
  // Share the manifest between requested resources so food and fuel cannot be
  // starved indefinitely by a long-running alloy delivery.
  for (let i = 0; i < eligible.length; i++) {
    const r = eligible[i];
    const needed = Math.max(0, ceiling(r) - to.inventory[r]);
    const amount = Math.min(
      from.inventory[r],
      capacity / (eligible.length - i),
      needed,
    );
    load[r] = amount;
    from.inventory[r] -= amount;
    capacity -= amount;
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
      ? sim.research.completed.includes("fusion-torch")
        ? 1.8
        : sim.research.completed.includes("ion-drives")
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
function researchLabTarget(sim: Simulation) {
  const candidates = sim.techs.filter(
    (t) =>
      !sim.research.completed.includes(t.id) &&
      t.prerequisites.every((p) => sim.research.completed.includes(p)),
  );
  return {
    metal: Math.max(120, ...candidates.map((t) => t.cost.metal * 1.15 + 20)),
    fuel: Math.max(60, ...candidates.map((t) => t.cost.fuel * 1.15 + 15)),
    food: 120,
  };
}
function simulateWorld(
  sim: Simulation,
  star: Star,
  dt: number,
  playerLabTarget: Partial<Cargo>,
) {
  if (star.owner < 0 || star.destroyed) return;
  const complete = (id: string) =>
    star.owner === 0 && sim.research.completed.includes(id);
  const boost = complete("dyson-swarms") ? 1.5 : 1;
  const mine = star.facilities.find((f) => f.kind === "mine")!,
    refinery = star.facilities.find((f) => f.kind === "refinery")!,
    farm = star.facilities.find((f) => f.kind === "farm")!,
    port = star.facilities.find((f) => f.kind === "port")!,
    lab = star.facilities.find((f) => f.kind === "lab")!;
  if (!mine || !refinery || !farm || !port || !lab) return;
  const ore = Math.min(
    mine.reserves || 0,
    mine.production *
      star.richness *
      dt *
      boost *
      (complete("deep-core") ? 1.6 : 1),
  );
  mine.reserves = (mine.reserves || 0) - ore;
  produce(sim, mine.inventory, "ore", ore);
  const refined = consume(
    sim,
    refinery.inventory,
    "ore",
    refinery.production * dt * boost,
  );
  produce(
    sim,
    refinery.inventory,
    "metal",
    refined *
      0.45 *
      (complete("stellar-forges")
        ? 3
        : complete("orbital-foundries")
          ? 1.5
          : 1),
  );
  produce(
    sim,
    refinery.inventory,
    "fuel",
    refined * 0.19 * (complete("helium-breeding") ? 2 : 1),
  );
  produce(
    sim,
    farm.inventory,
    "food",
    farm.production *
      star.habitability *
      dt *
      boost *
      (complete("synthetic-biology") ? 2 : 1),
  );
  const foodNeeded =
    (1.2 + star.population * 0.00025) *
    dt *
    (complete("closed-cycle") ? 0.7 : 1);
  const ate = consume(sim, farm.inventory, "food", foodNeeded);
  const adequate = ate + 1e-8 >= foodNeeded;
  star.population *= Math.exp(
    (adequate ? 0.0007 : -0.006) * dt * (complete("posthuman") ? 2 : 1),
  );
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
    work * (complete("distributed-minds") ? 2 : 1),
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
  star.haulers = star.haulers.filter((h) => h.progress < 1);
  startHauler(sim, star, mine, refinery, ["ore"], 180);
  startHauler(sim, star, refinery, port, ["metal", "fuel"]);
  // Fuel would otherwise be crowded out by alloy. A distinct manifest keeps both moving.
  const labTarget = star.owner === 0 ? playerLabTarget : defaultLabTarget;
  startHauler(sim, star, refinery, lab, ["fuel"], labTarget);
  startHauler(sim, star, farm, port, ["food"], 1800);
  startHauler(sim, star, port, lab, ["metal", "fuel", "food"], labTarget);
  star.defense = Math.min(
    complete("relativistic-weapons")
      ? 350
      : complete("railgun-batteries")
        ? 200
        : 125,
    star.defense + dt * 0.03,
  );
  star.stocks = getInventory(star);
}
export type CrossingOutcome = "arrived" | "lost";

function arrive(sim: Simulation, ship: Ship): CrossingOutcome | "return" {
  const target = sim.stars.find((s) => s.id === ship.destination)!;
  if (target.destroyed) {
    for (const r of RESOURCES) sim.ledger.consumed[r] += ship.cargo[r];
    log(
      sim,
      "conflict",
      `${ship.name} was lost in the remnants of ${target.name}.`,
      target.id,
    );
    return "lost";
  }
  if (ship.kind === "warship" && target.owner !== ship.owner) {
    sim.conflicts++;
    const strength =
      ship.health *
      (ship.owner === 0 && sim.research.completed.includes("kinetic-fleets")
        ? 2.2
        : 1.25) *
      (0.85 + rnd(sim) * 0.5);
    if (strength > target.defense) {
      const old = target.owner;
      target.owner = ship.owner;
      target.defense = strength * 0.28;
      target.population *= 0.98;
      log(
        sim,
        "conflict",
        `${sim.factions[ship.owner].name} captured ${target.name} from ${sim.factions[old]?.name || "local defenders"}.`,
        target.id,
        "engagement",
      );
    } else {
      target.defense = Math.max(10, target.defense - strength * 0.45);
      log(
        sim,
        "conflict",
        `${ship.name} was destroyed in the battle of ${target.name}. The defenders held.`,
        target.id,
        "engagement",
      );
      for (const r of RESOURCES) sim.ledger.consumed[r] += ship.cargo[r];
      return "lost";
    }
  }
  let newlySettled = false;
  if (ship.kind === "colony" && target.owner < 0) {
    target.owner = ship.owner;
    target.population = ship.population;
    target.facilities = facilities(target.id, false);
    placeFacilities(target);
    for (const f of target.facilities) f.inventory = emptyCargo();
    target.defense = 15;
    newlySettled = true;
    log(
      sim,
      "colony",
      `${sim.factions[ship.owner].name} established its first settlement in ${target.name} after ${Math.ceil(ship.totalYears)} years in transit.`,
      target.id,
      "settlement",
    );
  } else if (ship.kind === "colony" && target.owner !== ship.owner) {
    const destination = sim.stars.find((s) => s.id === ship.origin);
    if (
      destination &&
      destination.owner === ship.owner &&
      !destination.destroyed
    ) {
      ship.destination = ship.origin;
      ship.origin = target.id;
      ship.progress = 0;
      ship.totalYears = travelYears(sim, target, destination, ship.owner);
      Object.assign(
        ship,
        routeFields(sim, target, destination, sim.year, ship.totalYears),
      );
      log(
        sim,
        "logistics",
        `${ship.name} found ${target.name} already claimed and is returning home.`,
        target.id,
      );
      return "return";
    }
  }
  const port = target.facilities.find((f) => f.kind === "port");
  if (port) {
    for (const r of RESOURCES) port.inventory[r] += ship.cargo[r];
    receipt(target, {
      id: `receipt-${ship.id}`,
      year: sim.year,
      carrierId: ship.id,
      carrierName: ship.name,
      origin: ship.origin,
      destination: port.id,
      originWorld: ship.originWorld,
      destinationWorld: getFacilityWorld(target, port),
      cargo: { ...ship.cargo },
      mode: "interstellar",
    });
    if (!newlySettled) target.population += ship.population;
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
  for (const r of RESOURCES) sim.ledger.consumed[r] += ship.cargo[r];
  return "lost";
}
function autonomy(sim: Simulation) {
  for (const faction of sim.factions) {
    const owned = sim.stars.filter(
      (s) => s.owner === faction.id && !s.destroyed,
    );
    if (!owned.length) continue;
    const free = sim.stars.filter((s) => s.owner < 0 && !s.destroyed);
    const origin = owned[Math.floor(rnd(sim) * owned.length)];
    if (
      free.length &&
      rnd(sim) < 0.65 &&
      sim.ships.filter((s) => s.owner === faction.id && s.kind === "colony")
        .length < 4
    ) {
      const target = free
        .filter(
          (t) =>
            !sim.ships.some(
              (s) => s.kind === "colony" && s.destination === t.id,
            ),
        )
        .sort((a, b) => distanceLY(origin, a) - distanceLY(origin, b))[0];
      if (target) dispatchShip(sim, origin.id, target.id, "colony");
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
    if (
      rnd(sim) < (faction.id === 1 ? 0.55 : 0.18) &&
      sim.ships.filter((s) => s.owner === faction.id && s.kind === "warship")
        .length < 2
    ) {
      const target = sim.stars
        .filter((s) => s.owner >= 0 && s.owner !== faction.id && !s.destroyed)
        .sort((a, b) => distanceLY(origin, a) - distanceLY(origin, b))[0];
      if (target) dispatchShip(sim, origin.id, target.id, "warship");
    }
  }
}
interface TickOptions {
  autoPropulsion?: boolean;
  onCrossingEnd?: (ship: Ship, outcome: CrossingOutcome) => void;
}

export function tick(sim: Simulation, years: number, { autoPropulsion = false, onCrossingEnd }: TickOptions = {}): void {
  if (!Number.isFinite(years) || years <= 0) return;
  sim.remainder += Math.min(years, 5000);
  const dt = 0.1;
  if (sim.remainder + 1e-9 < dt) return;
  let labTarget = researchLabTarget(sim);
  let inhabited = sim.stars.filter((s) => s.owner >= 0 && !s.destroyed);
  // Fixed simulation steps make pause, time acceleration and save restoration deterministic.
  while (sim.remainder + 1e-9 >= dt) {
    sim.remainder -= dt;
    sim.year = Math.round((sim.year + dt) * 10) / 10;
    for (const star of inhabited) simulateWorld(sim, star, dt, labTarget);
    const completed: Ship[] = [];
    for (const ship of sim.ships) {
      ship.progress += dt / ship.totalYears;
      if (ship.progress >= 1) completed.push(ship);
    }
    for (const ship of completed) {
      const result = arrive(sim, ship);
      if (result === "return") continue;
      sim.ships = sim.ships.filter((s) => s !== ship);
      onCrossingEnd?.(ship, result);
    }
    if (completed.some((ship) => ship.kind === "colony"))
      inhabited = sim.stars.filter((s) => s.owner >= 0 && !s.destroyed);
    if (sim.research.active) {
      const tech = sim.techs.find((t) => t.id === sim.research.active)!;
      sim.research.progress += dt / tech.duration;
      if (sim.research.progress >= 1 - 1e-9) {
        sim.research.completed.push(tech.id);
        sim.research.active = null;
        sim.research.progress = 0;
        labTarget = researchLabTarget(sim);
        log(
          sim,
          "research",
          `${tech.name} completed. A new chapter begins for the Terran Union.`,
          "sol",
        );
      }
    }
    if (autoPropulsion && !sim.research.active) {
      const next = nextPropulsionTech(sim);
      if (next) queueResearch(sim, next.id);
    }
    if (sim.year + 1e-8 >= sim.nextAutonomy) {
      autonomy(sim);
      sim.nextAutonomy += 12;
    }
  }
  if (Math.abs(sim.remainder) < 1e-8) sim.remainder = 0;
  for (const star of inhabited) syncWorlds(star);
}
export function intervene(
  sim: Simulation,
  starId: string,
  action: "seed" | "enrich" | "supernova",
): ActionResult {
  const star = sim.stars.find((s) => s.id === starId);
  if (!star) return { ok: false, message: "Select a star system first." };
  if (star.destroyed)
    return { ok: false, message: "Only the remnants of this system remain." };
  if (action === "seed") {
    if (star.owner >= 0)
      return { ok: false, message: "Life already flourishes in this system." };
    star.owner = 0;
    star.population = 12;
    star.facilities = facilities(star.id, false);
    placeFacilities(star);
    star.defense = 25;
    star.habitability = Math.max(0.75, star.habitability);
    for (const f of star.facilities)
      for (const r of RESOURCES) sim.ledger.produced[r] += f.inventory[r];
    log(
      sim,
      "god",
      `A spark of life: a Terran civilization awakens in ${star.name}.`,
      star.id,
      "settlement",
    );
  } else if (action === "enrich") {
    if (star.owner < 0) {
      star.richness = Math.min(8, star.richness + 1.5);
      star.habitability = Math.min(1, star.habitability + 0.25);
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
    star.facilities = [];
    star.haulers = [];
    star.owner = -1;
    star.population = 0;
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
      action === "seed"
        ? `Life seeded in ${star.name}.`
        : action === "enrich"
          ? `${star.name} enriched. The material remains on the surface.`
          : `${star.name} has become a supernova remnant.`,
  };
}
export function getStats(sim: Simulation): Stats {
  const total = materialTotals(sim);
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
  };
}
export function saveSimulation(sim: Simulation): string {
  return JSON.stringify(sim);
}
/** Assign geography to legacy stockpiles and routes without relocating or creating material. */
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
    !Array.isArray(sim.ships) ||
    !Array.isArray(sim.techs) ||
    !sim.research ||
    !sim.ledger ||
    !Number.isFinite(sim.year) ||
    !Number.isFinite(sim.seed)
  )
    return null;
  if (sim.stars.length === LEGACY_SYSTEM_COUNT && sim.version !== 3) {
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
  for (const star of sim.stars) {
    if (!Array.isArray(star.facilities) || !Array.isArray(star.haulers))
      return null;
    getWorlds(sim, star);
    if (!Array.isArray(star.receipts)) star.receipts = [];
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
  }
  sim.version = 3;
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
