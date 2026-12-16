import { useEffect, useRef } from "react";
import type { Star } from "../sim";
import { drawStellarPortrait } from "./stellarPortraitArt";
import { assetUrl } from "../assetUrl";

/** The inspector photographs the same star as the orrery from a closer viewpoint. */
export default function StellarPortrait({
  star,
  seed,
  paused,
}: {
  star: Star;
  seed: number;
  paused: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const starRef = useRef(star);
  const pausedRef = useRef(paused);
  const invalidate = useRef<() => void>(() => {});
  starRef.current = star;
  pausedRef.current = paused;

  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const ctx = node.getContext("2d", { alpha: false });
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0,
      visible = false,
      elapsed = 0,
      previous = 0,
      lastPaint = 0;
    let width = 0,
      height = 0,
      dpr = 1;
    const observer = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      if (!width || !height) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      node.width = Math.round(width * dpr);
      node.height = Math.round(height * dpr);
      refresh();
    });
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      refresh();
    });

    function paint() {
      if (!width || !height || !ctx) return;
      const current = starRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#070e16";
      ctx.fillRect(0, 0, width, height);
      drawStellarPortrait(
        ctx,
        width * 0.69,
        height * 0.55,
        height * 0.48,
        current,
        seed,
        reduced.matches ? 0 : elapsed,
      );
    }

    // This small inset can run at observatory timelapse cadence. Suspend it in the mobile drawer.
    function frame(now: number) {
      raf = 0;
      if (!visible || document.hidden || reduced.matches || pausedRef.current)
        return;
      if (previous !== 0) elapsed += Math.min(0.2, (now - previous) / 1000);
      previous = now;
      if (now - lastPaint >= 66) {
        paint();
        lastPaint = now;
      }
      raf = requestAnimationFrame(frame);
    }
    function refresh() {
      cancelAnimationFrame(raf);
      previous = 0;
      if (!visible || document.hidden) return;
      paint();
      if (!reduced.matches && !pausedRef.current)
        raf = requestAnimationFrame(frame);
    }
    invalidate.current = refresh;
    observer.observe(node);
    intersection.observe(node);
    reduced.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    // The Solar photosphere is shared with the system view and may finish loading while paused.
    const photo = new Image();
    if (starRef.current.id === "sol") {
      photo.onload = refresh;
      photo.src = assetUrl("assets/stellar-portrait.webp");
    }
    return () => {
      cancelAnimationFrame(raf);
      invalidate.current = () => {};
      photo.onload = null;
      observer.disconnect();
      intersection.disconnect();
      reduced.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [star.id, star.type, star.destroyed, seed]);
  useEffect(() => {
    invalidate.current();
  }, [paused]);
  return (
    <canvas aria-hidden="true" ref={canvas} className="stellar-exposure" />
  );
}
