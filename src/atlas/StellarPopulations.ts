import { diskArmPoint, diskPoint, morphology } from "../galacticSpace";

const TAU = Math.PI * 2;

export function randomSource(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

type RGB = readonly [number, number, number];
export const pigments: RGB[] = [
  [237, 202, 154],
  [247, 221, 187],
  [232, 223, 209],
  [202, 221, 229],
  [143, 181, 212],
  [139, 165, 197],
  [208, 162, 152],
  [184, 205, 207],
];
const oldLight = [0, 0, 1, 1, 1, 2, 2, 3, 6];
const youngLight = [1, 2, 2, 3, 3, 4, 4, 5, 5, 7];
export const stellarCellSize = 85;
export const stellarCellKey = (x: number, y: number) => x + 128 * y;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface StellarField {
  seed: number;
  groups: Map<number, [number, number]>;
  /** Packed x, chart y, elevation, energy and pigment data. */
  stars: Float32Array;
}

export function buildStellarField(seed: number, quality = 1): StellarField {
  const rng = randomSource(seed ^ 0x7cb78119);
  const shape = morphology(seed);
  const cells = new Map<number, number[]>();
  const bell = () => (rng() + rng() + rng() - 1.5) * 2;
  const choose = (choices: number[]) =>
    choices[Math.floor(rng() * choices.length)];
  function add(
    x: number,
    y: number,
    tint: number,
    light: number,
    thickness = 0.45,
  ) {
    const depth = bell() * thickness;
    const elevation = 34 * Math.tanh(depth * 0.82);
    const px = x + depth * 2.6;
    const key = stellarCellKey(Math.floor(px / stellarCellSize), Math.floor(y / stellarCellSize));
    let cell = cells.get(key);
    if (!cell) {
      cell = [];
      cells.set(key, cell);
    }
    cell.push(px, y, elevation, light, tint);
  }
  // Old stellar populations occupy a broad ellipsoid, a mild bar and a tight nucleus.
  for (let i = 0; i < 37000 * quality; i++) {
    const a = rng() * TAU;
    const radius = Math.min(670, -Math.log(Math.max(1e-7, rng())) * 91);
    const p = diskPoint(
      shape,
      Math.cos(a) * radius,
      Math.sin(a) * radius * 0.82,
    );
    const old = choose(radius < 165 ? oldLight : youngLight);
    add(
      p.x,
      p.y,
      old,
      0.22 + 0.79 * rng() ** 2,
      Math.min(1.5, radius / 140 + 0.12),
    );
  }
  for (let i = 0; i < 9600 * quality; i++) {
    const p = diskPoint(shape, bell() * 113, bell() * 35);
    add(p.x, p.y, choose(oldLight), 0.32 + rng() * 0.69, 0.44);
  }
  // The thin old disk forms a sparse field between the high-density ridges.
  for (let i = 0; i < 73000 * quality; i++) {
    const a = rng() * TAU;
    const distance = -Math.log(Math.max(0.00001, rng() * rng())) * 168;
    const p = diskPoint(shape, Math.cos(a) * distance, Math.sin(a) * distance);
    add(p.x, p.y, choose(oldLight), 0.21 + rng() ** 2 * 0.69, 0.72);
  }
  // Different ages drift away from their birth arm under differential rotation.
  // This older population bridges individual associations into a diffuse disk.
  for (let i = 0; i < 63000 * quality; i++) {
    const arm = rng() < 0.57 ? 0 : 1;
    const t = rng() ** 1.35;
    const p = diskArmPoint(seed, arm, t);
    const age = rng() ** 0.78;
    const divergence =
      shape.winding *
      age *
      (0.36 + 1.05 * (1 - t)) *
      (rng() < 0.77 ? 1 : -0.73);
    const cos = Math.cos(divergence),
      sin = Math.sin(divergence);
    const spread = 18 + t * 56 + 17 * Math.sin(14 * t + shape.phase[arm]);
    const x = p.x * cos - (p.y * sin) / shape.flatten + bell() * spread;
    const y = p.x * sin * shape.flatten + p.y * cos + bell() * spread * 0.76;
    const warmth = t < 0.39 || age > 0.78;
    add(
      x,
      y,
      choose(warmth ? oldLight : youngLight),
      (0.29 + rng() ** 1.6 * 0.68) * (1 - smooth(0.65, 1, t) * 0.66),
      0.64,
    );
  }
  for (let arm = 0; arm < 3; arm++) {
    const strands = Array.from({ length: 9 }, () => ({
      phase: rng() * TAU,
      width: 0.055 + rng() * 0.43,
      bend: rng() + 0.28,
    }));
    const count = arm === 2 ? 9700 : arm === 0 ? 33000 : 27700;
    const phase = shape.phase[arm];
    for (let i = 0; i < count * quality; i++) {
      const t = rng() ** 0.87;
      const thickness =
        (36 + t * 78 + 14 * Math.sin(12 * t + phase)) *
        (arm === 2 ? 0.78 : arm === 0 ? 1.12 : 0.85);
      const cadence =
        0.6 +
        Math.sin(phase + t * 20) * 0.19 +
        Math.sin(phase * 0.5 + t * 43) * 0.12;
      const tip = 1 - smooth(0.57, 1.015, t) * 0.95;
      if (rng() > cadence * tip) continue;
      const p = diskArmPoint(seed, arm, t);
      const forward = diskArmPoint(seed, arm, t + 0.001);
      const length = Math.hypot(forward.x - p.x, forward.y - p.y);
      const ux = (forward.x - p.x) / length,
        uy = (forward.y - p.y) / length;
      const strand = strands[i % strands.length];
      let offset =
        thickness *
        (Math.sin(t * 9.3 * strand.bend + strand.phase) +
          bell() * strand.width);
      const field = i % 4 === 0;
      if (field) offset = thickness * bell() * 1.48;
      // Offset the young stars from the absorbing material along the inner ridge.
      if (Math.abs(offset / thickness + 0.48) < 0.16 && rng() < 0.68) continue;
      const along = bell() * (4 + t * 22);
      add(
        p.x + ux * along - uy * offset,
        p.y + uy * along + ux * offset,
        choose(t < 0.25 && rng() < 0.62 ? oldLight : youngLight),
        0.24 + rng() ** 1.7 * 0.93,
        field ? 0.63 : 0.3,
      );
    }
    // Open clusters are real assemblies. They resolve into sparse, unevenly
    // illuminated members using the same positions on crossing to sector scale.
    const associations = arm === 2 ? 24 : 102;
    for (let j = 0; j < associations * Math.sqrt(quality); j++) {
      const t = 0.07 + rng() * 0.9;
      if (rng() < smooth(0.58, 1.02, t) * 0.98) continue;
      const centre = diskArmPoint(seed, arm, t);
      centre.x += bell() * (24 + t * 50);
      centre.y += bell() * (15 + t * 38);
      const width = 1.3 + rng() ** 1.7 * (8 + t * 5);
      const angle = rng() * TAU,
        a = Math.cos(angle),
        b = Math.sin(angle);
      const population = 12 + Math.floor(rng() ** 2 * 112);
      const palette = rng() < 0.8 ? [2, 3, 3, 4, 5, 7] : [0, 1, 2, 6];
      for (let i = 0; i < population * Math.sqrt(quality); i++) {
        const dx = bell() * width * 1.74,
          dy = bell() * width * 0.66;
        add(
          centre.x + dx * a - dy * b,
          centre.y + dx * b + dy * a,
          choose(palette),
          0.31 + rng() ** 1.5 * 0.78,
          0.13,
        );
      }
    }
  }
  const size = Array.from(cells.values()).reduce((length, cell) => length + cell.length, 0);
  const stars = new Float32Array(size);
  const groups = new Map<number, [number, number]>();
  let offset = 0;
  for (const [key, cell] of cells) {
    stars.set(cell, offset);
    groups.set(key, [offset, offset + cell.length]);
    offset += cell.length;
  }
  return { seed, stars, groups };
}
