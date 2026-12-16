import type { Star } from "../sim";
import { assetUrl } from "../assetUrl";

const SOL_PORTRAIT_PATH = assetUrl("assets/stellar-portrait.webp");

const TAU = Math.PI * 2;
const localImages = new Map<string, HTMLImageElement>();
function artwork(path: string) {
  let img = localImages.get(path);
  if (!img) {
    img = new Image();
    img.src = path;
    localImages.set(path, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}
const maps = new Map<string, HTMLCanvasElement>();
const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));

function hash(text: string) {
  let n = 2166136261;
  for (let i = 0; i < text.length; i++)
    n = Math.imul(n ^ text.charCodeAt(i), 16777619);
  return n >>> 0;
}
function random(seed: number) {
  let n = seed | 0;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) | 0;
    return (n >>> 0) / 4294967296;
  };
}
function lattice(x: number, y: number, z: number, seed: number) {
  let n =
    seed ^
    Math.imul(x, 374761393) ^
    Math.imul(y, 668265263) ^
    Math.imul(z, 1597334677);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function noise(x: number, y: number, z: number, seed: number) {
  const X = Math.floor(x),
    Y = Math.floor(y),
    Z = Math.floor(z);
  const smooth = (t: number) => t * t * (3 - 2 * t),
    u = smooth(x - X),
    v = smooth(y - Y),
    w = smooth(z - Z);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const plane = (k: number) =>
    mix(
      mix(lattice(X, Y, k, seed), lattice(X + 1, Y, k, seed), u),
      mix(lattice(X, Y + 1, k, seed), lattice(X + 1, Y + 1, k, seed), u),
      v,
    );
  return mix(plane(Z), plane(Z + 1), w);
}
function fractal(x: number, y: number, z: number, seed: number) {
  return (
    noise(x, y, z, seed) * 0.57 +
    noise(x * 2, y * 2, z * 2, seed) * 0.28 +
    noise(x * 4.2, y * 4.2, z * 4.2, seed) * 0.15
  );
}
function cache(key: string, draw: () => HTMLCanvasElement) {
  const hit = maps.get(key);
  if (hit) return hit;
  if (maps.size >= 72) {
    const first = maps.keys().next().value;
    if (first) maps.delete(first);
  }
  const canvas = draw();
  maps.set(key, canvas);
  return canvas;
}

interface SpectralLight {
  glow: string;
  hot: string;
  dark: [number, number, number];
  bright: [number, number, number];
  radius: number;
  activity: number;
}
const spectra: Record<string, SpectralLight> = {
  M: {
    glow: "251,100,68",
    hot: "255,195,134",
    dark: [104, 19, 19],
    bright: [255, 191, 115],
    radius: 0.77,
    activity: 1.4,
  },
  K: {
    glow: "255,143,69",
    hot: "255,220,143",
    dark: [140, 42, 17],
    bright: [255, 216, 140],
    radius: 0.88,
    activity: 1.15,
  },
  G: {
    glow: "255,172,79",
    hot: "255,235,166",
    dark: [158, 58, 15],
    bright: [255, 237, 163],
    radius: 1,
    activity: 1,
  },
  F: {
    glow: "255,213,162",
    hot: "255,247,209",
    dark: [163, 98, 59],
    bright: [255, 250, 214],
    radius: 1.04,
    activity: 0.78,
  },
  A: {
    glow: "186,215,255",
    hot: "232,245,255",
    dark: [95, 144, 191],
    bright: [245, 249, 255],
    radius: 1.1,
    activity: 0.52,
  },
  B: {
    glow: "111,177,255",
    hot: "208,234,255",
    dark: [54, 108, 175],
    bright: [216, 243, 255],
    radius: 1.23,
    activity: 0.47,
  },
};
function stellarMap(seed: number, light: SpectralLight) {
  return cache(`sun:${seed}:${light.glow}`, () => {
    const size = 144,
      c = document.createElement("canvas");
    c.width = c.height = size;
    const ctx = c.getContext("2d")!,
      img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const nx = (2 * x + 1) / size - 1,
          ny = (2 * y + 1) / size - 1,
          d = nx * nx + ny * ny;
        if (d > 1) continue;
        const nz = Math.sqrt(1 - d),
          swirls = fractal(nx * 3.8 + 2, ny * 3.8 + 4, nz * 3.8, seed);
        const filaments = noise(
          nx * 14 + swirls * 5,
          ny * 14 + swirls * 2,
          nz * 14,
          seed,
        );
        const vein = 1 - clamp(Math.abs(filaments - 0.53) * 7, 0, 1);
        const value = clamp(
          0.1 + swirls * 0.68 + vein * 0.22 + nz * 0.18,
          0,
          1,
        );
        const i = (y * size + x) * 4;
        for (let k = 0; k < 3; k++)
          img.data[i + k] =
            light.dark[k] + (light.bright[k] - light.dark[k]) * value;
        img.data[i + 3] = clamp((1 - Math.sqrt(d)) * size, 0, 1) * 255;
      }
    ctx.putImageData(img, 0, 0);
    return c;
  });
}
type MagneticRegion = {
  longitude: number;
  width: number;
  height: number;
  phase: number;
  speed: number;
  lean: number;
};
const magneticMaps = new Map<number, MagneticRegion[]>();
function magneticRegions(seed: number) {
  let regions = magneticMaps.get(seed);
  if (regions) return regions;
  const rng = random(seed ^ 0x717529);
  const count = 5 + Math.floor(rng() * 4);
  regions = Array.from({ length: count }, (_, i) => ({
    longitude: (TAU * (i + rng() * 0.68)) / count,
    width: 0.12 + rng() * 0.35,
    height: 0.14 + rng() ** 2 * 0.58,
    phase: rng() * TAU,
    speed: 0.21 + rng() * 0.35,
    lean: (rng() - 0.5) * 0.45,
  }));
  if (magneticMaps.size >= 24)
    magneticMaps.delete(magneticMaps.keys().next().value!);
  magneticMaps.set(seed, regions);
  return regions;
}
// Gradients and filaments share the same surface footpoints. Their gentle shearing gives
// every spectral class its own silhouette without moving the navigable star position.
function softStellarLight(light: SpectralLight) {
  return cache(`radiance:${light.glow}`, () => {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const ctx = c.getContext("2d")!,
      g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (const [at, opacity] of [
      [0, 0.84],
      [0.105, 0.79],
      [0.135, 0.41],
      [0.2, 0.15],
      [0.48, 0.033],
      [1, 0],
    ])
      g.addColorStop(at, `rgba(${light.glow},${opacity})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    return c;
  });
}
function magneticCorona(
  ctx: CanvasRenderingContext2D,
  t: number,
  seed: number,
  r: number,
  light: SpectralLight,
) {
  const radiance = softStellarLight(light);
  ctx.save();
  for (const region of magneticRegions(seed)) {
    const wave = t * region.speed + region.phase,
      activity = 0.51 + 0.49 * Math.sin(wave);
    const base = region.longitude + 0.024 * Math.sin(wave * 0.52);
    const rise = region.height * light.activity * (0.54 + 0.61 * activity);
    ctx.save();
    ctx.rotate(base);
    ctx.save();
    ctx.rotate(region.lean + 0.055 * Math.sin(wave * 0.47));
    const span = r * (1.46 + region.height * 0.93),
      spread = r * (0.19 + region.width);
    ctx.globalAlpha *= 0.27;
    ctx.drawImage(radiance, r * 0.87 - span, -spread, span * 2, spread * 2);
    ctx.restore();
    // Magnetically confined plasma narrows as it rises, with small kinks traveling
    // through a longer field line and a shorter, braided return line.
    for (let strand = 0; strand < 2; strand++) {
      const width = r * region.width * (1 - strand * 0.19);
      const path = new Path2D();
      for (let j = 0; j <= 14; j++) {
        const u = j / 14,
          arch = Math.sin(Math.PI * u);
        const kink = Math.sin(u * 9 + region.phase + wave * 0.44) * arch;
        const tangent =
          (u * 2 - 1) * width +
          arch * (region.lean * r + 0.12 * width * kink) +
          arch * Math.sin(u * 6.2 + wave * 0.31) * width * 0.23;
        const bend = rise * Math.pow(arch, 0.72) * (1 - 0.23 * strand);
        const radial =
          r *
          (Math.sqrt(Math.max(0.01, 1 - (tangent / r) ** 2)) * 0.974 +
            bend +
            kink * rise * 0.11);
        if (j === 0) path.moveTo(radial, tangent);
        else path.lineTo(radial, tangent);
      }
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      if (strand === 0) {
        ctx.strokeStyle = `rgba(${light.glow},.12)`;
        ctx.lineWidth = Math.max(2.4, r * 0.052);
        ctx.stroke(path);
      }
      ctx.strokeStyle = `rgba(${strand === 0 ? light.glow : light.hot},${(0.21 + activity * 0.24) * (1 - strand * 0.2)})`;
      ctx.lineWidth = Math.max(0.5, r * (strand === 0 ? 0.014 : 0.009));
      ctx.stroke(path);
    }
    ctx.restore();
  }
  ctx.restore();
}
function solarPhotograph(photo: HTMLImageElement) {
  return cache("solar-photosphere", () => {
    const c = document.createElement("canvas");
    c.width = c.height = 192;
    const image = c.getContext("2d")!,
      sourceRadius = photo.height * 0.405;
    image.drawImage(
      photo,
      photo.width * 0.67 - sourceRadius,
      photo.height * 0.495 - sourceRadius,
      sourceRadius * 2,
      sourceRadius * 2,
      0,
      0,
      192,
      192,
    );
    return c;
  });
}
function remnantCloud(seed: number) {
  return cache(`remnant:${seed}`, () => {
    const size = 224,
      c = document.createElement("canvas");
    c.width = c.height = size;
    const context = c.getContext("2d")!,
      img = context.createImageData(size, size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const nx = (2 * x + 1) / size - 1,
          ny = (2 * y + 1) / size - 1;
        const density = fractal(nx * 3.4 + 9, ny * 3.4 + 2, 1.4, seed);
        const d = Math.hypot(nx * (1 + 0.24 * ny), ny * 1.22);
        const spread = 0.56 + 0.27 * density - d;
        const filament = noise(nx * 23 + density * 6, ny * 23, 4.1, seed ^ 17);
        const shell = Math.exp(-spread * spread * 72);
        const vapor = clamp(
          shell * (0.1 + density * 0.38 + filament ** 3 * 0.61) +
            Math.max(0, 0.59 - d) * density * 0.22,
          0,
          1,
        );
        const warm = clamp(density * 2.9 - 0.88, 0, 1);
        const i = (y * size + x) * 4;
        img.data[i] = 71 + warm * 158;
        img.data[i + 1] = 136 + warm * 18;
        img.data[i + 2] = 162 - warm * 45;
        img.data[i + 3] = vapor * 255 * clamp((1 - d) * 7, 0, 1);
      }
    context.putImageData(img, 0, 0);
    return c;
  });
}
function drawRemnant(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  seed: number,
  t: number,
) {
  const texture = remnantCloud(seed);
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.translate(x, y);
  ctx.drawImage(texture, -r * 1.76, -r * 1.76, 3.52 * r, 3.52 * r);
  ctx.globalAlpha *= 0.45;
  ctx.rotate(0.33 + Math.sin(t * 0.026) * 0.025);
  ctx.drawImage(texture, -r * 1.61, -r * 1.61, r * 3.22, r * 3.22);
  ctx.restore();
  const core = ctx.createRadialGradient(x, y, 0, x, y, r * 0.19);
  core.addColorStop(0, "#e2f7ff");
  core.addColorStop(0.09, "rgba(201,227,255,.9)");
  core.addColorStop(0.28, "rgba(157,205,250,.37)");
  core.addColorStop(1, "rgba(134,184,232,0)");
  ctx.fillStyle = core;
  ctx.fillRect(x - r * 0.19, y - r * 0.19, r * 0.38, r * 0.38);
}
export function drawStellarPortrait(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  star: Star,
  simulationSeed: number,
  motionTime: number,
) {
  const seed = hash(`${simulationSeed}/${star.id}`);
  if (star.destroyed) {
    drawRemnant(ctx, x, y, r, seed, motionTime);
    return;
  }
  const light = spectra[star.type[0]] ?? spectra.G;
  const haloRadius = r * 7.6;
  ctx.drawImage(
    softStellarLight(light),
    x - haloRadius,
    y - haloRadius,
    haloRadius * 2,
    haloRadius * 2,
  );
  ctx.save();
  ctx.translate(x, y);
  magneticCorona(ctx, motionTime, seed, r, light);
  const photo =
    star.id === "sol" ? artwork(SOL_PORTRAIT_PATH) : null;
  const disk = photo ? solarPhotograph(photo) : stellarMap(seed, light);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.clip();
  // As the disk turns, a second granular layer drifts through the shear bands.
  ctx.save();
  ctx.rotate(((seed % 360) * Math.PI) / 180 + motionTime * 0.021);
  ctx.drawImage(disk, -r, -r, r * 2, r * 2);
  ctx.restore();
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha *= 0.25;
  ctx.rotate(-0.63 + motionTime * 0.043);
  ctx.drawImage(stellarMap(seed, light), -r, -r, r * 2, r * 2);
  ctx.restore();
  const rim = ctx.createRadialGradient(0, 0, r * 0.76, 0, 0, r * 1.07);
  rim.addColorStop(0, `rgba(${light.glow},0)`);
  rim.addColorStop(0.67, `rgba(${light.glow},.10)`);
  rim.addColorStop(0.76, `rgba(${light.hot},.68)`);
  rim.addColorStop(1, `rgba(${light.glow},0)`);
  ctx.fillStyle = rim;
  ctx.fillRect(-r * 1.07, -r * 1.07, 2.14 * r, 2.14 * r);
  ctx.restore();
}
