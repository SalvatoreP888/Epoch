import { useEffect, useRef } from "react";
import {
  diskArmPoint,
  GALAXY_DIAMETER_LY,
  LIGHT_YEARS_PER_UNIT,
} from "../galacticSpace";
import type { Simulation } from "../sim";
import type { AtlasNavigation, Point } from "./types";

function pixelPosition(x: number, y: number, w: number, h: number) {
  return { x: w / 2 + (x * w) / 2290, y: h / 2 + (y * h) / 1610 };
}
export function SectorLocator({
  sim,
  nav,
  onCenter,
}: {
  sim: Simulation;
  nav: AtlasNavigation;
  onCenter: (p: Point) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const seed = sim.seed;
  const star = sim.stars.find((s) => s.id === nav.starId) || sim.stars[0];
  const center = nav.center ?? star;
  const span = nav.spanLY ?? GALAXY_DIAMETER_LY;
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const w = 160,
      h = 86;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, w, h);
    for (let arm = 0; arm < 3; arm++) {
      ctx.strokeStyle = arm === 2 ? "#263945" : "#465557";
      ctx.lineWidth = arm === 2 ? 1 : 1.65;
      ctx.beginPath();
      for (let n = 0; n < 65; n++) {
        const p = diskArmPoint(seed, arm, n / 64),
          v = pixelPosition(p.x, p.y, w, h);
        if (n === 0) ctx.moveTo(v.x, v.y);
        else ctx.lineTo(v.x, v.y);
      }
      ctx.stroke();
    }
    for (const s of sim.stars) {
      const p = pixelPosition(s.x, s.y, w, h);
      ctx.fillStyle =
        s.owner >= 0 ? sim.factions[s.owner]?.color || "#b3c5d0" : "#80969f";
      const radius = s.owner >= 0 ? 1.05 : 0.58;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, 2 * Math.PI);
      ctx.fill();
    }
    const p = pixelPosition(center.x, center.y, w, h);
    const width = ((span / LIGHT_YEARS_PER_UNIT) * w) / 2290;
    const height = width * 0.6;
    ctx.strokeStyle = "#e4c397";
    ctx.lineWidth = 0.8;
    if (width >= 4)
      ctx.strokeRect(p.x - width / 2, p.y - height / 2, width, height);
    ctx.beginPath();
    ctx.moveTo(p.x - 6, p.y);
    ctx.lineTo(p.x - 2, p.y);
    ctx.moveTo(p.x + 2, p.y);
    ctx.lineTo(p.x + 6, p.y);
    ctx.moveTo(p.x, p.y - 6);
    ctx.lineTo(p.x, p.y - 2);
    ctx.moveTo(p.x, p.y + 2);
    ctx.lineTo(p.x, p.y + 6);
    ctx.stroke();
  }, [seed, center.x, center.y, span, sim.stars.length]);
  return (
    <button
      data-atlas-obstacle
      className="sector-locator"
      title="Choose a sector on the galaxy map"
      aria-label="Choose a sector on the galaxy map"
      onClick={(e) => {
        const bounds = canvas.current!.getBoundingClientRect();
        if (e.detail === 0) {
          onCenter(star);
          return;
        }
        onCenter({
          x: ((e.clientX - bounds.left) / bounds.width - 0.5) * 2290,
          y: ((e.clientY - bounds.top) / bounds.height - 0.5) * 1610,
        });
      }}
    >
      <span>Galactic position</span>
      <canvas ref={canvas} width={320} height={172} aria-hidden="true" />
    </button>
  );
}
