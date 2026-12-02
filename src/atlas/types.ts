export interface Point {
  x: number;
  y: number;
}
export type AtlasLevel = "galaxy" | "system" | "world";
export type GalaxyBand = "galaxy" | "sector" | "neighborhood";
export type ChartLayer = "political" | "logistics" | "resources" | "diplomacy";
export const defaultChartInclination = 31;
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
  bounds?: { x: number; y: number; w: number; h: number };
  worldIndex?: number;
}
