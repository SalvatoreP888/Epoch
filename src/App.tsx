import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Scan,
  View as ViewAngle,
  PanelRightOpen,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Atom,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Crosshair,
  FlaskConical,
  Fuel,
  Globe2,
  Home,
  Layers3,
  Leaf,
  LockKeyhole,
  Minus,
  Orbit,
  Package,
  Pause,
  Play,
  Plus,
  Radio,
  Rocket,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Shield,
  Sparkles,
  Sun,
  Truck,
  Users,
  Waypoints,
  X,
  Zap,
} from "lucide-react";
import Galaxy from "./Galaxy";
import { lookupSurveySystem, searchSurveySystems } from "./atlas/SurveyCatalog";
import { SectorLocator } from "./atlas/SectorLocator";
import {
  GALAXY_DIAMETER_LY,
  LIGHT_YEARS_PER_UNIT,
  SURVEY_CAPACITY,
  PRIMARY_SYSTEM_COUNT,
} from "./galacticSpace";
import { presentAtlas } from "./atlas/presentation";
import AtlasInspector, { WorldToken } from "./atlas/AtlasInspector";
import FlightMonitor from "./atlas/FlightMonitor";
import { getWorlds } from "./worlds";
import type {
  AtlasLevel,
  AtlasTarget,
  AtlasNavigation,
  GalaxyBand,
  Point,
} from "./atlas/types";
import {
  createSimulation,
  surveySystem,
  tick,
  dispatchShip,
  queueResearch,
  intervene,
  getStats,
  resourceLabels,
  RESOURCES,
  travelYears,
  distanceLY,
  shipSpeed,
} from "./sim";
import type { Simulation } from "./sim";
import {
  loadGame,
  saveGame,
  formatPopulation,
  formatTonnes,
} from "./persistence";

const atlasStops = [
  { name: "Galaxy", id: "galaxy", icon: Orbit },
  { name: "Sector", id: "sector", icon: Scan },
  { name: "Local", id: "neighborhood", icon: Crosshair },
  { name: "System", id: "system", icon: Sun },
  { name: "World", id: "world", icon: Globe2 },
] as const;
const numberFormat = new Intl.NumberFormat("en-US");
const zoomFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
function lightYears(value: number) {
  return value >= 1000
    ? `${numberFormat.format(Math.round(value))} ly`
    : `${value.toLocaleString("en-US", { maximumFractionDigits: value < 10 ? 2 : 1 })} ly`;
}

type View = "Galaxy" | "Civilizations" | "Logistics" | "Research";
type Tool = "observe" | "seed" | "enrich" | "supernova";
type Modal = "help" | "settings" | "system" | "dispatch" | null;
const resourceIcon = {
  ore: Box,
  metal: Layers3,
  fuel: Fuel,
  food: Leaf,
  science: FlaskConical,
};
const navIcons = {
  Galaxy: Orbit,
  Civilizations: Users,
  Logistics: Waypoints,
  Research: FlaskConical,
};

export default function App() {
  const [sim, setSim] = useState<Simulation>(() => loadGame());
  const simRef = useRef(sim);
  simRef.current = sim;
  const [, render] = useState(0);
  const [view, setView] = useState<View>("Galaxy");
  const [selectedId, setSelectedId] = useState("sol");
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [layer, setLayer] = useState<"political" | "logistics" | "resources">(
    "political",
  );
  const [layersOpen, setLayersOpen] = useState(false);
  const [angleOpen, setAngleOpen] = useState(false);
  const [inclination, setInclination] = useState(() =>
    window.innerWidth < 650 ? 20 : 46,
  );
  const [tool, setTool] = useState<Tool>("observe");
  const [toolsOpen, setToolsOpen] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [zoomCommand, setZoomCommand] = useState({ delta: 0, key: 0 });
  const [zoom, setZoom] = useState(1);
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
  const [modal, setModal] = useState<Modal>(null);
  const [toast, setToast] = useState("");
  const [mobileInspector, setMobileInspector] = useState(false);
  const [dossierOpen, setDossierOpen] = useState(false);
  const [techId, setTechId] = useState("");
  const [search, setSearch] = useState("");
  const [newSeed, setNewSeed] = useState(String(sim.seed));
  const [shipOrigin, setShipOrigin] = useState("sol");
  const [shipDestination, setShipDestination] = useState("");
  const [shipKind, setShipKind] = useState<"freighter" | "colony" | "warship">(
    "freighter",
  );
  const [logFilter, setLogFilter] = useState("All vessels");
  const [factionId, setFactionId] = useState(0);
  const notice = (s: string) => {
    setToast(s);
  };
  const selected = sim.stars.find((s) => s.id === selectedId) || sim.stars[0];
  const atlas = presentAtlas(sim, selected);
  const stats = getStats(sim);
  const worlds = getWorlds(sim, selected);
  const selectedWorld = worlds[exploration.worldIndex] || worlds[0];
  const mobileWorld = exploration.level === "world" ? selectedWorld : undefined;
  const mobilePopulation = mobileWorld
    ? mobileWorld.population
    : selected.population;
  const band = exploration.galaxyBand ?? "galaxy";
  const broadChart =
    view === "Galaxy" && exploration.level === "galaxy" && band === "galaxy";
  const showChartDossier = dossierOpen || mobileInspector || !!inspected;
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
  function resolveStar(id: string) {
    const current = simRef.current;
    const known = current.stars.find((s) => s.id === id);
    if (known) return known;
    const entry = lookupSurveySystem(current.seed, id);
    if (!entry) return;
    const star = surveySystem(current, entry);
    render((n) => n + 1);
    return star;
  }
  const searched = search.trim().toLowerCase();
  const matching = searched
    ? sim.stars
        .filter((s) => s.name.toLowerCase().includes(searched))
        .slice(0, 7)
    : [];
  const searchResults = [
    ...matching,
    ...(searched && matching.length < 7
      ? searchSurveySystems(sim.seed, searched, 7)
          .filter((s) => !matching.some((m) => m.id === s.id))
          .slice(0, 7 - matching.length)
      : []),
  ];
  function navigate(
    level: AtlasLevel,
    starId = selectedId,
    worldIndex?: number,
    galaxyBand?: GalaxyBand,
    point?: Point,
  ) {
    const destination = resolveStar(starId) || selected;
    const bodies = getWorlds(sim, destination);
    const planetIndex =
      worldIndex ??
      (starId === exploration.starId
        ? exploration.worldIndex
        : Math.max(
            0,
            bodies.findIndex((w) => w.settled),
          ));
    setFollowId(null);
    setSelectedId(destination.id);
    setDossierOpen(false);
    setInspected(null);
    setMobileInspector(false);
    setLayersOpen(false);
    setAngleOpen(false);
    setToolsOpen(false);
    setTool("observe");
    setSearch("");
    setView("Galaxy");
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
    setMobileInspector(true);
  }
  function follow(target: AtlasTarget, sourceId = selectedId) {
    const vessel = sim.ships.find((s) => s.id === target.id);
    const source = sim.stars.find((s) => s.id === sourceId) || selected;
    const transfer = source.haulers.find((h) => h.id === target.id);
    if (!vessel && !transfer) return;
    if (followId === target.id) {
      setFollowId(null);
      return;
    }
    const level: AtlasLevel = vessel
      ? "galaxy"
      : transfer?.mode === "interplanetary"
        ? "system"
        : "world";
    const starId = vessel ? vessel.origin : source.id;
    setView("Galaxy");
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
      worldIndex: transfer?.originWorld ?? vessel?.originWorld ?? 0,
    }));
  }
  const tech =
    sim.techs.find((t) => t.id === techId) ||
    sim.techs.find((t) => !sim.research.completed.includes(t.id)) ||
    sim.techs[0];

  useEffect(() => {
    if (paused) return;
    let last = performance.now();
    let lastHud = last;
    let frame = 0;
    const advance = (now: number) => {
      if (now <= last) return;
      const dt = Math.min((now - last) / 1000, 0.5);
      last = now;
      tick(simRef.current, dt * speed * 0.25);
      if (now - lastHud >= 140) {
        lastHud = now;
        render((n) => n + 1);
      }
    };
    const animate = (now: number) => {
      advance(now);
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    const background = window.setInterval(() => {
      if (document.hidden) advance(performance.now());
    }, 150);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(background);
    };
  }, [paused, speed]);
  useEffect(() => {
    const id = window.setInterval(() => saveGame(simRef.current), 15000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches("input,select,textarea")) return;
      if (e.code === "Space") {
        e.preventDefault();
        setPaused((p) => !p);
      }
      if (e.key === "Escape") {
        setModal(null);
        setToolsOpen(false);
        setAngleOpen(false);
        setLayersOpen(false);
        setTool("observe");
        setSearch("");
      }
      if (e.key === "+" || e.key === "=")
        setZoomCommand((z) => ({ delta: 1, key: z.key + 1 }));
      if (e.key === "-") setZoomCommand((z) => ({ delta: -1, key: z.key + 1 }));
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, []);
  const force = () => render((n) => n + 1);
  const chooseStar = (id: string) => {
    setFollowId(null);
    if (!resolveStar(id)) return;
    setSelectedId(id);
    setInspected(null);
    setMobileInspector(false);
    setSearch("");
  };
  const godAction = (id: string) => {
    chooseStar(id);
    const r = intervene(sim, id, tool as "seed" | "enrich" | "supernova");
    notice(r.message);
    force();
    setTool("observe");
  };
  const openDispatch = (origin = "sol") => {
    setShipOrigin(origin);
    setShipDestination(
      sim.stars.find(
        (s) =>
          s.id !== origin &&
          s.owner === sim.stars.find((x) => x.id === origin)?.owner,
      )?.id || sim.stars.find((s) => s.id !== origin)!.id,
    );
    setModal("dispatch");
  };
  const launch = () => {
    const r = dispatchShip(sim, shipOrigin, shipDestination, shipKind);
    notice(r.message);
    if (r.ok) setModal(null);
    force();
  };
  const save = () =>
    notice(
      saveGame(sim)
        ? "Universe saved. You can return to this moment."
        : "Could not save: browser storage is unavailable.",
    );
  const reset = () => {
    const n = Number(newSeed);
    if (!Number.isFinite(n)) {
      notice("Enter a numerical galaxy seed.");
      return;
    }
    const next = createSimulation(Math.floor(n));
    setSim(next);
    simRef.current = next;
    setSelectedId("sol");
    setView("Galaxy");
    setPaused(false);
    setFocusKey((k) => k + 1);
    setNavCommand(undefined);
    setDossierOpen(false);
    setFollowId(null);
    setInspected(null);
    setMobileInspector(false);
    setModal(null);
    saveGame(next);
    notice(`A new universe is born. Seed ${next.seed}.`);
  };
  const localShips = sim.ships.filter(
    (s) => s.origin === selected.id || s.destination === selected.id,
  );
  const era =
    sim.year < 2250
      ? "THE FIRST LIGHT ERA"
      : sim.year < 2400
        ? "THE LONG CROSSING"
        : sim.year < 2700
          ? "THE AGE OF EXPANSION"
          : "THE DEEP FUTURE";
  const yearsLabel = (n: number) =>
    `${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 1 : 0 })} yr`;
  const origin = sim.stars.find((s) => s.id === shipOrigin);
  const destinations = sim.stars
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
    .sort(
      (a, b) =>
        Math.hypot(a.x - (origin?.x || 0), a.y - (origin?.y || 0)) -
        Math.hypot(b.x - (origin?.x || 0), b.y - (origin?.y || 0)),
    );
  useEffect(() => {
    if (
      modal === "dispatch" &&
      !destinations.some((s) => s.id === shipDestination)
    )
      setShipDestination(destinations[0]?.id || "");
  }, [shipOrigin, shipKind, modal]);

  return (
    <div className="app-shell">
      <header className="main-header">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setView("Galaxy");
          }}
          aria-label="EPOCH galaxy home"
        >
          <span className="brand-orbit">
            <i />
            <i />
            <b />
          </span>
          <span>EPOCH</span>
        </a>
        <span className="brand-tagline">Universe simulator</span>
        <nav aria-label="Main navigation">
          {(Object.keys(navIcons) as View[]).map((v) => {
            const Icon = navIcons[v];
            return (
              <button
                key={v}
                aria-label={v}
                className={view === v ? "nav-item active" : "nav-item"}
                onClick={() => {
                  setFollowId(null);
                  setView(v);
                }}
              >
                <Icon size={16} />
                <span>{v}</span>
              </button>
            );
          })}
        </nav>
        <div className="header-actions">
          <button className="icon-label" onClick={save} title="Save universe">
            <Save size={16} />
            <span>Save</span>
          </button>
          <button
            className="icon-only settings-button"
            aria-label="Settings"
            onClick={() => setModal("settings")}
          >
            <Settings2 size={18} />
          </button>
          <button
            className="icon-only help-button"
            aria-label="How to play"
            onClick={() => setModal("help")}
          >
            <CircleHelp size={18} />
          </button>
        </div>
      </header>
      <div className="timebar">
        <div className="year-display">
          <span className="year-marker" />
          <span>
            Year{" "}
            <b>
              {Math.floor(sim.year).toLocaleString("en-US", {
                useGrouping: false,
              })}
            </b>
          </span>
          <span className="time-divider" />
          <span className="era">{era}</span>
        </div>
        <div className="time-controls">
          <span className="time-caption">TIME FLOW</span>
          <button
            className={"pause-button " + (paused ? "is-paused" : "")}
            onClick={() => setPaused(!paused)}
            aria-label={paused ? "Resume simulation" : "Pause simulation"}
            title="Space to pause"
          >
            {paused ? (
              <Play size={14} fill="currentColor" />
            ) : (
              <Pause size={14} fill="currentColor" />
            )}
          </button>
          <div className="speeds">
            {[1, 10, 100, 1000].map((s) => (
              <button
                key={s}
                className={speed === s ? "active" : ""}
                onClick={() => setSpeed(s)}
              >
                {s.toLocaleString()}
                <span>×</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <main
        className={
          "game-workspace " +
          (view !== "Galaxy" ? "wide-view" : broadChart ? "wide-starmap" : "") +
          (showChartDossier ? " dossier-open" : "")
        }
      >
        <section className="playfield">
          {view === "Galaxy" && (
            <>
              <Galaxy
                simulation={sim}
                paused={paused}
                selectedId={selectedId}
                onSelect={chooseStar}
                onResolveStar={resolveStar}
                inclination={inclination}
                layer={layer}
                focusKey={focusKey}
                zoomCommand={zoomCommand}
                onZoom={setZoom}
                navCommand={navCommand}
                onExplore={onExplore}
                onInspect={inspect}
                selectedVesselId={inspected?.id || null}
                followId={followId}
                onStopFollow={() => setFollowId(null)}
                tool={tool}
                onIntervene={godAction}
              />
              <div className="atlas-map-heading">
                <div className="atlas-map-trail">
                  <button onClick={() => navigate("galaxy")}>Atlas</button>
                  <ChevronRight size={10} />
                  {exploration.level !== "galaxy" && (
                    <>
                      <button onClick={() => navigate("system")}>
                        {selected.name}
                      </button>
                      <ChevronRight size={10} />
                    </>
                  )}
                  <span>
                    {exploration.level === "galaxy"
                      ? band === "galaxy"
                        ? "Galaxy"
                        : band === "sector"
                          ? "Sector"
                          : "Local space"
                      : exploration.level === "system"
                        ? "System"
                        : selectedWorld?.name || "World"}
                  </span>
                </div>
                <h1>
                  {exploration.level === "galaxy"
                    ? chartTitle
                    : exploration.level === "system"
                      ? selected.name + " system"
                      : selectedWorld?.name || selected.name}
                </h1>
                <p>
                  {exploration.level === "galaxy"
                    ? band === "galaxy"
                      ? `${lightYears(GALAXY_DIAMETER_LY)} across · ${numberFormat.format(PRIMARY_SYSTEM_COUNT + SURVEY_CAPACITY)} catalogued systems`
                      : `${lightYears(exploration.spanLY ?? 0)} in view · ${centerRegion}`
                    : exploration.level === "system"
                      ? `${worlds.length} planetary bodies · ${selected.haulers.length} local transfers`
                      : selectedWorld?.type}
                </p>
              </div>
              {exploration.level === "galaxy" && band !== "galaxy" && (
                <SectorLocator
                  sim={sim}
                  nav={exploration}
                  onCenter={(point) =>
                    navigate("galaxy", selectedId, undefined, "sector", point)
                  }
                />
              )}
              <div className="map-search">
                <Search size={15} />
                <input
                  aria-label="Find a star system"
                  placeholder="Find a system"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button
                    aria-label="Clear search"
                    onClick={() => setSearch("")}
                  >
                    <X size={13} />
                  </button>
                )}
                {search && (
                  <div className="search-results">
                    {!searchResults.length && (
                      <div className="search-empty">No matching systems</div>
                    )}
                    {searchResults.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => navigate("system", s.id)}
                      >
                        <Sun size={12} />
                        {s.name}
                        <span>
                          {"owner" in s &&
                          typeof s.owner === "number" &&
                          s.owner >= 0
                            ? sim.factions[s.owner].name
                            : s.id.startsWith("survey-")
                              ? "Survey catalog"
                              : "Unclaimed"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className={"map-toolbar depth-" + exploration.level}>
                <button
                  title="Reset map view"
                  aria-label="Reset map view"
                  onClick={() => setFocusKey((k) => k + 1)}
                >
                  <Home size={18} />
                </button>
                <div className="toolbar-separator" />
                <button
                  className={layersOpen ? "active" : ""}
                  title="Map layers"
                  aria-label="Map layers"
                  onClick={() => {
                    setLayersOpen(!layersOpen);
                    setAngleOpen(false);
                  }}
                >
                  <Layers3 size={18} />
                </button>
                {broadChart && (
                  <button
                    className={angleOpen ? "active" : ""}
                    title="Viewing angle"
                    aria-label="Viewing angle"
                    aria-expanded={angleOpen}
                    onClick={() => {
                      setAngleOpen((v) => !v);
                      setLayersOpen(false);
                    }}
                  >
                    <ViewAngle size={18} />
                  </button>
                )}
                {broadChart && angleOpen && (
                  <div className="inclination-control">
                    <label htmlFor="galaxy-angle">
                      Viewing angle <output>{inclination}°</output>
                    </label>
                    <input
                      id="galaxy-angle"
                      type="range"
                      min="10"
                      max="78"
                      step="1"
                      value={inclination}
                      onChange={(e) => setInclination(Number(e.target.value))}
                    />
                    <div>
                      {[
                        { angle: 10, label: "Face-on" },
                        { angle: 46, label: "Inclined" },
                        { angle: 78, label: "Edge-on" },
                      ].map((v) => (
                        <button
                          key={v.angle}
                          aria-pressed={inclination === v.angle}
                          onClick={() => setInclination(v.angle)}
                        >
                          {v.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {layersOpen && (
                  <div className="layer-menu">
                    <div className="micro-heading">MAP LAYERS</div>
                    {(["political", "logistics", "resources"] as const).map(
                      (l) => (
                        <button
                          key={l}
                          onClick={() => {
                            setLayer(l);
                            setLayersOpen(false);
                          }}
                        >
                          {l === "political" ? (
                            <Users size={14} />
                          ) : l === "logistics" ? (
                            <Waypoints size={14} />
                          ) : (
                            <Box size={14} />
                          )}
                          <span>
                            {l === "political"
                              ? "Civilization borders"
                              : l === "logistics"
                                ? "Cargo & shipping lanes"
                                : "Resource abundance"}
                          </span>
                          {layer === l && <Check size={13} />}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </div>
              <div className={"god-toolbar depth-" + exploration.level}>
                <button
                  className={"god-trigger " + (toolsOpen ? "active" : "")}
                  onClick={() => setToolsOpen(!toolsOpen)}
                >
                  <Sparkles size={15} />
                  <span>
                    {tool === "observe"
                      ? "God tools"
                      : tool === "seed"
                        ? "Seed civilization"
                        : tool === "enrich"
                          ? "Enrich reserves"
                          : "Supernova"}
                  </span>
                  <ChevronDown size={12} />
                </button>
                {toolsOpen && (
                  <div className="god-menu">
                    <div className="micro-heading">
                      CHANGE THE COURSE OF HISTORY
                    </div>
                    {(
                      [
                        {
                          id: "observe",
                          name: "Observe",
                          desc: "Let the universe unfold",
                          icon: Crosshair,
                        },
                        {
                          id: "seed",
                          name: "Seed civilization",
                          desc: "Bring life to an unclaimed system",
                          icon: Leaf,
                        },
                        {
                          id: "enrich",
                          name: "Enrich world",
                          desc: "Replenish finite mineral reserves",
                          icon: Sparkles,
                        },
                        {
                          id: "supernova",
                          name: "Trigger supernova",
                          desc: "Destroy a system and its cargo",
                          icon: Zap,
                        },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        onClick={() => {
                          setTool(t.id);
                          setToolsOpen(false);
                        }}
                      >
                        <t.icon size={17} />
                        <span>
                          <b>{t.name}</b>
                          <small>{t.desc}</small>
                        </span>
                        {tool === t.id && <Check size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {tool !== "observe" && (
                <div
                  className={
                    "tool-banner " + (tool === "supernova" ? "danger" : "")
                  }
                >
                  <Sparkles size={14} />
                  Select a system to{" "}
                  {tool === "seed"
                    ? "seed a civilization"
                    : tool === "enrich"
                      ? "enrich its reserves"
                      : "trigger a supernova"}
                  .{" "}
                  <button onClick={() => setTool("observe")}>
                    Cancel <X size={12} />
                  </button>
                </div>
              )}
              {followId && (
                <div className="follow-chip">
                  <Crosshair size={13} />
                  <span>Following {inspected?.label}</span>
                  <button
                    aria-label="Stop following vessel"
                    onClick={() => setFollowId(null)}
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
              {broadChart && !showChartDossier && (
                <section
                  className="galaxy-contact"
                  aria-label="Selected star system"
                >
                  <div className="contact-caption">
                    <Crosshair size={13} />
                    <span>Selected system</span>
                    <button
                      aria-label="Open system dossier"
                      title="Open system dossier"
                      onClick={() => setDossierOpen(true)}
                    >
                      <PanelRightOpen size={15} />
                    </button>
                  </div>
                  <h2>{selected.name}</h2>
                  <p>
                    <i
                      style={{
                        background:
                          sim.factions[selected.owner]?.color ?? "#a4afbb",
                      }}
                    />
                    {selected.owner >= 0
                      ? sim.factions[selected.owner].name
                      : "Unclaimed system"}
                    <span>·</span>
                    {selected.regionName}
                  </p>
                  <div className="contact-distance">
                    <span>Galactic radius</span>
                    <b>
                      {lightYears(
                        Math.hypot(selected.x, selected.y) *
                          LIGHT_YEARS_PER_UNIT,
                      )}
                    </b>
                  </div>
                  <button
                    className="contact-enter"
                    onClick={() =>
                      navigate("galaxy", selected.id, undefined, "sector")
                    }
                  >
                    Explore sector <ArrowUpRight size={14} />
                  </button>
                </section>
              )}
              <div className="atlas-levels" aria-label="Map scale">
                {atlasStops.map(({ id, name, icon: Icon }, i) => (
                  <button
                    key={id}
                    title={name + " · " + (i + 1)}
                    aria-label={`View ${id} scale`}
                    aria-pressed={currentStop === id}
                    className={currentStop === id ? "active" : ""}
                    onClick={() =>
                      id === "system" || id === "world"
                        ? navigate(id)
                        : navigate("galaxy", selectedId, undefined, id)
                    }
                  >
                    <Icon size={14} />
                    <span>{name}</span>
                  </button>
                ))}
              </div>
              <button
                className="mobile-system-summary"
                onClick={() => setMobileInspector(true)}
                aria-label="Open selected system inspector"
              >
                {inspected &&
                (inspected.kind === "ship" || inspected.kind === "hauler") ? (
                  <Rocket className="summary-symbol" size={23} />
                ) : mobileWorld ? (
                  <WorldToken world={mobileWorld} seed={sim.seed} />
                ) : (
                  <Sun className="summary-symbol" size={25} />
                )}
                <span>
                  <b>
                    {inspected?.label || mobileWorld?.name || selected.name}
                  </b>
                  <small>
                    {selected.owner >= 0
                      ? sim.factions[selected.owner].name
                      : "Unclaimed space"}
                  </small>
                </span>
                <span className="mobile-summary-pop">
                  {inspected
                    ? "Inspect"
                    : mobilePopulation > 0
                      ? formatPopulation(mobilePopulation)
                      : "Unsettled"}
                </span>
                <ChevronRight size={16} />
              </button>
              <div className="map-bottom">
                <div
                  className={`map-scale ${exploration.level === "system" ? "orbital-scale" : ""}`}
                >
                  {exploration.level !== "system" && <span>0</span>}
                  <span>
                    {exploration.level === "system"
                      ? "Orbital radii · logarithmic AU"
                      : exploration.scaleLabel}
                  </span>
                  {exploration.level !== "system" && <i />}
                </div>
                <span className="map-hint">
                  Scroll to zoom <span>·</span> Drag to pan
                </span>
                <div className="zoom-controls">
                  <button
                    aria-label="Zoom out"
                    onClick={() =>
                      setZoomCommand((z) => ({ delta: -1, key: z.key + 1 }))
                    }
                  >
                    <Minus size={15} />
                  </button>
                  <span title="Magnification">{zoomFormat.format(zoom)}×</span>
                  <button
                    aria-label="Zoom in"
                    onClick={() =>
                      setZoomCommand((z) => ({ delta: 1, key: z.key + 1 }))
                    }
                  >
                    <Plus size={15} />
                  </button>
                </div>
              </div>
            </>
          )}
          {view === "Civilizations" && (
            <div className="content-view civilizations-view">
              <div className="view-title">
                <div>
                  <span className="micro-heading">
                    THE ACTORS IN YOUR UNIVERSE
                  </span>
                  <h1>Civilizations</h1>
                  <p>Independent ambitions. Shared stars. Uncertain futures.</p>
                </div>
                <span className="view-count">
                  {sim.factions.length} CIVILIZATIONS
                </span>
              </div>
              <div className="civilization-layout">
                <div className="faction-list">
                  {sim.factions.map((f) => {
                    const worlds = sim.stars.filter((s) => s.owner === f.id);
                    return (
                      <button
                        className={
                          "faction-row " + (factionId === f.id ? "active" : "")
                        }
                        key={f.id}
                        onClick={() => setFactionId(f.id)}
                        style={{ "--faction": f.color } as React.CSSProperties}
                      >
                        <div className="faction-crest">
                          <Orbit size={26} />
                        </div>
                        <div>
                          <span className="micro-heading">
                            CIVILIZATION {String(f.id + 1).padStart(2, "0")}
                          </span>
                          <h3>{f.name}</h3>
                          <p>
                            {worlds.length} systems <span>·</span>{" "}
                            {formatPopulation(
                              worlds.reduce((a, s) => a + s.population, 0),
                            )}{" "}
                            citizens
                          </p>
                        </div>
                        <ChevronRight size={16} />
                      </button>
                    );
                  })}
                </div>
                <div
                  className="faction-detail"
                  style={
                    {
                      "--faction": sim.factions[factionId].color,
                    } as React.CSSProperties
                  }
                >
                  <Orbit size={70} strokeWidth={0.8} />
                  <span className="micro-heading">SOVEREIGN CIVILIZATION</span>
                  <h2>{sim.factions[factionId].name}</h2>
                  <p>
                    {sim.factions[factionId].description} Every colony runs its
                    own supply chain, and each voyage takes generations.
                  </p>
                  <div className="faction-metrics">
                    <div>
                      <span>Controlled systems</span>
                      <b>
                        {sim.stars.filter((s) => s.owner === factionId).length}
                      </b>
                    </div>
                    <div>
                      <span>Active vessels</span>
                      <b>
                        {sim.ships.filter((s) => s.owner === factionId).length}
                      </b>
                    </div>
                    <div>
                      <span>Population</span>
                      <b>
                        {formatPopulation(
                          sim.stars
                            .filter((s) => s.owner === factionId)
                            .reduce((n, s) => n + s.population, 0),
                        )}
                      </b>
                    </div>
                  </div>
                  <div className="micro-heading">INHABITED SYSTEMS</div>
                  <div className="owned-systems">
                    {sim.stars
                      .filter((s) => s.owner === factionId)
                      .map((s) => (
                        <button
                          key={s.id}
                          onClick={() => {
                            chooseStar(s.id);
                            setView("Galaxy");
                          }}
                        >
                          <span
                            className="colored-dot"
                            style={{
                              background: sim.factions[factionId].color,
                            }}
                          />
                          {s.name}
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                  </div>
                  <div className="quiet-note">
                    <Radio size={15} />
                    Autonomous expansion and territorial conflict are active.
                  </div>
                </div>
              </div>
            </div>
          )}
          {view === "Logistics" && (
            <div className="content-view logistics-view">
              <div className="view-title">
                <div>
                  <span className="micro-heading">
                    NOTHING MOVES WITHOUT A CARRIER
                  </span>
                  <h1>Interstellar logistics</h1>
                  <p>
                    Every tonne has an origin, a destination, and a long way to
                    go.
                  </p>
                </div>
                <button
                  className="primary-button"
                  onClick={() => openDispatch()}
                >
                  <Plus size={15} />
                  Dispatch vessel
                </button>
              </div>
              <div className="logistics-summary">
                <div>
                  <Rocket size={20} />
                  <span>
                    In transit<b>{sim.ships.length} vessels</b>
                  </span>
                </div>
                <div>
                  <Package size={20} />
                  <span>
                    Physical cargo<b>{formatTonnes(stats.inTransit)} kt</b>
                  </span>
                </div>
                <div>
                  <Orbit size={20} />
                  <span>
                    Terran propulsion
                    <b>{shipSpeed(sim).toFixed(3).replace(/0$/, "")} c</b>
                  </span>
                </div>
                <div>
                  <Truck size={20} />
                  <span>
                    Local carriers
                    <b>
                      {sim.stars.reduce((n, s) => n + s.haulers.length, 0)}{" "}
                      haulers
                    </b>
                  </span>
                </div>
              </div>
              <div className="table-toolbar">
                <h3>
                  Active crossings <span>{sim.ships.length}</span>
                </h3>
                <select
                  aria-label="Filter vessels"
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                >
                  {[
                    "All vessels",
                    "Freighters",
                    "Colony ships",
                    "Warships",
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </div>
              <div className="table-scroll">
                <table className="fleet-table">
                  <thead>
                    <tr>
                      <th>VESSEL / CIVILIZATION</th>
                      <th>ROUTE</th>
                      <th>CARGO</th>
                      <th>CROSSING</th>
                      <th>ARRIVAL IN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sim.ships
                      .filter(
                        (s) =>
                          logFilter === "All vessels" ||
                          s.kind ===
                            (logFilter === "Freighters"
                              ? "freighter"
                              : logFilter === "Colony ships"
                                ? "colony"
                                : "warship"),
                      )
                      .map((s) => (
                        <tr key={s.id}>
                          <td>
                            <button
                              className="vessel-name"
                              title={`Track ${s.name} on the map`}
                              onClick={() =>
                                follow(
                                  {
                                    kind: "ship",
                                    id: s.id,
                                    label: s.name,
                                    x: 0,
                                    y: 0,
                                    r: 0,
                                  },
                                  s.origin,
                                )
                              }
                            >
                              <Rocket
                                size={15}
                                style={{ color: sim.factions[s.owner]?.color }}
                              />
                              <span>
                                <b>{s.name}</b>
                                <small>
                                  {sim.factions[s.owner]?.name} · {s.kind}
                                </small>
                              </span>
                            </button>
                          </td>
                          <td>
                            <button
                              className="text-button"
                              onClick={() => {
                                chooseStar(s.origin);
                                setView("Galaxy");
                              }}
                            >
                              {sim.stars.find((x) => x.id === s.origin)?.name}
                            </button>
                            <ArrowRight size={12} />
                            <button
                              className="text-button"
                              onClick={() => {
                                chooseStar(s.destination);
                                setView("Galaxy");
                              }}
                            >
                              {
                                sim.stars.find((x) => x.id === s.destination)
                                  ?.name
                              }
                            </button>
                          </td>
                          <td>
                            {formatTonnes(
                              Object.values(s.cargo).reduce((a, b) => a + b, 0),
                            )}{" "}
                            kt
                          </td>
                          <td>
                            <div className="journey-progress">
                              <i style={{ width: `${s.progress * 100}%` }} />
                            </div>
                            <small>{(s.progress * 100).toFixed(1)}%</small>
                          </td>
                          <td className="mono">
                            {yearsLabel((1 - s.progress) * s.totalYears)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                {sim.ships.length === 0 && (
                  <div className="empty-state">
                    <Rocket size={30} />
                    <h3>The void is quiet.</h3>
                    <p>
                      Dispatch a vessel or let civilization build its next
                      crossing.
                    </p>
                  </div>
                )}
              </div>
              <div className="logistics-principle">
                <Box size={18} />
                <div>
                  <b>Resources never teleport.</b>
                  <p>
                    Mine → local hauler → refinery → local hauler → orbital port
                    → interstellar vessel. A ship’s cargo leaves the origin’s
                    inventory at launch and reaches its destination only on
                    arrival.
                  </p>
                </div>
              </div>
            </div>
          )}
          {view === "Research" && (
            <div className="content-view research-view">
              <div className="view-title">
                <div>
                  <span className="micro-heading">
                    A FUTURE THAT MUST BE EARNED
                  </span>
                  <h1>The long ascent</h1>
                  <p>
                    Rare materials. Generations of research. A little less
                    distance.
                  </p>
                </div>
                <span className="view-count">
                  {sim.research.completed.length} / {sim.techs.length}{" "}
                  DISCOVERIES
                </span>
              </div>
              <div className="research-layout">
                <div className="tech-tree">
                  {[1, 2, 3, 4].map((tier) => (
                    <div className="tech-tier" key={tier}>
                      <div className="tier-title">
                        <span>0{tier}</span>
                        {
                          [
                            "FOUNDATIONS",
                            "INDUSTRIAL AGE",
                            "STELLAR AGE",
                            "DEEP FUTURE",
                          ][tier - 1]
                        }
                      </div>
                      {sim.techs
                        .filter((t) => t.tier === tier)
                        .map((t) => {
                          const done = sim.research.completed.includes(t.id);
                          const active = sim.research.active === t.id;
                          const unlocked = t.prerequisites.every((p) =>
                            sim.research.completed.includes(p),
                          );
                          return (
                            <button
                              key={t.id}
                              onClick={() => setTechId(t.id)}
                              className={
                                "tech-node " +
                                (tech.id === t.id ? "selected " : "") +
                                (done
                                  ? "complete"
                                  : active
                                    ? "researching"
                                    : !unlocked
                                      ? "locked"
                                      : "available")
                              }
                            >
                              <div className="tech-node-top">
                                {done ? (
                                  <Check size={16} />
                                ) : !unlocked ? (
                                  <LockKeyhole size={15} />
                                ) : t.category === "Propulsion" ? (
                                  <Rocket size={17} />
                                ) : t.category === "Industry" ? (
                                  <Box size={17} />
                                ) : t.category === "Warfare" ? (
                                  <Shield size={17} />
                                ) : (
                                  <Atom size={17} />
                                )}
                                <span>{t.category}</span>
                                {active && <i />}
                              </div>
                              <b>{t.name}</b>
                              <small>
                                {done
                                  ? "DISCOVERED"
                                  : active
                                    ? "RESEARCH IN PROGRESS"
                                    : `${t.duration} YEARS`}
                              </small>
                              {active && (
                                <div className="node-progress">
                                  <i
                                    style={{
                                      width: `${sim.research.progress * 100}%`,
                                    }}
                                  />
                                </div>
                              )}
                            </button>
                          );
                        })}
                    </div>
                  ))}
                </div>
                <aside className="tech-detail">
                  <div className="tech-art">
                    <Atom size={66} strokeWidth={0.7} />
                  </div>
                  <span className="micro-heading">
                    {tech.category.toUpperCase()} · TIER {tech.tier}
                  </span>
                  <h2>{tech.name}</h2>
                  <p>{tech.description}</p>
                  <div className="detail-rule" />
                  <div className="micro-heading">RESEARCH REQUIREMENTS</div>
                  <div className="research-cost">
                    {Object.entries(tech.cost)
                      .filter(([, n]) => n > 0)
                      .map(([r, n]) => {
                        const Icon =
                          resourceIcon[r as keyof typeof resourceIcon];
                        return (
                          <div key={r}>
                            <Icon size={14} />
                            <span>
                              {resourceLabels[r as keyof typeof resourceLabels]}
                            </span>
                            <b>
                              {formatTonnes(n)}
                              {r === "science" ? " RP" : " kt"}
                            </b>
                          </div>
                        );
                      })}
                    <div>
                      <Orbit size={14} />
                      <span>Research time</span>
                      <b>{tech.duration} yr</b>
                    </div>
                  </div>
                  {tech.prerequisites.length > 0 && (
                    <>
                      <div className="micro-heading">PREREQUISITES</div>
                      <div className="prerequisites">
                        {tech.prerequisites.map((id) => (
                          <div key={id}>
                            {sim.research.completed.includes(id) ? (
                              <Check size={13} />
                            ) : (
                              <LockKeyhole size={13} />
                            )}
                            <span>
                              {sim.techs.find((t) => t.id === id)?.name}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                  {sim.research.active === tech.id ? (
                    <div className="research-active">
                      <Activity size={15} />
                      <span>
                        Researching · {(sim.research.progress * 100).toFixed(1)}
                        %
                      </span>
                      <div className="journey-progress">
                        <i
                          style={{
                            width: `${Math.min(100, sim.research.progress * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  ) : (
                    <button
                      className="primary-button full-width"
                      disabled={sim.research.completed.includes(tech.id)}
                      onClick={() => {
                        const r = queueResearch(sim, tech.id);
                        notice(r.message);
                        force();
                      }}
                    >
                      {sim.research.completed.includes(tech.id) ? (
                        <Check size={15} />
                      ) : (
                        <FlaskConical size={15} />
                      )}{" "}
                      {sim.research.completed.includes(tech.id)
                        ? "Already discovered"
                        : "Begin research"}
                    </button>
                  )}
                  <div className="quiet-note">
                    <Truck size={14} />
                    Materials must physically reach a laboratory before research
                    can begin.
                  </div>
                </aside>
              </div>
            </div>
          )}
        </section>
        {view === "Galaxy" && (
          <AtlasInspector
            sim={atlas.sim}
            star={atlas.star}
            paused={paused}
            nav={exploration}
            inspected={inspected}
            mobileOpen={mobileInspector}
            onClose={() => {
              setMobileInspector(false);
              setDossierOpen(false);
              if (broadChart) {
                setInspected(null);
                setFollowId(null);
              }
            }}
            onClear={() => {
              setInspected(null);
              setFollowId(null);
            }}
            followId={followId}
            onFollow={follow}
            onNavigate={navigate}
            onInspect={inspect}
            onDispatch={openDispatch}
            onOverview={() => setModal("system")}
          />
        )}
      </main>
      <FlightMonitor
        sim={atlas.sim}
        star={atlas.star}
        nav={
          view === "Galaxy" ? exploration : { ...exploration, level: "galaxy" }
        }
        paused={paused}
        onFleet={() => setView("Logistics")}
        onOpen={(id, t) => {
          setFollowId(null);
          setView("Galaxy");
          if (t.kind === "ship" && exploration.level === "galaxy")
            setSelectedId(id);
          setInspected(t);
          setMobileInspector(true);
        }}
      />
      <footer className="status-footer">
        <div>
          <span className={"status-dot " + (paused ? "paused" : "")} />
          {paused ? "Simulation paused" : "Simulation running"}
          <span className="footer-separator" />
          <Orbit size={12} />
          {sim.stars.filter((s) => s.owner >= 0).length} inhabited systems
          <span className="footer-separator" />
          <Users size={12} />
          {sim.factions.length} civilizations
          <span className="footer-separator" />
          <Box size={12} />
          <span className="physical-label">Physical logistics enabled</span>
        </div>
        <span className="footer-right">Seed {sim.seed}</span>
      </footer>
      {toast && (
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
      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              modal === "system"
                ? `${selected.name} system`
                : modal === "dispatch"
                  ? "Dispatch vessel"
                  : modal === "settings"
                    ? "Universe settings"
                    : "How to play"
            }
            className={"modal " + (modal === "system" ? "system-modal" : "")}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close icon-only"
              aria-label="Close dialog"
              onClick={() => setModal(null)}
            >
              <X size={19} />
            </button>
            {modal === "help" && (
              <>
                <span className="micro-heading">A FIELD GUIDE TO EPOCH</span>
                <h2>
                  You have all the time
                  <br />
                  in the universe.
                </h2>
                <p className="modal-lead">
                  Observe a galaxy that lives without you. Or give history a
                  gentle push.
                </p>
                <div className="guide-items">
                  <div>
                    <Orbit />
                    <span>
                      <b>Explore the living map</b>
                      <p>
                        Scroll or pinch from the galaxy through sectors and
                        stellar neighborhoods into a star system and down to a
                        world. Drag to pan. Double-click stars and planets, or
                        use the five scale buttons. Home returns to the galaxy.
                      </p>
                    </span>
                  </div>
                  <div>
                    <Truck />
                    <span>
                      <b>Follow the cargo</b>
                      <p>
                        Select a ship on the map or in Flight monitor. Choose
                        Track vessel to follow its flight, see the cargo on
                        board and watch its ETA. The receiving facility gets the
                        cargo when the carrier arrives.
                      </p>
                    </span>
                  </div>
                  <div>
                    <Rocket />
                    <span>
                      <b>Think in generations</b>
                      <p>
                        At 0.02 c, the nearest stars take centuries to reach.
                        Dispatch freighters, colony ships or warships. Use 100×
                        or 1,000× to watch history unfold.
                      </p>
                    </span>
                  </div>
                  <div>
                    <FlaskConical />
                    <span>
                      <b>Earn a different future</b>
                      <p>
                        Research demands physical materials at a laboratory and
                        decades of work. Unlock industry, propulsion and the
                        deep future.
                      </p>
                    </span>
                  </div>
                  <div>
                    <Sparkles />
                    <span>
                      <b>Play god, or just watch</b>
                      <p>
                        Use God tools to seed a civilization, enrich a world, or
                        trigger a supernova. Civilizations expand and battle
                        autonomously.
                      </p>
                    </span>
                  </div>
                </div>
                <div className="keyboard-hints">
                  <kbd>SPACE</kbd> pause <kbd>+ / −</kbd> zoom <kbd>ESC</kbd>{" "}
                  cancel
                </div>
                <button
                  className="primary-button full-width"
                  onClick={() => setModal(null)}
                >
                  Let the universe unfold <ArrowRight size={15} />
                </button>
                <a
                  className="imagery-credits"
                  href="/assets/worlds/CREDITS.txt"
                  target="_blank"
                  rel="noreferrer"
                >
                  Planetary imagery credits
                </a>
              </>
            )}
            {modal === "settings" && (
              <>
                <span className="micro-heading">UNIVERSE SETTINGS</span>
                <h2>Every beginning is different.</h2>
                <p className="modal-lead">
                  Your universe is saved automatically every 15 seconds on this
                  browser.
                </p>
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
                    <b>{formatPopulation(stats.population)}</b>
                  </div>
                  <button className="outline-button" onClick={save}>
                    <Save size={15} />
                    Save this moment
                  </button>
                </div>
                <div className="settings-block">
                  <h3>Generate a new galaxy</h3>
                  <p>
                    This replaces the current universe and its saved history.
                  </p>
                  <label htmlFor="seed-input">PROCEDURAL SEED</label>
                  <input
                    id="seed-input"
                    value={newSeed}
                    onChange={(e) => setNewSeed(e.target.value)}
                    type="number"
                  />
                  <button className="primary-button full-width" onClick={reset}>
                    <RotateCcw size={15} />
                    Begin a new epoch
                  </button>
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
                  Resources live in specific facilities. Local haulers carry
                  them through the production chain.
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
                      <p>
                        No settlement or infrastructure. Send a colony ship to
                        begin.
                      </p>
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
                <button
                  disabled={selected.owner < 0}
                  className="primary-button"
                  onClick={() => openDispatch(selected.id)}
                >
                  <Rocket size={15} />
                  Dispatch from {selected.name}
                  <ArrowRight size={15} />
                </button>
              </>
            )}
            {modal === "dispatch" && (
              <>
                <span className="micro-heading">
                  AN INVESTMENT IN THE DISTANT FUTURE
                </span>
                <h2>Cross the void.</h2>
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
                      {destinations.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ·{" "}
                          {s.owner >= 0
                            ? sim.factions[s.owner]?.name
                            : "Unclaimed"}
                        </option>
                      ))}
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
                <div className="crossing-estimate">
                  <Orbit size={24} strokeWidth={1} />
                  <div>
                    <span>BASELINE CROSSING ESTIMATE</span>
                    <b>
                      {(() => {
                        const a = sim.stars.find((s) => s.id === shipOrigin),
                          b = sim.stars.find((s) => s.id === shipDestination);
                        return a && b
                          ? `${lightYears(distanceLY(a, b))} · ${numberFormat.format(Math.ceil(travelYears(sim, a, b)))} years`
                          : "Select a destination";
                      })()}
                    </b>
                  </div>
                  <span>
                    {shipSpeed(
                      sim,
                      sim.stars.find((s) => s.id === shipOrigin)?.owner,
                    )
                      .toFixed(3)
                      .replace(/0$/, "")}{" "}
                    c<br />
                    <small>current propulsion</small>
                  </span>
                </div>
                <p className="dispatch-note">
                  Shipbuilding needs alloys and fuel at the port. Colonies need
                  food and settlers. Launch is blocked if local supplies are
                  insufficient.
                </p>
                <button className="primary-button full-width" onClick={launch}>
                  <Rocket size={16} />
                  Commit to the crossing <ArrowRight size={16} />
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
