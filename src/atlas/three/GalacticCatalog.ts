import * as THREE from "three";
import { LIGHT_YEARS_PER_UNIT } from "../../galacticSpace";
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

/** The named systems form the backbone. Each survey association links to its closest beacon. */
function connectBeacons(beacons: THREE.Vector3[], routes: Routes) {
  const closest = beacons.map(() => Infinity);
  const parents = beacons.map(() => -1);
  closest[0] = 0;
  for (let n = 0; n < beacons.length; n++) {
    let nearest = -1;
    for (let i = 0; i < beacons.length; i++) {
      if (closest[i] >= 0 && (nearest < 0 || closest[i] < closest[nearest]))
        nearest = i;
    }
    if (nearest < 0) break;
    const parent = parents[nearest];
    if (parent >= 0)
      routes.add(beacons[parent], beacons[nearest], laneTint, 0.84);
    closest[nearest] = -1;
    for (let i = 0; i < beacons.length; i++) {
      const separation = beacons[nearest].distanceToSquared(beacons[i]);
      if (separation < closest[i]) {
        closest[i] = separation;
        parents[i] = nearest;
      }
    }
  }
  routes.commit();
}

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
  ) {
    this.sources = [...surveySources(seed)];
    this.positions = this.sources.map((source) => starPosition(source));
    this.beacons = stars
      .filter((star) => !star.id.startsWith("survey-"))
      .map((star) => starPosition(star));
    this.dots = new Dots(this.sources.length, true);
    this.backbone = new Routes(this.beacons.length);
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
    connectBeacons(this.beacons, this.backbone);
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
