import * as THREE from "three";
import type { Simulation, Star } from "../../sim";
import { relationNames, type FactionRelation } from "../../diplomacy";
import { frontlinePairs } from "../../war";
import { LIGHT_YEARS_PER_UNIT } from "../../galacticSpace";
import {
  buildStellarField,
  pigments,
  type StellarField,
} from "../StellarPopulations";
import { surveySourcesInView } from "../SurveyCatalog";
import { relationLinks, WAR_COLOR } from "../relationLinks";
import {
  Dots,
  Fills,
  Routes,
  TAU,
  clamp,
  disposeScene,
  spectrum,
  visibleProgress,
  type Contact,
} from "./rendering";
import type { ChartLayer, GalaxyBand } from "../types";
import { GalacticCatalog } from "./GalacticCatalog";
import { galacticHaze } from "./galacticHaze";
import { crossingPosition, starPosition } from "./galacticGeometry";
import { chartSpans } from "./cameras";

let fullField: StellarField | undefined;
const palette = pigments.map(([r, g, b]) =>
  new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace),
);

function lightCloud(stars: Float32Array) {
  const points = new Dots(stars.length / 5, true);
  const position = new THREE.Vector3();
  for (let i = 0; i < stars.length; i += 5) {
    const energy = stars[i + 3];
    position.set(stars[i], stars[i + 2], stars[i + 1]);
    points.add(
      position,
      palette[stars[i + 4]],
      1.2 + energy ** 2 * 2.8,
      0.12 + energy * 0.39,
    );
  }
  points.commit();
  points.object.renderOrder = -4;
  return points;
}

/** Stable per-system animation phase so neighbouring fronts/invasions do not pulse in lockstep. */
function phaseFor(text: string) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return (hash % 628) / 100;
}

function curvePoint(
  position: THREE.Vector3,
  from: THREE.Vector3,
  to: THREE.Vector3,
  lift: number,
  fraction: number,
) {
  position.lerpVectors(from, to, fraction);
  position.y += Math.sin(Math.PI * fraction) * lift;
  return position;
}

function hull(points: THREE.Vector3[]) {
  points.sort((a, b) => a.x - b.x || a.z - b.z);
  const half = (ordered: THREE.Vector3[]) => {
    const output: THREE.Vector3[] = [];
    for (const point of ordered) {
      while (output.length >= 2) {
        const a = output[output.length - 2],
          b = output[output.length - 1];
        const turn =
          (b.x - a.x) * (point.z - a.z) - (b.z - a.z) * (point.x - a.x);
        if (turn > 0) break;
        output.pop();
      }
      output.push(point);
    }
    return output.slice(0, -1);
  };
  return half(points).concat(half(points.reverse()));
}

interface TerritoryGroup {
  owner: number;
  points: THREE.Vector3[];
  count: number;
  sumX: number;
  sumZ: number;
  capital: Star | undefined;
  capitalPop: number;
}

interface RelationLinkCache {
  status: FactionRelation["status"];
  firstId: number;
  secondId: number;
  firstName: string;
  secondName: string;
  id: string;
  label: string;
  color: string;
  segments: number;
  fill: number;
  target: { kind: "star"; id: string; label: string; r: number };
  position: THREE.Vector3;
}

interface ChartFrame {
  sim: Simulation;
  center: THREE.Vector3;
  span: number;
  band: GalaxyBand;
  layer: ChartLayer;
  camera: THREE.PerspectiveCamera;
  width: number;
  height: number;
  density: number;
  selectedId: string;
  vesselId: string | null;
  followId: string | null;
  motion: number;
}

export class GalacticScene {
  readonly root = new THREE.Group();
  readonly catalog: GalacticCatalog;
  private readonly haze: Dots;
  private field;
  private worker: Worker | undefined;
  private readonly seed: number;
  private readonly markers = new Dots(4800);
  private readonly routes = new Routes(32000);
  private readonly fills = new Fills(16000);
  private readonly positions = new Map<string, THREE.Vector3>();
  private readonly colors = new Map<string, THREE.Color>();
  private readonly xyz = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private readonly centroid = new THREE.Vector3();
  private readonly relationCache = new WeakMap<FactionRelation, RelationLinkCache>();
  private readonly territoryPointPool: THREE.Vector3[] = [];
  private readonly territoryGroupPool: TerritoryGroup[] = [];
  private readonly regions = new Map<number, Map<string, TerritoryGroup>>();
  private readonly regionList: TerritoryGroup[] = [];
  private readonly bestByOwner = new Map<number, TerritoryGroup>();
  private readonly previousEvents = new Map<number, number>();
  private frontlineCache: Array<[Star, Star]> = [];
  private frontlineSignature = "";
  private frontlineSim: Simulation | undefined;

  constructor(sim: Simulation) {
    const { seed } = sim;
    this.seed = seed;
    this.root.name = "Three-dimensional galactic disk";
    this.catalog = new GalacticCatalog(seed, sim.stars);
    this.haze = galacticHaze(seed);
    const cached = fullField?.seed === seed ? fullField : undefined;
    this.field = lightCloud((cached ?? buildStellarField(seed, 0.13)).stars);
    this.root.add(
      this.haze.object,
      this.field.object,
      this.catalog.root,
      this.fills.object,
      this.routes.object,
      this.markers.object,
    );
    this.fills.object.renderOrder = -3;
    this.routes.object.renderOrder = -2;
    this.markers.object.renderOrder = 1;
    if (!cached) this.loadField();
  }

  private loadField() {
    if (typeof Worker === "undefined") return;
    try {
      this.worker = new Worker(
        new URL("../stellarPopulation.worker.ts", import.meta.url),
        { type: "module" },
      );
    } catch {
      return;
    }
    this.worker.onmessage = ({ data }: MessageEvent<StellarField>) => {
      fullField = data;
      const old = this.field.object;
      this.root.remove(old);
      disposeScene(old);
      this.field = lightCloud(data.stars);
      this.root.add(this.field.object);
      this.worker?.terminate();
      this.worker = undefined;
    };
    this.worker.onerror = () => {
      this.worker?.terminate();
      this.worker = undefined;
    };
    this.worker.postMessage(this.seed);
  }

  private updateStarlight(frame: ChartFrame) {
    const visibility = clamp((frame.span - 6200) / 19000, 0, 1);
    const rise = Math.abs(frame.camera.position.y - frame.center.y);
    const vertical =
      rise / Math.max(1, frame.camera.position.distanceTo(frame.center));
    const exposure =
      (0.24 + 0.51 * vertical) * (frame.layer === "logistics" ? 0.54 : 1);
    this.field.object.visible = this.haze.object.visible = visibility > 0;
    this.field.setPixelRatio(frame.density);
    this.field.object.material.uniforms.opacity.value = visibility * exposure;
    this.haze.setPixelRatio(frame.density);
    this.haze.setPerspectiveScale(
      (frame.height * frame.camera.projectionMatrix.elements[5]) / 2,
    );
    this.haze.object.material.uniforms.opacity.value =
      visibility * Math.min(0.9, exposure * 1.2);
  }

  private ink(color: string) {
    let ink = this.colors.get(color);
    if (!ink) {
      ink = new THREE.Color(color);
      this.colors.set(color, ink);
    }
    return ink;
  }

  private onScreen(point: THREE.Vector3, frame: ChartFrame) {
    this.xyz.copy(point).project(frame.camera);
    return (
      this.xyz.z > -1 &&
      this.xyz.z < 1 &&
      Math.max(Math.abs(this.xyz.x), Math.abs(this.xyz.y)) < 1.06
    );
  }

  private addTerritories(frame: ChartFrame, stars: Star[], contacts: Contact[]) {
    if (frame.layer !== "political" && frame.layer !== "diplomacy") return;
    // One dimming mechanism for fills: material opacity per layer, with
    // vertex light kept at 1 so faction colours stay true.
    this.fills.object.material.opacity =
      frame.layer === "political" ? 0.5 : 0.35;
    for (const byRegion of this.regions.values()) byRegion.clear();
    this.regionList.length = 0;
    this.bestByOwner.clear();
    let groupCursor = 0;
    let pointCursor = 0;
    const padding = (frame.span / LIGHT_YEARS_PER_UNIT) * 0.011;
    for (const star of stars) {
      if (star.owner < 0 || star.destroyed) continue;
      const position = this.positions.get(star.id);
      if (!position || !this.onScreen(position, frame)) continue;
      let byRegion = this.regions.get(star.owner);
      if (!byRegion) {
        byRegion = new Map();
        this.regions.set(star.owner, byRegion);
      }
      let group = byRegion.get(star.region);
      if (!group) {
        group = this.territoryGroupPool[groupCursor];
        if (!group) {
          group = {
            owner: star.owner,
            points: [],
            count: 0,
            sumX: 0,
            sumZ: 0,
            capital: undefined,
            capitalPop: -1,
          };
          this.territoryGroupPool.push(group);
        }
        groupCursor++;
        group.owner = star.owner;
        group.points.length = 0;
        group.count = 0;
        group.sumX = 0;
        group.sumZ = 0;
        group.capital = undefined;
        group.capitalPop = -1;
        byRegion.set(star.region, group);
        this.regionList.push(group);
      }
      group.count++;
      group.sumX += position.x;
      group.sumZ += position.z;
      if (star.population > group.capitalPop) {
        group.capitalPop = star.population;
        group.capital = star;
      }
      const points = group.points;
      for (let i = 0; i < 8; i++) {
        let point = this.territoryPointPool[pointCursor];
        if (!point) {
          point = new THREE.Vector3();
          this.territoryPointPool.push(point);
        }
        pointCursor++;
        const angle = (i * TAU) / 8;
        point.set(
          position.x + Math.cos(angle) * padding,
          -padding * 0.13,
          position.z + Math.sin(angle) * padding,
        );
        points.push(point);
      }
    }
    for (const group of this.regionList) {
      const { owner, points, count } = group;
      const outline = hull(points);
      const faction = frame.sim.factions[owner];
      const ink = this.ink(faction.color);
      if (frame.layer === "political") {
        for (let i = 0; i < outline.length; i++)
          this.routes.add(
            outline[i],
            outline[(i + 1) % outline.length],
            ink,
            0.38,
          );
      }
      if (outline.length >= 3 && count > 0) {
        this.centroid.set(
          group.sumX / count,
          -padding * 0.13,
          group.sumZ / count,
        );
        for (let i = 0; i < outline.length; i++)
          this.fills.addTriangle(
            this.centroid,
            outline[i],
            outline[(i + 1) % outline.length],
            ink,
            1,
          );
      }
      const best = this.bestByOwner.get(owner);
      if (!best || count > best.count) this.bestByOwner.set(owner, group);
    }
    if (frame.band !== "neighborhood") {
      for (const group of this.bestByOwner.values()) {
        if (!group.capital || group.count <= 0) continue;
        const faction = frame.sim.factions[group.owner];
        contacts.push({
          position: new THREE.Vector3(
            group.sumX / group.count,
            -padding * 0.13,
            group.sumZ / group.count,
          ),
          // Labels.draw reads target.label for the text, so it must carry
          // the faction name; id stays the capital star so clicks work.
          target: {
            kind: "star",
            id: group.capital.id,
            label: faction.name,
            r: 10,
          },
          label: faction.name,
          labelColor: faction.color,
          priority: 7,
        });
      }
    }
  }

  private relationEntry(
    relation: FactionRelation,
    sim: Simulation,
    status: Exclude<FactionRelation["status"], "neutral">,
  ) {
    const [firstId, secondId] = relation.factions;
    const firstName = sim.factions[firstId].name;
    const secondName = sim.factions[secondId].name;
    let entry = this.relationCache.get(relation);
    if (
      !entry ||
      entry.status !== status ||
      entry.firstId !== firstId ||
      entry.secondId !== secondId ||
      entry.firstName !== firstName ||
      entry.secondName !== secondName
    ) {
      const style = relationLinks[status];
      const parties = relation.factions.map(
        (id) => sim.factions[id].name.split(" ", 1)[0],
      );
      const label = `${relationNames[status]} · ${parties.join(" – ")}`;
      const id = `relation-${relation.factions.join("-")}`;
      entry = {
        status,
        firstId,
        secondId,
        firstName,
        secondName,
        id,
        label,
        color: style.color,
        segments: style.segments === 1 ? 12 : style.segments,
        fill: style.fill,
        target: { kind: "star", id, label, r: 0 },
        position: new THREE.Vector3(),
      };
      this.relationCache.set(relation, entry);
    }
    return entry;
  }

  private addRelationLinks(frame: ChartFrame, contacts: Contact[]) {
    if (frame.layer !== "diplomacy") return;
    const start = new THREE.Vector3();
    const end = new THREE.Vector3();
    for (const relation of frame.sim.relations) {
      // Accord arcs drown the galaxy view, so they are culled at galaxy
      // zoom only; war/rivalry/truce arcs stay at every zoom.
      if (
        relation.status === "neutral" ||
        !relation.ports ||
        (frame.band === "galaxy" && relation.status === "accord")
      )
        continue;
      const [startId, endId] = relation.ports;
      const from = this.positions.get(startId);
      const to = this.positions.get(endId);
      if (!from || !to) continue;

      const entry = this.relationEntry(relation, frame.sim, relation.status);
      const color = this.ink(entry.color);
      const lift = Math.min(from.distanceTo(to) * 0.22, 44);
      if (!this.routes.isFull) {
        const steps = entry.segments;
        for (let step = 0; step < steps; step++) {
          this.routes.add(
            curvePoint(start, from, to, lift, step / steps),
            curvePoint(end, from, to, lift, (step + entry.fill) / steps),
            color,
            0.86,
          );
        }
      }
      const mid = this.scratch.lerpVectors(from, to, 0.5);
      mid.y += Math.sin(Math.PI * 0.5) * lift;
      if (!this.onScreen(mid, frame)) continue;
      contacts.push({
        position: entry.position.copy(mid),
        target: entry.target,
        label: entry.label,
        labelColor: entry.color,
        priority: 8,
      });
    }
  }

  /**
   * Cached frontline pairs, recomputed only when their exact inputs change:
   * owned undestroyed `id:owner` entries plus the faction pairs whose
   * relation status is "war" (what `frontlinePairs` reads through
   * `buildRelationIndex(...).warPairs`). Captures, destructions and war
   * toggles always invalidate; an unchanged galaxy reuses the pairs instead
   * of rescanning every owned star against every materialized survey star
   * per frame. Relation statuses other than war and `sinceYear` are not
   * inputs to `frontlinePairs`, so they are no longer part of the signature.
   */
  private frontlinesFor(sim: Simulation): Array<[Star, Star]> {
    const parts: string[] = [];
    for (const star of sim.stars)
      if (star.owner >= 0 && !star.destroyed) parts.push(`${star.id}:${star.owner}`);
    parts.push("#war");
    for (const relation of sim.relations) {
      if (relation.status !== "war") continue;
      const [first, second] = relation.factions;
      parts.push(`${Math.min(first, second)}-${Math.max(first, second)}`);
    }
    const signature = parts.join("\u0000");
    if (signature !== this.frontlineSignature || sim !== this.frontlineSim) {
      this.frontlineSignature = signature;
      this.frontlineSim = sim;
      this.frontlineCache = frontlinePairs(sim);
    }
    return this.frontlineCache;
  }

  /**
   * Frontlines between neighbouring opposing systems at war. Shown on the
   * political layer (dimmer, thinner — territory hulls stay subordinate)
   * and on the diplomacy layer (brighter, thicker, labelled like a war
   * relation link). Line width is faked with perpendicular offset routes
   * (scaled by span, following the territory-padding precedent); the
   * segmented dash pattern and a motion-clock pulse keep them readable.
   * Pairs whose midpoint is off-screen are skipped. `frame.motion` freezes
   * when paused/reduced-motion, leaving a static front — intended.
   */
  private addFrontlines(frame: ChartFrame, contacts: Contact[]) {
    if (frame.layer !== "political" && frame.layer !== "diplomacy") return;
    const diplomacy = frame.layer === "diplomacy";
    const ink = this.ink(WAR_COLOR);
    // Pad and contrast grow modestly toward galaxy span (above the galaxy
    // band threshold) so fronts read against the whole disk, while sector
    // and neighbourhood zooms keep the thinner original treatment.
    const galaxyZoom = clamp(
      (frame.span - 14000) / (chartSpans.galaxy - 14000),
      0,
      1,
    );
    const pad = (frame.span / LIGHT_YEARS_PER_UNIT) * 0.006 * (1 + galaxyZoom * 0.9);
    const offsets = diplomacy ? [-1.5, -0.75, 0, 0.75, 1.5] : [-1, 0, 1];
    const segments = diplomacy ? 6 : 4;
    const baseLight =
      (diplomacy ? 0.95 : 0.42) * (1 + galaxyZoom * (diplomacy ? 0.05 : 0.3));
    const start = new THREE.Vector3();
    const end = new THREE.Vector3();
    for (const [a, b] of this.frontlinesFor(frame.sim)) {
      const from = this.positions.get(a.id);
      const to = this.positions.get(b.id);
      if (!from || !to) continue;
      const mid = this.scratch.lerpVectors(from, to, 0.5);
      if (!this.onScreen(mid, frame)) continue;
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const length = Math.hypot(dx, dz) || 1;
      const px = (-dz / length) * pad;
      const pz = (dx / length) * pad;
      const phase = phaseFor(a.id + b.id);
      const pulse = diplomacy
        ? 0.78 + 0.22 * Math.sin(frame.motion * 2.4 + phase)
        : 0.9 + 0.1 * Math.sin(frame.motion * 1.6 + phase);
      if (!this.routes.isFull) {
        for (const offset of offsets) {
          const ox = px * offset;
          const oz = pz * offset;
          for (let step = 0; step < segments; step++) {
            const t0 = step / segments;
            const t1 = (step + 1) / segments;
            start.set(
              from.x + dx * t0 + ox,
              from.y + (to.y - from.y) * t0,
              from.z + dz * t0 + oz,
            );
            end.set(
              from.x + dx * t1 + ox,
              from.y + (to.y - from.y) * t1,
              from.z + dz * t1 + oz,
            );
            const dash = step % 2 === 0 ? 1 : 0.45;
            this.routes.add(start, end, ink, baseLight * pulse * dash);
          }
        }
      }
      if (!diplomacy) continue;
      // No battle count here: relation.battles is war-wide, so repeating it on
      // every front segment of the same war would misattribute it to each pair.
      const label = `Front · ${a.name} – ${b.name}`;
      contacts.push({
        position: mid.clone(),
        target: {
          kind: "star",
          id: `front-${a.id}-${b.id}`,
          label,
          r: 0,
        },
        label,
        labelColor: WAR_COLOR,
        priority: 8,
      });
    }
  }

  /** Flickering war-colour markers over systems with a landed invasion, sized by the invading force. */
  private addInvasions(frame: ChartFrame) {
    const ink = this.ink(WAR_COLOR);
    for (const star of frame.sim.stars) {
      const invasion = star.invasion;
      if (!invasion || star.destroyed) continue;
      const position = this.positions.get(star.id);
      if (!position || !this.onScreen(position, frame)) continue;
      const flicker = 0.72 + 0.28 * Math.sin(frame.motion * 3.2 + phaseFor(star.id));
      const size = clamp(14 + Math.sqrt(Math.max(0, invasion.troops)) * 42, 14, 40);
      this.markers.add(position, ink, size, flicker, 1);
      this.markers.add(position, ink, size * 0.62, flicker * 0.55, 0);
    }
  }

  update(frame: ChartFrame): Contact[] {
    const { sim, span, band, width, height, center } = frame;
    const wide = band === "galaxy";
    this.updateStarlight(frame);
    this.catalog.update(
      center,
      span,
      band,
      width / height,
      frame.density,
      frame.layer === "logistics",
    );
    this.markers.setPixelRatio(frame.density);

    const contacts: Contact[] = [];
    const capitals = new Set(sim.factions.map((faction) => faction.home));
    for (const star of sim.stars) {
      let position = this.positions.get(star.id);
      if (!position) {
        position = new THREE.Vector3();
        this.positions.set(star.id, position);
      }
      starPosition(star, position);
      if (!this.onScreen(position, frame)) continue;
      const selected = star.id === frame.selectedId;
      const capital = capitals.has(star.id);
      const tint = star.destroyed ? "#9b6b79" : spectrum(star.type);
      const faction = sim.factions[star.owner];
      const beacon = selected || capital || (!wide && !!faction);
      const color =
        frame.layer === "resources" ? "#e2be86" : (faction?.color ?? tint);
      this.markers.add(
        position,
        this.ink(tint),
        selected ? 26 : beacon ? 16 : wide ? 5 : 8,
        beacon ? 0.75 : 0.87,
      );
      if (beacon) {
        const size =
          frame.layer === "resources"
            ? Math.min(29, 9 + Math.sqrt(star.stocks.metal) * 0.5)
            : selected
              ? 26
              : capital
                ? 21
                : 13;
        this.markers.add(
          position,
          this.ink(color),
          size,
          selected ? 1 : 0.72,
          1,
        );
      }
      contacts.push({
        position,
        target: {
          id: star.id,
          kind: "star",
          label: star.name,
          r: beacon ? 10 : 5,
        },
        label:
          selected || capital || (faction && !wide) ? star.name : undefined,
        priority: selected ? 9 : capital ? 6 : faction ? 4 : 1,
      });
    }
    this.addTerritories(frame, sim.stars, contacts);
    this.addRelationLinks(frame, contacts);
    this.addFrontlines(frame, contacts);
    this.addInvasions(frame);

    if (band === "neighborhood") {
      const radius =
        (span / LIGHT_YEARS_PER_UNIT) * Math.max(1, height / width) * 2;
      const bounds = {
        left: Math.max(-1500, center.x - radius),
        right: Math.min(1500, center.x + radius),
        top: Math.max(-1500, center.z - radius),
        bottom: Math.min(1500, center.z + radius),
      };
      let labels = 0;
      for (const source of surveySourcesInView(sim.seed, bounds)) {
        if (this.positions.has(source.id)) continue;
        const position = starPosition(source);
        if (!this.onScreen(position, frame)) continue;
        contacts.push({
          position,
          target: { id: source.id, kind: "star", label: source.name, r: 6 },
          label: source.name,
        });
        if (++labels >= 10) break;
      }
    }

    const routeStart = new THREE.Vector3(),
      routeEnd = new THREE.Vector3();
    for (const ship of sim.ships) {
      const from = this.positions.get(ship.origin),
        to = this.positions.get(ship.destination);
      if (!from || !to) continue;
      const focused = frame.vesselId === ship.id || frame.followId === ship.id;
      const color = this.ink(sim.factions[ship.owner]?.color ?? "#abc7e2");
      const progress = visibleProgress(ship, sim.remainder);
      const position = crossingPosition(from, to, progress);
      if (
        focused ||
        (frame.layer === "diplomacy"
          ? ship.trade ||
            ship.kind === "warship" ||
            ship.kind === "troopTransport"
          : frame.layer !== "resources")
      ) {
        const steps = 12;
        routeStart.copy(from);
        for (let i = 1; i <= steps; i++) {
          crossingPosition(from, to, i / steps, routeEnd);
          const intensity = focused
            ? i / steps < progress
              ? 0.85
              : 0.35
            : frame.layer === "logistics"
              ? 0.34
              : 0.17;
          this.routes.add(routeStart, routeEnd, color, intensity);
          routeStart.copy(routeEnd);
        }
      }
      const visible = this.onScreen(position, frame);
      if (visible)
        this.markers.add(
          position,
          color,
          focused ? 24 : wide ? 11 : 15,
          0.94,
          2,
        );
      if (visible || focused)
        contacts.push({
          position,
          target: { kind: "ship", id: ship.id, label: ship.name, r: 12 },
          label:
            focused || (frame.layer === "logistics" && !wide)
              ? ship.name
              : undefined,
          priority: focused ? 10 : 5,
        });
    }
    for (const event of sim.events.slice(0, 12)) {
      if (!event.phenomenon || !event.starId || sim.year - event.year > 12)
        continue;
      const position = this.positions.get(event.starId);
      if (!position) continue;
      const start = this.previousEvents.get(event.id) ?? frame.motion;
      this.previousEvents.set(event.id, start);
      const age = frame.motion - start;
      if (age > 3.4) continue;
      const nova = event.phenomenon === "nova";
      const engagement = event.phenomenon === "engagement";
      const color = this.ink(
        nova ? "#f4a470" : engagement ? WAR_COLOR : "#98d8c4",
      );
      const fade = 1 - age / 3.4;
      if (engagement) {
        // Core glow plus an expanding ring, sized to read at galaxy scale
        // within the existing event window.
        this.markers.add(position, color, 15 + age * 18, fade * 0.9, 0);
        this.markers.add(position, color, 30 + age * 36, fade * 0.95, 1);
      } else {
        this.markers.add(
          position,
          color,
          (nova ? 28 : 14) + age * (nova ? 31 : 14),
          fade * 0.7,
        );
      }
    }
    if (this.previousEvents.size > 120)
      for (const [id, start] of this.previousEvents)
        if (frame.motion - start > 5) this.previousEvents.delete(id);
    this.markers.commit();
    this.routes.commit();
    this.fills.commit();
    return contacts;
  }

  dispose() {
    this.worker?.terminate();
    disposeScene(this.root);
  }
}
