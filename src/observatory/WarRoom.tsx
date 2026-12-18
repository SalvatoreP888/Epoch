import { useMemo, useRef, useState } from "react";
import { Swords } from "lucide-react";
import type { FactionRelation } from "../diplomacy";
import type { Simulation, Stats } from "../sim";
import { formatTonnes, formatTroopsDisplay } from "../persistence";
import { frontlinePairs } from "../war";

const countFormat = new Intl.NumberFormat();

function summarizeWarRoom(sim: Simulation) {
  const owned: string[] = [];
  for (const star of sim.stars) {
    if (star.owner >= 0 && !star.destroyed)
      owned.push(`${star.id}:${star.owner}`);
  }
  const wars: FactionRelation[] = [];
  const warKeys: string[] = [];
  for (const relation of sim.relations) {
    if (relation.status !== "war") continue;
    wars.push(relation);
    warKeys.push(
      `${relation.factions[0]}-${relation.factions[1]}:${relation.sinceYear}`,
    );
  }
  return {
    signature: `${owned.join(",")}|${warKeys.join(",")}`,
    wars,
  };
}

/**
 * Live war dashboard card. All numbers already exist in the sim state;
 * this component only aggregates and displays them.
 */
export default function WarRoomCard({
  sim,
  stats,
  onOpenWarBoard,
}: {
  sim: Simulation;
  stats: Stats;
  onOpenWarBoard?: () => void;
}) {
  const [open, setOpen] = useState(
    () =>
      typeof window === "undefined" ||
      window.matchMedia("(min-width: 821px)").matches,
  );

  // App mutates the sim in place, so the signature must be rebuilt on every
  // render (never memoised on the sim reference) for the card to stay live.
  // The collapsed pill only needs the war count, so the full signature scan
  // is skipped while it is closed.
  const summary = open ? summarizeWarRoom(sim) : null;
  const signature = summary ? summary.signature : "";
  const frontCount = useMemo(
    () => (open ? frontlinePairs(sim).length : 0),
    // signature captures every input frontlinePairs depends on
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, signature],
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
    let warCount = 0;
    for (const relation of sim.relations)
      if (relation.status === "war") warCount++;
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
        <b data-war={warCount > 0}>
          {warCount > 0 ? `${warCount} fighting` : "peaceful"}
        </b>
      </button>
    );
  }

  const wars = summary!.wars;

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
      <div className="obs-warroom-body">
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
            <dd>{countFormat.format(stats.warships)}</dd>
          </div>
          <div>
            <dt>Battles so far</dt>
            <dd>{countFormat.format(stats.conflicts)}</dd>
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
            <dd>{countFormat.format(stats.barrenWorldsConsumed)}</dd>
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
              : sim.galaxy === "chain"
                ? sim.relations.length === 0
                  ? "No wars yet. The powers have not met; first contact begins diplomacy."
                  : "No wars yet. The powers that have met are trading and watching their borders."
                : "No wars yet. Empires are still expanding and trading."}
          </p>
        )}
      </div>
      {onOpenWarBoard && (
        <button
          type="button"
          className="obs-warboard-open"
          onClick={onOpenWarBoard}
        >
          <Swords size={14} aria-hidden="true" /> Open war board
        </button>
      )}
    </section>
  );
}
