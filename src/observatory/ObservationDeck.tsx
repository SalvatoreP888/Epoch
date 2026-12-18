import { ArrowUpRight, Telescope, X } from "lucide-react";
import StellarPortrait from "../atlas/StellarPortrait";
import type { Simulation, Star } from "../sim";
import { FactionList } from "./Civilizations";
import { EventTimeline } from "./Chronicle";
import { assetUrl } from "../assetUrl";

export default function ObservationDeck({
  sim,
  star,
  paused,
  onClose,
  onSystem,
  onFaction,
  onChronicle,
}: {
  sim: Simulation;
  star: Star;
  paused: boolean;
  onClose: () => void;
  onSystem: (id: string) => void;
  onFaction: (id: number) => void;
  onChronicle: () => void;
}) {
  const latestDiplomacy = sim.relations.reduce<
    Simulation["events"][number] | undefined
  >(
    (latest, relation) =>
      (relation.latest?.id ?? -1) > (latest?.id ?? -1)
        ? relation.latest
        : latest,
    undefined,
  );
  return (
    <aside className="obs-deck" aria-label="Observation deck">
      <div className="obs-deck-title">
        <h2>Observation deck</h2>
        <button
          className="obs-panel-close"
          data-dialog-close
          onClick={onClose}
          aria-label="Close observation deck"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="obs-star-portrait">
        {star.id === "sol" && !star.destroyed ? (
          <img src={assetUrl("assets/solar-dawn.webp")} alt="" />
        ) : (
          <StellarPortrait star={star} seed={sim.seed} paused={paused} />
        )}
        <div>
          <small>Selected system</small>
          <h3>{star.name}</h3>
        </div>
      </div>
      <button
        className="obs-action obs-inspect"
        onClick={() => onSystem(star.id)}
      >
        <Telescope size={18} /> Inspect system
      </button>
      {latestDiplomacy && (
        <section className="obs-deck-section">
          <h3>Diplomacy</h3>
          <EventTimeline
            events={[latestDiplomacy]}
            onLocate={onSystem}
            compact
          />
        </section>
      )}
      <section className="obs-deck-section">
        <h3>{sim.galaxy === "chain" ? "Powers" : "Civilizations"}</h3>
        <FactionList sim={sim} onSelect={onFaction} />
      </section>
      <section className="obs-deck-section">
        <h3>
          <button onClick={onChronicle}>
            Chronicle <ArrowUpRight size={16} />
          </button>
        </h3>
        <EventTimeline
          events={sim.events
            .filter((event) => event.id !== latestDiplomacy?.id)
            .slice(0, 2)}
          onLocate={onSystem}
          compact
        />
      </section>
    </aside>
  );
}
