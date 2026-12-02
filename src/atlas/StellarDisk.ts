import type { AtlasFrame } from "./types";
import {
  buildDisk,
  cellSide,
  width,
  height,
  pigments,
  randomSource,
  resolution,
  smooth,
  type Disk,
} from "./StellarPopulations";

const TAU = Math.PI * 2;
let disk: Disk | undefined;
let pending: Worker | undefined;
function dispose(field: Disk | undefined) {
  if (!field) return;
  for (const slice of field.slices)
    if ("close" in slice.image) slice.image.close();
}
function populationFor(seed: number) {
  if (disk && disk.seed === seed) return disk;
  pending?.terminate();
  pending = undefined;
  dispose(disk);
  detailCells.clear();
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") {
    return (disk = buildDisk(seed));
  }
  disk = buildDisk(seed, 0.035);
  try {
    const worker = new Worker(
      new URL("./stellarPopulation.worker.ts", import.meta.url),
      { type: "module" },
    );
    pending = worker;
    worker.onmessage = (event: MessageEvent<Disk>) => {
      if (pending !== worker || disk?.seed !== seed) {
        dispose(event.data);
        return;
      }
      dispose(disk);
      disk = event.data;
      worker.terminate();
      pending = undefined;
      detailCells.clear();
      if (detailPlate) detailPlate.key = "";
    };
    worker.onerror = () => {
      worker.terminate();
      if (pending !== worker || disk?.seed !== seed) return;
      pending = undefined;
      dispose(disk);
      disk = buildDisk(seed);
      detailCells.clear();
      if (detailPlate) detailPlate.key = "";
    };
  } catch {
    dispose(disk);
    disk = buildDisk(seed);
  }
  pending?.postMessage(seed);
  return disk;
}

const glints = new Map<number, HTMLCanvasElement>();
function glint(pigment: number) {
  let sprite = glints.get(pigment);
  if (sprite) return sprite;
  sprite = document.createElement("canvas");
  sprite.width = sprite.height = 32;
  const ctx = sprite.getContext("2d")!;
  const tint = pigments[pigment].join(",");
  const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
  gradient.addColorStop(0, "rgba(250,244,228,.94)");
  gradient.addColorStop(0.08, `rgba(${tint},.9)`);
  gradient.addColorStop(0.16, `rgba(${tint},.3)`);
  gradient.addColorStop(0.43, `rgba(${tint},.07)`);
  gradient.addColorStop(1, `rgba(${tint},0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 32);
  glints.set(pigment, sprite);
  return sprite;
}

// Sector views draw only the visible spatial cells. A compact, antialiased
// particle buffer avoids thousands of canvas state changes during a pan.
type Projection = {
  cx: number;
  cy: number;
  sx: number;
  sy: number;
  altitude: number;
};
let detailPlate:
  | {
      image: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      pixels: ImageData;
      words: Uint32Array;
      key: string;
    }
  | undefined;
const packedInk = pigments.map(([r, g, b]) => r | (g << 8) | (b << 16));
function stamp(
  words: Uint32Array,
  index: number,
  color: number,
  intensity: number,
) {
  const prior = words[index],
    alpha = prior >>> 24;
  const mixed = Math.min(255, alpha + intensity * (1 - alpha / 255));
  words[index] =
    ((intensity > alpha ? color : prior & 0xffffff) | (mixed << 24)) >>> 0;
}
interface SurveyCell {
  stars: Float32Array;
}
const detailCells = new Map<string, SurveyCell>();
function localPopulation(field: Disk, x: number, y: number) {
  const u = x / 40 + 31.5,
    v = y / 40 + 31.5,
    ix = Math.floor(u),
    iy = Math.floor(v);
  if (ix < 0 || ix >= 63 || iy < 0 || iy >= 63) return 0;
  const dx = u - ix,
    dy = v - iy,
    p = field.population,
    j = iy * 64 + ix;
  const count =
    (p[j] * (1 - dx) + p[j + 1] * dx) * (1 - dy) +
    (p[j + 64] * (1 - dx) + p[j + 65] * dx) * dy;
  return Math.min(1, Math.log1p(count * 0.055) / 3.2);
}
function subfield(
  field: Disk,
  tier: number,
  ix: number,
  iy: number,
  side: number,
) {
  const key = [field.seed, tier, ix, iy].join("/");
  let cell = detailCells.get(key);
  if (cell) return cell;
  const random = randomSource(
    field.seed ^
      Math.imul(tier + 19, 41311) ^
      Math.imul(ix + 1374, 73856093) ^
      Math.imul(iy - 798, 19349663),
  );
  const mass = localPopulation(field, (ix + 0.5) * side, (iy + 0.5) * side);
  const count = Math.round((13 + 69 * mass) * (0.75 + random() * 0.55));
  const density = new Float32Array(count * 4);
  const x0 = random(),
    y0 = random(),
    a = random() * TAU;
  const ca = Math.cos(a),
    sa = Math.sin(a);
  const nest = random() < 0.31 + 0.27 * mass;
  for (let i = 0; i < count; i++) {
    let x = random(),
      y = random();
    if (nest && i % 3 !== 0) {
      const along = (random() + random() - 1) * 0.47,
        across = (random() + random() + random() - 1.5) * 0.067;
      x = x0 + ca * along - sa * across;
      y = y0 + sa * along + ca * across;
    }
    density[i * 4] = (ix + x) * side;
    density[i * 4 + 1] = (iy + y) * side;
    density[i * 4 + 2] = (0.22 + 0.8 * mass) * (0.12 + random() ** 2 * 0.82);
    density[i * 4 + 3] =
      nest && i % 3 !== 0
        ? chooseBlue(random())
        : Math.floor(random() * pigments.length);
  }
  cell = { stars: density };
  if (detailCells.size >= 720)
    detailCells.delete(detailCells.keys().next().value!);
  detailCells.set(key, cell);
  return cell;
}
const chooseBlue = (sample: number) =>
  [2, 3, 4, 4, 5, 7][Math.floor(sample * 6)];
function resolveFaintMembers(
  field: Disk,
  frame: AtlasFrame,
  words: Uint32Array,
  width: number,
  height: number,
  density: number,
) {
  const { w, h, scale } = frame;
  const origin = frame.project(0, 0);
  // At local scales the most distant stars have reached their angular limit.
  // Successive orders stay anchored as fainter members of an association resolve.
  const angularScale = scale / (1 + scale / 165);
  const vertical = (frame.project(0, 1).y - origin.y) / scale;
  const observerX = (w * 0.5 - origin.x) / scale,
    observerY = (h * 0.5 - origin.y) / (scale * vertical);
  const tiers = [
    [64, 2.1, 4.1, 9, 19],
    [16, 7, 15, 36, 76],
    [4.1, 27, 58, 138, 320],
    [1.4, 93, 155, 380, 540],
  ];
  for (let tier = 0; tier < tiers.length; tier++) {
    const [side, enter, visible, exit, end] = tiers[tier];
    const weight =
      smooth(enter, visible, angularScale) *
      (1 - smooth(exit, end, angularScale));
    if (weight < 0.001) continue;
    const sx = angularScale * (0.83 + 0.043 * tier),
      sy = sx * vertical,
      cx = w * 0.5 - observerX * sx,
      cy = h * 0.5 - observerY * sy;
    const left = Math.floor(-cx / sx / side) - 1,
      right = Math.floor((w - cx) / sx / side) + 1;
    const top = Math.floor(-cy / sy / side) - 1,
      bottom = Math.floor((h - cy) / sy / side) + 1;
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const points = subfield(field, tier, x, y, side).stars;
        for (let i = 0; i < points.length; i += 4) {
          const px = (cx + sx * points[i]) * density,
            py = (cy + sy * points[i + 1]) * density;
          if (px < 0 || py < 0 || px >= width - 1 || py >= height - 1) continue;
          const dx = px - Math.floor(px),
            dy = py - Math.floor(py);
          const offset = Math.floor(py) * width + Math.floor(px);
          const value = points[i + 2] * weight * 225 * density,
            ink = packedInk[points[i + 3]];
          stamp(words, offset, ink, value * (1 - dx) * (1 - dy));
          stamp(words, offset + 1, ink, value * dx * (1 - dy));
          stamp(words, offset + width, ink, value * (1 - dx) * dy);
          stamp(words, offset + width + 1, ink, value * dx * dy);
        }
      }
  }
}
function drawResolved(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  field: Disk,
  positions: Projection[],
) {
  const { w, h } = frame;
  const density = Math.min(frame.dpr, 1.35, Math.sqrt(1_600_000 / (w * h)));
  const width = Math.max(1, Math.round(w * density)),
    height = Math.max(1, Math.round(h * density));
  if (
    !detailPlate ||
    detailPlate.image.width !== width ||
    detailPlate.image.height !== height
  ) {
    const image = document.createElement("canvas");
    image.width = width;
    image.height = height;
    const dst = image.getContext("2d")!;
    const pixels = dst.createImageData(width, height);
    detailPlate = {
      image,
      ctx: dst,
      pixels,
      words: new Uint32Array(pixels.data.buffer),
      key: "",
    };
  }
  const first = positions[0];
  const key = [
    frame.sim.seed,
    first.cx,
    first.cy,
    first.sx,
    first.sy,
    w,
    h,
  ].join("/");
  if (detailPlate.key !== key) {
    detailPlate.key = key;
    const words = detailPlate.words;
    words.fill(0);
    for (let layer = 0; layer < field.slices.length; layer++) {
      const section = field.slices[layer];
      const { cx, cy, sx, sy, altitude } = positions[layer];
      const firstX = Math.max(-19, Math.floor(-cx / sx / cellSide));
      const firstY = Math.max(-17, Math.floor(-cy / sy / cellSide) - 1);
      const lastX = Math.min(19, Math.floor((w - cx) / sx / cellSide));
      const lastY = Math.min(17, Math.floor((h - cy) / sy / cellSide) + 1);
      const cutoff = 0.28 * (1 - smooth(1.1, 2.7, sx));
      for (let y = firstY; y <= lastY; y++)
        for (let x = firstX; x <= lastX; x++) {
          const range = section.groups.get(x + y * 128);
          if (!range) continue;
          const stars = section.stars;
          for (let j = range[0]; j < range[1]; j += 5) {
            const energy = stars[j + 3];
            if (energy < cutoff) continue;
            const px = (cx + sx * stars[j]) * density,
              py =
                (cy +
                  sy * stars[j + 1] -
                  (stars[j + 2] - section.depth * 15) * altitude) *
                density;
            if (px < 0 || py < 0 || px >= width - 1 || py >= height - 1)
              continue;
            const left = Math.floor(px),
              top = Math.floor(py),
              fx = px - left,
              fy = py - top;
            const index = top * width + left,
              color = packedInk[stars[j + 4]];
            const brightness = Math.min(420, energy * energy * 352 * density);
            stamp(words, index, color, brightness * (1 - fx) * (1 - fy));
            stamp(words, index + 1, color, brightness * fx * (1 - fy));
            stamp(words, index + width, color, brightness * (1 - fx) * fy);
            stamp(words, index + width + 1, color, brightness * fx * fy);
          }
        }
    }
    resolveFaintMembers(field, frame, words, width, height, density);
    detailPlate.ctx.putImageData(detailPlate.pixels, 0, 0);
  }
  ctx.drawImage(detailPlate.image, 0, 0, w, h);
}

let overviewPlate: HTMLCanvasElement | undefined;
let previousOverview = "",
  cachedOverview = "";
function paintOverview(
  ctx: CanvasRenderingContext2D,
  field: Disk,
  frame: AtlasFrame,
  positions: Projection[],
) {
  const { w, h } = frame;
  const p = positions[0];
  const key = [
    w,
    h,
    frame.dpr,
    field.seed,
    field.quality,
    p.cx,
    p.cy,
    p.sx,
    p.sy,
    p.altitude,
  ].join("/");
  if (overviewPlate && key === cachedOverview && key === previousOverview) {
    ctx.drawImage(overviewPlate, 0, 0, w, h);
    return;
  }
  const stopped = key === previousOverview;
  previousOverview = key;
  const density = Math.min(1.5, frame.dpr, Math.sqrt(2_000_000 / (w * h)));
  let destination = ctx;
  if (stopped) {
    overviewPlate ??= document.createElement("canvas");
    const cw = Math.max(1, Math.round(w * density)),
      ch = Math.max(1, Math.round(h * density));
    if (overviewPlate.width !== cw) overviewPlate.width = cw;
    if (overviewPlate.height !== ch) overviewPlate.height = ch;
    destination = overviewPlate.getContext("2d")!;
    destination.setTransform(cw / w, 0, 0, ch / h, 0, 0);
    destination.clearRect(0, 0, w, h);
  }
  for (let i = 0; i < field.slices.length; i++) {
    const { cx, cy, sx, sy } = positions[i];
    const sw = (width / resolution) * sx,
      sh = (height / resolution) * sy;
    destination.drawImage(
      field.slices[i].image,
      cx - sw / 2,
      cy - sh / 2,
      sw,
      sh,
    );
  }
  if (stopped && overviewPlate) {
    cachedOverview = key;
    ctx.drawImage(overviewPlate, 0, 0, w, h);
  }
}

export function drawStellarDisk(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
) {
  const disk = populationFor(frame.sim.seed);
  const { w, h, scale, motionTime } = frame;
  const origin = frame.project(0, 0);
  const yScale = frame.project(0, 1).y - origin.y;
  const inheritedAlpha = ctx.globalAlpha;
  const resolved = smooth(0.92, 1.95, scale);
  const positions = disk.slices.map((layer) => {
    const depth = 1 + layer.depth * 0.059;
    const altitude = Math.min(4.5, scale) * Math.sin(frame.inclination ?? 0.8);
    return {
      altitude,
      sx: scale * depth,
      sy: yScale * depth,
      cx: w * 0.5 + (origin.x - w * 0.5) * depth,
      cy: h * 0.5 + (origin.y - h * 0.5) * depth - layer.depth * 15 * altitude,
    };
  });
  ctx.save();
  if (resolved < 1) {
    ctx.globalAlpha = inheritedAlpha * (1 - resolved);
    paintOverview(ctx, disk, frame, positions);
  }
  if (resolved > 0.001) {
    ctx.globalAlpha = inheritedAlpha * resolved;
    drawResolved(ctx, frame, disk, positions);
  }
  for (let index = 0; index < disk.slices.length; index++) {
    const layer = disk.slices[index];
    const { sx, sy, cx, cy } = positions[index];
    for (const star of layer.highlights) {
      const px = cx + star.x * sx,
        py =
          cy +
          star.y * sy -
          (star.elevation - layer.depth * 15) * positions[index].altitude;
      if (px < -6 || py < -6 || px > w + 6 || py > h + 6) continue;
      const light =
        0.77 +
        0.15 * Math.sin(star.phase + motionTime * 0.7) +
        0.08 * Math.sin(star.phase * 3 + motionTime * 0.19);
      ctx.globalAlpha =
        inheritedAlpha * light * (0.42 + smooth(0.15, 0.64, scale) * 0.35);
      const diameter = Math.min(
        11,
        4 + Math.sqrt(sx) * 3.2 + 0.8 * Math.sin(star.phase),
      );
      ctx.drawImage(
        glint(star.pigment),
        px - diameter / 2,
        py - diameter / 2,
        diameter,
        diameter,
      );
    }
  }
  ctx.restore();
}
