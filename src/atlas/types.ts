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
