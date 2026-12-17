import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Box,
  Check,
  ChevronDown,
  Crosshair,
  Globe2,
  Handshake,
  Layers3,
  Minus,
  Orbit,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Scan,
  Search,
  Sun,
  Telescope,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import type { AtlasLevel, ChartLayer, GalaxyBand } from "../atlas/types";
import { defaultChartInclination } from "../atlas/types";
import { searchSurveySystems } from "../atlas/SurveyCatalog";
import { relationLinks } from "../atlas/relationLinks";
import { relationNames } from "../diplomacy";
import type { Simulation } from "../sim";

type Stop = AtlasLevel | GalaxyBand;
export type MapMenu = "search" | "layers" | null;

/**
 * Search a chain galaxy's real stars by name or id (case-insensitive
 * substring). Exact matches rank first, then prefix matches, then the rest
 * alphabetically by name and id. Capped to the seven dropdown slots.
 */
export function searchChainStars(
  stars: Simulation["stars"],
  search: string,
): Array<{ id: string; name: string; regionName: string }> {
  const needle = search.trim().toLowerCase();
  if (!needle) return [];
  const ranked: Array<{
    id: string;
    name: string;
    regionName: string;
    rank: number;
  }> = [];
  for (const star of stars) {
    const name = star.name.toLowerCase();
    const id = star.id.toLowerCase();
    if (!name.includes(needle) && !id.includes(needle)) continue;
    const rank =
      name === needle || id === needle
        ? 0
        : name.startsWith(needle) || id.startsWith(needle)
          ? 1
          : 2;
    ranked.push({
      id: star.id,
      name: star.name,
      regionName: star.regionName,
      rank,
    });
  }
  ranked.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
      a.id.localeCompare(b.id),
  );
  return ranked.slice(0, 7).map(({ id, name, regionName }) => ({
    id,
    name,
    regionName,
  }));
}

const stops = [
  { id: "galaxy", name: "Galaxy", icon: Orbit },
  { id: "sector", name: "Sector", icon: Scan },
  { id: "neighborhood", name: "Local", icon: Crosshair },
  { id: "system", name: "System", icon: Sun },
  { id: "world", name: "Planet", icon: Globe2 },
] as const;
const layers = [
  { id: "political", name: "Political", icon: Users },
  { id: "logistics", name: "Hyperlanes", icon: Waypoints },
  { id: "diplomacy", name: "Diplomacy", icon: Handshake },
  { id: "resources", name: "Resources", icon: Box },
] as const;

export function CameraControls({
  onZoom,
  onReset,
  resetLabel = "Reset map view",
  tilt,
}: {
  onZoom: (delta: number) => void;
  onReset: () => void;
  resetLabel?: string;
  tilt?: { active: boolean; onToggle: () => void };
}) {
  return (
    <div className="obs-zoom" role="group" aria-label="Camera controls">
      <button
        aria-label="Zoom out"
        title="Zoom out (−)"
        onClick={() => onZoom(-1)}
      >
        <Minus size={17} />
      </button>
      <button
        aria-label="Zoom in"
        title="Zoom in (+)"
        onClick={() => onZoom(1)}
      >
        <Plus size={17} />
      </button>
      <button
        aria-label={resetLabel}
        title={resetLabel + " (Home)"}
        onClick={onReset}
      >
        <RotateCcw size={16} />
      </button>
      {tilt && (
        <button
          aria-label="Tilt galaxy"
          aria-pressed={tilt.active}
          title="Tilt galaxy"
          onClick={tilt.onToggle}
        >
          <Telescope size={17} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function DetailsControl({
  open,
  compact,
  label,
  buttonRef,
  onToggle,
}: {
  open: boolean;
  compact: boolean;
  label: string;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
}) {
  const Icon = open && !compact ? PanelRightClose : PanelRightOpen;
  return (
    <button
      ref={buttonRef}
      className="obs-detail-toggle"
      aria-label={(open ? "Hide " : "Open ") + label.toLowerCase()}
      aria-expanded={open}
      aria-haspopup={compact ? "dialog" : undefined}
      title={(open ? "Hide " : "Open ") + label}
      onClick={onToggle}
    >
      <Icon size={16} aria-hidden="true" />
      <span>
        {open && !compact
          ? "Hide details"
          : label === "Flight details"
            ? label
            : "Details"}
      </span>
    </button>
  );
}

export default function MapControls({
  sim,
  title,
  location,
  subtitle,
  stop,
  layer,
  inclination,
  menu,
  onMenuChange,
  onLayer,
  onInclination,
  onStop,
  onSystem,
  details,
  onZoom,
  onReset,
}: {
  sim: Simulation;
  title: string;
  location?: string;
  subtitle: string;
  stop: Stop;
  layer: ChartLayer;
  inclination: number;
  menu: MapMenu;
  onMenuChange: (menu: MapMenu) => void;
  onLayer: (layer: ChartLayer) => void;
  onInclination: (n: number) => void;
  onStop: (stop: Stop) => void;
  onSystem: (id: string) => void;
  details: ReactNode;
  onZoom: (delta: number) => void;
  onReset: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(-1);
  const tools = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const layerButton = useRef<HTMLButtonElement>(null);
  const isChart = stop !== "system" && stop !== "world";
  const isChain = sim.galaxy === "chain";
  const search = query.trim().toLowerCase();
  const known =
    search && menu === "search"
      ? isChain
        ? searchChainStars(sim.stars, search)
        : sim.stars
            .filter((star) => star.name.toLowerCase().includes(search))
            .slice(0, 7)
      : [];
  const matches = isChain
    ? known
    : [
        ...known,
        ...(search && menu === "search" && known.length < 7
          ? searchSurveySystems(sim.seed, search, 7)
              .filter((star) => !known.some((item) => item.id === star.id))
              .slice(0, 7 - known.length)
          : []),
      ];
  const active = matches[index];

  useEffect(() => {
    if (!menu) return;
    if (menu === "search") field.current?.focus({ preventScroll: true });
    else
      tools.current
        ?.querySelector<HTMLButtonElement>(".obs-popover button")
        ?.focus({ preventScroll: true });
    const dismiss = (e: PointerEvent) => {
      if (e.target instanceof Node && !tools.current?.contains(e.target))
        onMenuChange(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      e.stopPropagation();
      onMenuChange(null);
      (menu === "search" ? searchButton : layerButton).current?.focus({
        preventScroll: true,
      });
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [menu, onMenuChange]);

  function choose(id: string) {
    onSystem(id);
    onMenuChange(null);
    setQuery("");
    setIndex(-1);
    searchButton.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <div className="obs-chart-heading" data-atlas-obstacle>
        {location && <div className="obs-chart-location">{location}</div>}
        <h1 tabIndex={-1}>{title}</h1>
        <p>{subtitle}</p>
        {layer === "diplomacy" && isChart && (
          <ul className="obs-diplomacy-key" aria-label="Diplomacy legend">
            {Object.keys(relationLinks).map((key) => {
              const status = key as keyof typeof relationLinks;
              return (
                <li key={status} data-status={status}>
                  <i
                    aria-hidden="true"
                    style={{ color: relationLinks[status].color }}
                  />
                  {relationNames[status]}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="obs-map-tools" ref={tools} data-atlas-obstacle>
        <button
          ref={searchButton}
          className="obs-search-toggle"
          aria-label="Search systems"
          title="Find a star system (/)"
          aria-expanded={menu === "search"}
          aria-controls={menu === "search" ? "atlas-search" : undefined}
          onClick={() => onMenuChange(menu === "search" ? null : "search")}
        >
          <Search size={16} aria-hidden="true" />
          <span>Search</span>
          <kbd aria-hidden="true">/</kbd>
        </button>
        {isChart && (
          <button
            ref={layerButton}
            className="obs-layer-toggle"
            aria-label="Map layers"
            aria-expanded={menu === "layers"}
            aria-controls={menu === "layers" ? "atlas-layers" : undefined}
            onClick={() => onMenuChange(menu === "layers" ? null : "layers")}
          >
            <Layers3 size={16} aria-hidden="true" />
            <span>{layers.find((option) => option.id === layer)?.name}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
        )}
        {menu === "layers" && isChart && (
          <div className="obs-popover" id="atlas-layers" data-atlas-obstacle>
            {layers.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                aria-pressed={id === layer}
                onClick={() => {
                  onLayer(id);
                  onMenuChange(null);
                  layerButton.current?.focus({ preventScroll: true });
                }}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{name}</span>
                {id === layer && <Check size={13} aria-hidden="true" />}
              </button>
            ))}
            {isChart && layer === "logistics" && (
              <p className="obs-layer-note">
                {isChain
                  ? "Explore the hyperlane web — lanes link each star to nearby stars, with branches, junctions and loops. Scroll in over a ship marker to inspect its crossing."
                  : "Follow the network and scroll in over a ship marker to inspect its crossing."}
              </p>
            )}
            {(layer === "political" || layer === "diplomacy") && (
              <p className="obs-layer-note">Blocks = empire territory</p>
            )}
            {stop === "galaxy" && (
              <label className="obs-angle">
                Viewing angle <output>{inclination}°</output>
                <input
                  aria-label="Viewing angle"
                  type="range"
                  min="4"
                  max="86"
                  value={inclination}
                  onChange={(e) => onInclination(Number(e.target.value))}
                />
              </label>
            )}
          </div>
        )}
        {menu === "search" && (
          <div
            className="obs-popover obs-search-box"
            id="atlas-search"
            data-atlas-obstacle
          >
            <div className="obs-search-field">
              <Search size={16} aria-hidden="true" />
              <input
                ref={field}
                type="text"
                role="combobox"
                aria-label="Find a star system"
                aria-autocomplete="list"
                aria-expanded="true"
                aria-controls="atlas-search-results"
                aria-activedescendant={
                  active ? "atlas-result-" + active.id : undefined
                }
                placeholder={
                  isChain ? "System name" : "System name or survey code"
                }
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setIndex(-1);
                }}
                onKeyDown={(e) => {
                  if (!matches.length) return;
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const step = e.key === "ArrowDown" ? 1 : -1;
                    setIndex((current) =>
                      current < 0
                        ? step === 1
                          ? 0
                          : matches.length - 1
                        : (current + step + matches.length) % matches.length,
                    );
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    choose((active ?? matches[0]).id);
                  }
                }}
              />
              {query && (
                <button
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    setIndex(-1);
                    field.current?.focus();
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </div>
            <div
              id="atlas-search-results"
              role="listbox"
              aria-label="Matching systems"
            >
              {matches.map((star, position) => (
                <button
                  key={star.id}
                  id={"atlas-result-" + star.id}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === position}
                  onPointerMove={(event) => {
                    if (event.pointerType === "mouse") setIndex(position);
                  }}
                  onClick={() => choose(star.id)}
                >
                  <Sun size={14} aria-hidden="true" />
                  <span>
                    {star.name}
                    <small>{star.regionName}</small>
                  </span>
                </button>
              ))}
            </div>
            {!search && (
              <p>
                {isChain
                  ? "Try Sol or part of a star name."
                  : "Try Proxima Centauri or EC-01917."}
              </p>
            )}
            {search && !matches.length && (
              <p role="status">No matching systems.</p>
            )}
          </div>
        )}
      </div>
      <div className="obs-map-bottom">
        <div
          className="obs-stops"
          role="group"
          aria-label="Map scale"
          data-atlas-obstacle
        >
          {stops.map(({ id, name, icon: Icon }, position) => (
            <button
              key={id}
              aria-label={`View ${id} scale`}
              aria-pressed={stop === id}
              title={`${name} (${position + 1})`}
              onClick={() => onStop(id)}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{name}</span>
            </button>
          ))}
        </div>
        <div className="obs-camera-actions" data-atlas-obstacle>
          {details}
          <CameraControls
            onZoom={onZoom}
            onReset={onReset}
            tilt={
              isChart
                ? {
                    active: inclination >= 60,
                    onToggle: () =>
                      onInclination(
                        inclination >= 60 ? defaultChartInclination : 82,
                      ),
                  }
                : undefined
            }
          />
        </div>
      </div>
    </>
  );
}
