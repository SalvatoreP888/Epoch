import { useState, type CSSProperties } from "react";
import {
  ArrowUpRight,
  Check,
  Crown,
  Users,
} from "lucide-react";
import type { Simulation } from "../sim";
import type { Leader } from "../sim";
import type { AlmanacEntry } from "../simApi";
import { identityOf, modifiersForIdentity } from "../identity";
import { currentLeaders } from "../leaders";
import { factionTimeline } from "../story";
import {
  FactionCrest,
  aliveFactions,
  factionKindLabel,
  factionPresence,
} from "./Civilizations";
import {
  Meter,
  civicEntry,
  factionName,
  lookupDoctrine,
  modifierChips,
  originBlurb,
  storyKindLabel,
  techEntry,
  traitEntry,
  type PoolEntry,
} from "./almanacShared";

const ROLE_LABELS: Record<string, string> = {
  ruler: "Ruler",
  admiral: "Admiral",
  governor: "Governor",
};

function PoolList({
  title,
  entries,
  empty,
}: {
  title: string;
  entries: PoolEntry[];
  empty: string;
}) {
  return (
    <div className="obs-almanac-pool">
      <h4>{title}</h4>
      {entries.length ? (
        <ul>
          {entries.map((entry) => (
            <li key={entry.name}>
              <b>{entry.name}</b>
              {entry.blurb && <span>{entry.blurb}</span>}
              {entry.effects && entry.effects.length > 0 && (
                <em>{entry.effects.join(" · ")}</em>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="obs-almanac-muted">{empty}</p>
      )}
    </div>
  );
}

function LeaderCard({ leader }: { leader: Leader }) {
  const stress = Math.min(100, Math.max(0, leader.stress));
  const tone = stress >= 70 ? "danger" : stress >= 40 ? "warn" : "calm";
  const deeds = Array.isArray(leader.deeds) ? leader.deeds : [];
  return (
    <article
      className="obs-almanac-leader"
      data-role={leader.role}
      aria-label={`${leader.name}, ${ROLE_LABELS[leader.role] ?? leader.role}`}
    >
      <header>
        <div>
          <b>{leader.name}</b>
          <small>
            {ROLE_LABELS[leader.role] ?? leader.role} · {leader.trait} · age{" "}
            {Math.round(leader.age)} · fame {Math.round(leader.fame)}
          </small>
        </div>
        <span className="obs-badge" data-kind={leader.role}>
          {ROLE_LABELS[leader.role] ?? leader.role}
        </span>
      </header>
      {leader.ambition && (
        <p className="obs-almanac-ambition">
          <span>Ambition</span> {leader.ambition}
        </p>
      )}
      <div className="obs-almanac-strain">
        <div className="obs-almanac-strain-label">
          <span>
            Strain <b>{Math.round(stress)}</b>
          </span>
          <small>{stress >= 70 ? "Close to breaking" : stress >= 40 ? "Feeling the pressure" : "Holding steady"}</small>
        </div>
        <Meter value={stress} tone={tone} label={`${leader.name} strain`} />
      </div>
      <div className="obs-almanac-deeds">
        <small>Deeds</small>
        {deeds.length ? (
          <ul>
            {deeds
              .slice()
              .reverse()
              .map((deed, index) => (
                <li key={`${deed}-${index}`}>{deed}</li>
              ))}
          </ul>
        ) : (
          <p className="obs-almanac-muted">No deeds recorded yet.</p>
        )}
      </div>
    </article>
  );
}

/**
 * Empires tab: pick an empire to read its identity card, doctrine, plain-word
 * modifiers, living leaders and chapters of history. Champion selection lives
 * in App state (persisted in localStorage).
 */
export default function AlmanacEmpires({
  sim,
  onLocateStar,
  championId,
  onChampion,
  initialFactionId,
}: {
  sim: Simulation;
  onLocateStar: (starId: string) => void;
  championId: number | null;
  onChampion: (id: number | null) => void;
  initialFactionId?: number;
}) {
  const presence = factionPresence(sim);
  const alive = aliveFactions(sim, presence);
  const championFaction =
    championId !== null
      ? (sim.factions.find((f) => f.id === championId) ??
        sim.factions[championId])
      : undefined;
  const championAlive = championFaction
    ? alive.some((f) => f.id === championFaction.id)
    : false;
  const fallenChampion =
    championFaction && !championAlive ? championFaction : undefined;
  const rosterBase = alive.length ? alive : sim.factions;
  // Keep a fallen champion visible in the roster so they can be inspected or
  // cleared even after their empire is gone.
  const roster =
    fallenChampion && !rosterBase.some((f) => f.id === fallenChampion.id)
      ? [...rosterBase, fallenChampion]
      : rosterBase;
  const ranked = roster
    .slice()
    .sort(
      (a, b) =>
        (presence.systems.get(b.id) ?? 0) - (presence.systems.get(a.id) ?? 0) ||
        a.id - b.id,
    );
  const initialAlive =
    initialFactionId !== undefined &&
    roster.some((f) => f.id === initialFactionId);
  // Default to the faction the player came here from, otherwise the current
  // largest living empire (ties keep the lower faction id, i.e. the first).
  const fallbackId = initialAlive
    ? initialFactionId!
    : (ranked[0]?.id ?? sim.factions[0]?.id ?? 0);
  const [picked, setPicked] = useState<number | null>(null);
  const selectedId =
    picked !== null && roster.some((f) => f.id === picked)
      ? picked
      : fallbackId;
  const faction =
    sim.factions.find((entry) => entry.id === selectedId) ??
    sim.factions[0];

  if (!faction) {
    return (
      <p className="obs-empty" role="status">
        No empires have risen yet.
      </p>
    );
  }

  const identity = identityOf(sim, faction.id);
  const doctrine = lookupDoctrine(identity.doctrine);
  const mods = faction.mods ?? modifiersForIdentity(identity);
  const chips = modifierChips(mods);
  const leaders = currentLeaders(sim, faction.id);
  const timeline = factionTimeline(sim, faction.id, 30);
  const isChampion = championId === faction.id;
  const isTerran = faction.id === 0 || faction.name === "Terran Union";
  const chainGalaxy = sim.galaxy === "chain";
  const rosterCount = alive.length || roster.length;

  return (
    <div className="obs-almanac-empires">
      <aside className="obs-almanac-factions-pane" aria-label="Empires">
        <div className="obs-almanac-section-head">
          <h2>Empires</h2>
          <small>
            {rosterCount}{" "}
            {chainGalaxy
              ? rosterCount === 1
                ? "power"
                : "powers"
              : rosterCount === 1
                ? "civilization"
                : "civilizations"}
          </small>
        </div>
        <div className="obs-almanac-factions">
          {roster.map((entry) => {
            const count = presence.systems.get(entry.id) ?? 0;
            const entryIsChampion = championId === entry.id;
            const entryIsFallenChampion = fallenChampion?.id === entry.id;
            const entryIsTerran =
              entry.id === 0 || entry.name === "Terran Union";
            return (
              <button
                key={entry.id}
                type="button"
                aria-pressed={entry.id === faction.id}
                onClick={() => setPicked(entry.id)}
                style={{ "--faction": entry.color } as CSSProperties}
              >
                <FactionCrest faction={entry} />
                <span className="obs-almanac-faction-copy">
                  <b>
                    {entry.name}
                    {entryIsTerran && (
                      <em className="obs-almanac-you" title="Humanity's home empire">
                        You
                      </em>
                    )}
                  </b>
                  <small>
                    {count} {count === 1 ? "system" : "systems"}
                    {entryIsFallenChampion
                      ? " · Champion · fallen"
                      : entryIsChampion
                        ? " · Champion"
                        : ""}
                  </small>
                </span>
                {entryIsChampion && (
                  <Crown
                    size={15}
                    className="obs-almanac-crown"
                    data-fallen={entryIsFallenChampion ? "true" : undefined}
                    aria-label={
                      entryIsFallenChampion
                        ? "Your champion (fallen)"
                        : "Your champion"
                    }
                  />
                )}
              </button>
            );
          })}
        </div>
      </aside>

      <article
        className="obs-almanac-identity-card"
        style={{ "--faction": faction.color } as CSSProperties}
        aria-label={`${faction.name} identity card`}
      >
        <header className="obs-almanac-id-head">
          <div className="obs-profile-title">
            <FactionCrest faction={faction} />
            <div>
              <p>
                {factionKindLabel(faction)} ·{" "}
                {faction.disposition}
                {isTerran ? " · Your home empire" : ""}
              </p>
              <h2>{faction.name}</h2>
            </div>
          </div>
          <div className="obs-almanac-champion-actions">
            {championId !== null && !isChampion && (
              <button
                type="button"
                className="obs-champion-clear"
                onClick={() => onChampion(null)}
                title="Remove your current champion"
              >
                Clear champion
              </button>
            )}
            <button
              type="button"
              className={
                "obs-champion-button" + (isChampion ? " is-champion" : "")
              }
              aria-pressed={isChampion}
              onClick={() => onChampion(isChampion ? null : faction.id)}
              title={
                isChampion
                  ? "Remove champion"
                  : `Follow ${faction.name} as your champion`
              }
            >
              {isChampion ? (
                <>
                  <Check size={15} aria-hidden="true" /> Champion ✓
                </>
              ) : (
                <>
                  <Crown size={15} aria-hidden="true" /> Make champion
                </>
              )}
            </button>
          </div>
        </header>

        <section className="obs-almanac-origin" aria-label="Origin">
          <small>Origin</small>
          <h3>{identity.origin}</h3>
          {originBlurb(identity.originId, identity.origin) && (
            <p>{originBlurb(identity.originId, identity.origin)}</p>
          )}
        </section>

        <section className="obs-almanac-doctrine" aria-label="Doctrine">
          <div className="obs-almanac-block-title">
            <small>Doctrine</small>
            <h3>{doctrine?.name ?? identity.doctrine}</h3>
          </div>
          {doctrine && (
            <>
              <p className="obs-almanac-doctrine-blurb">{doctrine.blurb}</p>
              <dl className="obs-almanac-doctrine-facts">
                <div>
                  <dt>Good at</dt>
                  <dd>{doctrine.strength}</dd>
                </div>
                <div>
                  <dt>Gives up</dt>
                  <dd>{doctrine.weakness}</dd>
                </div>
                <div>
                  <dt>Signature</dt>
                  <dd>{doctrine.signature}</dd>
                </div>
              </dl>
            </>
          )}
        </section>

        <section className="obs-almanac-mods" aria-label="Empire modifiers">
          <div className="obs-almanac-block-title">
            <small>In plain words</small>
            <h3>What makes this empire different</h3>
          </div>
          {chips.length ? (
            <ul className="obs-almanac-modchips">
              {chips.map((chip) => (
                <li
                  key={chip.key}
                  data-direction={chip.up ? "up" : "down"}
                >
                  {chip.label} {chip.change}
                </li>
              ))}
            </ul>
          ) : (
            <p className="obs-almanac-muted">
              No strong bonuses or penalties — a balanced people.
            </p>
          )}
          <p className="obs-almanac-hint">
            Compared with an average empire. Neutral is 100%.
          </p>
        </section>

        <div className="obs-almanac-pools">
          <PoolList
            title="Civics"
            entries={identity.civics.map(civicEntry)}
            empty="No civics recorded."
          />
          <PoolList
            title="Traits"
            entries={identity.traits.map(traitEntry)}
            empty="No traits recorded."
          />
          <PoolList
            title="Technology leanings"
            entries={identity.techDeck.map(techEntry)}
            empty="No technology leanings recorded."
          />
        </div>

        <section className="obs-almanac-leaders" aria-label="Leaders">
          <div className="obs-almanac-section-head">
            <h3>
              <Users size={17} aria-hidden="true" /> Leaders
            </h3>
            <small>{leaders.length ? "Ruler first, then admirals" : ""}</small>
          </div>
          {leaders.length ? (
            <div className="obs-almanac-leader-grid">
              {leaders.map((leader) => (
                <LeaderCard key={leader.id} leader={leader} />
              ))}
            </div>
          ) : (
            <p className="obs-almanac-muted">
              No living leaders recorded yet for {faction.name}.
            </p>
          )}
        </section>

        <section className="obs-almanac-timeline" aria-label="Empire history">
          <div className="obs-almanac-section-head">
            <h3>Chapters of {factionName(sim, faction.id)}</h3>
            <small>
              {timeline.some((entry) => entry.starId)
                ? "Tap a chapter to visit its system"
                : "Latest first"}
            </small>
          </div>
          {timeline.length ? (
            <ol className="obs-almanac-chapters">
              {timeline.map((entry: AlmanacEntry) => {
                const star = entry.starId
                  ? sim.stars.find((candidate) => candidate.id === entry.starId)
                  : undefined;
                const body = (
                  <>
                    <i
                      className="obs-story-dot"
                      data-kind={entry.kind}
                      aria-hidden="true"
                    />
                    <span className="obs-almanac-chapter-copy">
                      <small>
                        Year {Math.floor(entry.year)} ·{" "}
                        {storyKindLabel(entry.kind)}
                        {star ? ` · ${star.name}` : ""}
                      </small>
                      <b>{entry.headline}</b>
                      {entry.text && entry.text !== entry.headline && (
                        <span>{entry.text}</span>
                      )}
                    </span>
                    {entry.starId && (
                      <ArrowUpRight size={14} aria-hidden="true" />
                    )}
                  </>
                );
                return (
                  <li key={entry.id} data-kind={entry.kind}>
                    {entry.starId ? (
                      <button
                        type="button"
                        onClick={() => onLocateStar(entry.starId!)}
                        title={`Jump to ${star?.name ?? "system"}`}
                      >
                        {body}
                      </button>
                    ) : (
                      <div className="obs-almanac-chapter-static">{body}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="obs-almanac-muted">
              No chapters recorded for this empire yet. Its story is still being
              written.
            </p>
          )}
        </section>
      </article>
    </div>
  );
}
