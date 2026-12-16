import { useRef, useState, type CSSProperties } from "react";
import {
  BookMarked,
  Compass,
  Crown,
  Swords,
  Trophy,
  Users,
} from "lucide-react";
import type { Simulation } from "../sim";
import { eraOf } from "../crisis";
import AlmanacEmpires from "./AlmanacEmpires";
import AlmanacWars from "./AlmanacWars";
import AlmanacMysteries from "./AlmanacMysteries";
import AlmanacRecords from "./AlmanacRecords";

type TabId = "empires" | "wars" | "mysteries" | "records";

const TABS = [
  { id: "empires", label: "Empires", icon: Users },
  { id: "wars", label: "Wars & Battles", icon: Swords },
  { id: "mysteries", label: "Mysteries", icon: Compass },
  { id: "records", label: "Records", icon: Trophy },
] as const satisfies readonly {
  id: TabId;
  label: string;
  icon: typeof Users;
}[];

/**
 * The Almanac: a living history of the galaxy. Getters for the active tab
 * only are evaluated while this view is mounted (App renders it only when
 * "Almanac" is the active view), so hidden tabs cost nothing per tick.
 */
export default function Almanac({
  sim,
  onLocateStar,
  championId,
  onChampion,
  onOpenWarBoard,
  initialFactionId,
}: {
  sim: Simulation;
  onLocateStar: (starId: string) => void;
  championId: number | null;
  onChampion: (id: number | null) => void;
  onOpenWarBoard?: () => void;
  initialFactionId?: number;
}) {
  const [tab, setTab] = useState<TabId>("empires");
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const era = eraOf(sim);
  const champion =
    championId !== null
      ? (sim.factions.find((faction) => faction.id === championId) ?? null)
      : null;
  const championAlive = champion
    ? sim.stars.some((star) => !star.destroyed && star.owner === champion.id) ||
      sim.ships.some((ship) => ship.owner === champion.id)
    : false;

  const moveTab = (direction: 1 | -1) => {
    const index = TABS.findIndex((entry) => entry.id === tab);
    const next = TABS[(index + direction + TABS.length) % TABS.length];
    setTab(next.id);
    tabRefs.current[next.id]?.focus();
  };

  return (
    <section className="obs-records obs-almanac" aria-labelledby="almanac-title">
      <header className="obs-almanac-hero">
        <div className="obs-almanac-hero-copy">
          <span className="obs-almanac-eyebrow">
            <BookMarked size={14} aria-hidden="true" /> The living record
          </span>
          <h1 id="almanac-title">Almanac</h1>
          <p className="obs-almanac-era">
            <b>{era.name}</b>
            <span>{era.blurb}</span>
          </p>
          <p className="obs-almanac-lede">
            Every war, ruler and discovery leaves a mark here.
          </p>
        </div>
        <div className="obs-almanac-meta">
          <div className="obs-almanac-meta-card">
            <small>Current year</small>
            <b>{Math.floor(sim.year)}</b>
          </div>
          <div
            className="obs-almanac-meta-card obs-almanac-champion-card"
            data-set={champion ? "true" : undefined}
            style={
              champion
                ? ({ "--faction": champion.color } as CSSProperties)
                : undefined
            }
          >
            <small>
              <Crown size={12} aria-hidden="true" /> Your champion
            </small>
            {champion ? (
              <>
                <b>
                  <i
                    aria-hidden="true"
                    style={{ "--faction": champion.color } as CSSProperties}
                  />
                  {champion.name}
                </b>
                {!championAlive && (
                  <span className="obs-almanac-champion-fallen">
                    Fallen · no longer ranked
                  </span>
                )}
              </>
            ) : (
              <span>Pick an empire in Empires</span>
            )}
          </div>
        </div>
      </header>

      <div className="obs-almanac-tabs" role="tablist" aria-label="Almanac sections">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            ref={(node) => {
              tabRefs.current[id] = node;
            }}
            type="button"
            role="tab"
            id={`almanac-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`almanac-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                moveTab(1);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                moveTab(-1);
              }
            }}
          >
            <Icon size={15} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      <div
        className="obs-almanac-panel"
        role="tabpanel"
        id={`almanac-panel-${tab}`}
        aria-labelledby={`almanac-tab-${tab}`}
      >
        {tab === "empires" && (
          <AlmanacEmpires
            sim={sim}
            onLocateStar={onLocateStar}
            championId={championId}
            onChampion={onChampion}
            initialFactionId={initialFactionId}
          />
        )}
        {tab === "wars" && (
          <AlmanacWars
            sim={sim}
            onLocateStar={onLocateStar}
            onOpenWarBoard={onOpenWarBoard}
          />
        )}
        {tab === "mysteries" && (
          <AlmanacMysteries sim={sim} onLocateStar={onLocateStar} />
        )}
        {tab === "records" && (
          <AlmanacRecords sim={sim} championId={championId} />
        )}
      </div>
    </section>
  );
}
