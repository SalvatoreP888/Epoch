/** Equirectangular surfaces shared by the orrery and close planetary views. */
import type { World } from "../worlds";
import { assetUrl } from "../assetUrl";

type RGB = readonly [number, number, number];
interface Texture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
interface SurfaceCache {
  canvas: HTMLCanvasElement;
  texture: Texture;
  angle: number;
  lastDraw: number;
  weatherTime: number;
  size: number;
  pixels: ImageData;
}
const textures = new Map<string, Texture>();
const globes = new Map<string, SurfaceCache>();
const TAU = Math.PI * 2;
const clamp = (n: number, low = 0, high = 1) =>
  Math.min(high, Math.max(low, n));
export function planetHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
function generator(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}
const noiseLattice = new Float32Array(65536);
const randomNoise = generator(615968);
for (let i = 0; i < noiseLattice.length; i++) noiseLattice[i] = randomNoise();
function noise(x: number, y: number, z: number) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z);
  let fx = x - ix,
    fy = y - iy,
    fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const idx = ix + iy * 173 + iz * 2297;
  const a = noiseLattice[idx & 65535],
    b = noiseLattice[(idx + 173) & 65535],
    c = noiseLattice[(idx + 2297) & 65535],
    d = noiseLattice[(idx + 2470) & 65535];
  const ab = a + (noiseLattice[(idx + 1) & 65535] - a) * fx,
    bb = b + (noiseLattice[(idx + 174) & 65535] - b) * fx;
  const cb = c + (noiseLattice[(idx + 2298) & 65535] - c) * fx,
    db = d + (noiseLattice[(idx + 2471) & 65535] - d) * fx;
  return (ab + (bb - ab) * fy) * (1 - fz) + (cb + (db - cb) * fy) * fz;
}
function fbm(x: number, y: number, z: number) {
  let v = 0,
    strength = 0.54;
  for (let i = 0; i < 5; i++) {
    v += noise(x, y, z) * strength;
    const rx = x * 1.91 - y * 0.54,
      ry = y * 1.91 + x * 0.54;
    x = rx + 37;
    y = ry + 15;
    z = z * 2.05 + 53;
    strength *= 0.48;
  }
  return v;
}
function mix(a: RGB, b: RGB, t: number): RGB {
  t = clamp(t);
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}
const earthBlue: RGB = [19, 65, 105],
  oceanShelf: RGB = [58, 134, 146],
  coast: RGB = [183, 168, 111],
  forest: RGB = [46, 88, 69],
  mountain: RGB = [132, 127, 112],
  snow: RGB = [212, 226, 226];
const moonDark: RGB = [66, 67, 66],
  moonBright: RGB = [183, 175, 154];
const rustDark: RGB = [95, 44, 28],
  rustBright: RGB = [219, 143, 81];
const frostDark: RGB = [50, 95, 121],
  frostBright: RGB = [199, 225, 228];
const magmaDark: RGB = [44, 34, 39],
  magmaBright: RGB = [255, 128, 48];
const gasDark: RGB = [100, 65, 48],
  gasBright: RGB = [229, 199, 159];
const iceGiantDark: RGB = [32, 85, 120],
  iceGiantBright: RGB = [102, 199, 208];
const observedSurfaces: Record<string, string> = {
  Earth: assetUrl("assets/worlds/earth-day.jpg"),
  Mars: assetUrl("assets/worlds/mars-day.webp"),
  Mercury: assetUrl("assets/worlds/mercury-day.webp"),
};
const observations = new Map<string, Texture>();
const requestedMaps = new Set<string>();
const observationListeners = new Map<string, Set<() => void>>();
export function observedMapPath(world: World) {
  return world.id.startsWith("sol-world-")
    ? observedSurfaces[world.name]
    : undefined;
}
export function observedTexture(world: World) {
  const asset = observedMapPath(world);
  if (!asset) return undefined;
  if (requestedMaps.has(asset)) return observations.get(asset);
  requestedMaps.add(asset);
  const image = new Image();
  image.onload = () => {
    const c = document.createElement("canvas");
    c.width = image.width;
    c.height = image.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(image, 0, 0);
    observations.set(asset, {
      width: c.width,
      height: c.height,
      data: ctx.getImageData(0, 0, c.width, c.height).data,
    });
  };
  image.addEventListener("load", () => {
    const listeners = observationListeners.get(asset);
    if (listeners) for (const paint of listeners) paint();
    observationListeners.delete(asset);
  });
  image.onerror = () => observationListeners.delete(asset);
  image.src = asset;
  return undefined;
}
function addImpactTerrain(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  world: World,
  random: () => number,
) {
  const scale = width / 640;
  const exposed = world.type === "Rocky world";
  const icy = world.type === "Ice world",
    volcanic = world.type === "Lava world";
  // Erosion, resurfacing and regolith change which impacts preserve their rim or ejecta.
  const count = exposed ? 218 : icy ? 94 : volcanic ? 22 : 62;
  for (let n = 0; n < count; n++) {
    const cx = random() * width,
      cy = (0.05 + (0.9 * Math.acos(2 * random() - 1)) / Math.PI) * height;
    const radius =
      (0.84 + Math.pow(random(), 3.7) * (exposed ? 15.5 : 12.4)) * scale;
    const agedBasin = radius > 8 * scale;
    const age = clamp(
      (agedBasin ? 0.42 : 0.05) +
        random() * (exposed ? 0.71 : 0.87) +
        (exposed ? 0 : 0.15),
    );
    const depth = (0.12 + 0.22 * random()) * (1 - age * 0.86);
    const flatten = 0.74 + 0.25 * random(),
      bearing = random() * TAU;
    const ca = Math.cos(bearing),
      sa = Math.sin(bearing);
    const lonStretch = 1 / Math.max(0.17, Math.sin((Math.PI * cy) / height));
    const erosionSeed = random() * 127,
      mineral = (random() - 0.51) * 0.12;
    const centerPeak = radius > 6 * scale && random() > 0.59;
    const rimWidth = 0.044 + 0.16 * age + 0.04 * random();
    const rayAngle = random() * TAU;
    const freshRay = exposed && age < 0.28 && radius > 1.9 * scale;
    const outer = freshRay ? 1.85 : 1.42;
    for (
      let y = Math.max(0, Math.floor(cy - radius * outer));
      y < Math.min(height, cy + radius * outer + 1);
      y++
    ) {
      const sy = (y - cy) / radius;
      for (
        let x = Math.floor(cx - radius * outer * lonStretch);
        x <= cx + radius * outer * lonStretch;
        x++
      ) {
        const sx = (x - cx) / (radius * lonStretch);
        const jx = sx * ca + sy * sa,
          jy = (sy * ca - sx * sa) / flatten;
        const d = Math.hypot(jx, jy);
        if (d > outer) continue;
        const wear = noise(
          jx * 3.1 + erosionSeed,
          jy * 3.4 + 1,
          erosionSeed * 0.6,
        );
        const localRim =
          0.92 +
          0.12 * (wear - 0.5) +
          0.065 * Math.sin(jx * 3 + jy * 2 + bearing);
        const q = (d - localRim) / rimWidth;
        const relief = Math.exp(-q * q * 1.6);
        const facing = (-sx * 0.79 - sy * 0.38) / Math.max(0.2, d);
        const breakup = clamp((wear - 0.19) * 1.65) * (agedBasin ? 0.66 : 1);
        const incline = -q * relief * facing;
        const excavation = Math.exp(-d * d * (agedBasin ? 1.7 : 3.0));
        let value =
          depth *
            (incline * 1.55 * breakup - excavation * (0.2 + 0.34 * wear)) +
          mineral * excavation;
        if (centerPeak)
          value +=
            (0.08 - 0.045 * age) *
            Math.exp(-(jx * jx * 26 + jy * jy * 32)) *
            (0.55 + wear);
        if (freshRay && d > 0.95) {
          const a = Math.atan2(jy, jx) + rayAngle;
          const jets =
            Math.max(
              0,
              Math.sin(a * 9.4 + 0.64 * Math.sin(a * 4) + wear * 1.1),
            ) ** 7;
          value += 0.09 * jets * (1 - clamp((d - 0.95) / 0.87)) * (1 - age);
        }
        const ix = (y * width + (((x % width) + width) % width)) * 4;
        const factor = 1 + value;
        data[ix] *= factor;
        data[ix + 1] *= factor;
        data[ix + 2] *= factor;
      }
    }
  }
}

function proceduralTexture(world: World, seed: number, small = false): Texture {
  const width = small ? 160 : 640,
    height = width / 2,
    data = new Uint8ClampedArray(width * height * 4);
  const r = generator(seed),
    dx = r() * 120,
    dy = r() * 120,
    dz = r() * 120;
  const gas = world.type === "Gas giant" || world.type === "Ice giant",
    ice = world.type === "Ice world",
    lava = world.type === "Lava world",
    desert = world.type === "Desert world",
    hab = world.type === "Terrestrial world" || world.type === "Ocean world";
  const gasLow: RGB =
    world.name === "Neptune"
      ? [22, 54, 145]
      : world.name === "Uranus"
        ? [58, 131, 146]
        : world.name === "Saturn"
          ? [140, 122, 84]
          : world.type === "Ice giant"
            ? iceGiantDark
            : gasDark;
  const gasHigh: RGB =
    world.name === "Neptune"
      ? [91, 152, 235]
      : world.name === "Uranus"
        ? [170, 224, 220]
        : world.name === "Saturn"
          ? [239, 222, 167]
          : world.type === "Ice giant"
            ? iceGiantBright
            : gasBright;
  const dlong = new Float32Array(width),
    slong = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    dlong[x] = Math.cos((TAU * x) / width);
    slong[x] = Math.sin((TAU * x) / width);
  }
  const spot = world.name === "Jupiter" || world.name === "Neptune";
  const stormX = spot
    ? (surfaceAngle(world, 2200) / TAU + 0.465) % 1
    : r() * 0.6 + 0.1;
  const stormY = world.name === "Jupiter" ? 0.62 : 0.42 + r() * 0.25;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height,
      lat = (0.5 - v) * Math.PI,
      ny = Math.sin(lat),
      ring = Math.cos(lat);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width,
        nx = dlong[x] * ring,
        nz = slong[x] * ring;
      const a = nx * 2.65 + dx,
        b = ny * 2.65 + dy,
        c = nz * 2.65 + dz;
      const warp = noise(a * 0.62 + 27, b * 0.62, c * 0.62) * 2.2;
      const shape = fbm(a + warp, b + 0.7 * warp, c + 0.25 * warp);
      const detail = noise(a * 28, b * 28, c * 28);
      let emissive = 0;
      let rgb: RGB,
        relief = 1 + (detail - 0.5) * 0.1;
      if (gas) {
        const span = u - stormX - Math.round(u - stormX);
        const sx = span * (spot ? 27 : 12),
          sy = (v - stormY - span * 0.07) * (spot ? 37 : 31),
          dist = sx * sx + sy * sy;
        const swirl =
          dist < 2.5
            ? Math.sin(Math.sqrt(dist) * 13 - Math.atan2(sy, sx)) *
              Math.exp(-dist) *
              0.35
            : 0;
        const band = v * 57 + 5 * shape + swirl,
          grain =
            0.53 +
            0.21 * Math.sin(band) +
            0.12 * Math.sin(band * 2.07 + 1.6) +
            0.1 * Math.sin(v * 157 + shape * 8) +
            0.16 * (shape - 0.5) +
            swirl * 0.3;
        rgb = mix(
          gasLow,
          gasHigh,
          world.name === "Uranus" ? 0.34 + grain * 0.39 : grain,
        );
        if (spot && dist < 2) {
          const edge = Math.sqrt(dist) + (shape - 0.5) * 0.21;
          const twist = 1.9 * Math.exp(-dist * 0.85);
          const vx = sx * Math.cos(twist) - sy * Math.sin(twist),
            vy = sx * Math.sin(twist) + sy * Math.cos(twist);
          const stream = fbm(vx * 1.7 + 37, vy * 5 + dy, shape * 2.4);
          const pigment: RGB =
            world.name === "Jupiter"
              ? mix([156, 78, 50], [230, 157, 103], 0.32 + stream * 0.43)
              : mix([16, 45, 103], [62, 95, 155], stream * 0.55);
          rgb = mix(rgb, pigment, clamp((1.05 - edge) * 4) * 0.92);
          const collar = Math.exp(-((edge - 1.06) ** 2) * 81);
          rgb = mix(
            rgb,
            world.name === "Jupiter" ? [224, 198, 160] : [140, 169, 216],
            collar * 0.48,
          );
        }
        relief +=
          0.12 * (noise(a * 12 + Math.sin(b * 3), b * 24, c * 12) - 0.5);
      } else if (hab) {
        const sea = world.type === "Ocean world" ? 0.54 : 0.485,
          elevation = (shape - sea) * 5;
        if (elevation < 0)
          rgb = mix(earthBlue, oceanShelf, Math.exp(elevation * 9) * 0.75);
        else if (elevation < 0.09) rgb = mix(coast, forest, elevation * 11.1);
        else
          rgb = mix(
            forest,
            mountain,
            (elevation - 0.08) * 1.8 + noise(a * 4, b * 4, c * 4) * 0.27,
          );
        const pole = clamp((Math.abs(ny) - 0.84 + (shape - 0.5) * 0.4) * 9);
        if (pole > 0) rgb = mix(rgb, snow, pole);
        // Close views carry their own wind-driven cloud deck.
        if (small) {
          const cloud = fbm(a * 1.65 + ny * 1.9, b * 1.1 + 8, c * 1.65 + 57);
          rgb = mix(rgb, snow, clamp((cloud - 0.51) * 6.8) * 0.68);
        }
      } else if (lava) {
        const fissure = Math.abs(shape - 0.49),
          heat =
            Math.exp(-fissure * 133) * clamp((noise(a, b, c) - 0.31) * 2.5);
        emissive = heat;
        rgb = mix(
          mix(magmaDark, [107, 77, 58], shape * 0.95),
          magmaBright,
          heat,
        );
      } else {
        const heightBand = clamp((shape - 0.27) * 2.3 + detail * 0.14);
        rgb = ice
          ? mix(frostDark, frostBright, heightBand)
          : desert || world.name === "Mars"
            ? mix(rustDark, rustBright, heightBand)
            : mix(moonDark, moonBright, heightBand);
        if (!ice) {
          // Broken escarpments cross otherwise smooth highlands. Their widths and deposit colors
          // follow the underlying continental field, rather than repeating at fixed latitudes.
          const district = noise(a * 0.49 + dz, b * 0.52, c * 0.6 + 14);
          const strata = fbm(
            a * 2.1 + warp,
            b * 1.35 + 18,
            c * 2 + district * 2.3,
          );
          const contour = strata - (0.37 + 0.18 * district);
          const scarp =
            Math.exp(-Math.abs(contour) * 103) * clamp((district - 0.29) * 2.8);
          const slope =
            noise(a * 11 + 0.11, b * 11 + 0.06, c * 11) -
            noise(a * 11 - 0.11, b * 11 - 0.06, c * 11);
          relief +=
            slope * (desert ? 0.18 : 0.29) - scarp * (desert ? 0.18 : 0.14);
          const floor =
            clamp((0.47 - shape) * 5) * clamp((0.64 - district) * 2);
          rgb = mix(
            rgb,
            desert || world.name === "Mars" ? [151, 101, 67] : [70, 72, 73],
            floor * (desert ? 0.27 : 0.36),
          );
        }
        if (world.name === "Mars") {
          const caps = clamp((Math.abs(ny) - 0.9 + (shape - 0.5) * 0.2) * 17);
          rgb = mix(rgb, [215, 203, 185], caps * 0.83);
        }
        if (world.name === "Venus") {
          const clouds = fbm(a * 2 + ny * 5, b, c);
          rgb = mix(
            [131, 91, 50],
            [235, 200, 127],
            0.38 + clouds * 0.6 + Math.sin(v * 23 + shape * 5) * 0.13,
          );
        }
        if (ice) {
          const fracture = Math.exp(-Math.abs(shape - 0.46) * 200);
          relief -= 0.42 * fracture;
        }
        if (desert) {
          relief +=
            0.07 * Math.sin((shape + noise(a * 3, b * 3, c * 3) * 0.19) * 89);
        }
      }
      const i = (y * width + x) * 4;
      data[i] = rgb[0] * relief;
      data[i + 1] = rgb[1] * relief;
      data[i + 2] = rgb[2] * relief;
      data[i + 3] = lava ? emissive * 255 : 255;
    }
  }
  if (!gas && !hab && world.name !== "Venus")
    addImpactTerrain(data, width, height, world, r);
  return { width, height, data };
}
export function textureFor(world: World, seed: number, small: boolean) {
  const observed = observedTexture(world);
  if (observed) return observed;
  const key = world.id + "|" + seed + "|" + (small ? 1 : 0);
  let texture = textures.get(key);
  if (!texture) {
    texture = proceduralTexture(
      world,
      planetHash(world.id + "|" + seed),
      small,
    );
    if (textures.size >= 36) textures.delete(textures.keys().next().value!);
    textures.set(key, texture);
  }
  return texture;
}
/** Surface longitudes and drawing share a phase so markers follow the rotating globe. */
export function surfaceAngle(world: World, year: number) {
  return (
    (world.name === "Earth" ? 1.24 : (planetHash(world.id) % 628) / 100) +
    (year - 2200) *
      (world.name === "Venus"
        ? -0.011
        : world.type.includes("giant")
          ? 0.071
          : 0.036)
  );
}
export function surfacePoint(lon: number, lat: number, angle: number) {
  const azimuth = lon - angle,
    cos = Math.cos(lat);
  return {
    x: Math.sin(azimuth) * cos,
    y: -Math.sin(lat),
    depth: Math.cos(azimuth) * cos,
  };
}
// Projection geometry is independent of the world and reused across animation frames.
interface Projection {
  lon: Float32Array;
  lat: Float32Array;
  light: Float32Array;
  air: Float32Array;
  opacity: Uint8Array;
}
const projections = new Map<number, Projection>();
function getProjection(size: number) {
  const cached = projections.get(size);
  if (cached) return cached;
  const count = size * size,
    lon = new Float32Array(count),
    lat = new Float32Array(count),
    light = new Float32Array(count),
    air = new Float32Array(count),
    opacity = new Uint8Array(count);
  const radius = size / 2 - 1;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x,
        nx = (x - size / 2 + 0.5) / radius,
        ny = (size / 2 - y - 0.5) / radius,
        dist = nx * nx + ny * ny;
      if (dist >= 1) continue;
      const nz = Math.sqrt(1 - dist),
        dot = -nx * 0.72 + ny * 0.32 + nz * 0.42;
      lon[i] = Math.atan2(nx, nz) / TAU;
      lat[i] = 0.5 - Math.asin(ny) / Math.PI;
      light[i] = 0.095 + Math.pow(clamp(dot * 1.12 + 0.13), 0.73) * 1.06;
      air[i] = Math.pow(1 - nz, 2.7) * (0.12 + 0.7 * clamp(dot + 0.32));
      opacity[i] = clamp((1 - Math.sqrt(dist)) * radius) * 255;
    }
  const proj = { lon, lat, light, air, opacity };
  if (projections.size >= 7)
    projections.delete(projections.keys().next().value!);
  projections.set(size, proj);
  return proj;
}
export function drawPlanetSurface(
  ctx: CanvasRenderingContext2D,
  world: World,
  seed: number,
  year: number,
  cx: number,
  cy: number,
  radius: number,
  time: number,
  weatherTime = 0,
) {
  const targetPixels = radius * 2 * (window.devicePixelRatio > 1 ? 1.18 : 1);
  const atmosphericSurface =
    world.type.includes("giant") || world.name === "Venus";
  const size =
    targetPixels < 50
      ? 48
      : targetPixels < 128
        ? 96
        : targetPixels < 230
          ? 192
          : atmosphericSurface
            ? targetPixels < 900
              ? 352
              : 448
            : targetPixels < 590
              ? 448
              : targetPixels < 760
                ? 640
                : 832;
  const id = world.id + "|" + seed + "|" + size,
    texture = textureFor(world, seed, size <= 96),
    angle = surfaceAngle(world, year);
  let entry = globes.get(id);
  if (!entry) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    entry = {
      canvas,
      texture,
      angle: NaN,
      lastDraw: -Infinity,
      weatherTime: NaN,
      size,
      pixels: canvas.getContext("2d")!.createImageData(size, size),
    };
    if (size > 192) {
      const big = Array.from(globes.entries()).filter(([, g]) => g.size > 192);
      if (big.length >= 3) globes.delete(big[0][0]);
    } else if (globes.size >= 42) globes.delete(globes.keys().next().value!);
    globes.set(id, entry);
  }
  const jets = size >= 192 && atmosphericSurface;
  const lava = world.type === "Lava world";
  const liveMaterial =
    (jets || lava) && Math.abs(weatherTime - entry.weatherTime) >= 0.14;
  if (
    !Number.isFinite(entry.angle) ||
    entry.texture !== texture ||
    ((Math.abs(angle - entry.angle) > 0.002 || liveMaterial) &&
      time - entry.lastDraw > (size > 448 ? 145 : 105))
  ) {
    const projection = getProjection(size),
      surfaceCtx = entry.canvas.getContext("2d")!,
      out = entry.pixels,
      pixels = out.data;
    const turn = angle / TAU + 0.5,
      tw = texture.width,
      th = texture.height,
      src = texture.data,
      airTint =
        world.type === "Desert world"
          ? [238, 151, 86]
          : world.type === "Lava world"
            ? [255, 117, 60]
            : world.type === "Rocky world" && world.name !== "Mars"
              ? [30, 35, 42]
              : [104, 177, 232];
    // Neighboring jets advect in opposite directions. Offsets are constant across a scanline.
    const shear = new Float32Array(size);
    if (jets) {
      const temperament =
        world.name === "Neptune" ? 1.6 : world.name === "Uranus" ? 0.52 : 1;
      for (let y = 0; y < size; y++) {
        const latitude = Math.asin(clamp(1 - ((y + 0.5) * 2) / size, -1, 1));
        const windPhase = weatherTime * 0.037 * temperament;
        // Bound the differential shear so long-running currents keep coherent vortices.
        const jet = latitude * 8 + 0.35 * Math.sin(latitude * 13);
        shear[y] =
          weatherTime * 0.00042 * temperament +
          0.035 * (Math.sin(windPhase + jet) - Math.sin(jet));
      }
    }
    for (let i = 0; i < projection.lon.length; i++) {
      if (!projection.opacity[i]) continue;
      const row = Math.floor(i / size);
      const u = projection.lon[i] + turn + shear[row],
        px = (u - Math.floor(u)) * tw,
        py = projection.lat[i] * (th - 1),
        tx = Math.min(tw - 1, Math.floor(px)),
        ty = Math.floor(py),
        source = (ty * tw + tx) * 4,
        outIdx = i * 4,
        light = projection.light[i],
        air = projection.air[i];
      if (size >= 448) {
        const right = tx === tw - 1 ? source - (tw - 1) * 4 : source + 4,
          down = ty < th - 1 ? tw * 4 : 0,
          fx = px - tx,
          fy = py - ty;
        for (let k = 0; k < 3; k++) {
          const a = src[source + k],
            b = src[right + k],
            c = src[source + k + down],
            d = src[right + k + down];
          pixels[outIdx + k] =
            ((a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy) * light +
            airTint[k] * air +
            (k === 2 ? 4 * (1 - light) : 0);
        }
      } else {
        pixels[outIdx] = src[source] * light + airTint[0] * air;
        pixels[outIdx + 1] = src[source + 1] * light + airTint[1] * air;
        pixels[outIdx + 2] =
          src[source + 2] * light + airTint[2] * air + 4 * (1 - light);
      }
      if (lava && src[source + 3] > 3) {
        const hot =
          src[source + 3] *
          (0.36 +
            0.1 * Math.sin(weatherTime * 0.65 + tx * 0.048 + ty * 0.035)) *
          (1.15 - light * 0.42);
        pixels[outIdx] += hot;
        pixels[outIdx + 1] += hot * 0.31;
        pixels[outIdx + 2] += hot * 0.04;
      }
      pixels[outIdx + 3] = projection.opacity[i];
    }
    surfaceCtx.putImageData(out, 0, 0);
    entry.angle = angle;
    entry.lastDraw = time;
    entry.weatherTime = weatherTime;
    entry.texture = texture;
  }
  ctx.drawImage(entry.canvas, cx - radius, cy - radius, radius * 2, radius * 2);
}

interface WeatherDeck {
  map: Uint8Array;
  canvas: HTMLCanvasElement;
  pixels: ImageData;
  angle: number;
  time: number;
}
const weatherDecks = new Map<string, WeatherDeck>();
const weatherMaps = new Map<string, Uint8Array>();
const CLOUD_WIDTH = 512;
const CLOUD_HEIGHT = CLOUD_WIDTH / 2;

/** A seamless cloud deck on the sphere. Local vortices bend the same flowing wind field as the surrounding fronts. */
function weatherMap(worldKey: string, earth: boolean) {
  const cached = weatherMaps.get(worldKey);
  if (cached) return cached;
  const rng = generator(planetHash(worldKey));
  const map = new Uint8Array(CLOUD_WIDTH * CLOUD_HEIGHT);
  const phase = rng() * 6;
  const drift = rng() * 53 + 10;
  const fronts = Array.from({ length: 6 }, (_, i) => ({
    longitude: earth && i === 0 ? 0.72 : rng(),
    latitude: earth && i === 0 ? 0.59 : 0.22 + rng() * 0.57,
    width: 0.015 + rng() * 0.018,
    height: 0.029 + rng() * 0.032,
    twist: (rng() < 0.5 ? -1 : 1) * (1.5 + rng()),
  }));
  for (let y = 0; y < CLOUD_HEIGHT; y++) {
    const lat = (y + 0.5) / CLOUD_HEIGHT;
    for (let x = 0; x < CLOUD_WIDTH; x++) {
      const u = x / CLOUD_WIDTH;
      let px = u,
        py = lat;
      for (const storm of fronts) {
        const dx =
          (u - storm.longitude - Math.round(u - storm.longitude)) / storm.width;
        const dy = (lat - storm.latitude) / storm.height;
        const d = dx * dx + dy * dy;
        if (d >= 6) continue;
        const a = storm.twist * Math.exp(-d * 0.63);
        px += (dx * (Math.cos(a) - 1) - dy * Math.sin(a)) * storm.width;
        py += (dx * Math.sin(a) + dy * (Math.cos(a) - 1)) * storm.height;
      }
      const longitude = px * TAU + 0.17 * Math.sin(py * 15 + phase);
      const latitude = (py - 0.5) * Math.PI,
        belt = Math.cos(latitude);
      const nx = Math.cos(longitude) * belt,
        ny = Math.sin(latitude),
        nz = Math.sin(longitude) * belt;
      const wave = noise(nx * 3.2 + drift, ny * 4, nz * 3.2) * 1.4;
      const mass = fbm(nx * 4.2 + drift, ny * 8.5 + wave, nz * 4.2 + wave);
      const thread = fbm(
        nx * 7 + ny * 4 + 31,
        ny * 15 + wave * 2,
        nz * 7 + drift,
      );
      const feather = noise(
        nx * 49 + ny * 7,
        ny * 63 + wave * 5,
        nz * 49 + drift,
      );
      const humidity = 0.11 * Math.cos(latitude * 7 + 0.7);
      map[y * CLOUD_WIDTH + x] =
        255 *
        clamp(
          (mass + 0.31 * thread + humidity * 0.35 + 0.09 * feather - 0.662) *
            4.6,
        );
    }
  }
  if (weatherMaps.size >= 6)
    weatherMaps.delete(weatherMaps.keys().next().value!);
  weatherMaps.set(worldKey, map);
  return map;
}

export function drawWeatherDeck(
  ctx: CanvasRenderingContext2D,
  world: World,
  seed: number,
  year: number,
  cx: number,
  cy: number,
  radius: number,
  motionTime: number,
) {
  if (
    world.type !== "Terrestrial world" &&
    world.type !== "Ocean world" &&
    world.type !== "Desert world"
  )
    return;
  const dust = world.type === "Desert world";
  const earth = world.name === "Earth";
  const size = radius < 140 ? 160 : radius < 380 ? 256 : 320;
  const worldKey = world.id + "|" + seed;
  const key = worldKey + "|" + size;
  let deck = weatherDecks.get(key);
  if (!deck) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    deck = {
      map: weatherMap(worldKey, earth),
      canvas,
      pixels: canvas.getContext("2d")!.createImageData(size, size),
      angle: NaN,
      time: NaN,
    };
    if (weatherDecks.size >= 4)
      weatherDecks.delete(weatherDecks.keys().next().value!);
    weatherDecks.set(key, deck);
  }
  const angle = surfaceAngle(world, year);
  if (
    !Number.isFinite(deck.time) ||
    Math.abs(angle - deck.angle) > 0.009 ||
    Math.abs(motionTime - deck.time) >= 0.115
  ) {
    const projection = getProjection(size),
      pixels = deck.pixels.data;
    const map = deck.map,
      turn = angle / TAU + 0.5;
    for (let row = 0; row < size; row++) {
      const center = row * size + Math.floor(size * 0.5);
      const v = projection.lat[center];
      const wind =
        motionTime *
        (dust ? 0.00085 : 0.00165) *
        (1.1 + 0.8 * Math.cos(v * Math.PI * 5.6));
      const y = v * (CLOUD_HEIGHT - 1),
        top = Math.floor(y) * CLOUD_WIDTH;
      const bottom = Math.min(
          top + CLOUD_WIDTH,
          (CLOUD_HEIGHT - 1) * CLOUD_WIDTH,
        ),
        fy = y - Math.floor(y);
      for (let x = 0; x < size; x++) {
        const i = row * size + x;
        if (!projection.opacity[i]) continue;
        const u = projection.lon[i] + turn + wind;
        const s = (u - Math.floor(u)) * CLOUD_WIDTH,
          left = Math.floor(s),
          right = (left + 1) % CLOUD_WIDTH,
          fx = s - left;
        const mass =
          (map[top + left] * (1 - fx) + map[top + right] * fx) * (1 - fy) +
          (map[bottom + left] * (1 - fx) + map[bottom + right] * fx) * fy;
        const q = i * 4,
          light = projection.light[i],
          air = projection.air[i];
        const shade = Math.min(1, light * 0.88 + air * 0.3 + 0.07);
        pixels[q] = (dust ? 234 : 231) * shade;
        pixels[q + 1] = (dust ? 175 : 239) * shade;
        pixels[q + 2] = (dust ? 107 : 247) * shade + (1 - shade) * 8;
        pixels[q + 3] =
          (mass * (dust ? 0.32 : earth ? 0.56 : 0.78) * projection.opacity[i]) /
          255;
      }
    }
    deck.canvas.getContext("2d")!.putImageData(deck.pixels, 0, 0);
    deck.angle = angle;
    deck.time = motionTime;
  }
  ctx.drawImage(deck.canvas, cx - radius, cy - radius, radius * 2, radius * 2);
}

function renderThumbnail(
  canvas: HTMLCanvasElement,
  world: World,
  seed: number,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width,
    h = canvas.height,
    cx = w / 2,
    cy = h / 2,
    r = Math.min(w, h) * 0.4;
  ctx.clearRect(0, 0, w, h);
  const ringed =
    world.name === "Saturn" ||
    (world.radiusKm > 13000 &&
      world.traits.some((trait) => /ring/i.test(trait)));
  if (ringed) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.3);
    ctx.strokeStyle = "#a59b7d";
    ctx.lineWidth = Math.max(1, r * 0.12);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.34, r * 0.3, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  drawPlanetSurface(ctx, world, seed, 2200, cx, cy, r, performance.now());
  if (ringed) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.3);
    ctx.strokeStyle = "#b4a687";
    ctx.lineWidth = Math.max(1, r * 0.12);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.34, r * 0.3, 0, 0, Math.PI);
    ctx.stroke();
    ctx.restore();
  }
}

export function paintWorldThumbnail(
  canvas: HTMLCanvasElement,
  world: World,
  seed: number,
) {
  const paint = () => renderThumbnail(canvas, world, seed);
  paint();
  const asset = world.id.startsWith("sol-world-")
    ? observedSurfaces[world.name]
    : undefined;
  if (!asset || observations.has(asset)) return;
  const listeners = observationListeners.get(asset) ?? new Set<() => void>();
  observationListeners.set(asset, listeners);
  listeners.add(paint);
  return () => {
    listeners.delete(paint);
  };
}
