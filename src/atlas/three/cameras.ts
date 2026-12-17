import * as THREE from "three";
import { LIGHT_YEARS_PER_UNIT, diskElevation } from "../../galacticSpace";
import type { AtlasLevel, GalaxyBand, Point } from "../types";
import { clamp } from "./rendering";

export const chartSpans = { galaxy: 116000, sector: 2800, neighborhood: 30 };
/** Chain galaxies spread ~1400 real stars across the disk, so closer bands stay wide. */
export const chainChartSpans = {
  galaxy: 116000,
  sector: 14000,
  neighborhood: 4200,
};
export const chartBandThresholds = { galaxy: 14000, sector: 125 };
export const chainBandThresholds = { galaxy: 45000, sector: 8000 };
export function chartSpansFor(chain: boolean) {
  return chain ? chainChartSpans : chartSpans;
}
export function bandForSpan(span: number, chain = false): GalaxyBand {
  const thresholds = chain ? chainBandThresholds : chartBandThresholds;
  return span > thresholds.galaxy
    ? "galaxy"
    : span > thresholds.sector
      ? "sector"
      : "neighborhood";
}
const fov = 44;
const vertical = 2 * Math.tan(THREE.MathUtils.degToRad(fov / 2));

export class ChartCamera {
  readonly camera = new THREE.PerspectiveCamera(fov);
  readonly center = new THREE.Vector3();
  readonly goalCenter = new THREE.Vector3();
  span = chartSpans.galaxy;
  goalSpan = this.span;
  yaw = 0;
  private readonly ray = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0));

  moveTo(span: number, location?: Point, instant = false) {
    this.goalSpan = span;
    const { x, y } = location ?? { x: 0, y: 0 };
    this.goalCenter.set(x, diskElevation(x, y), y);
    if (instant) {
      this.span = span;
      this.center.copy(this.goalCenter);
    }
  }

  update(aspect: number, inclination: number, gain: number) {
    const span = Math.exp(
      THREE.MathUtils.lerp(Math.log(this.span), Math.log(this.goalSpan), gain),
    );
    this.center.lerp(this.goalCenter, Math.max(gain, 1 - span / this.span));
    this.span = span;
    const view = this.camera;
    const width = this.span / LIGHT_YEARS_PER_UNIT;
    const distance = width / (vertical * Math.min(aspect, 1.56));
    const angle = THREE.MathUtils.degToRad(inclination);
    view.position
      .set(
        Math.sin(this.yaw) * Math.sin(angle) * distance,
        Math.cos(angle) * distance,
        Math.cos(this.yaw) * Math.sin(angle) * distance,
      )
      .add(this.center);
    view.aspect = aspect;
    view.near = Math.max(0.0001, distance * 0.012);
    view.far = distance + 3200;
    view.lookAt(this.center);
    view.updateProjectionMatrix();
    view.updateMatrixWorld();
    return view;
  }

  onDisk(point: Point, width: number, height: number) {
    const pixel = new THREE.Vector2(
      (point.x / width) * 2 - 1,
      1 - (point.y / height) * 2,
    );
    this.ray.setFromCamera(pixel, this.camera);
    this.plane.constant = -this.center.y;
    return this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
  }

  pan(delta: THREE.Vector3) {
    const x = clamp(this.goalCenter.x + delta.x, -1450, 1450);
    const y = clamp(this.goalCenter.z + delta.z, -1450, 1450);
    this.goalCenter.set(x, diskElevation(x, y), y);
  }

  zoom(factor: number, anchor: THREE.Vector3 | null) {
    const from = this.goalSpan;
    this.goalSpan = clamp(from / factor, 3.2, chartSpans.galaxy * 1.23);
    if (anchor) {
      this.goalCenter.lerp(anchor, 1 - this.goalSpan / from);
      this.goalCenter.clamp(
        new THREE.Vector3(-1450, -65, -1450),
        new THREE.Vector3(1450, 65, 1450),
      );
    }
  }
}

type LocalLevel = Exclude<AtlasLevel, "galaxy"> | "ship";

export class OrbitCamera {
  readonly camera = new THREE.PerspectiveCamera(fov);
  readonly center = new THREE.Vector3();
  readonly goalCenter = new THREE.Vector3();
  private readonly spherical = new THREE.Spherical();
  distance = 1;
  goalDistance = 1;
  yaw = 0;
  pitch = 0;

  constructor(readonly level: LocalLevel) {}

  fittingDistance(aspect: number) {
    if (this.level === "system") return 75 * Math.max(1, 0.95 / aspect);
    if (this.level === "world") return 8.65 * Math.max(1, 0.87 / aspect);
    return 17.3 * Math.max(1, 0.91 / aspect);
  }

  reset(aspect: number) {
    this.center.setScalar(0);
    this.goalCenter.setScalar(0);
    this.goalDistance = this.distance = this.fittingDistance(aspect);
    this.yaw =
      this.level === "system" ? -0.18 : this.level === "world" ? 0.32 : 0.37;
    this.pitch =
      this.level === "system" ? 0.83 : this.level === "world" ? 1.34 : 1.04;
  }

  rotate(x: number, y: number) {
    this.yaw -= x * 0.008;
    this.pitch = clamp(this.pitch - y * 0.007, 0.08, Math.PI - 0.08);
  }

  zoom(factor: number) {
    const limit =
      this.level === "ship" ? 5.9 : this.level === "world" ? 2.98 : 11;
    this.goalDistance = Math.max(limit, this.goalDistance / factor);
  }

  update(aspect: number, gain: number) {
    this.center.lerp(this.goalCenter, gain);
    this.distance = THREE.MathUtils.lerp(
      this.distance,
      this.goalDistance,
      gain,
    );
    this.spherical.set(this.distance, this.pitch, this.yaw);
    const view = this.camera;
    view.position.setFromSpherical(this.spherical).add(this.center);
    view.lookAt(this.center);
    view.aspect = aspect;
    view.near = this.level === "world" ? 0.022 : 0.07;
    view.far = Math.max(170, this.distance + 70);
    view.updateProjectionMatrix();
    view.updateMatrixWorld();
    return view;
  }
}
