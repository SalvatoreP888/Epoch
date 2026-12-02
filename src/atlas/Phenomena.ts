import type { SimEvent, Simulation } from "../sim";
import { systemLayout } from "./orbits";
import type { AtlasFrame, Point } from "./types";

type Phenomenon = NonNullable<SimEvent["phenomenon"]>;
type Signal = {
  kind: Phenomenon;
  starId: string;
  phase: number;
  start: number;
};

const tau = Math.PI * 2;
const duration: Record<Phenomenon, number> = {
  nova: 5.5,
  settlement: 3.2,
  enrichment: 2.8,
  engagement: 2.4,
};

// A broken, cooling shell gives the remnant an irregular limb. Its filaments
// share the same expansion front, so individual strands remain attached.
function drawNova(ctx: CanvasRenderingContext2D, p: number, phase: number) {
  const radius = 4 + 64 * Math.pow(p, 0.68);
  const afterglow = Math.pow(1 - p, 1.45);
  const hot = Math.exp(-p * 10);
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 1.25);
  light.addColorStop(0, `rgba(248,247,219,${0.3 * afterglow + hot * 0.6})`);
  light.addColorStop(0.12, `rgba(250,202,142,${0.36 * afterglow})`);
  light.addColorStop(0.58, `rgba(119,144,168,${0.11 * afterglow})`);
  light.addColorStop(0.78, `rgba(204,133,100,${0.18 * afterglow})`);
  light.addColorStop(1, "rgba(133,86,83,0)");
  ctx.fillStyle = light;
  ctx.fillRect(-radius * 1.25, -radius * 1.25, radius * 2.5, radius * 2.5);

  ctx.rotate(phase);
  for (let filament = 0; filament < 15; filament++) {
    const angle = filament * 2.4 + phase * 0.7;
    const width = 0.25 + 0.48 * (1 + Math.sin(filament * 9.7));
    ctx.beginPath();
    for (let step = 0; step <= 20; step++) {
      const a = angle + (width * step) / 20;
      const r =
        radius *
        (0.8 +
          0.1 * Math.sin(a * 3 + phase) +
          0.06 * Math.sin(a * 7 - p) +
          0.065 * Math.cos(filament));
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r * 0.79;
      if (step === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle =
      filament % 3 === 0
        ? `rgba(153,204,225,${afterglow * 0.64})`
        : `rgba(244,166,117,${afterglow * 0.78})`;
    ctx.lineWidth = 0.6 + afterglow * 0.9;
    ctx.stroke();
  }
}

function drawSettlement(
  ctx: CanvasRenderingContext2D,
  p: number,
  phase: number,
) {
  // As the colony comes online, short station signals propagate into orbit.
  ctx.rotate(phase);
  ctx.scale(1, 0.58);
  for (let i = 0; i < 3; i++) {
    const t = (p - i * 0.17) / 0.65;
    if (t <= 0 || t >= 1) continue;
    const a = -0.45 + i * 1.94;
    const r = 7 + 28 * t;
    ctx.lineWidth = 1.8 - t;
    ctx.strokeStyle = `rgba(156,224,195,${Math.sin(Math.PI * t) * 0.85})`;
    ctx.beginPath();
    ctx.arc(0, 0, r, a, a + 2.8 * (0.4 + t));
    ctx.stroke();
  }
}

function drawEnrichment(
  ctx: CanvasRenderingContext2D,
  p: number,
  phase: number,
) {
  // Crystalline glints gather towards the selected system.
  ctx.rotate(phase);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4;
    const t = Math.min(1, Math.max(0, (p - (i % 4) * 0.07) / 0.76));
    const d = 5 + (1 - t) * (20 + (i % 3) * 6);
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d * 0.7;
    const glint = Math.sin(t * Math.PI);
    ctx.fillStyle = `rgba(230,197,136,${glint * 0.9})`;
    ctx.beginPath();
    ctx.moveTo(x, y - 3.4 * glint);
    ctx.lineTo(x + 1.3 * glint, y);
    ctx.lineTo(x, y + 3.4 * glint);
    ctx.lineTo(x - 1.3 * glint, y);
    ctx.fill();
  }
}

function drawEngagement(
  ctx: CanvasRenderingContext2D,
  p: number,
  phase: number,
) {
  ctx.rotate(phase);
  for (let i = 0; i < 5; i++) {
    const t = (p - i * 0.14) / 0.3;
    if (t <= 0 || t > 1) continue;
    const a = i * 2.4;
    const d = 28 - t * 18;
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d * 0.65;
    ctx.strokeStyle = `rgba(243,176,129,${Math.sin(Math.PI * t) * 0.9})`;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * 6, y + Math.sin(a) * 4);
    ctx.stroke();
  }
}

const drawSignal = {
  nova: drawNova,
  settlement: drawSettlement,
  enrichment: drawEnrichment,
  engagement: drawEngagement,
};

export class AtlasPhenomena {
  private lastId: number;
  private active: Signal[] = [];
  constructor(sim: Simulation) {
    this.lastId = sim.events[0]?.id ?? 0;
  }

  draw(ctx: CanvasRenderingContext2D, frame: AtlasFrame) {
    const { events } = frame.sim;
    const newest = events[0]?.id ?? 0;
    if (newest > this.lastId && !frame.reducedMotion) {
      const fresh: Signal[] = [];
      for (const event of events) {
        if (event.id <= this.lastId) break;
        if (event.phenomenon && event.starId) {
          fresh.push({
            kind: event.phenomenon,
            starId: event.starId,
            start: frame.motionTime - 0.18,
            phase: (event.id * 2.39996) % tau,
          });
        }
      }
      if (fresh.length) this.active = [...fresh, ...this.active].slice(0, 8);
    }
    this.lastId = newest;
    if (frame.reducedMotion) this.active.length = 0;
    if (!this.active.length) return;
    this.active = this.active.filter(
      (s) => frame.motionTime - s.start < duration[s.kind],
    );
    for (const signal of this.active) {
      const system = frame.sim.stars.find((s) => s.id === signal.starId);
      if (!system) continue;
      const progress =
        (frame.motionTime - signal.start) / duration[signal.kind];
      const project = (point: Point, alpha: number, scale: number) => {
        if (alpha < 0.01) return;
        ctx.save();
        ctx.translate(point.x, point.y);
        ctx.scale(scale, scale);
        ctx.globalAlpha = alpha;
        ctx.globalCompositeOperation = "screen";
        drawSignal[signal.kind](ctx, progress, signal.phase);
        ctx.restore();
      };
      project(
        frame.project(system.x, system.y),
        frame.galaxyAlpha,
        Math.max(0.6, Math.min(1.4, Math.sqrt(frame.scale * 3))),
      );
      if (system.id === frame.focusStarId && frame.systemAlpha > 0.01) {
        const layout = systemLayout(frame);
        project(
          { x: layout.cx, y: layout.cy },
          frame.systemAlpha,
          Math.min(2.8, frame.systemZoom * 2),
        );
      }
    }
  }
}
