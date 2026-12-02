import type { CSSProperties } from "react";
import {
  Aperture,
  ArrowUpRight,
  ChevronsUp,
  ChevronRight,
  Globe2,
  Leaf,
  Telescope,
} from "lucide-react";
import { formatPopulation } from "../persistence";
import type { Faction, Simulation } from "../sim";

const crests = [Globe2, ChevronsUp, Aperture, Leaf];

function FactionCrest({ faction }: { faction: Faction }) {
  const Mark = crests[faction.id] ?? Globe2;
  return (
    <span
      className="obs-crest"
      style={{ "--faction": faction.color } as CSSProperties}
      aria-hidden="true"
    >
      <Mark strokeWidth={1.35} />
    </span>
  );
}

export function FactionList({
  sim,
  onSelect,
  selectedId,
}: {
  sim: Simulation;
  onSelect: (id: number) => void;
  selectedId?: number;
}) {
  const counts = new Map<number, number>();
  for (const star of sim.stars) {
    if (!star.destroyed && star.owner >= 0)
      counts.set(star.owner, (counts.get(star.owner) ?? 0) + 1);
  }
  return (
    <div className="obs-roster">
      {sim.factions.map((faction) => {
        const count = counts.get(faction.id) ?? 0;
        return (
          <button
            key={faction.id}
            onClick={() => onSelect(faction.id)}
            aria-pressed={
              selectedId === undefined ? undefined : selectedId === faction.id
            }
          >
            <FactionCrest faction={faction} />
            <span>
              <b>{faction.name}</b>
              <small>
                {count} {count === 1 ? "system" : "systems"}
              </small>
            </span>
            <ChevronRight size={15} />
          </button>
        );
      })}
    </div>
  );
}

export default function Civilizations({
  sim,
  selectedId,
  onSelect,
  onLocate,
}: {
  sim: Simulation;
  selectedId: number;
  onSelect: (id: number) => void;
  onLocate: (starId: string) => void;
}) {
  const faction =
    sim.factions.find((f) => f.id === selectedId) ?? sim.factions[0];
  const systems = sim.stars.filter(
    (star) => star.owner === faction.id && !star.destroyed,
  );
  const home = sim.stars.find((star) => star.id === faction.home);
  return (
    <section className="obs-records">
      <div className="obs-page-heading">
        <div>
          <h1>Civilizations</h1>
          <p>{sim.factions.length} civilizations under observation</p>
        </div>
      </div>
      <div className="obs-directory">
        <FactionList sim={sim} selectedId={faction.id} onSelect={onSelect} />
        <article
          className="obs-profile"
          style={{ "--faction": faction.color } as CSSProperties}
        >
          <div className="obs-profile-lead">
            <div className="obs-profile-title">
              <FactionCrest faction={faction} />
              <div>
                <p>{faction.disposition}</p>
                <h2>{faction.name}</h2>
              </div>
            </div>
            {home && (
              <button
                className="obs-action obs-primary-action"
                onClick={() => onLocate(home.id)}
              >
                <Telescope size={16} aria-hidden="true" /> View {home.name}{" "}
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="obs-profile-description">{faction.description}</p>
          <dl className="obs-facts">
            <div>
              <dt>Inhabited systems</dt>
              <dd>{systems.length}</dd>
            </div>
            <div>
              <dt>Active vessels</dt>
              <dd>
                {sim.ships.filter((ship) => ship.owner === faction.id).length}
              </dd>
            </div>
            <div>
              <dt>Population</dt>
              <dd>
                {formatPopulation(
                  systems.reduce((n, star) => n + star.population, 0),
                )}
              </dd>
            </div>
          </dl>
          <h3>Inhabited systems</h3>
          <div className="obs-systems">
            {systems.length ? (
              systems.map((star) => (
                <button onClick={() => onLocate(star.id)} key={star.id}>
                  {star.name}
                  <ArrowUpRight size={13} />
                </button>
              ))
            ) : (
              <p className="obs-empty">No inhabited systems.</p>
            )}
          </div>
        </article>
      </div>
    </section>
  );
}
