import { useState, type ReactNode } from "react";
import { ArrowUpRight, Crosshair } from "lucide-react";
import type { EventType, Ship, SimEvent, Simulation } from "../sim";

/** Mirrors the four eras in src/crisis.ts so years group into readable chapters. */
const CHAPTERS = [
  {
    from: 0,
    name: "Age of Sail",
    blurb: "The first voyages between the stars.",
  },
  {
    from: 2600,
    name: "Age of Iron",
    blurb: "Industry and steel decide the fate of worlds.",
  },
  {
    from: 3200,
    name: "Age of Fire",
    blurb: "War becomes the natural state of the galaxy.",
  },
  {
    from: 4200,
    name: "Age of Ashes",
    blurb: "Only the war machines remain.",
  },
] as const;

function chapterIndexForYear(year: number): number {
  let index = 0;
  for (let i = 1; i < CHAPTERS.length; i++) {
    if (year >= CHAPTERS[i].from) index = i;
  }
  return index;
}

const types: Record<EventType, string> = {
  logistics: "Fleet movements",
  diplomacy: "Diplomacy",
  colony: "Colonization",
  founding: "Civilization origins",
  conflict: "Conflict",
  research: "Research",
  god: "Interventions",
  system: "Galactic history",
  leader: "Leaders",
  event: "Events",
  crisis: "Crisis",
};

export function EventTimeline({
  events,
  onLocate,
  onTrack,
  activeShips,
  compact = false,
}: {
  events: SimEvent[];
  onLocate: (starId: string) => void;
  onTrack?: (ship: Ship) => void;
  activeShips?: Map<string, Ship>;
  compact?: boolean;
}) {
  return (
    <ol className={"obs-timeline" + (compact ? " compact" : "")}>
      {events.map((event) => {
        const ship = event.diplomacy?.shipId
          ? activeShips?.get(event.diplomacy.shipId)
          : undefined;
        const starId = event.starId;
        const content = (
          <>
            <span className="obs-event-date">
              Year {event.year.toFixed(1)}
              {!compact && <em>{types[event.type]}</em>}
            </span>
            <span className="obs-event-message">{event.message}</span>
          </>
        );
        return (
          <li key={event.id} data-kind={event.type}>
            {starId ? (
              <button
                onClick={() => onLocate(starId)}
                title="View event location"
              >
                {content}
                {compact ? (
                  <ArrowUpRight size={13} aria-hidden="true" />
                ) : (
                  <span className="obs-event-location">
                    View system <ArrowUpRight size={14} aria-hidden="true" />
                  </span>
                )}
              </button>
            ) : (
              <div>{content}</div>
            )}
            {ship && onTrack && (
              <button
                className="obs-event-ship obs-track"
                onClick={() => onTrack(ship)}
              >
                <Crosshair size={15} aria-hidden="true" /> Track {ship.name}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function Chronicle({
  sim,
  onLocate,
  onTrack,
}: {
  sim: Simulation;
  onLocate: (starId: string) => void;
  onTrack: (ship: Ship) => void;
}) {
  const [filter, setFilter] = useState<EventType | "all">("all");
  let events =
    filter === "all"
      ? sim.events
      : sim.events.filter((event) => event.type === filter);
  const activeShips = new Map(sim.ships.map((ship) => [ship.id, ship]));
  if (filter === "all" || filter === "founding" || filter === "colony" || filter === "god" || filter === "diplomacy") {
    const developments = new Map(events.map((event) => [event.id, event]));
    if (filter === "all" || filter === "founding" || filter === "god") {
      for (const { founding } of sim.factions)
        if (founding && (filter !== "god" || founding.event.type === "god"))
          developments.set(founding.event.id, founding.event);
    }
    if (filter === "all" || filter === "colony") {
      for (const { settlement } of sim.stars)
        if (settlement) developments.set(settlement.event.id, settlement.event);
    }
    if (filter === "diplomacy") {
      for (const { lastChange, latest } of sim.relations) {
        if (lastChange) developments.set(lastChange.id, lastChange);
        if (latest) developments.set(latest.id, latest);
      }
    }
    events = [...developments.values()].sort((a, b) => b.id - a.id);
  }
  const years = new Map<number, SimEvent[]>();
  for (const event of events) {
    const year = Math.floor(event.year);
    const group = years.get(year) ?? [];
    group.push(event);
    years.set(year, group);
  }
  const groups = [...years].sort(([a], [b]) => b - a);
  const currentChapter = chapterIndexForYear(sim.year);
  const groupedNodes: ReactNode[] = [];
  let lastChapter = -1;
  for (const [year, entries] of groups) {
    const chapterIndex = chapterIndexForYear(year);
    if (chapterIndex !== lastChapter) {
      lastChapter = chapterIndex;
      const chapter = CHAPTERS[chapterIndex];
      groupedNodes.push(
        <div
          className="obs-chapter-heading"
          key={"chapter-" + chapterIndex}
        >
          <span>
            Chapter {chapterIndex + 1}
            {chapterIndex === currentChapter ? " · current" : ""}
          </span>
          <h3>{chapter.name}</h3>
          <p>{chapter.blurb}</p>
        </div>,
      );
    }
    groupedNodes.push(
      <section
        className="obs-year-group"
        key={year}
        aria-label={"Year " + year}
      >
        <h2>{year}</h2>
        <EventTimeline
          events={entries}
          onLocate={onLocate}
          onTrack={onTrack}
          activeShips={activeShips}
        />
      </section>,
    );
  }
  return (
    <section className="obs-records obs-chronicle">
      <div className="obs-page-heading">
        <div>
          <h1>Chronicle</h1>
          <p>Recorded events in seed {sim.seed}, newest first.</p>
        </div>
        <label className="obs-field">
          <span>Event type</span>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as EventType | "all")}
          >
            <option value="all">All events</option>
            {Object.entries(types).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {events.length ? (
        <div className="obs-chronicle-years">{groupedNodes}</div>
      ) : (
        <div>
          <p className="obs-empty" role="status">
            No {filter === "all" ? "events" : types[filter].toLowerCase()}{" "}
            recorded yet.
          </p>
          {filter !== "all" && (
            <button
              className="obs-quiet-button"
              onClick={() => setFilter("all")}
            >
              Clear filter
            </button>
          )}
        </div>
      )}
    </section>
  );
}
