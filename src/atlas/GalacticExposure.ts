import { morphology } from "../galacticSpace";
import type { AtlasFrame } from "./types";

let exposure: HTMLCanvasElement | undefined;
let requested = false;
const reference = morphology(7);

// Feather the photographic plate into the distant sky so the edge never appears
// as a rectangle when the observer pans outside the disk.
function loadExposure() {
  requested = true;
  const image = new Image();
  image.onload = () => {
    const plate = document.createElement("canvas");
    plate.width = image.naturalWidth;
    plate.height = image.naturalHeight;
    const ctx = plate.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(image, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    for (const mask of [
      ctx.createLinearGradient(0, 0, plate.width, 0),
      ctx.createLinearGradient(0, 0, 0, plate.height),
    ]) {
      mask.addColorStop(0, "transparent");
      mask.addColorStop(0.085, "black");
      mask.addColorStop(0.915, "black");
      mask.addColorStop(1, "transparent");
      ctx.fillStyle = mask;
      ctx.fillRect(0, 0, plate.width, plate.height);
    }
    exposure = plate;
  };
  image.src = "/assets/galactic-disk.webp";
}

/** Wide-field light fades into the seeded, spatially resolved stellar population on approach. */
export function drawGalacticExposure(
  ctx: CanvasRenderingContext2D,
  frame: AtlasFrame,
) {
  if (!requested) loadExposure();
  if (!exposure) return 0;
  const opacity = Math.min(1, Math.max(0, (frame.spanLY - 14000) / 40000));
  if (opacity === 0) return 0;
  const core = frame.project(0, 0);
  const scaleY = frame.project(0, 1).y - core.y;
  const shape = morphology(frame.sim.seed);
  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.translate(core.x, core.y);
  ctx.scale(frame.scale, scaleY);
  ctx.rotate(
    Math.atan2(shape.sin, shape.cos) - Math.atan2(reference.sin, reference.cos),
  );
  ctx.scale(1, shape.winding * reference.winding);
  ctx.drawImage(exposure, -1320, -950, 2640, 1900);
  ctx.restore();
  return opacity;
}
