import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { EventType, SimEvent, Simulation } from "../sim";

const types: Record<EventType, string> = {
  logistics: "Fleet movements",
  colony: "Colonization",
  conflict: "Conflict",
  research: "Research",
  god: "Interventions",
  system: "Galactic history",
};

export function EventTimeline({
  events,
  onLocate,
  compact = false,
}: {
  events: SimEvent[];
  onLocate: (starId: string) => void;
  compact?: boolean;
}) {
  return (
    <ol className={"obs-timeline" + (compact ? " compact" : "")}>
      {events.map((event) => {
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
            {event.starId ? (
              <button
                onClick={() => onLocate(event.starId!)}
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
          </li>
        );
      })}
    </ol>
  );
}

export default function Chronicle({
  sim,
  onLocate,
}: {
  sim: Simulation;
  onLocate: (starId: string) => void;
}) {
  const [filter, setFilter] = useState<EventType | "all">("all");
  const events =
    filter === "all"
      ? sim.events
      : sim.events.filter((event) => event.type === filter);
  const years = new Map<number, SimEvent[]>();
  for (const event of events) {
    const year = Math.floor(event.year);
    const group = years.get(year) ?? [];
    group.push(event);
    years.set(year, group);
  }
  const groups = [...years].sort(([a], [b]) => b - a);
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
        <div className="obs-chronicle-years">
          {groups.map(([year, entries]) => (
            <section
              className="obs-year-group"
              key={year}
              aria-label={"Year " + year}
            >
              <h2>{year}</h2>
              <EventTimeline events={entries} onLocate={onLocate} />
            </section>
          ))}
        </div>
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
