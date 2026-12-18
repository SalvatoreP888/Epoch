import type { CSSProperties } from "react";
import {
  Aperture,
  ArrowUpRight,
  ChevronsUp,
  ChevronRight,
  Globe2,
  Leaf,
  Waypoints,
  Telescope,
} from "lucide-react";
import { relationNames } from "../diplomacy";
import { formatPopulation } from "../persistence";
import { factionMilitaryTotals } from "../war";
import { DOCTRINES, doctrineName, identityOf } from "../identity";
import { leaderOf } from "../leaders";
import { factionTimeline } from "../story";
import type { Faction, Simulation } from "../sim";

const crests = [Globe2, ChevronsUp, Aperture, Leaf];
const relationOrder = { war: 0, rivalry: 1, accord: 2, truce: 3, neutral: 4 };
const sinceYearFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  useGrouping: false,
});

/** Kind label for a faction; new chain powers use archetype, legacy uses lineage. */
export function factionKindLabel(faction: Faction): string {
  const archetype = (faction as Faction & { archetype?: string }).archetype;
  if (archetype === "human") return "Human";
  if (archetype === "machine") return "Machine intelligence";
  if (archetype === "hive") return "Hive mind";
  return faction.lineage === "human" ? "Human" : "Alien";
}

export function FactionCrest({ faction }: { faction: Faction }) {
  const Mark = faction.lineage === "alien" ? Aperture : crests[faction.id % crests.length];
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

export interface FactionPresence {
  systems: Map<number, number>;
  ships: Map<number, number>;
}

/** Live footprint per faction: owned undestroyed systems and flying ships. */
export function factionPresence(sim: Simulation): FactionPresence {
  const systems = new Map<number, number>();
  for (const star of sim.stars) {
    if (!star.destroyed && star.owner >= 0)
      systems.set(star.owner, (systems.get(star.owner) ?? 0) + 1);
  }
  const ships = new Map<number, number>();
  for (const ship of sim.ships)
    ships.set(ship.owner, (ships.get(ship.owner) ?? 0) + 1);
  return { systems, ships };
}

/**
 * Factions still present in the world: at least one system or at least one
 * ship. Extinct factions stay in `sim.factions` (ids are array indices used
 * by owners and relations) but are hidden from rosters.
 */
export function aliveFactions(
  sim: Simulation,
  presence: FactionPresence = factionPresence(sim),
): Faction[] {
  return sim.factions.filter(
    (faction) =>
      (presence.systems.get(faction.id) ?? 0) > 0 ||
      (presence.ships.get(faction.id) ?? 0) > 0,
  );
}

export function extinctFactionCount(
  sim: Simulation,
  presence: FactionPresence = factionPresence(sim),
): number {
  return sim.factions.length - aliveFactions(sim, presence).length;
}

export function FactionList({
  sim,
  onSelect,
  selectedId,
  presence: presenceProp,
  alive: aliveProp,
}: {
  sim: Simulation;
  onSelect: (id: number) => void;
  selectedId?: number;
  presence?: FactionPresence;
  alive?: Faction[];
}) {
  const presence = presenceProp ?? factionPresence(sim);
  const alive = aliveProp ?? aliveFactions(sim, presence);
  return (
    <div className="obs-roster">
      {alive.map((faction) => {
        const count = presence.systems.get(faction.id) ?? 0;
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
  onMap,
  onAlmanac,
}: {
  sim: Simulation;
  selectedId: number;
  onSelect: (id: number) => void;
  onLocate: (starId: string) => void;
  onMap: () => void;
  /** Optional jump into the Almanac with this empire selected. */
  onAlmanac?: (factionId: number) => void;
}) {
  const starById = new Map<string, Simulation["stars"][number]>();
  for (const star of sim.stars) starById.set(star.id, star);
  const factionById = new Map<number, Faction>();
  for (const entry of sim.factions) factionById.set(entry.id, entry);
  const presence = factionPresence(sim);
  const alive = aliveFactions(sim, presence);
  const aliveById = new Map<number, Faction>();
  for (const entry of alive) aliveById.set(entry.id, entry);
  // Saved/selected ids may point at an extinct empire or out of range; always
  // land on a living civilization (first alive when the old pick is gone).
  const requested =
    Number.isFinite(selectedId) && selectedId >= 0
      ? factionById.get(Math.floor(selectedId))
      : undefined;
  const faction =
    (requested ? aliveById.get(requested.id) : undefined) ?? alive[0] ?? null;
  const aliveCount = alive.length;
  const extinctCount = sim.factions.length - aliveCount;
  const chainGalaxy = sim.galaxy === "chain";
  if (!faction) {
    return (
      <section className="obs-records">
        <div className="obs-page-heading">
          <div>
            <h1>Civilizations</h1>
            <p>
              No living {chainGalaxy ? "powers remain" : "civilizations remain"}{" "}
              under observation.
            </p>
          </div>
        </div>
        <p className="obs-empty" role="status">
          {chainGalaxy
            ? "Every power in this galaxy has gone quiet. Begin a new epoch to watch the three powers rise."
            : "Every empire in this galaxy has gone quiet. Begin a new epoch to watch new civilizations rise."}
        </p>
      </section>
    );
  }
  const systems = sim.stars.filter(
    (star) => star.owner === faction.id && !star.destroyed,
  );
  const home = starById.get(faction.home);
  const founding = faction.founding;
  const parent = founding?.parentId === undefined ? undefined : factionById.get(founding.parentId);
  const originId = home?.settlement?.originId;
  const source = originId ? starById.get(originId) : undefined;
  const military = factionMilitaryTotals(sim, faction.id);
  const population = systems.reduce((total, star) => total + star.population, 0);
  const humans = systems.reduce((total, star) => total + star.population * star.humanShare, 0);
  const relations = sim.relations
    .filter((relation) => relation.factions.includes(faction.id))
    .sort((a, b) => relationOrder[a.status] - relationOrder[b.status]);
  const identity = identityOf(sim, faction.id);
  const doctrineInfo = DOCTRINES[identity.doctrine];
  const ruler = leaderOf(sim, faction.id, "ruler");
  const timeline = factionTimeline(sim, faction.id, 6);
  return (
    <section className="obs-records">
      <div className="obs-page-heading">
        <div>
          <h1>Civilizations</h1>
          <p>
            {aliveCount}{" "}
            {chainGalaxy
              ? aliveCount === 1
                ? "power"
                : "powers"
              : aliveCount === 1
                ? "civilization"
                : "civilizations"}{" "}
            under observation
          </p>
          {extinctCount > 0 && (
            <p>
              {extinctCount} extinct{" "}
              {extinctCount === 1 ? "empire" : "empires"} not shown
            </p>
          )}
        </div>
      </div>
      <div className="obs-directory">
        <FactionList
          sim={sim}
          selectedId={faction.id}
          onSelect={onSelect}
          presence={presence}
          alive={alive}
        />
        <article
          className="obs-profile"
          style={{ "--faction": faction.color } as CSSProperties}
        >
          <div className="obs-profile-lead">
            <div className="obs-profile-title">
              <FactionCrest faction={faction} />
              <div>
                <p>{factionKindLabel(faction)} · {faction.disposition}</p>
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
          <section className="obs-civ-summary" aria-label="Identity, ruler and latest chapters">
            <div className="obs-civ-summary-chips">
              <span className="obs-civ-chip obs-civ-chip-origin">
                {identity.origin}
              </span>
              <span
                className="obs-civ-chip obs-civ-chip-doctrine"
                title={doctrineInfo?.blurb}
              >
                {doctrineName(identity.doctrine)} doctrine
              </span>
              {identity.civics.map((name) => (
                <span key={"civic-" + name} className="obs-civ-chip" data-kind="civic">
                  {name}
                </span>
              ))}
              {identity.traits.map((name) => (
                <span key={"trait-" + name} className="obs-civ-chip" data-kind="trait">
                  {name}
                </span>
              ))}
            </div>
            {doctrineInfo && (
              <p className="obs-civ-doctrine-note">{doctrineInfo.blurb}</p>
            )}
            <div className="obs-civ-ruler">
              {ruler ? (
                <>
                  <span className="obs-civ-ruler-label">Current ruler</span>
                  <b>{ruler.name}</b>
                  <span className="obs-civ-ruler-meta">
                    {ruler.trait} · age {Math.round(ruler.age)} · strain{" "}
                    {Math.round(ruler.stress)}
                  </span>
                  <span
                    className="obs-civ-stress"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(ruler.stress)}
                    aria-label={`${ruler.name} strain`}
                  >
                    <i
                      style={{
                        width: `${Math.max(0, Math.min(100, ruler.stress))}%`,
                      }}
                      data-tone={
                        ruler.stress >= 70
                          ? "danger"
                          : ruler.stress >= 40
                            ? "warn"
                            : "calm"
                      }
                    />
                  </span>
                </>
              ) : (
                <span className="obs-civ-ruler-meta">
                  No living ruler recorded yet.
                </span>
              )}
            </div>
            {(timeline.length > 0 || onAlmanac) && (
              <div className="obs-civ-timeline">
                <div className="obs-civ-timeline-head">
                  <span>Latest chapters</span>
                  {onAlmanac ? (
                    <button
                      type="button"
                      className="obs-track"
                      onClick={() => onAlmanac(faction.id)}
                    >
                      See full almanac <ChevronRight size={13} aria-hidden="true" />
                    </button>
                  ) : (
                    <small>Open the Almanac for the full story.</small>
                  )}
                </div>
                {timeline.length > 0 && (
                  <ul>
                    {timeline.map((entry) => (
                      <li key={entry.id} data-kind={entry.kind}>
                        <small>Year {Math.floor(entry.year)}</small>
                        <span>{entry.headline}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
          {founding && (
            <div className="obs-civilization-origin">
              <small>Year {Number(founding.event.year.toFixed(1))}</small>
              <p>{founding.event.message}</p>
              {(parent || source) && (
                <div className="obs-relation-locations">
                  {parent && <button onClick={() => onSelect(parent.id)}>{parent.name} <ChevronRight size={13} aria-hidden="true" /></button>}
                  {source && <button onClick={() => onLocate(source.id)}>Settlers from {source.name} <ArrowUpRight size={13} aria-hidden="true" /></button>}
                </div>
              )}
            </div>
          )}
          <dl className="obs-facts">
            <div>
              <dt>Systems controlled</dt>
              <dd>{systems.length}</dd>
            </div>
            <div>
              <dt>Ships flying now</dt>
              <dd>{presence.ships.get(faction.id) ?? 0}</dd>
            </div>
            <div>
              <dt>War readiness</dt>
              <dd>{Math.round((faction.militarization ?? 0) * 100)}%</dd>
            </div>
            <div>
              <dt>Troops</dt>
              <dd>{formatPopulation(military.totalTroops)}</dd>
              {military.totalTroops > 0 && (
                <small>
                  {formatPopulation(military.garrisonTroops)} guarding ·{" "}
                  {formatPopulation(military.invasionTroops)} attacking ·{" "}
                  {formatPopulation(military.embarkedTroops)} on ships
                </small>
              )}
            </div>
            <div>
              <dt>Warships</dt>
              <dd>{military.totalWarships}</dd>
              {military.totalWarships > 0 && (
                <small>
                  {military.stationedWarships} parked ·{" "}
                  {military.warshipsInFlight} flying
                </small>
              )}
            </div>
            <div>
              <dt>Population</dt>
              <dd>{formatPopulation(population)}</dd>
              {humans > 1e-6 && population - humans > 1e-6 && (
                <small>{formatPopulation(humans)} human · {formatPopulation(population - humans)} alien</small>
              )}
            </div>
          </dl>
          <section className="obs-relations" aria-label="Relations">
            <div className="obs-relations-heading">
              <h3>Relations</h3>
              <button className="obs-track" onClick={onMap}>
                <Waypoints size={15} aria-hidden="true" /> Diplomacy map
              </button>
            </div>
            {relations.length === 0 && (
              <p className="obs-empty">
                {chainGalaxy
                  ? "No first contact yet. The powers do not know the others exist; relations begin when their ports meet."
                  : "Relations will appear as new civilizations emerge."}
              </p>
            )}
            {relations.length > 0 && <ul>
              {relations.map((relation) => {
                const otherId = relation.factions.find(
                  (id) => id !== faction.id,
                );
                const counterpart =
                  otherId === undefined ? undefined : factionById.get(otherId);
                if (!counterpart) return null;
                const change = relation.lastChange ?? relation.latest;
                const locations = new Set([
                  ...(relation.ports ?? []),
                  relation.lastIncident?.starId,
                  relation.latest?.starId,
                  change?.starId,
                ]);
                return (
                  <li key={counterpart.id} data-status={relation.status}>
                    <div className="obs-relation-title">
                      <FactionCrest faction={counterpart} />
                      <h4>{counterpart.name}</h4>
                      <span className="obs-relation-status">
                        {relationNames[relation.status]}
                      </span>
                    </div>
                    <p>
                      {change?.message ?? "Awaiting a reachable partner port."}
                    </p>
                    {relation.latest && relation.latest.id !== change?.id && (
                      <p>{relation.latest.message}</p>
                    )}
                    <p className="obs-relation-facts">
                      <span>Since {sinceYearFormat.format(relation.sinceYear)}</span>
                      <span>
                        {relation.exchanges} completed{" "}
                        {relation.exchanges === 1 ? "exchange" : "exchanges"}
                      </span>
                      {relation.battles > 0 && (
                        <span>
                          {relation.battles}{" "}
                          {relation.battles === 1 ? "battle" : "battles"}
                        </span>
                      )}
                      {(relation.grievance ?? 0) > 0 && (
                        <span>Grievance {Math.round(relation.grievance)}</span>
                      )}
                    </p>
                    <div className="obs-relation-locations">
                      {[...locations].map((id) => {
                        const system =
                          id === undefined ? undefined : starById.get(id);
                        if (!system) return null;
                        return (
                          <button
                            key={system.id}
                            onClick={() => onLocate(system.id)}
                          >
                            {system.name}{" "}
                            <ArrowUpRight size={13} aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </li>
                );
              })}
            </ul>}
          </section>
          <h3>Systems controlled</h3>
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
