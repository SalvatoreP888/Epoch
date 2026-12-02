/** Chart geometry shared by procedural matter and navigable star systems. */
export interface GalacticPoint {
  x: number;
  y: number;
}

export const LIGHT_YEARS_PER_UNIT = 50;
export const GALAXY_RADIUS = 1000;
export const GALAXY_DIAMETER_LY = 2 * GALAXY_RADIUS * LIGHT_YEARS_PER_UNIT;

/** A gently warped midplane shared by the chart and its diffuse stellar light. */
export function diskElevation(x: number, y: number) {
  const radius = Math.hypot(x, y) / GALAXY_RADIUS;
  const bend = Math.min(1.4, radius * radius);
  return bend * (19 * Math.sin(x * 0.0058) + 12 * Math.sin(y * 0.007));
}

const TAU = Math.PI * 2;

function randomSource(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeGeometry(seed: number) {
  const random = randomSource(seed ^ 0x727651d);
  const rotation = seed === 7 ? -0.32 : -0.24 + (random() - 0.5) * 0.52;
  return {
    seed,
    cos: Math.cos(rotation),
    sin: Math.sin(rotation),
    flatten: 0.73 + random() * 0.1,
    winding: random() < 0.38 ? -1 : 1,
    pitch: 1.64 + random() * 0.39,
    start: 0.12 + (random() - 0.5) * 0.65,
    branch: random() * TAU,
    phase: [random() * TAU, random() * TAU, random() * TAU],
  };
}

let geometry: ReturnType<typeof makeGeometry> | undefined;
export function morphology(seed: number) {
  if (!geometry || seed !== geometry.seed) geometry = makeGeometry(seed);
  return geometry;
}

export function diskPoint(
  shape: ReturnType<typeof makeGeometry>,
  x: number,
  y: number,
): GalacticPoint {
  const height = y * shape.flatten;
  return {
    x: x * shape.cos - height * shape.sin,
    y: x * shape.sin + height * shape.cos,
  };
}

/** Arm centre-lines in the same world coordinates as the simulated systems. */
export function diskArmPoint(
  seed: number,
  arm: number,
  t: number,
): GalacticPoint {
  const shape = morphology(seed);
  const phase = shape.phase[arm];
  const spur = arm === 2;
  const radius = (spur ? 287 : 65) + t * (spur ? 670 : arm === 0 ? 1035 : 973);
  const waviness =
    0.09 * Math.sin(t * 11 + phase) + 0.045 * Math.sin(t * 23 + phase * 0.7);
  const turn = shape.pitch * Math.log1p(6.7 * (spur ? 0.2 + t * 0.79 : t));
  const angle =
    shape.start +
    (spur ? 1.08 : arm * Math.PI) +
    shape.winding * (turn + waviness);
  return diskPoint(shape, radius * Math.cos(angle), radius * Math.sin(angle));
}

const homeRegions = [
  { id: "sol-neighborhood", name: "Orion Spur", arm: 0, t: 0.48 },
  { id: "arcturus-neighborhood", name: "Ashen Reach", arm: 1, t: 0.67 },
  { id: "vega-neighborhood", name: "Lyra Passage", arm: 0, t: 0.82 },
  { id: "tau-neighborhood", name: "Cetus Shoal", arm: 2, t: 0.32 },
] as const;

export function homeCenter(seed: number, factionId: number): GalacticPoint {
  const home = homeRegions[factionId] ?? homeRegions[0];
  return diskArmPoint(seed, home.arm, home.t);
}

export const PRIMARY_SYSTEM_COUNT = 160;
export const LEGACY_SYSTEM_COUNT = 96;
export const SURVEY_CAPACITY = 32768;

const armRegions = [
  { id: "perseus-arm", name: "Perseus Arm" },
  { id: "carina-arm", name: "Carina Arm" },
  { id: "cygnus-spur", name: "Cygnus Spur" },
] as const;

export interface GalacticLocation extends GalacticPoint {
  region: string;
  regionName: string;
}

/** Inhabited pockets are light-years apart internally, and kiloparsecs apart from one another. */
export function initialLocation(seed: number, index: number): GalacticLocation {
  const random = randomSource(
    (seed ^ 0x429c8f71) + Math.imul(index + 1, 1640531527),
  );
  if (index < 72) {
    // Remote frontier outposts share a neighborhood with the next civilization.
    const homeIndex = index >= 20 && index < 24 ? (index + 1) % 4 : index % 4;
    const home = homeRegions[homeIndex];
    const center = homeCenter(seed, homeIndex);
    const band = Math.floor(index / 4);
    let distance = 0;
    if (index >= 56) {
      distance = [52, 140, 550, 1900][band - 14] * (0.87 + random() * 0.26);
    } else if (index >= 4) {
      distance =
        (band === 1 ? 4.24 : 2.7 + band * 1.35) +
        (band === 1 ? 0 : random() * 2.4);
    }
    const rotation =
      randomSource(seed ^ Math.imul(homeIndex + 1, 71324997))() * TAU;
    const angle = rotation + band * 2.399963 + (random() - 0.5) * 0.45;
    return {
      x: center.x + (Math.cos(angle) * distance) / LIGHT_YEARS_PER_UNIT,
      y: center.y + (Math.sin(angle) * distance) / LIGHT_YEARS_PER_UNIT,
      region: home.id,
      regionName: home.name,
    };
  }

  // The outer catalog samples the stellar arms, including their gaps and outer rim.
  const surveyIndex = index - 72;
  const arm = surveyIndex % 7 === 6 ? 2 : surveyIndex % 2;
  const t = Math.min(
    1,
    0.035 + ((surveyIndex * 0.61803398875) % 1) * 0.99 + random() * 0.017,
  );
  const center = diskArmPoint(seed, arm, t);
  const tangent = diskArmPoint(seed, arm, t + 0.001);
  const dx = tangent.x - center.x;
  const dy = tangent.y - center.y;
  const length = Math.hypot(dx, dy) || 1;
  const offset = (random() + random() - 1) * (19 + 95 * t);
  return {
    x: center.x - (dy / length) * offset,
    y: center.y + (dx / length) * offset,
    region: armRegions[arm].id,
    regionName: armRegions[arm].name,
  };
}
