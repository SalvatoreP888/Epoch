import type { AtlasFrame } from "./types";
import type { World } from "../worlds";

export type Point = { x: number; y: number };
export type OrbitPoint = Point & {
  r: number;
  orbitX: number;
  orbitY: number;
  angle: number;
};
export type OrbitLayout = {
  cx: number;
  cy: number;
  extent: number;
  tilt: number;
  rotation: number;
};
const TAU = Math.PI * 2;
export const ORBIT_EPOCH = 2200;

/** Elliptical projection for a readable chart. Distances are labelled in physical AU. */
export function systemLayout(frame: AtlasFrame): OrbitLayout {
  const compact = frame.w < 580;
  const tilt = compact ? 0.91 : 0.67;
  const extent = Math.max(
    65,
    Math.min(
      frame.w * (compact ? 0.452 : 0.445),
      (frame.h * (compact ? 0.32 : 0.39)) / tilt,
    ),
  );
  return {
    cx: frame.w * 0.5 + frame.systemPan.x,
    cy: frame.h * 0.51 + frame.systemPan.y,
    extent: extent * frame.systemZoom,
    tilt,
    rotation: compact ? -0.38 : -0.15,
  };
}

function representativeRadius(world: World, width: number, zoom: number) {
  const radius =
    4.8 + Math.pow(Math.min(1.6, world.radiusKm / 69911), 0.55) * 10;
  return Math.max(
    3,
    radius *
      (width < 580 ? 0.82 : 1) *
      Math.pow(Math.min(5, Math.max(0.22, zoom)), 0.47),
  );
}

export function orbitAxes(frame: AtlasFrame, world: World) {
  const layout = systemLayout(frame);
  const outer = frame.worlds[frame.worlds.length - 1]?.radiusAU || 1;
  // Using a logarithmic distance scale keeps both rocky planets and ice giants selectable.
  const radialFraction = Math.log1p(7 * world.radiusAU) / Math.log1p(7 * outer);
  const a = layout.extent * (0.09 + 0.91 * radialFraction);
  return { orbitX: a, orbitY: a * layout.tilt };
}

export function orbitPointAt(
  frame: AtlasFrame,
  world: World,
  angle: number,
): OrbitPoint {
  const { cx, cy, rotation } = systemLayout(frame);
  const { orbitX, orbitY } = orbitAxes(frame, world);
  const cos = Math.cos(rotation),
    sin = Math.sin(rotation);
  const u = orbitX * Math.cos(angle),
    v = orbitY * Math.sin(angle);
  return {
    x: cx + u * cos - v * sin,
    y: cy + u * sin + v * cos,
    r: representativeRadius(world, frame.w, frame.systemZoom),
    orbitX,
    orbitY,
    angle,
  };
}

export function systemOrbitPoint(
  frame: AtlasFrame,
  worldIndex: number,
): OrbitPoint {
  const world = frame.worlds[worldIndex];
  if (!world) {
    const { cx, cy } = systemLayout(frame);
    return { x: cx, y: cy, r: 0, orbitX: 0, orbitY: 0, angle: 0 };
  }
  const year = frame.sim.year + frame.sim.remainder;
  const angle =
    world.phase +
    (TAU * (year - ORBIT_EPOCH)) / Math.max(0.02, world.periodYears);
  return orbitPointAt(frame, world, angle);
}

export function transferPoint(
  a: Point,
  b: Point,
  control: Point,
  t: number,
): Point {
  const s = 1 - t;
  return {
    x: s * s * a.x + 2 * s * t * control.x + t * t * b.x,
    y: s * s * a.y + 2 * s * t * control.y + t * t * b.y,
  };
}

export function transferControl(
  a: Point,
  b: Point,
  layout: OrbitLayout,
): Point {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const cross = (a.x - layout.cx) * dy - (a.y - layout.cy) * dx;
  const sign = cross >= 0 ? -1 : 1;
  return {
    x: (a.x + b.x) * 0.5 - sign * dy * 0.26,
    y: (a.y + b.y) * 0.5 + sign * dx * 0.26,
  };
}
