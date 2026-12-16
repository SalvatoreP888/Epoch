import type { CSSProperties } from "react";
import { ArrowUpRight, Compass } from "lucide-react";
import type { Simulation } from "../sim";
import type { Site } from "../simApi";
import { activeSites } from "../events";
import {
  SITE_KIND_LABELS,
  Meter,
  factionName,
} from "./almanacShared";

function isLostOutcome(outcome: string | undefined): boolean {
  return !!outcome && /^(lost|abandoned)\b/i.test(outcome);
}

function SiteCard({
  sim,
  site,
  active,
  onLocateStar,
}: {
  sim: Simulation;
  site: Site;
  active: boolean;
  onLocateStar: (starId: string) => void;
}) {
  const star = sim.stars.find((candidate) => candidate.id === site.starId);
  const owner =
    site.owner >= 0 && sim.factions[site.owner]
      ? factionName(sim, site.owner)
      : "Unclaimed";
  const chapters = Math.max(1, site.chapters);
  const chapterIndex = Math.max(0, site.chapter);
  const finished = !active;
  const lost = finished && isLostOutcome(site.outcome);
  const chapterDone = Math.min(chapters, chapterIndex);
  // Finished/lost sites keep their real chapter progress instead of jumping
  // to 100%: a story cut short shows a partial bar.
  const pct = Math.round((chapterDone / chapters) * 100);
  const complete = chapterDone >= chapters;
  const progressLabel = finished
    ? complete
      ? `All ${chapters} chapters uncovered`
      : "Story cut short"
    : `Chapter ${Math.min(chapters, chapterIndex + 1)} of ${chapters}`;
  return (
    <article
      className="obs-mystery-card"
      data-kind={site.kind}
      data-state={active ? "active" : "finished"}
    >
      <div className="obs-mystery-head">
        <span className="obs-badge" data-kind={site.kind}>
          <Compass size={12} aria-hidden="true" />
          {SITE_KIND_LABELS[site.kind] ?? site.kind}
        </span>
        {finished && (
          <span
            className="obs-mystery-state"
            data-lost={lost ? "true" : "false"}
          >
            {lost ? "Lost" : "Resolved"}
          </span>
        )}
      </div>
      <h3>{site.title}</h3>
      <p className="obs-mystery-where">
        {star?.name ?? site.starId} · {owner}
      </p>
      <div className="obs-almanac-progress-label">
        <span>{progressLabel}</span>
        <b>{pct}%</b>
      </div>
      <div
        className="obs-meter"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={`${site.title} chapter progress`}
      >
        <i
          data-tone={lost ? "danger" : finished ? "calm" : "gold"}
          style={{ "--fill": `${pct}%` } as CSSProperties}
        />
      </div>
      <p className="obs-mystery-meta">
        Last heard Year {Math.floor(site.lastYear)}
        {Math.floor(site.startedYear) !== Math.floor(site.lastYear)
          ? ` · Began Year ${Math.floor(site.startedYear)}`
          : ""}
      </p>
      {site.outcome && <p className="obs-mystery-outcome">{site.outcome}</p>}
      <button
        type="button"
        className="obs-battle-link"
        onClick={() => onLocateStar(site.starId)}
      >
        {star?.name ?? site.starId}{" "}
        <ArrowUpRight size={13} aria-hidden="true" />
      </button>
    </article>
  );
}

/**
 * Mysteries tab: active anomalies, archaeology digs and The Silence, followed
 * by resolved or lost sites kept in the almanac.
 */
export default function AlmanacMysteries({
  sim,
  onLocateStar,
}: {
  sim: Simulation;
  onLocateStar: (starId: string) => void;
}) {
  const active = activeSites(sim);
  const activeIds = new Set(active.map((site) => site.id));
  const finished = (Array.isArray(sim.sites) ? sim.sites : [])
    .filter((site) => !activeIds.has(site.id))
    .sort(
      (a, b) =>
        b.lastYear - a.lastYear ||
        b.startedYear - a.startedYear ||
        a.id.localeCompare(b.id),
    );

  return (
    <div className="obs-almanac-mysteries">
      <section aria-label="Active mysteries">
        <div className="obs-almanac-section-head">
          <h2>Active mysteries</h2>
          <small>
            {active.length
              ? `${active.length} ${active.length === 1 ? "mystery" : "mysteries"} unfolding`
              : "Nothing stirring"}
          </small>
        </div>
        {active.length ? (
          <div className="obs-mystery-grid">
            {active.map((site) => (
              <SiteCard
                key={site.id}
                sim={sim}
                site={site}
                active
                onLocateStar={onLocateStar}
              />
            ))}
          </div>
        ) : (
          <p className="obs-empty" role="status">
            No mysteries stir in this galaxy yet. Strange signals, buried ruins
            and older stories will surface as the ages pass.
          </p>
        )}
      </section>

      <section className="obs-mystery-finished" aria-label="Finished mysteries">
        <div className="obs-almanac-section-head">
          <h2>Resolved &amp; lost</h2>
          <small>{finished.length ? `${finished.length} kept in the record` : "Nothing finished yet"}</small>
        </div>
        {finished.length ? (
          <div className="obs-mystery-grid">
            {finished.map((site) => (
              <SiteCard
                key={site.id}
                sim={sim}
                site={site}
                active={false}
                onLocateStar={onLocateStar}
              />
            ))}
          </div>
        ) : (
          <p className="obs-empty" role="status">
            Finished mysteries will be remembered here — whether solved or lost.
          </p>
        )}
      </section>
    </div>
  );
}
