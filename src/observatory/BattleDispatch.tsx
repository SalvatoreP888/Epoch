import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  MapPin,
  Radio,
  X,
  Zap,
} from "lucide-react";
import type { SimEvent, Simulation } from "../sim";
import { eraOf } from "../crisis";
import { powerRankings } from "../story";
import { playAlertTier, type AlertTier } from "./audio";

const DISPATCH_THROTTLE_MS = 2500;
const TOAST_LIFETIME_MS = 7000;
const MAX_TOASTS = 2;
const CHATTER_INTERVAL_MS = 5000;

interface PendingDispatch {
  event: SimEvent;
  tier: AlertTier;
}

interface DispatchToast {
  key: number;
  event: SimEvent;
  tier: AlertTier;
}

interface ChatterLine {
  channel: string;
  text: string;
}

const TIER_META: Record<
  AlertTier,
  { label: string; icon: typeof Radio }
> = {
  1: { label: "Bulletin", icon: Radio },
  2: { label: "Important", icon: Bell },
  3: { label: "Urgent", icon: AlertTriangle },
  4: { label: "World-shaking", icon: Zap },
};

/** Highest event/entity id already present when the alert watcher attaches. */
function baselineOf(sim: Simulation): number {
  let base = Number.isFinite(sim.nextId) ? sim.nextId - 1 : 0;
  for (const event of sim.events ?? []) {
    if (Number.isFinite(event.id) && event.id > base) base = event.id;
  }
  return Math.max(0, base);
}

/** Only big, story-worthy events earn a dispatch toast. */
export function isWorthyEvent(event: SimEvent): boolean {
  if (!event || !Number.isFinite(event.id)) return false;
  switch (event.type) {
    case "crisis":
    case "leader":
    case "event":
    case "founding":
    case "god":
      return true;
    case "diplomacy": {
      const kind = event.diplomacy?.kind;
      return kind === "war" || kind === "truce";
    }
    case "conflict": {
      const msg = event.message ?? "";
      if (
        /could not land|could not deliver supplies|stood down at .*lost without a friendly terminal/i.test(
          msg,
        )
      )
        return false;
      return /captured|suppress|battle|siege|landed|destroyed|defen[cs]e/i.test(
        msg,
      );
    }
    default:
      return false;
  }
}

/** Tier mapping: 1 info, 2 important, 3 urgent, 4 world-shaking. */
export function dispatchTier(event: SimEvent): AlertTier {
  const msg = event.message ?? "";
  if (event.type === "crisis") {
    if (/has been broken|galaxy endures|defeated/i.test(msg)) return 4;
    return 3;
  }
  if (event.type === "event") {
    if (/answers the Silence/i.test(msg)) return 4;
    return 1;
  }
  if (event.type === "diplomacy") {
    const kind = event.diplomacy?.kind;
    if (kind === "war") return 3;
    if (kind === "truce") return 2;
    return 1;
  }
  if (event.type === "conflict") {
    if (/captured\s+/i.test(msg)) return 3;
    return 2;
  }
  if (event.type === "leader") return 2;
  return 1;
}

export function eventKicker(event: SimEvent): string {
  const msg = event.message ?? "";
  if (event.type === "diplomacy") {
    const kind = event.diplomacy?.kind;
    if (kind === "war") return "War declared";
    if (kind === "truce") return "Armistice";
    return "Diplomacy";
  }
  if (event.type === "conflict") {
    if (/captured\s+/i.test(msg)) return "System captured";
    if (/suppress/i.test(msg)) return "Siege";
    if (/landed\s+/i.test(msg)) return "Landing";
    return "Battle";
  }
  switch (event.type) {
    case "crisis":
      return /has been broken|galaxy endures/i.test(msg)
        ? "Crisis defeated"
        : /enters the Age/i.test(msg)
          ? "New era"
          : "Crisis";
    case "leader":
      return "Leader";
    case "event":
      return "Event";
    case "founding":
      return "Founding";
    case "god":
      return "Intervention";
    default:
      return event.type;
  }
}

export function truncateHeadline(text: string, max = 110): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function chatterFor(sim: Simulation, step: number): ChatterLine {
  const newest = sim.events?.[0];
  const eventStar = newest?.starId
    ? sim.stars.find((star) => star.id === newest.starId)
    : undefined;
  const fallbackStar =
    sim.stars.length > 0
      ? sim.stars[(step * 37 + 11) % sim.stars.length]
      : undefined;
  const star = eventStar ?? fallbackStar;
  const starName = star?.name ?? "the rim";
  const factions = sim.factions ?? [];
  const faction =
    factions.length > 0
      ? factions[(step * 7 + 3) % factions.length]
      : undefined;
  let rankings: ReturnType<typeof powerRankings> = [];
  try {
    rankings = powerRankings(sim);
  } catch {
    rankings = [];
  }
  const topFaction = rankings[0]
    ? factions.find((candidate) => candidate.id === rankings[0].factionId) ??
      factions[rankings[0].factionId]
    : undefined;
  let eraName = "the long future";
  try {
    eraName = eraOf(sim).name;
  } catch {
    /* keep fallback era wording */
  }
  const year = Math.floor(Number.isFinite(sim.year) ? sim.year : 0);
  const templates: ChatterLine[] = [
    {
      channel: "Traffic control",
      text: `Heavy convoy movement reported near ${starName}.`,
    },
    {
      channel: "Fleet command",
      text: `Engagement logged at ${starName}.`,
    },
    {
      channel: "Court bulletin",
      text: `${faction?.name ?? "The ruling"} throne reacts to the latest news.`,
    },
    {
      channel: "Rim relay",
      text: `${topFaction?.name ?? "No empire"} holds the lead in the power rankings.`,
    },
    {
      channel: "Trade desk",
      text: `Ports near ${starName} report busy docks.`,
    },
    {
      channel: "Night desk",
      text: `Year ${year}: ${eraName} rolls on across the stars.`,
    },
  ];
  let pool = templates;
  if (newest?.type === "conflict") {
    pool = [templates[1], templates[0], templates[4], templates[5]];
  } else if (newest?.type === "diplomacy") {
    pool = [templates[2], templates[3], templates[5], templates[0]];
  } else if (newest?.type === "crisis") {
    pool = [templates[1], templates[5], templates[2], templates[3]];
  } else if (newest?.type === "leader") {
    pool = [templates[2], templates[5], templates[0], templates[1]];
  }
  return pool[Math.abs(step) % pool.length];
}

/**
 * Battle dispatch feed: watches for newly logged, story-worthy sim events,
 * throttles/coalesces them into at most one toast every ~2.5s (max 2 stacked),
 * plays a tiered earcon and renders a rotating radio-chatter line. Events that
 * existed before load (or while the feed was paused) are skipped.
 */
export default function BattleDispatch({
  sim,
  active,
  soundEnabled,
  onLocateStar,
  resetKey,
}: {
  sim: Simulation;
  /** Feed runs only while true (hidden in photo mode / dialogs). */
  active: boolean;
  soundEnabled: boolean;
  onLocateStar: (starId: string) => void;
  /** Changes when a new galaxy epoch starts so the baseline resets. */
  resetKey: number;
}) {
  const [toasts, setToasts] = useState<DispatchToast[]>([]);
  const [chatter, setChatter] = useState<ChatterLine>(() =>
    chatterFor(sim, 0),
  );

  const simRef = useRef(sim);
  simRef.current = sim;
  const activeRef = useRef(active);
  activeRef.current = active;
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const locateRef = useRef(onLocateStar);
  locateRef.current = onLocateStar;

  const lastSeenRef = useRef<number>(baselineOf(sim));
  const pendingRef = useRef<PendingDispatch | null>(null);
  const lastShownAtRef = useRef(0);
  const uidRef = useRef(0);
  const flushTimerRef = useRef<number | null>(null);
  const dismissTimersRef = useRef<Set<number>>(new Set());
  const previousResetRef = useRef(resetKey);
  const chatterStepRef = useRef(0);

  const tryEmitRef = useRef<() => void>(() => {});
  const scheduleFlushRef = useRef<(delay: number) => void>(() => {});

  scheduleFlushRef.current = (delay: number) => {
    if (flushTimerRef.current !== null) return;
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      tryEmitRef.current();
    }, Math.max(0, delay));
  };

  tryEmitRef.current = () => {
    const pending = pendingRef.current;
    if (!pending || !activeRef.current) return;
    const now = performance.now();
    const wait =
      lastShownAtRef.current > 0
        ? DISPATCH_THROTTLE_MS - (now - lastShownAtRef.current)
        : 0;
    if (wait > 0) {
      scheduleFlushRef.current(wait + 20);
      return;
    }
    pendingRef.current = null;
    lastShownAtRef.current = now;
    const item: DispatchToast = {
      key: ++uidRef.current,
      event: pending.event,
      tier: pending.tier,
    };
    setToasts((previous) => [
      ...previous.slice(-(MAX_TOASTS - 1)),
      item,
    ]);
    playAlertTier(pending.tier, soundRef.current);
    const timer = window.setTimeout(() => {
      dismissTimersRef.current.delete(timer);
      setToasts((previous) =>
        previous.filter((toast) => toast.key !== item.key),
      );
    }, TOAST_LIFETIME_MS);
    dismissTimersRef.current.add(timer);
  };

  // New epoch (or new save) resets the baseline and clears pending alerts.
  useEffect(() => {
    if (previousResetRef.current === resetKey) return;
    previousResetRef.current = resetKey;
    lastSeenRef.current = baselineOf(simRef.current);
    pendingRef.current = null;
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    setToasts([]);
  }, [resetKey]);

  // Rotate radio chatter at most once every 5 seconds, snapshotting facts at
  // the tick so fast-forwarded years cannot make the line flicker.
  useEffect(() => {
    const id = window.setInterval(() => {
      chatterStepRef.current = (chatterStepRef.current + 1) % 12;
      setChatter(chatterFor(simRef.current, chatterStepRef.current));
    }, CHATTER_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(
    () => () => {
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      for (const timer of dismissTimersRef.current) {
        window.clearTimeout(timer);
      }
      dismissTimersRef.current.clear();
    },
    [],
  );

  // Runs after every render: App re-renders while the simulation ticks, so
  // new events are picked up within a frame or two without extra timers.
  useEffect(() => {
    const current = simRef.current;
    if (!activeRef.current) {
      lastSeenRef.current = Math.max(
        lastSeenRef.current,
        baselineOf(current),
      );
      pendingRef.current = null;
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      setToasts((previous) => (previous.length ? [] : previous));
      return;
    }
    const baseline = lastSeenRef.current;
    const latest = baselineOf(current);
    if (latest < baseline) {
      // A different simulation replaced the old one.
      lastSeenRef.current = latest;
      pendingRef.current = null;
      setToasts((previous) => (previous.length ? [] : previous));
      return;
    }
    if (latest === baseline) {
      tryEmitRef.current();
      return;
    }
    const fresh: SimEvent[] = [];
    for (const event of current.events ?? []) {
      if (event.id > baseline && isWorthyEvent(event)) fresh.push(event);
    }
    lastSeenRef.current = latest;
    // Oldest first so ties within the same bucket keep the newest candidate.
    fresh.sort((a, b) => a.id - b.id);
    for (const event of fresh) {
      const tier = dispatchTier(event);
      const pending = pendingRef.current;
      if (
        !pending ||
        tier > pending.tier ||
        (tier === pending.tier && event.id >= pending.event.id)
      ) {
        pendingRef.current = { event, tier };
      }
    }
    tryEmitRef.current();
  });

  const dismiss = (key: number) => {
    setToasts((previous) => previous.filter((toast) => toast.key !== key));
  };

  if (!active) return null;

  return (
    <div className="obs-dispatch-zone">
      <div className="obs-radio-chatter" aria-label="Radio chatter">
        <Radio size={12} aria-hidden="true" />
        <span className="obs-radio-text">
          <b>«{chatter.channel}»</b> {chatter.text}
        </span>
      </div>
      <div
        className="obs-dispatch-toasts"
        role="region"
        aria-label="Battle dispatch alerts"
        aria-live="polite"
      >
        {toasts.map((toast) => {
          const meta = TIER_META[toast.tier];
          const Icon = meta.icon;
          const star = toast.event.starId
            ? sim.stars.find((candidate) => candidate.id === toast.event.starId)
            : undefined;
          return (
            <article
              key={toast.key}
              className="obs-dispatch-toast"
              data-tier={toast.tier}
              data-has-action={toast.event.starId ? "true" : "false"}
            >
              <header className="obs-dispatch-head">
                <span className="obs-dispatch-tier">
                  <Icon size={13} aria-hidden="true" />
                  {meta.label}
                </span>
                <p className="obs-dispatch-kicker">
                  {eventKicker(toast.event)} · Year{" "}
                  {Math.floor(toast.event.year)}
                  {star ? ` · ${star.name}` : ""}
                </p>
                <button
                  type="button"
                  className="obs-dispatch-close"
                  aria-label="Dismiss alert"
                  onClick={() => dismiss(toast.key)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </header>
              <p className="obs-dispatch-message">
                {truncateHeadline(toast.event.message, 110)}
              </p>
              {toast.event.starId && (
                <div className="obs-dispatch-actions">
                  <button
                    type="button"
                    className="obs-dispatch-look"
                    onClick={() => {
                      const starId = toast.event.starId;
                      if (starId) locateRef.current(starId);
                      dismiss(toast.key);
                    }}
                  >
                    <MapPin size={12} aria-hidden="true" />
                    Look here
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
