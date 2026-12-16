import {
  AlertTriangle,
  Box,
  Crown,
  FlaskConical,
  ShieldCheck,
  Sparkles,
  Swords,
  Truck,
  Users,
} from "lucide-react";
import type { Simulation } from "../sim";
import { crisisOf, eraOf } from "../crisis";
import { powerRankings, topStories, warsList } from "../story";

export type StreamerNudgeKind =
  | "omen"
  | "relic"
  | "plague"
  | "blockade"
  | "whisper";

const NUDGES: {
  kind: StreamerNudgeKind;
  label: string;
  key: string;
  icon: typeof Sparkles;
  hint: string;
}[] = [
  { kind: "omen", label: "Omen", key: "1", icon: Sparkles, hint: "Rally the people" },
  { kind: "relic", label: "Relic", key: "2", icon: Box, hint: "Start an archaeology dig" },
  { kind: "plague", label: "Plague", key: "3", icon: FlaskConical, hint: "Sicken people and troops" },
  { kind: "blockade", label: "Blockade", key: "4", icon: Truck, hint: "Cut port stocks and fleet" },
  { kind: "whisper", label: "Whisper", key: "5", icon: Users, hint: "Shake the ruler toward peace" },
];

/**
 * Non-blocking streamer overlay: big year/era banner, "Who will win?"
 * prediction, active wars + crisis, enlarged top story, and clickable
 * chat-style god nudges. Pointer events stay off the panel itself.
 */
export default function StreamerOverlay({
  sim,
  championId,
  selectedName,
  onNudge,
}: {
  sim: Simulation;
  championId: number | null;
  selectedName: string;
  onNudge: (kind: StreamerNudgeKind) => void;
}) {
  let era = { name: "The long future", blurb: "" };
  try {
    era = eraOf(sim);
  } catch {
    /* keep fallback */
  }
  let rankings: ReturnType<typeof powerRankings> = [];
  try {
    rankings = powerRankings(sim);
  } catch {
    rankings = [];
  }
  let stories: ReturnType<typeof topStories> = [];
  try {
    stories = topStories(sim, 1);
  } catch {
    stories = [];
  }
  let activeWars = 0;
  try {
    activeWars = warsList(sim).filter((war) => war.endYear === undefined).length;
  } catch {
    activeWars = 0;
  }
  let crisis = undefined as ReturnType<typeof crisisOf>;
  try {
    crisis = crisisOf(sim);
  } catch {
    crisis = undefined;
  }

  const top = rankings[0];
  const topFaction = top
    ? sim.factions.find((faction) => faction.id === top.factionId) ??
      sim.factions[top.factionId]
    : undefined;
  const championRank =
    championId !== null
      ? rankings.findIndex((entry) => entry.factionId === championId)
      : -1;
  const championEntry = championRank >= 0 ? rankings[championRank] : undefined;
  const championFaction =
    championId !== null
      ? sim.factions.find((faction) => faction.id === championId) ??
        sim.factions[championId]
      : undefined;
  const story = stories[0];
  const crisisState = crisis
    ? crisis.active
      ? "active"
      : crisis.defeatedYear !== undefined
        ? "defeated"
        : "warning"
    : null;

  return (
    <aside className="obs-streamer-overlay" aria-label="Streamer overlay">
      <div className="obs-stream-top">
        <div className="obs-stream-banner">
          <span className="obs-stream-live">
            <i aria-hidden="true" /> LIVE
          </span>
          <b>Year {Math.floor(sim.year)}</b>
          <span className="obs-stream-era" title={era.blurb}>
            {era.name}
          </span>
        </div>
        <section className="obs-stream-card obs-stream-predict">
          <small>Who will win?</small>
          {topFaction && top ? (
            <div className="obs-stream-power">
              <i
                className="obs-stream-swatch"
                style={{ background: topFaction.color }}
                aria-hidden="true"
              />
              <b>{topFaction.name}</b>
              <span className="obs-stream-score">
                {Math.round(top.score).toLocaleString("en-US")} pts
              </span>
            </div>
          ) : (
            <p className="obs-stream-quiet">No empire has risen yet.</p>
          )}
          {championFaction && (
            <p className="obs-stream-champ">
              <Crown size={12} aria-hidden="true" />
              Your champion: {championFaction.name}
              {championEntry
                ? ` · #${championRank + 1}`
                : " · fallen / no longer ranked"}
            </p>
          )}
        </section>
        <section className="obs-stream-card obs-stream-status">
          <small>Galaxy watch</small>
          <p className="obs-stream-wars">
            <Swords size={13} aria-hidden="true" />
            {activeWars === 0
              ? "No active wars"
              : `${activeWars} active ${activeWars === 1 ? "war" : "wars"}`}
          </p>
          {crisis && (
            <p className="obs-stream-crisis" data-state={crisisState ?? "warning"}>
              {crisis.active ? (
                <AlertTriangle size={13} aria-hidden="true" />
              ) : (
                <ShieldCheck size={13} aria-hidden="true" />
              )}
              <span>
                <b>{crisis.kind}</b>{" "}
                {crisis.active
                  ? "— the galaxy is under threat"
                  : crisis.defeatedYear !== undefined
                    ? `— defeated in Year ${Math.floor(crisis.defeatedYear)}`
                    : "— ominous signs at the rim"}
              </span>
            </p>
          )}
        </section>
      </div>

      <div className="obs-stream-story" data-kind={story?.kind ?? "none"}>
        {story ? (
          <>
            <small>
              Top story · {Math.floor(story.year)}
            </small>
            <b>{story.headline}</b>
          </>
        ) : (
          <b>The galaxy is quiet… no great tales yet.</b>
        )}
      </div>

      <div
        className="obs-stream-nudges"
        role="group"
        aria-label={`God nudges for ${selectedName}`}
      >
        <span className="obs-stream-nudges-label">
          God nudges <span aria-hidden="true">→</span> <b>{selectedName}</b>
        </span>
        <div className="obs-stream-nudge-buttons">
          {NUDGES.map(({ kind, label, key, icon: Icon, hint }) => (
            <button
              key={kind}
              type="button"
              onClick={() => onNudge(kind)}
              title={`${hint} (press ${key})`}
            >
              <kbd>{key}</kbd>
              <Icon size={13} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
