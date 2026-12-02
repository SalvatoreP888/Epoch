import {
  diskArmPoint,
  diskPoint,
  homeCenter,
  initialLocation,
  LIGHT_YEARS_PER_UNIT,
  morphology,
  SURVEY_CAPACITY,
} from "../galacticSpace";
import type { SurveySystem } from "../sim";

const CELL = 32;
const TAU = 2 * Math.PI;
const families = [
  { type: "M3 V red dwarf", color: "#e6a08c" },
  { type: "K4 V orange dwarf", color: "#e4b68c" },
  { type: "G5 V yellow dwarf", color: "#ecdbb4" },
  { type: "F2 V main sequence", color: "#d9e5ef" },
  { type: "A3 V white star", color: "#abc7e2" },
  { type: "B8 V blue star", color: "#92b7e9" },
] as const;
const armNames = ["Perseus Arm", "Carina Arm", "Cygnus Spur"];
const armRegions = ["perseus-arm", "carina-arm", "cygnus-spur"];

function randomFor(seed: number, key: number) {
  let state = (seed ^ Math.imul(key + 1, 0x9e3779b1)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
const cellKey = (x: number, y: number) => x + 512 * y;
const designation = (index: number) =>
  "EC-" + String(index + 1).padStart(5, "0");

function makeCatalog(seed: number) {
  const x = new Float64Array(SURVEY_CAPACITY);
  const y = new Float64Array(SURVEY_CAPACITY);
  const spectral = new Uint8Array(SURVEY_CAPACITY);
  const region = new Uint8Array(SURVEY_CAPACITY);
  const cells = new Map<number, number[]>();
  // Each association has both wide-field survey targets and nearby stellar companions.
  // Individual physical systems are instantiated only when opened or settled.
  for (let group = 0; group < SURVEY_CAPACITY / 8; group++) {
    const random = randomFor(seed, group);
    const arm = random() < 0.19 ? 2 : group % 2;
    let center = diskArmPoint(seed, arm, 0.035 + 0.95 * Math.sqrt(random()));
    let spread = (10 + 62 * random()) * (1 + 1.5 * random());
    let zone = arm + 4;
    if (group < 64) {
      zone = group % 4;
      center = homeCenter(seed, zone);
      spread = 0.3 * 1.49 ** Math.floor(group / 4);
    } else if (group % 6 === 0) {
      const angle = random() * TAU;
      const radius = Math.sqrt(random()) * 1020;
      center = diskPoint(
        morphology(seed),
        Math.cos(angle) * radius,
        Math.sin(angle) * radius,
      );
      spread = 6;
    }
    const cx = center.x + (random() + random() - 1) * spread;
    const cy = center.y + (random() + random() - 1) * spread * 0.78;
    for (let member = 0; member < 8; member++) {
      const i = group * 8 + member;
      const angle = random() * TAU;
      const separation = 0.035 + random() ** 2 * (member < 4 ? 0.33 : 3.6);
      x[i] = cx + separation * Math.cos(angle);
      y[i] = cy + separation * Math.sin(angle);
      spectral[i] = Math.min(5, Math.floor(6 * random() ** 1.9));
      region[i] = zone;
      const key = cellKey(Math.floor(x[i] / CELL), Math.floor(y[i] / CELL));
      const bin = cells.get(key);
      if (bin) bin.push(i);
      else cells.set(key, [i]);
    }
  }
  return { seed, x, y, region, spectral, cells };
}

let atlas: ReturnType<typeof makeCatalog> | undefined;
function catalog(seed: number) {
  if (!atlas || atlas.seed !== seed) atlas = makeCatalog(seed);
  return atlas;
}

export function lookupSurveySystem(
  seed: number,
  id: string,
): SurveySystem | undefined {
  const number = /^survey-(\d+)$/.exec(id);
  if (!number) return;
  const i = Number(number[1]);
  if (
    !Number.isSafeInteger(i) ||
    i < 0 ||
    i >= SURVEY_CAPACITY ||
    id !== `survey-${i}`
  )
    return;
  const data = catalog(seed);
  const random = randomFor(seed ^ 0x3d54f1, i);
  const zone = data.region[i];
  const home = zone < 4 ? initialLocation(seed, zone) : undefined;
  return {
    id,
    name: designation(i),
    x: data.x[i],
    y: data.y[i],
    type: families[data.spectral[i]].type,
    planets: 1 + Math.floor(random() * 10),
    richness: 0.3 + random() * 2.7,
    habitability: random() ** 1.4,
    region: home?.region ?? armRegions[zone - 4],
    regionName: home?.regionName ?? armNames[zone - 4],
  };
}

export function searchSurveySystems(
  seed: number,
  query: string,
  limit: number,
) {
  const match = /^(?:EC[\s-]*|(?=\d))(\d{0,5})$/i.exec(query.trim());
  const results: SurveySystem[] = [];
  if (!match || limit <= 0) return results;
  const digits = match[1];
  // An unpadded catalogue number is also an exact lookup.
  if (Number(digits) > 0) {
    const exact = lookupSurveySystem(seed, `survey-${Number(digits) - 1}`);
    if (exact) results.push(exact);
  }
  let index = Math.max(0, Number(digits.padEnd(5, "0")) - 1);
  while (index < SURVEY_CAPACITY && results.length < limit) {
    if (!designation(index).slice(3).startsWith(digits)) break;
    if (index !== Number(digits) - 1)
      results.push(lookupSurveySystem(seed, `survey-${index}`)!);
    index++;
  }
  return results;
}

export function* surveySourcesInView(
  seed: number,
  bounds: { left: number; right: number; top: number; bottom: number },
) {
  const data = catalog(seed);
  for (
    let cy = Math.floor(bounds.top / CELL);
    cy <= Math.floor(bounds.bottom / CELL);
    cy++
  )
    for (
      let cx = Math.floor(bounds.left / CELL);
      cx <= Math.floor(bounds.right / CELL);
      cx++
    )
      for (const index of data.cells.get(cellKey(cx, cy)) ?? []) {
        const x = data.x[index],
          y = data.y[index];
        if (
          x < bounds.left ||
          x > bounds.right ||
          y < bounds.top ||
          y > bounds.bottom
        )
          continue;
        yield surveySource(data, index);
      }
}

function surveySource(data: ReturnType<typeof catalog>, index: number) {
  return {
    index,
    id: "survey-" + index,
    name: designation(index),
    x: data.x[index],
    y: data.y[index],
    color: families[data.spectral[index]].color,
  };
}

export type SurveySource = ReturnType<typeof surveySource>;

export function* surveySources(seed: number) {
  const data = catalog(seed);
  for (let index = 0; index < SURVEY_CAPACITY; index++)
    yield surveySource(data, index);
}
