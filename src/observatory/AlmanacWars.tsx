import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Circle,
  Share2,
  Swords,
} from "lucide-react";
import type { Simulation } from "../sim";
import type { BattleRecord, WarRecord } from "../simApi";
import { battleReports, warsList } from "../story";
import { formatTonnes, formatTroopsDisplay } from "../persistence";
import {
  BATTLE_KIND_LABELS,
  OUTCOME_LABELS,
  factionColor,
  factionName,
  starName,
  wholeFormat,
} from "./almanacShared";
import { downloadBattleReportCard } from "./shareCard";

function SideName({
  sim,
  id,
}: {
  sim: Simulation;
  id: number;
}) {
  return (
    <span className="obs-almanac-side">
      <i
        aria-hidden="true"
        style={{ "--faction": factionColor(sim, id) } as CSSProperties}
      />
      {factionName(sim, id)}
    </span>
  );
}

function aimStats(sim: Simulation, war: WarRecord) {
  const aims = Array.isArray(war.aims) ? war.aims : [];
  let captured = 0;
  for (const starId of aims) {
    const star = sim.stars.find((candidate) => candidate.id === starId);
    if (star && !star.destroyed && star.owner === war.attackerId) captured++;
  }
  // Live ownership is authoritative (aims can change hands by revolt or
  // breakaway, not only capture); fall back to the stored record when no
  // aims are listed.
  const share = aims.length
    ? captured / aims.length
    : Number.isFinite(war.aimProgress)
      ? Math.min(1, Math.max(0, war.aimProgress))
      : 0;
  return { aims, captured, share };
}

function ActiveWarCard({
  sim,
  war,
  onLocateStar,
  onOpenWarBoard,
}: {
  sim: Simulation;
  war: WarRecord;
  onLocateStar: (starId: string) => void;
  onOpenWarBoard?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { aims, captured, share } = aimStats(sim, war);
  const percent = Math.round(share * 100);
  return (
    <article className="obs-almanac-war-card" data-war-id={war.id}>
      <div className="obs-almanac-war-top">
        <h3>{war.name}</h3>
        <span className="obs-badge" data-kind="war">
          <Swords size={12} aria-hidden="true" /> At war
        </span>
      </div>
      <p className="obs-almanac-war-sides">
        <SideName sim={sim} id={war.attackerId} />
        <span className="obs-almanac-vs">attacking</span>
        <SideName sim={sim} id={war.defenderId} />
      </p>
      <p className="obs-almanac-war-facts">
        <span>Started Year {Math.floor(war.startYear)}</span>
        <span>
          {wholeFormat.format(war.battles)}{" "}
          {war.battles === 1 ? "battle" : "battles"}
        </span>
        <span>
          {wholeFormat.format(war.captures)}{" "}
          {war.captures === 1 ? "capture" : "captures"}
        </span>
      </p>
      <div className="obs-almanac-war-progress">
        <div className="obs-almanac-progress-label">
          <span>War aims</span>
          <b>
            {captured} of {aims.length} taken · {percent}%
          </b>
        </div>
        <div
          className="obs-meter"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={`${war.name} war aims progress`}
        >
          <i
            data-tone="gold"
            style={{ "--fill": `${percent}%` } as CSSProperties}
          />
        </div>
      </div>
      <div className="obs-almanac-war-actions">
        <button
          type="button"
          className="obs-almanac-disclosure"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <ChevronDown
            size={15}
            aria-hidden="true"
            data-open={expanded ? "true" : "false"}
          />
          {expanded ? "Hide war aims" : "Show war aims"}
        </button>
        {onOpenWarBoard && (
          <button
            type="button"
            className="obs-almanac-warboard-link"
            onClick={onOpenWarBoard}
          >
            <Swords size={14} aria-hidden="true" /> Open war board
          </button>
        )}
      </div>
      {expanded && (
        <div className="obs-almanac-war-detail">
          {aims.length ? (
            <ul className="obs-almanac-aims">
              {aims.map((starId) => {
                const star = sim.stars.find(
                  (candidate) => candidate.id === starId,
                );
                const taken = !!star && !star.destroyed && star.owner === war.attackerId;
                return (
                  <li key={starId} data-captured={taken}>
                    {taken ? (
                      <Check size={14} aria-label="Taken" />
                    ) : (
                      <Circle size={12} aria-label="Not taken" />
                    )}
                    <button
                      type="button"
                      onClick={() => onLocateStar(starId)}
                      title={`Jump to ${star?.name ?? starId}`}
                    >
                      {star?.name ?? starId}
                      <ArrowUpRight size={12} aria-hidden="true" />
                    </button>
                    <small>{taken ? "Taken" : "Still held"}</small>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="obs-almanac-muted">
              No specific systems were claimed — this war is fought for
              position and pride.
            </p>
          )}
        </div>
      )}
    </article>
  );
}

function EndedWarRow({ sim, war }: { sim: Simulation; war: WarRecord }) {
  const { aims, captured, share } = aimStats(sim, war);
  const percent = Math.round(share * 100);
  return (
    <li>
      <div className="obs-almanac-ended-title">
        <b>{war.name}</b>
        <small>
          {Math.floor(war.startYear)} – {Math.floor(war.endYear ?? war.startYear)}
        </small>
      </div>
      <p className="obs-almanac-war-sides">
        <SideName sim={sim} id={war.attackerId} />
        <span className="obs-almanac-vs">vs</span>
        <SideName sim={sim} id={war.defenderId} />
      </p>
      <p className="obs-almanac-war-facts">
        <span>
          {wholeFormat.format(war.battles)}{" "}
          {war.battles === 1 ? "battle" : "battles"}
        </span>
        <span>
          {wholeFormat.format(war.captures)}{" "}
          {war.captures === 1 ? "capture" : "captures"}
        </span>
        <span>
          {captured} of {aims.length} aims taken ({percent}%)
        </span>
      </p>
    </li>
  );
}

/**
 * Wars & Battles tab: active wars with aim progress first, ended wars folded
 * below, then the newest battle reports with losses, commanders and star links.
 */
export default function AlmanacWars({
  sim,
  onLocateStar,
  onOpenWarBoard,
}: {
  sim: Simulation;
  onLocateStar: (starId: string) => void;
  onOpenWarBoard?: () => void;
}) {
  const [reportLimit, setReportLimit] = useState(20);
  const [shareState, setShareState] = useState<{
    id: number;
    status: "saving" | "saved" | "error";
  } | null>(null);
  const shareTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
        shareTimerRef.current = null;
      }
    },
    [],
  );
  const wars = warsList(sim);
  const active = wars.filter((war) => war.endYear === undefined);
  const ended = wars.filter((war) => war.endYear !== undefined);
  // sim keeps up to 240 battle records; all of them are reachable here.
  const reports = battleReports(sim, 240);
  const shownReports = reports.slice(0, reportLimit);
  const shareBattle = (battle: BattleRecord) => {
    if (shareState?.id === battle.id && shareState.status === "saving") return;
    if (shareTimerRef.current !== null) {
      window.clearTimeout(shareTimerRef.current);
      shareTimerRef.current = null;
    }
    setShareState({ id: battle.id, status: "saving" });
    void downloadBattleReportCard(sim, battle).then((ok) => {
      setShareState({ id: battle.id, status: ok ? "saved" : "error" });
      shareTimerRef.current = window.setTimeout(() => {
        shareTimerRef.current = null;
        setShareState((current) =>
          current && current.id === battle.id ? null : current,
        );
      }, 4500);
    });
  };

  return (
    <div className="obs-almanac-wars">
      <section aria-label="Active wars">
        <div className="obs-almanac-section-head">
          <h2>Active wars</h2>
          <small>
            {active.length
              ? `${active.length} ${active.length === 1 ? "war" : "wars"} raging now`
              : "No wars raging"}
          </small>
        </div>
        {active.length ? (
          <div className="obs-almanac-war-grid">
            {active.map((war) => (
              <ActiveWarCard
                key={war.id}
                sim={sim}
                war={war}
                onLocateStar={onLocateStar}
                onOpenWarBoard={onOpenWarBoard}
              />
            ))}
          </div>
        ) : (
          <p className="obs-empty" role="status">
            No wars are being fought right now.
          </p>
        )}
        {ended.length > 0 && (
          <details className="obs-almanac-ended-wars">
            <summary>
              Ended wars <small>({ended.length})</small>
            </summary>
            <ul>
              {ended.map((war) => (
                <EndedWarRow key={war.id} sim={sim} war={war} />
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="obs-almanac-battles" aria-label="Battle reports">
        <div className="obs-almanac-section-head">
          <h2>Battle reports</h2>
          <small>
            Newest first
            {reports.length
              ? ` · showing ${shownReports.length} of ${reports.length} recorded`
              : ""}
          </small>
        </div>
        {reports.length ? (
          <>
            <ol className="obs-battle-list">
              {shownReports.map((battle) => {
                const hulls =
                  (battle.hullsLostAttacker ?? 0) +
                  (battle.hullsLostDefender ?? 0);
                const troops =
                  (battle.troopsLostAttacker ?? 0) +
                  (battle.troopsLostDefender ?? 0);
                const star = sim.stars.find(
                  (candidate) => candidate.id === battle.starId,
                );
                return (
                  <li
                    key={battle.id}
                    className="obs-battle-card"
                    data-kind={battle.kind}
                    data-outcome={battle.outcome}
                  >
                    <div className="obs-battle-head">
                      <span className="obs-badge" data-kind={battle.kind}>
                        {BATTLE_KIND_LABELS[battle.kind] ?? battle.kind}
                      </span>
                      <span
                        className="obs-battle-outcome"
                        data-outcome={battle.outcome}
                      >
                        {OUTCOME_LABELS[battle.outcome] ?? battle.outcome}
                      </span>
                      <span className="obs-battle-year">
                        Year {Math.floor(battle.year)}
                      </span>
                    </div>
                    <h3>{battle.name}</h3>
                    <p className="obs-almanac-war-sides">
                      <SideName sim={sim} id={battle.attackerId} />
                      <span className="obs-almanac-vs">vs</span>
                      <SideName sim={sim} id={battle.defenderId} />
                    </p>
                    <dl className="obs-battle-losses">
                      <div>
                        <dt>Hulls lost</dt>
                        <dd>{wholeFormat.format(hulls)}</dd>
                      </div>
                      <div>
                        <dt>Troops lost</dt>
                        <dd>{formatTroopsDisplay(troops)}</dd>
                      </div>
                      <div>
                        <dt>Civilians</dt>
                        <dd>{formatTroopsDisplay(battle.civilians ?? 0)}</dd>
                      </div>
                      <div>
                        <dt>Salvage</dt>
                        <dd>{formatTonnes(battle.salvage ?? 0)} kt</dd>
                      </div>
                    </dl>
                    <div className="obs-battle-foot">
                      {battle.commander && (
                        <span className="obs-battle-commander">
                          Commanded by {battle.commander}
                        </span>
                      )}
                      <button
                        type="button"
                        className="obs-battle-share"
                        disabled={
                          shareState?.id === battle.id &&
                          shareState.status === "saving"
                        }
                        onClick={() => shareBattle(battle)}
                        title="Save this battle report as a share card (PNG)"
                      >
                        <Share2 size={13} aria-hidden="true" />
                        {shareState?.id === battle.id &&
                        shareState.status === "saving"
                          ? "Saving…"
                          : "Share report"}
                      </button>
                      {shareState?.id === battle.id && (
                        <span
                          className="obs-battle-share-status"
                          data-status={shareState.status}
                          role="status"
                        >
                          {shareState.status === "saving"
                            ? "Saving…"
                            : shareState.status === "saved"
                              ? "Battle report saved."
                              : "Could not save battle report."}
                        </span>
                      )}
                      <button
                        type="button"
                        className="obs-battle-link"
                        onClick={() => onLocateStar(battle.starId)}
                        title={`Jump to ${star?.name ?? starName(sim, battle.starId)}`}
                      >
                        {star?.name ?? starName(sim, battle.starId)}{" "}
                        <ArrowUpRight size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
            {reports.length > reportLimit && (
              <button
                type="button"
                className="obs-quiet-button obs-almanac-showmore"
                onClick={() =>
                  setReportLimit((limit) => Math.min(reports.length, limit + 40))
                }
              >
                Show more battles ({reports.length - shownReports.length} more)
              </button>
            )}
          </>
        ) : (
          <p className="obs-empty" role="status">
            No battles have been recorded yet. When fleets clash, their stories
            will be written here.
          </p>
        )}
      </section>
    </div>
  );
}
