import { useMemo, useRef, useState } from "react";
import { Swords } from "lucide-react";
import type { Simulation, Stats } from "../sim";
import { formatTonnes, formatTroopsDisplay } from "../persistence";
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

  // App mutates the sim in place, so the signature must be rebuilt on every
  // render (never memoised on the sim reference) for the card to stay live.
  const signature = `${sim.stars
    .filter((star) => star.owner >= 0 && !star.destroyed)
    .map((star) => `${star.id}:${star.owner}`)
    .join(",")}|${sim.relations
    .filter((relation) => relation.status === "war")
    .map(
      (relation) =>
        `${relation.factions[0]}-${relation.factions[1]}:${relation.sinceYear}`,
    )
    .join(",")}`;

  const wars = sim.relations.filter((relation) => relation.status === "war");
  const frontCount = useMemo(
    () => frontlinePairs(sim).length,
    // signature captures every input frontlinePairs depends on
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  );

  const pillRef = useRef<HTMLButtonElement>(null);
  const collapseRef = useRef<HTMLButtonElement>(null);
  const focusPill = () =>
    requestAnimationFrame(() =>
      pillRef.current?.focus({ preventScroll: true }),
    );
  const focusCollapse = () =>
    requestAnimationFrame(() =>
      collapseRef.current?.focus({ preventScroll: true }),
    );

  const everAtWar = stats.conflicts > 0 || stats.troopsLost > 0;

  if (!open) {
    return (
      <button
        type="button"
        ref={pillRef}
        id="obs-warroom-pill"
        className="obs-warroom-pill"
        data-atlas-obstacle
        onClick={() => {
          setOpen(true);
          focusCollapse();
        }}
        aria-expanded={open}
        aria-controls="obs-warroom-card"
      >
        <Swords size={14} aria-hidden="true" />
        <span>War room</span>
        <b data-war={wars.length > 0}>
          {wars.length > 0 ? `${wars.length} fighting` : "peaceful"}
        </b>
      </button>
    );
  }

  return (
    <section
      id="obs-warroom-card"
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
          ref={collapseRef}
          onClick={() => {
            setOpen(false);
            focusPill();
          }}
          aria-expanded={open}
          aria-controls="obs-warroom-pill"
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
          <dd>{formatTroopsDisplay(stats.troops)}</dd>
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
          <dd>{formatTroopsDisplay(stats.troopsLost)}</dd>
        </div>
        <div>
          <dt>Civilians lost</dt>
          <dd>{formatTroopsDisplay(stats.civilianWarDeaths)}</dd>
        </div>
        <div>
          <dt>Worlds broken down</dt>
          <dd>{stats.barrenWorldsConsumed.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Barren ore mined (kt)</dt>
          <dd>{formatTonnes(stats.barrenOreExtracted)}</dd>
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
