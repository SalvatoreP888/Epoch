import { useState } from "react";
import { Check, FlaskConical, LockKeyhole, Rocket } from "lucide-react";
import {
  nextPropulsionTech,
  researchAvailability,
  queueResearch,
  resourceLabels,
  resourceUnits,
  shipSpeed,
  type Simulation,
  type Tech,
} from "../sim";
import { formatTonnes } from "../persistence";
import { eta } from "./time";

const categories: Tech["category"][] = [
  "Propulsion",
  "Industry",
  "Society",
  "Warfare",
];
const speedLabel = (speed: number) =>
  speed.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " ly per year";

function projectState(sim: Simulation, tech: Tech) {
  if (sim.research.completed.includes(tech.id))
    return { key: "complete", label: "Discovered" };
  if (sim.research.active === tech.id)
    return { key: "active", label: "Researching" };
  if (tech.prerequisites.some((id) => !sim.research.completed.includes(id)))
    return { key: "locked", label: "Locked" };
  return { key: "available", label: "Unlocked" };
}

export default function Research({
  sim,
  sandbox,
  compact,
  paused,
  onNotice,
  onMutate,
}: {
  sim: Simulation;
  sandbox: boolean;
  compact: boolean;
  paused: boolean;
  onNotice: (message: string) => void;
  onMutate?: () => void;
}) {
  const [catalog, setCatalog] = useState<"propulsion" | "all">("propulsion");
  const [selection, setSelection] = useState("");
  const drives = sim.techs.filter((tech) => tech.cruiseSpeed !== undefined);
  const visible = catalog === "propulsion" ? drives : sim.techs;
  const active = sim.techs.find((tech) => tech.id === sim.research.active);
  const next = nextPropulsionTech(sim);
  const selected =
    visible.find((tech) => tech.id === selection) ??
    visible.find((tech) => tech.id === active?.id) ??
    next ??
    drives[drives.length - 1];
  const speed = shipSpeed(sim);
  const current =
    drives.find((tech) => tech.cruiseSpeed === speed)?.name ?? "Initial drive";
  const availability = researchAvailability(sim, selected);
  const ready = "lab" in availability;
  const nextAvailability = next && researchAvailability(sim, next);
  const waiting =
    nextAvailability && "message" in nextAvailability
      ? nextAvailability.message
      : undefined;
  const state = projectState(sim, selected);
  const percent = Math.round(sim.research.progress * 100);
  const projectCosts = Object.entries(selected.cost).filter(
    ([, value]) => value > 0,
  );

  const detail = (
    <section
      className="obs-project-detail"
      id="research-project-detail"
      aria-label="Project details"
    >
      <div className="obs-project-detail-heading">
        <span className="obs-field-label">
          {selected.category} · Tier {selected.tier}
        </span>
        <h2>{selected.name}</h2>
        <p>{selected.description}</p>
      </div>
      <dl className="obs-project-costs">
        {selected.cruiseSpeed && (
          <div>
            <dt>Cruise speed</dt>
            <dd>{speedLabel(selected.cruiseSpeed)}</dd>
          </div>
        )}
        <div>
          <dt>Research time</dt>
          <dd>{selected.duration} sim. yr</dd>
        </div>
        {projectCosts.map(([key, value]) => {
          const resource = key as keyof Tech["cost"];
          return (
            <div key={key}>
              <dt>{resourceLabels[resource]}</dt>
              <dd>
                {formatTonnes(value)} {resourceUnits[resource]}
              </dd>
            </div>
          );
        })}
      </dl>
      {selected.prerequisites.length > 0 && (
        <div className="obs-project-prerequisites">
          <span className="obs-field-label">Prerequisites</span>
          <ul>
            {selected.prerequisites.map((id) => {
              const done = sim.research.completed.includes(id);
              const Icon = done ? Check : LockKeyhole;
              return (
                <li key={id}>
                  <Icon size={14} aria-hidden="true" />
                  {sim.techs.find((tech) => tech.id === id)?.name}
                  <span className="obs-sr">
                    {done ? "discovered" : "required"}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {sandbox && state.key !== "complete" && state.key !== "active" && (
        <>
          <button
            className="obs-action obs-primary-action"
            disabled={!ready}
            onClick={() => {
              const result = queueResearch(sim, selected.id);
              if (result.ok) onMutate?.();
              onNotice(result.message);
            }}
          >
            <FlaskConical size={16} aria-hidden="true" /> Begin research
          </button>
          {!ready && (
            <p className="obs-project-blocker">{availability.message}</p>
          )}
        </>
      )}
      {state.key === "complete" && (
        <p className="obs-project-state">
          <Check size={15} aria-hidden="true" /> Discovered
        </p>
      )}
      {state.key === "active" && (
        <p className="obs-project-state">
          {percent}% researched{paused ? " · Paused" : ""}
        </p>
      )}
    </section>
  );

  function node(tech: Tech) {
    const techState = projectState(sim, tech);
    const chosen = compact ? selection === tech.id : selected.id === tech.id;
    return (
      <li key={tech.id} data-state={techState.key}>
        <button
          className="obs-research-node"
          aria-pressed={compact ? undefined : chosen}
          aria-expanded={compact ? chosen : undefined}
          aria-controls={chosen ? "research-project-detail" : undefined}
          onClick={() => setSelection(compact && chosen ? "" : tech.id)}
        >
          {tech.cruiseSpeed ? (
            <Rocket size={18} aria-hidden="true" />
          ) : (
            <FlaskConical size={17} aria-hidden="true" />
          )}
          <span className="obs-research-node-name">
            <strong>{tech.name}</strong>
            <span>
              {tech.cruiseSpeed
                ? speedLabel(tech.cruiseSpeed)
                : tech.duration + " sim. yr"}
            </span>
          </span>
          <span className="obs-research-node-state">{techState.label}</span>
        </button>
        {compact && chosen && detail}
      </li>
    );
  }

  return (
    <section className="obs-records obs-research-page">
      <header className="obs-page-heading">
        <div>
          <h1>Research</h1>
          <p>
            {sandbox
              ? "Choose projects for Sol’s research institute."
              : "Sol researches drives automatically in Observer mode."}
          </p>
        </div>
      </header>
      <div className="obs-drive-summary">
        <div className="obs-current-drive">
          <span className="obs-field-label">Current Terran drive</span>
          <strong>{current}</strong>
          <span>{speedLabel(speed)}</span>
        </div>
        <div className="obs-drive-status">
          <span className="obs-field-label">
            {active
              ? "Active project"
              : next
                ? "Next propulsion project"
                : "Propulsion complete"}
          </span>
          <strong>
            {active?.name ?? next?.name ?? "Warp drive available"}
          </strong>
          {active ? (
            <>
              <progress
                value={sim.research.progress}
                max={1}
                aria-label={active.name + " progress"}
              />
              <p>
                {percent}% complete ·{" "}
                {paused
                  ? "Paused"
                  : eta(
                      Math.max(
                        0,
                        (1 - sim.research.progress) * active.duration,
                      ),
                    ) + " remaining"}
              </p>
            </>
          ) : next ? (
            <p>
              {waiting ??
                (sandbox
                  ? "Select a project to begin research."
                  : paused
                    ? "Ready when the clock resumes."
                    : "Ready to begin.")}
            </p>
          ) : (
            <p>New Terran crossings can use Warp.</p>
          )}
        </div>
        {next?.cruiseSpeed && (
          <div className="obs-drive-next">
            <span className="obs-field-label">Next cruise speed</span>
            <strong>{speedLabel(next.cruiseSpeed)}</strong>
          </div>
        )}
      </div>
      <div
        className="obs-research-navigation"
        role="group"
        aria-label="Research catalog"
      >
        <button
          aria-pressed={catalog === "propulsion"}
          onClick={() => setCatalog("propulsion")}
        >
          Propulsion
        </button>
        <button
          aria-pressed={catalog === "all"}
          onClick={() => setCatalog("all")}
        >
          All technology
        </button>
      </div>
      <div className="obs-research-layout">
        <div className="obs-research-catalog">
          {catalog === "propulsion" ? (
            <ol className="obs-drive-path" aria-label="Propulsion path">
              {drives.map(node)}
            </ol>
          ) : (
            categories.map((category) => (
              <section className="obs-research-category" key={category}>
                <h2>{category}</h2>
                <ul>
                  {sim.techs
                    .filter((tech) => tech.category === category)
                    .map(node)}
                </ul>
              </section>
            ))
          )}
        </div>
        {!compact && detail}
      </div>
    </section>
  );
}
