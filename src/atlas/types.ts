import type { Simulation, Star } from "../sim";
import type { World } from "../worlds";

export interface Point {
  x: number;
  y: number;
}
export type AtlasLevel = "galaxy" | "system" | "world";
export type GalaxyBand = "galaxy" | "sector" | "neighborhood";
export interface AtlasNavigation {
  center?: Point;
  galaxyBand?: GalaxyBand;
  spanLY?: number;
  level: AtlasLevel;
  starId: string;
  worldIndex: number;
  zoom: number;
  scaleLabel: string;
}
export interface AtlasTarget extends Point {
  kind: "star" | "world" | "ship" | "hauler" | "facility";
  id: string;
  r: number;
  label: string;
  /** Number of charted systems represented by this contact at the current scale. */
  members?: number;
  bounds?: { x: number; y: number; w: number; h: number };
  worldIndex?: number;
}
export interface AtlasFrame {
  w: number;
  h: number;
  dpr: number;
  time: number;
  /** Elapsed visual seconds. Stops when paused and stays at zero for reduced motion. */
  motionTime: number;
  paused: boolean;
  reducedMotion: boolean;
  sim: Simulation;
  selectedId: string;
  focusStarId: string;
  star: Star;
  worlds: World[];
  focusWorldIndex: number;
  selectedVesselId: string | null;
  layer: "political" | "logistics" | "resources";
  scale: number;
  /** Actual angle of the galactic plane to the screen, in radians. */
  inclination?: number;
  spanLY: number;
  galaxyBand: GalaxyBand;
  project: (x: number, y: number) => Point;
  galaxyAlpha: number;
  systemAlpha: number;
  worldAlpha: number;
  systemZoom: number;
  worldZoom: number;
  systemPan: Point;
  worldPan: Point;
  targets: AtlasTarget[];
}
