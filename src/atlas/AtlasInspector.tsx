import { useEffect, useState, useRef } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Box,
  Check,
  ChevronRight,
  Clock3,
  Crosshair,
  Factory,
  Globe2,
  MapPin,
  Orbit,
  Rocket,
  Users,
  X,
} from "lucide-react";
import type { Cargo, Facility, Hauler, Ship, Simulation, Star } from "../sim";
import {
  distanceLY,
  emptyCargo,
  travelYears,
  getInventory,
  RESOURCES,
  resourceLabels,
  resourceUnits,
} from "../sim";
import {
  getFacilityWorld,
  getWorlds,
  shipActiveLeg,
  type World,
} from "../worlds";
import { formatPeople, formatPopulation, formatTonnes } from "../persistence";
import { paintWorldThumbnail } from "./PlanetSurface";
import type { AtlasLevel, AtlasNavigation, AtlasTarget } from "./types";
import FlightProfile, { VesselMark } from "./FlightProfile";
import StellarPortrait from "./StellarPortrait";
import { eta, playbackEta } from "../observatory/time";
import { tradeLegNames } from "../diplomacy";
import { clampedGarrisonTroops, sanitizedFortifications, stationedHulls, TROOP_SUPPLY_PER_YEAR } from "../war";
import { fleetNameFor } from "../story";

interface Props {
  sim: Simulation;
  star: Star;
  nav: AtlasNavigation;
  inspected: AtlasTarget | null;
  paused?: boolean;
  speed: number;
  followId: string | null;
  shipViewActive: boolean;
  onInspectShip: (ship: Ship) => void;
  onFollow: (target: AtlasTarget) => void;
  onClose: () => void;
  onClear: () => void;
  onNavigate: (level: AtlasLevel, starId: string, worldIndex?: number) => void;
  onInspect: (target: AtlasTarget) => void;
  onDispatch?: (starId: string) => void;
  onOverview: () => void;
}
const targetFor = (
  kind: AtlasTarget["kind"],
  id: string,
  label: string,
): AtlasTarget => ({ kind, id, label, x: 0, y: 0, r: 0 });
const sumMass = (cargo: Cargo) =>
  RESOURCES.reduce((v, r) => v + (r === "science" ? 0 : cargo[r]), 0);
const carrierName = (h: Hauler) => h.name;
export function WorldToken({
  world,
  seed,
  large = false,
}: {
  world: World;
  seed: number;
  large?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    return paintWorldThumbnail(el, world, seed);
  }, [world.id, world.type, seed, large]);
  return (
    <i className="world-token">
      <canvas
        ref={canvas}
        width={large ? 280 : 52}
        height={large ? 280 : 52}
        aria-hidden="true"
      />
    </i>
  );
}
function Stockpile({ inventory }: { inventory: Cargo }) {
  return (
    <div className="atlas-stockpile">
      {RESOURCES.filter((r) => inventory[r] > 0.001).map((r) => (
        <div key={r}>
          <span>{resourceLabels[r]}</span>
          <b>
            {formatTonnes(inventory[r])} <small>{resourceUnits[r]}</small>
          </b>
        </div>
      ))}
      {RESOURCES.every((r) => inventory[r] <= 0.001) && (
        <p className="atlas-empty">No cargo stored.</p>
      )}
    </div>
  );
}
function Section({
  children,
  count,
}: {
  children: React.ReactNode;
  count?: number;
}) {
  return (
    <h3 className="atlas-section-title">
      {children}
      {count !== undefined && <span>{count.toString().padStart(2, "0")}</span>}
    </h3>
  );
}
function dataRow(name: string, value: string) {
  return (
    <div className="atlas-fact" key={name}>
      <span>{name}</span>
      <b>{value}</b>
    </div>
  );
}
/**
 * Months of food/fuel/metal upkeep `stocks` cover for `troops` at the
 * TROOP_*_PER_YEAR rates, bound by the scarcest resource. Under a month of
 * the binding stock the force starves on the next ticks, hence the label.
 */
function monthsOfUpkeep(troops: number, stocks: Cargo) {
  if (troops <= 0) return Infinity;
  return Math.min(
    ...(["food", "fuel", "metal"] as const).map(
      (r) => stocks[r] / ((troops * TROOP_SUPPLY_PER_YEAR[r]) / 12),
    ),
  );
}
function supplyLabel(troops: number, stocks: Cargo) {
  const months = monthsOfUpkeep(troops, stocks);
  const span = months >= 999 ? "999+ months" : `${months.toFixed(1)} months`;
  return `${span} of upkeep (${months >= 1 ? "supplied" : "starving"})`;
}

export default function AtlasInspector({
  sim,
  star,
  nav,
  inspected,
  paused = false,
  speed,
  followId,
  shipViewActive,
  onInspectShip,
  onFollow,
  onClose,
  onClear,
  onNavigate,
  onInspect,
  onDispatch,
  onOverview,
}: Props) {
  const sol = sim.stars.find((system) => system.id === "sol")!;
  const worlds = getWorlds(sim, star);
  const world = worlds[nav.worldIndex] || worlds[0];
  const planetary = nav.level === "world" && !!world;
  const [tab, setTab] = useState<"overview" | "traffic" | "industry">(
    "overview",
  );
  useEffect(() => {
    setTab("overview");
  }, [star.id, nav.level, nav.worldIndex]);
  const facilities = star.facilities.filter(
    (f) => !planetary || getFacilityWorld(star, f) === world.index,
  );
  const local = star.haulers.filter(
    (h) =>
      !planetary ||
      h.originWorld === world.index ||
      h.destinationWorld === world.index,
  );
  const fleet = sim.ships.filter((s) => {
    if (planetary) {
      return (
        (s.origin === star.id && s.originWorld === world.index) ||
        (s.destination === star.id && s.destinationWorld === world.index)
      );
    }
    return (
      s.origin === star.id ||
      s.destination === star.id ||
      (Array.isArray(s.route?.hops) &&
        s.route.hops.some(
          (hop) => hop.from === star.id || hop.to === star.id,
        ))
    );
  });
  const sh =
    inspected?.kind === "ship"
      ? sim.ships.find((s) => s.id === inspected.id)
      : undefined;
  const h =
    inspected?.kind === "hauler"
      ? star.haulers.find((s) => s.id === inspected.id)
      : undefined;
  const f =
    inspected?.kind === "facility"
      ? star.facilities.find((s) => s.id === inspected.id)
      : undefined;
  const carrierActive = !!(sh || h || f);
  const receipt =
    inspected && !carrierActive
      ? sim.stars
          .flatMap((s) => s.receipts || [])
          .find((r) => r.carrierId === inspected.id)
      : undefined;
  const carrier = sh || h;
  const selectedFacilityWorld = f
    ? worlds[getFacilityWorld(star, f)]
    : undefined;
  const starName = (id: string) =>
    sim.stars.find((x) => x.id === id)?.name || id;
  const shipHops =
    sh && Array.isArray(sh.route?.hops) && sh.route.hops.length > 1
      ? sh.route.hops
      : [];
  const shipLeg = sh ? shipActiveLeg(sh, sh.progress) : null;
  const shipWaypoints = shipHops.slice(0, -1).map((hop) => starName(hop.to));
  const shipFuelLabel =
    sh && sh.fuelCapacity !== undefined && Number.isFinite(sh.fuelCapacity)
      ? `${Math.round(sh.fuel ?? 0)}/${sh.fuelCapacity} jumps${sh.waitingForFuel ? " · waiting for deuterium" : ""}`
      : null;
  const facilityName = (id: string) =>
    star.facilities.find((x) => x.id === id)?.name || id;
  const systemName = star.id === "sol" ? "Solar System" : `${star.name} system`;
  const garrison = clampedGarrisonTroops(star);
  const path = (a: string, b: string) => (
    <div className="flight-path">
      <div>
        <i />
        <strong>{a}</strong>
      </div>
      <span />
      <div>
        <i />
        <strong>{b}</strong>
      </div>
    </div>
  );
  const isDetail = !!(
    inspected && ["ship", "hauler", "facility"].includes(inspected.kind)
  );
  const headerTitle =
    sh?.name ||
    (h ? carrierName(h) : "") ||
    f?.name ||
    (isDetail ? inspected?.label : "") ||
    (planetary ? world.name : systemName);
  const owner = sh ? sh.owner : star.owner;
  const ownerName = owner >= 0 ? sim.factions[owner].name : "Unclaimed";
  const arrival = carrier
    ? Math.max(0, (1 - carrier.progress) * carrier.totalYears)
    : 0;
  function shipRow(s: Ship) {
    return (
      <button
        className="atlas-row traffic-row"
        key={s.id}
        onClick={() => onInspect(targetFor("ship", s.id, s.name))}
      >
        <span className="transit-symbol">
          <VesselMark kind={s.kind} size={21} />
        </span>
        <span>
          <b>{s.name}</b>
          <small>
            {starName(s.origin)} → {starName(s.destination)}
          </small>
        </span>
        <em>{eta((1 - s.progress) * s.totalYears)}</em>
      </button>
    );
  }
  function haulerRow(s: Hauler) {
    return (
      <button
        className="atlas-row traffic-row"
        key={s.id}
        onClick={() => onInspect(targetFor("hauler", s.id, carrierName(s)))}
      >
        <span className="transit-symbol local">
          <VesselMark kind={s.mode} size={21} />
        </span>
        <span>
          <b>{carrierName(s)}</b>
          <small>
            {worlds[s.originWorld]?.name} → {worlds[s.destinationWorld]?.name}
          </small>
        </span>
        <em>{eta((1 - s.progress) * s.totalYears)}</em>
      </button>
    );
  }
  function facilityRow(fac: Facility) {
    return (
      <button
        className="atlas-row"
        key={fac.id}
        onClick={() => onInspect(targetFor("facility", fac.id, fac.name))}
      >
        <Factory size={15} />
        <span>
          <b>{fac.name}</b>
          <small>
            {worlds[getFacilityWorld(star, fac)]?.name} · {fac.location}
          </small>
        </span>
        <ChevronRight size={13} />
      </button>
    );
  }
  return (
    <aside
      className="atlas-inspector"
      aria-label="Atlas inspector"
      data-paused={paused}
    >
      <div className="atlas-inspector-bar">
        <Crosshair size={14} />
        <span>{shipViewActive ? "Flight details" : "Inspector"}</span>
        <span className="inspector-mode">
          {shipViewActive
            ? "Interstellar"
            : isDetail
              ? "Selection"
              : planetary
                ? "World"
                : "Star system"}
        </span>
        <button
          className="obs-panel-close"
          data-dialog-close
          aria-label={
            shipViewActive ? "Close flight details" : "Close atlas inspector"
          }
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      <div
        className="atlas-inspector-body"
        key={`${star.id}-${nav.level}-${nav.worldIndex}-${isDetail ? inspected?.id : ""}`}
      >
        {isDetail && !shipViewActive && (
          <button className="atlas-back" onClick={onClear}>
            <ArrowLeft size={13} />
            Back to {planetary ? world.name : star.name}
          </button>
        )}
        {!isDetail && (
          <div
            className={"inspector-art " + (planetary ? "planetary" : "stellar")}
          >
            {planetary ? (
              <WorldToken world={world} seed={sim.seed} large />
            ) : (
              <StellarPortrait star={star} seed={sim.seed} paused={paused} />
            )}
            <div className="target-cross" />
            <span className="atlas-catalog">
              {planetary
                ? `W / ${String(world.index + 1).padStart(2, "0")}`
                : `SYS / ${String(sim.stars.indexOf(star) + 1).padStart(3, "0")}`}
            </span>
          </div>
        )}
        <div className="atlas-title">
          <div className="atlas-owner">
            <i
              style={{
                background: owner >= 0 ? sim.factions[owner].color : "#8394a8",
              }}
            />
            {ownerName}
          </div>
          <h2>{headerTitle}</h2>
          <p>
            {carrier
              ? sh
                ? sh.trade
                  ? "Interstellar trade freighter"
                  : `${sh.kind} · Interstellar flight`
                : `${h?.mode} transport`
              : f
                ? `${selectedFacilityWorld?.name} · ${f.location} facility`
                : planetary
                  ? world.type
                  : star.type}
          </p>
        </div>
        {isDetail ? (
          <div className="atlas-panel-content">
            {carrier && (
              <>
                <Section>Flight plan</Section>
                <FlightProfile
                  kind={sh?.kind ?? h!.mode}
                  progress={carrier.progress}
                />
                {path(
                  sh ? starName(sh.origin) : worlds[h!.originWorld]?.name,
                  sh
                    ? starName(sh.destination)
                    : worlds[h!.destinationWorld]?.name,
                )}
                {sh && shipHops.length > 1 && (
                  <p className="atlas-secondary atlas-route-via">
                    via {shipWaypoints.join(" → ")}
                  </p>
                )}
                {sh && shipLeg && shipHops.length > 1 && (
                  <p className="atlas-secondary atlas-route-leg">
                    Leg {shipLeg.index + 1} of {shipHops.length}:{" "}
                    {starName(shipLeg.from)} → {starName(shipLeg.to)}
                  </p>
                )}
                {h && (
                  <p className="atlas-secondary">
                    {facilityName(h.origin)} → {facilityName(h.destination)}
                  </p>
                )}
                <div className="obs-flight-readout">
                  <div className="flight-eta">
                    <Clock3 size={16} aria-hidden="true" />
                    <span>Time to arrival</span>
                    <b>
                      {eta(arrival)} <small>sim.</small>
                    </b>
                  </div>
                  <progress
                    value={carrier.progress}
                    max={1}
                    aria-label="Crossing progress"
                  />
                  <div className="flight-time">
                    <span>{(carrier.progress * 100).toFixed(1)}% complete</span>
                    <span>Year {carrier.arrivalYear.toFixed(1)}</span>
                  </div>
                  {!paused && (
                    <p className="obs-playback-estimate">
                      {playbackEta(arrival, speed)} at {speed}× playback
                    </p>
                  )}
                </div>
                {sh?.trade && (
                  <section
                    className="obs-trade-terms"
                    aria-label="Trade agreement"
                  >
                    <Section>Trade agreement</Section>
                    <p>{tradeLegNames[sh.trade.leg]}</p>
                    <dl>
                      <div>
                        <dt>Offered cargo</dt>
                        <dd>
                          {sh.trade.quantity} kt{" "}
                          {resourceLabels[sh.trade.offered].toLowerCase()}
                        </dd>
                      </div>
                      <div>
                        <dt>Agreed return cargo</dt>
                        <dd>
                          {sh.trade.quantity} kt{" "}
                          {resourceLabels[sh.trade.requested].toLowerCase()}
                        </dd>
                      </div>
                    </dl>
                  </section>
                )}
                <Section>Cargo manifest</Section>
                <Stockpile inventory={carrier.cargo} />
                {sh &&
                  dataRow(
                    "People aboard",
                    sh.population < 0.1
                      ? Math.round(sh.population * 1_000_000).toLocaleString(
                          "en-US",
                        )
                      : formatPopulation(sh.population),
                  )}
                {sh &&
                  (sh.troops ?? 0) > 0 &&
                  dataRow("Troops aboard", `${formatPeople(sh.troops!)} troops`)}
                {sh && shipFuelLabel && dataRow("Fuel", shipFuelLabel)}
                {sh && !shipViewActive && (
                  <button
                    id="inspect-selected-ship"
                    className="atlas-primary atlas-follow"
                    onClick={() => onInspectShip(sh)}
                  >
                    <Box size={15} /> Inspect ship <ArrowRight size={14} />
                  </button>
                )}
                {!shipViewActive && (
                  <button
                    aria-pressed={followId === carrier.id}
                    className="atlas-primary atlas-follow"
                    onClick={() => onFollow(inspected!)}
                  >
                    <Crosshair size={15} />
                    {followId === carrier.id
                      ? "Stop tracking"
                      : sh
                        ? "Track route"
                        : "Track vessel"}
                    <ArrowRight size={14} />
                  </button>
                )}
                <div className="atlas-detail-actions">
                  {sh ? (
                    <>
                      <button
                        onClick={() =>
                          onNavigate("system", sh.origin, sh.originWorld)
                        }
                      >
                        Origin system <ArrowUpRight size={13} />
                      </button>
                      <button
                        onClick={() =>
                          onNavigate(
                            "system",
                            sh.destination,
                            sh.destinationWorld,
                          )
                        }
                      >
                        Destination system <ArrowUpRight size={13} />
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() =>
                        onNavigate("world", star.id, h!.destinationWorld)
                      }
                    >
                      Explore destination <ArrowRight size={14} />
                    </button>
                  )}
                </div>
              </>
            )}
            {f && (
              <>
                <Section>Facility inventory</Section>
                <Stockpile inventory={f.inventory} />
                {f.reserves !== undefined &&
                  dataRow(
                    "Remaining deposits",
                    `${formatTonnes(f.reserves)} kt`,
                  )}
                <button
                  className="atlas-primary"
                  onClick={() =>
                    onNavigate("world", star.id, getFacilityWorld(star, f))
                  }
                >
                  <MapPin size={15} />
                  Locate on {selectedFacilityWorld?.name}
                  <ArrowRight size={14} />
                </button>
              </>
            )}
            {!f &&
              !carrier &&
              (receipt ? (
                <>
                  <Section>Delivery receipt</Section>
                  <p className="atlas-delivery" role="status">
                    <Check size={17} />
                    Delivered in {receipt.year.toFixed(1)}
                  </p>
                  <Stockpile inventory={receipt.cargo} />
                </>
              ) : (
                <p className="atlas-empty">
                  This vessel has finished its crossing. See the chronicle for
                  subsequent events.
                </p>
              ))}
          </div>
        ) : (
          <>
            <div className="atlas-metrics">
              <div>
                {planetary ? <Orbit size={14} /> : <Globe2 size={14} />}
                <span>
                  {planetary ? "Orbit" : "Worlds"}
                  <b>
                    {planetary
                      ? `${world.radiusAU.toFixed(2)} AU`
                      : worlds.length}
                  </b>
                </span>
              </div>
              <div>
                <Users size={14} />
                <span>
                  Population
                  <b>
                    {formatPopulation(
                      planetary ? world.population : star.population,
                    )}
                  </b>
                </span>
              </div>
            </div>
            <div className="atlas-tabs">
              {(["overview", "traffic", "industry"] as const).map((t) => (
                <button
                  key={t}
                  aria-pressed={t === tab}
                  className={t === tab ? "active" : ""}
                  onClick={() => setTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <div key={tab} className="atlas-panel-content atlas-tab-content">
              {tab === "overview" &&
                (planetary ? (
                  <>
                    <Section>Planetary survey</Section>
                    {dataRow(
                      "Radius",
                      `${Math.round(world.radiusKm).toLocaleString()} km`,
                    )}
                    {dataRow(
                      "Orbital period",
                      `${world.periodYears.toFixed(2)} yr`,
                    )}
                    {dataRow("Specialization", world.specialization)}
                    {dataRow(
                      "Habitability",
                      `${Math.round(world.habitability * 100)}%`,
                    )}
                    <p className="atlas-secondary">
                      {world.traits.join(" · ")}
                    </p>
                    <Section>Facilities</Section>
                    {facilities.map(facilityRow)}
                    {!facilities.length && (
                      <p className="atlas-empty">
                        No facilities on this world.
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    {star.id !== "sol" && (
                      <section className="survey-range">
                        <Section>Distance from Sol</Section>
                        <p>
                          <b>
                            {distanceLY(sol, star).toLocaleString("en-US", {
                              maximumFractionDigits:
                                distanceLY(sol, star) < 100 ? 2 : 0,
                            })}{" "}
                            ly{sim.galaxy === "chain" ? " straight-line" : ""}
                          </b>
                          <span>
                            {Math.ceil(
                              travelYears(sim, sol, star),
                            ).toLocaleString("en-US")}{" "}
                            {sim.galaxy === "chain"
                              ? "years from Sol along the hyperlane network"
                              : "yr at Terran cruise speed"}
                          </span>
                        </p>
                      </section>
                    )}
                    {star.owner >= 0 && (
                      <>
                        <Section>Planet defence</Section>
                        {dataRow(
                          "Soldiers guarding planet",
                          formatPopulation(garrison),
                        )}
                        {dataRow(
                          "Warships parked here",
                          `${stationedHulls(star)}`,
                        )}
                        {dataRow(
                          "Space defence",
                          `${Math.round(star.defense)} strength`,
                        )}
                        {sanitizedFortifications(star) > 0 &&
                          dataRow(
                            "Fortifications",
                            `${Math.round(sanitizedFortifications(star))} points`,
                          )}
                        {garrison > 0 &&
                          dataRow(
                            "Soldier supplies",
                            supplyLabel(
                              garrison,
                              star.facilities.find((f) => f.kind === "port")
                                ?.inventory ?? emptyCargo(),
                            ),
                          )}
                        {star.invasion &&
                          dataRow(
                            "Invasion",
                            `${sim.factions[star.invasion.factionId]?.name ?? "Unknown"} · ${formatPeople(star.invasion.troops)} troops`,
                          )}
                        {star.invasion &&
                          dataRow(
                            "Attacker supplies",
                            supplyLabel(
                              star.invasion.troops,
                              star.invasion.supplies,
                            ),
                          )}
                        {star.occupation && (
                          <>
                            <Section>Occupation</Section>
                            {dataRow(
                              "Occupied by",
                              sim.factions[star.occupation.by]?.name ??
                                "Occupying power",
                            )}
                            {dataRow(
                              "Policy",
                              star.occupation.policy === "harsh"
                                ? "Harsh rule"
                                : "Lenient rule",
                            )}
                            {dataRow(
                              "Resistance",
                              `${Math.round(Math.max(0, Math.min(100, star.occupation.resistance)))}%`,
                            )}
                            {dataRow(
                              "Compliance",
                              `${Math.round(Math.max(0, Math.min(100, star.occupation.compliance)))}%`,
                            )}
                            <p className="atlas-secondary">
                              Unrest under occupation cuts this world’s output
                              until resistance fades or compliance grows.
                            </p>
                          </>
                        )}
                        {(stationedHulls(star) > 0 ||
                          (star.fleetHonors?.length ?? 0) > 0 ||
                          (star.fleetVeterancy ?? 0) > 0) && (
                          <>
                            <Section>Orbiting fleet</Section>
                            {dataRow("Fleet", fleetNameFor(sim, star))}
                            {dataRow(
                              "Veterancy",
                              `${Math.round(Math.max(0, Math.min(100, star.fleetVeterancy ?? 0)))}%`,
                            )}
                            {dataRow(
                              "Battle honours",
                              star.fleetHonors?.length
                                ? star.fleetHonors.join(" · ")
                                : "None yet",
                            )}
                          </>
                        )}
                      </>
                    )}
                    <Section count={worlds.length}>Planetary bodies</Section>
                    <div className="planet-directory">
                      {worlds.map((w) => (
                        <button
                          key={w.id}
                          className="planet-entry"
                          aria-label={`Explore ${w.name}`}
                          onClick={() => onNavigate("world", star.id, w.index)}
                        >
                          <WorldToken world={w} seed={sim.seed} />
                          <span>
                            <b>{w.name}</b>
                            <small>
                              {w.type}
                              {w?.consumed === true ? " · Broken down" : ""}
                            </small>
                          </span>
                          <em>
                            {w.radiusAU.toFixed(w.radiusAU < 1 ? 2 : 1)} AU
                          </em>
                          <ChevronRight size={12} />
                        </button>
                      ))}
                    </div>
                  </>
                ))}
              {tab === "traffic" && (
                <>
                  <Section count={local.length}>Local transfers</Section>
                  {local.map(haulerRow)}
                  {!local.length && (
                    <p className="atlas-empty">No local transfers underway.</p>
                  )}
                  <Section count={fleet.length}>Interstellar traffic</Section>
                  {fleet.map(shipRow)}
                  {!fleet.length && (
                    <p className="atlas-empty">
                      No interstellar vessels on this route.
                    </p>
                  )}
                  {(star.receipts || []).length > 0 && (
                    <>
                      <Section>Recent deliveries</Section>
                      {star.receipts
                        .filter(
                          (r) =>
                            !planetary || r.destinationWorld === world.index,
                        )
                        .slice(0, 4)
                        .map((r) => (
                          <div className="receipt-row" key={r.id}>
                            <Check size={12} />
                            <span>
                              {r.carrierName}
                              <small>
                                {formatTonnes(sumMass(r.cargo))} kt · Year{" "}
                                {r.year.toFixed(1)}
                              </small>
                            </span>
                          </div>
                        ))}
                    </>
                  )}
                </>
              )}
              {tab === "industry" && (
                <>
                  <Section count={facilities.length}>Facilities</Section>
                  {facilities.map(facilityRow)}
                  {!facilities.length && (
                    <p className="atlas-empty">No industry established.</p>
                  )}
                  <Section>Stockpile</Section>
                  <Stockpile
                    inventory={
                      planetary
                        ? (Object.fromEntries(
                            RESOURCES.map((r) => [
                              r,
                              facilities.reduce(
                                (n, f) => n + f.inventory[r],
                                0,
                              ),
                            ]),
                          ) as Cargo)
                        : getInventory(star)
                    }
                  />
                  <button className="atlas-subaction" onClick={onOverview}>
                    Open supply chain <ArrowUpRight size={12} />
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {!isDetail && (
        <div className="atlas-inspector-actions">
          {nav.level === "galaxy" ? (
            <button
              className="atlas-primary"
              onClick={() => onNavigate("system", star.id)}
            >
              <Orbit size={17} />
              Enter star system
              <ArrowRight size={15} />
            </button>
          ) : nav.level === "system" && world ? (
            <button
              className="atlas-primary"
              onClick={() => onNavigate("world", star.id, world.index)}
            >
              <Globe2 size={16} />
              Explore {world.name}
              <ArrowRight size={15} />
            </button>
          ) : (
            <button
              className="atlas-primary"
              onClick={() => onNavigate("system", star.id, world?.index)}
            >
              <Orbit size={16} />
              Return to system
              <ArrowRight size={15} />
            </button>
          )}
          {onDispatch && !star.destroyed && star.owner >= 0 && (
            <button
              className="atlas-subaction"
              onClick={() => onDispatch(star.id)}
            >
              <Rocket size={12} />
              Dispatch vessel
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
