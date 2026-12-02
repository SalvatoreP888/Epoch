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
import type { AtlasFrame } from "./types";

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

export function drawSurveySystems(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
) {
  const { w, h, project, scale } = frame;
  const widthLY = (w / scale) * LIGHT_YEARS_PER_UNIT;
  if (widthLY > 16000 || frame.galaxyAlpha < 0.15) return;
  const data = catalog(frame.sim.seed);
  const origin = project(0, 0);
  const sy = project(0, 1).y - origin.y;
  const x1 = Math.floor((-origin.x - 8) / scale / CELL);
  const x2 = Math.floor((w - origin.x + 8) / scale / CELL);
  const y1 = Math.floor((-origin.y - 8) / sy / CELL);
  const y2 = Math.floor((h - origin.y + 8) / sy / CELL);
  const active = new Set(frame.sim.stars.map((s) => s.id));
  const bright = frame.sim.stars
    .map((s) => project(s.x, s.y))
    .filter((p) => p.x > -12 && p.x < w + 12 && p.y > -12 && p.y < h + 12);
  const separation = widthLY > 2400 ? 20 : 14;
  const occupied = new Set<number>();
  const labels = new Set<number>();
  const alpha = Math.min(1, (16000 - widthLY) / 4800) * frame.galaxyAlpha;
  ctx.save();
  ctx.font = '9px "IBM Plex Mono", monospace';
  for (let cy = y1; cy <= y2; cy++)
    for (let cx = x1; cx <= x2; cx++) {
      const bin = data.cells.get(cellKey(cx, cy));
      if (!bin) continue;
      for (const i of bin) {
        const p = project(data.x[i], data.y[i]);
        if (p.x < 0 || p.x > w || p.y < 0 || p.y > h) continue;
        const id = `survey-${i}`;
        if (active.has(id)) continue;
        const cell =
          Math.floor(p.x / separation) + 8192 * Math.floor(p.y / separation);
        if (occupied.has(cell)) continue;
        occupied.add(cell);
        const close = widthLY < 320;
        const r = (close ? 1.6 : 0.95) + data.spectral[i] * 0.13;
        ctx.fillStyle = families[data.spectral[i]].color;
        ctx.globalAlpha = alpha * (close ? 0.16 : 0.1);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 3.1, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = alpha * (close ? 0.9 : 0.66);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, TAU);
        ctx.fill();
        if (bright.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 14)) continue;
        frame.targets.push({
          id,
          kind: "star",
          label: designation(i),
          x: p.x,
          y: p.y,
          r: close ? 10 : 7,
        });
        const labelCell = Math.floor(p.x / 122) + 8192 * Math.floor(p.y / 60);
        if (
          close &&
          labels.size < (w < 560 ? 3 : 6) &&
          !labels.has(labelCell) &&
          p.x < w - 68 &&
          p.y > 85 &&
          p.y < h - 67
        ) {
          labels.add(labelCell);
          ctx.fillStyle = "#aabac6";
          ctx.globalAlpha = alpha * 0.72;
          ctx.fillText(designation(i), p.x + 7, p.y - 5);
        }
      }
    }
  ctx.restore();
}
