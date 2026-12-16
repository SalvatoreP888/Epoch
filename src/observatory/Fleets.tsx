import { useLayoutEffect, useRef, type RefObject } from "react";
import { ArrowRight, Box, Crosshair, Plus, Search } from "lucide-react";
import { eta, playbackEta } from "./time";
import { VesselMark } from "../atlas/FlightProfile";
import { formatPeople, formatTonnes } from "../persistence";
import { tradeLegNames } from "../diplomacy";
import { stationedHulls } from "../war";
import { resourceLabels } from "../sim";
import type { Ship, ShipKind, Simulation } from "../sim";

const kinds: Record<ShipKind, string> = {
  freighter: "Freighter",
  colony: "Colony ship",
  warship: "Warship",
  troopTransport: "Troop transport",
};

export type FleetFilters = { query: string; kind: ShipKind | "all" | "trade" };

export default function Fleets({
  sim,
  paused,
  speed,
  filters,
  onFilters,
  scrollPosition,
  restoreShip,
  onTrack,
  onInspect,
  onLocate,
  onDispatch,
}: {
  sim: Simulation;
  paused: boolean;
  speed: number;
  filters: FleetFilters;
  onFilters: (filters: FleetFilters) => void;
  scrollPosition: RefObject<number>;
  restoreShip: RefObject<string | null>;
  onTrack: (ship: Ship) => void;
  onInspect: (ship: Ship) => void;
  onLocate: (starId: string) => void;
  onDispatch?: () => void;
}) {
  const page = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const stationedWarships = sim.stars.reduce(
    (total, star) => total + (star.destroyed ? 0 : stationedHulls(star)),
    0,
  );
  const names = new Map(sim.stars.map((star) => [star.id, star.name]));
  const waypointNames = (ship: Ship) =>
    (Array.isArray(ship.route?.hops) ? ship.route.hops : [])
      .slice(0, -1)
      .map((hop) => names.get(hop.to))
      .filter((name): name is string => !!name);
  const search = filters.query.trim().toLowerCase();
  const filtering = filters.kind !== "all" || search.length > 0;
  const ships = sim.ships.filter(
    (ship) =>
      (filters.kind === "trade"
        ? !!ship.trade
        : filters.kind === "all" || ship.kind === filters.kind) &&
      (!search ||
        [
          ship.name,
          names.get(ship.origin),
          names.get(ship.destination),
          ...waypointNames(ship),
        ].some((value) => value?.toLowerCase().includes(search))),
  );

  useLayoutEffect(() => {
    if (!page.current) return;
    page.current.scrollTop = scrollPosition.current;
    if (!restoreShip.current) return;
    const button = Array.from(
      page.current.querySelectorAll<HTMLButtonElement>("[data-inspect-ship]"),
    ).find(
      (candidate) => candidate.dataset.inspectShip === restoreShip.current,
    );
    (button ?? heading.current)?.focus({ preventScroll: true });
    restoreShip.current = null;
  }, [scrollPosition, restoreShip]);

  function updateFilters(next: FleetFilters) {
    if (page.current) page.current.scrollTop = 0;
    scrollPosition.current = 0;
    onFilters(next);
  }

  return (
    <section
      ref={page}
      className="obs-records obs-fleet-page"
      onScroll={(event) => {
        scrollPosition.current = event.currentTarget.scrollTop;
      }}
    >
      <div className="obs-page-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Fleets
          </h1>
          <p>
            {sim.ships.length} vessels in interstellar transit
            {stationedWarships > 0 && (
              <> · {stationedWarships} warship hulls stationed in orbit</>
            )}
          </p>
        </div>
        {onDispatch && (
          <button className="obs-action" onClick={onDispatch}>
            <Plus size={16} aria-hidden="true" /> Dispatch vessel
          </button>
        )}
      </div>
      <div className="obs-record-filters">
        <label className="obs-field">
          <span>Vessel or system</span>
          <span className="obs-field-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={filters.query}
              placeholder="Search by name"
              onChange={(event) =>
                updateFilters({ ...filters, query: event.target.value })
              }
            />
          </span>
        </label>
        <label className="obs-field">
          <span>Vessel class</span>
          <select
            aria-label="Filter vessels"
            value={filters.kind}
            onChange={(event) =>
              updateFilters({
                ...filters,
                kind: event.target.value as FleetFilters["kind"],
              })
            }
          >
            <option value="all">All vessels</option>
            <option value="trade">Trade voyages</option>
            {Object.entries(kinds).map(([kind, name]) => (
              <option value={kind} key={kind}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {filtering && (
          <button
            className="obs-quiet-button"
            onClick={() => updateFilters({ query: "", kind: "all" })}
          >
            Clear filters
          </button>
        )}
      </div>
      {ships.length ? (
        <table
          className="obs-fleet-table"
          role="table"
          aria-label="Vessels in transit"
        >
          <thead>
            <tr>
              <th scope="col">Vessel</th>
              <th scope="col">Route</th>
              <th scope="col">Cargo</th>
              <th scope="col">Progress</th>
              <th scope="col">Arrival in</th>
              <th scope="col">
                <span className="obs-sr">Camera</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {ships.map((ship) => {
              const faction = sim.factions[ship.owner];
              const trade = ship.trade;
              const { science, ...mass } = ship.cargo;
              const remaining = Math.max(
                0,
                (1 - ship.progress) * ship.totalYears,
              );
              const hops = Array.isArray(ship.route?.hops)
                ? ship.route.hops
                : [];
              const fuelCapacity =
                ship.fuelCapacity !== undefined &&
                Number.isFinite(ship.fuelCapacity)
                  ? ship.fuelCapacity
                  : undefined;
              const fuelStatus =
                fuelCapacity !== undefined
                  ? `Fuel ${Math.round(ship.fuel ?? 0)}/${fuelCapacity} jumps`
                  : null;
              return (
                <tr key={ship.id} data-trade={trade?.leg}>
                  <td data-column="vessel">
                    <div className="obs-vessel">
                      <span style={{ color: faction?.color }}>
                        <VesselMark kind={ship.kind} size={27} />
                      </span>
                      <div>
                        <b>{ship.name}</b>
                        <small>
                          {faction?.name} ·{" "}
                          {trade ? "Trade freighter" : kinds[ship.kind]}
                        </small>
                        {trade && (
                          <small className="obs-trade-leg">
                            {tradeLegNames[trade.leg]}
                          </small>
                        )}
                        {(ship.troops ?? 0) > 0 && (
                          <small className="obs-trade-leg">
                            {formatPeople(ship.troops!)} troops aboard
                          </small>
                        )}
                      </div>
                    </div>
                  </td>
                  <td data-column="route">
                    <div className="obs-route">
                      <button onClick={() => onLocate(ship.origin)}>
                        {names.get(ship.origin)}
                      </button>
                      <ArrowRight size={13} aria-hidden="true" />
                      <button onClick={() => onLocate(ship.destination)}>
                        {names.get(ship.destination)}
                      </button>
                    </div>
                    {hops.length > 1 && (
                      <small className="fleet-via">
                        via {hops.length - 1} waypoint
                        {hops.length - 1 === 1 ? "" : "s"} · {hops.length} hops
                      </small>
                    )}
                  </td>
                  <td className="obs-cargo" data-column="cargo">
                    {trade ? (
                      <>
                        {trade.quantity} kt{" "}
                        {resourceLabels[
                          trade.leg === "return"
                            ? trade.requested
                            : trade.offered
                        ].toLowerCase()}
                        {trade.leg === "outbound" && (
                          <small>
                            For {trade.quantity} kt{" "}
                            {resourceLabels[trade.requested].toLowerCase()}
                          </small>
                        )}
                      </>
                    ) : (
                      <>
                        {formatTonnes(
                          Object.values(mass).reduce(
                            (total, value) => total + value,
                            0,
                          ),
                        )}{" "}
                        kt
                        {science > 0 && (
                          <small>{formatTonnes(science)} RP</small>
                        )}
                      </>
                    )}
                  </td>
                  <td data-column="progress">
                    <div className="obs-crossing">
                      <i aria-hidden="true">
                        <b style={{ width: ship.progress * 100 + "%" }} />
                      </i>
                      <span>{(ship.progress * 100).toFixed(1)}%</span>
                    </div>
                  </td>
                  <td className="obs-arrival" data-column="arrival">
                    <span>
                      {eta(remaining)} <small>sim.</small>
                    </span>
                    {fuelStatus && (
                      <small
                        className={
                          "fleet-fuel" + (ship.waitingForFuel ? " waiting" : "")
                        }
                      >
                        {fuelStatus}
                        {ship.waitingForFuel ? " · waiting for fuel" : ""}
                      </small>
                    )}
                    {!paused && (
                      <small className="obs-playback-estimate">
                        {playbackEta(remaining, speed)} at {speed}×
                      </small>
                    )}
                  </td>
                  <td data-column="actions">
                    <div className="obs-fleet-actions">
                      <button
                        className="obs-track"
                        onClick={() => onTrack(ship)}
                        aria-label={`Track route for ${ship.name}`}
                      >
                        <Crosshair size={15} aria-hidden="true" /> Track route
                      </button>
                      <button
                        className="obs-track obs-inspect-ship"
                        data-inspect-ship={ship.id}
                        onClick={() => {
                          scrollPosition.current = page.current?.scrollTop ?? 0;
                          restoreShip.current = ship.id;
                          onInspect(ship);
                        }}
                        aria-label={`Inspect ship ${ship.name}`}
                      >
                        <Box size={15} aria-hidden="true" /> Inspect ship
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="obs-empty" role="status">
          {filtering
            ? "No vessels match these filters."
            : "No vessels are in transit."}
        </p>
      )}
    </section>
  );
}
