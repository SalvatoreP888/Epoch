import * as THREE from "three";
import { buildNearestNeighborChain } from "../../chainGalaxy";
import { LIGHT_YEARS_PER_UNIT } from "../../galacticSpace";
import { laneEdgesForStars } from "../../hyperlanes";
import type { Star } from "../../sim";
import {
  surveySources,
  surveySourcesInView,
  type SurveySource,
} from "../SurveyCatalog";
import type { AtlasTarget, GalaxyBand, Point } from "../types";
import { starPosition } from "./galacticGeometry";
import { Dots, Routes, clamp } from "./rendering";

const laneTint = new THREE.Color("#8cc7e3");
const surveyTint = new THREE.Color();

interface SurveyHit {
  position: THREE.Vector3;
  target: AtlasTarget;
}

export class GalacticCatalog {
  readonly root = new THREE.Group();
  private readonly sources: SurveySource[];
  private readonly positions: THREE.Vector3[];
  private readonly beacons: THREE.Vector3[];
  private readonly dots: Dots;
  private readonly backbone: Routes;
  private readonly localLinks: Routes;
  private readonly groupJunctions: THREE.Vector3[];
  private readonly projection = new THREE.Matrix4();
  private readonly lastProjection = new THREE.Matrix4();
  private pickKey = "";
  private lastPick?: SurveyHit;
  private localRange = "";

  constructor(
    private readonly seed: number,
    stars: Star[],
    private readonly chainMode = false,
  ) {
    const beaconStars = stars.filter(
      (star) => !star.id.startsWith("survey-"),
    );
    this.beacons = beaconStars.map((star) => starPosition(star));
    if (chainMode) {
      // Single-chain galaxy: every star is real, so the decorative survey
      // catalogue, its local links and junctions are never generated.
      this.sources = [];
      this.positions = [];
      this.groupJunctions = [];
      this.dots = new Dots(1, true);
      this.backbone = new Routes(
        Math.max(beaconStars.length * 8, 4096),
      );
      this.localLinks = new Routes(1);
      const order = buildNearestNeighborChain(beaconStars);
      for (let i = 0; i < order.length - 1; i++) {
        const a = this.beacons[order[i]];
        const b = this.beacons[order[i + 1]];
        if (a && b) this.backbone.add(a, b, laneTint, 1);
      }
      this.backbone.commit();
      this.backbone.object.renderOrder = -2;
      this.root.add(this.backbone.object);
      return;
    }
    this.sources = [...surveySources(seed)];
    this.positions = this.sources.map((source) => starPosition(source));
    this.dots = new Dots(this.sources.length, true);
    const laneEdges = laneEdgesForStars(beaconStars);
    this.backbone = new Routes(
      Math.max(beaconStars.length * 8, laneEdges.length, 1024),
    );
    this.localLinks = new Routes(this.sources.length);
    this.groupJunctions = [];
    for (const { index, color } of this.sources) {
      const position = this.positions[index];
      this.dots.add(position, surveyTint.set(color), 3.2, 0.61);
      if (index % 8 !== 0) continue;
      let closest = this.beacons[0];
      let nearest = Infinity;
      for (const beacon of this.beacons) {
        const distance = position.distanceToSquared(beacon);
        if (distance < nearest) {
          nearest = distance;
          closest = beacon;
        }
      }
      this.groupJunctions.push(closest);
    }
    this.dots.commit();
    const beaconPositions = new Map<string, THREE.Vector3>();
    for (let i = 0; i < beaconStars.length; i++)
      beaconPositions.set(beaconStars[i].id, this.beacons[i]);
    for (const edge of laneEdges) {
      const a = beaconPositions.get(edge.a);
      const b = beaconPositions.get(edge.b);
      if (a && b) this.backbone.add(a, b, laneTint, 0.84);
    }
    this.backbone.commit();
    this.backbone.object.renderOrder = this.localLinks.object.renderOrder = -2;
    this.dots.object.renderOrder = -3;
    this.root.add(
      this.dots.object,
      this.backbone.object,
      this.localLinks.object,
    );
  }

  get size() {
    return this.sources.length + this.beacons.length;
  }

  update(
    center: THREE.Vector3,
    span: number,
    band: GalaxyBand,
    aspect: number,
    density: number,
    lanes: boolean,
  ) {
    const wide = band === "galaxy";
    if (this.chainMode) {
      this.backbone.object.material.opacity = lanes ? 0.95 : 0.35;
      return;
    }
    this.dots.setPixelRatio(density);
    this.dots.setSizeScale(
      1 + 0.93 * clamp(1 - Math.log10(span / 30) / 3.55, 0, 1),
    );
    this.dots.object.material.uniforms.opacity.value = wide ? 0.51 : 0.94;
    this.backbone.object.material.opacity = lanes ? 0.9 : 0.17;
    this.localLinks.object.visible = !wide;
    this.localLinks.object.material.opacity = lanes ? 0.67 : 0.15;
    if (wide) return;

    const extent =
      (span / LIGHT_YEARS_PER_UNIT) * Math.max(1, 1 / aspect) * 1.5;
    const cell = 32;
    const bounds = {
      left: Math.floor((center.x - extent) / cell) * cell,
      right: Math.ceil((center.x + extent) / cell) * cell,
      top: Math.floor((center.z - extent) / cell) * cell,
      bottom: Math.ceil((center.z + extent) / cell) * cell,
    };
    const range = Object.values(bounds).join("/");
    if (range === this.localRange) return;
    this.localRange = range;
    const groups = new Set<number>();
    for (const source of surveySourcesInView(this.seed, bounds))
      groups.add(source.index >> 3);
    for (const group of groups) {
      const first = group * 8;
      const hub = this.positions[first];
      this.localLinks.add(hub, this.groupJunctions[group], laneTint, 0.44);
      for (let member = first + 1; member < first + 8; member++) {
        const star = this.positions[member];
        let nearest = hub;
        let separation = star.distanceToSquared(hub);
        for (let i = first + 1; i < member; i++) {
          const candidate = this.positions[i];
          const distance = star.distanceToSquared(candidate);
          if (distance < separation) {
            separation = distance;
            nearest = candidate;
          }
        }
        this.localLinks.add(star, nearest, laneTint, 0.71);
      }
    }
    this.localLinks.commit();
  }

  pick(
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    point: Point,
    radius: number,
  ) {
    if (this.chainMode) return undefined;
    this.projection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const key = `${width}/${height}/${point.x}/${point.y}/${radius}`;
    if (key === this.pickKey && this.projection.equals(this.lastProjection))
      return this.lastPick;
    this.pickKey = key;
    this.lastProjection.copy(this.projection);
    this.lastPick = undefined;

    const m = this.projection.elements;
    let nearest = radius * radius;
    let hit = -1;
    let screenX = 0;
    let screenY = 0;
    for (let i = 0; i < this.positions.length; i++) {
      const { x, y, z } = this.positions[i];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0) continue;
      const px =
        ((1 + (m[0] * x + m[4] * y + m[8] * z + m[12]) / w) * width) / 2;
      if (Math.abs(px - point.x) > radius) continue;
      const py =
        ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * height) / 2;
      const distance = (px - point.x) ** 2 + (py - point.y) ** 2;
      if (distance >= nearest || px < 0 || px > width || py < 0 || py > height)
        continue;
      const depth = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
      if (depth < -1 || depth > 1) continue;
      hit = i;
      nearest = distance;
      screenX = px;
      screenY = py;
    }
    if (hit >= 0) {
      const source = this.sources[hit];
      this.lastPick = {
        position: this.positions[hit],
        target: {
          kind: "star",
          id: source.id,
          label: source.name,
          r: 6,
          x: screenX,
          y: screenY,
        },
      };
    }
    return this.lastPick;
  }
}
