import { AlertTriangle, ShieldCheck, Sparkles } from "lucide-react";
import type { Simulation } from "../sim";
import { crisisOf, eraOf } from "../crisis";
import { topStories } from "../story";

const KIND_LABELS: Record<string, string> = {
  conflict: "Battle",
  capture: "Capture",
  diplomacy: "Diplomacy",
  founding: "Founding",
  colony: "Colony",
  research: "Discovery",
  god: "Intervention",
  leader: "Leader",
  event: "Event",
  crisis: "Crisis",
};

function importanceTier(importance: number): "high" | "mid" | "low" {
  if (importance >= 9) return "high";
  if (importance >= 7) return "mid";
  return "low";
}

/**
 * Compact "top stories" strip for the Galaxy view. Shows the era, an active or
 * defeated crisis banner when one exists, and the three most important recent
 * almanac entries. Entries tied to a star jump straight to that system.
 */
export default function StoryDirector({
  sim,
  onLocateStar,
}: {
  sim: Simulation;
  onLocateStar: (starId: string) => void;
}) {
  const era = eraOf(sim);
  const stories = topStories(sim, 3);
  const crisis = crisisOf(sim);

  return (
    <section
      className="obs-story-ticker"
      data-atlas-obstacle
      aria-label="Story Director top stories"
    >
      <header className="obs-story-head">
        <span className="obs-story-kicker">
          <Sparkles size={13} aria-hidden="true" /> Story Director
        </span>
        <span className="obs-story-era" title={era.blurb}>
          {era.name}
        </span>
      </header>

      {crisis && (
        <div
          className="obs-story-crisis"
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
            <AlertTriangle size={15} aria-hidden="true" />
          ) : (
            <ShieldCheck size={15} aria-hidden="true" />
          )}
          <span>
            <b>{crisis.kind}</b>{" "}
            {crisis.active
              ? "The galaxy is under threat"
              : crisis.defeatedYear !== undefined
                ? `Defeated in Year ${Math.floor(crisis.defeatedYear)} — the galaxy endures`
                : "Ominous signs stir at the rim"}
          </span>
        </div>
      )}

      {stories.length > 0 ? (
        <ol className="obs-story-list">
          {stories.map((entry) => {
            const star = entry.starId
              ? sim.stars.find((candidate) => candidate.id === entry.starId)
              : undefined;
            const body = (
              <>
                <i
                  className="obs-story-dot"
                  data-kind={entry.kind}
                  data-importance={importanceTier(entry.importance)}
                  aria-hidden="true"
                />
                <span className="obs-story-copy">
                  <b>{entry.headline}</b>
                  <small>
                    {Math.floor(entry.year)} ·{" "}
                    {KIND_LABELS[entry.kind] ?? entry.kind}
                    {star ? ` · ${star.name}` : ""}
                  </small>
                </span>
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
                  <div className="obs-story-static">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="obs-story-quiet">
          The galaxy is quiet... No great tales have been written yet.
        </p>
      )}
    </section>
  );
}
