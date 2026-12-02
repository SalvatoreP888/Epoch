import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  Atom,
  Box,
  Check,
  ChevronDown,
  Crosshair,
  FlaskConical,
  Fuel,
  Globe2,
  Layers3,
  Leaf,
  LockKeyhole,
  Orbit,
  Radio,
  Rocket,
  RotateCcw,
  Save,
  Settings2,
  Shield,
  Sparkles,
  Truck,
  Users,
  X,
  Zap,
} from "lucide-react";
import Galaxy from "./Galaxy";
import { lookupSurveySystem } from "./atlas/SurveyCatalog";
import { SectorLocator } from "./atlas/SectorLocator";
import { SURVEY_CAPACITY, PRIMARY_SYSTEM_COUNT } from "./galacticSpace";
import { presentAtlas } from "./atlas/presentation";
import AtlasInspector from "./atlas/AtlasInspector";
import { Header, TimeControls, type View } from "./observatory/Chrome";
import ObservationDeck from "./observatory/ObservationDeck";
import MapControls from "./observatory/MapControls";
import Chronicle from "./observatory/Chronicle";
import Civilizations from "./observatory/Civilizations";
import Fleets from "./observatory/Fleets";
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

const numberFormat = new Intl.NumberFormat("en-US");
function lightYears(value: number) {
  return value >= 1000
    ? `${numberFormat.format(Math.round(value))} ly`
    : `${value.toLocaleString("en-US", { maximumFractionDigits: value < 10 ? 2 : 1 })} ly`;
}

type Tool = "observe" | "seed" | "enrich" | "supernova";
type Modal = "help" | "settings" | "system" | "dispatch" | null;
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
  const [, render] = useState(0);
  const [view, setView] = useState<View>("Galaxy");
  const [selectedId, setSelectedId] = useState("sol");
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(10);
  const [sandbox, setSandbox] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<"political" | "logistics" | "resources">(
    "political",
  );
  const [inclination, setInclination] = useState(24);
  const [tool, setTool] = useState<Tool>("observe");
  const [toolsOpen, setToolsOpen] = useState(false);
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
  const [modal, setModal] = useState<Modal>(null);
  const [toast, setToast] = useState("");
  const [mobileInspector, setMobileInspector] = useState(false);
  const [techId, setTechId] = useState("");
  const [newSeed, setNewSeed] = useState(String(sim.seed));
  const [shipOrigin, setShipOrigin] = useState("sol");
  const [shipDestination, setShipDestination] = useState("");
  const [shipKind, setShipKind] = useState<"freighter" | "colony" | "warship">(
    "freighter",
  );
  const [factionId, setFactionId] = useState(0);
  const notice = (s: string) => {
    setToast(s);
  };
  const selected = sim.stars.find((s) => s.id === selectedId) || sim.stars[0];
  const atlas = presentAtlas(sim, selected);
  const stats = getStats(sim);
  const worlds = getWorlds(sim, selected);
  const selectedWorld = worlds[exploration.worldIndex] || worlds[0];
  const band = exploration.galaxyBand ?? "galaxy";
  const showDetail = exploration.level !== "galaxy" || !!inspected;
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
    setInspected(null);
    setMobileInspector(false);
    setToolsOpen(false);
    setTool("observe");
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
      if (e.key === "Escape") {
        setModal(null);
        setMobileInspector(false);
        setToolsOpen(false);
        setTool("observe");
        return;
      }
      if (
        modal ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.defaultPrevented ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,select,textarea,[contenteditable='true']"))
      )
        return;
      if (
        e.code === "Space" &&
        !(e.target instanceof HTMLElement && e.target.closest("button,a"))
      ) {
        e.preventDefault();
        setPaused((p) => !p);
      }
      if (e.key === "+" || e.key === "=")
        setZoomCommand((z) => ({ delta: 1, key: z.key + 1 }));
      if (e.key === "-") setZoomCommand((z) => ({ delta: -1, key: z.key + 1 }));
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, [modal]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!modal || !dialog) return;
    const trigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialog.querySelector<HTMLButtonElement>("button")?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const nodes = dialog.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input, select, a[href]",
      );
      const first = nodes[0],
        last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      }
      if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    dialog.addEventListener("keydown", trap);
    return () => {
      dialog.removeEventListener("keydown", trap);
      trigger?.focus();
    };
  }, [modal]);
  const force = () => render((n) => n + 1);
  const chooseStar = (id: string) => {
    setFollowId(null);
    if (!resolveStar(id)) return;
    setSelectedId(id);
    setInspected(null);
    setMobileInspector(false);
  };
  const godAction = (id: string) => {
    chooseStar(id);
    if (!sandbox || tool === "observe") return;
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

  const observeSystem = (id: string) => navigate("system", id);
  function switchView(next: View) {
    setFollowId(null);
    setMobileInspector(false);
    setToolsOpen(false);
    setTool("observe");
    setView(next);
  }

  return (
    <div className="observatory">
      <div className="obs-screen" inert={!!modal}>
        <Header
          view={view}
          sandbox={sandbox}
          onView={switchView}
          onSettings={() => setModal("settings")}
        />
        <main className="obs-workspace">
          {view === "Galaxy" && (
            <>
              <section className="obs-map" aria-label="Galaxy map">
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
                  navCommand={navCommand}
                  onExplore={onExplore}
                  onInspect={inspect}
                  selectedVesselId={inspected?.id || null}
                  followId={followId}
                  onStopFollow={() => setFollowId(null)}
                  tool={tool}
                  onIntervene={godAction}
                />
                <MapControls
                  sim={sim}
                  title={
                    exploration.level === "galaxy"
                      ? chartTitle
                      : exploration.level === "system"
                        ? selected.name + " system"
                        : selectedWorld?.name || selected.name
                  }
                  subtitle={
                    exploration.level === "galaxy"
                      ? band === "galaxy"
                        ? `${numberFormat.format(PRIMARY_SYSTEM_COUNT + SURVEY_CAPACITY)} systems · Seed ${String(sim.seed).padStart(3, "0")}`
                        : `${lightYears(exploration.spanLY ?? 0)} in view · ${centerRegion}`
                      : exploration.level === "system"
                        ? `${worlds.length} worlds · ${selected.regionName}`
                        : (selectedWorld?.type ?? "")
                  }
                  stop={currentStop}
                  layer={layer}
                  inclination={inclination}
                  onLayer={setLayer}
                  onInclination={setInclination}
                  onStop={(stop) =>
                    stop === "system" || stop === "world"
                      ? navigate(stop)
                      : navigate("galaxy", selectedId, undefined, stop)
                  }
                  onSystem={observeSystem}
                  onDeck={() => setMobileInspector(true)}
                  onZoom={(delta) =>
                    setZoomCommand((z) => ({ delta, key: z.key + 1 }))
                  }
                  onReset={() => navigate("galaxy")}
                />
                {exploration.level === "galaxy" && band !== "galaxy" && (
                  <SectorLocator
                    sim={sim}
                    nav={exploration}
                    onCenter={(point) =>
                      navigate("galaxy", selectedId, undefined, "sector", point)
                    }
                  />
                )}
                {sandbox && (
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
                )}
                {sandbox && tool !== "observe" && (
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
                {currentStop === "galaxy" && !followId && sim.events[0] && (
                  <button
                    className="obs-mobile-event"
                    onClick={() => switchView("Chronicle")}
                  >
                    <small>Chronicle · {sim.events[0].year.toFixed(1)}</small>
                    <span>{sim.events[0].message}</span>
                  </button>
                )}
              </section>
              {mobileInspector && (
                <button
                  className="obs-scrim"
                  aria-label="Dismiss panel"
                  onClick={() => setMobileInspector(false)}
                />
              )}
              {showDetail ? (
                <AtlasInspector
                  sim={atlas.sim}
                  star={atlas.star}
                  paused={paused}
                  nav={exploration}
                  inspected={inspected}
                  mobileOpen={mobileInspector}
                  onClose={() => setMobileInspector(false)}
                  onClear={() => {
                    setInspected(null);
                    setFollowId(null);
                  }}
                  followId={followId}
                  onFollow={follow}
                  onNavigate={navigate}
                  onInspect={inspect}
                  onDispatch={sandbox ? openDispatch : undefined}
                  onOverview={() => setModal("system")}
                />
              ) : (
                <ObservationDeck
                  sim={sim}
                  star={selected}
                  paused={paused}
                  open={mobileInspector}
                  onClose={() => setMobileInspector(false)}
                  onSystem={observeSystem}
                  onFaction={(id) => {
                    setFactionId(id);
                    switchView("Civilizations");
                  }}
                  onChronicle={() => switchView("Chronicle")}
                />
              )}
            </>
          )}
          {view === "Civilizations" && (
            <Civilizations
              sim={sim}
              selectedId={factionId}
              onSelect={setFactionId}
              onLocate={observeSystem}
            />
          )}
          {view === "Chronicle" && (
            <Chronicle sim={sim} onLocate={observeSystem} />
          )}
          {view === "Logistics" && (
            <Fleets
              sim={sim}
              onLocate={observeSystem}
              onDispatch={sandbox ? () => openDispatch() : undefined}
              onTrack={(ship) =>
                follow(
                  {
                    kind: "ship",
                    id: ship.id,
                    label: ship.name,
                    x: 0,
                    y: 0,
                    r: 0,
                  },
                  ship.origin,
                )
              }
            />
          )}
          {sandbox && view === "Research" && (
            <div className="content-view research-view">
              <div className="view-title">
                <div>
                  <h1>Research</h1>
                  <p>Technologies available to the Terran institute at Sol.</p>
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
        </main>
        <TimeControls
          year={sim.year}
          paused={paused}
          speed={speed}
          onPause={() => setPaused((p) => !p)}
          onSpeed={setSpeed}
          onSave={save}
          onHelp={() => setModal("help")}
        />
      </div>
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
            ref={dialogRef}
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
                <h2>Field guide</h2>
                <div className="guide-items">
                  <div>
                    <Orbit />
                    <span>
                      <b>Explore the atlas</b>
                      <p>
                        Drag to pan, scroll or pinch to zoom. Select a star to
                        observe it. Double-click to approach, or use the five
                        map scales to move from the galaxy to a world.
                      </p>
                    </span>
                  </div>
                  <div>
                    <Users />
                    <span>
                      <b>Watch a civilization</b>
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
                      <p>
                        Open Fleets and choose Track to travel with a ship.
                        Panning or zooming releases the camera.
                      </p>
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
                        Observer mode lets civilizations act on their own.
                        Enable sandbox controls in Settings to dispatch vessels,
                        fund research or intervene.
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
                  Return to observatory <ArrowRight size={15} />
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
                        if (!e.target.checked && view === "Research")
                          switchView("Galaxy");
                      }}
                    />
                    Enable sandbox controls
                  </label>
                  <p>
                    Allow fleet dispatch, research and direct interventions for
                    this session.
                  </p>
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
                        No settlement or infrastructure has been established.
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
