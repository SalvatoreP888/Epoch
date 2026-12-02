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
                <ArrowUpRight size={13} aria-hidden="true" />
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
  return (
    <section className="obs-records obs-chronicle">
      <div className="obs-page-heading">
        <div>
          <h1>Chronicle</h1>
          <p>Recorded events in seed {sim.seed}, newest first.</p>
        </div>
        <label>
          Event type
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
        <EventTimeline events={events} onLocate={onLocate} />
      ) : (
        <p className="obs-empty">
          No{" "}
          {filter === "all"
            ? "events"
            : types[filter].toLowerCase() + " events"}{" "}
          recorded yet.
        </p>
      )}
    </section>
  );
}
