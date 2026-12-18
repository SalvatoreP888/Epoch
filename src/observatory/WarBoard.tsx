import type { CSSProperties } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Circle,
  Handshake,
  ShieldCheck,
  Swords,
} from "lucide-react";
import type { FactionRelation } from "../diplomacy";
import type { Simulation } from "../sim";
import type { WarAimsInfo, WarRecord } from "../simApi";
import { warAimsFor } from "../homefront";
import { crisisOf } from "../crisis";
import { warForRelation } from "../story";
import {
  Meter,
  factionColor,
  factionName,
  wholeFormat,
} from "./almanacShared";

interface WarBoardEntry {
  key: string;
  relation: FactionRelation;
  info: WarAimsInfo;
  record?: WarRecord;
  battleCount: number;
  captureCount: number;
}

const WEARY_THRESHOLD = 82;

function collectWars(sim: Simulation): WarBoardEntry[] {
  const entries: WarBoardEntry[] = [];
  for (const relation of sim.relations) {
    if (relation.status !== "war") continue;
    const [firstId, secondId] = relation.factions;
    if (firstId === secondId) continue;
    if (!sim.factions[firstId] || !sim.factions[secondId]) continue;
    try {
      const info = warAimsFor(sim, relation);
      if (!sim.factions[info.attackerId] || !sim.factions[info.defenderId])
        continue;
      const record = warForRelation(sim, relation);
      entries.push({
        key: `${firstId}-${secondId}-${relation.sinceYear}`,
        relation,
        info,
        record,
        battleCount: record?.battles ?? relation.battles ?? 0,
        captureCount: record?.captures ?? 0,
      });
    } catch {
      // A malformed relation should never take down the whole War Board.
    }
  }
  return entries.sort(
    (a, b) =>
      a.relation.sinceYear - b.relation.sinceYear ||
      a.key.localeCompare(b.key),
  );
}

function SideBadge({
  sim,
  id,
  role,
}: {
  sim: Simulation;
  id: number;
  role: "attacker" | "defender";
}) {
  return (
    <span
      className="obs-warboard-side"
      data-role={role}
      style={{ "--faction": factionColor(sim, id) } as CSSProperties}
    >
      <i aria-hidden="true" />
      <span>
        <b>{factionName(sim, id)}</b>
        <small>{role === "attacker" ? "Attacker" : "Defender"}</small>
      </span>
    </span>
  );
}

function WarBoardCard({
  sim,
  entry,
  onLocateStar,
}: {
  sim: Simulation;
  entry: WarBoardEntry;
  onLocateStar: (starId: string) => void;
}) {
  const { info, record, relation } = entry;
  const attacker = {
    id: info.attackerId,
    name: factionName(sim, info.attackerId),
    color: factionColor(sim, info.attackerId),
  };
  const defender = {
    id: info.defenderId,
    name: factionName(sim, info.defenderId),
    color: factionColor(sim, info.defenderId),
  };
  const warName =
    info.warName && info.warName !== "—"
      ? info.warName
      : (record?.name ?? "War");
  const sinceYear = record?.startYear ?? relation.sinceYear;
  const rawYears = Math.max(0, sim.year - sinceYear);
  const yearsLabel =
    rawYears >= 1
      ? `${Math.floor(rawYears)} ${Math.floor(rawYears) === 1 ? "year" : "years"} at war`
      : "At war for less than a year";
  const pct = Math.round(Math.min(1, Math.max(0, info.progress)) * 100);
  const taken = info.aims.filter((aim) => aim.captured).length;
  const attackerWeary = info.attackerExhaustion >= WEARY_THRESHOLD;
  const defenderWeary = info.defenderExhaustion >= WEARY_THRESHOLD;

  return (
    <article className="obs-warboard-war" data-war-name={warName}>
      <header className="obs-warboard-war-head">
        <h3>{warName}</h3>
        <span className="obs-badge" data-kind="war">
          <Swords size={12} aria-hidden="true" /> At war
        </span>
      </header>

      <div className="obs-warboard-sides">
        <SideBadge sim={sim} id={attacker.id} role="attacker" />
        <ArrowRight size={16} aria-hidden="true" className="obs-warboard-arrow" />
        <SideBadge sim={sim} id={defender.id} role="defender" />
      </div>

      <p className="obs-warboard-facts">
        <span>{yearsLabel}</span>
        <span>
          {wholeFormat.format(entry.battleCount)}{" "}
          {entry.battleCount === 1 ? "battle" : "battles"}
        </span>
        <span>
          {wholeFormat.format(entry.captureCount)}{" "}
          {entry.captureCount === 1 ? "capture" : "captures"}
        </span>
      </p>

      <section className="obs-warboard-section" aria-label="War aims">
        <div className="obs-warboard-section-head">
          <h4>War aims</h4>
          <small>
            {taken} of {info.aims.length} taken · {pct}%
          </small>
        </div>
        {info.aims.length ? (
          <ul className="obs-warboard-aims">
            {info.aims.map((aim) => {
              const star = sim.stars.find(
                (candidate) => candidate.id === aim.starId,
              );
              let holder: string;
              if (!star || star.destroyed) holder = "world destroyed";
              else if (star.owner < 0) holder = "unclaimed now";
              else if (star.owner === attacker.id)
                holder = `${attacker.name} holds it`;
              else if (star.owner === defender.id)
                holder = `${defender.name} still holds it`;
              else holder = `${factionName(sim, star.owner)} holds it now`;
              return (
                <li key={aim.starId} data-captured={aim.captured}>
                  {aim.captured ? (
                    <Check size={15} aria-label="Captured" />
                  ) : (
                    <Circle size={13} aria-label="Not captured" />
                  )}
                  <button
                    type="button"
                    onClick={() => onLocateStar(aim.starId)}
                    title={`Jump to ${aim.name}`}
                  >
                    {aim.name}
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                  <small>{holder}</small>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="obs-almanac-muted">
            No specific systems were claimed — this war is fought for position
            and pride.
          </p>
        )}
        <div
          className="obs-meter obs-warboard-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={`${warName} aims progress`}
        >
          <i
            data-tone="gold"
            style={{ "--fill": `${pct}%` } as CSSProperties}
          />
        </div>
      </section>

      <section className="obs-warboard-section" aria-label="War weariness">
        <div className="obs-warboard-section-head">
          <h4>War weariness</h4>
          <small>At {WEARY_THRESHOLD}+ a war-weary side sues for peace</small>
        </div>
        <div
          className="obs-warboard-wear-row"
          data-high={attackerWeary ? "true" : "false"}
        >
          <div className="obs-almanac-progress-label">
            <span>
              <i
                aria-hidden="true"
                style={{ "--faction": attacker.color } as CSSProperties}
              />
              {attacker.name} <em>attacker</em>
            </span>
            <b>
              {Math.round(info.attackerExhaustion)} / 100
              {attackerWeary ? " · weary of war" : ""}
            </b>
          </div>
          <Meter
            value={info.attackerExhaustion}
            tone={attackerWeary ? "danger" : info.attackerExhaustion >= 60 ? "warn" : "calm"}
            label={`${attacker.name} war weariness`}
          />
        </div>
        <div
          className="obs-warboard-wear-row"
          data-high={defenderWeary ? "true" : "false"}
        >
          <div className="obs-almanac-progress-label">
            <span>
              <i
                aria-hidden="true"
                style={{ "--faction": defender.color } as CSSProperties}
              />
              {defender.name} <em>defender</em>
            </span>
            <b>
              {Math.round(info.defenderExhaustion)} / 100
              {defenderWeary ? " · weary of war" : ""}
            </b>
          </div>
          <Meter
            value={info.defenderExhaustion}
            tone={defenderWeary ? "danger" : info.defenderExhaustion >= 60 ? "warn" : "calm"}
            label={`${defender.name} war weariness`}
          />
        </div>
      </section>

      <p className="obs-warboard-peace">
        <Handshake size={15} aria-hidden="true" />
        <span>
          {info.peacePreview ||
            "If peace holds now: both sides keep what they still hold."}
        </span>
      </p>
    </article>
  );
}

/**
 * War Board: every active war with its aims, progress, both sides' war
 * weariness and a plain-language peace preview. Rendered inside App's
 * ObservatoryDialog (Escape, backdrop click and the close button are handled
 * there).
 */
export default function WarBoard({
  sim,
  onLocateStar,
}: {
  sim: Simulation;
  onLocateStar: (starId: string) => void;
}) {
  const wars = collectWars(sim);
  const crisis = crisisOf(sim);
  return (
    <div className="obs-warboard">
      <header className="obs-warboard-head">
        <span className="obs-almanac-eyebrow">
          <Swords size={14} aria-hidden="true" /> War board
        </span>
        <h2>War board</h2>
        <p className="modal-lead">
          Every active war, what each side is fighting for, and how weary the
          people are. Tap a system name to jump straight to it.
        </p>
      </header>

      {crisis && (
        <div
          className="obs-warboard-crisis"
          data-state={
            crisis.active
              ? "active"
              : crisis.defeatedYear !== undefined
                ? "defeated"
                : "warning"
          }
          role="status"
        >
          {crisis.active ? (
            <AlertTriangle size={16} aria-hidden="true" />
          ) : (
            <ShieldCheck size={16} aria-hidden="true" />
          )}
          <span>
            <b>{crisis.kind}</b>{" "}
            {crisis.active
              ? "— The galaxy is under threat"
              : crisis.defeatedYear !== undefined
                ? `— defeated in Year ${Math.floor(crisis.defeatedYear)}; the galaxy endures`
                : "— ominous signs stir at the rim"}
          </span>
        </div>
      )}

      {wars.length ? (
        <div className="obs-warboard-list">
          {wars.map((entry) => (
            <WarBoardCard
              key={entry.key}
              sim={sim}
              entry={entry}
              onLocateStar={onLocateStar}
            />
          ))}
        </div>
      ) : (
        <div className="obs-warboard-empty" role="status">
          <ShieldCheck size={34} strokeWidth={1.3} aria-hidden="true" />
          <h3>The galaxy is at peace — for now.</h3>
          <p>
            {sim.galaxy === "chain"
              ? sim.relations.length === 0
                ? "No powers are at war. Until first contact, the three powers do not know the others exist."
                : "No powers are at war. The powers that have met are trading and watching their borders."
              : "No empires are at war. When the drums start, war aims and war weariness will appear here."}
          </p>
        </div>
      )}
    </div>
  );
}
