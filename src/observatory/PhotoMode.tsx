import { useEffect, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import type { Simulation } from "../sim";
import { eraOf } from "../crisis";
import { downloadShareCard } from "./shareCard";

/**
 * Minimal floating overlay for photo mode. The heavy HUD (header, rail, clock,
 * deck, toolbars) is hidden via the `.obs-photo-mode` root class; only this
 * caption + two buttons stay, and pointer-events pass through to the map.
 */
export default function PhotoModeOverlay({
  sim,
  championId,
  onExit,
}: {
  sim: Simulation;
  championId: number | null;
  onExit: () => void;
}) {
  const [status, setStatus] = useState("");
  const timerRef = useRef<number | null>(null);
  const exitRef = useRef<HTMLButtonElement>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  // Photo mode should be keyboard-safe: focus lands on the Exit pill (App
  // restores the previously focused control when photo mode closes).
  useEffect(() => {
    const focusExit = () => exitRef.current?.focus({ preventScroll: true });
    focusExit();
    const raf = requestAnimationFrame(focusExit);
    return () => cancelAnimationFrame(raf);
  }, []);

  const showStatus = (message: string) => {
    setStatus(message);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setStatus("");
      timerRef.current = null;
    }, 3200);
  };

  let eraName = "The long future";
  try {
    eraName = eraOf(sim).name;
  } catch {
    /* keep fallback */
  }

  const saveCard = () => {
    void downloadShareCard(sim, championId).then((ok) => {
      showStatus(ok ? "Share card saved" : "Could not save share card");
    });
  };

  return (
    <div className="obs-photo-overlay" data-photo-overlay>
      <div className="obs-photo-caption">
        <span className="obs-photo-brand">EPOCH · GALAXY OBSERVER</span>
        <b>Year {Math.floor(sim.year)}</b>
        <span className="obs-photo-era">{eraName}</span>
      </div>
      <div className="obs-photo-actions">
        <span className="obs-photo-status" role="status" aria-live="polite">
          {status}
        </span>
        <button
          type="button"
          className="obs-photo-save"
          onClick={saveCard}
          title="Save a 1200×675 summary image of this moment"
        >
          <Download size={15} aria-hidden="true" />
          Save share card
        </button>
        <button
          ref={exitRef}
          type="button"
          className="obs-photo-exit"
          onClick={onExit}
          autoFocus
        >
          <X size={14} aria-hidden="true" />
          Exit photo mode (Esc)
        </button>
      </div>
    </div>
  );
}
