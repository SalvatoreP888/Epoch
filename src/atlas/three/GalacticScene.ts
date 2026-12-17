import * as THREE from "three";
import type { Simulation, Star } from "../../sim";
import { relationNames, type FactionRelation } from "../../diplomacy";
import { shipActiveLeg } from "../../worlds";
import { frontlinePairs } from "../../war";
import { LIGHT_YEARS_PER_UNIT } from "../../galacticSpace";
import {
  buildStellarField,
  pigments,
  type StellarField,
} from "../StellarPopulations";
import { surveySourcesInView } from "../SurveyCatalog";
import { relationLinks, WAR_COLOR } from "../relationLinks";
import { storiesForMap } from "../../story";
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
import {
  chainBandThresholds,
  chartBandThresholds,
  chartSpans,
} from "./cameras";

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

/** Diameter in CSS pixels of the war ring drawn over an invaded system. */
function invasionRingSize(troops: number) {
  return clamp(12 + Math.sqrt(Math.max(0, troops)) * 5, 14, 34);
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

interface StoryPulse {
  starId: string;
  kind: string;
  importance: number;
  color: string;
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
  extraYears: number;
}

export class GalacticScene {
  readonly root = new THREE.Group();
  readonly catalog: GalacticCatalog;
  private readonly haze: Dots;
  private field;
  private worker: Worker | undefined;
  private readonly seed: number;
  private readonly chain: boolean;
  private readonly markers = new Dots(12000);
  private readonly routes = new Routes(32000);
  private readonly fills = new Fills(16000);
  private readonly positions = new Map<string, THREE.Vector3>();
  private readonly colors = new Map<string, THREE.Color>();
  private readonly xyz = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private readonly centroid = new THREE.Vector3();
  private readonly arrowOrigin = new THREE.Vector3();
  private readonly arrowTip = new THREE.Vector3();
  private readonly arrowPrev = new THREE.Vector3();
  private readonly arrowStart = new THREE.Vector3();
  private readonly arrowEnd = new THREE.Vector3();
  private readonly beadPosition = new THREE.Vector3();
  private readonly routeStart = new THREE.Vector3();
  private readonly routeEnd = new THREE.Vector3();
  private readonly phases = new Map<string, number>();
  private readonly relationCache = new WeakMap<FactionRelation, RelationLinkCache>();
  private readonly territoryPointPool: THREE.Vector3[] = [];
  private readonly territoryGroupPool: TerritoryGroup[] = [];
  private readonly regions = new Map<number, Map<string, TerritoryGroup>>();
  private readonly regionList: TerritoryGroup[] = [];
  private readonly bestByOwner = new Map<number, TerritoryGroup>();
  private readonly previousEvents = new Map<number, number>();
  private lastSim: Simulation | undefined;
  private readonly frontlineParts: string[] = [];
  private frontlineCache: Array<[Star, Star]> = [];
  private frontlineSignature = "";
  private frontlineSim: Simulation | undefined;
  private readonly storyPulses: StoryPulse[] = [];
  private storySim: Simulation | undefined;
  private storyLength = -1;
  private storyFirstId = -1;
  private storyLastId = -1;
  private storyYear = NaN;

  constructor(sim: Simulation) {
    const { seed } = sim;
    this.seed = seed;
    this.chain = sim.galaxy === "chain";
    this.root.name = "Three-dimensional galactic disk";
    this.catalog = new GalacticCatalog(seed, sim.stars, this.chain);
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
    const logisticsScale =
      frame.layer === "logistics"
        ? frame.sim.galaxy === "chain"
          ? 1.05
          : 0.54
        : 1;
    const exposure = (0.24 + 0.51 * vertical) * logisticsScale;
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

  /** Cached `phaseFor` for stable ids (stars, ships) so pulses aren't re-hashed every frame. */
  private phaseOf(id: string) {
    let phase = this.phases.get(id);
    if (phase === undefined) {
      phase = phaseFor(id);
      this.phases.set(id, phase);
    }
    return phase;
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
    const parts = this.frontlineParts;
    parts.length = 0;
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
    const galaxyFloor =
      frame.sim.galaxy === "chain"
        ? chainBandThresholds.galaxy
        : chartBandThresholds.galaxy;
    const galaxyZoom = clamp(
      (frame.span - galaxyFloor) / (chartSpans.galaxy - galaxyFloor),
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
      const phase = this.phaseOf(a.id + b.id);
      if (!this.routes.isFull) {
        for (const offset of offsets) {
          if (this.routes.isFull) break;
          const ox = px * offset;
          const oz = pz * offset;
          for (let step = 0; step < segments; step++) {
            if (this.routes.isFull) break;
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
            // Per-segment shimmer: a brightness wave runs along each front
            // instead of the whole line breathing in lockstep.
            const shimmer =
              0.72 + 0.28 * Math.sin(frame.motion * 2.6 + phase + step * 0.5);
            const dash = step % 2 === 0 ? 1 : 0.45;
            this.routes.add(start, end, ink, baseLight * dash * shimmer);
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
      const flicker = Math.max(
        0,
        0.55 + 0.35 * Math.sin(frame.motion * 5 + this.phaseOf(star.id)),
      );
      const size = invasionRingSize(invasion.troops);
      this.markers.add(position, ink, size, flicker, 1);
      this.markers.add(position, ink, size * 0.55, flicker * 0.5, 0);
    }
  }

  /**
   * Dashed offensive arrows from the attacker's nearest owned system to each
   * invaded system. Only on the political and diplomacy layers; capped at 12
   * arrows and skipped once the shared route buffer is full. All vectors are
   * class scratch fields so the pass adds no per-frame allocations.
   */
  private addInvasionArrows(frame: ChartFrame) {
    if (frame.layer !== "political" && frame.layer !== "diplomacy") return;
    const { sim, span, width, height, band } = frame;
    // One CSS pixel in world units at the chart centre (fov 44°, aspect clamp 1.56).
    const worldPerPixel =
      span / LIGHT_YEARS_PER_UNIT / (Math.min(width / height, 1.56) * height);
    // Minimum on-screen arrow length: neighbouring-system invasions are only
    // a few world units apart, so their arrow is extended backwards along the
    // attacker's bearing instead of collapsing into the target's ring.
    const minLine = worldPerPixel * (band === "galaxy" ? 36 : 64);
    const headLength = worldPerPixel * 12;
    let arrows = 0;
    for (const target of sim.stars) {
      const invasion = target.invasion;
      if (!invasion || target.destroyed) continue;
      const attacker = sim.factions[invasion.factionId];
      if (!attacker || target.owner === invasion.factionId) continue;
      const to = this.positions.get(target.id);
      if (!to || !this.onScreen(to, frame)) continue;
      if (arrows >= 12) break;
      // Nearest owned, undestroyed system of the attacker — usually a short
      // scan (<=160 stars) and only a handful of invasions exist at once.
      let from: THREE.Vector3 | undefined;
      let nearest = Infinity;
      for (const candidate of sim.stars) {
        if (
          candidate.owner !== invasion.factionId ||
          candidate.destroyed ||
          candidate.id === target.id
        )
          continue;
        const position = this.positions.get(candidate.id);
        if (!position) continue;
        const distance = position.distanceToSquared(to);
        if (distance > 1e-9 && distance < nearest) {
          nearest = distance;
          from = position;
        }
      }
      if (!from) continue;
      const realLine = Math.sqrt(nearest);
      let source = from;
      let line = realLine;
      if (realLine < minLine) {
        const scale = minLine / realLine;
        this.arrowOrigin.set(
          to.x - (to.x - from.x) * scale,
          to.y - (to.y - from.y) * scale,
          to.z - (to.z - from.z) * scale,
        );
        source = this.arrowOrigin;
        line = minLine;
      }
      const lift = Math.min(line * 0.22, 44);
      const ring = invasionRingSize(invasion.troops);
      // Stop the arrow outside the target's invasion ring, then point an
      // open arrowhead at the system.
      const gap = clamp((worldPerPixel * (ring * 0.5 + 7)) / line, 0.04, 0.34);
      const tEnd = 1 - gap;
      const dashes = clamp(Math.round(line / worldPerPixel / 9), 6, 24);
      const phase = this.phaseOf(target.id);
      const shift = (frame.motion * 0.42 + phase * 0.15) % 1;
      const light =
        0.82 + 0.43 * (0.5 + 0.5 * Math.sin(frame.motion * 3.8 + phase));
      const ink = this.ink(attacker.color);
      arrows++;
      if (!this.routes.isFull) {
        for (let dash = 0; dash < dashes; dash++) {
          if (this.routes.isFull) break;
          const t0 = ((dash + shift) / dashes) * tEnd;
          const t1 = Math.min(tEnd, t0 + (0.6 / dashes) * tEnd);
          curvePoint(this.arrowStart, source, to, lift, t0);
          curvePoint(this.arrowEnd, source, to, lift, t1);
          this.routes.add(this.arrowStart, this.arrowEnd, ink, light);
        }
      }
      const headFraction = clamp(headLength / (line * 1.05), 0.03, 0.18);
      curvePoint(this.arrowTip, source, to, lift, tEnd);
      curvePoint(
        this.arrowPrev,
        source,
        to,
        lift,
        Math.max(0, tEnd - headFraction),
      );
      let dx = this.arrowTip.x - this.arrowPrev.x;
      let dy = this.arrowTip.y - this.arrowPrev.y;
      let dz = this.arrowTip.z - this.arrowPrev.z;
      const span2 = Math.hypot(dx, dy, dz) || 1;
      dx /= span2;
      dy /= span2;
      dz /= span2;
      let px = -dz;
      let pz = dx;
      const pLength = Math.hypot(px, pz) || 1;
      px /= pLength;
      pz /= pLength;
      const headLight = Math.min(1.3, light * 1.2);
      this.arrowEnd.copy(this.arrowTip);
      for (let side = 1; side >= -1 && !this.routes.isFull; side -= 2) {
        this.arrowStart.set(
          this.arrowTip.x - dx * headLength * 0.95 + px * headLength * 0.5 * side,
          this.arrowTip.y - dy * headLength * 0.95,
          this.arrowTip.z - dz * headLength * 0.95 + pz * headLength * 0.5 * side,
        );
        this.routes.add(this.arrowStart, this.arrowEnd, ink, headLight);
      }
    }
  }

  /**
   * Recompute the compact story-pulse list only when the almanac or the sim
   * year changes. `storiesForMap` filters/sorts the almanac, so calling it per
   * frame would allocate on every rendered frame. Tracks sim identity,
   * almanac length, both ends' entry ids (append, growth and prune) and the
   * floored year (the 10-year expiry only changes on a year boundary).
   */
  private refreshStoryPulses(sim: Simulation) {
    const almanac = Array.isArray(sim.almanac) ? sim.almanac : [];
    const year = Math.floor(sim.year);
    const firstId = almanac.length ? (almanac[0]?.id ?? -1) : -1;
    const lastId = almanac.length
      ? (almanac[almanac.length - 1]?.id ?? -1)
      : -1;
    if (
      sim === this.storySim &&
      almanac.length === this.storyLength &&
      firstId === this.storyFirstId &&
      lastId === this.storyLastId &&
      year === this.storyYear
    )
      return;
    this.storySim = sim;
    this.storyLength = almanac.length;
    this.storyFirstId = firstId;
    this.storyLastId = lastId;
    this.storyYear = year;
    this.storyPulses.length = 0;
    const stories = storiesForMap(sim);
    if (!stories || !stories.length) return;
    for (const story of stories) {
      if (this.storyPulses.length >= 6) break;
      if (!story || !story.starId) continue;
      const age = sim.year - story.year;
      if (!(age >= 0 && age <= 10)) continue;
      const color =
        story.kind === "crisis"
          ? "#ff4030"
          : story.kind === "capture" || story.kind === "conflict"
            ? "#ff7a3c"
            : story.kind === "event"
              ? "#6fe0ff"
              : story.kind === "leader"
                ? "#c89bff"
                : "#ffd36b";
      this.storyPulses.push({
        starId: story.starId,
        kind: story.kind,
        importance: Number.isFinite(story.importance) ? story.importance : 6,
        color,
      });
    }
  }

  /**
   * Pulsing story rings ("look here") for recent high-importance almanac
   * entries, iterated from the compact cache with zero per-frame allocation.
   */
  private addStoryPulses(frame: ChartFrame) {
    if (frame.layer !== "political" && frame.layer !== "diplomacy") return;
    this.refreshStoryPulses(frame.sim);
    const pulses = this.storyPulses;
    for (let i = 0; i < pulses.length; i++) {
      const pulse = pulses[i];
      const position = this.positions.get(pulse.starId);
      if (!position || !this.onScreen(position, frame)) continue;
      const size = clamp(18 + (pulse.importance - 6) * 3.5, 18, 32);
      const alpha =
        0.35 +
        0.45 *
          (0.5 +
            0.5 *
              Math.sin(frame.motion * 3 + this.phaseOf(pulse.starId)));
      this.markers.add(position, this.ink(pulse.color), size, alpha, 1);
    }
  }

  /** Quiet amber ring on occupied systems with high resistance — signals unrest. */
  private addUnrest(frame: ChartFrame) {
    if (frame.layer !== "political" && frame.layer !== "diplomacy") return;
    const ink = this.ink("#ffb347");
    for (const star of frame.sim.stars) {
      const occupation = star.occupation;
      if (!occupation || occupation.resistance < 50 || star.destroyed) continue;
      const position = this.positions.get(star.id);
      if (!position || !this.onScreen(position, frame)) continue;
      const alpha = Math.max(
        0,
        0.25 + 0.25 * Math.sin(frame.motion * 4 + this.phaseOf(star.id)),
      );
      this.markers.add(
        position,
        ink,
        Math.max(0, 10 + occupation.resistance * 0.12),
        alpha,
        1,
      );
    }
  }

  update(frame: ChartFrame): Contact[] {
    const { sim, span, band, width, height, center } = frame;
    const wide = band === "galaxy";
    if (sim !== this.lastSim) {
      // New epoch / loaded simulation: drop per-sim caches so event ids,
      // story pulses, phases and fronts can't leak across galaxies.
      this.lastSim = sim;
      this.previousEvents.clear();
      this.phases.clear();
      this.storyPulses.length = 0;
      this.storySim = undefined;
      this.storyLength = -1;
      this.storyFirstId = -1;
      this.storyLastId = -1;
      this.storyYear = NaN;
      this.frontlineSignature = "";
      this.frontlineSim = undefined;
      this.frontlineCache = [];
    }
    if (this.phases.size > 512) this.phases.clear();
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
      const owned = !!faction;
      const beacon = selected || capital || (!wide && owned);
      const color =
        frame.layer === "resources" ? "#e2be86" : (faction?.color ?? tint);
      const wideStarSize = this.chain && wide ? (owned ? 7 : 5.4) : wide ? 5 : 8;
      const starAlpha = beacon
        ? 0.75
        : this.chain && wide
          ? frame.layer === "logistics"
            ? 1
            : 0.95
          : 0.87;
      this.markers.add(
        position,
        this.ink(tint),
        selected ? 26 : beacon ? 16 : wideStarSize,
        starAlpha,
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
    this.addInvasionArrows(frame);
    this.addStoryPulses(frame);
    this.addUnrest(frame);

    if (band === "neighborhood" && !this.chain) {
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

    for (const ship of sim.ships) {
      const overall = visibleProgress(ship, frame.extraYears);
      const leg = shipActiveLeg(ship, overall);
      const from =
          this.positions.get(leg.from) ?? this.positions.get(ship.origin),
        to = this.positions.get(leg.to) ?? this.positions.get(ship.destination);
      if (!from || !to) continue;
      const focused = frame.vesselId === ship.id || frame.followId === ship.id;
      const color = this.ink(sim.factions[ship.owner]?.color ?? "#abc7e2");
      const position = crossingPosition(from, to, leg.progress);
      const routeDrawn =
        focused ||
        (frame.layer === "diplomacy"
          ? Boolean(ship.trade) ||
            ship.kind === "warship" ||
            ship.kind === "troopTransport"
          : frame.layer !== "resources");
      if (routeDrawn) {
        const hops = ship.route?.hops;
        if (hops && hops.length > 1) {
          const hopCount = hops.length;
          const steps = Math.max(1, Math.min(4, Math.floor(24 / hopCount)));
          for (let h = 0; h < hopCount; h++) {
            if (this.routes.isFull) break;
            const hop = hops[h];
            const hopFrom = this.positions.get(hop.from);
            const hopTo = this.positions.get(hop.to);
            if (!hopFrom || !hopTo) continue;
            this.routeStart.copy(hopFrom);
            for (let i = 1; i <= steps; i++) {
              if (this.routes.isFull) break;
              crossingPosition(hopFrom, hopTo, i / steps, this.routeEnd);
              const intensity = focused
                ? h < leg.index || (h === leg.index && i / steps <= leg.progress)
                  ? 0.85
                  : 0.35
                : frame.layer === "logistics"
                  ? 0.34
                  : 0.17;
              this.routes.add(this.routeStart, this.routeEnd, color, intensity);
              this.routeStart.copy(this.routeEnd);
            }
          }
        } else {
          const steps = 12;
          this.routeStart.copy(from);
          for (let i = 1; i <= steps; i++) {
            crossingPosition(from, to, i / steps, this.routeEnd);
            const intensity = focused
              ? i / steps < leg.progress
                ? 0.85
                : 0.35
              : frame.layer === "logistics"
                ? 0.34
                : 0.17;
            if (this.routes.isFull) break;
            this.routes.add(this.routeStart, this.routeEnd, color, intensity);
            this.routeStart.copy(this.routeEnd);
          }
        }
      }
      const visible = this.onScreen(position, frame);
      if (visible) {
        this.markers.add(
          position,
          color,
          focused ? 24 : wide ? 11 : 15,
          0.94,
          2,
        );
        // Supply/convoy beads trailing a freighter or troop transport along
        // its active lane (political + diplomacy, sector/neighbourhood zooms
        // only — the galaxy band stays uncluttered). Two glow dots a hair
        // behind and ahead of the hull pulse in the owner's colour.
        if (
          !wide &&
          routeDrawn &&
          (frame.layer === "political" || frame.layer === "diplomacy") &&
          (ship.kind === "freighter" || ship.kind === "troopTransport") &&
          !this.markers.isFull
        ) {
          const phase = this.phaseOf(ship.id);
          for (let bead = 0; bead < 2; bead++) {
            const t = clamp(
              leg.progress + (bead === 0 ? -0.015 : 0.015),
              0,
              1,
            );
            crossingPosition(from, to, t, this.beadPosition);
            const pulse =
              0.55 +
              0.4 *
                (0.5 + 0.5 * Math.sin(frame.motion * 4.5 + phase + bead * Math.PI));
            this.markers.add(this.beadPosition, color, 4.4, pulse, 0);
          }
        }
      }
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
