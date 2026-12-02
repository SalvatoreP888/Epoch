import { useEffect, useRef } from "react";
import type { Simulation, Star } from "./sim";
import { GALAXY_DIAMETER_LY, LIGHT_YEARS_PER_UNIT } from "./galacticSpace";
import { getWorlds } from "./worlds";
import { presentAtlas } from "./atlas/presentation";
import { AtlasPhenomena } from "./atlas/Phenomena";
import { drawGalaxy } from "./atlas/GalaxyView";
import { drawSystem } from "./atlas/SystemView";
import { drawWorld, globeRadius } from "./atlas/WorldView";
import { systemOrbitPoint } from "./atlas/orbits";
import type {
  AtlasFrame,
  AtlasLevel,
  AtlasNavigation,
  AtlasTarget,
  GalaxyBand,
  Point,
} from "./atlas/types";
import "./Galaxy.css";

interface NavigationCommand {
  key: number;
  level: AtlasLevel;
  galaxyBand?: GalaxyBand;
  point?: Point;
  starId?: string;
  worldIndex?: number;
}

export interface GalaxyProps {
  inclination?: number;
  simulation: Simulation;
  paused: boolean;
  selectedId: string;
  onSelect: (id: string) => void;
  onResolveStar?: (id: string) => Star | undefined;
  layer: "political" | "logistics" | "resources";
  focusKey: number;
  zoomCommand: { delta: number; key: number };
  onZoom?: (ratio: number) => void;
  onScale?: (lightYears: number) => void;
  tool: "observe" | "seed" | "enrich" | "supernova";
  onIntervene?: (id: string) => void;
  navCommand?: NavigationCommand;
  onExplore?: (state: AtlasNavigation) => void;
  onInspect?: (target: AtlasTarget) => void;
  selectedVesselId?: string | null;
  followId?: string | null;
  onStopFollow?: () => void;
}

const DEPTH = {
  far: -3.1,
  galaxy: 0,
  enterSystem: 15.8,
  system: 19.2,
  enterWorld: 21.1,
  world: 22.7,
  surface: 24.7,
};
const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
let lastIntroSeed: number | undefined;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const SECTOR_SPAN_LY = 2800;
const NEIGHBORHOOD_SPAN_LY = 30;
function bandForSpan(span: number): GalaxyBand {
  return span > 14000 ? "galaxy" : span > 125 ? "sector" : "neighborhood";
}
function lightYearLabel(ly: number) {
  if (ly >= 1000)
    return `${(ly / 1000).toLocaleString("en-US", { maximumFractionDigits: ly < 10000 ? 1 : 0 })} kly`;
  return `${ly.toLocaleString("en-US", { maximumFractionDigits: ly >= 20 ? 0 : ly >= 1 ? 1 : 2 })} ly`;
}
const zero = (): Point => ({ x: 0, y: 0 });
const origin = zero();
function settlePoint(point: Point, destination: Point, gain: number) {
  point.x = mix(point.x, destination.x, gain);
  point.y = mix(point.y, destination.y, gain);
  if (Math.hypot(point.x - destination.x, point.y - destination.y) > 0.006)
    return false;
  point.x = destination.x;
  point.y = destination.y;
  return true;
}
function blend(min: number, max: number, depth: number) {
  const p = clamp((depth - min) / (max - min), 0, 1);
  return p * p * (3 - 2 * p);
}
function levelOf(depth: number): AtlasLevel {
  if (depth >= (DEPTH.enterWorld + DEPTH.world) / 2) return "world";
  if (depth >= (DEPTH.enterSystem + DEPTH.system) / 2) return "system";
  return "galaxy";
}
function systemMagnification(depth: number) {
  const arrival = blend(DEPTH.enterSystem, DEPTH.system, depth);
  const departure = blend(DEPTH.enterWorld, DEPTH.world, depth);
  return (
    2 ** mix(-3.3, 0, arrival) *
    2 ** (clamp(depth - DEPTH.system, 0, 2.25) * 0.64 + 1.45 * departure)
  );
}
function surfaceMagnification(depth: number) {
  return 2 ** clamp(depth - DEPTH.world, 0, DEPTH.surface - DEPTH.world);
}
function hitTarget(
  targets: AtlasTarget[],
  point: Point,
  kind?: AtlasTarget["kind"],
  radius = 0,
) {
  let nearest: AtlasTarget | undefined;
  let best = Infinity;
  for (const target of targets) {
    if (kind && target.kind !== kind) continue;
    const distance = Math.hypot(point.x - target.x, point.y - target.y);
    const box = target.bounds;
    const onLabel =
      box &&
      point.x >= box.x &&
      point.x <= box.x + box.w &&
      point.y >= box.y &&
      point.y <= box.y + box.h;
    if (!onLabel && distance > Math.max(radius, target.r + 3, 7)) continue;
    // Small moving vessels remain selectable when they cross a larger planet.
    const markerScore = distance / Math.max(7, Math.min(14, target.r));
    const score = onLabel ? Math.min(0.85, markerScore) : markerScore;
    if (score < best) {
      nearest = target;
      best = score;
    }
  }
  return nearest;
}

/** The camera uses nested chart projections. At each handoff the incoming view grows
 * from the actual screen position of its parent star or planet. */
export default function Galaxy(props: GalaxyProps) {
  const surfaceRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    const canvas = surfaceRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return;
    const ctx: CanvasRenderingContext2D = context;
    const surface: HTMLCanvasElement = canvas;
    let w = 1,
      h = 1,
      dpr = 1,
      fit = 1;
    const targetPitch = () =>
      radians(
        clamp(
          latest.current.inclination ?? (surface.clientWidth < 580 ? 20 : 46),
          0,
          84,
        ),
      );
    let orbitPitch = targetPitch();
    let pitch = orbitPitch;
    let firstPaint = true;
    let presetSpan: number | undefined;
    const yStretch = () => Math.cos(pitch);
    function fitOverview() {
      const diameter = GALAXY_DIAMETER_LY / LIGHT_YEARS_PER_UNIT;
      const projectedHeight =
        diameter * (0.82 * Math.cos(orbitPitch) + 0.025 * Math.sin(orbitPitch));
      const widthFraction = w < 600 && h > w * 1.2 ? 1.04 : 0.91;
      fit = Math.min((w * widthFraction) / diameter, (h * 0.86) / projectedHeight);
    }
    let baseCenter = zero(),
      center = zero(),
      systemPan = zero(),
      worldPan = zero();
    let depth = DEPTH.galaxy,
      goal = depth;
    let zoomVelocity = 0;
    let zoomAnchor: { point: Point; level: AtlasLevel } | undefined;
    let galaxyAimDepth: number | undefined;
    let worldAimDepth: number | undefined;
    let deferredNav: NavigationCommand | undefined;
    let recenterGalaxy: Point | undefined;
    let recenterSystem = false,
      recenterWorld = false;
    let focusStarId = latest.current.selectedId,
      worldIndex = focusStarId === "sol" ? 2 : 0;
    let seed = latest.current.simulation.seed;
    let lastSelection = latest.current.selectedId;
    let lastFocus = latest.current.focusKey;
    let lastZoomKey = latest.current.zoomCommand.key;
    let lastNavKey: number | undefined;
    let previousFollowId: string | null = null;
    let followAge = 0;
    let followStopped = false;
    let currentFrame: AtlasFrame | undefined;
    let publishedCenter: Point | undefined;
    let freeBrowse = false;
    let previousStatus = "",
      lastPublish = 0,
      raf = 0,
      previousTime = performance.now();
    let cachedWorlds: ReturnType<typeof getWorlds> = [];
    let motionTime = 0;
    let source = latest.current.simulation;
    let phenomena = new AtlasPhenomena(source);
    let cachedStar: AtlasFrame["star"] | undefined;
    let hover: Point | undefined;
    let hovering: AtlasTarget | undefined;
    let pressAt = zero(),
      dragged = false,
      wasPinching = false;
    let touchDescentAt = -1000;
    let lastTapAt = 0,
      lastTap = zero(),
      tapTimer = 0;
    const pointers = new Map<number, Point>();
    const prefersReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );

    function resize() {
      const rect = surface.getBoundingClientRect();
      w = Math.max(1, rect.width);
      h = Math.max(1, rect.height);
      dpr = clamp(window.devicePixelRatio || 1, 1, 2);
      surface.width = Math.round(w * dpr);
      surface.height = Math.round(h * dpr);
      // The diameter belongs to the simulated disk; the catalog is deliberately
      // sparse and can grow as the player surveys stars.
      baseCenter = zero();
      fitOverview();
      if (presetSpan !== undefined) goal = depthForSpan(presetSpan);
    }
    function depthForSpan(spanLY: number) {
      return clamp(
        Math.log2((w * LIGHT_YEARS_PER_UNIT) / (fit * spanLY)),
        DEPTH.far,
        DEPTH.enterSystem,
      );
    }
    function findStar(id: string) {
      return (
        latest.current.simulation.stars.find((s) => s.id === id) ??
        latest.current.onResolveStar?.(id)
      );
    }
    function actualCenter() {
      const f = currentFrame;
      if (!f) return;
      const p = f.project(0, 0);
      center = {
        x: (w / 2 - p.x) / f.scale,
        y: (h / 2 - p.y) / (f.scale * yStretch()),
      };
      galaxyAimDepth = undefined;
    }
    function reset(immediate = false) {
      goal = DEPTH.galaxy;
      presetSpan = undefined;
      freeBrowse = false;
      deferredNav = undefined;
      zoomAnchor = undefined;
      recenterGalaxy = { ...baseCenter };
      recenterSystem = true;
      recenterWorld = true;
      if (immediate) {
        center = { ...baseCenter };
        systemPan = zero();
        worldPan = zero();
        zoomVelocity = 0;
        galaxyAimDepth = undefined;
        worldAimDepth = undefined;
        focusStarId = latest.current.selectedId;
        worldIndex = focusStarId === "sol" ? 2 : 0;
      }
      previousStatus = "";
    }
    function setFocus(id: string) {
      const star = findStar(id);
      if (!star) return;
      if (focusStarId !== id || !cachedStar) {
        worldIndex = id === "sol" ? 2 : 0;
        systemPan = zero();
        worldPan = zero();
      }
      focusStarId = id;
      freeBrowse = false;
    }
    function navigate(command: NavigationCommand) {
      presetSpan = undefined;
      deferredNav = undefined;
      zoomAnchor = undefined;
      const crossingStars = command.starId && command.starId !== focusStarId;
      const crossingWorlds =
        command.worldIndex !== undefined && command.worldIndex !== worldIndex;
      if (!prefersReduced.matches) {
        const destination =
          command.point ??
          (crossingStars && command.starId
            ? findStar(command.starId)
            : undefined);
        const from =
          levelOf(depth) === "galaxy"
            ? (publishedCenter ?? center)
            : findStar(focusStarId);
        const distance =
          destination && from
            ? Math.hypot(destination.x - from.x, destination.y - from.y) *
              LIGHT_YEARS_PER_UNIT
            : 0;
        const sharedDepth = depthForSpan(
          Math.max(NEIGHBORHOOD_SPAN_LY, distance * 2.8),
        );
        if (destination && depth > sharedDepth + 0.12) {
          // A trip to another spiral arm first backs out far enough to frame both places.
          // Siblings in a star cluster only require a neighborhood-scale pullback.
          deferredNav = command;
          goal = sharedDepth;
          return;
        }
        if (crossingWorlds && depth > DEPTH.enterWorld + 0.02) {
          deferredNav = command;
          goal = DEPTH.system;
          return;
        }
      }
      if (command.starId) setFocus(command.starId);
      if (command.worldIndex !== undefined) worldIndex = command.worldIndex;
      if (command.level === "galaxy") {
        if (
          command.galaxyBand === "galaxy" ||
          (!command.starId && !command.galaxyBand)
        ) {
          reset();
          return;
        }
        const destination =
          command.point ?? findStar(command.starId ?? focusStarId);
        if (!destination) return;
        actualCenter();
        recenterGalaxy = { x: destination.x, y: destination.y };
        freeBrowse = Boolean(command.point);
        const band = command.galaxyBand ?? "neighborhood";
        let span = band === "sector" ? SECTOR_SPAN_LY : NEIGHBORHOOD_SPAN_LY;
        const vessel = latest.current.simulation.ships.find(
          (s) => s.id === latest.current.followId,
        );
        if (vessel) {
          const from = findStar(vessel.origin),
            to = findStar(vessel.destination);
          if (from && to) {
            recenterGalaxy = {
              x: mix(from.x, to.x, vessel.progress),
              y: mix(from.y, to.y, vessel.progress),
            };
            span = Math.max(
              NEIGHBORHOOD_SPAN_LY * 0.4,
              Math.hypot(to.x - from.x, to.y - from.y) *
                LIGHT_YEARS_PER_UNIT *
                1.7,
            );
          }
        }
        presetSpan = span;
        goal = depthForSpan(span);
      } else {
        if (depth <= DEPTH.enterSystem) galaxyAimDepth = depth;
        if (command.level === "system") recenterSystem = true;
        if (command.level === "world") {
          recenterWorld = true;
          if (depth <= DEPTH.enterWorld)
            worldAimDepth = Math.max(DEPTH.system, depth);
        }
        goal = DEPTH[command.level];
      }
    }
    function pointFor(event: { clientX: number; clientY: number }): Point {
      const rect = surface.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }
    function stopFollow() {
      if (!latest.current.followId || followStopped) return;
      followStopped = true;
      delete surface.dataset.following;
      latest.current.onStopFollow?.();
    }
    function pan(dx: number, dy: number) {
      stopFollow();
      deferredNav = undefined;
      recenterGalaxy = undefined;
      recenterSystem = false;
      recenterWorld = false;
      const level = levelOf(depth);
      if (level === "galaxy") {
        freeBrowse = true;
        if (galaxyAimDepth !== undefined) actualCenter();
        const scale = currentFrame?.scale ?? fit;
        center.x -= dx / scale;
        center.y -= dy / (scale * yStretch());
      } else {
        const p = level === "world" ? worldPan : systemPan;
        p.x += dx;
        p.y += dy;
      }
    }
    function zoomBy(delta: number, anchor?: Point) {
      presetSpan = undefined;
      stopFollow();
      deferredNav = undefined;
      recenterGalaxy = undefined;
      recenterSystem = false;
      recenterWorld = false;
      const prev = goal;
      const max = currentFrame?.star.destroyed ? DEPTH.system : DEPTH.surface;
      let next = clamp(prev + delta, DEPTH.far, max);
      if (next === prev) return;
      const targets = currentFrame?.targets || [];
      if (prev < DEPTH.enterSystem && next >= DEPTH.enterSystem) {
        const point = anchor ?? { x: w / 2, y: h / 2 };
        const target = hitTarget(targets, point, "star", Math.min(w, h) * 0.27);
        if (target || (!anchor && !freeBrowse)) {
          setFocus(target?.id ?? focusStarId);
          galaxyAimDepth = Math.min(depth, DEPTH.enterSystem);
          systemPan = zero();
          worldPan = zero();
        } else {
          // Empty interstellar space has no solar system to enter.
          next = DEPTH.enterSystem - 0.025;
        }
      }
      if (!anchor && delta > 0 && next < DEPTH.enterSystem && !freeBrowse) {
        const selected = latest.current.simulation.stars.find(
          (s) => s.id === focusStarId,
        );
        if (selected) recenterGalaxy = { x: selected.x, y: selected.y };
      }
      if (anchor && next <= DEPTH.enterSystem) freeBrowse = true;
      if (prev < DEPTH.enterWorld && next >= DEPTH.enterWorld) {
        const target =
          anchor && hitTarget(targets, anchor, "world", Math.max(w, h));
        if (target?.worldIndex !== undefined) worldIndex = target.worldIndex;
        worldAimDepth = clamp(depth, DEPTH.system, DEPTH.enterWorld);
        worldPan = zero();
      }
      const level = levelOf(depth);
      // A few screen pixels can span hundreds of light-years. When zooming
      // directly over a contact, pin the lens to its center through the dive.
      const contact =
        anchor && delta > 0 && level === "galaxy"
          ? hitTarget(targets, anchor, "star", 10)
          : undefined;
      zoomAnchor = anchor ? { point: contact ?? anchor, level } : undefined;
      goal = next;
    }
    // Apply pointer anchoring to the scale actually drawn this frame. Applying
    // the entire wheel step up front makes the scene jump ahead of the lens.
    function anchorZoom(
      prev: number,
      next: number,
      oldFit: number,
      oldVertical: number,
    ) {
      if (!zoomAnchor || prev === next) return;
      const { point: anchor, level } = zoomAnchor;
      if (
        level === "galaxy" &&
        next <= DEPTH.enterSystem &&
        prev <= DEPTH.enterSystem
      ) {
        const offset = { x: anchor.x - w / 2, y: anchor.y - h / 2 };
        const before = oldFit * 2 ** prev,
          after = fit * 2 ** next;
        center.x += offset.x * (1 / before - 1 / after);
        center.y +=
          offset.y * (1 / (before * oldVertical) - 1 / (after * yStretch()));
      } else if (
        level === "system" &&
        prev >= DEPTH.system &&
        next >= DEPTH.system &&
        prev <= DEPTH.enterWorld &&
        next <= DEPTH.enterWorld
      ) {
        const factor = systemMagnification(next) / systemMagnification(prev);
        systemPan.x += (anchor.x - w * 0.5 - systemPan.x) * (1 - factor);
        systemPan.y += (anchor.y - h * 0.51 - systemPan.y) * (1 - factor);
      } else if (
        level === "world" &&
        prev >= DEPTH.world &&
        next >= DEPTH.world
      ) {
        const factor = surfaceMagnification(next) / surfaceMagnification(prev);
        worldPan.x += (anchor.x - w / 2 - worldPan.x) * (1 - factor);
        worldPan.y += (anchor.y - h / 2 - worldPan.y) * (1 - factor);
      }
    }
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? h : 1;
      const delta = -event.deltaY * unit * (event.ctrlKey ? 0.018 : 0.005);
      zoomBy(clamp(delta, -1.4, 1.4), pointFor(event));
    }
    function inspect(target: AtlasTarget | undefined) {
      if (!target) return;
      stopFollow();
      const p = latest.current;
      if (p.tool !== "observe") {
        p.onIntervene?.(target.kind === "star" ? target.id : focusStarId);
        return;
      }
      if (target.kind === "star") {
        setFocus(target.id);
        p.onSelect(target.id);
      } else {
        if (target.kind === "world" && target.worldIndex !== undefined)
          worldIndex = target.worldIndex;
        p.onInspect?.(target);
      }
    }
    function descend(point: Point) {
      presetSpan = undefined;
      stopFollow();
      if (latest.current.tool !== "observe") return;
      deferredNav = undefined;
      zoomAnchor = undefined;
      const targets = currentFrame?.targets || [];
      const level = levelOf(depth);
      if (level === "galaxy") {
        const star = hitTarget(targets, point, "star", 20);
        if (!star) {
          zoomBy(2.6, point);
          return;
        }
        setFocus(star.id);
        if (
          (star.members ?? 1) > 1 &&
          (currentFrame?.spanLY ?? Infinity) > NEIGHBORHOOD_SPAN_LY * 2
        ) {
          latest.current.onSelect(star.id);
          navigate({
            key: 0,
            level: "galaxy",
            galaxyBand: "neighborhood",
            starId: star.id,
          });
          return;
        }
        galaxyAimDepth = depth;
        systemPan = zero();
        worldPan = zero();
        goal = DEPTH.system;
      } else if (level === "system" && currentFrame?.worlds.length) {
        const world = hitTarget(targets, point, "world", 65);
        if (world?.worldIndex !== undefined) worldIndex = world.worldIndex;
        worldAimDepth = Math.max(DEPTH.system, depth);
        worldPan = zero();
        goal = DEPTH.world;
      } else if (level === "world")
        zoomBy(goal < DEPTH.surface - 0.1 ? 0.8 : -0.8, point);
    }
    function pointerDown(event: PointerEvent) {
      if (event.button !== 0) return;
      const pos = pointFor(event);
      surface.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, pos);
      if (pointers.size === 1) {
        pressAt = pos;
        dragged = false;
        wasPinching = false;
      }
      if (pointers.size > 1) {
        wasPinching = true;
        dragged = true;
        clearTimeout(tapTimer);
      }
    }
    function pointerMove(event: PointerEvent) {
      const next = pointFor(event),
        previous = pointers.get(event.pointerId);
      hover = event.pointerType === "touch" ? undefined : next;
      if (!previous) return;
      if (pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
        if (other) {
          const oldLength = Math.hypot(
            previous.x - other.x,
            previous.y - other.y,
          );
          const newLength = Math.hypot(next.x - other.x, next.y - other.y);
          const mid = { x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 };
          if (oldLength > 1 && newLength > 1)
            zoomBy(Math.log2(newLength / oldLength) * 1.8, mid);
          pan((next.x - previous.x) / 2, (next.y - previous.y) / 2);
        }
      } else if (pointers.size === 1) {
        if (Math.hypot(next.x - pressAt.x, next.y - pressAt.y) > 4)
          dragged = true;
        if (dragged) {
          pan(next.x - previous.x, next.y - previous.y);
          surface.dataset.dragging = "true";
        }
      }
      pointers.set(event.pointerId, next);
    }
    function pointerUp(event: PointerEvent) {
      if (!pointers.has(event.pointerId)) return;
      pointers.delete(event.pointerId);
      if (surface.hasPointerCapture(event.pointerId))
        surface.releasePointerCapture(event.pointerId);
      surface.dataset.dragging = "false";
      if (dragged || wasPinching || event.type === "pointercancel") return;
      const pos = pointFor(event);
      const target = hitTarget(currentFrame?.targets || [], pos);
      if (
        latest.current.tool !== "observe" &&
        !target &&
        levelOf(depth) !== "galaxy"
      ) {
        latest.current.onIntervene?.(focusStarId);
        return;
      }
      const now = performance.now();
      const doubleTap =
        event.pointerType === "touch" &&
        now - lastTapAt < 310 &&
        Math.hypot(pos.x - lastTap.x, pos.y - lastTap.y) < 23;
      if (doubleTap) {
        clearTimeout(tapTimer);
        lastTapAt = 0;
        touchDescentAt = now;
        descend(pos);
      } else {
        lastTapAt = now;
        lastTap = pos;
        if (
          event.pointerType === "touch" &&
          (target?.kind === "star" || target?.kind === "world")
        ) {
          clearTimeout(tapTimer);
          tapTimer = window.setTimeout(() => inspect(target), 315);
        } else inspect(target);
      }
    }
    function doubleClick(event: MouseEvent) {
      if (lastTapAt === 0 && performance.now() - touchDescentAt < 400) return;
      descend(pointFor(event));
    }
    function pointerLeave() {
      hover = undefined;
    }
    function homeKey(event: KeyboardEvent) {
      if (
        (event.key !== "Home" && !/^[1-5]$/.test(event.key)) ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (event.target instanceof HTMLElement &&
          event.target.closest(
            "input,textarea,select,[role='dialog'],[contenteditable='true']",
          ))
      )
        return;
      event.preventDefault();
      stopFollow();
      if (event.key === "Home" || event.key === "1") reset();
      else if (event.key === "2" || event.key === "3")
        navigate({
          key: 0,
          level: "galaxy",
          starId: focusStarId,
          galaxyBand: event.key === "2" ? "sector" : "neighborhood",
        });
      else
        navigate({
          key: 0,
          level: event.key === "4" ? "system" : "world",
          starId: focusStarId,
          worldIndex,
        });
    }
    function publish(frame: AtlasFrame, time: number) {
      const level = levelOf(depth);
      const zoom = Math.round(2 ** depth * 100) / 100;
      const ly = (130 * LIGHT_YEARS_PER_UNIT) / frame.scale;
      let scaleLabel = lightYearLabel(ly);
      if (level === "system") scaleLabel = "Logarithmic AU";
      if (level === "world") {
        const km =
          ((frame.worlds[worldIndex]?.radiusKm ?? 0) * 130) /
          Math.max(1, globeRadius(w, h, frame.worldZoom));
        scaleLabel = `${Math.round(km).toLocaleString()} km`;
      }
      const zeroPixel = frame.project(0, 0);
      const viewCenter = {
        x: (w / 2 - zeroPixel.x) / frame.scale,
        y: (h / 2 - zeroPixel.y) / (frame.scale * yStretch()),
      };
      const moved =
        level === "galaxy" &&
        (!publishedCenter ||
          Math.hypot(
            (viewCenter.x - publishedCenter.x) * frame.scale,
            (viewCenter.y - publishedCenter.y) * frame.scale * yStretch(),
          ) > 2);
      const status = `${level}|${focusStarId}|${worldIndex}|${zoom}|${scaleLabel}`;
      if (
        (!moved && status === previousStatus) ||
        (time - lastPublish < 75 && (depth !== goal || moved))
      )
        return;
      publishedCenter = viewCenter;
      previousStatus = status;
      lastPublish = time;
      surface.dataset.level = level;
      surface.dataset.subscale = level === "galaxy" ? frame.galaxyBand : level;
      surface.dataset.spanLy = String(frame.spanLY);
      surface.dataset.star = focusStarId;
      surface.dataset.world = String(worldIndex);
      surface.dataset.zoom = String(zoom);
      latest.current.onExplore?.({
        level,
        starId: focusStarId,
        worldIndex,
        zoom,
        scaleLabel,
        galaxyBand: frame.galaxyBand,
        spanLY: frame.spanLY,
        center: viewCenter,
      });
      latest.current.onZoom?.(zoom);
      latest.current.onScale?.(ly);
    }
    function drawHover(target: AtlasTarget) {
      if (pointers.size || !hover) return;
      let text: string;
      if (target.kind === "star" && target.id.startsWith("survey-")) {
        text = `${target.label}  ·  Survey catalog`;
      } else if (target.kind === "ship" || target.kind === "hauler") {
        const carrier =
          target.kind === "ship"
            ? latest.current.simulation.ships.find((s) => s.id === target.id)
            : cachedStar?.haulers.find((s) => s.id === target.id);
        if (!carrier) return;
        const years = Math.max(0, carrier.totalYears * (1 - carrier.progress));
        const eta =
          years >= 1
            ? `${years.toFixed(years >= 10 ? 0 : 1)} yr`
            : `${Math.ceil(years * 365.25)} d`;
        text = target.label.includes("ETA ")
          ? target.label
          : `${target.label}  ·  ETA ${eta}`;
      } else return;
      ctx.save();
      ctx.font = '11px "DM Sans", sans-serif';
      const width = Math.min(w - 12, ctx.measureText(text).width + 22);
      const left = clamp(target.x + 16, 6, Math.max(6, w - width - 6));
      const top = clamp(target.y - 34, 6, h - 31);
      ctx.fillStyle = "#0b1727ee";
      ctx.fillRect(left, top, width, 27);
      ctx.strokeStyle = "#8abbd46e";
      ctx.strokeRect(left + 0.5, top + 0.5, width - 1, 26);
      ctx.fillStyle = "#d3eaff";
      ctx.textBaseline = "middle";
      ctx.fillText(text, left + 10, top + 13.5, width - 20);
      ctx.restore();
    }
    function follow(frame: AtlasFrame, dt: number) {
      const id = latest.current.followId ?? null;
      if (id !== previousFollowId) {
        previousFollowId = id;
        followStopped = false;
        followAge = 0;
      }
      if (!id || followStopped) {
        delete surface.dataset.following;
        return;
      }
      // Wait for the route's chart to arrive. A briefly invisible ship during a
      // transition has not disappeared from the simulation.
      if (deferredNav || Math.abs(depth - goal) > 0.13) return;
      const level = levelOf(depth);
      const ship = frame.sim.ships.find((s) => s.id === id);
      const local = frame.star.haulers.find((h) => h.id === id);
      if (!ship && !local) {
        stopFollow();
        return;
      }
      if ((ship && level !== "galaxy") || (local && level === "galaxy")) return;
      const target = frame.targets.find(
        (t) => t.id === id && (t.kind === "ship" || t.kind === "hauler"),
      );
      let position: Point | undefined = target;
      if (!position && ship) {
        const from = frame.sim.stars.find((s) => s.id === ship.origin);
        const to = frame.sim.stars.find((s) => s.id === ship.destination);
        if (from && to)
          position = frame.project(
            mix(from.x, to.x, ship.progress),
            mix(from.y, to.y, ship.progress),
          );
      }
      if (!position) return;
      recenterGalaxy = undefined;
      recenterSystem = false;
      recenterWorld = false;
      const gain = prefersReduced.matches ? 1 : 1 - Math.exp(-dt * 9);
      const dx = (position.x - w / 2) * gain,
        dy = (position.y - h / 2) * gain;
      if (level === "galaxy") {
        center.x += dx / frame.scale;
        center.y += dy / (frame.scale * yStretch());
      } else {
        const p = level === "system" ? systemPan : worldPan;
        p.x -= dx;
        p.y -= dy;
      }
      surface.dataset.following = id;
      if (!target) return;
      ctx.save();
      followAge += dt;
      const acquired = prefersReduced.matches ? 1 : blend(0, 0.42, followAge);
      const radius = mix(24, 13, acquired);
      ctx.strokeStyle = `rgba(169,224,207,${0.4 + acquired * 0.45})`;
      ctx.lineWidth = 1;
      for (let quadrant = 0; quadrant < 4; quadrant++) {
        const angle = ((quadrant + 0.5) * Math.PI) / 2;
        ctx.beginPath();
        ctx.arc(target.x, target.y, radius, angle - 0.23, angle + 0.23);
        ctx.stroke();
      }
      ctx.restore();
    }
    function render(time: number) {
      const p = latest.current,
        sim = p.simulation;
      if (!sim.stars.length) {
        raf = requestAnimationFrame(render);
        return;
      }
      if (sim.seed !== seed || source !== sim) {
        seed = sim.seed;
        motionTime = 0;
        firstPaint = true;
        source = sim;
        phenomena = new AtlasPhenomena(sim);
        cachedStar = undefined;
        resize();
        reset(true);
        depth = goal;
      }
      if (lastSelection !== p.selectedId) {
        lastSelection = p.selectedId;
        if (
          !deferredNav &&
          p.navCommand?.key === lastNavKey &&
          levelOf(depth) === "galaxy"
        ) {
          setFocus(p.selectedId);
        }
      }
      if (lastFocus !== p.focusKey) {
        lastFocus = p.focusKey;
        stopFollow();
        reset();
      }
      if (p.navCommand && p.navCommand.key !== lastNavKey) {
        lastNavKey = p.navCommand.key;
        navigate(p.navCommand);
      }
      if (lastZoomKey !== p.zoomCommand.key) {
        const steps = Math.max(1, p.zoomCommand.key - lastZoomKey);
        lastZoomKey = p.zoomCommand.key;
        zoomBy(Math.sign(p.zoomCommand.delta) * 0.7 * steps);
      }
      const dt = clamp((time - previousTime) / 1000, 0.001, 0.08);
      previousTime = time;
      const previousDepth = depth;
      const oldFit = fit,
        oldVertical = yStretch();
      const requestedPitch = targetPitch();
      if (firstPaint) {
        orbitPitch = requestedPitch;
        if (
          lastIntroSeed !== seed &&
          !p.paused &&
          !prefersReduced.matches &&
          goal === DEPTH.galaxy
        ) {
          orbitPitch += radians(requestedPitch > radians(68) ? -9 : 9);
        }
        lastIntroSeed = seed;
        firstPaint = false;
      }
      orbitPitch =
        prefersReduced.matches || Math.abs(orbitPitch - requestedPitch) < 0.0004
          ? requestedPitch
          : mix(orbitPitch, requestedPitch, 1 - Math.exp(-dt * 5.8));
      fitOverview();
      if (presetSpan !== undefined) goal = depthForSpan(presetSpan);
      if (
        prefersReduced.matches ||
        (Math.abs(depth - goal) < 0.002 && Math.abs(zoomVelocity) < 0.025)
      ) {
        depth = goal;
        zoomVelocity = 0;
      } else {
        // Closed-form, critically damped lens. Reversing a gesture preserves its
        // velocity; different display refresh rates trace the same approach.
        const response = 10.8;
        const offset = depth - goal;
        const rate = zoomVelocity + response * offset;
        const decay = Math.exp(-response * dt);
        depth = clamp(
          goal + (offset + rate * dt) * decay,
          DEPTH.far,
          DEPTH.surface,
        );
        zoomVelocity = (zoomVelocity - response * rate * dt) * decay;
      }
      pitch = orbitPitch * (1 - blend(0.7, 4.8, depth));
      anchorZoom(previousDepth, depth, oldFit, oldVertical);
      if (deferredNav && Math.abs(depth - goal) < 0.014) {
        navigate(deferredNav);
      }
      const settle = prefersReduced.matches ? 1 : 1 - Math.exp(-dt * 7.5);
      if (recenterGalaxy) {
        // Hold the destination inside the viewport even as the lens crosses
        // thousands of light-years in a direct navigation.
        const hold = Math.min(1, 2 ** (previousDepth - depth));
        center.x = mix(recenterGalaxy.x, center.x, hold);
        center.y = mix(recenterGalaxy.y, center.y, hold);
        if (settlePoint(center, recenterGalaxy, settle))
          recenterGalaxy = undefined;
      }
      if (recenterSystem && settlePoint(systemPan, origin, settle))
        recenterSystem = false;
      if (recenterWorld && settlePoint(worldPan, origin, settle))
        recenterWorld = false;
      const star = sim.stars.find((s) => s.id === focusStarId) || sim.stars[0];
      if (cachedStar !== star || cachedWorlds.length !== star.planets) {
        cachedStar = star;
        cachedWorlds = getWorlds(sim, star);
      }
      worldIndex = clamp(worldIndex, 0, Math.max(0, cachedWorlds.length - 1));
      const systemBlend = blend(DEPTH.enterSystem, DEPTH.system, depth);
      const worldBlend = blend(DEPTH.enterWorld, DEPTH.world, depth);
      const scale = fit * 2 ** clamp(depth, DEPTH.far, DEPTH.system);
      const aimFrom = galaxyAimDepth ?? DEPTH.enterSystem;
      const aim = blend(aimFrom, DEPTH.system, depth);
      const parentWeight = (1 - aim) * Math.min(1, 2 ** (aimFrom - depth));
      const centerX = mix(star.x, center.x, parentWeight),
        centerY = mix(star.y, center.y, parentWeight);
      const yScale = yStretch();
      const project = (x: number, y: number) => ({
        x: w / 2 + (x - centerX) * scale + systemPan.x * systemBlend,
        y:
          h / 2 +
          (y - centerY) * scale * yScale +
          (systemPan.y + h * 0.01) * systemBlend,
      });
      const projectedStar = project(star.x, star.y);
      if (!p.paused && !prefersReduced.matches) motionTime += dt;
      const presentation = presentAtlas(sim, star);
      const frame: AtlasFrame = {
        w,
        h,
        dpr,
        time,
        motionTime: prefersReduced.matches ? 0 : motionTime,
        paused: p.paused,
        reducedMotion: prefersReduced.matches,
        sim: presentation.sim,
        star: presentation.star,
        worlds: cachedWorlds,
        selectedId: p.selectedId,
        focusStarId,
        focusWorldIndex: worldIndex,
        selectedVesselId:
          p.selectedVesselId ||
          (hovering?.kind === "ship" || hovering?.kind === "hauler"
            ? hovering.id
            : null),
        layer: p.layer,
        scale,
        inclination: pitch,
        spanLY: (w * LIGHT_YEARS_PER_UNIT) / scale,
        galaxyBand: bandForSpan((w * LIGHT_YEARS_PER_UNIT) / scale),
        project,
        galaxyAlpha: 1 - blend(0.22, 1, systemBlend),
        systemAlpha:
          blend(0.015, 0.9, systemBlend) * (1 - blend(0.28, 1, worldBlend)),
        worldAlpha: blend(0.015, 0.88, worldBlend),
        systemZoom: systemMagnification(depth),
        worldZoom: surfaceMagnification(depth),
        systemPan: {
          x: projectedStar.x - w / 2,
          y: projectedStar.y - h * 0.51,
        },
        worldPan: { ...worldPan },
        targets: [],
      };
      const approachFrom = worldAimDepth ?? DEPTH.enterWorld;
      const approach = blend(approachFrom, DEPTH.world, depth);
      if (approach > 0) {
        const planet = systemOrbitPoint(frame, worldIndex);
        const holdScale = Math.min(
          1,
          systemMagnification(approachFrom) / frame.systemZoom,
        );
        frame.worldPan = {
          x: mix((planet.x - w / 2) * holdScale, worldPan.x, approach),
          y: mix((planet.y - h / 2) * holdScale, worldPan.y, approach),
        };
        // Keep the orrery marker underneath the globe throughout the handoff.
        frame.systemPan.x += frame.worldPan.x - (planet.x - w / 2);
        frame.systemPan.y += frame.worldPan.y - (planet.y - h / 2);
        const initial = Math.sqrt(planet.r / Math.max(1, globeRadius(w, h, 1)));
        frame.worldZoom =
          mix(initial, Math.sqrt(surfaceMagnification(depth)), worldBlend) ** 2;
      }
      surface.dataset.inclination = ((pitch * 180) / Math.PI).toFixed(2);
      if (goal <= DEPTH.enterSystem && depth <= aimFrom + 0.002)
        galaxyAimDepth = undefined;
      if (goal <= DEPTH.enterWorld && depth <= approachFrom + 0.002)
        worldAimDepth = undefined;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#030811";
      ctx.fillRect(0, 0, w, h);
      // Only targets on the dominant chart accept input during a dissolve.
      if (frame.galaxyAlpha > 0.0001) {
        ctx.save();
        drawGalaxy(ctx, frame);
        ctx.restore();
      }
      if (frame.systemAlpha > 0.0001) {
        if (systemBlend >= 0.5) frame.targets.length = 0;
        const before = frame.targets.length;
        ctx.save();
        drawSystem(ctx, frame);
        ctx.restore();
        if (systemBlend < 0.5) frame.targets.length = before;
      }
      if (frame.worldAlpha > 0.0001) {
        if (worldBlend >= 0.5) frame.targets.length = 0;
        const before = frame.targets.length;
        ctx.save();
        drawWorld(ctx, frame);
        ctx.restore();
        if (worldBlend < 0.5) frame.targets.length = before;
      }
      phenomena.draw(ctx, frame);
      follow(frame, dt);
      currentFrame = frame;
      hovering = hover ? hitTarget(frame.targets, hover) : undefined;
      surface.dataset.hit = hovering ? "true" : "false";
      if (hovering) drawHover(hovering);
      publish(frame, time);
      raf = requestAnimationFrame(render);
    }
    resize();
    reset(true);
    const observer = new ResizeObserver(resize);
    observer.observe(surface);
    surface.addEventListener("wheel", wheel, { passive: false });
    surface.addEventListener("pointerdown", pointerDown);
    surface.addEventListener("pointermove", pointerMove);
    surface.addEventListener("pointerup", pointerUp);
    surface.addEventListener("pointercancel", pointerUp);
    surface.addEventListener("pointerleave", pointerLeave);
    surface.addEventListener("dblclick", doubleClick);
    window.addEventListener("keydown", homeKey);
    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(tapTimer);
      observer.disconnect();
      surface.removeEventListener("wheel", wheel);
      surface.removeEventListener("pointerdown", pointerDown);
      surface.removeEventListener("pointermove", pointerMove);
      surface.removeEventListener("pointerup", pointerUp);
      surface.removeEventListener("pointercancel", pointerUp);
      surface.removeEventListener("pointerleave", pointerLeave);
      surface.removeEventListener("dblclick", doubleClick);
      window.removeEventListener("keydown", homeKey);
    };
  }, []);
  return (
    <div className="galaxy-renderer" data-tool={props.tool}>
      <canvas
        ref={surfaceRef}
        role="img"
        aria-label="Interactive space atlas. Drag to pan, scroll or pinch to zoom, double-click a star or world to approach it."
      />
    </div>
  );
}
