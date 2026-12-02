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
const layers = [-0.84, 0.06, 0.91];
export const cellSide = 85;
export const resolution = 0.84;
export const width = 2000,
  height = 1520;
export const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export type FieldStar = {
  x: number;
  y: number;
  elevation: number;
  energy: number;
  pigment: number;
  phase: number;
};
type WorkingSlice = {
  image: HTMLCanvasElement | OffscreenCanvas;
  groups: Map<number, FieldStar[]>;
  highlights: FieldStar[];
  depth: number;
};
export interface Slice {
  image: HTMLCanvasElement | ImageBitmap;
  groups: Map<number, [number, number]>;
  stars: Float32Array;
  highlights: FieldStar[];
  depth: number;
}
export type Disk = {
  seed: number;
  slices: Slice[];
  population: Float32Array;
  quality: number;
};

function surface(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

export function buildDisk(seed: number, quality = 1): Disk {
  const rng = randomSource(seed ^ 0x7cb78119);
  const shape = morphology(seed);
  const population = new Float32Array(64 * 64);
  // A three-sample bell keeps each stellar population's thickness finite.
  const bell = () => (rng() + rng() + rng() - 1.5) * 2;
  const slices: WorkingSlice[] = layers.map((depth) => {
    const side = Math.sqrt(quality);
    const image = surface(Math.round(width * side), Math.round(height * side));
    return { image, groups: new Map(), highlights: [], depth };
  });
  const choose = (choices: number[]) =>
    choices[Math.floor(rng() * choices.length)];
  function add(
    x: number,
    y: number,
    tint: number,
    light: number,
    thickness = 0.45,
  ) {
    const column = 32 + Math.floor(x / 40),
      row = 32 + Math.floor(y / 40);
    if (column >= 0 && row >= 0 && column < 64 && row < 64)
      population[row * 64 + column] += light / quality;
    const depth = bell() * thickness;
    const index = depth < -0.33 ? 0 : depth > 0.33 ? 2 : 1;
    const section = slices[index];
    // True height above the disk is visible even with a perfectly stationary camera.
    const elevation = 34 * Math.tanh(depth * 0.82);
    const px = x + depth * 2.6,
      py = y;
    const ix = Math.floor(px / cellSide),
      iy = Math.floor(py / cellSide);
    const key = ix + 128 * iy;
    let group = section.groups.get(key);
    if (!group) {
      group = [];
      section.groups.set(key, group);
    }
    const star = {
      x: px,
      y: py,
      elevation,
      energy: light,
      pigment: tint,
      phase: rng() * TAU,
    };
    group.push(star);
    if (light > 0.84 && rng() < 0.014) section.highlights.push(star);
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
  return { seed, slices: slices.map(packSlice), population, quality };
}

// Each spatial bin occupies a contiguous range in a transferable buffer. The
// main thread receives the same source coordinates without cloning star objects.
function packSlice(slice: WorkingSlice): Slice {
  exposeSlice(slice);
  let length = 0;
  for (const group of slice.groups.values()) length += group.length;
  const stars = new Float32Array(length * 5);
  const groups = new Map<number, [number, number]>();
  let offset = 0;
  for (const [key, group] of slice.groups) {
    const start = offset;
    for (const star of group) {
      stars[offset++] = star.x;
      stars[offset++] = star.y;
      stars[offset++] = star.elevation;
      stars[offset++] = star.energy;
      stars[offset++] = star.pigment;
    }
    groups.set(key, [start, offset]);
  }
  const image =
    "transferToImageBitmap" in slice.image
      ? slice.image.transferToImageBitmap()
      : slice.image;
  return {
    image,
    groups,
    stars,
    highlights: slice.highlights,
    depth: slice.depth,
  };
}
/** A low-power telescope integrates the light in each pixel. Expose each depth
 * slice individually; visible sector stars retain their original world coordinates. */
function exposeSlice(slice: WorkingSlice) {
  const sw = slice.image.width,
    sh = slice.image.height;
  const pixelsPerUnit = resolution * (sw / width);
  const ctx = slice.image.getContext("2d")!;
  const image = ctx.createImageData(sw, sh);
  const pixels = image.data;
  for (const group of slice.groups.values()) {
    for (const star of group) {
      const x = star.x * pixelsPerUnit + sw / 2,
        y =
          (star.y - (star.elevation - slice.depth * 15) * 0.96) *
            pixelsPerUnit +
          sh / 2;
      const left = Math.floor(x),
        top = Math.floor(y);
      if (left < 0 || top < 0 || left >= sw - 1 || top >= sh - 1) continue;
      const fx = x - left,
        fy = y - top;
      const tint = pigments[star.pigment];
      const light = star.energy ** 1.4 * 1.26;
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 2; col++) {
          const gain = light * (row ? fy : 1 - fy) * (col ? fx : 1 - fx);
          const i = ((top + row) * sw + left + col) * 4;
          for (let channel = 0; channel < 3; channel++) {
            // Soft shoulder retains a warm core up to its brightest visible clusters.
            pixels[i + channel] +=
              ((255 - pixels[i + channel]) * gain * tint[channel]) / 255;
          }
        }
      }
    }
  }
  for (let i = 0; i < pixels.length; i += 4) {
    const light = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
    if (!light) continue;
    pixels[i + 3] = light;
    pixels[i] = (pixels[i] * 255) / light;
    pixels[i + 1] = (pixels[i + 1] * 255) / light;
    pixels[i + 2] = (pixels[i + 2] * 255) / light;
  }
  ctx.putImageData(image, 0, 0);
  // Light scattered by the unresolved members of the SAME population. Two
  // integration apertures give associations a luminous veil with soft edges.
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const aperture of [16, 45]) {
    const scatter = surface(
      Math.ceil(width / aperture),
      Math.ceil(height / aperture),
    );
    const capture = scatter.getContext("2d")!;
    capture.imageSmoothingQuality = "high";
    capture.drawImage(slice.image, 0, 0, scatter.width, scatter.height);
    ctx.globalAlpha = aperture === 16 ? 0.96 : 0.83;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(scatter, 0, 0, sw, sh);
  }
  ctx.restore();
}
