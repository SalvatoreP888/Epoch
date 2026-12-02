import { useState } from "react";
import { ArrowRight, Crosshair, Plus } from "lucide-react";
import { eta } from "../atlas/AtlasInspector";
import { VesselMark } from "../atlas/FlightProfile";
import { formatTonnes } from "../persistence";
import type { Ship, ShipKind, Simulation } from "../sim";

const kinds: Record<ShipKind, string> = {
  freighter: "Freighter",
  colony: "Colony ship",
  warship: "Warship",
};

export default function Fleets({
  sim,
  onTrack,
  onLocate,
  onDispatch,
}: {
  sim: Simulation;
  onTrack: (ship: Ship) => void;
  onLocate: (starId: string) => void;
  onDispatch?: () => void;
}) {
  const [filter, setFilter] = useState<ShipKind | "all">("all");
  const ships = sim.ships.filter((s) => filter === "all" || s.kind === filter);
  const names = new Map(sim.stars.map((s) => [s.id, s.name]));
  return (
    <section className="obs-records obs-fleet-page">
      <div className="obs-page-heading">
        <div>
          <h1>Fleets</h1>
          <p>{sim.ships.length} vessels in interstellar transit</p>
        </div>
        <label>
          Vessel class
          <select
            aria-label="Filter vessels"
            value={filter}
            onChange={(e) => setFilter(e.target.value as ShipKind | "all")}
          >
            <option value="all">All vessels</option>
            {Object.entries(kinds).map(([key, name]) => (
              <option value={key} key={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {onDispatch && (
        <button className="obs-action" onClick={onDispatch}>
          <Plus size={15} />
          Dispatch vessel
        </button>
      )}
      {ships.length ? (
        <table className="obs-fleet-table">
          <thead>
            <tr>
              <th>Vessel</th>
              <th>Route</th>
              <th>Cargo</th>
              <th>Crossing</th>
              <th>Arrival in</th>
              <th>
                <span className="obs-sr">Camera</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {ships.map((ship) => {
              const faction = sim.factions[ship.owner];
              const { science, ...mass } = ship.cargo;
              return (
                <tr key={ship.id}>
                  <td>
                    <div className="obs-vessel">
                      <span style={{ color: faction?.color }}>
                        <VesselMark kind={ship.kind} size={27} />
                      </span>
                      <div>
                        <b>{ship.name}</b>
                        <small>
                          {faction?.name} · {kinds[ship.kind]}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="obs-route">
                      <button onClick={() => onLocate(ship.origin)}>
                        {names.get(ship.origin)}
                      </button>
                      <ArrowRight size={13} />
                      <button onClick={() => onLocate(ship.destination)}>
                        {names.get(ship.destination)}
                      </button>
                    </div>
                  </td>
                  <td className="obs-cargo">
                    {formatTonnes(
                      Object.values(mass).reduce((n, v) => n + v, 0),
                    )}{" "}
                    kt{science > 0 && <small>{formatTonnes(science)} RP</small>}
                  </td>
                  <td>
                    <div className="obs-crossing">
                      <i>
                        <b style={{ width: ship.progress * 100 + "%" }} />
                      </i>
                      {(ship.progress * 100).toFixed(1)}%
                    </div>
                  </td>
                  <td className="obs-arrival">
                    {eta((1 - ship.progress) * ship.totalYears)}
                  </td>
                  <td>
                    <button
                      className="obs-track"
                      onClick={() => onTrack(ship)}
                      aria-label={`Track ${ship.name}`}
                    >
                      <Crosshair size={15} />
                      Track
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="obs-empty">No vessels of this class are in transit.</p>
      )}
    </section>
  );
}
