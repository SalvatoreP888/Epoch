import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowDown,
  ArrowRight,
  Box,
  Camera,
  Check,
  ChevronDown,
  Clapperboard,
  Crosshair,
  Download,
  FlaskConical,
  Fuel,
  Flag,
  Globe2,
  Layers3,
  Leaf,
  Orbit,
  Radio,
  Rocket,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Truck,
  Users,
  X,
  Zap,
} from "lucide-react";
import Galaxy from "./Galaxy";
import { assetUrl } from "./assetUrl";
import { lookupSurveySystem } from "./atlas/SurveyCatalog";
import { SectorLocator } from "./atlas/SectorLocator";
import { SURVEY_CAPACITY, PRIMARY_SYSTEM_COUNT } from "./galacticSpace";
import { presentAtlas } from "./atlas/presentation";
import AtlasInspector from "./atlas/AtlasInspector";
import { Header, TimeControls, type View } from "./observatory/Chrome";
import ObservationDeck from "./observatory/ObservationDeck";
import WarRoomCard from "./observatory/WarRoom";
import MapControls, {
  CameraControls,
  DetailsControl,
  type MapMenu,
} from "./observatory/MapControls";
import Chronicle from "./observatory/Chronicle";
import Civilizations from "./observatory/Civilizations";
import Fleets, { type FleetFilters } from "./observatory/Fleets";
import Research from "./observatory/Research";
import Almanac from "./observatory/Almanac";
import StoryDirector from "./observatory/StoryDirector";
import WarBoard from "./observatory/WarBoard";
import ObservatoryDialog from "./observatory/ObservatoryDialog";
import BattleDispatch from "./observatory/BattleDispatch";
import PhotoModeOverlay from "./observatory/PhotoMode";
import Timelapse from "./observatory/Timelapse";
import StreamerOverlay, {
  type StreamerNudgeKind,
} from "./observatory/StreamerOverlay";
import {
  primeSound,
  readSoundEnabled,
  setSoundEnabled as persistSoundEnabled,
} from "./observatory/audio";
import { downloadShareCard } from "./observatory/shareCard";
import {
  recordTimelapseFrame,
  type TimelapseFrame,
} from "./observatory/timelapseBuffer";
import type { AlmanacEntry } from "./simApi";
import { SIM_YEARS_PER_SECOND } from "./observatory/time";
import { getWorlds, shipActiveLeg, syncWorlds } from "./worlds";
import { hopDistancesFrom, previewVoyage } from "./hyperlanes";
import type {
  AtlasLevel,
  AtlasTarget,
  AtlasNavigation,
  ChartLayer,
  GalaxyBand,
  Point,
} from "./atlas/types";
import { defaultChartInclination } from "./atlas/types";
import {
  createNewGalaxy,
  surveySystem,
  tick,
  dispatchShip,
  intervene,
  getStats,
  resourceLabels,
  RESOURCES,
} from "./sim";
import type { CrossingOutcome, Intervention, Ship, Simulation } from "./sim";
import {
  loadGame,
  saveGame,
  shouldWarnAutosaveFailure,
  formatPopulation,
  formatTonnes,
  randomGalaxySeed,
} from "./persistence";

const numberFormat = new Intl.NumberFormat("en-US");
const lightYearsDecimalFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});
const lightYearsWholeFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});
const yearsDecimalFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});
const yearsWholeFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});
function lightYears(value: number) {
  return value >= 1000
    ? `${numberFormat.format(Math.round(value))} ly`
    : `${(value < 10 ? lightYearsDecimalFormat : lightYearsWholeFormat).format(value)} ly`;
}

// Task 6: frame-budget tick slicing. Each frame runs at most ~8 ms of fixed
// 0.1-year steps and carries unprocessed years in a capped backlog, so one
// slow frame (or a hidden-tab catch-up) cannot spiral into hundreds of
// synchronous steps at 100x/1000x.
const SIM_STEP_MS = 0.1;
const SIM_FRAME_BUDGET_MS = 8;
const SIM_MIN_STEPS_PER_FRAME = 8;
const SIM_MAX_STEPS_PER_FRAME = 600;
const SIM_INITIAL_BUDGET_STEPS = 200;
const SIM_BACKLOG_CAP_YEARS = 500;

type IdleCapableWindow = {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number },
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
};
type PendingAutosave = { handle: number; idle: boolean };

type Tool = "observe" | Intervention;
type Modal =
  | "help"
  | "settings"
  | "system"
  | "dispatch"
  | "warboard"
  | "timelapse"
  | null;
const CHAMPION_KEY = "epoch-champion";
const DIRECTOR_FOCUS_KEY = "epoch-director-focus";
const STREAMER_KEY = "epoch-streamer";
const AUTO_FOCUS_COOLDOWN_MS = 15000;
function readChampion(): number | null {
  try {
    const raw = localStorage.getItem(CHAMPION_KEY);
    if (raw === null || raw === "") return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.floor(parsed) : null;
  } catch {
    return null;
  }
}
function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    /* Storage may be unavailable; the toggle still works for this session. */
  }
}

const compactLayout = "(max-width: 820px)";
const godTools = {
  observe: {
    name: "Observe",
    description: "Let the universe unfold",
    prompt: "",
    icon: Crosshair,
  },
  seed: {
    name: "Spawn alien empire",
    description: "Found an alien civilization in unclaimed space",
    prompt: "Choose an unclaimed system",
    icon: Orbit,
  },
  independence: {
    name: "Grant independence",
    description: "Give a colony its own government",
    prompt: "Choose a colony to make independent",
    icon: Flag,
  },
  enrich: {
    name: "Enrich world",
    description: "Replenish mineral reserves",
    prompt: "Choose a system to enrich",
    icon: Sparkles,
  },
  supernova: {
    name: "Trigger supernova",
    description: "Destroy a system and its cargo",
    prompt: "Choose a system for the supernova",
    icon: Zap,
  },
  omen: {
    name: "Send omen",
    description: "Rally the people and stir war fever",
    prompt: "Choose a system for an omen",
    icon: Sparkles,
  },
  relic: {
    name: "Plant relic",
    description: "Bury a lost relic to spark a dig",
    prompt: "Choose a system for a relic",
    icon: Box,
  },
  plague: {
    name: "Send plague",
    description: "Sicken the people and thin the garrison",
    prompt: "Choose a system for a plague",
    icon: FlaskConical,
  },
  blockade: {
    name: "Impose blockade",
    description: "Cut port stocks and cripple the fleet",
    prompt: "Choose a system to blockade",
    icon: Truck,
  },
  whisper: {
    name: "Whisper",
    description: "Shake the ruler and push for peace",
    prompt: "Choose a system for a whisper",
    icon: Users,
  },
} satisfies Record<
  Tool,
  { name: string; description: string; prompt: string; icon: typeof Crosshair }
>;
const godToolOrder = Object.keys(godTools) as Tool[];
// Chain (three-power) galaxies never gain a fourth power, so founding tools
// are hidden there; legacy galaxies keep them.
const chainHiddenTools: ReadonlySet<Tool> = new Set(["seed", "independence"]);
const resourceIcon = {
  ore: Box,
  metal: Layers3,
  fuel: Fuel,
  food: Leaf,
  science: FlaskConical,
};
export default function App() {
  const [sim, setSim] = useState<Simulation>(() => loadGame());
  const simRef = useRef(sim);
  simRef.current = sim;
  // Once-only autosave-failure warning latch: set when the toast shows,
  // cleared by the next successful save (autosave or manual).
  const autosaveWarnedRef = useRef(false);
  const dirtyRef = useRef(false);
  // Requested years not yet simulated by the budgeted tick loop, and the
  // smoothed per-step cost that sets each frame's step budget (starts at the
  // 200-step initial budget: 8 ms / 200 = 0.04 ms).
  const backlogRef = useRef(0);
  // Fractional year between fixed 0.1y steps, read by the atlas renderer to
  // keep ships, planets and haulers moving smoothly at 1x playback.
  const visualClockRef = useRef({ extraYears: 0 });
  const msPerStepRef = useRef(SIM_FRAME_BUDGET_MS / SIM_INITIAL_BUDGET_STEPS);
  const pendingAutosaveRef = useRef<PendingAutosave | null>(null);
  const atlasCacheRef = useRef<ReturnType<typeof presentAtlas> | null>(null);
  const [, render] = useState(0);
  const [view, setView] = useState<View>("Galaxy");
  const [selectedId, setSelectedId] = useState("sol");
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const cancelPendingAutosave = () => {
    const pending = pendingAutosaveRef.current;
    if (!pending) return;
    pendingAutosaveRef.current = null;
    if (pending.idle) {
      (window as unknown as IdleCapableWindow).cancelIdleCallback?.(
        pending.handle,
      );
    } else {
      window.clearTimeout(pending.handle);
    }
  };
  const [speed, setSpeed] = useState(10);
  const [sandbox, setSandbox] = useState(false);
  const [compact, setCompact] = useState(
    () => matchMedia(compactLayout).matches,
  );
  const [desktopDeck, setDesktopDeck] = useState(true);
  const [mapMenu, setMapMenu] = useState<MapMenu>(null);
  const hudRef = useRef<HTMLDivElement>(null);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const godButton = useRef<HTMLButtonElement>(null);
  const [shipCameraReset, setShipCameraReset] = useState(0);
  const [layer, setLayer] = useState<ChartLayer>("political");
  const [inclination, setInclination] = useState(defaultChartInclination);
  const [tool, setTool] = useState<Tool>("observe");
  const [toolsOpen, setToolsOpen] = useState(false);
  const chainGalaxy = sim.galaxy === "chain";
  const hiddenTool = chainGalaxy && chainHiddenTools.has(tool);
  // Never act on a tool hidden in the current galaxy, even for one render
  // before the reset effect runs or on a freshly loaded chain save.
  const activeTool: Tool = hiddenTool ? "observe" : tool;
  const godToolIds = chainGalaxy
    ? godToolOrder.filter((id) => !chainHiddenTools.has(id))
    : godToolOrder;
  const [focusKey, setFocusKey] = useState(0);
  const [zoomCommand, setZoomCommand] = useState({ delta: 0, key: 0 });
  const [exploration, setExploration] = useState<AtlasNavigation>({
    level: "galaxy",
    starId: "sol",
    worldIndex: 2,
    zoom: 1,
    scaleLabel: "10,000 ly",
    galaxyBand: "galaxy",
  });
  const [navCommand, setNavCommand] = useState<{
    level: AtlasLevel;
    key: number;
    galaxyBand?: GalaxyBand;
    point?: Point;
    starId?: string;
    worldIndex?: number;
  }>();
  const [inspected, setInspected] = useState<AtlasTarget | null>(null);
  const navRef = useRef(exploration);
  const [followId, setFollowId] = useState<string | null>(null);
  const [shipViewId, setShipViewId] = useState<string | null>(null);
  const viewBeforeShip = useRef<{
    view: "Galaxy" | "Logistics";
    selectedId: string;
    inspected: AtlasTarget | null;
    followId: string | null;
    sheetOpen: boolean;
    trigger: HTMLElement | null;
  } | null>(null);
  const finishedCrossing = useRef<{
    ship: Pick<Ship, "id" | "name" | "destination" | "destinationWorld">;
    outcome: CrossingOutcome;
  } | null>(null);
  const watchedShip = useRef(shipViewId);
  watchedShip.current = shipViewId;
  const [modal, setModal] = useState<Modal>(null);
  const [toast, setToast] = useState("");
  const [mobileInspector, setMobileInspector] = useState(false);
  const [fleetFilters, setFleetFilters] = useState<FleetFilters>({
    query: "",
    kind: "all",
  });
  const fleetScroll = useRef(0);
  const fleetReturn = useRef<string | null>(null);
  const [newSeed, setNewSeed] = useState("");
  const [shipOrigin, setShipOrigin] = useState("sol");
  const [shipDestination, setShipDestination] = useState("");
  const [shipKind, setShipKind] = useState<"freighter" | "colony" | "warship">(
    "freighter",
  );
  const [factionId, setFactionId] = useState(0);
  const [championId, setChampionId] = useState<number | null>(() =>
    readChampion(),
  );
  const [almanacFocusId, setAlmanacFocusId] = useState<number | undefined>(
    undefined,
  );
  const pickChampion = (id: number | null) => {
    setChampionId(id);
    try {
      if (id === null) localStorage.removeItem(CHAMPION_KEY);
      else localStorage.setItem(CHAMPION_KEY, String(id));
    } catch {
      /* Storage may be unavailable; champion still works for this session. */
    }
  };
  const [photoMode, setPhotoMode] = useState(false);
  const photoReturnFocusRef = useRef<HTMLElement | null>(null);
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() =>
    readSoundEnabled(),
  );
  const [autoFocusStories, setAutoFocusStories] = useState<boolean>(() =>
    readFlag(DIRECTOR_FOCUS_KEY),
  );
  const [streamerMode, setStreamerMode] = useState<boolean>(() =>
    readFlag(STREAMER_KEY),
  );
  const timelapseFramesRef = useRef<TimelapseFrame[]>([]);
  const autoFocusSimRef = useRef<Simulation | null>(null);
  const autoFocusLastEntryRef = useRef<AlmanacEntry | null>(null);
  const autoFocusPendingRef = useRef<{
    entry: AlmanacEntry;
    since: number;
  } | null>(null);
  const autoFocusLastAtRef = useRef(0);
  const autoFocusTimerRef = useRef<number | null>(null);
  const changeSound = (on: boolean) => {
    setSoundEnabledState(on);
    persistSoundEnabled(on);
    if (on) primeSound();
  };
  const changeAutoFocus = (on: boolean) => {
    setAutoFocusStories(on);
    writeFlag(DIRECTOR_FOCUS_KEY, on);
  };
  const changeStreamer = (on: boolean) => {
    setStreamerMode(on);
    writeFlag(STREAMER_KEY, on);
  };
  const sheetOpen = view === "Galaxy" && compact && mobileInspector;

  useEffect(() => {
    if (!hiddenTool) return;
    setTool("observe");
    setToolsOpen(false);
  }, [hiddenTool]);

  useEffect(() => {
    const query = matchMedia(compactLayout);
    const update = () => {
      setCompact(query.matches);
      if (!query.matches) setMobileInspector(false);
    };
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // Unlock WebAudio quietly on the first user gesture while sound is enabled.
  useEffect(() => {
    if (!soundEnabled) return;
    const prime = () => primeSound();
    window.addEventListener("pointerdown", prime, { once: true, passive: true });
    window.addEventListener("keydown", prime, { once: true });
    return () => {
      window.removeEventListener("pointerdown", prime);
      window.removeEventListener("keydown", prime);
    };
  }, [soundEnabled]);

  // Capture a compact ownership snapshot every 5 simulation years into a ref
  // ring buffer (no extra React state churn per snapshot).
  useEffect(() => {
    recordTimelapseFrame(timelapseFramesRef.current, sim);
  }, [sim.year, sim]);

  const notice = (s: string) => {
    setToast(s);
  };
  const selected = sim.stars.find((s) => s.id === selectedId) || sim.stars[0];
  const viewedShip = shipViewId
    ? sim.ships.find((ship) => ship.id === shipViewId)
    : undefined;
  const starName = (id: string) =>
    sim.stars.find((star) => star.id === id)?.name ?? id;
  const viewedShipLeg = viewedShip
    ? shipActiveLeg(viewedShip, viewedShip.progress)
    : null;
  const viewedShipHops =
    viewedShip && Array.isArray(viewedShip.route?.hops)
      ? viewedShip.route.hops
      : [];
  // Derive-on-read: ticks no longer sync every inhabited star, so refresh
  // the selected star's world shares here, before presentAtlas/getWorlds
  // read them for the inspector (Task 8 render-order fix).
  syncWorlds(selected);
  const band = exploration.galaxyBand ?? "galaxy";
  const showDetail = exploration.level !== "galaxy" || !!inspected;
  const detailVisible =
    view === "Galaxy" && showDetail && (compact ? sheetOpen : desktopDeck);
  const atlasVisible = view === "Logistics" || detailVisible;
  if (atlasVisible)
    atlasCacheRef.current = presentAtlas(
      sim,
      selected,
      visualClockRef.current.extraYears,
    );
  const atlas = atlasCacheRef.current ?? { sim, star: selected };
  const warRoomVisible = view === "Galaxy" && !viewedShip && activeTool === "observe";
  const stats =
    warRoomVisible || modal === "settings" ? getStats(sim) : null;
  const worlds = getWorlds(sim, selected);
  const selectedWorld = worlds[exploration.worldIndex] || worlds[0];
  const currentStop = exploration.level === "galaxy" ? band : exploration.level;
  let centerRegion = selected.regionName;
  if (
    exploration.level === "galaxy" &&
    band !== "galaxy" &&
    exploration.center
  ) {
    const point = exploration.center;
    let nearest = Infinity;
    for (const star of sim.stars) {
      const distance = Math.hypot(star.x - point.x, star.y - point.y);
      if (distance < nearest) {
        nearest = distance;
        centerRegion = star.regionName;
      }
    }
    if (nearest > 110) centerRegion = "Inter-arm space";
  }
  const chartTitle =
    band === "galaxy"
      ? "Galactic atlas"
      : band === "sector"
        ? "Sector atlas"
        : "Stellar neighborhood";
  const cameraBlocked =
    !!modal || sheetOpen || !!mapMenu || toolsOpen || view !== "Galaxy";
  const zoomCamera = (delta: number) =>
    setZoomCommand((command) => ({
      delta,
      key: command.key + 1,
    }));

  function openDialog(next: Exclude<Modal, null>) {
    setMapMenu(null);
    setToolsOpen(false);
    setModal(next);
  }

  function closeDetails() {
    if (compact) setMobileInspector(false);
    else setDesktopDeck(false);
    requestAnimationFrame(() =>
      detailsButton.current?.focus({ preventScroll: true }),
    );
  }

  function toggleDetails() {
    setMapMenu(null);
    setToolsOpen(false);
    if (compact) setMobileInspector(true);
    else setDesktopDeck((open) => !open);
  }
  function focusAtlasHeading() {
    requestAnimationFrame(() =>
      hudRef.current
        ?.querySelector<HTMLElement>("h1")
        ?.focus({ preventScroll: true }),
    );
  }
  function resolveStar(id: string) {
    const current = simRef.current;
    const known = current.stars.find((s) => s.id === id);
    if (known) return known;
    // Chain galaxies only have their real stars; never materialize survey stars.
    if (current.galaxy === "chain") return;
    const entry = lookupSurveySystem(current.seed, id);
    if (!entry) return;
    const star = surveySystem(current, entry);
    dirtyRef.current = true;
    render((n) => n + 1);
    return star;
  }
  function navigate(
    level: AtlasLevel,
    starId = selectedId,
    worldIndex?: number,
    galaxyBand?: GalaxyBand,
    point?: Point,
  ) {
    const destination = resolveStar(starId) || selected;
    const bodies = getWorlds(sim, destination);
    // Fresh settled flags for the landing-world choice below (derive-on-read).
    syncWorlds(destination);
    const planetIndex =
      worldIndex ??
      (starId === exploration.starId
        ? exploration.worldIndex
        : Math.max(
            0,
            bodies.findIndex((w) => w.settled),
          ));
    setFollowId(null);
    setShipViewId(null);
    viewBeforeShip.current = null;
    setMapMenu(null);
    setSelectedId(destination.id);
    setInspected(null);
    setMobileInspector(false);
    setToolsOpen(false);
    setTool("observe");
    setView("Galaxy");
    if (view !== "Galaxy") focusAtlasHeading();
    setNavCommand((n) => ({
      key: (n?.key || 0) + 1,
      level,
      galaxyBand,
      point,
      starId:
        level === "galaxy" && (!galaxyBand || galaxyBand === "galaxy")
          ? undefined
          : destination.id,
      worldIndex: Math.min(
        Math.max(0, bodies.length - 1),
        Math.max(0, planetIndex),
      ),
    }));
  }
  function onExplore(next: AtlasNavigation) {
    if (
      !followId &&
      (navRef.current.level !== next.level ||
        (next.level !== "galaxy" &&
          (navRef.current.starId !== next.starId ||
            navRef.current.worldIndex !== next.worldIndex)))
    )
      setInspected(null);
    navRef.current = next;
    setExploration(next);
    if (next.level !== "galaxy") setSelectedId(next.starId);
  }
  function inspect(target: AtlasTarget) {
    if (target.kind === "world") {
      navigate("world", navRef.current.starId, target.worldIndex);
      return;
    }
    if (target.kind === "star") {
      chooseStar(target.id);
      return;
    }
    setFollowId(null);
    setInspected(target);
    if (compact) setMobileInspector(true);
  }
  function follow(target: AtlasTarget, sourceId = selectedId) {
    const vessel = sim.ships.find((s) => s.id === target.id);
    const source = sim.stars.find((s) => s.id === sourceId) || selected;
    const transfer = source.haulers.find((h) => h.id === target.id);
    if (!vessel && !transfer) return;
    setShipViewId(null);
    setMapMenu(null);
    if (followId === target.id) {
      setFollowId(null);
      return;
    }
    const level: AtlasLevel = vessel
      ? "galaxy"
      : transfer?.mode === "interplanetary"
        ? "system"
        : "world";
    const leg = vessel ? shipActiveLeg(vessel, vessel.progress) : null;
    const starId = vessel ? leg!.from || vessel.origin : source.id;
    setView("Galaxy");
    if (view !== "Galaxy") focusAtlasHeading();
    setSelectedId(starId);
    setInspected(target);
    setFollowId(target.id);
    setMobileInspector(false);
    setTool("observe");
    setToolsOpen(false);
    setNavCommand((n) => ({
      key: (n?.key || 0) + 1,
      level,
      starId,
      worldIndex:
        transfer?.originWorld ??
        (vessel && leg
          ? leg.index === 0
            ? (vessel.route?.origin.worldIndex ?? vessel.originWorld)
            : 0
          : 0),
    }));
  }
  function openShip(ship: Ship) {
    if (
      shipViewId === ship.id ||
      !simRef.current.ships.some((vessel) => vessel.id === ship.id)
    )
      return;
    if (!shipViewId)
      viewBeforeShip.current = {
        view: view === "Logistics" ? "Logistics" : "Galaxy",
        selectedId,
        inspected,
        followId,
        sheetOpen,
        trigger:
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null,
      };
    finishedCrossing.current = null;
    if (view !== "Galaxy") setNavCommand(undefined);
    setShipViewId(ship.id);
    setMapMenu(null);
    setInspected({
      kind: "ship",
      id: ship.id,
      label: ship.name,
      x: 0,
      y: 0,
      r: 0,
    });
    setSelectedId(shipActiveLeg(ship, ship.progress).from || ship.origin);
    setFollowId(null);
    setView("Galaxy");
    setMobileInspector(false);
    setToolsOpen(false);
    setTool("observe");
    focusAtlasHeading();
  }
  function restoreChart() {
    const previous = viewBeforeShip.current;
    viewBeforeShip.current = null;
    setShipViewId(null);
    setMobileInspector(false);
    if (previous) {
      setSelectedId(previous.selectedId);
      setInspected(previous.inspected);
      setFollowId(previous.followId);
    }
    return previous;
  }

  function closeShip() {
    const previous = restoreChart();
    if (previous?.view === "Logistics") {
      setView("Logistics");
      return;
    }
    if (previous?.sheetOpen && compact) setMobileInspector(true);
    requestAnimationFrame(() => {
      const target = previous?.trigger?.isConnected
        ? previous.trigger
        : (previous?.trigger?.id &&
            document.getElementById(previous.trigger.id)) ||
          hudRef.current?.querySelector<HTMLElement>("h1");
      target?.focus({ preventScroll: true });
    });
  }
  useEffect(() => {
    if (!shipViewId || viewedShip) return;
    const crossing = finishedCrossing.current;
    if (!crossing || crossing.ship.id !== shipViewId) {
      closeShip();
      return;
    }
    const {
      name,
      destination: destinationId,
      destinationWorld,
    } = crossing.ship;
    const destination = sim.stars.find((star) => star.id === destinationId);
    if (destination) navigate("system", destination.id, destinationWorld);
    else closeShip();
    viewBeforeShip.current = null;
    finishedCrossing.current = null;
    if (destination)
      notice(
        crossing.outcome === "arrived"
          ? `${name} arrived at ${destination.name}.`
          : `${name} was lost on its crossing to ${destination.name}.`,
      );
  }, [shipViewId, viewedShip, sim]);

  useEffect(() => {
    // Pausing, changing speed or toggling sandbox restarts the loop; drop
    // any pending catch-up backlog so a new playback session starts fresh.
    backlogRef.current = 0;
    visualClockRef.current.extraYears = 0;
    if (paused) return;
    let last = performance.now();
    let lastHud = last;
    let frame = 0;
    const options = {
      autoPropulsion: !sandbox,
      onCrossingEnd(ship: Ship, outcome: CrossingOutcome) {
        if (ship.id !== watchedShip.current) return;
        const { id, name, destination, destinationWorld } = ship;
        finishedCrossing.current = {
          ship: { id, name, destination, destinationWorld },
          outcome,
        };
      },
    };
    const advance = (now: number) => {
      if (now <= last) return;
      const dt = Math.min((now - last) / 1000, 0.5);
      last = now;
      const current = simRef.current;
      const years = dt * speed * SIM_YEARS_PER_SECOND + backlogRef.current;
      const stepsWanted = Math.floor((years + 1e-9) / SIM_STEP_MS);
      let consumed = 0;
      if (stepsWanted > 0) {
        const budgetSteps = Math.min(
          SIM_MAX_STEPS_PER_FRAME,
          Math.max(
            SIM_MIN_STEPS_PER_FRAME,
            Math.floor(SIM_FRAME_BUDGET_MS / msPerStepRef.current),
          ),
        );
        // Always run at least one step when one is due (budgetSteps >= min).
        const steps = Math.min(stepsWanted, budgetSteps);
        const yearBefore = current.year;
        const started = performance.now();
        tick(current, steps * SIM_STEP_MS, {
          autoPropulsion: options.autoPropulsion,
          onCrossingEnd: options.onCrossingEnd,
          stepBudget: steps,
        });
        const elapsed = performance.now() - started;
        consumed = Math.max(0, current.year - yearBefore);
        const stepsRan = Math.max(1, Math.round(consumed / SIM_STEP_MS));
        const sample = elapsed / stepsRan;
        if (Number.isFinite(sample) && sample > 0) {
          msPerStepRef.current =
            msPerStepRef.current * 0.5 + sample * 0.5;
        }
        if (consumed > 0) dirtyRef.current = true;
      }
      // Years requested but not simulated stay queued (capped) for later
      // frames; sim.remainder is not used because stepBudget would strand it.
      backlogRef.current = Math.min(
        SIM_BACKLOG_CAP_YEARS,
        Math.max(0, years - consumed),
      );
      visualClockRef.current.extraYears =
        backlogRef.current >= 0 && backlogRef.current < SIM_STEP_MS
          ? backlogRef.current
          : 0;
      if (now - lastHud >= 140 && !document.hidden) {
        lastHud = now;
        render((n) => n + 1);
      }
    };
    const animate = (now: number) => {
      advance(now);
      frame = requestAnimationFrame(animate);
    };
    const onVisibility = () => {
      if (!document.hidden) lastHud = -Infinity;
    };
    document.addEventListener("visibilitychange", onVisibility);
    frame = requestAnimationFrame(animate);
    const background = window.setInterval(() => {
      if (document.hidden) advance(performance.now());
    }, 150);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(background);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [paused, speed, sandbox]);
  useEffect(() => {
    const runAutoSave = () => {
      if (saveGame(simRef.current)) {
        dirtyRef.current = false;
        autosaveWarnedRef.current = false;
        return;
      }
      if (shouldWarnAutosaveFailure(autosaveWarnedRef.current)) {
        autosaveWarnedRef.current = true;
        notice(
          "Could not save: browser storage is full — your progress since the last successful save may be lost on reload.",
        );
      }
    };
    const idleSave = () => {
      pendingAutosaveRef.current = null;
      if (!dirtyRef.current) return;
      runAutoSave();
    };
    const flush = () => {
      if (!dirtyRef.current) return;
      cancelPendingAutosave();
      runAutoSave();
    };
    const id = window.setInterval(() => {
      if (!dirtyRef.current || pendingAutosaveRef.current) return;
      const idleWindow = window as unknown as IdleCapableWindow;
      if (typeof idleWindow.requestIdleCallback === "function") {
        const handle = idleWindow.requestIdleCallback(idleSave, {
          timeout: 2000,
        });
        pendingAutosaveRef.current = { handle, idle: true };
      } else {
        const handle = window.setTimeout(idleSave, 0);
        pendingAutosaveRef.current = { handle, idle: false };
      }
    }, 15000);
    const onVisibility = () => {
      if (document.hidden) flush();
    };
    const onPageHide = () => flush();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearInterval(id);
      cancelPendingAutosave();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (modal || sheetOpen || e.defaultPrevented) return;
      if (e.key === "Escape") {
        if (photoMode) {
          exitPhotoMode();
          return;
        }
        if (mapMenu) setMapMenu(null);
        else if (toolsOpen) {
          setToolsOpen(false);
          godButton.current?.focus({ preventScroll: true });
        } else if (shipViewId) closeShip();
        else if (tool !== "observe") setTool("observe");
        return;
      }
      // Photo mode is a clean viewfinder: Escape is the only shortcut that
      // still acts here; map keys (/, +/-, 1–5, Space, Home) are ignored.
      if (photoMode) return;
      if (
        mapMenu ||
        toolsOpen ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,select,textarea,[contenteditable='true']"))
      )
        return;
      if (view === "Galaxy" && !shipViewId && e.key === "/") {
        e.preventDefault();
        setMapMenu("search");
        return;
      }
      if (
        e.code === "Space" &&
        !(e.target instanceof HTMLElement && e.target.closest("button,a"))
      ) {
        e.preventDefault();
        setPaused((p) => !p);
      }
      if (view === "Galaxy" && ["+", "=", "-"].includes(e.key)) {
        e.preventDefault();
        zoomCamera(e.key === "-" ? -1 : 1);
      }
    };
    // The atlas renderer listens for 1–5 / Home on window bubble; swallow
    // those keys in capture phase while photo mode is active.
    const photoKeyGuard = (e: KeyboardEvent) => {
      if (!photoMode) return;
      if (e.key === "Escape" || e.key === "Tab") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "F5" || e.key === "F11" || e.key === "F12") return;
      if (
        (e.key === "Enter" || e.key === " ") &&
        e.target instanceof HTMLElement &&
        e.target.closest(".obs-photo-overlay button")
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", fn);
    window.addEventListener("keydown", photoKeyGuard, true);
    return () => {
      window.removeEventListener("keydown", fn);
      window.removeEventListener("keydown", photoKeyGuard, true);
    };
  }, [modal, sheetOpen, mapMenu, toolsOpen, shipViewId, view, tool, photoMode]);
  const force = () => {
    dirtyRef.current = true;
    render((n) => n + 1);
  };
  const chooseStar = (id: string) => {
    setShipViewId(null);
    setFollowId(null);
    setMapMenu(null);
    if (!resolveStar(id)) return;
    setSelectedId(id);
    setInspected(null);
    setMobileInspector(false);
  };
  const godAction = (id: string) => {
    if (!sandbox || activeTool === "observe") return;
    chooseStar(id);
    const r = intervene(sim, id, activeTool);
    notice(r.message);
    force();
    if (r.ok) setTool("observe");
  };
  const openDispatch = (origin = "sol") => {
    setShipOrigin(origin);
    const owner = sim.stars.find((star) => star.id === origin)?.owner;
    const friendly = sim.stars.find((star) => star.id !== origin && star.owner === owner && !star.destroyed);
    if (!friendly && shipKind === "freighter") setShipKind("colony");
    setShipDestination(
      friendly?.id || sim.stars.find((s) => s.id !== origin)!.id,
    );
    openDialog("dispatch");
  };
  const launch = () => {
    const r = dispatchShip(sim, shipOrigin, shipDestination, shipKind);
    notice(r.message);
    if (r.ok) setModal(null);
    force();
  };
  const save = () => {
    cancelPendingAutosave();
    const saved = saveGame(sim);
    if (saved) {
      dirtyRef.current = false;
      autosaveWarnedRef.current = false;
    } else autosaveWarnedRef.current = true;
    notice(
      saved
        ? "Universe saved. You can return to this moment."
        : "Could not save: browser storage is unavailable.",
    );
  };
  const reset = () => {
    const n = newSeed.trim() ? Number(newSeed) : randomGalaxySeed();
    if (!Number.isFinite(n)) {
      notice("Enter a numerical galaxy seed.");
      return;
    }
    const next = createNewGalaxy(Math.floor(n));
    setSim(next);
    simRef.current = next;
    visualClockRef.current.extraYears = 0;
    setSelectedId("sol");
    setFactionId(0);
    setAlmanacFocusId(undefined);
    pickChampion(null);
    setNewSeed("");
    setView("Galaxy");
    setPaused(false);
    setToolsOpen(false);
    setTool("observe");
    setFocusKey((k) => k + 1);
    setNavCommand(undefined);
    setFollowId(null);
    setShipViewId(null);
    viewBeforeShip.current = null;
    setFleetFilters({ query: "", kind: "all" });
    fleetScroll.current = 0;
    fleetReturn.current = null;
    setInspected(null);
    setMobileInspector(false);
    setModal(null);
    setPhotoMode(false);
    photoReturnFocusRef.current = null;
    timelapseFramesRef.current = [];
    autoFocusSimRef.current = next;
    autoFocusLastEntryRef.current =
      next.almanac?.[next.almanac.length - 1] ?? null;
    autoFocusPendingRef.current = null;
    autoFocusLastAtRef.current = 0;
    if (autoFocusTimerRef.current !== null) {
      window.clearTimeout(autoFocusTimerRef.current);
      autoFocusTimerRef.current = null;
    }
    cancelPendingAutosave();
    saveGame(next);
    dirtyRef.current = false;
    notice(`A new universe is born. Seed ${next.seed}.`);
  };
  const localShips =
    modal === "system"
      ? sim.ships.filter(
          (s) =>
            s.origin === selected.id ||
            s.destination === selected.id ||
            (Array.isArray(s.route?.hops) &&
              s.route.hops.some(
                (hop) => hop.from === selected.id || hop.to === selected.id,
              )),
        )
      : [];
  const canApplyToolHere =
    (activeTool === "seed" && selected.owner < 0 && !selected.destroyed) ||
    (activeTool === "independence" &&
      selected.owner >= 0 &&
      !sim.factions.some((faction) => faction.home === selectedId));
  const yearsLabel = (n: number) =>
    `${(n < 10 ? yearsDecimalFormat : yearsWholeFormat).format(n)} yr`;
  const origin = sim.stars.find((s) => s.id === shipOrigin);
  // Chain galaxies: list destinations by real lane hops from the origin so
  // the default pick is the nearest reachable star on the hyperlane network.
  const hopMap =
    modal === "dispatch" && sim.galaxy === "chain" && origin
      ? hopDistancesFrom(sim, origin.id)
      : undefined;
  const chainHops = (id: string) => hopMap?.get(id);
  const destinations =
    modal === "dispatch"
      ? sim.stars
          .filter(
            (s) =>
              s.id !== shipOrigin &&
              !s.destroyed &&
              (shipKind === "freighter"
                ? s.owner === origin?.owner
                : shipKind === "colony"
                  ? s.owner < 0
                  : s.owner >= 0 && s.owner !== origin?.owner),
          )
          .sort((a, b) => {
            if (hopMap) {
              const ha = hopMap.get(a.id) ?? Infinity;
              const hb = hopMap.get(b.id) ?? Infinity;
              if (ha !== hb) return ha - hb;
            }
            return (
              Math.hypot(a.x - (origin?.x || 0), a.y - (origin?.y || 0)) -
              Math.hypot(b.x - (origin?.x || 0), b.y - (origin?.y || 0))
            );
          })
      : [];
  const voyagePlan =
    modal === "dispatch"
      ? previewVoyage(sim, shipOrigin, shipDestination, shipKind)
      : null;
  useEffect(() => {
    if (
      modal === "dispatch" &&
      !destinations.some((s) => s.id === shipDestination)
    )
      setShipDestination(destinations[0]?.id || "");
  }, [shipOrigin, shipKind, modal]);

  const observeSystem = (id: string) => navigate("system", id);

  // Streamer-mode god nudges (keys 1–5 or overlay buttons) act on the
  // currently selected star and reuse the normal notice/toast + refresh flow.
  const streamerNudge = (kind: StreamerNudgeKind) => {
    const current = simRef.current;
    const targetId = selectedId || "sol";
    const result = intervene(current, targetId, kind);
    notice(result.message);
    if (result.ok) dirtyRef.current = true;
    force();
  };
  const streamerNudgeRef = useRef(streamerNudge);
  streamerNudgeRef.current = streamerNudge;

  useEffect(() => {
    if (!streamerMode) return;
    const onKey = (e: KeyboardEvent) => {
      // 1–5 only become god nudges on the Galaxy view with no other surface
      // active; everywhere else they remain the atlas scale shortcuts.
      if (
        e.defaultPrevented ||
        e.repeat ||
        view !== "Galaxy" ||
        modal !== null ||
        sheetOpen ||
        photoMode ||
        mapMenu !== null ||
        toolsOpen ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest(
          "input, select, textarea, [contenteditable='true']",
        )
      )
        return;
      const map: Record<string, StreamerNudgeKind> = {
        "1": "omen",
        "2": "relic",
        "3": "plague",
        "4": "blockade",
        "5": "whisper",
      };
      const kind = map[e.key];
      if (!kind) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      streamerNudgeRef.current(kind);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [streamerMode, view, modal, sheetOpen, photoMode, mapMenu, toolsOpen]);

  // Auto-focus big stories: when enabled and on the Galaxy view, jump to a
  // newly logged importance ≥ 8 almanac entry with a star, at most once every
  // 15s. New entries are found relative to the last processed almanac object
  // (entry ids are not monotonic across log vs structured records), so idle
  // renders do no array scan. A story blocked only by the cooldown or by the
  // current view/modal/ship-follow is retried later; it is dropped only when
  // handled or stale.
  useEffect(() => {
    const entries = sim.almanac ?? [];
    const lastNow = entries.length ? entries[entries.length - 1] : null;
    if (autoFocusSimRef.current !== sim) {
      autoFocusSimRef.current = sim;
      autoFocusLastEntryRef.current = lastNow;
      autoFocusPendingRef.current = null;
      if (autoFocusTimerRef.current !== null) {
        window.clearTimeout(autoFocusTimerRef.current);
        autoFocusTimerRef.current = null;
      }
      return;
    }
    if (lastNow !== autoFocusLastEntryRef.current) {
      const previous = autoFocusLastEntryRef.current;
      let startIndex = 0;
      if (previous) {
        const previousIndex = entries.lastIndexOf(previous);
        // If the old anchor was pruned away we can't tell which entries are
        // new; skip this batch rather than jumping to old news.
        startIndex = previousIndex >= 0 ? previousIndex + 1 : entries.length;
      }
      let best: AlmanacEntry | undefined;
      for (let i = startIndex; i < entries.length; i += 1) {
        const entry = entries[i];
        if (entry.importance < 8 || !entry.starId) continue;
        if (!best || entry.importance >= best.importance) best = entry;
      }
      autoFocusLastEntryRef.current = lastNow;
      if (best) {
        const pending = autoFocusPendingRef.current;
        if (
          !pending ||
          best.importance > pending.entry.importance ||
          (best.importance === pending.entry.importance &&
            best.year >= pending.entry.year)
        ) {
          autoFocusPendingRef.current = {
            entry: best,
            since: pending?.since ?? Date.now(),
          };
        }
      }
    }
    const pending = autoFocusPendingRef.current;
    if (!pending) return;
    if (!autoFocusStories) {
      autoFocusPendingRef.current = null;
      return;
    }
    const now = Date.now();
    if (now - pending.since > 60000) {
      // Held too long behind another view/cooldown: treat as stale.
      autoFocusPendingRef.current = null;
      return;
    }
    if (
      view !== "Galaxy" ||
      modal !== null ||
      photoMode ||
      sheetOpen ||
      shipViewId ||
      viewedShip ||
      followId
    )
      return;
    const remaining =
      AUTO_FOCUS_COOLDOWN_MS - (now - autoFocusLastAtRef.current);
    if (remaining > 0) {
      if (autoFocusTimerRef.current === null) {
        autoFocusTimerRef.current = window.setTimeout(() => {
          autoFocusTimerRef.current = null;
          render((n) => n + 1);
        }, remaining + 40);
      }
      return;
    }
    if (autoFocusTimerRef.current !== null) {
      window.clearTimeout(autoFocusTimerRef.current);
      autoFocusTimerRef.current = null;
    }
    autoFocusPendingRef.current = null;
    autoFocusLastAtRef.current = now;
    observeSystem(pending.entry.starId!);
  });
  useEffect(
    () => () => {
      if (autoFocusTimerRef.current !== null) {
        window.clearTimeout(autoFocusTimerRef.current);
        autoFocusTimerRef.current = null;
      }
    },
    [],
  );

  function trackShip(ship: Ship) {
    follow(
      { kind: "ship", id: ship.id, label: ship.name, x: 0, y: 0, r: 0 },
      ship.origin,
    );
  }
  function switchView(next: View) {
    if (shipViewId) restoreChart();
    setFollowId(null);
    setNavCommand(undefined);
    setMobileInspector(false);
    setMapMenu(null);
    setToolsOpen(false);
    setTool("observe");
    setView(next);
  }
  function enterPhotoMode() {
    const active = document.activeElement;
    photoReturnFocusRef.current =
      active instanceof HTMLElement &&
      active !== document.body &&
      active.isConnected
        ? active
        : null;
    setModal(null);
    setMapMenu(null);
    setToolsOpen(false);
    setMobileInspector(false);
    setTool("observe");
    if (view !== "Galaxy") switchView("Galaxy");
    setPhotoMode(true);
  }
  function exitPhotoMode() {
    setPhotoMode(false);
    const target = photoReturnFocusRef.current;
    photoReturnFocusRef.current = null;
    requestAnimationFrame(() => {
      if (target && target.isConnected && target.getClientRects().length) {
        target.focus({ preventScroll: true });
        return;
      }
      focusAtlasHeading();
      const fallback =
        document.querySelector<HTMLElement>(
          ".obs-map .obs-utilities button[aria-label='Photo mode']",
        ) ?? document.querySelector<HTMLElement>(".obs-settings");
      fallback?.focus({ preventScroll: true });
    });
  }

  const detailLabel = viewedShip
    ? "Flight details"
    : showDetail
      ? "Atlas inspector"
      : "Observation deck";
  const detailsControl = (
    <DetailsControl
      open={compact ? sheetOpen : desktopDeck}
      compact={compact}
      label={detailLabel}
      buttonRef={detailsButton}
      onToggle={toggleDetails}
    />
  );
  const timeControls = (
    <TimeControls
      year={sim.year}
      sim={sim}
      paused={paused}
      speed={speed}
      onPause={() => setPaused((p) => !p)}
      onSpeed={setSpeed}
      onSave={save}
      onHelp={() => openDialog("help")}
      onPhoto={enterPhotoMode}
      onTimelapse={() => openDialog("timelapse")}
    />
  );
  const openWarBoard = () => openDialog("warboard");
  const locateFromDialog = (starId: string) => {
    setModal(null);
    observeSystem(starId);
  };
  const detailPanel = showDetail ? (
    <AtlasInspector
      sim={atlas.sim}
      star={atlas.star}
      paused={paused}
      speed={speed}
      nav={exploration}
      inspected={inspected}
      onClose={closeDetails}
      onClear={() => {
        setInspected(null);
        setFollowId(null);
      }}
      followId={followId}
      shipViewActive={!!viewedShip}
      onInspectShip={openShip}
      onFollow={follow}
      onNavigate={navigate}
      onInspect={inspect}
      onDispatch={sandbox ? openDispatch : undefined}
      onOverview={() => openDialog("system")}
    />
  ) : (
    <ObservationDeck
      sim={sim}
      star={selected}
      paused={paused}
      onClose={closeDetails}
      onSystem={observeSystem}
      onFaction={(id) => {
        setFactionId(id);
        switchView("Civilizations");
      }}
      onChronicle={() => switchView("Chronicle")}
    />
  );

  return (
    <div
      className={"observatory" + (photoMode ? " obs-photo-mode" : "")}
      data-photo-mode={photoMode ? "true" : undefined}
    >
      <div className="obs-screen">
        <Header
          view={view}
          sandbox={sandbox}
          onView={(next) => {
            if (next === "Almanac") setAlmanacFocusId(undefined);
            switchView(next);
          }}
          onSettings={() => openDialog("settings")}
        />
        <main className="obs-workspace">
          <div className="obs-atlas-pane" hidden={view !== "Galaxy"}>
            <section className="obs-map" aria-label="Galaxy map">
              <Galaxy
                hudRef={hudRef}
                simulation={sim}
                clock={visualClockRef}
                navigation={exploration}
                paused={paused}
                selectedId={selectedId}
                onSelect={chooseStar}
                onResolveStar={resolveStar}
                inclination={inclination}
                onInclination={setInclination}
                layer={layer}
                focusKey={focusKey}
                shipCameraReset={shipCameraReset}
                zoomCommand={zoomCommand}
                navCommand={navCommand}
                onExplore={onExplore}
                onInspect={inspect}
                shipViewId={shipViewId}
                onInspectShip={openShip}
                inputBlocked={cameraBlocked}
                selectedVesselId={inspected?.id || null}
                followId={followId}
                onStopFollow={() => setFollowId(null)}
                tool={tool}
                onIntervene={godAction}
              />
              <div className="obs-map-hud" ref={hudRef}>
                {view === "Galaxy" &&
                  (viewedShip ? (
                  <>
                    <div
                      className="obs-chart-heading obs-ship-heading"
                      data-atlas-obstacle
                    >
                      <div className="obs-chart-location">
                        Deep-space exterior
                      </div>
                      <h1 tabIndex={-1}>{viewedShip.name}</h1>
                      <p>
                        {starName(viewedShip.origin)} →{" "}
                        {starName(viewedShip.destination)}
                      </p>
                      {viewedShipHops.length > 1 && (
                        <p className="obs-ship-waypoints">
                          Via {viewedShipHops.length - 1} waypoint
                          {viewedShipHops.length - 1 === 1 ? "" : "s"} · Hops:{" "}
                          {[
                            viewedShipHops[0].from,
                            ...viewedShipHops.map((hop) => hop.to),
                          ]
                            .slice(0, 4)
                            .map(starName)
                            .join(" → ")}
                          {viewedShipHops.length + 1 > 4 ? " → …" : ""}
                        </p>
                      )}
                      {viewedShip.waitingForFuel && viewedShipLeg && (
                        <p className="obs-ship-fuel">
                          Waiting for fuel at {starName(viewedShipLeg.from)}
                        </p>
                      )}
                    </div>
                    <div className="obs-ship-controls" data-atlas-obstacle>
                      <button onClick={closeShip}>
                        <ArrowLeft size={15} aria-hidden="true" />
                        {viewBeforeShip.current?.view === "Logistics"
                          ? "Back to Fleets"
                          : "Back to chart"}
                      </button>
                    </div>
                    <div className="obs-ship-bottom">
                      <p className="obs-ship-hint" data-atlas-obstacle>
                        Drag to orbit · Scroll or pinch to zoom
                      </p>
                      <div className="obs-camera-actions" data-atlas-obstacle>
                        {detailsControl}
                        <CameraControls
                          onZoom={zoomCamera}
                          onReset={() => setShipCameraReset((key) => key + 1)}
                          resetLabel="Reset ship camera"
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <MapControls
                    sim={sim}
                    title={
                      exploration.level === "galaxy"
                        ? chartTitle
                        : exploration.level === "system"
                          ? selected.name + " system"
                          : selectedWorld?.name || selected.name
                    }
                    location={
                      exploration.level === "galaxy"
                        ? band === "galaxy"
                          ? undefined
                          : centerRegion
                        : exploration.level === "system"
                          ? selected.regionName
                          : selected.regionName + " · " + selected.name
                    }
                    subtitle={
                      exploration.level === "galaxy"
                        ? band === "galaxy"
                          ? sim.galaxy === "chain"
                            ? `${numberFormat.format(sim.stars.length)} systems · Seed ${String(sim.seed).padStart(3, "0")}`
                            : `${numberFormat.format(PRIMARY_SYSTEM_COUNT + SURVEY_CAPACITY)} systems · Seed ${String(sim.seed).padStart(3, "0")}`
                          : `${lightYears(exploration.spanLY ?? 0)} in view`
                        : exploration.level === "system"
                          ? `${worlds.length} worlds`
                          : (selectedWorld?.type ?? "")
                    }
                    stop={currentStop}
                    layer={layer}
                    inclination={inclination}
                    menu={mapMenu}
                    onMenuChange={setMapMenu}
                    onLayer={setLayer}
                    onInclination={setInclination}
                    onStop={(stop) =>
                      stop === "system" || stop === "world"
                        ? navigate(stop)
                        : navigate("galaxy", selectedId, undefined, stop)
                    }
                    onSystem={observeSystem}
                    details={detailsControl}
                    onZoom={zoomCamera}
                    onReset={() => {
                      setInclination(defaultChartInclination);
                      navigate("galaxy");
                    }}
                  />
                ))}
                {view === "Galaxy" &&
                  !viewedShip &&
                  exploration.level === "galaxy" &&
                  band !== "galaxy" && (
                    <SectorLocator
                      sim={sim}
                      nav={exploration}
                      onCenter={(point) =>
                        navigate(
                          "galaxy",
                          selectedId,
                          undefined,
                          "sector",
                          point,
                        )
                      }
                    />
                  )}
                {!viewedShip && sandbox && (
                  <div className="god-toolbar" data-atlas-obstacle>
                    <button
                      ref={godButton}
                      className={"god-trigger " + (toolsOpen ? "active" : "")}
                      aria-label={activeTool === "observe" ? "God tools" : godTools[activeTool].name}
                      aria-expanded={toolsOpen}
                      onClick={() => {
                        setMapMenu(null);
                        setToolsOpen(!toolsOpen);
                      }}
                    >
                      <Sparkles size={15} aria-hidden="true" />
                      <span>
                        {activeTool === "observe" ? "God tools" : godTools[activeTool].name}
                      </span>
                      <ChevronDown size={12} aria-hidden="true" />
                    </button>
                    {toolsOpen && (
                      <div className="god-menu" data-atlas-obstacle>
                        {godToolIds.map((id) => {
                          const { name, description, icon: Icon } = godTools[id];
                          return (
                            <button
                              key={id}
                              onClick={() => {
                                setTool(id);
                                setToolsOpen(false);
                              }}
                            >
                              <Icon size={17} aria-hidden="true" />
                              <span>
                                <b>{name}</b>
                                <small>{description}</small>
                              </span>
                              {activeTool === id && <Check size={14} aria-hidden="true" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {!viewedShip && sandbox && !toolsOpen && activeTool !== "observe" && (
                  <div
                    data-atlas-obstacle
                    className={
                      "tool-banner " + (activeTool === "supernova" ? "danger" : "")
                    }
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    <span>{godTools[activeTool].prompt}.</span>
                    {canApplyToolHere && (
                      <button
                        aria-label={`${godTools[activeTool].name} in ${selected.name}`}
                        onClick={() => godAction(selectedId)}
                      >
                        Use here
                      </button>
                    )}
                    <button onClick={() => setTool("observe")}>
                      Cancel <X size={12} />
                    </button>
                  </div>
                )}
                {!viewedShip && followId && (
                  <div className="follow-chip" data-atlas-obstacle>
                    <Crosshair size={13} />
                    <span>Following {inspected?.label}</span>
                    {inspected?.kind === "ship" && (
                      <button
                        id="inspect-tracked-ship"
                        onClick={() => {
                          const ship = sim.ships.find(
                            (candidate) => candidate.id === followId,
                          );
                          if (ship) openShip(ship);
                        }}
                      >
                        Inspect ship
                      </button>
                    )}
                    <button
                      aria-label="Stop following vessel"
                      onClick={() => setFollowId(null)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
                {!viewedShip &&
                  currentStop === "galaxy" &&
                  !followId &&
                  sim.events[0] && (
                    <button
                      data-atlas-obstacle
                      className="obs-mobile-event"
                      onClick={() => switchView("Chronicle")}
                    >
                      <small>Chronicle · {sim.events[0].year.toFixed(1)}</small>
                      <span>{sim.events[0].message}</span>
                    </button>
                  )}
                {view === "Galaxy" && !viewedShip && (
                  <div className="obs-left-rail">
                    <StoryDirector sim={sim} onLocateStar={observeSystem} />
                    {warRoomVisible && stats && (
                      <WarRoomCard
                        sim={sim}
                        stats={stats}
                        onOpenWarBoard={openWarBoard}
                      />
                    )}
                  </div>
                )}
                {!compact && desktopDeck && view === "Galaxy" && (
                  <div className="obs-floating-deck" data-atlas-obstacle>
                    {detailPanel}
                  </div>
                )}
                {view === "Galaxy" && timeControls}
              </div>
            </section>
          </div>
          {view === "Civilizations" && (
            <Civilizations
              sim={sim}
              selectedId={factionId}
              onSelect={setFactionId}
              onLocate={observeSystem}
              onMap={() => {
                setLayer("diplomacy");
                navigate("galaxy");
              }}
              onAlmanac={(id) => {
                setFactionId(id);
                setAlmanacFocusId(id);
                switchView("Almanac");
              }}
            />
          )}
          {view === "Chronicle" && (
            <Chronicle sim={sim} onLocate={observeSystem} onTrack={trackShip} />
          )}
          {view === "Logistics" && (
            <Fleets
              sim={atlas.sim}
              paused={paused}
              speed={speed}
              filters={fleetFilters}
              onFilters={setFleetFilters}
              scrollPosition={fleetScroll}
              restoreShip={fleetReturn}
              onInspect={openShip}
              onLocate={observeSystem}
              onDispatch={sandbox ? () => openDispatch() : undefined}
              onTrack={trackShip}
            />
          )}
          {view === "Research" && (
            <Research
              sim={sim}
              sandbox={sandbox}
              compact={compact}
              paused={paused}
              onNotice={notice}
              onMutate={() => {
                dirtyRef.current = true;
              }}
            />
          )}
          {view === "Almanac" && (
            <Almanac
              sim={sim}
              initialFactionId={almanacFocusId}
              championId={championId}
              onChampion={pickChampion}
              onLocateStar={observeSystem}
              onOpenWarBoard={openWarBoard}
            />
          )}
        </main>
        {view !== "Galaxy" && timeControls}
      </div>
      {streamerMode && view === "Galaxy" && !photoMode && (
        <StreamerOverlay
          sim={sim}
          championId={championId}
          selectedName={selected.name}
          onNudge={streamerNudge}
        />
      )}
      {photoMode && (
        <PhotoModeOverlay
          sim={sim}
          championId={championId}
          onExit={exitPhotoMode}
        />
      )}
      <BattleDispatch
        sim={sim}
        active={view === "Galaxy" && !photoMode && !modal}
        soundEnabled={soundEnabled}
        resetKey={focusKey}
        onLocateStar={observeSystem}
      />
      {toast && !modal && (
        <div className="toast" role="status">
          <Activity size={16} />
          <span>{toast}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={13} />
          </button>
        </div>
      )}
      {sheetOpen && (
        <ObservatoryDialog
          label={detailLabel}
          className="obs-details-sheet"
          onDismiss={closeDetails}
        >
          {detailPanel}
        </ObservatoryDialog>
      )}
      {modal && (
        <ObservatoryDialog
          key={modal}
          label={
            modal === "system"
              ? selected.name + " system"
              : modal === "dispatch"
                ? "Dispatch vessel"
                : modal === "settings"
                  ? "Observatory settings"
                  : modal === "warboard"
                    ? "War board"
                    : modal === "timelapse"
                      ? "Timelapse studio"
                      : "Field guide"
          }
          className={
            "modal obs-dialog" +
            (modal === "system" ? " system-modal" : "") +
            (modal === "warboard" ? " warboard-modal" : "") +
            (modal === "timelapse" ? " timelapse-modal" : "")
          }
          onDismiss={() => setModal(null)}
        >
          <button
            className="modal-close icon-only"
            data-dialog-close
            aria-label="Close dialog"
            onClick={() => setModal(null)}
          >
            <X size={19} />
          </button>
          {modal === "help" && (
            <>
              <h2>Field guide</h2>
              <div className="guide-items">
                <div>
                  <Orbit />
                  <span>
                    <b>Explore the atlas</b>
                    <p>
                      Drag to pan the galaxy. Right-drag or use Tilt galaxy to
                      see the disk from another angle. Scroll or pinch to zoom.{" "}
                      {sim.galaxy === "chain"
                        ? "Double-click a star to enter its system."
                        : "Double-click a catalogued star to enter its system."}
                    </p>
                  </span>
                </div>
                {chainGalaxy && (
                  <div>
                    <Globe2 />
                    <span>
                      <b>Three powers, no rebellions</b>
                      <p>
                        Every new galaxy is a random spiral of roughly a
                        thousand stars joined by a hyperlane network where only
                        three powers wake: the Terran Union of humanity in Sol,
                        the Cogitum Collective machine intelligence, and The
                        Great Hive. No rebellions, splinter empires or crises
                        can found a fourth power. All three start unaware of
                        one another; first contact opens relations, and the
                        ravenous Great Hive falls immediately into war with
                        any power it meets. It cannot trade or make peace, and
                        devours civilians on capture.
                      </p>
                    </span>
                  </div>
                )}
                <div>
                  <Users />
                  <span>
                    <b>{chainGalaxy ? "Watch a power" : "Watch a civilization"}</b>
                    <p>
                      Choose a name on the observation deck to find its home,
                      population and inhabited systems.
                    </p>
                  </span>
                </div>
                <div>
                  <Rocket />
                  <span>
                    <b>Follow a crossing</b>
                    {chainGalaxy ? (
                      <p>
                        In a new galaxy, lanes connect nearby stars into one
                        connected hyperlane web with branches, junctions, loops
                        and chokepoints. Ships jump only from one star to an
                        adjacent star along a lane — no direct cross-galaxy
                        shortcuts; crossing the galaxy means many hops and a
                        very long voyage. Each jump burns one jump charge of
                        fuel (colony and transport ships 3 jumps; freighters
                        and warships 4), refilled automatically at your ports or
                        accord partners' ports; a waypoint that changes hands
                        grants one emergency jump charge. Choose Hyperlanes in
                        Map layers to see the network. Scroll in over a ship
                        marker or choose Inspect ship in Fleets to orbit its
                        hull in deep space.
                      </p>
                    ) : (
                      <p>
                        Ships travel only along hyperlanes, star to star. Choose
                        Hyperlanes in Map layers to see the lane network. Ships
                        carry limited jump fuel (colony and transport ships 3
                        jumps; freighters and warships 4) and refill their jump
                        tanks automatically at your ports or accord partners'
                        ports. A ship caught without fuel at a changed waypoint
                        draws on an emergency jump charge. Scroll in over a ship
                        marker or choose
                        Inspect ship in Fleets to orbit its hull in deep space.
                      </p>
                    )}
                  </span>
                </div>
                <div>
                  <Radio />
                  <span>
                    <b>Witness events</b>
                    <p>
                      Chronicle records departures, settlements and conflicts.
                      Select a located event to visit the system where it
                      happened. Increase the clock speed to watch generations
                      pass.
                    </p>
                  </span>
                </div>
                <div>
                  <Settings2 />
                  <span>
                    <b>Observer and sandbox</b>
                    <p>
                      In Observer mode, Sol develops faster drives
                      automatically.{" "}
                      {chainGalaxy
                        ? "Enable sandbox controls in Settings to dispatch fleets or use god tools such as Enrich world, Send omen and Trigger supernova."
                        : "Enable sandbox controls in Settings to grant independence, spawn alien empires or dispatch fleets."}
                    </p>
                  </span>
                </div>
              </div>
              <dl className="obs-shortcuts">
                <div>
                  <dt>
                    <kbd>/</kbd>
                  </dt>
                  <dd>Find a star system</dd>
                </div>
                <div>
                  <dt>
                    <kbd>1–5</kbd>
                  </dt>
                  <dd>
                    Choose atlas scale — or god nudges while Streamer mode is on
                  </dd>
                </div>
                <div>
                  <dt>
                    <kbd>+</kbd> <kbd>−</kbd>
                  </dt>
                  <dd>Zoom camera</dd>
                </div>
                <div>
                  <dt>
                    <kbd>Home</kbd>
                  </dt>
                  <dd>Reset camera</dd>
                </div>
                <div>
                  <dt>
                    <kbd>Space</kbd>
                  </dt>
                  <dd>Pause or resume</dd>
                </div>
                <div>
                  <dt>
                    <kbd>Esc</kbd>
                  </dt>
                  <dd>Close the active panel</dd>
                </div>
              </dl>
              <button
                className="primary-button full-width"
                onClick={() => setModal(null)}
              >
                Return to observatory <ArrowRight size={15} />
              </button>
              <a
                className="imagery-credits"
                href={assetUrl("assets/worlds/CREDITS.txt")}
                target="_blank"
                rel="noreferrer"
              >
                Planetary imagery credits
              </a>
            </>
          )}
          {modal === "settings" && (
            <>
              <h2>Observatory settings</h2>
              <p className="modal-lead">
                Your universe is saved automatically every 15 seconds on this
                browser.
              </p>
              <div className="settings-block">
                <h3>Observation mode</h3>
                <label className="obs-sandbox-setting">
                  <input
                    type="checkbox"
                    checked={sandbox}
                    onChange={(e) => {
                      setSandbox(e.target.checked);
                      setToolsOpen(false);
                      setTool("observe");
                    }}
                  />
                  Enable sandbox controls
                </label>
                <p>
                  Control research, fleet dispatch and interventions for this
                  session. In Observer mode, Sol researches propulsion
                  automatically.
                </p>
              </div>
              <div className="settings-block obs-extras-settings">
                <h3>Galaxy extras</h3>
                <p>
                  Optional viewing tools for watching and sharing your galaxy.
                </p>
                <label className="obs-toggle-row">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={(e) => changeSound(e.target.checked)}
                  />
                  <span>
                    <b>Sound alerts</b>
                    <small>
                      Play soft chimes when a big event happens.
                    </small>
                  </span>
                </label>
                <label className="obs-toggle-row">
                  <input
                    type="checkbox"
                    checked={autoFocusStories}
                    onChange={(e) => changeAutoFocus(e.target.checked)}
                  />
                  <span>
                    <b>Auto-focus big stories</b>
                    <small>
                      When a huge event breaks, jump the map to that star (at
                      most once every 15 seconds).
                    </small>
                  </span>
                </label>
                <label className="obs-toggle-row">
                  <input
                    type="checkbox"
                    checked={streamerMode}
                    onChange={(e) => changeStreamer(e.target.checked)}
                  />
                  <span>
                    <b>Streamer mode</b>
                    <small>
                      Show a big overlay for viewers with “Who will win?”
                      predictions and god nudges (keys 1–5).
                    </small>
                  </span>
                </label>
                <div className="obs-extra-actions">
                  <button
                    type="button"
                    className="outline-button"
                    onClick={() => {
                      setModal(null);
                      enterPhotoMode();
                    }}
                  >
                    <Camera size={15} aria-hidden="true" />
                    Enter photo mode
                  </button>
                  <button
                    type="button"
                    className="outline-button"
                    onClick={() => {
                      setModal(null);
                      window.setTimeout(() => openDialog("timelapse"), 0);
                    }}
                  >
                    <Clapperboard size={15} aria-hidden="true" />
                    Open timelapse studio
                  </button>
                  <button
                    type="button"
                    className="outline-button"
                    onClick={() => {
                      void downloadShareCard(sim, championId).then((ok) =>
                        notice(
                          ok
                            ? "Share card saved."
                            : "Could not save the share card.",
                        ),
                      );
                    }}
                  >
                    <Download size={15} aria-hidden="true" />
                    Save share card
                  </button>
                </div>
              </div>
              <div className="settings-block">
                <h3>The current universe</h3>
                <div>
                  <span>Galaxy seed</span>
                  <b className="mono">{sim.seed}</b>
                </div>
                <div>
                  <span>Elapsed time</span>
                  <b>{(sim.year - 2200).toFixed(1)} years</b>
                </div>
                <div>
                  <span>Galactic population</span>
                  <b>{formatPopulation(stats!.population)}</b>
                </div>
                <div>
                  <span>Troops under arms</span>
                  <b>{formatPopulation(stats!.troops)}</b>
                </div>
                <div>
                  <span>Warships</span>
                  <b>{stats!.warships}</b>
                </div>
                <div>
                  <span>Troops lost</span>
                  <b>{formatPopulation(stats!.troopsLost)}</b>
                </div>
                <div>
                  <span>Civilian war deaths</span>
                  <b>{formatPopulation(stats!.civilianWarDeaths)}</b>
                </div>
                <button className="outline-button" onClick={save}>
                  <Save size={15} />
                  Save this moment
                </button>
              </div>
              <div className="settings-block">
                <h3>Generate a new galaxy</h3>
                <p>
                  Every new galaxy is a random spiral joined by a connected
                  hyperlane web, with humanity in Sol, the Cogitum machine
                  intelligence and the Great Hive — three powers and no
                  rebellions or new civilizations. Leave the seed blank for a
                  new history, or enter a seed to replay it.
                </p>
                <label htmlFor="seed-input">PROCEDURAL SEED</label>
                <input
                  id="seed-input"
                  value={newSeed}
                  onChange={(e) => setNewSeed(e.target.value)}
                  type="number"
                  placeholder="Random seed"
                />
                <button className="primary-button full-width" onClick={reset}>
                  <RotateCcw size={15} />
                  Begin a new epoch
                </button>
                <p>Beginning a new epoch replaces the current save.</p>
              </div>
            </>
          )}
          {modal === "system" && (
            <>
              <span className="micro-heading">
                LOCAL SYSTEM · {selected.type}
              </span>
              <h2>
                {selected.name}
                <span className="modal-subtitle">
                  Surface & orbital logistics
                </span>
              </h2>
              <p className="modal-lead">
                Resources live in specific facilities. Local haulers carry them
                through the production chain.
              </p>
              <div className="supply-chain-visual">
                {[
                  { icon: Box, name: "Extraction" },
                  { icon: Truck, name: "Surface haul" },
                  { icon: Layers3, name: "Processing" },
                  { icon: Truck, name: "Orbital haul" },
                  { icon: Rocket, name: "Starport" },
                ].map((x, i) => (
                  <div className="chain-step-wrap" key={x.name}>
                    <div className="chain-step">
                      <x.icon size={24} strokeWidth={1.2} />
                      <span>{x.name}</span>
                    </div>
                    {i < 4 && <ArrowRight size={16} />}
                  </div>
                ))}
              </div>
              <div className="facility-table">
                <div className="facility-table-head">
                  <span>FACILITY</span>
                  <span>PHYSICAL INVENTORY</span>
                </div>
                {selected.facilities.map((f) => (
                  <div className="facility-row" key={f.id}>
                    <div>
                      <span className="status-dot" />
                      <b>{f.name}</b>
                      <small>
                        {f.kind}
                        {f.kind === "mine" && f.reserves !== undefined
                          ? ` · ${formatTonnes(f.reserves)} kt reserves`
                          : ""}
                      </small>
                    </div>
                    <div>
                      {RESOURCES.filter((r) => f.inventory[r] > 0.05).map(
                        (r) => (
                          <span key={r}>
                            {formatTonnes(f.inventory[r])}{" "}
                            {r === "science" ? "RP" : "kt"}{" "}
                            <small>{resourceLabels[r]}</small>
                          </span>
                        ),
                      )}
                      {Object.values(f.inventory).every((v) => v < 0.05) && (
                        <span className="muted">Awaiting cargo</span>
                      )}
                    </div>
                  </div>
                ))}
                {!selected.facilities.length && (
                  <div className="empty-state">
                    <Globe2 size={26} />
                    <p>No settlement or infrastructure has been established.</p>
                  </div>
                )}
              </div>
              <div className="modal-two-col">
                <div>
                  <div className="micro-heading">LOCAL HAULERS</div>
                  {selected.haulers.slice(0, 5).map((h) => (
                    <div className="hauler-row" key={h.id}>
                      <Truck size={14} />
                      <span>
                        <b>
                          {
                            selected.facilities.find((f) => f.id === h.origin)
                              ?.kind
                          }{" "}
                          →{" "}
                          {
                            selected.facilities.find(
                              (f) => f.id === h.destination,
                            )?.kind
                          }
                        </b>
                        <small>
                          {RESOURCES.filter((r) => h.cargo[r] > 0.001)
                            .map(
                              (r) =>
                                `${formatTonnes(h.cargo[r])} ${r === "science" ? "RP" : "kt"} ${resourceLabels[r]}`,
                            )
                            .join(" · ")}
                        </small>
                      </span>
                      <div className="journey-progress">
                        <i style={{ width: `${h.progress * 100}%` }} />
                      </div>
                    </div>
                  ))}
                  {!selected.haulers.length && (
                    <p className="muted">No local cargo movements.</p>
                  )}
                </div>
                <div>
                  <div className="micro-heading">INTERSTELLAR TRAFFIC</div>
                  {localShips.slice(0, 4).map((s) => (
                    <div className="inspector-ship" key={s.id}>
                      <Rocket size={13} />
                      <span>
                        {s.name}
                        <small>
                          {yearsLabel((1 - s.progress) * s.totalYears)}{" "}
                          remaining · {s.kind}
                        </small>
                      </span>
                    </div>
                  ))}
                  {!localShips.length && (
                    <p className="muted">No ships on approach.</p>
                  )}
                </div>
              </div>
              {sandbox && (
                <button
                  disabled={selected.owner < 0}
                  className="primary-button"
                  onClick={() => openDispatch(selected.id)}
                >
                  <Rocket size={15} />
                  Dispatch from {selected.name}
                  <ArrowRight size={15} />
                </button>
              )}
            </>
          )}
          {modal === "warboard" && (
            <WarBoard sim={sim} onLocateStar={locateFromDialog} />
          )}
          {modal === "timelapse" && (
            <Timelapse
              sim={sim}
              getFrames={() => timelapseFramesRef.current}
            />
          )}
          {modal === "dispatch" && (
            <>
              <h2>Dispatch vessel</h2>
              <p className="modal-lead">
                Cargo is taken from the origin starport now. It will arrive
                generations later.
              </p>
              <div className="dispatch-fields">
                <label>
                  ORIGIN STARPORT
                  <select
                    aria-label="Origin starport"
                    value={shipOrigin}
                    onChange={(e) => setShipOrigin(e.target.value)}
                  >
                    {sim.stars
                      .filter(
                        (s) =>
                          s.owner >= 0 &&
                          s.facilities.some((f) => f.kind === "port"),
                      )
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {sim.factions[s.owner]?.name}
                        </option>
                      ))}
                  </select>
                </label>
                <ArrowDown size={19} />
                <label>
                  DESTINATION
                  <select
                    aria-label="Destination"
                    value={shipDestination}
                    onChange={(e) => setShipDestination(e.target.value)}
                  >
                    {destinations.map((s) => {
                      const hops = chainHops(s.id);
                      return (
                        <option key={s.id} value={s.id}>
                          {s.name} ·{" "}
                          {s.owner >= 0
                            ? sim.factions[s.owner]?.name
                            : "Unclaimed"}
                          {hops !== undefined
                            ? ` · ${hops} ${hops === 1 ? "hop" : "hops"}`
                            : ""}
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label>
                  VESSEL CLASS
                  <select
                    aria-label="Vessel class"
                    value={shipKind}
                    onChange={(e) =>
                      setShipKind(e.target.value as typeof shipKind)
                    }
                  >
                    <option value="freighter">
                      Freighter · Physical cargo transfer
                    </option>
                    <option value="colony">
                      Generation ship · Settlers & supplies
                    </option>
                    <option value="warship">
                      Warship · Territorial expedition
                    </option>
                  </select>
                </label>
              </div>
              {voyagePlan && (
                <div
                  className="crossing-estimate obs-dispatch-preview"
                  data-ok={voyagePlan.ok}
                >
                  <Orbit size={24} strokeWidth={1} />
                  <div>
                    <span>HYPERLANE ROUTE</span>
                    {voyagePlan.ok && voyagePlan.hops.length > 0 ? (
                      <>
                        <b className="obs-dispatch-route">
                          {[
                            voyagePlan.hops[0].from,
                            ...voyagePlan.hops.map((hop) => hop.to),
                          ]
                            .slice(0, 5)
                            .map(
                              (id) =>
                                sim.stars.find((s) => s.id === id)?.name ?? id,
                            )
                            .join(" → ")}
                          {voyagePlan.hops.length + 1 > 5 ? " → …" : ""}
                        </b>
                        <small className="obs-dispatch-fuel">
                          Tank {voyagePlan.fuelCapacity} jumps
                        </small>
                        {voyagePlan.refuelStops.length > 0 && (
                          <small className="obs-dispatch-refuel">
                            Refuel at{" "}
                            {voyagePlan.refuelStops
                              .map(
                                (id) =>
                                  sim.stars.find((s) => s.id === id)?.name ??
                                  id,
                              )
                              .join(", ")}
                          </small>
                        )}
                      </>
                    ) : (
                      <p className="obs-dispatch-warning" role="status">
                        {voyagePlan.reason ||
                          "No hyperlane route to this destination."}
                      </p>
                    )}
                  </div>
                  {voyagePlan.ok && voyagePlan.hops.length > 0 && (
                    <span>
                      {numberFormat.format(
                        Math.ceil(voyagePlan.totalYears),
                      )}{" "}
                      years
                      <br />
                      <small>
                        {voyagePlan.hops.length} hop
                        {voyagePlan.hops.length === 1 ? "" : "s"}
                      </small>
                    </span>
                  )}
                </div>
              )}
              {sim.galaxy === "chain" && voyagePlan && (
                <p className="obs-dispatch-chain-note">
                  Hyperlane network — every voyage hops between adjacent stars
                  along the lanes; long crossings take many jumps and years.
                </p>
              )}
              <p className="dispatch-note">
                Ships travel star to star along hyperlanes and refuel at
                friendly ports. Shipbuilding needs alloys and fuel at the port.
                Colonies need food and settlers. Launch is blocked if local
                supplies are insufficient or no fuelled route exists.
              </p>
              <button
                className="primary-button full-width"
                onClick={launch}
                disabled={
                  !voyagePlan ||
                  !voyagePlan.ok ||
                  voyagePlan.hops.length === 0 ||
                  shipOrigin === shipDestination
                }
              >
                <Rocket size={16} />
                Commit to the crossing <ArrowRight size={16} />
              </button>
            </>
          )}
          {toast && (
            <p className="obs-dialog-note" role="status">
              {toast}
            </p>
          )}
        </ObservatoryDialog>
      )}
    </div>
  );
}
