import type { CSSProperties } from "react";
import type { ShipKind } from "../sim";
import type { TransportMode } from "../worlds";

export type VesselClass = ShipKind | TransportMode;

function Hull({ kind }: { kind: VesselClass }) {
  switch (kind) {
    case "ground":
      return (
        <>
          <path d="M2 14h20l4 4v2H2z M5 13V9h10v4 M17 13v-5h4l3 5" />
          <circle cx="7" cy="20" r="2" />
          <circle cx="20" cy="20" r="2" />
        </>
      );
    case "ascent":
      return (
        <>
          <path d="M3 16l5-3 4-5 5-2-2 5c3-1 6-1 11 2-1 2-6 4-12 4l-6 4 1-5-5 2z" />
          <path d="M17 12.5h4 M7 15l5 .3" />
        </>
      );
    case "interplanetary":
      return (
        <>
          <path d="M3 13l5-2 12 .5 6 2.3-6 2-12-.6-5-1z M12 11l-2-6 6 1 2 5 M12 16l-3 6 7-1 2-5" />
          <path d="M11 7.5l5 .8 M11 19l5-1 M5 12v3" />
        </>
      );
    case "freighter":
      return (
        <>
          <path d="M2 12l3-2v7l-3-2z M5 12h15l6 2-4 3H5z M7 12V8h4v4 M12 12V8h4v4 M17 12V9h3v3" />
          <path d="M8 17v2h10v-2 M21 14h2" />
        </>
      );
    case "troopTransport":
    case "colony":
      return (
        <>
          <path d="M2 13h5l2-3 11 1 6 3-7 3-10-.4-2-2H2z M9 10V7l4-2 5 2v4 M9 17v3l4 2 5-2v-3" />
          <path d="M13 6v4 M13 17v4 M20 13h3" />
        </>
      );
    case "warship":
      return (
        <>
          <path d="M2 13l8-3-2-5 7 4 11 4-11 5-7 4 2-6-8-1z M11 13l9 .5-7 2" />
          <path d="M4 13v2" />
        </>
      );
  }
}

/** Side elevations are drawn nose-right in the same coordinate system at each UI scale. */
export function VesselMark({
  kind,
  size = 23,
}: {
  kind: VesselClass;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      aria-hidden="true"
      className="vessel-mark"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <Hull kind={kind} />
    </svg>
  );
}

function Endpoints({ kind }: { kind: VesselClass }) {
  if (kind === "ground")
    return (
      <g className="profile-terrain">
        <path d="M0 49l16-4 17 2 14-4 25 4 13-2 24 2 13-3 25 3 20-4 27 3 17-2 17 3 26-2 22 3v11H0z" />
        <path d="M0 55l24-4 30 2 45-3 36 4 38-4 35 3 38-3 30 4" />
      </g>
    );
  if (kind === "ascent")
    return (
      <g className="profile-orbit">
        <path d="M-10 44Q38 32 87 60 M-10 48Q35 37 75 60" />
        <path d="M221 0q36 8 65 38" />
      </g>
    );
  if (kind === "interplanetary")
    return (
      <g className="profile-orbit">
        <ellipse
          cx="12"
          cy="42"
          rx="24"
          ry="11"
          transform="rotate(-20 12 42)"
        />
        <ellipse
          cx="12"
          cy="42"
          rx="35"
          ry="16"
          transform="rotate(-20 12 42)"
        />
        <ellipse
          cx="264"
          cy="29"
          rx="21"
          ry="9"
          transform="rotate(-20 264 29)"
        />
      </g>
    );
  return (
    <g className="profile-stars">
      <path d="M12 29v16m-8-8h16 M264 13v15m-7.5-7.5h15" />
      <circle cx="12" cy="37" r="8" />
      <circle cx="264" cy="21" r="6" />
    </g>
  );
}

export default function FlightProfile({
  kind,
  progress,
}: {
  kind: VesselClass;
  progress: number;
}) {
  const fraction = Math.max(0, Math.min(1, progress));
  const ground = kind === "ground";
  const y0 = ground ? 42 : kind === "interplanetary" ? 42 : 37;
  const y1 = ground
    ? 42
    : kind === "ascent"
      ? 12
      : kind === "interplanetary"
        ? 29
        : 21;
  const middleY = ground
    ? 42
    : kind === "interplanetary"
      ? -5
      : kind === "ascent"
        ? 4
        : 29;
  // A schematic elevation, with the marker always at the actual completed distance.
  const path = `M12 ${y0} Q138 ${middleY} 264 ${y1}`;
  const x = 12 + 252 * fraction;
  const y =
    (1 - fraction) ** 2 * y0 +
    2 * (1 - fraction) * fraction * middleY +
    fraction ** 2 * y1;
  const slope =
    (2 * (1 - fraction) * (middleY - y0) + 2 * fraction * (y1 - middleY)) / 252;
  const angle = (Math.atan(slope) * 180) / Math.PI;
  return (
    <div className="flight-profile" aria-hidden="true">
      <svg viewBox="0 0 276 59" preserveAspectRatio="none">
        <Endpoints kind={kind} />
        <path className="profile-course" d={path} />
        <path
          className="profile-completed"
          d={path}
          pathLength="1"
          style={{ strokeDasharray: "1 1", strokeDashoffset: 1 - fraction }}
        />
        <circle className="profile-departure" cx={12} cy={y0} r={2} />
        <circle className="profile-destination" cx={264} cy={y1} r={2.4} />
        <g
          className="profile-marker"
          style={
            {
              transform: `translate(${x}px, ${y}px) rotate(${angle}deg)`,
            } as CSSProperties
          }
        >
          <g
            transform="scale(.75) translate(-14 -14)"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <Hull kind={kind} />
          </g>
        </g>
      </svg>
    </div>
  );
}
