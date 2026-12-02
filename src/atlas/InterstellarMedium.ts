import {
  diskArmPoint,
  homeCenter,
  LIGHT_YEARS_PER_UNIT,
} from "../galacticSpace";
import type { AtlasFrame } from "./types";

type Layer = "emission" | "dust";
type Material = "strand" | "diffuse" | "ionized";
type DensityCell = {
  x: number;
  y: number;
  z: number;
  altitude?: number;
  direction: number;
  length: number;
  breadth: number;
  salt: number;
  heat: number;
  density: number;
  layer: Layer;
  material: Material;
};
type Cell = DensityCell & {
  normal: HTMLCanvasElement;
  detail?: HTMLCanvasElement;
};
type Medium = {
  seed: number;
  cells: Cell[];
  noise: Float32Array;
  revision: number;
};

function randomSource(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
function clamp(x: number) {
  return Math.max(0, Math.min(1, x));
}
function smooth(x: number) {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
}
function lattice(noise: Float32Array, x: number, y: number) {
  const ix = Math.floor(x),
    iy = Math.floor(y);
  const dx = x - ix,
    dy = y - iy;
  const a = dx * dx * (3 - 2 * dx),
    b = dy * dy * (3 - 2 * dy);
  const i = (iy & 127) * 128,
    j = ((iy + 1) & 127) * 128;
  const l = ix & 127,
    r = (ix + 1) & 127;
  const q = noise[i + l] + (noise[i + r] - noise[i + l]) * a;
  const s = noise[j + l] + (noise[j + r] - noise[j + l]) * a;
  return q + (s - q) * b;
}
function eddies(field: Float32Array, x: number, y: number) {
  return (
    lattice(field, x, y) * 0.56 +
    lattice(field, 2.08 * x + 17, y * 2.08 - 28) * 0.28 +
    lattice(field, 4.3 * x - 9, y * 4.3 + 22) * 0.16
  );
}

// Sample turbulent gas density along a finite strand. Light comes through the low
// density folds and grazes the denser fronts. Every strand samples different space.
function bakeCell(cell: DensityCell, field: Float32Array, width: number) {
  const detailed = width > 200;
  const height = Math.max(
    Math.ceil(width * 0.19),
    Math.min(width, Math.round((width * cell.breadth) / cell.length)),
  );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(width, height);
  const density = new Float32Array(width * height);
  const edgeLight = new Float32Array(width * height);
  const ox = (cell.salt * 71.37) % 128;
  const oy = (cell.salt * 29.78) % 128;
  const dust = cell.layer === "dust";
  const diffuse = cell.material === "diffuse";
  const ionized = cell.material === "ionized";
  for (let x = 0; x < width; x++) {
    const u = (2 * x + 1) / width - 1;
    const envelope = Math.sqrt(Math.max(0, 1 - u * u));
    const longitudinal = (u + 1) * 2.45;
    const bend = (lattice(field, longitudinal * 0.8 + ox, oy) - 0.5) * 0.56;
    for (let y = 0; y < height; y++) {
      const v = (2 * y + 1) / height - 1;
      const local = (v - bend) / (0.1 + 0.85 * envelope);
      if (Math.abs(local) >= 1.05) continue;
      const px = ox + longitudinal;
      const py = oy + local * 1.48;
      const w1 = lattice(field, px * 1.18 - 17, py * 1.18);
      const w2 = lattice(field, px * 1.31, py * 1.31 - 26);
      const n = eddies(field, px * 2.15 + w1 * 2.72, py * 1.74 + w2 * 2.45);
      const f = lattice(field, px * 11 + n, py * 6.4 - n);
      // Warped ridges coalesce into wisps with holes and split, feathered rims.
      const column = 1.09 - Math.abs(local + (n - 0.5) * 0.91);
      const mass = clamp((n - (dust ? 0.325 : 0.255)) * 2.7);
      const boundary =
        smooth(column * 1.35 - 0.12) * smooth((1 - Math.abs(u)) * 2.75);
      const fold =
        1 - clamp(Math.abs(n - 0.545 + 0.1 * local) * (dust ? 7 : 11));
      const fade = boundary * smooth((1 - Math.abs(v)) * 5);
      const value =
        fade * (mass * mass * 0.81 + fold * fold * 0.25) * (0.83 + f * 0.25);
      const i = y * width + x;
      if (diffuse) {
        // Older diffuse clouds have lost their sharp fronts. Their skirts spread
        // into the interarm gas, retaining holes along low-density wind channels.
        const radius = u * u + (v - bend * 0.5) ** 2;
        const flank =
          smooth(1 - radius) * Math.max(0.05, 0.52 + 1.55 * (n - 0.47));
        density[i] = flank * (0.72 + 0.28 * f);
        edgeLight[i] = fold * flank * 0.25;
      } else if (ionized) {
        const radial = Math.sqrt(u * u + (v - bend * 0.5) ** 2);
        const wall = Math.max(
          0,
          1 - Math.abs(radial - 0.44 - (n - 0.45) * 0.37) * 5.1,
        );
        const rim = wall * wall * (0.32 + n * 0.9) * fade;
        density[i] = 0.5 * value + 0.74 * rim;
        edgeLight[i] = rim;
      } else {
        density[i] = value;
        edgeLight[i] = fold * fade;
      }
    }
  }
  const color = image.data;
  const heat = cell.heat;
  const step = detailed ? 3 : 1;
  for (let y = step; y < height - step; y++) {
    for (let x = step; x < width - step; x++) {
      const i = y * width + x;
      const d = density[i];
      if (d < 0.001) continue;
      const slope =
        density[i + step + width * step] - density[i - step - width * step];
      const rim = clamp(slope * 1.75 + 0.16 * edgeLight[i]);
      const k = i * 4;
      if (dust) {
        color[k] = 5 + 30 * rim;
        color[k + 1] = 8 + 15 * rim;
        color[k + 2] = 12 + 7 * rim;
        color[k + 3] = Math.min(
          220,
          (42 * d + 144 * Math.min(1, d * d * 1.6)) * cell.density,
        );
      } else if (diffuse) {
        color[k] = 73 + heat * 61 + 20 * rim;
        color[k + 1] = 92 + heat * 15 + 24 * rim;
        color[k + 2] = 119 - heat * 25 + 27 * rim;
        color[k + 3] = Math.min(115, d * 97 * cell.density);
      } else if (ionized) {
        color[k] = 134 + heat * 57 + 35 * rim;
        color[k + 1] = 144 - heat * 26 + 31 * rim;
        color[k + 2] = 166 - heat * 35 + 35 * rim;
        color[k + 3] = Math.min(164, (106 * d + 25 * rim) * cell.density);
      } else {
        color[k] = 57 + heat * 79 + rim * 69;
        color[k + 1] = 75 + heat * 26 + rim * 57;
        color[k + 2] = 98 - heat * 24 + rim * 40;
        color[k + 3] = Math.min(155, (67 * d + rim * 60) * cell.density);
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function createMedium(seed: number): Medium {
  const random = randomSource(seed ^ 0x52b871a7);
  const noise = new Float32Array(128 * 128);
  for (let i = 0; i < noise.length; i++) noise[i] = random();
  const cells: Cell[] = [];
  for (let arm = 0; arm < 3; arm++) {
    const count = arm === 2 ? 12 : 19;
    for (let i = 0; i < count; i++) {
      const t =
        arm === 2
          ? 0.17 + (0.61 * (i + random() * 0.55)) / count
          : 0.025 + (0.97 * (i + random() * 0.55)) / count;
      const p = diskArmPoint(seed, arm, t);
      const next = diskArmPoint(seed, arm, t + 0.009);
      const direction = Math.atan2(next.y - p.y, next.x - p.x);
      const across = (random() - 0.5) * (29 + 47 * t);
      const width = (64 + 78 * t) * (0.67 + random() * 0.65);
      const length = (108 + 168 * t) * (0.76 + random() * 0.59);
      const heat = clamp(0.83 - t * 0.86 + (random() - 0.5) * 0.7);
      const nx = -Math.sin(direction),
        ny = Math.cos(direction);
      const make = (
        layer: Layer,
        lateral: number,
        l: number,
        b: number,
        z: number,
        material: Material = "strand",
      ) => {
        const cell: DensityCell = {
          x: p.x + nx * lateral,
          y: p.y + ny * lateral,
          z,
          direction: direction + (random() - 0.5) * 0.23,
          length: l,
          breadth: b,
          salt: random() * 16384,
          heat,
          density: (arm === 2 ? 0.7 : 1) * (0.62 + random() * 0.66),
          layer,
          material,
        };
        // Tidal ends fray instead of cutting off sharply, including the faint spur.
        cell.density *= 0.2 + 0.8 * smooth((1.06 - t) * 5.8);
        if (material === "diffuse") cell.density *= 0.82;
        cells.push({ ...cell, normal: bakeCell(cell, noise, 40) });
      };
      // Draw the broad low-density environment first, then its compressed fronts.
      if (i % 2 === 0) {
        const side = (i % 4 === 0 ? -1 : 1) * (30 + random() * 70);
        make(
          "emission",
          across + side,
          length * (2 + random() * 1.22),
          width * (2.5 + random() * 1.45),
          -1.2 + random() * 0.75,
          "diffuse",
        );
      }
      if (i % 5 === 2 && t > 0.12 && t < 0.91) {
        make(
          "emission",
          across - 10 + random() * 40,
          width * (0.72 + random() * 0.56),
          width * (0.46 + random() * 0.38),
          -0.36 + random() * 0.55,
          "ionized",
        );
      }
      make(
        "emission",
        across,
        length * 1.14,
        width * 1.19,
        -0.6 + random() * 0.7,
      );
      if (arm < 2 && random() < 0.86) {
        make(
          "dust",
          across + (28 + t * 25),
          length * (0.8 + random() * 0.4),
          width * (0.43 + random() * 0.38),
          0.2 + random() * 0.95,
        );
      }
    }
  }
  // The old stars in the bulge illuminate a thicker, warm, uneven dust volume.
  // Several offset clouds leave a natural central window for its stellar nucleus.
  for (let i = 0; i < 7; i++) {
    const a = random() * Math.PI * 2;
    const d = 37 + random() * 139;
    const cell: DensityCell = {
      x: Math.cos(a) * d,
      y: Math.sin(a) * d * 0.6,
      z: -0.4 - random(),
      direction: -0.2 + (random() - 0.5) * 0.92,
      length: 395 + random() * 293,
      breadth: 175 + random() * 241,
      heat: 0.7 + random() * 0.25,
      density: 0.31 + random() * 0.32,
      salt: random() * 16384,
      layer: "emission",
      material: "diffuse",
    };
    cells.unshift({ ...cell, normal: bakeCell(cell, noise, 40) });
  }
  const result = { seed, noise, cells, revision: 0 };
  refineCells(
    cells,
    noise,
    () => medium === result,
    () => result.revision++,
  );
  return result;
}

// Refine low-resolution density samples in small batches between animation frames.
function refineCells(
  cells: Cell[],
  noise: Float32Array,
  valid: () => boolean,
  changed: () => void,
) {
  let next = 0;
  const refine = () => {
    if (!valid()) return;
    const start = performance.now();
    do {
      const cell = cells[next++];
      cell.normal = bakeCell(
        cell,
        noise,
        cell.material === "diffuse" ? 86 : 116,
      );
    } while (next < cells.length && performance.now() - start < 4);
    changed();
    if (next < cells.length) schedule();
  };
  function schedule() {
    if ("requestIdleCallback" in window)
      window.requestIdleCallback(refine, { timeout: 160 });
    else setTimeout(refine, 16);
  }
  schedule();
}

let medium: Medium | undefined;
let detailFrame = -1;
function drawCells(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  layer: Layer,
  cells: Cell[],
  field: Float32Array,
) {
  const center = frame.project(0, 0);
  const sx = frame.scale;
  const sy = frame.project(0, 1).y - center.y;
  const sinPitch = Math.sin(frame.inclination ?? 0.8);
  let resolved = true;
  ctx.save();
  for (const c of cells) {
    if (c.layer !== layer) continue;
    const depthScale = 1 + c.z * (0.018 + 0.048 * sinPitch);
    const px = frame.w / 2 + (center.x - frame.w / 2 + c.x * sx) * depthScale;
    const py =
      frame.h / 2 +
      (center.y - frame.h / 2 + c.y * sy) * depthScale -
      (c.altitude ?? c.z * 21) * sx * sinPitch;
    const reach = (c.length + c.breadth) * sx * 0.55;
    if (
      px + reach < 0 ||
      py + reach < 0 ||
      px - reach > frame.w ||
      py - reach > frame.h
    )
      continue;
    if (sx * c.length < 0.8) continue;
    const cos = Math.cos(c.direction),
      sin = Math.sin(c.direction);
    const sizeX = sx * depthScale,
      sizeY = sy * depthScale;
    const large = c.length * sizeX * frame.dpr > 236 && sx > 0.8;
    if (large && !c.detail && frame.time !== detailFrame) {
      c.detail = bakeCell(c, field, 320);
      detailFrame = frame.time;
    }
    if (large && !c.detail) resolved = false;
    const tex = large && c.detail ? c.detail : c.normal;
    ctx.save();
    ctx.transform(sizeX * cos, sizeY * sin, -sizeX * sin, sizeY * cos, px, py);
    ctx.drawImage(tex, -c.length / 2, -c.breadth / 2, c.length, c.breadth);
    ctx.restore();
  }
  ctx.restore();
  return resolved;
}
interface Exposure {
  key: string;
  buffer?: HTMLCanvasElement;
}
const exposure: Record<Layer, Exposure> = {
  emission: { key: "" },
  dust: { key: "" },
};

function drawLayer(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  layer: Layer,
) {
  // Broad sheets resolve away long before any stamp would fill a local neighborhood.
  const opacity = 1 - smooth((frame.scale - 1.35) / 3.1);
  if (opacity <= 0) return;
  if (!medium || medium.seed !== frame.sim.seed)
    medium = createMedium(frame.sim.seed);
  const volume = medium;
  expose(ctx, frame, exposure[layer], volume.revision, opacity, (target) =>
    drawCells(target, frame, layer, volume.cells, volume.noise),
  );
}

function expose(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  cache: Exposure,
  revision: number,
  opacity: number,
  paint: (context: CanvasRenderingContext2D) => boolean,
) {
  const center = frame.project(0, 0);
  const sy = frame.project(0, 1).y - center.y;
  const key = [
    frame.sim.seed,
    revision,
    frame.scale,
    sy,
    frame.inclination,
    center.x,
    center.y,
    frame.w,
    frame.h,
    frame.dpr,
  ].join("/");
  const canCache = frame.w * frame.h * frame.dpr ** 2 <= 2_000_000;
  ctx.save();
  ctx.globalAlpha *= opacity;
  if (!canCache) {
    paint(ctx);
  } else {
    if (cache.key !== key || !cache.buffer) {
      cache.buffer ??= document.createElement("canvas");
      const width = Math.round(frame.w * frame.dpr),
        height = Math.round(frame.h * frame.dpr);
      if (cache.buffer.width !== width || cache.buffer.height !== height) {
        cache.buffer.width = width;
        cache.buffer.height = height;
      }
      const tile = cache.buffer.getContext("2d")!;
      tile.setTransform(width / frame.w, 0, 0, height / frame.h, 0, 0);
      tile.clearRect(0, 0, frame.w, frame.h);
      cache.key = paint(tile) ? key : "";
    }
    ctx.drawImage(cache.buffer, 0, 0, frame.w, frame.h);
  }
  ctx.restore();
}

// Molecular associations occupy hundreds of light-years, far smaller than a
// galactic arm. A second material scale lets a whole landscape emerge on approach.
interface Association {
  cells: Cell[];
  field: Float32Array;
}
let associationSeed = NaN;
let associationRevision = 0;
const sectorExposure: Record<Layer, Exposure> = {
  emission: { key: "" },
  dust: { key: "" },
};
const associations = new Map<string, Association>();
const SECTOR_GRID = 64; // chart units; about 3,200 light-years

function buildAssociation(
  seed: number,
  x: number,
  y: number,
  home: number,
): Association {
  const random = randomSource(seed);
  const field = new Float32Array(128 * 128);
  for (let i = 0; i < field.length; i++) field[i] = random();
  const cells: Cell[] = [];
  const heading =
    home === 0 ? -0.55 + (random() - 0.5) * 0.38 : (random() - 0.5) * Math.PI;
  const co = Math.cos(heading),
    si = Math.sin(heading);
  const strength = home >= 0 ? 1 : 0.62;
  const add = (
    along: number,
    across: number,
    length: number,
    breadth: number,
    opacity: number,
    heat: number,
    material: Material,
    layer: Layer = "emission",
  ) => {
    const z = layer === "dust" ? 0.4 + random() * 0.9 : -0.7 + random();
    const cell: DensityCell = {
      x: x + co * along - si * across,
      y: y + si * along + co * across,
      z,
      altitude: z * (0.48 + random()),
      direction:
        heading + (random() - 0.5) * (material === "ionized" ? 1.1 : 0.52),
      length,
      breadth,
      heat,
      density: opacity * strength,
      layer,
      material,
      salt: random() * 16384,
    };
    cells.push({
      ...cell,
      normal: bakeCell(cell, field, 40),
    });
  };
  // Long rippled flank across one side of the neighborhood, a low-density
  // cavity around the system, and bright compact knots where fronts intersect.
  const bend = 1.4 + random() * 2.8;
  const phase = random() * 6.28;
  const flank = home >= 0 ? 10.3 + random() * 2.9 : (random() - 0.5) * 5;
  for (let k = 0; k < 5; k++) {
    const u = k - 2;
    const along = u * (5.2 + random() * 1.55) + (random() - 0.5) * 2;
    const across = flank + bend * Math.sin(phase + u * 0.8) + 0.62 * u * u;
    const heat = clamp(0.19 + 0.23 * Math.cos(phase + u) + random() * 0.24);
    add(
      along,
      across + 2.2,
      17 + random() * 8,
      10 + random() * 5,
      0.74,
      heat,
      "diffuse",
    );
    add(
      along + 1,
      across,
      8.5 + random() * 8.4,
      3.7 + random() * 3.6,
      k % 3 === 0 ? 0.88 : 1.32,
      heat,
      k === 1 ? "diffuse" : "strand",
    );
    if (k % 2 === 1) {
      add(
        along - 1.4,
        across - 1,
        9.8 + random() * 5.7,
        2.2 + random() * 2.3,
        1.11,
        0.4,
        "strand",
        "dust",
      );
      add(
        along + random() * 2.3,
        across + 0.4,
        4 + random() * 2.7,
        2.4 + random() * 2.3,
        1.17,
        k === 1 ? 0.82 : 0.22,
        "ionized",
      );
    }
  }
  if (home >= 0) {
    add(-15, -12, 22, 10, 0.66, 0.12, "diffuse");
    add(-17, -10.6, 13, 4.2, 0.82, 0.25, "strand");
  }
  return { cells, field };
}

function association(
  key: string,
  seed: number,
  x: number,
  y: number,
  home: number,
) {
  let result = associations.get(key);
  if (!result) {
    result = buildAssociation(seed, x, y, home);
    const volume = result;
    refineCells(
      volume.cells,
      volume.field,
      () => associations.get(key) === volume,
      () => associationRevision++,
    );
    if (associations.size >= 20)
      associations.delete(associations.keys().next().value!);
    associations.set(key, result);
  }
  return result;
}

function drawSector(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  layer: Layer,
) {
  const span = frame.spanLY ?? (frame.w * LIGHT_YEARS_PER_UNIT) / frame.scale;
  const opacity = smooth((12500 - span) / 9700) * smooth((span - 80) / 530);
  if (opacity < 0.006) return;
  const seed = frame.sim.seed;
  if (seed !== associationSeed) {
    associationSeed = seed;
    associations.clear();
  }
  const origin = frame.project(0, 0);
  const sy = frame.project(0, 1).y - origin.y;
  const cx = (frame.w * 0.5 - origin.x) / frame.scale,
    cy = (frame.h * 0.5 - origin.y) / sy;
  const hx = (frame.w * 0.5) / frame.scale,
    hy = (frame.h * 0.5) / sy;
  if (Math.hypot(cx, cy) > 1580 + Math.max(hx, hy)) return;
  const homes = Array.from({ length: 4 }, (_, i) => homeCenter(seed, i));
  const visible = (x: number, y: number) =>
    Math.abs(cx - x) <= hx * 1.14 + 36 && Math.abs(cy - y) <= hy * 1.14 + 36;
  expose(
    ctx,
    frame,
    sectorExposure[layer],
    associationRevision,
    opacity,
    (target) => {
      let resolved = true;
      const paint = (volume: Association) => {
        if (!drawCells(target, frame, layer, volume.cells, volume.field))
          resolved = false;
      };
      for (let i = 0; i < homes.length; i++) {
        const p = homes[i];
        if (visible(p.x, p.y))
          paint(
            association(
              "h" + i,
              seed ^ Math.imul(i + 1, 0x152dba1),
              p.x,
              p.y,
              i,
            ),
          );
      }
      const xMin = Math.floor((cx - hx * 1.14 - 35) / SECTOR_GRID),
        xMax = Math.floor((cx + hx * 1.14 + 35) / SECTOR_GRID);
      const yMin = Math.floor((cy - hy * 1.14 - 35) / SECTOR_GRID),
        yMax = Math.floor((cy + hy * 1.14 + 35) / SECTOR_GRID);
      for (let iy = yMin; iy <= yMax; iy++) {
        for (let ix = xMin; ix <= xMax; ix++) {
          const salt =
            seed ^ Math.imul(ix, 0x3d4317) ^ Math.imul(iy, 0x5be012d);
          const random = randomSource(salt);
          if (random() > 0.18) continue;
          const x = (ix + 0.25 + 0.5 * random()) * SECTOR_GRID,
            y = (iy + 0.25 + 0.5 * random()) * SECTOR_GRID;
          if (
            !visible(x, y) ||
            homes.some((p) => Math.hypot(x - p.x, y - p.y) < 50)
          )
            continue;
          paint(association(ix + "/" + iy, salt, x, y, -1));
        }
      }
      return resolved;
    },
  );
}
export function drawInterstellarMedium(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
) {
  drawLayer(ctx, frame, "emission");
  drawSector(ctx, frame, "emission");
}
export function drawDustVeil(ctx: CanvasRenderingContext2D, frame: AtlasFrame) {
  drawLayer(ctx, frame, "dust");
  drawSector(ctx, frame, "dust");
}
