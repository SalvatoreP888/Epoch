import { getFacilityWorld, getHaulerRoute } from "../worlds";
import type { World } from "../worlds";
import { resourceLabels } from "../sim";
import type { Facility, FacilityKind, Hauler, Resource } from "../sim";
import type { AtlasFrame, Point } from "./types";
import {
  drawPlanetSurface,
  drawWeatherDeck,
  planetHash,
  surfaceAngle,
  surfacePoint,
} from "./PlanetSurface";

const TAU = Math.PI * 2;
const mono = '"IBM Plex Mono",monospace';
const sans = '"DM Sans",sans-serif';
const colors: Record<FacilityKind, string> = {
  mine: "#e8bf86",
  refinery: "#d8a986",
  lab: "#b2b0e1",
  farm: "#9cd0ac",
  port: "#9fd2df",
};
const shortNames: Record<FacilityKind, string> = {
  mine: "Extraction site",
  refinery: "Foundry",
  lab: "Research institute",
  farm: "Biosphere farm",
  port: "Orbital terminal",
};
const siteGeo: Record<FacilityKind, [number, number]> = {
  mine: [-0.52, 0.12],
  refinery: [0.41, 0.32],
  lab: [0.44, 0.34],
  farm: [-0.5, -0.25],
  port: [0, 0],
};
const max = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
export function globeRadius(w: number, h: number, zoom: number): number {
  return Math.min(w * 0.29, h * 0.365) * zoom;
}
function visible(p: Point, w: number, h: number, pad = 0) {
  return p.x > -pad && p.x < w + pad && p.y > -pad && p.y < h + pad;
}
function shipEta(h: Hauler) {
  const year = Math.max(0, (1 - h.progress) * h.totalYears);
  return year < 0.004
    ? `${Math.ceil(year * 8766)} h`
    : year < 1
      ? `${Math.ceil(year * 365.25)} d`
      : `${year.toFixed(1)} yr`;
}
function drawStars(ctx: CanvasRenderingContext2D, frame: AtlasFrame) {
  const { w, h, worldPan } = frame;
  const sky = ctx.createRadialGradient(
    w * 0.4,
    h * 0.22,
    0,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.8,
  );
  sky.addColorStop(0, "#101e2e");
  sky.addColorStop(0.45, "#091320");
  sky.addColorStop(1, "#03070f");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  const seed = planetHash(frame.star.id) % 1543;
  for (let i = 0; i < 210; i++) {
    const a = (Math.imul(i + seed, 17389) >>> 0) % 95617,
      b = (Math.imul(i * i + 17 * i + seed, 5171) >>> 0) % 77489;
    const px = ((((a / 95617) * w + worldPan.x * 0.055) % w) + w) % w,
      py = ((((b / 77489) * h + worldPan.y * 0.055) % h) + h) % h;
    const shine = ((i * 17) % 43) / 43;
    ctx.fillStyle = `rgba(${i % 6 === 0 ? "212,191,159" : "175,204,228"},${0.15 + 0.52 * shine})`;
    const size = shine > 0.91 ? 1.55 : shine > 0.56 ? 1 : 0.64;
    ctx.fillRect(px, py, size, size);
  }
}
interface Site {
  facility: Facility;
  pos: Point;
  depth: number;
  geo: [number, number];
  orbit: boolean;
}
function physicalSites(
  frame: AtlasFrame,
  world: World,
  origin: Point,
  radius: number,
): Site[] {
  const angle = surfaceAngle(world, frame.sim.year),
    baseAngle = surfaceAngle(world, 2200);
  return frame.star.facilities
    .filter((f) => getFacilityWorld(frame.star, f) === world.index)
    .map((f) => {
      const orbit = f.location === "orbit",
        [longitude, latitude] = siteGeo[f.kind],
        offset = ((planetHash(f.id) % 29) - 14) * 0.004,
        geo: [number, number] = [
          baseAngle + longitude + offset,
          latitude + offset * 0.25,
        ];
      if (orbit) {
        const phase = 1.07 + (frame.sim.year - 2200) * 0.18,
          x = Math.cos(phase) * radius * 1.38,
          y = Math.sin(phase) * radius * 0.35;
        return {
          facility: f,
          orbit,
          geo,
          depth: Math.sin(phase),
          pos: {
            x: origin.x + x * 0.958 + y * 0.287,
            y: origin.y - x * 0.287 + y * 0.958,
          },
        };
      }
      // Place terrestrial sites over land on the real Earth albedo map.
      if (world.name === "Earth" && f.kind === "farm") {
        geo[0] = (31.7 * Math.PI) / 180;
        geo[1] = (-15.3 * Math.PI) / 180;
      } else if (world.name === "Earth" && f.kind === "lab") {
        geo[0] = (77.59 * Math.PI) / 180;
        geo[1] = (12.97 * Math.PI) / 180;
      }
      const projected = surfacePoint(geo[0], geo[1], angle);
      return {
        facility: f,
        orbit,
        geo,
        depth: projected.depth,
        pos: {
          x: origin.x + projected.x * radius,
          y: origin.y + projected.y * radius,
        },
      };
    });
}
function orbitLine(
  ctx: CanvasRenderingContext2D,
  c: Point,
  r: number,
  foreground: boolean,
) {
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(-0.291);
  ctx.lineWidth = 0.9;
  ctx.setLineDash([3, 5]);
  ctx.strokeStyle = foreground
    ? "rgba(153,205,221,.45)"
    : "rgba(137,178,206,.26)";
  ctx.beginPath();
  ctx.ellipse(
    0,
    0,
    r * 1.38,
    r * 0.35,
    0,
    foreground ? 0 : Math.PI,
    foreground ? Math.PI : TAU,
  );
  ctx.stroke();
  ctx.restore();
}
function rings(
  ctx: CanvasRenderingContext2D,
  center: Point,
  r: number,
  front: boolean,
) {
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(-0.28);
  for (let i = 0; i < 46; i++) {
    const k = i / 46,
      rad = 1.17 + k * 0.86;
    if (k > 0.62 && k < 0.68) continue;
    ctx.strokeStyle = `rgba(${i % 5 === 0 ? "211,191,154" : "158,145,129"},${(0.21 + 0.27 * Math.sin(k * 11) ** 2) * 1})`;
    ctx.lineWidth = r * 0.02;
    ctx.beginPath();
    ctx.ellipse(
      0,
      0,
      r * rad,
      r * rad * 0.24,
      0,
      front ? 0 : Math.PI,
      front ? Math.PI : TAU,
    );
    ctx.stroke();
  }
  ctx.restore();
}
function drawGrid(
  ctx: CanvasRenderingContext2D,
  c: Point,
  r: number,
  angle: number,
  strength: number,
) {
  ctx.save();
  ctx.globalAlpha *= strength;
  ctx.lineWidth = 0.65;
  ctx.strokeStyle = "#aac8ca";
  ctx.setLineDash([2, 6]);
  for (let i = -3; i <= 3; i++) {
    const y = -Math.sin((i * Math.PI) / 8) * r,
      rx = Math.cos((i * Math.PI) / 8) * r;
    ctx.beginPath();
    ctx.moveTo(c.x - rx, c.y + y);
    ctx.lineTo(c.x + rx, c.y + y);
    ctx.stroke();
  }
  for (let i = 0; i < 16; i++) {
    const lon = (i * TAU) / 16,
      depth = Math.cos(lon - angle);
    if (depth < 0) continue;
    ctx.beginPath();
    for (let j = -32; j <= 32; j++) {
      const n = surfacePoint(lon, (j / 64) * Math.PI, angle);
      if (j === -32) ctx.moveTo(c.x + n.x * r, c.y + n.y * r);
      else ctx.lineTo(c.x + n.x * r, c.y + n.y * r);
    }
    ctx.stroke();
  }
  ctx.restore();
}
type SettlementLight = {
  longitude: number;
  latitude: number;
  strength: number;
  sideways: number;
};
const lightFields = new Map<string, SettlementLight[]>();
// Longitude, latitude, and extent of established population corridors on Earth.
const urbanCorridors = [
  [139.7, 35.7, 1.5],
  [135.5, 34.7, 0.8],
  [127.0, 37.5, 1.2],
  [121.5, 31.2, 1.5],
  [118.8, 32.1, 0.9],
  [116.4, 39.9, 1.35],
  [114.1, 22.5, 0.95],
  [104.1, 30.6, 0.85],
  [106.6, 29.6, 0.8],
  [114.3, 30.6, 0.9],
  [120.9, 24.3, 0.8],
  [100.5, 13.8, 0.85],
  [106.7, 10.8, 0.65],
  [106.8, -6.2, 1],
  [121.0, 14.6, 0.8],
  [96.2, 16.8, 0.55],
  [90.4, 23.8, 0.9],
  [88.4, 22.6, 0.95],
  [77.2, 28.6, 1.25],
  [73.0, 19.1, 0.95],
  [78.5, 17.4, 0.8],
  [77.6, 13, 0.9],
  [67.0, 24.9, 0.7],
  [51.4, 35.7, 0.75],
  [44.4, 33.3, 0.7],
  [31.2, 30.0, 0.85],
  [28.1, -26.2, 0.7],
  [4.8, 51.8, 1.0],
  [9.7, 48.9, 0.9],
  [-0.1, 51.5, 1],
  [37.6, 55.8, 1],
  [28.9, 41, 0.65],
  [-74, 40.7, 1.4],
  [-87.6, 41.9, 0.9],
  [-118.3, 34, 0.95],
  [-46.6, -23.6, 1.2],
  [-58.4, -34.6, 0.9],
];
function settlementLights(world: World, sites: Site[], seed: number) {
  const key =
    seed + "|" + world.id + "|" + sites.map((s) => s.facility.id).join();
  const cached = lightFields.get(key);
  if (cached) return cached;
  let rand = planetHash(key);
  const random = () => {
    rand = (Math.imul(rand, 1664525) + 1013904223) >>> 0;
    return rand / 4294967296;
  };
  const degree = Math.PI / 180;
  const corridors =
    world.name === "Earth"
      ? urbanCorridors
      : sites
          .filter((s) => !s.orbit)
          .map((s) => [
            s.geo[0] / degree,
            s.geo[1] / degree,
            0.45 + random() * 0.55,
          ]);
  const lights: SettlementLight[] = [];
  for (const [longitude, latitude, extent] of corridors) {
    const direction = random() * TAU;
    for (let j = 0; j < 9 + extent * 13; j++) {
      const t = (random() - 0.5) * extent * 5.5,
        cross = (random() + random() - 1) * extent + 0.28 * Math.sin(t * 2);
      lights.push({
        longitude:
          (longitude +
            (Math.cos(direction) * t - Math.sin(direction) * cross) /
              Math.cos(latitude * degree)) *
          degree,
        latitude:
          (latitude + Math.sin(direction) * t + Math.cos(direction) * cross) *
          degree,
        strength: j === 0 ? 1 : 0.25 + random() * 0.6,
        sideways: random(),
      });
    }
  }
  if (lightFields.size >= 10)
    lightFields.delete(lightFields.keys().next().value!);
  lightFields.set(key, lights);
  return lights;
}
function drawNightLights(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  world: World,
  sites: Site[],
  center: Point,
  r: number,
) {
  if (!world.settled || world.population <= 0 || r < 64) return;
  const angle = surfaceAngle(world, frame.sim.year);
  const clusters = settlementLights(world, sites, frame.sim.seed);
  const alpha = ctx.globalAlpha;
  ctx.save();
  ctx.fillStyle = "#f9c78a";
  for (const light of clusters) {
    const p = surfacePoint(light.longitude, light.latitude, angle);
    if (p.depth < 0.035) continue;
    const sun = -0.72 * p.x - 0.32 * p.y + 0.42 * p.depth;
    const dark = max((0.22 - sun) * 2.9, 0, 1);
    if (dark < 0.04) continue;
    const size = max(r * 0.0034 * light.strength, 0.42, 2.35);
    ctx.globalAlpha = alpha * dark * (0.34 + 0.48 * light.strength);
    ctx.fillRect(
      center.x + p.x * r,
      center.y + p.y * r,
      size * (0.58 + 0.42 * p.depth),
      size,
    );
    if (light.strength === 1) {
      ctx.globalAlpha *= 0.11;
      ctx.beginPath();
      ctx.ellipse(
        center.x + p.x * r,
        center.y + p.y * r,
        size * 3.1,
        size * 2.3,
        light.sideways * 2,
        0,
        TAU,
      );
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Bands of emission over the dark polar cap. Heights, folds and hues follow a planet's field. */
function drawAuroras(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  world: World,
  c: Point,
  r: number,
) {
  const giant = world.type.includes("giant");
  if (
    !giant &&
    world.type !== "Ocean world" &&
    world.type !== "Terrestrial world"
  )
    return;
  const angle = surfaceAngle(world, frame.sim.year);
  const seed = (planetHash(world.id + frame.sim.seed) % 627) * 0.01;
  const t = frame.motionTime;
  const color = giant ? [119, 169, 242] : [105, 223, 181];
  const baseAlpha = ctx.globalAlpha;
  ctx.save();
  ctx.lineJoin = "round";
  for (const pole of [-1, 1]) {
    const trace: Array<{
      x: number;
      y: number;
      dx: number;
      dy: number;
      intensity: number;
    }> = [];
    for (let i = 0; i <= 64; i++) {
      const lon = angle - 1.75 + (i * 3.5) / 64;
      const fold = lon * 4.1 + seed + pole * 0.7 + t * 0.081;
      const latitude =
        pole *
        (1.15 +
          0.08 * Math.sin(lon * 2 + seed) +
          0.047 * Math.sin(fold * 1.6) +
          0.023 * Math.sin(fold * 4 - t * 0.19));
      const p = surfacePoint(lon, latitude, angle);
      const sun = -0.72 * p.x - 0.32 * p.y + 0.42 * p.depth;
      const intensity =
        max((0.35 - sun) * 2.35, 0, 1) * max(p.depth * 12 + 0.1, 0, 1);
      const height =
        (0.019 +
          0.025 * (0.5 + 0.5 * Math.cos(fold * 2.1)) +
          0.014 * (0.5 + 0.5 * Math.sin(fold * 7.7 - t * 0.18))) *
        r;
      trace.push({
        x: c.x + p.x * r * 1.006,
        y: c.y + p.y * r * 1.006,
        dx: p.x * height,
        dy: p.y * height,
        intensity,
      });
    }
    for (let i = 1; i < trace.length; i++) {
      const a = trace[i - 1],
        b = trace[i];
      if (a.intensity + b.intensity < 0.035) continue;
      ctx.globalAlpha = baseAlpha * (a.intensity + b.intensity) * 0.5;
      const grad = ctx.createLinearGradient(a.x, a.y, a.x + a.dx, a.y + a.dy);
      grad.addColorStop(0, `rgba(${color.join(",")},.46)`);
      grad.addColorStop(0.28, `rgba(${color.join(",")},.20)`);
      grad.addColorStop(1, "rgba(122,119,204,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(b.x + b.dx, b.y + b.dy);
      ctx.lineTo(a.x + a.dx, a.y + a.dy);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

function globe(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  world: World,
  center: Point,
  r: number,
  sites: Site[],
) {
  const tone =
    world.type === "Lava world"
      ? "238,112,74"
      : world.type === "Desert world"
        ? "208,156,111"
        : world.type === "Gas giant"
          ? "212,183,142"
          : "112,178,225";
  const atmosphere = ctx.createRadialGradient(
    center.x,
    center.y,
    r * 0.93,
    center.x,
    center.y,
    r * 1.2,
  );
  atmosphere.addColorStop(0, `rgba(${tone},.10)`);
  atmosphere.addColorStop(0.27, `rgba(${tone},.13)`);
  atmosphere.addColorStop(0.42, `rgba(${tone},.044)`);
  atmosphere.addColorStop(1, `rgba(${tone},0)`);
  ctx.fillStyle = atmosphere;
  const airless = world.type === "Rocky world" && world.name !== "Mars";
  if (!airless)
    ctx.fillRect(center.x - r * 1.2, center.y - r * 1.2, r * 2.4, r * 2.4);
  drawPlanetSurface(
    ctx,
    world,
    frame.sim.seed,
    frame.sim.year,
    center.x,
    center.y,
    r,
    frame.time,
    frame.motionTime,
  );
  drawNightLights(ctx, frame, world, sites, center, r);
  drawWeatherDeck(
    ctx,
    world,
    frame.sim.seed,
    frame.sim.year,
    center.x,
    center.y,
    r,
    frame.motionTime,
  );
  drawAuroras(ctx, frame, world, center, r);
  const rim = ctx.createLinearGradient(
    center.x - r,
    center.y - r * 0.5,
    center.x + r,
    center.y + r * 0.5,
  );
  rim.addColorStop(0, `rgba(${tone},${airless ? 0.22 : 0.85})`);
  rim.addColorStop(0.53, `rgba(${tone},.22)`);
  rim.addColorStop(1, `rgba(${tone},.036)`);
  ctx.strokeStyle = rim;
  ctx.lineWidth = max(r * 0.004, 1, 2.3);
  ctx.beginPath();
  ctx.arc(center.x, center.y, r * 0.993, 0, TAU);
  ctx.stroke();
  if (frame.worldZoom > 1.3 || frame.layer === "logistics")
    drawGrid(
      ctx,
      center,
      r * 0.99,
      surfaceAngle(world, frame.sim.year),
      max(0.14 + (frame.worldZoom - 1.3) * 0.048, 0.13, 0.3),
    );
}
function drawPort(
  ctx: CanvasRenderingContext2D,
  s: Site,
  time: number,
  zoom: number,
) {
  const { x, y } = s.pos;
  ctx.save();
  ctx.translate(x, y);
  const size = max(0.86 + zoom * 0.11, 0.9, 1.9);
  ctx.scale(size, size);
  ctx.rotate(-0.38);
  // Hinged photovoltaic wings turn on their truss while the docking spine holds its attitude.
  const phase = time * 0.19 + (planetHash(s.facility.id) % 628) * 0.01;
  const width = 4.2 + Math.cos(phase) * 1.45;
  ctx.strokeStyle = "#7695a6";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-15, 0);
  ctx.lineTo(15, 0);
  ctx.stroke();
  for (const dir of [-1, 1]) {
    for (let wing = 0; wing < 2; wing++) {
      const px = dir * (7.3 + wing * 5.1);
      const panels = ctx.createLinearGradient(px - width, -5, px + width, 5);
      panels.addColorStop(0, "#9ab4b8");
      panels.addColorStop(0.25, "#527d91");
      panels.addColorStop(1, "#294052");
      ctx.fillStyle = panels;
      ctx.fillRect(px - 2.15, -width, 4.3, width * 2);
      ctx.strokeStyle = "#76939f";
      ctx.lineWidth = 0.55;
      ctx.strokeRect(px - 2.15, -width, 4.3, width * 2);
      ctx.beginPath();
      ctx.moveTo(px, -width);
      ctx.lineTo(px, width);
      ctx.moveTo(px - 2.15, 0);
      ctx.lineTo(px + 2.15, 0);
      ctx.stroke();
    }
  }
  const alloy = ctx.createLinearGradient(-3, 0, 3, 0);
  alloy.addColorStop(0, "#718c98");
  alloy.addColorStop(0.28, "#e4e4ce");
  alloy.addColorStop(0.59, "#c8c9ad");
  alloy.addColorStop(1, "#556874");
  ctx.fillStyle = alloy;
  ctx.fillRect(-2.65, -6, 5.3, 11.5);
  ctx.fillRect(-4, -2, 8, 3.7);
  ctx.fillStyle = "#344854";
  ctx.fillRect(-2.7, -4.1, 5.4, 1.25);
  ctx.fillRect(-2.4, 5.7, 4.8, 1.6);
  ctx.strokeStyle = "#a6bdc2";
  ctx.lineWidth = 0.65;
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(0.6, -10);
  ctx.stroke();
  ctx.fillStyle = `rgba(174,226,202,${0.48 + 0.4 * Math.max(0, Math.sin(phase * 3)) ** 5})`;
  ctx.fillRect(-0.7, -9.8, 1.7, 1.1);
  ctx.restore();
}
function groundFootprint(
  ctx: CanvasRenderingContext2D,
  s: Site,
  zoom: number,
  time: number,
  atmosphere: boolean,
) {
  if (zoom < 1.6 || s.orbit) return;
  ctx.save();
  ctx.translate(s.pos.x, s.pos.y);
  ctx.rotate(((planetHash(s.facility.id) % 100) - 50) * 0.007);
  ctx.scale(zoom * 0.57, zoom * 0.57 * max(s.depth, 0.38, 0.96));
  ctx.globalAlpha *= max((zoom - 1.6) * 1.45, 0, 0.94);
  const kind = s.facility.kind,
    col = colors[kind];
  // Footprints are cartographic enlargements at the facility's geographic location.
  ctx.strokeStyle = col + "95";
  ctx.lineWidth = 0.75;
  ctx.fillStyle = "#182b30";
  if (kind === "farm") {
    ctx.fillStyle = "#213e35";
    ctx.fillRect(-16, -10, 32, 20);
    ctx.strokeRect(-16, -10, 32, 20);
    for (let y = -8; y <= 8; y += 4)
      for (let x = -14; x < 14; x += 7) {
        ctx.fillStyle = (x + y) % 3 ? "#547857" : "#84976b";
        ctx.fillRect(x, y, 5.8, 2.75);
      }
  } else if (kind === "mine") {
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.ellipse(-4, 0, 14 - i * 2.7, 10 - i * 1.9, -0.22, 0, TAU);
      ctx.fillStyle = i % 2 ? "#4e493a" : "#68604b";
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = "#a39063";
    ctx.fillRect(9, -8, 6, 15);
  } else {
    for (let i = 0; i < 5; i++) {
      const px = (i % 3) * 9 - 14,
        py = Math.floor(i / 3) * 8 - 9;
      ctx.fillStyle = i % 2 ? "#4a585b" : "#627378";
      ctx.fillRect(px, py, 7, 6);
      ctx.strokeRect(px, py, 7, 6);
      ctx.fillStyle = col;
      ctx.fillRect(px + 1, py + 1, 4, 1);
    }
    if (kind === "lab") {
      ctx.beginPath();
      ctx.arc(10, 6, 5, 0, TAU);
      ctx.fillStyle = "#698396";
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = "#aa9277";
      for (let i = 0; i < 3; i++) ctx.fillRect(7 + i * 3, -11, 2, 9);
    }
  }
  const phase = time + (planetHash(s.facility.id) % 2109) * 0.01;
  ctx.lineCap = "round";
  if (kind === "mine" && (s.facility.reserves ?? 0) > 0) {
    // The excavator turns inside the stepped pit and the belt leads to the ore shed.
    const boom = -0.38 + 0.52 * Math.sin(phase * 0.51);
    ctx.strokeStyle = "#b5a281";
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(1.5, 1);
    ctx.lineTo(1.5 + Math.cos(boom) * 7.2, 1 + Math.sin(boom) * 7.2);
    ctx.stroke();
    ctx.fillStyle = "#c5ae7d";
    ctx.fillRect(
      1.5 + Math.cos(boom) * 7.2 - 1.1,
      1 + Math.sin(boom) * 7.2,
      2.2,
      1.5,
    );
    ctx.strokeStyle = "#c1b28f";
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(4, 3.7);
    ctx.lineTo(12, 3.7);
    ctx.stroke();
    const loadX = 4 + ((phase * 1.8) % 7.7);
    ctx.fillStyle = "#ddd1a6";
    ctx.fillRect(loadX, 2.4, 1.8, 1);
  } else if (kind === "refinery" && s.facility.inventory.ore > 0.02) {
    const hot =
      0.5 + 0.32 * Math.sin(phase * 1.7) + 0.14 * Math.sin(phase * 3.1);
    const glow = ctx.createRadialGradient(-8, -2, 0, -8, -2, 9);
    glow.addColorStop(0, `rgba(255,175,85,${0.49 + hot * 0.24})`);
    glow.addColorStop(1, "rgba(249,139,64,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(-17, -11, 18, 18);
    ctx.fillStyle = "#eac08c";
    ctx.fillRect(-12, -4, 5.5, 1.25);
    // Condensate rises from the working stacks on worlds that retain an atmosphere.
    if (atmosphere) {
      for (let i = 0; i < 5; i++) {
        const age = (phase * 0.17 + i * 0.2) % 1;
        const px = 9 + age * 4.5 + Math.sin(phase * 0.4 + i) * age;
        ctx.fillStyle = `rgba(194,201,194,${0.2 * (1 - age)})`;
        ctx.beginPath();
        ctx.ellipse(
          px,
          -10 - age * 9,
          1 + age * 2.5,
          1.1 + age * 1.7,
          -0.25,
          0,
          TAU,
        );
        ctx.fill();
      }
    }
  } else if (kind === "farm" && s.facility.production > 0) {
    const irrigation = -12 + 24 * (0.5 - 0.5 * Math.cos(phase * 0.2));
    ctx.strokeStyle = "rgba(184,206,168,.86)";
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(irrigation, -8.5);
    ctx.lineTo(irrigation, 8.5);
    ctx.stroke();
    const mist = ctx.createLinearGradient(
      irrigation - 0.7,
      0,
      irrigation + 2.7,
      0,
    );
    mist.addColorStop(0, "rgba(185,220,204,.24)");
    mist.addColorStop(1, "rgba(175,211,203,0)");
    ctx.fillStyle = mist;
    ctx.fillRect(irrigation - 0.7, -8.25, 3.4, 16.5);
  } else if (kind === "lab") {
    const bearing = phase * 0.27;
    ctx.save();
    ctx.translate(10, 6);
    ctx.scale(1, 0.8);
    ctx.rotate(bearing);
    ctx.strokeStyle = "#cfdbdf";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 3.5, -1.12, 1.12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(2.5, -2.4);
    ctx.lineTo(0.5, 0);
    ctx.lineTo(2.5, 2.4);
    ctx.moveTo(0.5, 0);
    ctx.lineTo(-1.4, 0);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}
function drawSite(ctx: CanvasRenderingContext2D, s: Site, frame: AtlasFrame) {
  const { x, y } = s.pos,
    col = colors[s.facility.kind];
  if (s.orbit) {
    drawPort(ctx, s, frame.motionTime, frame.worldZoom);
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  if (frame.worldZoom > 2.05) {
    // The site itself becomes the map symbol as the equipment resolves.
    ctx.restore();
    return;
  }
  ctx.strokeStyle = col;
  ctx.lineWidth = 1.1;
  ctx.fillStyle = "#0d1c25";
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 2,
      px = Math.cos(angle) * 6.2,
      py = Math.sin(angle) * 6.2;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(0, 0, 2, 0, TAU);
  ctx.fill();
  ctx.restore();
}
function stockLabel(f: Facility) {
  const keys = Object.keys(f.inventory) as Resource[],
    sorted = keys
      .filter((k) => f.inventory[k] > 0.01)
      .sort((a, b) => f.inventory[b] - f.inventory[a]);
  if (!sorted.length) return "Awaiting delivery";
  const k = sorted[0];
  return `${f.inventory[k].toLocaleString(undefined, { maximumFractionDigits: 1 })} ${k === "science" ? "RP" : "kt"}  ${resourceLabels[k]}`;
}
interface Tag {
  text: string;
  detail: string;
  x: number;
  y: number;
  align: "left" | "right";
  color: string;
  anchor: Point;
  kind: "facility" | "hauler";
  id: string;
  priority: number;
}
function drawTags(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  tags: Tag[],
) {
  const small = frame.w < 520,
    used: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const tag of tags.sort((a, b) => b.priority - a.priority)) {
    ctx.font = `${small ? 10 : 11}px ${sans}`;
    const width =
        Math.max(
          ctx.measureText(tag.text).width,
          small ? 0 : ctx.measureText(tag.detail).width * 0.84,
        ) + 18,
      height = small ? 21 : 36;
    let x = max(
        tag.align === "left" ? tag.x : tag.x - width,
        10,
        frame.w - width - 10,
      ),
      y = max(tag.y - height / 2, 53, frame.h - height - 53);
    for (let tries = 0; tries < 7; tries++) {
      const other = used.find(
        (b) =>
          x < b.x + b.w + 5 &&
          x + width > b.x - 5 &&
          y < b.y + b.h + 5 &&
          y + height > b.y - 5,
      );
      if (!other) break;
      const below = other.y + other.h + 6;
      y =
        below < frame.h - height - 50
          ? below
          : Math.max(50, other.y - height - 6);
    }
    used.push({ x, y, w: width, h: height });
    const side = tag.anchor.x < x ? x : x + width,
      midY = y + height * 0.5;
    ctx.save();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = tag.color + "9a";
    ctx.beginPath();
    ctx.moveTo(tag.anchor.x, tag.anchor.y);
    ctx.lineTo((side + tag.anchor.x) / 2, midY);
    ctx.lineTo(side, midY);
    ctx.stroke();
    ctx.fillStyle = "rgba(7,18,28,.90)";
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = tag.color;
    ctx.fillRect(x, y + 3, 1.4, height - 6);
    ctx.fillStyle = "#e0e9e9";
    ctx.textBaseline = "middle";
    ctx.font = `500 ${small ? 10 : 11}px ${sans}`;
    ctx.fillText(tag.text, x + 8, y + (small ? 11 : 12));
    if (!small) {
      ctx.fillStyle = "#9cafbc";
      ctx.font = `9px ${mono}`;
      ctx.fillText(tag.detail, x + 8, y + 25);
    }
    ctx.restore();
    frame.targets.push({
      kind: tag.kind,
      id: tag.id,
      x: x + width / 2,
      y: y + height / 2,
      r: Math.min(width * 0.43, height * 0.78),
      label: tag.text,
    });
  }
}
function trackPoint(
  start: Point,
  control: Point,
  end: Point,
  t: number,
): Point {
  const s = 1 - t;
  return {
    x: s * s * start.x + 2 * s * t * control.x + t * t * end.x,
    y: s * s * start.y + 2 * s * t * control.y + t * t * end.y,
  };
}
function vesselGlyph(
  ctx: CanvasRenderingContext2D,
  p: Point,
  heading: number,
  highlight: boolean,
  h: Hauler,
  time: number,
  zoom: number,
) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(heading);
  const scale =
    max(0.77 + Math.sqrt(zoom) * 0.18, 0.88, 1.75) * (highlight ? 1.13 : 1);
  ctx.scale(scale, scale);
  const phase = time + (planetHash(h.id) % 603) * 0.01;
  if (h.mode === "ground") {
    // Small tractor, articulated cargo bed, three axles and a mast lamp.
    ctx.fillStyle = "#403b35";
    ctx.fillRect(-5.8, -2.65, 9, 5.3);
    ctx.fillStyle = "#b69162";
    ctx.fillRect(-5.8, -2.0, 6.7, 4);
    ctx.fillStyle = "#ecbd84";
    ctx.fillRect(-5.6, -2.15, 6.3, 0.75);
    ctx.fillStyle = "#75644b";
    ctx.fillRect(-3.6, -1.7, 0.6, 3.5);
    ctx.fillRect(-1.7, -1.7, 0.6, 3.5);
    ctx.fillStyle = "#d4b089";
    ctx.fillRect(1.9, -1.95, 3.2, 3.9);
    ctx.fillStyle = "#7f9a9f";
    ctx.fillRect(3.85, -1.55, 0.7, 3.05);
    ctx.fillStyle = "#233039";
    for (const axle of [-4.15, -0.05, 3.5]) {
      ctx.fillRect(axle - 0.65, -2.85, 1.3, 1.15);
      ctx.fillRect(axle - 0.65, 1.7, 1.3, 1.15);
    }
    ctx.fillStyle = "#f9dfa0";
    ctx.fillRect(4.75, -1.65, 0.6, 0.8);
  } else {
    const ferry = h.mode === "interplanetary";
    const burn =
      0.28 + 0.72 * Math.exp(-Math.min(h.progress, 1 - h.progress) * 8);
    const plume =
      (ferry ? 17 : 11) *
      burn *
      (0.94 + 0.065 * Math.sin(phase * 4.7) + 0.035 * Math.sin(phase * 8));
    const glow = ctx.createLinearGradient(-6 - plume, 0, -4.3, 0);
    glow.addColorStop(0, "rgba(98,182,218,0)");
    glow.addColorStop(0.62, "rgba(110,205,226,.34)");
    glow.addColorStop(1, "rgba(211,247,237,.92)");
    for (const port of ferry ? [-1.65, 1.65] : [0]) {
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.moveTo(-4.5, port - 1.15);
      ctx.bezierCurveTo(-7, port - 1, -7.5, port - 0.75, -5.3 - plume, port);
      ctx.quadraticCurveTo(-7, port + 0.75, -4.5, port + 1.15);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = "#657c87";
    ctx.lineWidth = 0.65;
    ctx.fillStyle = highlight ? "#f2f2db" : "#cdd8d3";
    ctx.beginPath();
    ctx.moveTo(6.8, 0);
    ctx.lineTo(2.1, -1.85);
    ctx.lineTo(-3.9, -2.1);
    ctx.lineTo(-5.2, -1.15);
    ctx.lineTo(-5.2, 1.2);
    ctx.lineTo(-3.9, 2.1);
    ctx.lineTo(2.1, 1.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (ferry) {
      for (const side of [-1, 1]) {
        ctx.fillStyle = "#92aeb2";
        ctx.fillRect(-4.1, side * 2.35 - 1.0, 4.75, 2.0);
        ctx.fillStyle = "#ddd1a1";
        ctx.fillRect(-2.7, side * 2.35 - 0.65, 1.1, 1.3);
      }
      ctx.fillStyle = "#99b7c0";
      ctx.fillRect(0.35, -0.9, 2.1, 1.8);
    } else {
      ctx.fillStyle = "#71969f";
      ctx.beginPath();
      ctx.moveTo(4.35, 0);
      ctx.lineTo(2.15, -1.25);
      ctx.lineTo(2.15, 1.25);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}
function drawTransports(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
  world: World,
  sites: Site[],
  c: Point,
  r: number,
  tags: Tag[],
) {
  const { star } = frame,
    local = new Map(sites.map((s) => [s.facility.id, s]));
  const candidates = star.haulers.filter((h) => {
    const route = getHaulerRoute(star, h);
    return (
      route.originWorld === world.index ||
      route.destinationWorld === world.index
    );
  });
  // Interplanetary traffic enters the close planetary frame only on departure or final approach.
  // The entire crossing remains visible at the system scale.
  for (const h of candidates) {
    const route = getHaulerRoute(star, h),
      selected = h.id === frame.selectedVesselId;
    const from = local.get(h.origin),
      to = local.get(h.destination),
      crossing = route.originWorld !== route.destinationWorld;
    let start: Point, end: Point, control: Point, t: number;
    if (crossing) {
      const departing = route.originWorld === world.index,
        s = departing ? from : to,
        nearPort = departing ? h.progress < 0.11 : h.progress > 0.89;
      if (!s || !nearPort || (!s.orbit && s.depth < 0)) continue;
      const angle =
        (planetHash(
          `${departing ? route.destinationWorld : route.originWorld}-${star.id}`,
        ) %
          628) /
        100;
      const far = {
        x: c.x + Math.cos(angle) * r * 2.15,
        y: c.y + Math.sin(angle) * r * 1.7,
      };
      start = departing ? s.pos : far;
      end = departing ? far : s.pos;
      t = departing ? h.progress / 0.11 : (h.progress - 0.89) / 0.11;
      control = {
        x: (start.x + end.x) / 2,
        y: (start.y + end.y) / 2 - r * 0.37,
      };
    } else {
      if (
        !from ||
        !to ||
        (!from.orbit && from.depth < 0) ||
        (!to.orbit && to.depth < 0)
      )
        continue;
      start = from.pos;
      end = to.pos;
      t = h.progress;
      control = {
        x: (start.x + end.x) / 2 + (from.orbit || to.orbit ? r * 0.08 : 0),
        y:
          (start.y + end.y) / 2 -
          (from.orbit || to.orbit ? r * 0.19 : r * 0.045),
      };
    }
    const ground = h.mode === "ground",
      color = ground ? "#d8b97e" : "#92cdd5";
    ctx.save();
    ctx.setLineDash(ground ? [2.5, 3] : [5, 4]);
    ctx.strokeStyle = color + (selected ? "c8" : "78");
    ctx.lineWidth = selected ? 1.55 : 0.9;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(control.x, control.y, end.x, end.y);
    ctx.stroke();
    ctx.restore();
    const p = trackPoint(start, control, end, t);
    if (!visible(p, frame.w, frame.h, 8)) continue;
    const dir = {
      x: 2 * (1 - t) * (control.x - start.x) + 2 * t * (end.x - control.x),
      y: 2 * (1 - t) * (control.y - start.y) + 2 * t * (end.y - control.y),
    };
    vesselGlyph(
      ctx,
      p,
      Math.atan2(dir.y, dir.x),
      selected,
      h,
      frame.motionTime,
      frame.worldZoom,
    );
    const label = `${h.name} · ETA ${shipEta(h)}`;
    frame.targets.push({
      kind: "hauler",
      id: h.id,
      x: p.x,
      y: p.y,
      r: 13,
      label,
    });
    if (
      selected ||
      (frame.layer === "logistics" &&
        frame.w > 550 &&
        tags.filter((q) => q.kind === "hauler").length === 0)
    ) {
      const cargo = (Object.entries(h.cargo) as Array<[Resource, number]>)
        .filter(([, v]) => v > 0.001)
        .sort((a, b) => b[1] - a[1])[0];
      tags.push({
        text: h.name,
        detail: `ETA ${shipEta(h)}${cargo ? ` · ${cargo[1].toFixed(1)} kt ${resourceLabels[cargo[0]]}` : ""}`,
        anchor: p,
        x: p.x + 26,
        y: p.y - 42,
        align: "left",
        color,
        kind: "hauler",
        id: h.id,
        priority: 4,
      });
    }
  }
}
export function drawWorld(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
): void {
  const world = frame.worlds[frame.focusWorldIndex];
  if (!world || frame.worldAlpha <= 0.003) return;
  const { w, h } = frame,
    center = { x: w * 0.5 + frame.worldPan.x, y: h * 0.5 + frame.worldPan.y },
    r = globeRadius(w, h, frame.worldZoom),
    small = w < 520;
  if (!Number.isFinite(r) || r < 1) return;
  ctx.save();
  ctx.globalAlpha *= frame.worldAlpha;
  drawStars(ctx, frame);
  const sites = physicalSites(frame, world, center, r),
    port = sites.some((s) => s.orbit),
    ringed =
      world.name === "Saturn" ||
      (world.radiusKm > 13000 &&
        world.traits.some((trait) => /ring/i.test(trait)));
  if (port) orbitLine(ctx, center, r, false);
  if (ringed) rings(ctx, center, r, false);
  for (const s of sites) {
    if (s.orbit && s.depth < 0) drawSite(ctx, s, frame);
  }
  globe(ctx, frame, world, center, r, sites);
  if (ringed) rings(ctx, center, r, true);
  if (port) orbitLine(ctx, center, r, true);
  const tags: Tag[] = [];
  const shown = sites.filter(
    (s) =>
      (s.orbit
        ? s.depth >= 0 || Math.hypot(s.pos.x - center.x, s.pos.y - center.y) > r
        : s.depth > 0.01) && visible(s.pos, w, h, 0),
  );
  for (const s of shown) {
    const right = s.pos.x >= center.x;
    tags.push({
      text: small ? shortNames[s.facility.kind] : s.facility.name,
      detail: stockLabel(s.facility),
      anchor: s.pos,
      align: right ? "left" : "right",
      x: s.pos.x + (right ? 1 : -1) * (small ? 13 : 24),
      y: s.pos.y + (s.orbit ? -26 : s.facility.kind === "farm" ? 24 : 17),
      color: colors[s.facility.kind],
      kind: "facility",
      id: s.facility.id,
      priority: s.orbit ? 2 : 1,
    });
  }
  drawTransports(ctx, frame, world, sites, center, r, tags);
  if (frame.worldAlpha > 0.55) drawTags(ctx, frame, tags);
  for (const s of shown) {
    groundFootprint(
      ctx,
      s,
      frame.worldZoom,
      frame.motionTime,
      world.type !== "Rocky world" || world.name === "Mars",
    );
    drawSite(ctx, s, frame);
    if (frame.worldAlpha > 0.55)
      frame.targets.push({
        kind: "facility",
        id: s.facility.id,
        x: s.pos.x,
        y: s.pos.y,
        r: 12,
        label: s.facility.name,
      });
  }
  ctx.restore();
}
