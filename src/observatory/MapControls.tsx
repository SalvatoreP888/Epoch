import { useEffect, useRef, useState } from "react";
import {
  Box,
  Check,
  ChevronDown,
  Crosshair,
  Globe2,
  Layers3,
  Minus,
  Orbit,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Scan,
  Search,
  Sun,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import type { AtlasLevel, GalaxyBand } from "../atlas/types";
import { searchSurveySystems } from "../atlas/SurveyCatalog";
import type { Simulation } from "../sim";

type Stop = AtlasLevel | GalaxyBand;
type Layer = "political" | "logistics" | "resources";
const stops = [
  { id: "galaxy", name: "Galaxy", icon: Orbit },
  { id: "sector", name: "Sector", icon: Scan },
  { id: "neighborhood", name: "Local", icon: Crosshair },
  { id: "system", name: "System", icon: Sun },
  { id: "world", name: "World", icon: Globe2 },
] as const;
const layers = [
  { id: "political", name: "Political", icon: Users },
  { id: "logistics", name: "Shipping lanes", icon: Waypoints },
  { id: "resources", name: "Resources", icon: Box },
] as const;

export default function MapControls({
  sim,
  title,
  subtitle,
  stop,
  layer,
  inclination,
  onLayer,
  onInclination,
  onStop,
  onSystem,
  onDeck,
  onZoom,
  onReset,
}: {
  sim: Simulation;
  title: string;
  subtitle: string;
  stop: Stop;
  layer: Layer;
  inclination: number;
  onLayer: (layer: Layer) => void;
  onInclination: (n: number) => void;
  onStop: (stop: Stop) => void;
  onSystem: (id: string) => void;
  onDeck: () => void;
  onZoom: (delta: number) => void;
  onReset: () => void;
}) {
  const [menu, setMenu] = useState<"search" | "layers" | null>(null);
  const [query, setQuery] = useState("");
  const tools = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !tools.current?.contains(e.target))
        setMenu(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        tools.current
          ?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
          ?.focus();
        setMenu(null);
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  const search = query.trim().toLowerCase();
  const known =
    search && menu === "search"
      ? sim.stars
          .filter((s) => s.name.toLowerCase().includes(search))
          .slice(0, 7)
      : [];
  const matches = [
    ...known,
    ...(search && menu === "search" && known.length < 7
      ? searchSurveySystems(sim.seed, search, 7)
          .filter((s) => !known.some((k) => k.id === s.id))
          .slice(0, 7 - known.length)
      : []),
  ];

  return (
    <>
      <div className="obs-chart-heading">
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <div className="obs-map-tools" ref={tools}>
        <button
          className="obs-search-toggle"
          aria-label="Search systems"
          title="Find a star system"
          aria-expanded={menu === "search"}
          onClick={() => setMenu(menu === "search" ? null : "search")}
        >
          <Search size={15} />
        </button>
        {stop !== "system" && stop !== "world" && (
          <button
            className="obs-layer-toggle"
            aria-label="Map layers"
            aria-expanded={menu === "layers"}
            onClick={() => setMenu(menu === "layers" ? null : "layers")}
          >
            <Layers3 size={16} />
            <span>{layers.find((l) => l.id === layer)?.name}</span>
            <ChevronDown size={12} />
          </button>
        )}
        {menu === "layers" && stop !== "system" && stop !== "world" && (
          <div className="obs-popover">
            {layers.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                aria-pressed={id === layer}
                onClick={() => {
                  onLayer(id);
                  setMenu(null);
                }}
              >
                <Icon size={15} />
                <span>{name}</span>
                {id === layer && <Check size={13} />}
              </button>
            ))}
            {stop === "galaxy" && layer !== "resources" && (
              <p className="obs-layer-note">
                Nearby settlements are spaced apart on this chart. Zoom into a
                sector for true distances.
              </p>
            )}
            {stop === "galaxy" && (
              <label className="obs-angle">
                Viewing angle <output>{inclination}°</output>
                <input
                  aria-label="Viewing angle"
                  type="range"
                  min="10"
                  max="78"
                  value={inclination}
                  onChange={(e) => onInclination(Number(e.target.value))}
                />
              </label>
            )}
          </div>
        )}
        {menu === "search" && (
          <div className="obs-popover obs-search-box">
            <label>
              <Search size={15} />
              <input
                autoFocus
                aria-label="Find a star system"
                placeholder="Find a star system"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button aria-label="Clear search" onClick={() => setQuery("")}>
                  <X size={13} />
                </button>
              )}
            </label>
            {matches.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  onSystem(s.id);
                  setMenu(null);
                  setQuery("");
                }}
              >
                <Sun size={14} />
                <span>{s.name}</span>
              </button>
            ))}
            {search && !matches.length && <p>No matching systems</p>}
          </div>
        )}
      </div>
      <div className="obs-map-bottom">
        <div className="obs-stops" role="group" aria-label="Map scale">
          {stops.map(({ id, name, icon: Icon }, i) => (
            <button
              key={id}
              aria-label={`View ${id} scale`}
              aria-pressed={stop === id}
              title={`${name} (${i + 1})`}
              onClick={() => onStop(id)}
            >
              <Icon size={15} />
              <span>{name}</span>
            </button>
          ))}
        </div>
        <button
          className="obs-deck-toggle"
          onClick={onDeck}
          aria-label="Open observation deck"
          title="Open observation deck"
        >
          <PanelRightOpen size={16} />
          <span>Deck</span>
        </button>
        <div className="obs-zoom" role="group" aria-label="Map camera">
          <button
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => onZoom(-1)}
          >
            <Minus size={16} />
          </button>
          <button
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => onZoom(1)}
          >
            <Plus size={16} />
          </button>
          <button
            aria-label="Reset map view"
            title="Reset map view (Home)"
            onClick={onReset}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </div>
    </>
  );
}
