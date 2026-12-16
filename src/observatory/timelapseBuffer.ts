import type { Simulation } from "../sim";

/** One compact ownership snapshot of the galaxy (taken every 5 sim years). */
export interface TimelapseFrame {
  year: number;
  /**
   * Owner per star index in sim.stars order:
   * -2 = destroyed, -1 = unowned, otherwise the owning faction id.
   */
  owners: number[];
  /** Faction colors at snapshot time, indexed by faction id (historical colors preserved). */
  colors: string[];
}

export const TIMELAPSE_SNAPSHOT_YEARS = 5;
export const TIMELAPSE_MAX_FRAMES = 360;
/** Playback speed multipliers 1×/2×/4×/8× map to 2/4/8/16 frames per second. */
export const TIMELAPSE_BASE_FPS = 2;

export function timelapseFps(speed: number): number {
  return TIMELAPSE_BASE_FPS * Math.max(1, speed);
}

/**
 * Record a snapshot into the ring buffer when the 5-year bucket changes.
 * Returns true when a frame was actually pushed. Mutates `frames` in place so
 * the owner can keep it in a ref without triggering React re-renders.
 */
export function recordTimelapseFrame(
  frames: TimelapseFrame[],
  sim: Simulation,
): boolean {
  if (!sim || !Array.isArray(sim.stars) || !Number.isFinite(sim.year)) {
    return false;
  }
  const bucket = Math.floor(sim.year / TIMELAPSE_SNAPSHOT_YEARS);
  const last = frames[frames.length - 1];
  if (last && Math.floor(last.year / TIMELAPSE_SNAPSHOT_YEARS) === bucket) {
    return false;
  }
  const owners: number[] = new Array(sim.stars.length);
  for (let i = 0; i < sim.stars.length; i += 1) {
    const star = sim.stars[i];
    if (!star || star.destroyed) owners[i] = -2;
    else if (Number.isInteger(star.owner) && star.owner >= 0) owners[i] = star.owner;
    else owners[i] = -1;
  }
  const colors: string[] = [];
  for (const faction of sim.factions ?? []) {
    if (faction && Number.isInteger(faction.id) && faction.id >= 0) {
      colors[faction.id] = faction.color;
    }
  }
  frames.push({ year: sim.year, owners, colors });
  while (frames.length > TIMELAPSE_MAX_FRAMES) frames.shift();
  return true;
}
