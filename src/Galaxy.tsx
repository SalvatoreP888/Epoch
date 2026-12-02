import { useEffect, useRef, useState, type RefObject } from "react";
import {
  mountAtlas,
  type AtlasRendererProps,
} from "./atlas/three/atlasRenderer";
import "./Galaxy.css";

type GraphicsState = "ready" | "lost" | "unavailable";

export default function Galaxy({
  hudRef,
  ...props
}: AtlasRendererProps & { hudRef: RefObject<HTMLElement | null> }) {
  const surface = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  const [graphics, setGraphics] = useState<GraphicsState>("ready");
  const [attempt, setAttempt] = useState(0);
  latest.current = props;

  useEffect(() => {
    if (!surface.current || !labels.current) return;
    try {
      const dispose = mountAtlas(
        surface.current,
        labels.current,
        hudRef.current,
        () => latest.current,
        setGraphics,
      );
      setGraphics("ready");
      return dispose;
    } catch {
      setGraphics("unavailable");
    }
  }, [attempt, hudRef]);

  return (
    <div
      className="galaxy-renderer"
      data-tool={props.tool}
      data-graphics={graphics}
    >
      <canvas
        ref={surface}
        key={attempt}
        aria-label={
          props.shipViewId
            ? "Interactive 3D ship exterior. Drag to orbit, scroll or pinch to zoom."
            : "Interactive 3D space atlas. Right-drag to rotate the galaxy, scroll or pinch to zoom, and double-click a star or vessel to approach it."
        }
      />
      <div ref={labels} className="atlas-space-labels" aria-hidden="true" />
      {graphics !== "ready" && (
        <div className="atlas-graphics-message" role="status">
          <p>
            {graphics === "lost"
              ? "The 3D view is recovering."
              : "The 3D atlas needs WebGL2."}
          </p>
          <span>Fleets, Research and Chronicle are available.</span>
          {graphics === "unavailable" && (
            <button onClick={() => setAttempt((n) => n + 1)}>
              Retry 3D view
            </button>
          )}
        </div>
      )}
    </div>
  );
}
