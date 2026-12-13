import { useMemo, useState } from "react";
import { Swords } from "lucide-react";
import type { Simulation, Stats } from "../sim";
import { formatPopulation } from "../persistence";
import { frontlinePairs } from "../war";

/**
 * Live war dashboard card. All numbers already exist in the sim state;
 * this component only aggregates and displays them.
 */
export default function WarRoomCard({
  sim,
  stats,
}: {
  sim: Simulation;
  stats: Stats;
}) {
  const [open, setOpen] = useState(
    () =>
      typeof window === "undefined" ||
      window.matchMedia("(min-width: 821px)").matches,
  );

  const signature = useMemo(() => {
    const owned = sim.stars
      .filter((star) => star.owner >= 0 && !star.destroyed)
      .map((star) => `${star.id}:${star.owner}`)
      .join(",");
    const wars = sim.relations
      .filter((relation) => relation.status === "war")
      .map(
        (relation) =>
          `${relation.factions[0]}-${relation.factions[1]}:${relation.sinceYear}`,
      )
      .join(",");
    return `${owned}|${wars}`;
  }, [sim]);

  const { wars, frontCount } = useMemo(() => {
    const activeWars = sim.relations.filter(
      (relation) => relation.status === "war",
    );
    return {
      wars: activeWars,
      frontCount: frontlinePairs(sim).length,
    };
    // signature captures every input frontlinePairs depends on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const everAtWar = stats.conflicts > 0 || stats.troopsLost > 0;

  if (!open) {
    return (
      <button
        type="button"
        className="obs-warroom-pill"
        data-atlas-obstacle
        onClick={() => setOpen(true)}
        aria-expanded={open}
      >
        <Swords size={14} aria-hidden="true" />
        <span>War room</span>
        <b>{wars.length > 0 ? `${wars.length} fighting` : "peaceful"}</b>
      </button>
    );
  }

  return (
    <section
      className="obs-warroom"
      data-atlas-obstacle
      aria-label="War room statistics"
    >
      <div className="obs-warroom-head">
        <h2>
          <Swords size={15} aria-hidden="true" /> War room
        </h2>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-expanded={open}
          aria-label="Collapse war room"
        >
          –
        </button>
      </div>
      <dl className="obs-warroom-stats">
        <div>
          <dt>Fighting now</dt>
          <dd data-war={wars.length > 0}>{wars.length}</dd>
        </div>
        <div>
          <dt>Front lines</dt>
          <dd>{frontCount}</dd>
        </div>
        <div>
          <dt>Soldiers in field</dt>
          <dd>{formatPopulation(stats.troops)}</dd>
        </div>
        <div>
          <dt>Warships</dt>
          <dd>{stats.warships.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Battles so far</dt>
          <dd>{stats.conflicts.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Soldiers lost</dt>
          <dd>{formatPopulation(stats.troopsLost)}</dd>
        </div>
        <div>
          <dt>Civilians lost</dt>
          <dd>{formatPopulation(stats.civilianWarDeaths)}</dd>
        </div>
      </dl>
      {wars.length > 0 ? (
        <ul className="obs-warroom-wars">
          {wars.slice(0, 3).map((relation) => (
            <li key={relation.factions.join("-")}>
              <span>
                {sim.factions[relation.factions[0]]?.name.split(" ")[0]} vs{" "}
                {sim.factions[relation.factions[1]]?.name.split(" ")[0]}
              </span>
              <small>since {Math.floor(relation.sinceYear)}</small>
            </li>
          ))}
          {wars.length > 3 && <li>+{wars.length - 3} more wars</li>}
        </ul>
      ) : (
        <p className="obs-warroom-empty">
          {everAtWar
            ? "No wars right now — old grudges are still simmering."
            : "No wars yet. Empires are still expanding and trading."}
        </p>
      )}
    </section>
  );
}
