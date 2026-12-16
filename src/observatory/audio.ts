/**
 * Tiny synth earcons for battle dispatches — no audio files, no dependencies.
 *
 * The AudioContext is created lazily and only after a user gesture primes it
 * (or a dispatch tries to play), so autoplay policies never log warnings on
 * load. Every entry point swallows audio errors: sound must never break play.
 */

export type AlertTier = 1 | 2 | 3 | 4;

const SOUND_KEY = "epoch-sound";
const MASTER_GAIN = 0.045;

let enabledCache: boolean | null = null;
let ctx: AudioContext | null = null;

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Storage may be unavailable (private mode); keep the session value. */
  }
}

/** Default is on; sound only starts after a user gesture. Persisted as "1"/"0". */
export function readSoundEnabled(): boolean {
  return storageGet(SOUND_KEY) !== "0";
}

export function isSoundEnabled(): boolean {
  if (enabledCache === null) enabledCache = readSoundEnabled();
  return enabledCache;
}

/** Persist the preference and, when enabling, prime the context inside the gesture. */
export function setSoundEnabled(enabled: boolean): void {
  enabledCache = enabled;
  storageSet(SOUND_KEY, enabled ? "1" : "0");
  if (enabled) primeSound();
}

function audioCtor(): typeof AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    const w = window as typeof window & {
      webkitAudioContext?: typeof AudioContext;
    };
    return w.AudioContext ?? w.webkitAudioContext ?? null;
  } catch {
    return null;
  }
}

function getContext(): AudioContext | null {
  try {
    if (ctx) {
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      return ctx;
    }
    const Ctor = audioCtor();
    if (!Ctor) return null;
    ctx = new Ctor();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

/** Call from a user gesture (pointerdown/keydown) to unlock audio quietly. */
export function primeSound(): void {
  try {
    if (!isSoundEnabled()) return;
    const context = getContext();
    if (context && context.state === "suspended") {
      void context.resume().catch(() => {});
    }
  } catch {
    /* Never let audio break input handling. */
  }
}

interface ToneSpec {
  freq: number;
  start: number;
  duration: number;
  type?: OscillatorType;
  gain?: number;
  endFreq?: number;
}

function scheduleTone(context: AudioContext, spec: ToneSpec): void {
  const {
    freq,
    start,
    duration,
    type = "sine",
    gain = MASTER_GAIN,
    endFreq,
  } = spec;
  const osc = context.createOscillator();
  const envelope = context.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freq), start);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, endFreq),
      start + duration,
    );
  }
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + 0.018);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(envelope);
  envelope.connect(context.destination);
  osc.start(start);
  osc.stop(start + duration + 0.03);
}

function playPattern(context: AudioContext, tier: AlertTier): void {
  const t = context.currentTime + 0.02;
  if (tier >= 4) {
    // Deep knell: two low strikes with a hollow fifth, long decay.
    scheduleTone(context, {
      freq: 110,
      endFreq: 82,
      start: t,
      duration: 1.05,
      type: "sine",
      gain: MASTER_GAIN * 1.35,
    });
    scheduleTone(context, {
      freq: 164.8,
      start: t,
      duration: 0.8,
      type: "sine",
      gain: MASTER_GAIN * 0.55,
    });
    scheduleTone(context, {
      freq: 98,
      start: t + 0.42,
      duration: 1.25,
      type: "sine",
      gain: MASTER_GAIN * 1.15,
    });
    scheduleTone(context, {
      freq: 146.8,
      start: t + 0.42,
      duration: 0.9,
      type: "sine",
      gain: MASTER_GAIN * 0.45,
    });
    return;
  }
  if (tier === 3) {
    // Urgent triad alarm.
    const notes = [880, 660, 988];
    notes.forEach((freq, index) => {
      scheduleTone(context, {
        freq,
        start: t + index * 0.11,
        duration: 0.14,
        type: "triangle",
        gain: MASTER_GAIN * 0.9,
      });
    });
    scheduleTone(context, {
      freq: 880,
      start: t + 0.38,
      duration: 0.2,
      type: "triangle",
      gain: MASTER_GAIN * 0.6,
    });
    return;
  }
  if (tier === 2) {
    // Important two-tone.
    scheduleTone(context, {
      freq: 523.25,
      start: t,
      duration: 0.13,
      type: "sine",
      gain: MASTER_GAIN,
    });
    scheduleTone(context, {
      freq: 783.99,
      start: t + 0.13,
      duration: 0.22,
      type: "sine",
      gain: MASTER_GAIN,
    });
    return;
  }
  // Tier 1: quiet info blip.
  scheduleTone(context, {
    freq: 659.25,
    start: t,
    duration: 0.09,
    type: "sine",
    gain: MASTER_GAIN * 0.8,
  });
}

/** Play one of four tiered earcons. Silently does nothing when muted/unsupported. */
export function playAlertTier(
  tier: AlertTier | number,
  enabled: boolean = isSoundEnabled(),
): void {
  try {
    if (!enabled) return;
    const context = getContext();
    if (!context || context.state === "closed") return;
    if (context.state === "suspended") {
      void context.resume().catch(() => {});
    }
    const clamped: AlertTier =
      tier >= 4 ? 4 : tier === 3 ? 3 : tier === 2 ? 2 : 1;
    playPattern(context, clamped);
  } catch {
    /* Audio is a garnish — never interrupt the simulation. */
  }
}
