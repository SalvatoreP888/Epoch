import * as THREE from "three";
import { GALAXY_DIAMETER_LY, diskElevation } from "../../galacticSpace";
import type { Intervention, Ship, Simulation, Star } from "../../sim";
import type {
  AtlasLevel,
  AtlasNavigation,
  AtlasTarget,
  ChartLayer,
  GalaxyBand,
  Point,
} from "../types";
import { defaultChartInclination } from "../types";
import { GalacticScene } from "./GalacticScene";
import { SystemScene, WorldScene } from "./PlanetScenes";
import { VesselScene } from "./VesselScene";
import {
  ChartCamera,
  OrbitCamera,
  bandForSpan,
  chartSpansFor,
} from "./cameras";
import { clamp, disposeScene, spaceBackdrop, type Contact } from "./rendering";

interface NavigationCommand {
  key: number;
  level: AtlasLevel;
  starId?: string;
  worldIndex?: number;
  galaxyBand?: GalaxyBand;
  point?: Point;
}

export interface AtlasRendererProps {
  simulation: Simulation;
  navigation: AtlasNavigation;
  paused: boolean;
  /** Smooth visual clock filled by App between fixed 0.1y simulation steps. */
  clock?: { current: { extraYears: number } };
  selectedId: string;
  layer: ChartLayer;
  focusKey: number;
  shipCameraReset: number;
  zoomCommand: { delta: number; key: number };
  navCommand?: NavigationCommand;
  inclination: number;
  onInclination: (degrees: number) => void;
  followId: string | null;
  shipViewId: string | null;
  selectedVesselId: string | null;
  inputBlocked: boolean;
  tool: "observe" | Intervention;
  onSelect: (id: string) => void;
  onResolveStar: (id: string) => Star | undefined;
  onExplore: (navigation: AtlasNavigation) => void;
  onInspect: (target: AtlasTarget) => void;
  onInspectShip: (ship: Ship) => void;
  onStopFollow: () => void;
  onIntervene: (id: string) => void;
}

type ScreenContact = Contact & { target: AtlasTarget };
type ScreenBounds = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

function overlaps(a: ScreenBounds, b: ScreenBounds) {
  return (
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  );
}

function scaleLabel(span: number) {
  const length = span / 5;
  if (length >= 1000)
    return (
      (length / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 }) +
      " kly"
    );
  return (
    length.toLocaleString("en-US", {
      maximumFractionDigits: length < 10 ? 1 : 0,
    }) + " ly"
  );
}

class Labels {
  private readonly pool: HTMLSpanElement[] = [];
  private readonly styles: Array<{
    color: string;
    kind: string;
    hover: string;
    transform: string;
  }> = [];
  constructor(private readonly host: HTMLDivElement) {}

  draw(
    contacts: ScreenContact[],
    hover: ScreenContact | undefined,
    width: number,
    height: number,
    obstacles: ScreenBounds[],
  ) {
    const limit = width < 580 ? 7 : 16;
    let rows: ScreenContact[];
    const others: ScreenContact[] = [];
    let integral = true;
    let hoverPresent = false;
    for (const contact of contacts) {
      if (!contact.label && contact !== hover) continue;
      if (contact === hover) {
        hoverPresent = true;
        continue;
      }
      const priority = contact.priority ?? 0;
      if (!Number.isInteger(priority)) {
        integral = false;
        break;
      }
      others.push(contact);
    }
    if (!integral) {
      rows = contacts
        .filter((c) => c.label || c === hover)
        .sort((a, b) =>
          a === hover
            ? -1
            : b === hover
              ? 1
              : (b.priority ?? 0) - (a.priority ?? 0),
        );
    } else {
      rows = [];
      if (hoverPresent && hover) rows.push(hover);
      const buckets = new Map<number, ScreenContact[]>();
      for (const contact of others) {
        const priority = contact.priority ?? 0;
        let bucket = buckets.get(priority);
        if (!bucket) {
          bucket = [];
          buckets.set(priority, bucket);
        }
        bucket.push(contact);
      }
      const priorities = [...buckets.keys()].sort((a, b) => b - a);
      for (const priority of priorities) {
        for (const contact of buckets.get(priority)!) rows.push(contact);
      }
    }
    const occupied: ScreenBounds[] = [];
    for (const contact of rows) {
      if (occupied.length === limit) break;
      const { x, y, label: name, r, kind } = contact.target;
      const size = Math.min(name.length * 6.7 + 12, 220);
      const bounds = [x + r + 4, x - size - r - 4]
        .map((left) => ({
          left,
          right: left + size,
          top: y - 9,
          bottom: y + 9,
        }))
        .find(
          (box) =>
            box.left >= 6 &&
            box.right <= width - 6 &&
            box.top >= 6 &&
            box.bottom <= height - 6 &&
            !obstacles.some((area) => overlaps(box, area)) &&
            !occupied.some((placed) => overlaps(box, placed)),
        );
      if (!bounds) continue;
      const i = occupied.length;
      let node = this.pool[i];
      if (!node) {
        node = document.createElement("span");
        this.host.append(node);
        this.pool.push(node);
        this.styles.push({
          color: "\u0000",
          kind: "\u0000",
          hover: "\u0000",
          transform: "\u0000",
        });
      }
      const style = this.styles[i];
      if (node.textContent !== name) node.textContent = name;
      const color = contact.labelColor ?? "";
      if (style.color !== color) {
        style.color = color;
        node.style.color = color;
      }
      if (style.kind !== kind) {
        style.kind = kind;
        node.dataset.kind = kind;
      }
      const hovered = String(contact === hover);
      if (style.hover !== hovered) {
        style.hover = hovered;
        node.dataset.hover = hovered;
      }
      if (node.hidden) node.hidden = false;
      const transform = `translate3d(${Math.round(bounds.left)}px,${Math.round(bounds.top)}px,0)`;
      if (style.transform !== transform) {
        style.transform = transform;
        node.style.transform = transform;
      }
      contact.target.bounds = { x: bounds.left, y: bounds.top, w: size, h: 18 };
      occupied.push(bounds);
    }
    for (let i = occupied.length; i < this.pool.length; i++)
      this.pool[i].hidden = true;
  }
}

export function mountAtlas(
  canvas: HTMLCanvasElement,
  labelHost: HTMLDivElement,
  hud: HTMLElement | null,
  props: () => AtlasRendererProps,
  reportGraphics: (state: "ready" | "lost") => void,
) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.16;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#03080f");
  const { sky, stars: distantStars, photo: backdrop } = spaceBackdrop();
  scene.add(sky);
  const labels = new Labels(labelHost);
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const initial = props().navigation;
  const chart = new ChartCamera();
  const orbits = {
    system: new OrbitCamera("system"),
    world: new OrbitCamera("world"),
    ship: new OrbitCamera("ship"),
  };
  const project = new THREE.Vector3();
  let aspect = 1,
    width = 1,
    height = 1,
    density = 1;
  let lost = false,
    raf = 0;
  let lastFrame = performance.now(),
    motion = 0;
  let level = initial.level,
    starId = initial.starId,
    worldIndex = initial.worldIndex;
  let sim = props().simulation;
  const chartSpans = () => chartSpansFor(sim.galaxy === "chain");
  let galaxy: GalacticScene | undefined,
    system: SystemScene | undefined,
    world: WorldScene | undefined,
    vessel: VesselScene | undefined;
  let currentRoot: THREE.Object3D | undefined;
  let starWasDestroyed = false;
  let lastNavigation = 0,
    lastFocus = props().focusKey,
    lastZoom = props().zoomCommand.key,
    lastShipReset = props().shipCameraReset;
  let lastReported = initial;
  let nextReport = 0;
  let screen: ScreenContact[] = [];
  let cursor: Point | undefined;
  let followStopped: string | null = null;
  const pointers = new Map<number, Point>();
  let pointerOrigin: Point | undefined;
  let dragged = false,
    pinched = false;
  let lastTouch: { at: number; id: string } | undefined;
  let focusCacheStars: Star[] | undefined;
  let focusCache = new Map<string, Star>();
  const focusStar = () => {
    const stars = sim.stars;
    if (focusCacheStars !== stars || focusCache.size !== stars.length) {
      focusCacheStars = stars;
      focusCache = new Map();
      for (const candidate of stars) focusCache.set(candidate.id, candidate);
    }
    return focusCache.get(starId) ?? stars[0];
  };
  const location =
    initial.center ??
    (initial.galaxyBand !== "galaxy" ? focusStar() : undefined);
  chart.moveTo(
    initial.spanLY ?? chartSpans()[initial.galaxyBand ?? "galaxy"],
    location,
    true,
  );
  for (const orbit of Object.values(orbits)) orbit.reset(aspect);

  function resize() {
    const nextWidth = Math.max(1, canvas.clientWidth),
      nextHeight = Math.max(1, canvas.clientHeight);
    const nextDensity = Math.min(1.7, window.devicePixelRatio || 1);
    if (width === nextWidth && height === nextHeight && density === nextDensity)
      return;
    const nextAspect = nextWidth / nextHeight;
    for (const orbit of Object.values(orbits)) {
      const ratio =
        orbit.fittingDistance(nextAspect) / orbit.fittingDistance(aspect);
      orbit.distance *= ratio;
      orbit.goalDistance *= ratio;
    }
    width = nextWidth;
    height = nextHeight;
    aspect = nextAspect;
    density = nextDensity;
    renderer.setPixelRatio(density);
    renderer.setSize(width, height, false);
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  let hudNodes: HTMLElement[] = [];
  let obstacles: ScreenBounds[] = [];
  const measureHud = () => {
    const viewport = canvas.getBoundingClientRect();
    obstacles = hudNodes.flatMap((element) => {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) return [];
      return [
        {
          left: box.left - viewport.left - 6,
          right: box.right - viewport.left + 6,
          top: box.top - viewport.top - 6,
          bottom: box.bottom - viewport.top + 6,
        },
      ];
    });
  };
  const hudSizes = new ResizeObserver(measureHud);
  const observeHud = () => {
    hudSizes.disconnect();
    hudSizes.observe(canvas);
    hudNodes = Array.from(
      hud?.querySelectorAll<HTMLElement>("[data-atlas-obstacle]") ?? [],
    );
    for (const node of hudNodes) hudSizes.observe(node);
    measureHud();
  };
  const hudChanges = new MutationObserver((records) => {
    if (
      records.some((record) =>
        [...record.addedNodes, ...record.removedNodes].some(
          (node) => node instanceof HTMLElement,
        ),
      )
    )
      observeHud();
  });
  if (hud) {
    observeHud();
    hudChanges.observe(hud, { childList: true, subtree: true });
  }

  function stopFollowing() {
    const id = props().followId;
    if (id && followStopped !== id) {
      followStopped = id;
      props().onStopFollow();
      chart.goalCenter.y = diskElevation(
        chart.goalCenter.x,
        chart.goalCenter.z,
      );
    }
    orbits.system.goalCenter.setScalar(0);
    orbits.world.goalCenter.setScalar(0);
  }

  function goTo(next: AtlasLevel, star: string, index?: number) {
    const nextStar = props().onResolveStar(star);
    if (!nextStar) return;
    const before = level;
    level = next;
    starId = nextStar.id;
    worldIndex = clamp(
      index ?? worldIndex,
      0,
      Math.max(0, nextStar.worlds.length - 1),
    );
    const gain = reduceMotion.matches;
    if (next === "galaxy")
      chart.moveTo(
        chartSpans().neighborhood,
        nextStar,
        before !== "galaxy" || gain,
      );
    else orbits[next].reset(aspect);
    props().onSelect(starId);
  }

  function commands(p: AtlasRendererProps) {
    if (lastFocus !== p.focusKey || sim !== p.simulation) {
      sim = p.simulation;
      lastFocus = p.focusKey;
      level = "galaxy";
      starId = sim.stars[0].id;
      worldIndex = 2;
      chart.yaw = 0;
      chart.moveTo(chartSpans().galaxy, undefined, true);
      resetScenes();
    }
    const command = p.navCommand;
    if (command && command.key !== lastNavigation) {
      lastNavigation = command.key;
      const old = level;
      level = command.level;
      starId = command.starId ?? p.selectedId;
      worldIndex = clamp(
        command.worldIndex ?? worldIndex,
        0,
        Math.max(0, focusStar().worlds.length - 1),
      );
      if (level === "galaxy") {
        const band = command.galaxyBand ?? "galaxy";
        const center =
          command.point ??
          (band === "galaxy" && !command.starId ? undefined : focusStar());
        chart.moveTo(
          chartSpans()[band],
          center,
          old !== level || reduceMotion.matches,
        );
        if (band === "galaxy" && !center) chart.yaw = 0;
      } else orbits[level].reset(aspect);
    }
    if (!command) lastNavigation = 0;
    if (lastShipReset !== p.shipCameraReset) {
      lastShipReset = p.shipCameraReset;
      if (p.shipViewId && !p.inputBlocked) orbits.ship.reset(aspect);
    }
    if (p.zoomCommand.key !== lastZoom) {
      lastZoom = p.zoomCommand.key;
      zoom(Math.exp(p.zoomCommand.delta * 0.49));
    }
  }

  function findTarget(
    point: Point,
    kind?: AtlasTarget["kind"],
    radius = 0,
    includeCatalog = true,
  ) {
    if (
      obstacles.some(
        (box) =>
          point.x >= box.left &&
          point.x <= box.right &&
          point.y >= box.top &&
          point.y <= box.bottom,
      )
    )
      return;
    let best: ScreenContact | undefined;
    let nearest = Infinity;
    for (const c of screen) {
      const t = c.target;
      if ((kind && t.kind !== kind) || t.r === 0) continue;
      const distance = Math.hypot(point.x - t.x, point.y - t.y);
      const bounds = t.bounds;
      const labelHit =
        bounds &&
        point.x >= bounds.x &&
        point.x <= bounds.x + bounds.w &&
        point.y >= bounds.y &&
        point.y <= bounds.y + bounds.h;
      if (!labelHit && distance > Math.max(radius, t.r + 3)) continue;
      const score =
        (labelHit ? 0.75 : distance / Math.max(t.r, 10)) -
        (t.kind === "ship" || t.kind === "hauler" ? 0.2 : 0);
      if (score >= nearest) continue;
      best = c;
      nearest = score;
    }
    if (
      includeCatalog &&
      level === "galaxy" &&
      !props().shipViewId &&
      (!kind || kind === "star") &&
      (!best || best.target.kind === "star")
    ) {
      const found = galaxy?.catalog.pick(
        chart.camera,
        width,
        height,
        point,
        Math.max(7, radius),
      );
      if (found) {
        const distance = Math.hypot(
          found.target.x - point.x,
          found.target.y - point.y,
        );
        if (!best || distance / 10 < nearest) return found;
      }
    }
    return best;
  }

  function zoom(factor: number, point?: Point) {
    const p = props();
    if (p.inputBlocked || lost) return;
    const defaultPoint = { x: width / 2, y: height / 2 };
    if (p.shipViewId) {
      const orbit = orbits.ship;
      orbit.zoom(factor);
      orbit.goalDistance = Math.min(
        orbit.goalDistance,
        orbit.fittingDistance(aspect) * 2.5,
      );
      return;
    }
    const tracked =
      p.followId && sim.ships.find((ship) => ship.id === p.followId);
    if (tracked && factor > 1) {
      p.onInspectShip(tracked);
      return;
    }
    if (factor > 1 && point) {
      const contact = findTarget(point);
      if (contact?.target.kind === "ship") {
        const ship = sim.ships.find(
          (candidate) => candidate.id === contact.target.id,
        );
        if (ship) {
          p.onInspectShip(ship);
          return;
        }
      }
    }
    stopFollowing();
    if (level === "galaxy") {
      const anchor = point
        ? (findTarget(point, "star")?.position ??
          chart.onDisk(point, width, height))
        : null;
      chart.zoom(factor, anchor);
      if (factor > 1 && chart.goalSpan < 4) {
        const target = findTarget(point ?? defaultPoint, "star", 86);
        const selected = target?.target.id ?? p.selectedId;
        goTo("system", selected);
      }
    } else if (level === "system") {
      const orbit = orbits.system;
      orbit.zoom(factor);
      if (
        factor > 1 &&
        orbit.goalDistance < 19 &&
        focusStar().worlds.length &&
        !focusStar().destroyed
      ) {
        const target = findTarget(point ?? defaultPoint, "world", 67);
        goTo("world", starId, target?.target.worldIndex ?? worldIndex);
      } else if (
        factor < 1 &&
        orbit.goalDistance > orbit.fittingDistance(aspect) * 1.7
      )
        goTo("galaxy", starId);
    } else {
      const orbit = orbits.world;
      orbit.zoom(factor);
      if (
        factor < 1 &&
        orbit.goalDistance > orbit.fittingDistance(aspect) * 1.75
      )
        goTo("system", starId);
    }
  }

  function activate(contact: ScreenContact, double: boolean) {
    const p = props(),
      target = contact.target;
    if (target.kind === "ship" && double) {
      const ship = sim.ships.find((candidate) => candidate.id === target.id);
      if (ship) p.onInspectShip(ship);
      return;
    }
    if (target.kind === "star") {
      if (p.tool !== "observe") {
        p.onIntervene(target.id);
        return;
      }
      if (double) goTo("system", target.id);
      else {
        starId = target.id;
        p.onSelect(target.id);
      }
    } else if (target.kind === "world")
      goTo("world", starId, target.worldIndex);
    else p.onInspect(target);
  }

  function position(event: PointerEvent | MouseEvent | WheelEvent) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function onWheel(event: WheelEvent) {
    if (props().inputBlocked) return;
    event.preventDefault();
    const unit =
      event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
    zoom(
      Math.exp(clamp(-event.deltaY * unit * 0.0039, -1.15, 1.15)),
      position(event),
    );
  }
  function pointerDown(event: PointerEvent) {
    if (
      props().inputBlocked ||
      lost ||
      (event.button !== 0 && event.button !== 2)
    )
      return;
    canvas.setPointerCapture(event.pointerId);
    const p = position(event);
    pointers.set(event.pointerId, p);
    if (pointers.size === 1) {
      pointerOrigin = p;
      dragged = false;
      pinched = false;
    } else pinched = true;
  }
  function pointerMove(event: PointerEvent) {
    const p = position(event);
    cursor = event.pointerType === "touch" ? undefined : p;
    const previous = pointers.get(event.pointerId);
    if (!previous || props().inputBlocked) return;
    if (pointers.size >= 2) {
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        const ax = previous.x - other.x;
        const ay = previous.y - other.y;
        const bx = p.x - other.x;
        const by = p.y - other.y;
        const factor = Math.hypot(bx, by) / Math.max(1, Math.hypot(ax, ay));
        const mid = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 };
        if (
          event.pointerType === "touch" &&
          level === "galaxy" &&
          !props().shipViewId
        )
          chart.yaw -= Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
        zoom(clamp(factor, 0.75, 1.33), mid);
      }
    } else if (
      pointerOrigin &&
      (dragged || Math.hypot(p.x - pointerOrigin.x, p.y - pointerOrigin.y) > 4)
    ) {
      const dx = p.x - previous.x,
        dy = p.y - previous.y;
      dragged = true;
      canvas.dataset.dragging = "true";
      if (props().shipViewId) orbits.ship.rotate(dx, dy);
      else {
        stopFollowing();
        if (level !== "galaxy") orbits[level].rotate(dx, dy);
        else if (event.altKey || event.buttons === 2) {
          chart.yaw -= dx * 0.006;
          const { inclination, onInclination } = props();
          onInclination(clamp(inclination + dy * 0.24, 4, 86));
        } else {
          const before = chart.onDisk(previous, width, height),
            after = chart.onDisk(p, width, height);
          if (before && after) chart.pan(before.sub(after));
        }
      }
    }
    pointers.set(event.pointerId, p);
  }
  function pointerUp(event: PointerEvent) {
    if (!pointers.delete(event.pointerId)) return;
    if (canvas.hasPointerCapture(event.pointerId))
      canvas.releasePointerCapture(event.pointerId);
    delete canvas.dataset.dragging;
    if (
      event.type === "pointercancel" ||
      event.button !== 0 ||
      pinched ||
      dragged ||
      props().shipViewId ||
      props().inputBlocked
    )
      return;
    const hit = findTarget(position(event));
    if (!hit) return;
    if (event.pointerType === "touch") {
      const at = performance.now();
      const double = lastTouch?.id === hit.target.id && at - lastTouch.at < 410;
      lastTouch = double ? undefined : { at, id: hit.target.id };
      activate(hit, double);
    } else activate(hit, false);
  }
  function onDoubleClick(event: MouseEvent) {
    if (props().inputBlocked || props().shipViewId) return;
    const hit = findTarget(position(event));
    if (hit) activate(hit, true);
  }
  function clearPointer() {
    cursor = undefined;
  }
  function onContextMenu(event: MouseEvent) {
    event.preventDefault();
  }

  function onKey(event: KeyboardEvent) {
    const p = props();
    if (
      p.inputBlocked ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      (event.target instanceof HTMLElement &&
        event.target.closest("input,select,textarea,[contenteditable='true']"))
    )
      return;
    if (event.key === "Home") {
      event.preventDefault();
      if (p.shipViewId) orbits.ship.reset(aspect);
      else {
        stopFollowing();
        level = "galaxy";
        chart.yaw = 0;
        p.onInclination(defaultChartInclination);
        chart.moveTo(chartSpans().galaxy, undefined, reduceMotion.matches);
      }
    } else if (!p.shipViewId && /^[1-5]$/.test(event.key)) {
      event.preventDefault();
      stopFollowing();
      const scale = Number(event.key);
      if (scale >= 4) goTo(scale === 4 ? "system" : "world", p.selectedId);
      else {
        const old = level;
        level = "galaxy";
        starId = p.selectedId;
        const band = (["galaxy", "sector", "neighborhood"] as const)[scale - 1];
        chart.moveTo(
          chartSpans()[band],
          band === "galaxy" ? undefined : focusStar(),
          old !== level || reduceMotion.matches,
        );
      }
    }
  }

  function setRoot(root: THREE.Object3D) {
    if (currentRoot === root) return;
    currentRoot?.removeFromParent();
    if (currentRoot && !reduceMotion.matches)
      canvas.animate([{ opacity: 0.44 }, { opacity: 1 }], { duration: 170 });
    currentRoot = root;
    scene.add(root);
  }

  function projectContacts(
    contacts: Contact[],
    camera: THREE.PerspectiveCamera,
  ) {
    const result: ScreenContact[] = [];
    for (const contact of contacts) {
      project.copy(contact.position).project(camera);
      if (
        project.z < -1 ||
        project.z > 1 ||
        Math.abs(project.x) > 1.08 ||
        Math.abs(project.y) > 1.08
      )
        continue;
      const target = contact.target as AtlasTarget;
      target.x = ((project.x + 1) * width) / 2;
      target.y = ((1 - project.y) * height) / 2;
      result.push(contact as ScreenContact);
    }
    return result;
  }

  function publish(now: number, band: GalaxyBand) {
    const center = { x: chart.center.x, y: chart.center.z };
    const next: AtlasNavigation = {
      level,
      starId,
      worldIndex,
      center,
      galaxyBand: band,
      spanLY: chart.span,
      scaleLabel:
        level === "galaxy"
          ? scaleLabel(chart.span)
          : level === "system"
            ? "Orbital chart"
            : "Surface",
      zoom:
        level === "galaxy"
          ? GALAXY_DIAMETER_LY / chart.span
          : orbits[level].fittingDistance(aspect) / orbits[level].distance,
    };
    const stageChanged =
      lastReported.level !== level ||
      lastReported.galaxyBand !== band ||
      lastReported.starId !== starId ||
      lastReported.worldIndex !== worldIndex;
    const changed =
      stageChanged ||
      Math.abs((lastReported.spanLY ?? 0) / chart.span - 1) > 0.012 ||
      Math.abs(lastReported.zoom - next.zoom) > 0.04 ||
      Math.hypot(
        (lastReported.center?.x ?? 0) - center.x,
        (lastReported.center?.y ?? 0) - center.y,
      ) >
        chart.span / 20000;
    if (changed && (stageChanged || now >= nextReport)) {
      lastReported = next;
      nextReport = now + 110;
      props().onExplore(next);
    }
  }

  function resetScenes() {
    currentRoot?.removeFromParent();
    currentRoot = undefined;
    galaxy?.dispose();
    system?.dispose();
    world?.dispose();
    vessel?.dispose();
    galaxy = system = world = vessel = undefined;
  }

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.06, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    if (lost || width < 2 || height < 2) return;
    const p = props();
    commands(p);
    const reduced = reduceMotion.matches;
    const extraYears =
      p.paused || reduced
        ? 0
        : Math.max(0, Math.min(0.1, p.clock?.current?.extraYears ?? 0));
    if (!p.paused && !reduced) motion += dt;
    const gain = reduced ? 1 : 1 - Math.exp(-dt * 12);
    const follow = followStopped === p.followId ? null : p.followId;
    if (!p.followId) followStopped = null;
    const ship = p.shipViewId
      ? sim.ships.find((candidate) => candidate.id === p.shipViewId)
      : undefined;
    const star = focusStar();
    const selectedWorld = star.worlds[worldIndex] ?? star.worlds[0];
    let camera: THREE.PerspectiveCamera,
      contacts: Contact[] = [];
    if (ship) {
      if (vessel?.ship.id !== ship.id) {
        vessel?.dispose();
        vessel = new VesselScene(ship, sim);
        orbits.ship.reset(aspect);
      }
      camera = orbits.ship.update(aspect, gain);
      contacts = vessel.update(
        ship,
        sim,
        reduced ? 0 : motion,
        reduced,
        density,
        extraYears,
      );
      setRoot(vessel.root);
      delete canvas.dataset.following;
      canvas.dataset.scale = "ship";
    } else {
      if (vessel) {
        vessel.dispose();
        vessel = undefined;
      }
      if (level === "world" && (!selectedWorld || star.destroyed))
        level = "system";
      const chain = sim.galaxy === "chain";
      let band = bandForSpan(chart.span, chain);
      if (level === "galaxy") {
        if (!galaxy) galaxy = new GalacticScene(sim);
        camera = chart.update(aspect, p.inclination, gain);
        band = bandForSpan(chart.span, chain);
        contacts = galaxy.update({
          sim,
          center: chart.center,
          span: chart.span,
          band,
          layer: p.layer,
          camera,
          width,
          height,
          density,
          selectedId: p.selectedId,
          vesselId: p.selectedVesselId,
          followId: follow,
          motion: reduced ? 0 : motion,
          extraYears,
        });
        canvas.dataset.catalogue = String(galaxy.catalog.size);
        setRoot(galaxy.root);
      } else {
        const orbit = orbits[level];
        camera = orbit.update(aspect, gain);
        const local = {
          sim,
          view: camera,
          height,
          density,
          motion: reduced ? 0 : motion,
          selectedId: p.selectedVesselId,
          extraYears,
        };
        if (level === "system") {
          if (system?.star !== star || starWasDestroyed !== star.destroyed) {
            system?.dispose();
            system = new SystemScene(star, sim.seed);
            starWasDestroyed = star.destroyed;
          }
          contacts = system.update(local);
          setRoot(system.root);
        } else {
          if (
            world?.world !== selectedWorld ||
            world.star !== star ||
            world.facilityCount !== star.facilities.length
          ) {
            world?.dispose();
            world = new WorldScene(star, selectedWorld, sim.seed);
          }
          contacts = world.update(local);
          setRoot(world.root);
        }
      }
      if (follow) {
        const carrier = contacts.find(
          (contact) => contact.target.id === follow,
        );
        if (carrier) {
          if (level === "galaxy") chart.goalCenter.copy(carrier.position);
          else
            orbits[level].goalCenter
              .copy(carrier.position)
              .multiplyScalar(level === "world" ? 0.27 : 0.81);
          canvas.dataset.following = follow;
        } else if (
          !sim.ships.some((s) => s.id === follow) &&
          !star.haulers.some((h) => h.id === follow)
        )
          stopFollowing();
      } else delete canvas.dataset.following;
      canvas.dataset.scale = level === "galaxy" ? band : level;
      publish(now, band);
    }
    sky.position.copy(camera.position);
    backdrop.visible = !!ship || level !== "galaxy";
    sky.scale.setScalar(camera.far * 0.78);
    distantStars.setPixelRatio(density);
    const canHover = !p.inputBlocked && !pointers.size;
    const previousHover =
      cursor && canHover ? findTarget(cursor, undefined, 0, false) : undefined;
    screen = projectContacts(contacts, camera);
    const continued =
      previousHover &&
      (screen.find(
        (contact) => contact.target.id === previousHover.target.id,
      ) ??
        (previousHover.target.id.startsWith("survey-")
          ? projectContacts([previousHover], camera)[0]
          : undefined));
    const hovering =
      cursor && canHover ? (continued ?? findTarget(cursor)) : undefined;
    if (hovering && !screen.includes(hovering)) screen.push(hovering);
    canvas.dataset.hit = String(!!hovering);
    labels.draw(screen, hovering, width, height, obstacles);
    renderer.render(scene, camera);
  }

  function onLost(event: Event) {
    event.preventDefault();
    lost = true;
    pointers.clear();
    reportGraphics("lost");
  }
  function onRestored() {
    lost = false;
    reportGraphics("ready");
  }
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("pointerdown", pointerDown);
  canvas.addEventListener("pointermove", pointerMove);
  canvas.addEventListener("pointerup", pointerUp);
  canvas.addEventListener("pointercancel", pointerUp);
  canvas.addEventListener("pointerleave", clearPointer);
  canvas.addEventListener("dblclick", onDoubleClick);
  canvas.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("keydown", onKey);
  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    observer.disconnect();
    hudSizes.disconnect();
    hudChanges.disconnect();
    canvas.removeEventListener("webglcontextlost", onLost);
    canvas.removeEventListener("webglcontextrestored", onRestored);
    canvas.removeEventListener("wheel", onWheel);
    canvas.removeEventListener("pointerdown", pointerDown);
    canvas.removeEventListener("pointermove", pointerMove);
    canvas.removeEventListener("pointerup", pointerUp);
    canvas.removeEventListener("pointercancel", pointerUp);
    canvas.removeEventListener("pointerleave", clearPointer);
    canvas.removeEventListener("dblclick", onDoubleClick);
    canvas.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("keydown", onKey);
    resetScenes();
    disposeScene(scene);
    renderer.dispose();
    labelHost.replaceChildren();
    queueMicrotask(() => {
      if (!canvas.isConnected) renderer.forceContextLoss();
    });
  };
}
