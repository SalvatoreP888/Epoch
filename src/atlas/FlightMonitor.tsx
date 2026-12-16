import {
  Activity,
  ArrowRight,
  ChevronRight,
  Navigation2,
  Radio,
} from "lucide-react";
import { useState } from "react";
import type { Simulation, Star } from "../sim";
import { getWorlds, shipActiveLeg } from "../worlds";
import { eta } from "../observatory/time";
import { VesselMark } from "./FlightProfile";
import type { AtlasNavigation, AtlasTarget } from "./types";
export default function FlightMonitor({
  sim,
  star,
  nav,
  paused,
  onOpen,
  onFleet,
}: {
  sim: Simulation;
  star: Star;
  nav: AtlasNavigation;
  paused: boolean;
  onOpen: (id: string, t: AtlasTarget) => void;
  onFleet: () => void;
}) {
  const [mode, setMode] = useState<"traffic" | "events">("traffic");
  const worlds = getWorlds(sim, star);
  const local =
    nav.level === "galaxy"
      ? []
      : star.haulers
          .filter(
            (h) =>
              nav.level !== "world" ||
              h.originWorld === nav.worldIndex ||
              h.destinationWorld === nav.worldIndex,
          )
          .map((h) => ({
            id: h.id,
            kind: "hauler" as const,
            title: h.name,
            from: worlds[h.originWorld]?.name,
            to: worlds[h.destinationWorld]?.name,
            origin: star.id,
            progress: h.progress,
            duration: h.totalYears,
            color: sim.factions[star.owner]?.color || "#8bc5b1",
            tag: h.mode,
          }));
  const ships = sim.ships
    .filter(
      (s) =>
        nav.level === "galaxy" ||
        s.origin === star.id ||
        s.destination === star.id ||
        (Array.isArray(s.route?.hops) &&
          s.route.hops.some(
            (hop) => hop.from === star.id || hop.to === star.id,
          )),
    )
    .map((s) => ({
      id: s.id,
      kind: "ship" as const,
      title: s.name,
      from: sim.stars.find((a) => a.id === s.origin)?.name,
      to: sim.stars.find((a) => a.id === s.destination)?.name,
      origin: shipActiveLeg(s, s.progress).from || s.origin,
      progress: s.progress,
      duration: s.totalYears,
      color: sim.factions[s.owner]?.color || "#d4a472",
      tag: s.kind,
    }));
  const filtered = [...local, ...ships].slice(0, 3);
  return (
    <section className="flight-monitor" data-paused={paused}>
      <header>
        <div className="monitor-tabs">
          <button
            aria-pressed={mode === "traffic"}
            className={mode === "traffic" ? "active" : ""}
            onClick={() => setMode("traffic")}
          >
            <Navigation2 size={13} />
            Flight monitor
          </button>
          <button
            aria-pressed={mode === "events"}
            className={mode === "events" ? "active" : ""}
            onClick={() => setMode("events")}
          >
            <Activity size={13} />
            Chronicle
          </button>
        </div>
        <div className="monitor-status">
          <i />
          {paused ? "Paused" : "Live telemetry"}
        </div>
        <button className="monitor-fleet" onClick={onFleet}>
          Fleet overview <ChevronRight size={13} />
        </button>
      </header>
      {mode === "traffic" ? (
        <div className="monitor-cards" key="traffic">
          {filtered.map((s) => (
            <button
              className="monitor-card"
              key={s.id}
              onClick={() =>
                onOpen(s.origin, {
                  kind: s.kind,
                  id: s.id,
                  label: s.title,
                  x: 0,
                  y: 0,
                  r: 0,
                })
              }
              style={{ "--signal": s.color } as React.CSSProperties}
            >
              <div className="monitor-icon">
                <VesselMark kind={s.tag} size={26} />
              </div>
              <div className="monitor-info">
                <div>
                  <b>{s.title}</b>
                  <small>{s.tag}</small>
                </div>
                <span>
                  {s.from}
                  <ArrowRight size={10} />
                  {s.to}
                </span>
                <div className="monitor-track">
                  <i style={{ transform: `scaleX(${s.progress})` }} />
                </div>
              </div>
              <span className="monitor-eta">
                <small>ETA</small>
                {eta((1 - s.progress) * s.duration)}
              </span>
            </button>
          ))}
          {!filtered.length && (
            <p className="atlas-empty">No active crossings in this view.</p>
          )}
        </div>
      ) : (
        <div className="monitor-cards event-feed" key="chronicle">
          {sim.events.slice(0, 3).map((e) => (
            <article key={e.id}>
              <Radio size={16} />
              <div>
                <small>
                  Year {Math.floor(e.year)} · {e.type}
                </small>
                <p>{e.message}</p>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
