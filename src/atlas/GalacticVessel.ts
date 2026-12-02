import type { ShipKind } from "../sim";

type RGB = readonly [number, number, number];
const hulls = new Map<ShipKind, HTMLCanvasElement>();
const engines: Record<ShipKind, number[]> = {
  freighter: [-2.6, 2.6],
  colony: [0],
  warship: [-2.4, 2.4],
};

/** The atlas silhouettes are naval recognition marks, nose towards +x.
 * The common silhouette metrics keep the chart's contact and hit target aligned. */
function vesselHull(kind: ShipKind) {
  const cached = hulls.get(kind);
  if (cached) return cached;
  const image = document.createElement("canvas");
  image.width = 100;
  image.height = 72;
  const c = image.getContext("2d")!;
  c.translate(50, 36);
  c.scale(5, 5);
  c.lineJoin = "round";
  const tile = (outline: string, fill: string, stroke?: string) => {
    const path = new Path2D(outline);
    c.fillStyle = fill;
    c.fill(path);
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 0.42;
      c.stroke(path);
    }
  };
  if (kind === "freighter") {
    // A working tug with a bridge ahead of two racks of cargo pods.
    tile(
      "M7 0 L5 -1.7 L2.5 -1.7 L1.4 -1 L-5.3 -1 L-6 -3.3 L-7 -3.1 L-7 3.1 L-5.5 3.4 L-4.6 1.1 L2 1.1 L3.2 1.8 L5 1.6 Z",
      "#b7bdb1",
      "#354952",
    );
    for (let i = 0; i < 3; i++) {
      const x = -4.7 + i * 2.1;
      for (const y of [-3.2, 0.8]) {
        c.fillStyle = y < 0 ? "#d9bc91" : "#9f8a70";
        c.fillRect(x, y, 1.7, 2.2);
        c.fillStyle = "#f2debb";
        c.fillRect(x, y, 1.7, 0.38);
      }
    }
    tile("M2.9 -1.15 L5.1 -.65 L5.7 -.15 L3.4 -.35 Z", "#d9ffff");
  } else if (kind === "colony") {
    // Habitation rings flank a long luminous spine and a forward storm shield.
    tile(
      "M8 0 Q6.6 -2.6 4.3 -2.45 L4.2 -.75 L-5.2 -.75 L-6.4 -1.5 L-7 -.9 L-7 .9 L-6.4 1.5 L-5.2 .75 L4.2 .75 L4.3 2.45 Q6.6 2.6 8 0 Z",
      "#ced0bd",
      "#3e4a50",
    );
    for (const [x, ry] of [
      [-3.2, 2.75],
      [0.15, 3.8],
    ]) {
      c.beginPath();
      c.ellipse(x, 0, 1.15, ry, 0, 0, Math.PI * 2);
      c.strokeStyle = "#d5ae75";
      c.lineWidth = 0.9;
      c.stroke();
      c.beginPath();
      c.ellipse(x, 0, 1.15, ry, 0, Math.PI, Math.PI * 1.9);
      c.strokeStyle = "#ffe7b9";
      c.lineWidth = 0.55;
      c.stroke();
    }
  } else {
    // A recessed drive slot separates the two swept armor plates.
    tile(
      "M8 0 L2.1 -1.7 L-4.8 -4.1 L-6.2 -3.4 L-4.6 -1.25 L-7 -.8 L-7 .8 L-4.6 1.25 L-6.2 3.4 L-4.8 4.1 L2.1 1.7 Z",
      "#929eab",
      "#3c4c59",
    );
    tile("M7.3 0 L1.4 -1 L-4.8 -3.3 L-3.2 -1.4 L2.7 -.05 Z", "#dce6e1");
    tile("M6 0 L-.2 1.05 L-4.7 3.35 L-2.6 1.1 Z", "#626d7a");
    tile("M.5 -.28 L3.6 -.27 L4.5 .08 L.5 .32 Z", "#f6bd88");
  }
  hulls.set(kind, image);
  return image;
}

export function paintGalacticVessel(
  ctx: CanvasRenderingContext2D,
  kind: ShipKind,
  phase: number,
  progress: number,
  tint: RGB,
  seconds: number,
  size: number,
) {
  ctx.save();
  ctx.scale(size, size);
  const activity = kind === "warship" ? 1.34 : kind === "colony" ? 0.76 : 1;
  const burn = 1 + 0.38 * Math.max(0, 1 - Math.min(progress, 1 - progress) * 9);
  const oscillation =
    Math.sin(phase + seconds * (kind === "colony" ? 2.4 : 4.1)) * 0.12 +
    Math.sin(phase * 0.71 + seconds * 6.7) * 0.055;
  for (const engine of engines[kind]) {
    const flutter =
      oscillation + 0.05 * Math.sin(seconds * 3.8 + phase + engine * 0.86);
    const width = kind === "colony" ? 1.45 : 0.9;
    const length =
      (kind === "colony" ? 13.5 : kind === "warship" ? 8.6 : 10) *
      (1 + flutter) *
      burn;
    const bend = 0.35 * Math.sin(seconds * 2.1 + phase + engine);
    const nozzle =
      kind === "freighter" ? -6.7 : kind === "warship" ? -5.3 : -6.9;
    const jet = ctx.createLinearGradient(nozzle - length, 0, nozzle, 0);
    jet.addColorStop(0, "rgba(101,187,228,0)");
    jet.addColorStop(0.45, `rgba(${tint[0]},${tint[1]},${tint[2]},.25)`);
    jet.addColorStop(0.8, "rgba(168,226,244,.83)");
    jet.addColorStop(1, "#edffff");
    ctx.fillStyle = jet;
    ctx.beginPath();
    ctx.moveTo(nozzle, engine - width * 0.65);
    ctx.quadraticCurveTo(
      nozzle - length * 0.32,
      engine - width * 1.28,
      nozzle - length,
      engine + bend,
    );
    ctx.quadraticCurveTo(
      nozzle - length * 0.38,
      engine + width * 0.8,
      nozzle,
      engine + width * 0.65,
    );
    ctx.fill();
    ctx.fillStyle = "#e9fffb";
    ctx.fillRect(nozzle - 0.7, engine - 0.43, 1.45, 0.86);
  }
  ctx.drawImage(vesselHull(kind), -10, -7.2, 20, 14.4);
  const light = (0.5 + 0.5 * Math.sin(phase * 0.9 + seconds * activity)) ** 12;
  if (light > 0.22) {
    ctx.fillStyle = `rgba(${tint.join(",")},${light * 0.85})`;
    ctx.beginPath();
    ctx.arc(
      kind === "colony" ? 0.3 : -4.2,
      kind === "freighter" ? -3.2 : -3.5,
      0.64,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.restore();
}
