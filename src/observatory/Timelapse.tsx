import { useEffect, useRef, useState } from "react";
import { Download, Film, Pause, Play, Square } from "lucide-react";
import type { Simulation } from "../sim";
import { eraOf } from "../crisis";
import { hashUnit } from "../simApi";
import {
  timelapseFps,
  type TimelapseFrame,
} from "./timelapseBuffer";

const SPEEDS = [1, 2, 4, 8] as const;

interface ClipSupport {
  ok: boolean;
  mime: string | null;
}

function detectClipSupport(): ClipSupport {
  try {
    if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
      return { ok: false, mime: null };
    }
    const probe = document.createElement("canvas") as HTMLCanvasElement & {
      captureStream?: unknown;
    };
    if (typeof probe.captureStream !== "function") {
      return { ok: false, mime: null };
    }
    // Prefer VP8: it has the widest software encoder support (even headless).
    const candidates = [
      "video/webm;codecs=vp8",
      "video/webm;codecs=vp9",
      "video/webm",
    ];
    let mime: string | null = null;
    for (const candidate of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(candidate)) {
          mime = candidate;
          break;
        }
      } catch {
        /* try next codec */
      }
    }
    return { ok: true, mime };
  } catch {
    return { ok: false, mime: null };
  }
}

/**
 * Timelapse studio: plays back the galaxy's ownership ring buffer on a 2D
 * canvas with play/pause, speed, scrubbing and optional .webm recording.
 * Frames are read through the getter prop so App never re-renders on capture.
 */
export default function Timelapse({
  sim,
  getFrames,
}: {
  sim: Simulation;
  getFrames: () => TimelapseFrame[];
}) {
  const frames = getFrames();
  const [index, setIndex] = useState(0);
  const indexRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [recording, setRecording] = useState(false);
  const [clipNote, setClipNote] = useState("");
  const [support] = useState<ClipSupport>(() => detectClipSupport());

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const getFramesRef = useRef(getFrames);
  getFramesRef.current = getFrames;
  const simRef = useRef(sim);
  simRef.current = sim;
  const recordingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const stopTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const canRetryClipRef = useRef(false);
  const manualStopRef = useRef(false);
  const revokeTimersRef = useRef<Set<number>>(new Set());

  const maxIndex = Math.max(0, frames.length - 1);
  const clampedIndex = Math.min(Math.max(0, index), maxIndex);
  indexRef.current = clampedIndex;
  const hasFrames = frames.length >= 2;
  const currentFrame = frames[clampedIndex];
  const lastFrame = frames[frames.length - 1];
  const firstFrame = frames[0];

  let currentEra = "The long future";
  if (currentFrame) {
    try {
      currentEra = eraOf({ ...sim, year: currentFrame.year }).name;
    } catch {
      /* keep fallback */
    }
  }

  // Clamp the index if the ring buffer shrank (for example after a new epoch).
  useEffect(() => {
    if (index > maxIndex) {
      indexRef.current = maxIndex;
      setIndex(maxIndex);
    }
  }, [index, maxIndex]);

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const list = getFramesRef.current();
    if (!list.length) return;
    const frameIndex = Math.min(Math.max(0, indexRef.current), list.length - 1);
    const frame = list[frameIndex];
    if (!frame) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(260, Math.round(rect.width || 720));
    const cssH = Math.max(140, Math.round(rect.height || (cssW * 9) / 16));
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const pixelW = Math.round(cssW * dpr);
    const pixelH = Math.round(cssH * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Deep-space backdrop.
    const bg = ctx.createLinearGradient(0, 0, cssW, cssH);
    bg.addColorStop(0, "#04070c");
    bg.addColorStop(0.55, "#081120");
    bg.addColorStop(1, "#050a12");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cssW, cssH);
    const glow = ctx.createRadialGradient(
      cssW * 0.5,
      cssH * 0.5,
      0,
      cssW * 0.5,
      cssH * 0.5,
      cssW * 0.6,
    );
    glow.addColorStop(0, "rgba(127, 212, 232, 0.1)");
    glow.addColorStop(0.6, "rgba(127, 212, 232, 0.03)");
    glow.addColorStop(1, "rgba(127, 212, 232, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, cssW, cssH);

    const universe = simRef.current;
    const seed = Number.isFinite(universe.seed) ? universe.seed : 7;
    ctx.fillStyle = "rgba(190, 215, 240, 0.2)";
    for (let i = 0; i < 90; i += 1) {
      const dustX = hashUnit(seed, 201, i) * cssW;
      const dustY = hashUnit(seed, 202, i) * cssH;
      ctx.fillRect(dustX, dustY, 1, 1);
    }

    // Static star positions projected into the canvas with padding.
    const stars = universe.stars ?? [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const star of stars) {
      if (!star || !Number.isFinite(star.x) || !Number.isFinite(star.y)) continue;
      if (star.x < minX) minX = star.x;
      if (star.x > maxX) maxX = star.x;
      if (star.y < minY) minY = star.y;
      if (star.y > maxY) maxY = star.y;
    }
    if (!Number.isFinite(minX)) {
      minX = -1;
      maxX = 1;
      minY = -1;
      maxY = 1;
    }
    const padX = cssW * 0.06;
    const padTop = cssH * 0.13;
    const padBottom = cssH * 0.15;
    const spanX = Math.max(1e-6, maxX - minX);
    const spanY = Math.max(1e-6, maxY - minY);
    const innerW = Math.max(1, cssW - padX * 2);
    const innerH = Math.max(1, cssH - padTop - padBottom);
    const scale = Math.min(innerW / spanX, innerH / spanY);
    const offsetX = padX + (innerW - spanX * scale) / 2;
    const offsetY = padTop + (innerH - spanY * scale) / 2;

    let owned = 0;
    let livingStars = 0;
    for (let i = 0; i < stars.length; i += 1) {
      const star = stars[i];
      if (!star || !Number.isFinite(star.x) || !Number.isFinite(star.y)) continue;
      const x = offsetX + (star.x - minX) * scale;
      const y = offsetY + (maxY - star.y) * scale;
      const owner = frame.owners[i];
      if (owner === -2) {
        ctx.strokeStyle = "rgba(255, 90, 60, 0.5)";
        ctx.lineWidth = 1;
        const arm = 2.2;
        ctx.beginPath();
        ctx.moveTo(x - arm, y - arm);
        ctx.lineTo(x + arm, y + arm);
        ctx.moveTo(x + arm, y - arm);
        ctx.lineTo(x - arm, y + arm);
        ctx.stroke();
        continue;
      }
      if (owner === undefined || owner < 0) {
        ctx.fillStyle = "rgba(147, 161, 181, 0.45)";
        ctx.beginPath();
        ctx.arc(x, y, 1.4, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      owned += 1;
      livingStars += 1;
      const color = frame.colors[owner] ?? "#7fd4e8";
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#7fd4e8";
      try {
        ctx.fillStyle = color;
      } catch {
        /* keep fallback */
      }
      ctx.beginPath();
      ctx.arc(x, y, 2.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bottom scrim + labels.
    const scrim = ctx.createLinearGradient(0, cssH - 74, 0, cssH);
    scrim.addColorStop(0, "rgba(4, 7, 12, 0)");
    scrim.addColorStop(1, "rgba(4, 7, 12, 0.8)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, cssH - 74, cssW, 74);
    let frameEra = "The long future";
    try {
      frameEra = eraOf({ ...universe, year: frame.year }).name;
    } catch {
      /* fallback */
    }
    ctx.save();
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "rgba(233, 238, 245, 0.85)";
    ctx.font = '600 10px "Segoe UI", system-ui, sans-serif';
    ctx.fillText("EPOCH · TIMELAPSE", 18, 26);
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(147, 161, 181, 0.9)";
    ctx.fillText(
      `FRAME ${frameIndex + 1} / ${list.length}`,
      cssW - 18,
      26,
    );
    ctx.textAlign = "left";
    ctx.fillStyle = "#eef3fa";
    ctx.font = '500 26px Georgia, "Times New Roman", serif';
    ctx.fillText(`Year ${Math.floor(frame.year)}`, 18, cssH - 34);
    ctx.font = '600 10.5px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = "#e5c697";
    ctx.fillText(frameEra.toUpperCase(), 18, cssH - 16);
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(169, 182, 200, 0.9)";
    ctx.fillText(
      `${owned} of ${stars.length || livingStars} systems held`,
      cssW - 18,
      cssH - 18,
    );
    ctx.restore();
  };

  const drawRef = useRef(draw);
  drawRef.current = draw;

  // Redraw whenever React re-renders this modal (index, frames, sim tick).
  useEffect(() => {
    if (!hasFrames) return;
    drawRef.current();
  });

  useEffect(() => {
    if (!hasFrames) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onResize = () => drawRef.current();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(onResize)
        : null;
    observer?.observe(canvas);
    window.addEventListener("resize", onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [hasFrames]);

  const finishRecordingRef = useRef<(cancel?: boolean) => void>(() => {});
  finishRecordingRef.current = (cancel = false) => {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    if (cancel && retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const recorder = recorderRef.current;
    if (!cancel && recorder && recorder.state !== "inactive") {
      // onstop handler cleans up, downloads the clip and flips state.
      try {
        recorder.stop();
      } catch {
        cancel = true;
      }
      if (!cancel) return;
    }
    if (!recorder && !recordingRef.current) return;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          /* ignore */
        }
      }
    }
    recorderRef.current = null;
    try {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    } catch {
      /* ignore */
    }
    streamRef.current = null;
    chunksRef.current = [];
    recordingRef.current = false;
    setRecording(false);
  };

  // Playback loop (wall-clock accumulator → frames per second).
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let accumulator = 0;
    const step = (now: number) => {
      const dt = Math.min(0.3, Math.max(0, (now - last) / 1000));
      last = now;
      const list = getFramesRef.current();
      const max = Math.max(0, list.length - 1);
      if (max < 1) {
        setPlaying(false);
        return;
      }
      accumulator += dt * timelapseFps(speed);
      const advance = Math.floor(accumulator);
      if (advance > 0) {
        accumulator -= advance;
        const next = Math.min(max, indexRef.current + advance);
        indexRef.current = next;
        setIndex(next);
        if (next >= max) {
          setPlaying(false);
          if (recordingRef.current) {
            // Let the final frame paint before stopping the recorder.
            if (stopTimerRef.current !== null) {
              window.clearTimeout(stopTimerRef.current);
            }
            stopTimerRef.current = window.setTimeout(() => {
              stopTimerRef.current = null;
              finishRecordingRef.current(false);
            }, 300);
          }
          return;
        }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed]);

  // Cancel any recording, tracks and timers when the modal closes/unmounts.
  useEffect(
    () => () => {
      finishRecordingRef.current(true);
      for (const timer of revokeTimersRef.current) {
        window.clearTimeout(timer);
      }
      revokeTimersRef.current.clear();
    },
    [],
  );

  const togglePlay = () => {
    if (recordingRef.current) return;
    if (!playing && indexRef.current >= maxIndex) {
      indexRef.current = 0;
      setIndex(0);
    }
    setPlaying((value) => !value);
  };

  const startRecording = (isRetry = false) => {
    if (!support.ok || !hasFrames || recordingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!isRetry) {
      canRetryClipRef.current = true;
      manualStopRef.current = false;
    }
    setClipNote("");
    let stream: MediaStream;
    try {
      const capture = (
        canvas as HTMLCanvasElement & {
          captureStream?: (fps?: number) => MediaStream;
        }
      ).captureStream;
      if (typeof capture !== "function") return;
      stream = capture.call(canvas, Math.max(12, timelapseFps(speed)));
    } catch {
      setClipNote("Clip recording could not start in this browser.");
      return;
    }
    let recorder: MediaRecorder;
    try {
      const options: MediaRecorderOptions = support.mime
        ? { mimeType: support.mime }
        : {};
      recorder = new MediaRecorder(stream, options);
    } catch {
      try {
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        /* ignore */
      }
      setClipNote("Clip recording could not start in this browser.");
      return;
    }
    indexRef.current = 0;
    setIndex(0);
    chunksRef.current = [];
    streamRef.current = stream;
    recorderRef.current = recorder;
    const clipSeed = simRef.current.seed;
    const clipYear = Math.floor(simRef.current.year);
    // Use the recorder's negotiated MIME when available (support.mime can be
    // null when the browser only accepts its default container).
    const clipMime = recorder.mimeType || support.mime || "video/webm";
    const clipExtension = /mp4/i.test(clipMime) ? "mp4" : "webm";
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onerror = () => {
      if (stopTimerRef.current !== null) {
        window.clearTimeout(stopTimerRef.current);
        stopTimerRef.current = null;
      }
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      try {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
      } catch {
        /* ignore */
      }
      try {
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        /* ignore */
      }
      if (streamRef.current === stream) streamRef.current = null;
      if (recorderRef.current === recorder) recorderRef.current = null;
      chunksRef.current = [];
      recordingRef.current = false;
      canRetryClipRef.current = false;
      setRecording(false);
      setPlaying(false);
      setClipNote("Clip recording failed in this browser.");
    };
    recorder.onstop = () => {
      const chunks = chunksRef.current;
      chunksRef.current = [];
      try {
        streamRef.current?.getTracks().forEach((track) => track.stop());
      } catch {
        /* ignore */
      }
      streamRef.current = null;
      recorderRef.current = null;
      recordingRef.current = false;
      setRecording(false);
      if (!chunks.length) {
        if (manualStopRef.current) {
          // Deliberately stopped before the first frame: never auto-retry.
          setClipNote("Clip stopped before any frames were captured.");
          return;
        }
        // Some software/headless encoders fail the very first pass after
        // warm-up; retry once automatically before showing a plain note.
        if (!isRetry && canRetryClipRef.current) {
          canRetryClipRef.current = false;
          if (retryTimerRef.current !== null) {
            window.clearTimeout(retryTimerRef.current);
          }
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            startRecordingRef.current(true);
          }, 80);
          return;
        }
        setClipNote(
          "No video frames were captured — this browser may not support canvas recording.",
        );
        return;
      }
      canRetryClipRef.current = false;
      try {
        const type = clipMime;
        const blob = new Blob(chunks, { type });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `epoch-timelapse-${clipSeed}-${clipYear}.${clipExtension}`;
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        link.remove();
        const revokeTimer = window.setTimeout(() => {
          revokeTimersRef.current.delete(revokeTimer);
          URL.revokeObjectURL(url);
        }, 4000);
        revokeTimersRef.current.add(revokeTimer);
      } catch {
        setClipNote("Could not save the timelapse clip.");
      }
    };
    try {
      recorder.start(250);
    } catch {
      try {
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        /* ignore */
      }
      recorderRef.current = null;
      streamRef.current = null;
      setClipNote("Clip recording could not start in this browser.");
      return;
    }
    recordingRef.current = true;
    setRecording(true);
    setPlaying(true);
  };
  const startRecordingRef = useRef(startRecording);
  startRecordingRef.current = startRecording;

  return (
    <div className="obs-timelapse">
      <h2>Timelapse studio</h2>
      <p className="modal-lead">
        Watch borders redraw across the centuries. Snapshots are saved about
        every 5 years while the galaxy runs — at high speed the timelapse
        samples the latest frame of each burst.
      </p>
      {!hasFrames ? (
        <div className="obs-timelapse-empty" role="status">
          <Film size={34} strokeWidth={1.3} aria-hidden="true" />
          <p>
            Let the galaxy run a little longer — snapshots are taken every 5
            years.
          </p>
          <small>
            {frames.length === 0
              ? "No snapshots recorded yet."
              : "1 snapshot so far — the second arrives after 5 more years."}
          </small>
        </div>
      ) : (
        <>
          <div className="obs-timelapse-stage">
            <canvas
              ref={canvasRef}
              className="obs-timelapse-canvas"
              role="img"
              aria-label={`Galaxy timelapse, year ${Math.floor(
                currentFrame?.year ?? sim.year,
              )}, ${currentEra}`}
            />
          </div>
          <div className="obs-timelapse-transport">
            <button
              type="button"
              className="obs-timelapse-play"
              onClick={togglePlay}
              disabled={recording}
              aria-label={playing ? "Pause timelapse" : "Play timelapse"}
            >
              {playing ? (
                <Pause size={15} fill="currentColor" aria-hidden="true" />
              ) : (
                <Play size={15} fill="currentColor" aria-hidden="true" />
              )}
              {playing ? "Pause" : "Play"}
            </button>
            <div
              className="obs-timelapse-speeds"
              role="group"
              aria-label="Timelapse playback speed"
            >
              {SPEEDS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={speed === value}
                  disabled={recording}
                  onClick={() => setSpeed(value)}
                  title={`${timelapseFps(value)} frames per second`}
                >
                  {value}×
                </button>
              ))}
            </div>
            <button
              type="button"
              className="obs-timelapse-record"
              data-recording={recording}
              disabled={!support.ok || (!recording && !hasFrames)}
              onClick={() => {
                if (recording) {
                  manualStopRef.current = true;
                  setPlaying(false);
                  finishRecordingRef.current(false);
                } else startRecording();
              }}
              title={
                support.ok
                  ? `Record the timelapse from the first frame and download a ${/mp4/i.test(support.mime ?? "") ? ".mp4" : support.mime ? ".webm" : "video"} clip`
                  : "Clip recording is not supported in this browser"
              }
            >
              {recording ? (
                <Square size={13} fill="currentColor" aria-hidden="true" />
              ) : (
                <Download size={15} aria-hidden="true" />
              )}
              {recording
                ? "Stop & save clip"
                : support.mime
                  ? `Record clip (.${/mp4/i.test(support.mime) ? "mp4" : "webm"})`
                  : "Record clip"}
            </button>
          </div>
          <label className="obs-timelapse-scrub">
            <span>Timeline</span>
            <input
              type="range"
              min={0}
              max={maxIndex}
              step={1}
              value={clampedIndex}
              disabled={recording}
              aria-label="Timelapse frame"
              onChange={(event) => {
                const next = Number(event.target.value);
                if (!Number.isFinite(next)) return;
                indexRef.current = next;
                setIndex(next);
              }}
            />
          </label>
          <div className="obs-timelapse-meta">
            <span>
              Frame {clampedIndex + 1} of {frames.length}
            </span>
            <span>
              Year {Math.floor(currentFrame?.year ?? sim.year)} · {currentEra}
            </span>
            <span>
              {Math.floor(firstFrame?.year ?? sim.year)} –{" "}
              {Math.floor(lastFrame?.year ?? sim.year)}
            </span>
          </div>
          {(!support.ok || clipNote) && (
            <p className="obs-timelapse-note" role="note">
              {!support.ok
                ? "Clip recording isn’t supported in this browser. You can still play and scrub the timelapse."
                : clipNote}
            </p>
          )}
        </>
      )}
    </div>
  );
}
