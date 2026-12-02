import type { Ship, Star } from "../sim";
import { distanceLY } from "../sim";
import { LIGHT_YEARS_PER_UNIT } from "../galacticSpace";
import type { AtlasFrame, Point } from "./types";
import { paintGalacticVessel } from "./GalacticVessel";
import { drawInterstellarMedium, drawDustVeil } from "./InterstellarMedium";
import { drawStellarDisk } from "./StellarDisk";
import { drawSurveySystems } from "./SurveyCatalog";
import { drawGalacticExposure } from "./GalacticExposure";

const TAU = Math.PI * 2;
const ABYSS = "#03070c";
const MINT = "#9bd4c5";
const BRASS = "#e9c68e";
const MONO = '"IBM Plex Mono", monospace';
const SANS = '"DM Sans", sans-serif';
const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function rgba(hex: string, opacity: number) {
  return (
    hex +
    Math.round(clamp(opacity) * 255)
      .toString(16)
      .padStart(2, "0")
  );
}

function spectrum(star: Star) {
  if (star.destroyed) return "#9a8993";
  switch (star.type.charAt(0)) {
    case "B":
      return "#99caff";
    case "A":
      return "#c4ddf7";
    case "M":
      return "#e99e7d";
    case "K":
      return "#eac28e";
    case "F":
      return "#ece8cd";
    default:
      return "#f3d7aa";
  }
}

type Rect = { x: number; y: number; w: number; h: number };
const onScreen = (p: Point, f: AtlasFrame, margin = 0) =>
  p.x >= -margin &&
  p.y >= -margin &&
  p.x <= f.w + margin &&
  p.y <= f.h + margin;
const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

interface DistantSource {
  x: number;
  y: number;
  depth: number;
  size: number;
  phase: number;
  color: string;
}
let skySeed = NaN;
let distant: DistantSource[] = [];
let skyExposure: HTMLImageElement | undefined;

// These background sources are outside the charted disk. Their apparent motion
// follows observer position, remaining stable even over a tiny local volume.
function deepSky(ctx: CanvasRenderingContext2D, f: AtlasFrame) {
  if (!skyExposure) {
    skyExposure = new Image();
    skyExposure.src = "/assets/observatory-sky.webp";
  }
  if (skyExposure.complete && skyExposure.naturalWidth) {
    const fit = Math.max(
      f.w / skyExposure.naturalWidth,
      f.h / skyExposure.naturalHeight,
    );
    const width = skyExposure.naturalWidth * fit;
    const height = skyExposure.naturalHeight * fit;
    ctx.save();
    ctx.globalAlpha *= 0.85;
    ctx.drawImage(
      skyExposure,
      (f.w - width) / 2,
      (f.h - height) / 2,
      width,
      height,
    );
    ctx.restore();
  }
  if (skySeed !== f.sim.seed) {
    skySeed = f.sim.seed;
    let n = skySeed ^ 0xd176291f;
    const rand = () => {
      n = (Math.imul(n ^ (n >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0;
      return (n >>> 0) / 4294967296;
    };
    distant = Array.from({ length: 720 }, () => ({
      x: rand(),
      y: rand(),
      depth: rand(),
      size: 0.3 + rand() ** 3 * 0.9,
      phase: rand() * TAU,
      color: rand() < 0.16 ? "#d7bea2" : "#b7c8d3",
    }));
  }
  const center = f.project(0, 0);
  const dx = (center.x - f.w / 2) / f.scale;
  const dy = (center.y - f.h / 2) / f.scale;
  const count = Math.min(
    distant.length,
    Math.max(130, Math.floor((f.w * f.h) / 1480)),
  );
  for (let i = 0; i < count; i++) {
    const s = distant[i];
    const x = (s.x * f.w + dx * (0.008 + s.depth * 0.042)) % f.w;
    const y = (s.y * f.h + dy * (0.008 + s.depth * 0.042)) % f.h;
    const light =
      0.14 +
      s.depth * 0.39 +
      (s.size > 1.04 ? 0.09 * Math.sin(s.phase + f.motionTime * 0.42) : 0);
    ctx.fillStyle = rgba(s.color, light);
    ctx.fillRect(x < 0 ? x + f.w : x, y < 0 ? y + f.h : y, s.size, s.size);
  }
}

interface ChartGroup {
  star: Star;
  point: Point;
  members: Star[];
  capital: boolean;
  selected: boolean;
  priority: number;
}

// Nearby colonies can be less than a pixel apart on the galactic chart. Open
// them along their true bearings in the two schematic layers. Boundaries,
// ships, labels and hit targets must all use the same set of chart positions.
function chartPositions(frame: AtlasFrame) {
  const screen = new Map(
    frame.sim.stars.map((star) => [star.id, frame.project(star.x, star.y)]),
  );
  if (frame.galaxyBand !== "galaxy" || frame.layer === "resources")
    return screen;
  const spread =
    clamp((frame.spanLY - 14000) / 40000) * clamp(frame.scale * 2.5, 0, 1.15);
  const byId = new Map(frame.sim.stars.map((star) => [star.id, star]));
  const homes = new Map<string, Star>();
  for (const faction of frame.sim.factions) {
    const home = byId.get(faction.home);
    if (home) homes.set(home.region, home);
  }
  const endpoints = new Set(
    frame.sim.ships.flatMap((ship) => [ship.origin, ship.destination]),
  );
  for (const star of frame.sim.stars) {
    const home = homes.get(star.region);
    if (
      !home ||
      home.id === star.id ||
      (star.owner < 0 && !endpoints.has(star.id))
    )
      continue;
    const ly = distanceLY(star, home);
    if (ly === 0 || ly > 150) continue;
    const point = screen.get(star.id)!;
    const center = screen.get(home.id)!;
    const dx = point.x - center.x,
      dy = point.y - center.y;
    const separation = Math.hypot(dx, dy);
    const radius = Math.log1p(ly) * 19 * spread;
    if (separation > 0 && separation < radius)
      screen.set(star.id, {
        x: center.x + (dx / separation) * radius,
        y: center.y + (dy / separation) * radius,
      });
  }
  return screen;
}

function chartGroups(
  frame: AtlasFrame,
  screen: Map<string, Point>,
  fleet: Ship | undefined,
) {
  const homes = new Set(frame.sim.factions.map((f) => f.home));
  const stars = frame.sim.stars
    .map((star) => {
      const selected = star.id === frame.selectedId;
      const capital = homes.has(star.id);
      const endpoint =
        fleet?.origin === star.id || fleet?.destination === star.id;
      const priority =
        (selected ? 1e8 : 0) +
        (endpoint ? 1e7 : 0) +
        (capital ? 1e6 : 0) +
        (star.owner >= 0 ? 1e5 : 0) +
        Math.min(9999, star.population);
      return { star, point: screen.get(star.id)!, selected, capital, priority };
    })
    .filter((s) => onScreen(s.point, frame, 35))
    .sort((a, b) => b.priority - a.priority);
  const groups: ChartGroup[] = [];
  // Screen-space angular resolution prevents a twenty-light-year settlement
  // from looking like twenty coincident, individually selectable starbursts.
  const separation =
    frame.galaxyBand === "neighborhood"
      ? 6
      : frame.galaxyBand === "sector"
        ? 10
        : 15;
  for (const source of stars) {
    const near = groups.find(
      (g) =>
        Math.hypot(g.point.x - source.point.x, g.point.y - source.point.y) <
        separation,
    );
    if (near) {
      near.members.push(source.star);
      near.capital ||= source.capital;
    } else groups.push({ ...source, members: [source.star] });
  }
  return groups;
}

const glows = new Map<string, HTMLCanvasElement>();
function lightSprite(color: string) {
  const cached = glows.get(color);
  if (cached) return cached;
  const image = document.createElement("canvas");
  image.width = image.height = 80;
  const c = image.getContext("2d")!;
  const halo = c.createRadialGradient(40, 40, 0, 40, 40, 40);
  halo.addColorStop(0, "#fff8dc");
  halo.addColorStop(0.029, rgba(color, 0.96));
  halo.addColorStop(0.075, rgba(color, 0.64));
  halo.addColorStop(0.19, rgba(color, 0.23));
  halo.addColorStop(0.43, rgba(color, 0.06));
  halo.addColorStop(1, rgba(color, 0));
  c.fillStyle = halo;
  c.fillRect(0, 0, 80, 80);
  glows.set(color, image);
  return image;
}

function starLight(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  group: ChartGroup,
) {
  const { star, point, capital, selected, members } = group;
  const color = spectrum(star);
  const signature = hash(star.id);
  const brightness =
    0.96 +
    0.043 *
      Math.sin(
        (signature % 151) + frame.motionTime * (0.25 + (signature % 7) * 0.09),
      );
  const resolved = frame.galaxyBand === "neighborhood";
  const radius =
    (selected
      ? 2.4
      : capital
        ? 1.85
        : members.length > 1
          ? 1.45
          : star.owner >= 0
            ? 1.2
            : 0.82 + (signature % 41) / 95) * (resolved ? 1.19 : 1);
  if (!star.destroyed) {
    const size =
      (radius * 12 + (star.type.startsWith("B") ? 10 : 3)) * brightness;
    ctx.drawImage(
      lightSprite(color),
      point.x - size / 2,
      point.y - size / 2,
      size,
      size,
    );
  }
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, TAU);
  ctx.fillStyle = star.destroyed
    ? "#343741"
    : selected || capital
      ? "#fff8e5"
      : color;
  ctx.fill();
  if (star.destroyed) {
    ctx.strokeStyle = rgba(color, 0.7);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  if (frame.layer === "resources" && star.owner >= 0) {
    const metal = group.members.reduce((sum, s) => sum + s.stocks.metal, 0);
    const r = 4 + Math.min(13, Math.sqrt(metal) * 0.17);
    ctx.strokeStyle = rgba("#dcbd8b", 0.63);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(
      point.x,
      point.y,
      r,
      Math.PI * 0.65,
      Math.PI * (0.67 + 1.62 * Math.min(1, Math.log1p(metal) / 9)),
    );
    ctx.stroke();
  }
  if (
    (capital || star.owner >= 0) &&
    frame.layer === "political" &&
    !selected
  ) {
    const flag = frame.sim.factions[star.owner]?.color ?? MINT;
    const radius = capital ? 6 : 4.1;
    ctx.strokeStyle = rgba(flag, capital ? 0.82 : 0.55);
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0.27, Math.PI * 1.45);
    ctx.stroke();
  }
}

function selection(
  ctx: CanvasRenderingContext2D,
  point: Point,
  color: string,
  size: number,
) {
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.strokeStyle = rgba(color, 0.96);
  ctx.lineWidth = 1;
  // A narrow survey aperture leaves the source itself unobstructed.
  for (let i = 0; i < 4; i++) {
    const a = -0.5 * Math.PI + i * Math.PI * 0.5;
    ctx.beginPath();
    ctx.arc(0, 0, size, a - 0.32, a + 0.32);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * (size + 1), Math.sin(a) * (size + 1));
    ctx.lineTo(Math.cos(a) * (size + 4), Math.sin(a) * (size + 4));
    ctx.stroke();
  }
  ctx.restore();
}

function convexHull(points: Point[]) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (pts: Point[]) => {
    const result: Point[] = [];
    for (const p of pts) {
      while (
        result.length >= 2 &&
        cross(result[result.length - 2], result[result.length - 1], p) <= 0
      )
        result.pop();
      result.push(p);
    }
    return result;
  };
  return [...half(sorted).slice(0, -1), ...half(sorted.reverse()).slice(0, -1)];
}

function territories(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  screen: Map<string, Point>,
) {
  if (f.layer !== "political") return;
  for (const faction of f.sim.factions) {
    const members = f.sim.stars.filter(
      (s) => s.owner === faction.id && !s.destroyed,
    );
    // Borders belong to occupied neighborhoods. A colony across the galaxy
    // cannot claim the empty space between itself and its civilization's home.
    const regions = new Map<string, Point[]>();
    for (const star of members) {
      const key = star.region;
      const p = screen.get(star.id)!;
      const group = regions.get(key);
      if (group) group.push(p);
      else regions.set(key, [p]);
    }
    for (const members of regions.values()) {
      if (!members.some((p) => onScreen(p, f, 80))) continue;
      const pad = clamp(f.scale * 0.014, 7, 45);
      const pts: Point[] = [];
      for (const p of members)
        for (let i = 0; i < 8; i++) {
          const a = (i * TAU) / 8;
          pts.push({ x: p.x + pad * Math.cos(a), y: p.y + pad * Math.sin(a) });
        }
      const outline = convexHull(pts);
      if (
        outline.length < 3 ||
        !outline.every(
          (p) => Math.abs(p.x) < f.w * 35 && Math.abs(p.y) < f.h * 35,
        )
      )
        continue;
      ctx.beginPath();
      outline.forEach((p, i) =>
        i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y),
      );
      ctx.closePath();
      const wide = f.galaxyBand === "galaxy";
      ctx.fillStyle = rgba(faction.color, wide ? 0.15 : 0.055);
      ctx.fill();
      ctx.strokeStyle = rgba(faction.color, wide ? 0.69 : 0.4);
      ctx.lineWidth = wide ? 1.15 : 0.85;
      ctx.stroke();
    }
  }
}

function formatEta(years: number) {
  if (years < 1 / 12) return `${Math.ceil(years * 365.25)} d`;
  if (years < 1) return `${Math.ceil(years * 12)} mo`;
  return `${years.toLocaleString("en-US", { maximumFractionDigits: years < 10 ? 1 : 0 })} yr`;
}
function formatDistance(ly: number) {
  if (ly >= 1000)
    return `${(ly / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} kly`;
  return `${ly.toLocaleString("en-US", { maximumFractionDigits: ly < 30 ? 1 : 0 })} ly`;
}

// Distances are circles in galactic-plane coordinates. The chart's inclination
// projects them to ellipses. The breaks keep local traffic easy to distinguish.
function rangeGraticule(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  origin: Star,
) {
  const labels: Rect[] = [];
  if (f.galaxyBand === "galaxy") return labels;
  const center = f.project(origin.x, origin.y);
  if (!onScreen(center, f, Math.min(f.w, f.h) * 0.44)) return labels;
  const idealRange =
    ((Math.min(f.w, f.h) * 0.25) / f.scale) * LIGHT_YEARS_PER_UNIT;
  const decade = 10 ** Math.floor(Math.log10(idealRange));
  const steps = [1, 2, 5, 10];
  const range = decade * (steps.find((n) => n >= idealRange / decade) ?? 10);
  const scaleY = Math.abs(f.project(origin.x, origin.y + 1).y - center.y);
  const active = f.layer === "logistics";
  ctx.save();
  ctx.font = `8px ${MONO}`;
  ctx.textBaseline = "middle";
  for (const multiplier of [1, 2]) {
    const radius = (range * multiplier) / LIGHT_YEARS_PER_UNIT;
    const rx = radius * f.scale,
      ry = radius * scaleY;
    ctx.lineWidth = 0.75;
    ctx.strokeStyle = active ? "#6f9d9f51" : "#7c99a332";
    for (const [start, end] of [
      [-0.82, 0.72],
      [0.82, 1.68],
      [1.8, 3.59],
      [3.73, 5.32],
    ]) {
      ctx.beginPath();
      ctx.ellipse(center.x, center.y, rx, ry, 0, start, end);
      ctx.stroke();
    }
    const a = 0.77;
    const x = center.x + Math.cos(a) * rx,
      y = center.y + Math.sin(a) * ry;
    const text = formatDistance(range * multiplier);
    const width = ctx.measureText(text).width;
    if (x > 15 && x + width + 12 < f.w - 12 && y > 93 && y < f.h - 85) {
      ctx.fillStyle = active ? "#9abad0" : "#7e939e";
      ctx.fillText(text, x + 6, y);
      labels.push({ x: x + 2, y: y - 6, w: width + 9, h: 13 });
    }
  }
  ctx.restore();
  return labels;
}

// Clip a transit in parametric route space before applying dashes. At local
// scale an inter-arm crossing can project millions of pixels beyond the viewport.
function visibleInterval(a: Point, b: Point, frame: AtlasFrame) {
  let lo = 0,
    hi = 1;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  for (const [position, delta, bound] of [
    [a.x, dx, frame.w],
    [a.y, dy, frame.h],
  ]) {
    if (Math.abs(delta) < 1e-9) {
      if (position < -20 || position > bound + 20) return undefined;
      continue;
    }
    let min = (-20 - position) / delta,
      max = (bound + 20 - position) / delta;
    if (min > max) [min, max] = [max, min];
    lo = Math.max(lo, min);
    hi = Math.min(hi, max);
  }
  return lo < hi ? { lo, hi } : undefined;
}
interface Contact {
  ship: Ship;
  pos: Point;
  angle: number;
  size: number;
  color: string;
  active: boolean;
  remainingLY: number;
  phase: number;
}
function flights(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  screen: Map<string, Point>,
  fleet: Ship | undefined,
) {
  const contacts: Contact[] = [];
  for (const ship of f.sim.ships) {
    const a = screen.get(ship.origin),
      b = screen.get(ship.destination);
    if (!a || !b) continue;
    const view = visibleInterval(a, b, f);
    if (!view) continue;
    const active = fleet?.id === ship.id;
    const connected =
      !fleet &&
      (ship.origin === f.selectedId || ship.destination === f.selectedId);
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy);
    // A six-light-year journey lies inside one atlas pixel at galactic scale.
    if (len < 13 && !active) continue;
    const point = (t: number) => ({ x: a.x + t * dx, y: a.y + t * dy });
    const progress = clamp(ship.progress);
    const color = f.sim.factions[ship.owner]?.color ?? MINT;
    const stroke = (s: number, e: number, opacity: number, dashed: boolean) => {
      if (e <= s) return;
      const p = point(s),
        q = point(e);
      ctx.strokeStyle = rgba(color, opacity);
      ctx.lineWidth = active ? 1.5 : 1;
      ctx.setLineDash(dashed ? [2, 5] : []);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    };
    stroke(
      view.lo,
      Math.min(view.hi, progress),
      active ? 0.95 : connected ? 0.78 : f.layer === "logistics" ? 0.72 : 0.43,
      false,
    );
    stroke(
      Math.max(view.lo, progress),
      view.hi,
      active ? 0.8 : connected ? 0.62 : f.layer === "logistics" ? 0.55 : 0.37,
      true,
    );
    ctx.setLineDash([]);
    const pos = point(progress);
    if (!onScreen(pos, f, 15)) continue;
    const size =
      (active ? 1.28 : connected ? 0.98 : 0.75) * clamp(len / 55, 0.65, 1);
    const from = f.sim.stars.find((s) => s.id === ship.origin)!,
      to = f.sim.stars.find((s) => s.id === ship.destination)!;
    contacts.push({
      ship,
      pos,
      angle: Math.atan2(dy, dx),
      size,
      color,
      active,
      remainingLY: distanceLY(from, to) * (1 - progress),
      phase: (hash(ship.id) % 1471) / 128,
    });
  }
  return contacts;
}

interface Caption {
  title: string;
  detail?: string;
  point: Point;
  color: string;
  major: boolean;
  selected: boolean;
  target?: AtlasFrame["targets"][number];
}

function measureTracked(
  ctx: CanvasRenderingContext2D,
  text: string,
  spacing: number,
) {
  return ctx.measureText(text).width + Math.max(0, text.length - 1) * spacing;
}
function trackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacing: number,
) {
  // Canvas letterSpacing is supported by modern browsers. Preserve identical
  // layout on older WebViews using the same glyph advances as the label solver.
  if ("letterSpacing" in CanvasRenderingContext2D.prototype) {
    ctx.letterSpacing = `${spacing}px`;
    ctx.fillText(text, x, y);
    ctx.letterSpacing = "0px";
  } else {
    for (const letter of text) {
      ctx.fillText(letter, x, y);
      x += ctx.measureText(letter).width + spacing;
    }
  }
}
function caption(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  c: Caption,
  boxes: Rect[],
) {
  const core = f.project(0, 0);
  const wide = f.galaxyBand === "galaxy" && f.w >= 600;
  const titleFont = c.major
    ? `600 ${wide ? 15 : c.selected ? 13 : 11}px ${SANS}`
    : `450 ${c.selected ? 13 : 10}px ${SANS}`;
  const detailFont = `400 ${wide ? 10 : 8}px ${MONO}`;
  const tracking = c.major ? (wide ? 1.7 : 0.8) : 0.1;
  ctx.font = titleFont;
  const titleW = measureTracked(ctx, c.title, tracking);
  ctx.font = detailFont;
  const width = Math.ceil(
    Math.max(titleW, c.detail ? ctx.measureText(c.detail).width : 0),
  );
  const height = c.detail ? 28 : 14;
  const preferred = c.point.x >= core.x ? 1 : -1;
  // Send regional leaders towards the clear space outside the disk. The
  // nearer chart uses short labels near their source for quick identification.
  const away = c.point.y >= core.y ? 1 : -1;
  const offsets = c.major
    ? [
        { d: preferred, v: away, span: 40 },
        { d: -preferred, v: away, span: 40 },
        { d: preferred, v: -away, span: 31 },
        { d: -preferred, v: -away, span: 30 },
      ]
    : [
        { d: 1, v: -1, span: 13 },
        { d: -1, v: -1, span: 12 },
        { d: 1, v: 1, span: 13 },
        { d: -1, v: 1, span: 12 },
      ];
  for (const { d, v, span } of offsets) {
    const elbow = {
      x: c.point.x + d * (c.major ? span * 0.63 : 0),
      y:
        c.point.y + v * (c.major ? Math.min(29, Math.max(17, span * 0.58)) : 6),
    };
    const anchor = c.point.x + d * span;
    const x = anchor + (d === 1 ? 4 : -width - 4);
    const y = elbow.y + (c.detail ? -6 : v > 0 ? 0 : -7);
    const rect = { x: x - 3, y: y - 1, w: width + 6, h: height + 2 };
    if (
      rect.x < 7 ||
      rect.y < 8 ||
      rect.x + rect.w > f.w - 8 ||
      rect.y + rect.h > f.h - 8 ||
      boxes.some((b) => intersects(b, rect))
    )
      continue;
    if (c.major) {
      const start = Math.min(15, span * 0.32);
      ctx.strokeStyle = rgba(c.color, c.selected ? 0.74 : 0.53);
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(c.point.x + d * start, c.point.y + v * start * 0.72);
      ctx.lineTo(elbow.x, elbow.y);
      ctx.lineTo(anchor, elbow.y);
      ctx.stroke();
    }
    ctx.save();
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.font = titleFont;
    ctx.shadowColor = "#04080d";
    ctx.shadowBlur = 4;
    ctx.fillStyle = c.selected ? "#fff4dc" : c.major ? "#faf4e9" : "#bcc6c8";
    trackedText(ctx, c.title, x, y, tracking);
    if (c.detail) {
      ctx.font = detailFont;
      ctx.fillStyle = c.selected ? "#f3d9a9" : "#c9d4d8";
      ctx.fillText(c.detail, x, y + (wide ? 19 : 16));
    }
    ctx.restore();
    boxes.push(rect);
    if (c.target) c.target.bounds = rect;
    return true;
  }
  return false;
}

function drawCaptions(
  ctx: CanvasRenderingContext2D,
  f: AtlasFrame,
  groups: ChartGroup[],
  fleet: Ship | undefined,
  contacts: Contact[],
  rangeLabels: Rect[],
) {
  const broad = f.galaxyBand === "galaxy";
  const narrow = f.w < 600;
  const reference = f.sim.stars.find((s) => s.id === f.selectedId) ?? f.star;
  const selectedPoint = f.project(reference.x, reference.y);
  const boxes: Rect[] = [
    ...rangeLabels,
    {
      x: 0,
      y: 0,
      w: broad ? (narrow ? 182 : 318) : narrow ? 145 : 220,
      h: broad ? 115 : 95,
    },
    { x: f.w - (narrow ? 112 : 190), y: 0, w: narrow ? 112 : 190, h: 70 },
    { x: 0, y: f.h - (narrow ? 103 : 65), w: f.w, h: narrow ? 103 : 65 },
  ];
  const active = contacts.find((ship) => ship.active);
  if (active) {
    caption(
      ctx,
      f,
      {
        point: active.pos,
        title: active.ship.name,
        detail: `${formatDistance(active.remainingLY)} LEFT  /  ${formatEta((1 - active.ship.progress) * active.ship.totalYears)}`,
        major: true,
        selected: true,
        color: MINT,
        target: f.targets.find(
          (t) => t.kind === "ship" && t.id === active.ship.id,
        ),
      },
      boxes,
    );
  }
  let count = 0;
  for (const g of groups) {
    const endpoint =
      fleet?.origin === g.star.id || fleet?.destination === g.star.id;
    const major = g.selected || (g.capital && broad);
    const permit = broad
      ? major || endpoint
      : g.selected ||
        g.star.owner >= 0 ||
        g.members.length > 2 ||
        endpoint ||
        (f.galaxyBand === "sector" &&
          count < 6 &&
          Math.hypot(g.point.x - selectedPoint.x, g.point.y - selectedPoint.y) >
            55) ||
        f.galaxyBand === "neighborhood";
    if (!permit || count >= (narrow ? 5 : 12)) continue;
    const cluster = g.members.length > 1;
    const regionCaption = broad && g.capital;
    const government =
      f.layer === "political" && g.star.owner >= 0
        ? f.sim.factions[g.star.owner]
        : undefined;
    const title = regionCaption
      ? (government?.name ?? g.star.regionName).toUpperCase()
      : g.selected
        ? g.star.name.toUpperCase()
        : g.star.name;
    const detail = regionCaption
      ? `${g.star.name}  ·  ${g.star.regionName}`
      : cluster
        ? `${g.members.length} systems`
        : g.selected
          ? `${g.star.type}  /  ${g.star.planets} worlds`
          : undefined;
    const target = f.targets.find(
      (t) => t.id === g.star.id && t.kind === "star",
    );
    if (
      caption(
        ctx,
        f,
        {
          point: g.point,
          title,
          detail,
          major,
          selected: g.selected,
          color: g.selected
            ? BRASS
            : (f.sim.factions[g.star.owner]?.color ?? MINT),
          target,
        },
        boxes,
      )
    )
      count++;
  }
  // At sector scale the background survey resolves far outside an inhabited
  // pocket. Designate a few of those real catalog stars in the empty quadrants.
  if (f.galaxyBand === "sector" && f.spanLY > 900 && count < 5) {
    const designations = f.targets.filter(
      (t) => t.id.startsWith("survey-") && onScreen(t, f, -28),
    );
    const used = [selectedPoint];
    for (const t of designations) {
      if (count >= 5 || used.length > 3) break;
      if (
        used.some(
          (p) => Math.hypot(t.x - p.x, t.y - p.y) < Math.min(f.w, f.h) * 0.24,
        )
      )
        continue;
      if (
        caption(
          ctx,
          f,
          {
            point: t,
            title: t.label,
            major: false,
            selected: false,
            color: MINT,
            target: t,
          },
          boxes,
        )
      ) {
        used.push(t);
        count++;
      }
    }
  }
}

export function drawGalaxy(ctx: CanvasRenderingContext2D, frame: AtlasFrame) {
  if (frame.galaxyAlpha < 0.001) return;
  ctx.save();
  ctx.globalAlpha *= frame.galaxyAlpha;
  ctx.fillStyle = ABYSS;
  ctx.fillRect(0, 0, frame.w, frame.h);
  deepSky(ctx, frame);
  const exposure = drawGalacticExposure(ctx, frame);
  ctx.save();
  ctx.globalAlpha *= 1 - 0.9 * exposure;
  drawInterstellarMedium(ctx, frame);
  drawStellarDisk(ctx, frame);
  drawDustVeil(ctx, frame);
  ctx.restore();
  const reference =
    frame.sim.stars.find((s) => s.id === frame.selectedId) ?? frame.star;
  const rangeLabels = rangeGraticule(ctx, frame, reference);
  drawSurveySystems(ctx, frame);
  const screen = chartPositions(frame);
  const fleet = frame.sim.ships.find((s) => s.id === frame.selectedVesselId);
  const groups = chartGroups(frame, screen, fleet);
  territories(ctx, frame, screen);
  const contacts = flights(ctx, frame, screen, fleet);
  // Important contacts are painted last but are prioritised first by the annotation solver.
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i];
    starLight(ctx, frame, group);
  }
  for (const group of groups) {
    if (group.selected && !fleet) selection(ctx, group.point, BRASS, 12.5);
    if (frame.galaxyAlpha > 0.25)
      frame.targets.push({
        kind: "star",
        id: group.star.id,
        members: group.members.length,
        ...group.point,
        r: group.selected || group.capital ? 12 : 8,
        label: group.star.name,
      });
  }
  for (const contact of contacts) {
    const { ship, pos, angle, size, color, active, phase } = contact;
    const rgb = parseInt(color.slice(1), 16);
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(angle);
    paintGalacticVessel(
      ctx,
      ship.kind,
      phase,
      ship.progress,
      [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255],
      frame.motionTime,
      size,
    );
    ctx.restore();
    if (active) selection(ctx, pos, MINT, 14);
    if (frame.galaxyAlpha > 0.25)
      frame.targets.push({
        kind: "ship",
        id: ship.id,
        ...pos,
        r: 10,
        label: ship.name,
      });
  }
  if (frame.galaxyAlpha > 0.1)
    drawCaptions(ctx, frame, groups, fleet, contacts, rangeLabels);
  ctx.restore();
}
