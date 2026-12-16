import {
  BookMarked,
  BookOpen,
  Camera,
  Clapperboard,
  Eye,
  FlaskConical,
  History,
  Orbit,
  Pause,
  Play,
  Save,
  Settings,
  Shapes,
  Telescope,
  Waypoints,
} from "lucide-react";
import type { Simulation } from "../sim";
import { eraOf } from "../crisis";

export type View =
  | "Galaxy"
  | "Civilizations"
  | "Logistics"
  | "Chronicle"
  | "Research"
  | "Almanac";

const sections = [
  { id: "Galaxy", label: "Atlas", icon: Orbit },
  { id: "Civilizations", label: "Civilizations", icon: Shapes },
  { id: "Logistics", label: "Fleets", icon: Waypoints },
  { id: "Chronicle", label: "Chronicle", icon: History },
  { id: "Research", label: "Research", icon: FlaskConical },
  { id: "Almanac", label: "Almanac", icon: BookMarked },
] as const;

export function Header({
  view,
  onView,
  sandbox,
  onSettings,
}: {
  view: View;
  onView: (view: View) => void;
  sandbox: boolean;
  onSettings: () => void;
}) {
  return (
    <header className="obs-header">
      <button
        className="obs-brand"
        onClick={() => onView("Galaxy")}
        aria-label="EPOCH galaxy home"
      >
        <span className="obs-emblem" aria-hidden="true">
          <i />
          <b>✦</b>
        </span>
        <span>EPOCH</span>
      </button>
      <span className="obs-brand-name">Observatory</span>
      <nav aria-label="Main navigation">
        {sections.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => onView(id)}
              aria-current={view === id ? "page" : undefined}
              aria-label={label}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
      </nav>
      <div className="obs-header-end">
        <span className="obs-mode">
          {sandbox ? <Telescope size={16} /> : <Eye size={16} />}
          {sandbox ? "Sandbox" : "Observer"}
        </span>
        <button
          className="obs-settings"
          onClick={onSettings}
          aria-label="Settings"
          title="Observatory settings"
        >
          <Settings size={18} />
        </button>
      </div>
    </header>
  );
}

export function TimeControls({
  year,
  paused,
  speed,
  onPause,
  onSpeed,
  onSave,
  onHelp,
  sim,
  onPhoto,
  onTimelapse,
}: {
  year: number;
  paused: boolean;
  speed: number;
  onPause: () => void;
  onSpeed: (speed: number) => void;
  onSave: () => void;
  onHelp: () => void;
  /** Optional simulation: when present, the real era name/blurb is shown. */
  sim?: Simulation;
  /** Optional: enter photo mode (hides the HUD). */
  onPhoto?: () => void;
  /** Optional: open the timelapse studio modal. */
  onTimelapse?: () => void;
}) {
  const realEra = sim ? eraOf(sim) : undefined;
  const era =
    realEra?.name ??
    (year < 2250
      ? "The first light era"
      : year < 2400
        ? "The long crossing"
        : year < 2700
          ? "The age of expansion"
          : "The deep future");
  const eraTitle = realEra ? `${realEra.name} — ${realEra.blurb}` : undefined;
  return (
    <footer
      className="obs-clock"
      data-atlas-obstacle
      aria-label="Simulation time controls"
    >
      <div className="obs-time-readout">
        <span className="obs-live" data-paused={paused}>
          <i />
          {paused ? "Paused" : "Live"}
        </span>
        <span className="obs-year">
          Year <b>{Math.floor(year)}</b>
        </span>
        <span className="obs-era" title={eraTitle}>
          {era}
        </span>
      </div>
      <div className="obs-playback">
        <button
          className="obs-pause"
          onClick={onPause}
          aria-label={paused ? "Resume simulation" : "Pause simulation"}
          title="Play or pause (Space)"
        >
          {paused ? (
            <Play size={15} fill="currentColor" />
          ) : (
            <Pause size={15} fill="currentColor" />
          )}
        </button>
        <div className="obs-speeds" role="group" aria-label="Simulation speed">
          {[1, 10, 100, 1000].map((s) => (
            <button
              key={s}
              aria-pressed={speed === s}
              onClick={() => onSpeed(s)}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>
      <div className="obs-utilities">
        {onPhoto && (
          <button
            onClick={onPhoto}
            aria-label="Photo mode"
            title="Photo mode — hide the HUD"
          >
            <Camera size={16} />
            <span>Photo mode</span>
          </button>
        )}
        {onTimelapse && (
          <button
            onClick={onTimelapse}
            aria-label="Timelapse studio"
            title="Timelapse studio"
          >
            <Clapperboard size={16} />
            <span>Timelapse</span>
          </button>
        )}
        <button onClick={onSave} aria-label="Save" title="Save universe">
          <Save size={15} />
          <span>Save</span>
        </button>
        <button onClick={onHelp} aria-label="How to play" title="Field guide">
          <BookOpen size={16} />
          <span>Field guide</span>
        </button>
      </div>
    </footer>
  );
}
