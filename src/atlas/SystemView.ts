import type { AtlasFrame } from "./types";
import { observedTexture, surfaceAngle } from "./PlanetSurface";
import { getHaulerRoute, type World } from "../worlds";
import { distanceLY, type Hauler, type Ship, type Star } from "../sim";
import {
  orbitAxes,
  orbitPointAt,
  systemLayout,
  systemOrbitPoint,
  transferControl,
  transferPoint,
  type Point,
  type OrbitPoint,
} from "./orbits";

const TAU = Math.PI * 2;
const SILVER = "#e8efec";
const CYAN = "#88e9df";
const GOLD = "#f6ca96";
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
const FONT = '"DM Sans", sans-serif';
const MONO = '"IBM Plex Mono", monospace';
const maps = new Map<string, HTMLCanvasElement>();
const skies = new Map<
  number,
  { u: number; v: number; r: number; a: number }[]
>();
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
function rgb(color: string): [number, number, number] {
  let s = color.replace("#", "");
  if (s.length === 3)
    s = s
      .split("")
      .map((c) => c + c)
      .join("");
  const n = parseInt(s, 16);
  return Number.isFinite(n)
    ? [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    : [122, 154, 177];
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

function observedDisk(
  world: World,
  texture: NonNullable<ReturnType<typeof observedTexture>>,
  year: number,
) {
  // At orbital scale one rotation increment is smaller than a surface texel on screen.
  const turns = surfaceAngle(world, year) / TAU;
  const phase = Math.round((turns - Math.floor(turns)) * 96) % 96;
  return cache(`observed-orbit/${world.id}/${phase}`, () => {
    const source = texture.data;
    const size = 96,
      c = document.createElement("canvas");
    c.width = c.height = size;
    const context = c.getContext("2d")!,
      out = context.createImageData(size, size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const nx = (2 * x + 1) / size - 1,
          ny = (2 * y + 1) / size - 1,
          d = nx * nx + ny * ny;
        if (d >= 1) continue;
        const nz = Math.sqrt(1 - d);
        const u = Math.atan2(nx, nz) / TAU + phase / 96 + 0.5;
        const v = Math.asin(ny) / Math.PI + 0.5;
        const j =
            (Math.min(texture.height - 1, Math.floor(v * texture.height)) *
              texture.width +
              Math.floor((((u % 1) + 1) % 1) * texture.width)) *
            4,
          i = (y * size + x) * 4;
        for (let channel = 0; channel < 3; channel++)
          out.data[i + channel] = source[j + channel] * (0.79 + 0.21 * nz);
        out.data[i + 3] = clamp((1 - Math.sqrt(d)) * size, 0, 1) * 255;
      }
    context.putImageData(out, 0, 0);
    return c;
  });
}
/** Small celestial albedo maps, sampled on a sphere and shaded from the host star at draw time. */
function planetMap(world: World, seed: number, year: number) {
  const observed = observedTexture(world);
  if (observed) return observedDisk(world, observed, year);
  const key = `${seed}:${world.id}:${world.type}:${world.color}`;
  return cache(key, () => {
    const size = 92,
      c = document.createElement("canvas");
    c.width = c.height = size;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(size, size);
    const color = rgb(world.color),
      s = hash(key),
      name = world.name.toLowerCase();
    const giant = /giant|jovian|neptune|saturn|jupiter|uranus/i.test(
      world.type + " " + name,
    );
    const ocean =
      /terrestrial|ocean|temperate|garden/i.test(world.type) ||
      name === "earth";
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const nx = (x + 0.5 - size / 2) / (size / 2),
          ny = (y + 0.5 - size / 2) / (size / 2),
          d = nx * nx + ny * ny;
        if (d > 1) continue;
        const nz = Math.sqrt(1 - d),
          u = Math.atan2(nx, nz),
          v = Math.asin(ny);
        const broad = fractal(nx * 2.5 + 4, ny * 2.5 + 8, nz * 2.5 + 2, s),
          fine = noise(nx * 17, ny * 17, nz * 17, s);
        let r = color[0],
          g = color[1],
          b = color[2];
        let light = 0.67 + broad * 0.47 + fine * 0.15;
        if (giant) {
          const band =
            Math.sin(v * 31 + 2.8 * broad + u * 0.54) * 0.14 +
            Math.sin(v * 57 + broad * 7) * 0.07;
          light += band;
          const white = clamp(Math.sin(v * 17 + 1.6 * broad) * 0.19, 0, 0.32);
          r += (241 - r) * white;
          g += (216 - g) * white;
          b += (195 - b) * white;
        } else if (ocean) {
          if (broad > 0.55) {
            r = 65 + fine * 77;
            g = 86 + fine * 55;
            b = 63 + fine * 31;
          } else {
            r = 30 + fine * 18;
            g = 67 + fine * 30;
            b = 100 + fine * 42;
          }
          const cloud = fractal(
            nx * 4.7 + ny * 2,
            ny * 10 + nz * 2,
            nz * 5.7,
            s + 927,
          );
          const cover =
            clamp((cloud - 0.5) * 3.5, 0, 0.88) +
            Math.max(0, (Math.abs(ny) - 0.86) * 2.5);
          r += (231 - r) * cover;
          g += (239 - g) * cover;
          b += (242 - b) * cover;
        } else {
          light += 0.21 * Math.sin(broad * 15 + fine * 2);
        }
        const i = (y * size + x) * 4,
          limb = 0.69 + 0.31 * Math.pow(nz, 0.48);
        img.data[i] = r * light * limb;
        img.data[i + 1] = g * light * limb;
        img.data[i + 2] = b * light * limb;
        img.data[i + 3] = clamp((1 - Math.sqrt(d)) * size * 0.8, 0, 1) * 255;
      }
    ctx.putImageData(img, 0, 0);
    return c;
  });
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
function scatter(seed: number) {
  let stars = skies.get(seed);
  if (stars) return stars;
  const r = random(seed);
  stars = Array.from({ length: 460 }, () => ({
    u: r(),
    v: r(),
    r: r() < 0.94 ? 0.25 + r() * 0.48 : 0.75 + r() * 0.45,
    a: 0.13 + r() * 0.45,
  }));
  if (skies.size > 12) skies.clear();
  skies.set(seed, stars);
  return stars;
}
let systemSky:
  | {
      w: number;
      h: number;
      seed: number;
      base: HTMLCanvasElement;
      stars: HTMLCanvasElement;
    }
  | undefined;
function sky(ctx: CanvasRenderingContext2D, f: AtlasFrame, seed: number) {
  const { w, h } = f;
  if (
    !systemSky ||
    systemSky.w !== w ||
    systemSky.h !== h ||
    systemSky.seed !== seed
  ) {
    const base = document.createElement("canvas"),
      stars = document.createElement("canvas");
    base.width = stars.width = Math.ceil(w);
    base.height = stars.height = Math.ceil(h);
    const paint = base.getContext("2d")!,
      far = stars.getContext("2d")!;
    const bg = paint.createRadialGradient(
      w * 0.5,
      h * 0.54,
      0,
      w * 0.5,
      h * 0.54,
      Math.max(w * 0.65, h * 0.6),
    );
    bg.addColorStop(0, "#17252d");
    bg.addColorStop(0.47, "#0b1925");
    bg.addColorStop(1, "#060b14");
    paint.fillStyle = bg;
    paint.fillRect(0, 0, w, h);
    // Inside a star system the disk is seen side-on. Draw its unresolved stellar belt
    // toward the galactic center, varying its sky angle with the observer's position.
    const rng = random(seed);
    const angle = Math.atan2(f.star.y, f.star.x) * 0.32 - 0.45;
    const diagonal = Math.hypot(w, h);
    far.save();
    far.translate(w * 0.5, h * (0.3 + rng() * 0.4));
    far.rotate(angle);
    for (let i = 0; i < 1700; i++) {
      const along = (rng() - 0.5) * diagonal * 1.3;
      const whorl = Math.sin((along / diagonal) * 17 + (seed % 41));
      const offset =
        (rng() + rng() + rng() - 1.5) * h * (0.035 + 0.055 * (1 + whorl));
      const luminous = rng();
      far.fillStyle =
        luminous > 0.85
          ? `rgba(224,194,152,${0.12 + rng() * 0.36})`
          : `rgba(154,182,205,${0.06 + rng() * 0.24})`;
      const size = 0.25 + luminous * luminous * 0.9;
      far.fillRect(along, offset + whorl * h * 0.027, size, size);
    }
    far.restore();
    for (const star of scatter(seed)) {
      far.fillStyle = `rgba(199,220,239,${star.a})`;
      far.fillRect(star.u * w, star.v * h, star.r * 1.3, star.r * 1.3);
    }
    systemSky = { w, h, seed, base, stars };
  }
  ctx.drawImage(systemSky.base, 0, 0);
  const x = (((f.systemPan.x * 0.08) % w) + w) % w,
    y = (((f.systemPan.y * 0.08) % h) + h) % h;
  ctx.drawImage(systemSky.stars, x, y);
  if (x) ctx.drawImage(systemSky.stars, x - w, y);
  if (y) ctx.drawImage(systemSky.stars, x, y - h);
  if (x && y) ctx.drawImage(systemSky.stars, x - w, y - h);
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
    star.id === "sol" ? artwork("/assets/stellar-portrait.webp") : null;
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
function drawSun(ctx: CanvasRenderingContext2D, f: AtlasFrame) {
  const { cx, cy } = systemLayout(f);
  const light = spectra[f.star.type[0]] ?? spectra.G;
  const r =
    clamp(Math.min(f.w, f.h) * 0.045, 13, 29) *
    Math.pow(f.systemZoom, 0.48) *
    light.radius;
  drawStellarPortrait(ctx, cx, cy, r, f.star, f.sim.seed, f.motionTime);
  return r;
}
function orbit(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  w: World,
  selected: boolean,
) {
  const { cx, cy, rotation } = systemLayout(f),
    { orbitX, orbitY } = orbitAxes(f, w);
  ctx.beginPath();
  ctx.ellipse(cx, cy, orbitX, orbitY, rotation, 0, TAU);
  ctx.strokeStyle = selected
    ? "rgba(177,209,206,.49)"
    : "rgba(165,193,209,.24)";
  ctx.lineWidth = selected ? 1.05 : 0.7;
  ctx.stroke();
  const marks = f.w < 540 ? 12 : 24;
  ctx.beginPath();
  for (let i = 0; i < marks; i++) {
    const a = (i * TAU) / marks;
    const p = orbitPointAt(f, w, a);
    const dx = p.x - cx,
      dy = p.y - cy,
      len = Math.hypot(dx, dy) || 1;
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + (dx / len) * 2, p.y + (dy / len) * 2);
  }
  ctx.strokeStyle = "rgba(167,193,205,.23)";
  ctx.lineWidth = 0.7;
  ctx.stroke();
}
function belt(ctx: CanvasRenderingContext2D, f: AtlasFrame, seed: number) {
  if (f.worlds.length < 4) return;
  const randomRock = random(seed),
    { cx, cy, rotation, tilt } = systemLayout(f);
  const idx = f.star.id === "sol" ? 3 : Math.floor(f.worlds.length * 0.47);
  const inner = orbitAxes(f, f.worlds[idx]).orbitX,
    outer = orbitAxes(f, f.worlds[idx + 1] ?? f.worlds[idx]).orbitX;
  for (let i = 0; i < 285; i++) {
    const phase = randomRock() * TAU,
      fraction = 0.32 + randomRock() * 0.38;
    const nextWorld = f.worlds[idx + 1] ?? f.worlds[idx];
    const years =
      f.worlds[idx].periodYears +
      (nextWorld.periodYears - f.worlds[idx].periodYears) * fraction;
    const a = phase + (TAU * (f.sim.year - 2200)) / years,
      r = inner + (outer - inner) * fraction,
      u = Math.cos(a) * r,
      v = Math.sin(a) * r * tilt;
    const x = cx + u * Math.cos(rotation) - v * Math.sin(rotation),
      y = cy + u * Math.sin(rotation) + v * Math.cos(rotation),
      size = 0.23 + randomRock() ** 3 * 0.95;
    ctx.fillStyle = `rgba(191,179,158,${0.2 + randomRock() * 0.45})`;
    ctx.fillRect(x, y, size, size);
  }
}
function ring(
  ctx: CanvasRenderingContext2D,
  p: OrbitPoint,
  foreground: boolean,
) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(-0.34);
  for (const [mul, width, alpha] of [
    [1.43, 0.11, 0.44],
    [1.65, 0.21, 0.63],
    [1.83, 0.07, 0.47],
    [1.94, 0.05, 0.3],
  ]) {
    ctx.beginPath();
    ctx.ellipse(
      0,
      0,
      p.r * mul,
      p.r * mul * 0.33,
      0,
      foreground ? 0 : Math.PI,
      foreground ? Math.PI : TAU,
    );
    ctx.strokeStyle = `rgba(219,202,165,${alpha})`;
    ctx.lineWidth = Math.max(0.6, p.r * width);
    ctx.stroke();
  }
  ctx.restore();
}
function orbitalWeather(
  ctx: CanvasRenderingContext2D,
  w: World,
  p: OrbitPoint,
  t: number,
) {
  const giant = w.type === "Gas giant" || w.type === "Ice giant";
  const clouds =
    w.name === "Venus" ||
    w.type === "Terrestrial world" ||
    w.type === "Ocean world";
  if (!giant && !clouds) return;
  const seed = hash(w.id),
    base = (seed % 117) / 21;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.beginPath();
  ctx.arc(0, 0, p.r, 0, TAU);
  ctx.clip();
  // The wind structures travel along latitudes. Their projected widths narrow at the limb.
  for (let i = 0; i < (giant ? 4 : 3); i++) {
    const latitude = Math.sin(i * 2.1 + base) * 0.64,
      track = Math.sqrt(1 - latitude * latitude);
    const longitude =
      base + i * 2.07 + t * (giant ? 0.19 : 0.106) * (1 - latitude * 0.2);
    const depth = Math.cos(longitude);
    if (depth < -0.14) continue;
    const x = Math.sin(longitude) * track * p.r,
      y = latitude * p.r;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(Math.max(0.05, depth), 1);
    if (giant) {
      const storm = i === 0 && w.name === "Jupiter";
      ctx.strokeStyle = storm
        ? "rgba(255,210,162,.65)"
        : "rgba(235,232,216,.29)";
      ctx.fillStyle = storm
        ? "rgba(177,97,67,.84)"
        : w.type === "Ice giant"
          ? "rgba(57,113,156,.52)"
          : "rgba(169,140,104,.55)";
      ctx.lineWidth = Math.max(0.55, p.r * 0.045);
      ctx.beginPath();
      ctx.ellipse(
        0,
        0,
        p.r * (storm ? 0.34 : 0.18),
        p.r * (storm ? 0.13 : 0.06),
        -0.12,
        0,
        TAU,
      );
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.strokeStyle =
        w.name === "Venus" ? "rgba(255,227,172,.52)" : "rgba(237,247,250,.65)";
      ctx.lineWidth = Math.max(0.55, p.r * (w.name === "Venus" ? 0.105 : 0.08));
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-p.r * 0.45, p.r * 0.04);
      ctx.bezierCurveTo(
        -p.r * 0.22,
        p.r * 0.12,
        -p.r * 0.06,
        -p.r * 0.11,
        p.r * 0.07,
        -p.r * 0.09,
      );
      ctx.quadraticCurveTo(p.r * 0.23, -p.r * 0.13, p.r * 0.31, -p.r * 0.03);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}
function satellites(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  w: World,
  p: OrbitPoint,
  front: boolean,
) {
  const moons =
    w.name === "Earth"
      ? 1
      : w.radiusKm > 25000
        ? w.name === "Jupiter"
          ? 4
          : 2
        : 0;
  if (!moons) return;
  for (let i = 0; i < moons; i++) {
    const a = w.phase + (f.sim.year - 2200) * (1.44 + i * 0.27) + i * 2.41;
    if (Math.sin(a) > 0 !== front) continue;
    const axis = w.name === "Uranus" ? -0.95 : -0.22;
    const extent = p.r + 5.5 + i * (2.8 + p.r * 0.13);
    const u = Math.cos(a) * extent,
      v = Math.sin(a) * extent * (w.name === "Earth" ? 0.52 : 0.26);
    const x = p.x + u * Math.cos(axis) - v * Math.sin(axis),
      y = p.y + u * Math.sin(axis) + v * Math.cos(axis);
    const rr = Math.max(
      0.75,
      (w.name === "Earth" ? p.r * 0.15 : p.r * 0.086) * (1 - i * 0.1),
    );
    ctx.fillStyle = i % 2 ? "#c0ae8f" : "#a9b6b6";
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#e8dfce";
    ctx.beginPath();
    ctx.arc(x - rr * 0.18, y - rr * 0.24, rr * 0.45, 0, TAU);
    ctx.fill();
  }
}
function planet(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  w: World,
  p: OrbitPoint,
  focused: boolean,
) {
  const { cx, cy } = systemLayout(f),
    sunAngle = Math.atan2(cy - p.y, cx - p.x);
  const ringed =
    w.name === "Saturn" ||
    (/ring/i.test(w.type + " " + w.traits.join(" ")) && w.radiusKm > 13000);
  satellites(ctx, f, w, p, false);
  if (ringed) ring(ctx, p, false);
  const h = ctx.createRadialGradient(
    p.x,
    p.y,
    p.r * 0.85,
    p.x,
    p.y,
    p.r * 1.65,
  );
  h.addColorStop(0, w.color + "33");
  h.addColorStop(1, w.color + "00");
  ctx.fillStyle = h;
  ctx.beginPath();
  ctx.arc(p.x, p.y, p.r * 1.65, 0, TAU);
  ctx.fill();
  ctx.drawImage(
    planetMap(w, f.sim.seed, f.sim.year),
    p.x - p.r,
    p.y - p.r,
    p.r * 2,
    p.r * 2,
  );
  orbitalWeather(ctx, w, p, f.motionTime);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(sunAngle);
  ctx.beginPath();
  ctx.arc(0, 0, p.r, 0, TAU);
  ctx.clip();
  const terminator = ctx.createLinearGradient(-p.r, 0, p.r * 0.85, 0);
  terminator.addColorStop(0, "rgba(0,6,15,.94)");
  terminator.addColorStop(0.25, "rgba(0,6,16,.79)");
  terminator.addColorStop(0.57, "rgba(4,10,18,.28)");
  terminator.addColorStop(0.83, "rgba(6,15,22,.04)");
  terminator.addColorStop(1, "rgba(255,223,160,.14)");
  ctx.fillStyle = terminator;
  ctx.fillRect(-p.r, -p.r, 2 * p.r, 2 * p.r);
  ctx.beginPath();
  ctx.arc(0, 0, p.r - 0.45, -1.12, 1.12);
  ctx.strokeStyle = "rgba(247,234,201,.69)";
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.restore();
  if (ringed) ring(ctx, p, true);
  if (focused) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r + 5, 0, TAU);
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = "rgba(155,224,210,.82)";
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  satellites(ctx, f, w, p, true);
}

type LabelBox = { x: number; y: number; w: number; h: number };
const touches = (a: LabelBox, b: LabelBox) =>
  a.x < b.x + b.w + 4 &&
  a.x + a.w + 4 > b.x &&
  a.y < b.y + b.h + 2 &&
  a.y + a.h + 2 > b.y;
function placeLabel(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  p: Point,
  r: number,
  title: string,
  sub: string,
  boxes: LabelBox[],
  color: string,
  priority: boolean,
) {
  const labelAlpha =
    clamp((f.systemZoom - 0.34) / 0.26, 0, 1) *
    clamp((f.systemAlpha - 0.23) / 0.26, 0, 1);
  if (labelAlpha < 0.015) return;
  const mobile = f.w < 560;
  ctx.font = `500 ${mobile ? 10 : 12}px ${FONT}`;
  const titleWidth = ctx.measureText(title).width;
  ctx.font = `${mobile ? 7 : 8}px ${MONO}`;
  const w = Math.max(titleWidth, ctx.measureText(sub).width),
    h = sub ? 29 : 15;
  const margin = r + (mobile ? 6 : 9);
  const slots = [
    [margin, -8],
    [-w - margin, -8],
    [margin, -h - 3],
    [-w - margin, -h - 3],
    [margin, 8],
    [-w - margin, 8],
    [-w / 2, margin],
    [-w / 2, -margin - h],
  ];
  let best: LabelBox | null = null;
  for (const [dx, dy] of slots) {
    const b = { x: p.x + dx, y: p.y + dy, w, h };
    if (b.x < 7 || b.x + w > f.w - 6 || b.y < 44 || b.y + h > f.h - 37)
      continue;
    if (!best) best = b;
    if (!boxes.some((o) => touches(o, b))) {
      best = b;
      break;
    }
  }
  if (!best || (!priority && boxes.some((b) => touches(b, best!)))) return;
  const b = best;
  boxes.push(b);
  ctx.save();
  ctx.globalAlpha *= labelAlpha;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.lineJoin = "round";
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = "rgba(7,14,22,.85)";
  ctx.font = `500 ${mobile ? 10 : 12}px ${FONT}`;
  ctx.strokeText(title, b.x, b.y);
  ctx.fillStyle = color;
  ctx.fillText(title, b.x, b.y);
  if (sub) {
    ctx.font = `${mobile ? 7 : 8}px ${MONO}`;
    ctx.strokeText(sub, b.x, b.y + 15);
    ctx.fillStyle = color === CYAN ? "#95c6c4" : "#96a6b2";
    ctx.fillText(sub, b.x, b.y + 15);
  }
  ctx.restore();
}
function eta(years: number) {
  if (years < 1 / 12) return `${Math.max(0, Math.ceil(years * 365.25))} d`;
  if (years < 1) return `${Math.ceil(years * 12)} mo`;
  return `${years.toLocaleString("en-US", { maximumFractionDigits: years < 10 ? 1 : 0 })} yr`;
}
function physicalLeg(f: AtlasFrame, hauler: Hauler) {
  const route = getHaulerRoute(f.star, hauler);
  const from = f.worlds[route.originWorld],
    to = f.worlds[route.destinationWorld];
  if (!from || !to || route.originWorld === route.destinationWorld) return null;
  const a = orbitPointAt(f, from, hauler.originPhase),
    b = orbitPointAt(f, to, hauler.destinationPhase);
  const control = transferControl(a, b, systemLayout(f));
  const progress = clamp(
    hauler.progress + f.sim.remainder / hauler.totalYears,
    0,
    1,
  );
  return {
    a,
    b,
    control,
    pos: transferPoint(a, b, control, progress),
    progress,
    from,
    to,
    eta: Math.max(0, (1 - progress) * hauler.totalYears),
  };
}
// Local vessels are fitted for the cargo in their actual manifests.
function vessel(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  h: Hauler,
  p: Point,
  angle: number,
  progress: number,
  selected: boolean,
) {
  const cargo = h.cargo;
  const bulk =
    cargo.ore >= Math.max(cargo.metal, cargo.fuel, cargo.food, cargo.science);
  const tanker =
    !bulk && cargo.fuel >= Math.max(cargo.metal, cargo.food, cargo.science);
  const length = bulk ? 8.4 : tanker ? 7.6 : 6.8;
  const seed = hash(h.id),
    t = f.motionTime;
  // The braking flip takes place during coast. A braking burn therefore points forward.
  const turn = clamp((progress - 0.63) / 0.13, 0, 1);
  const heading = angle + Math.PI * turn * turn * (3 - 2 * turn);
  const burn =
    0.13 +
    Math.max(
      1 - clamp(progress / 0.32, 0, 1),
      clamp((progress - 0.77) / 0.21, 0, 1),
    ) *
      0.87;
  const phase = (seed % 241) / 31;
  const flame =
    (8 + 13 * burn) *
    (1 + 0.08 * Math.sin(t * 3.4 + phase) + 0.04 * Math.sin(t * 6.7 + phase));
  const tint = tanker ? "255,196,129" : "125,225,224";
  const hardware = tanker ? "#b8a78b" : "#91ada9";
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(heading);
  const scale =
    (selected ? 1.25 : 1) * clamp(0.81 + 0.17 * f.systemZoom, 0.65, 1.27);
  ctx.scale(scale, scale);
  const exhaust = ctx.createLinearGradient(
    -length * 0.72 - flame,
    0,
    -length * 0.72,
    0,
  );
  exhaust.addColorStop(0, `rgba(${tint},0)`);
  exhaust.addColorStop(0.68, `rgba(${tint},${0.14 + 0.25 * burn})`);
  exhaust.addColorStop(1, `rgba(${tint},.9)`);
  ctx.fillStyle = exhaust;
  for (const offset of bulk ? [-1.9, 1.9] : [0]) {
    const nozzle = -length * 0.72;
    const tip = nozzle - flame;
    ctx.beginPath();
    ctx.moveTo(nozzle, offset - 1.05);
    ctx.bezierCurveTo(
      nozzle - 3,
      offset - 1.85,
      tip + flame * 0.45,
      offset + 0.2,
      tip,
      offset,
    );
    ctx.bezierCurveTo(
      tip + flame * 0.47,
      offset + 0.53,
      nozzle - 2,
      offset + 1.55,
      nozzle,
      offset + 1.05,
    );
    ctx.closePath();
    ctx.fill();
  }
  // A narrow central spine and avionics nose unify the silhouettes.
  ctx.fillStyle = "#263b48";
  ctx.strokeStyle = "#06121b";
  ctx.lineWidth = 2.25;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(length, 0);
  ctx.lineTo(length * 0.52, -1.85);
  ctx.lineTo(-length * 0.7, -1.4);
  ctx.lineTo(-length * 0.7, 1.4);
  ctx.lineTo(length * 0.55, 1.8);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  if (bulk) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const x = -length * 0.53 + i * 3;
        ctx.fillStyle = i === 1 ? "#af9676" : hardware;
        ctx.fillRect(x, side < 0 ? -3.35 : 1.02, 2.38, 2.35);
        ctx.fillStyle = "#e2d0ad";
        ctx.fillRect(x, side < 0 ? -3.35 : 1.02, 2.15, 0.55);
      }
      ctx.fillStyle = "#578689";
      ctx.fillRect(-length * 0.78, 1.85 * side - 0.68, 2.1, 1.35);
    }
  } else if (tanker) {
    ctx.fillStyle = hardware;
    ctx.beginPath();
    ctx.ellipse(-0.8, 0, length * 0.58, 3.05, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#655f59";
    ctx.lineWidth = 0.75;
    for (const x of [-2.65, 0.1, 2.3]) {
      ctx.beginPath();
      ctx.moveTo(x, -2.6);
      ctx.lineTo(x, 2.6);
      ctx.stroke();
    }
    ctx.fillStyle = "#eadcc0";
    ctx.fillRect(-3, -2.05, 4.9, 0.65);
  } else {
    ctx.fillStyle = "#9cbbb5";
    ctx.beginPath();
    ctx.moveTo(length * 0.43, -1.55);
    ctx.lineTo(-length * 0.54, -3.55);
    ctx.lineTo(-length * 0.32, -0.3);
    ctx.lineTo(-length * 0.52, 3.55);
    ctx.lineTo(length * 0.43, 1.55);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = "#c8dee0";
  ctx.fillRect(length * 0.4, -1.15, 2.1, 1.9);
  ctx.fillStyle = "#6eb1c0";
  ctx.fillRect(length * 0.65, -0.6, 1.55, 0.95);
  ctx.restore();
  if (selected) {
    ctx.save();
    ctx.strokeStyle = "rgba(160,223,213,.72)";
    ctx.lineWidth = 0.9;
    for (let i = 0; i < 4; i++) {
      const a = Math.PI * (i * 0.5 + 0.09);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 13, a, a + 0.48);
      ctx.stroke();
    }
    ctx.restore();
  }
}
function transferRoutes(ctx: CanvasRenderingContext2D, f: AtlasFrame) {
  const flights = f.star.haulers.flatMap((h) => {
    const leg = physicalLeg(f, h);
    return leg ? [{ h, leg }] : [];
  });
  const tier =
    flights.find((x) => x.h.id === f.selectedVesselId) ??
    flights.find(
      (x) =>
        x.leg.from.index === f.focusWorldIndex ||
        x.leg.to.index === f.focusWorldIndex,
    ) ??
    flights[0];
  for (const { h, leg } of flights) {
    const { a, b, control, pos, progress } = leg;
    const selected = h.id === f.selectedVesselId,
      featured = h.id === tier?.h.id;
    ctx.strokeStyle = selected
      ? "rgba(112,234,222,.68)"
      : featured
        ? "rgba(112,234,222,.45)"
        : "rgba(112,234,222,.22)";
    ctx.lineWidth = selected ? 1.35 : 0.85;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(control.x, control.y, b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    if (selected) {
      // Mark the intercept, which may be far from the planet's present location.
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = "#86ccc1";
      ctx.lineWidth = 0.85;
      ctx.strokeRect(-3, -3, 6, 6);
      ctx.restore();
    }
    if (featured) {
      const q = {
        x: a.x + (control.x - a.x) * progress,
        y: a.y + (control.y - a.y) * progress,
      };
      ctx.strokeStyle = "rgba(137,244,218,.64)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(q.x, q.y, pos.x, pos.y);
      ctx.stroke();
    }
    const tx =
        (1 - progress) * (control.x - a.x) + progress * (b.x - control.x),
      ty = (1 - progress) * (control.y - a.y) + progress * (b.y - control.y);
    vessel(ctx, f, h, pos, Math.atan2(ty, tx), progress, selected);
    f.targets.push({
      kind: "hauler",
      id: h.id,
      x: pos.x,
      y: pos.y,
      r: 11,
      label: `${leg.from.name} → ${leg.to.name} · ETA ${eta(leg.eta)}`,
    });
  }
  return tier;
}

/** Interstellar contacts are outside the plotted orbits for most of their voyage. */
function contact(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  ship: Ship,
  layout: ReturnType<typeof systemLayout>,
  boxes: LabelBox[],
) {
  const inbound = ship.destination === f.star.id;
  const far = f.sim.stars.find(
    (s) => s.id === (inbound ? ship.origin : ship.destination),
  );
  if (!far) return;
  const travel = distanceLY(f.star, far),
    d = travel * (inbound ? 1 - ship.progress : ship.progress);
  const angle = Math.atan2(far.y - f.star.y, far.x - f.star.x);
  const x = clamp(
      layout.cx + (layout.extent + 14) * Math.cos(angle),
      f.w < 560 ? 32 : 55,
      f.w - 40,
    ),
    y = clamp(
      layout.cy + (layout.extent * layout.tilt + 14) * Math.sin(angle),
      72,
      f.h - 70,
    );
  const selected = ship.id === f.selectedVesselId;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle + (inbound ? Math.PI : 0));
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.moveTo(5, 0);
  ctx.lineTo(-3, -3);
  ctx.lineTo(-1, 0);
  ctx.lineTo(-3, 3);
  ctx.fill();
  ctx.strokeStyle = "rgba(248,201,146,.65)";
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(7, -5);
  ctx.lineTo(11, 0);
  ctx.lineTo(7, 5);
  ctx.stroke();
  ctx.restore();
  f.targets.push({
    kind: "ship",
    id: ship.id,
    x,
    y,
    r: 11,
    label: `${ship.name} · ${d.toFixed(2)} ly ${inbound ? "out" : "away"} · ETA ${eta((1 - ship.progress) * ship.totalYears)}`,
  });
  placeLabel(
    ctx,
    f,
    { x, y },
    8,
    `${inbound ? "Inbound" : "Outbound"} · ${ship.name}`,
    `${d.toFixed(2)} ly out · ETA ${eta((1 - ship.progress) * ship.totalYears)}`,
    boxes,
    "#dec5a2",
    selected,
  );
}
export function drawSystem(ctx: CanvasRenderingContext2D, f: AtlasFrame) {
  if (f.systemAlpha <= 0.001 || !f.star) return;
  ctx.save();
  ctx.globalAlpha *= clamp(f.systemAlpha, 0, 1);
  const seed = hash(`${f.sim.seed}/${f.star.id}`),
    layout = systemLayout(f),
    compact = f.w < 560;
  sky(ctx, f, seed);
  if (f.star.destroyed) {
    const remnantRadius =
      clamp(Math.min(f.w, f.h) * 0.175, 36, 107) * Math.pow(f.systemZoom, 0.58);
    drawRemnant(ctx, layout.cx, layout.cy, remnantRadius, seed, f.motionTime);
    ctx.fillStyle = "#c2a39c";
    ctx.font = `14px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(
      `${f.star.name} · Supernova remnant`,
      layout.cx,
      layout.cy + remnantRadius * 1.52,
    );
    ctx.restore();
    return;
  }
  const points = f.worlds.map((w, i) => ({ w, p: systemOrbitPoint(f, i) }));
  for (const { w } of points) orbit(ctx, f, w, w.index === f.focusWorldIndex);
  belt(ctx, f, seed);
  const sunR = drawSun(ctx, f);
  const boxes: LabelBox[] = points.map(({ p }) => ({
    x: p.x - p.r,
    y: p.y - p.r,
    w: p.r * 2,
    h: p.r * 2,
  }));
  boxes.push({
    x: layout.cx - sunR,
    y: layout.cy - sunR,
    w: sunR * 2,
    h: sunR * 2,
  });
  for (const { w, p } of points) {
    planet(ctx, f, w, p, w.index === f.focusWorldIndex);
    f.targets.push({
      kind: "world",
      id: w.id,
      worldIndex: w.index,
      x: p.x,
      y: p.y,
      r: Math.max(10, p.r + 3),
      label: `${w.name} · ${w.type}`,
    });
  }
  const transfer = transferRoutes(ctx, f);
  if (transfer) {
    const { leg, h } = transfer;
    const selected = h.id === f.selectedVesselId;
    placeLabel(
      ctx,
      f,
      leg.pos,
      9,
      selected ? h.name : `${leg.from.name} → ${leg.to.name}`,
      selected
        ? `${leg.from.name} → ${leg.to.name} · ETA ${eta(leg.eta)}`
        : `ETA ${eta(leg.eta)}`,
      boxes,
      CYAN,
      true,
    );
  }
  const sorted = points
    .slice()
    .sort(
      (a, b) =>
        Number(b.w.index === f.focusWorldIndex) -
          Number(a.w.index === f.focusWorldIndex) ||
        b.w.radiusKm - a.w.radiusKm,
    );
  for (const { w, p } of sorted) {
    const focus = w.index === f.focusWorldIndex;
    const sub =
      focus || (!compact && f.systemZoom > 1.3)
        ? `${w.radiusAU.toFixed(w.radiusAU < 1 ? 2 : 1)} AU · ${w.type}`
        : "";
    placeLabel(
      ctx,
      f,
      p,
      p.r + (focus ? 3 : 0),
      w.name,
      sub,
      boxes,
      focus ? "#d2f5ee" : SILVER,
      focus,
    );
  }
  placeLabel(
    ctx,
    f,
    { x: layout.cx, y: layout.cy },
    sunR + 3,
    f.star.name,
    compact ? "" : f.star.type,
    boxes,
    GOLD,
    true,
  );
  const contacts = f.sim.ships.filter(
    (s) => s.origin === f.star.id || s.destination === f.star.id,
  );
  // One off-chart contact preserves legibility, with the selected vessel taking precedence.
  const featured =
    contacts.find((s) => s.id === f.selectedVesselId) ??
    contacts.find((s) => s.destination === f.star.id) ??
    contacts[0];
  if (featured) contact(ctx, f, featured, layout, boxes);
  ctx.restore();
}
