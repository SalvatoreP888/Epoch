import * as THREE from "three";
import { distanceLY, type Simulation, type Star } from "../../sim";
import { LIGHT_YEARS_PER_UNIT, morphology } from "../../galacticSpace";
import {
  buildStellarField,
  pigments,
  stellarCellKey,
  stellarCellSize,
  type StellarField,
} from "../StellarPopulations";
import { surveySourcesInView } from "../SurveyCatalog";
import {
  Dots,
  Routes,
  TAU,
  clamp,
  disposeScene,
  loadColorMap,
  spectrum,
  visibleProgress,
  type Contact,
} from "./rendering";
import type { GalaxyBand } from "../types";

export type ChartLayer = "political" | "logistics" | "resources";
const axis = new THREE.Vector3(0, 1, 0);
const positionOf = (star: Pick<Star, "x" | "y">) =>
  new THREE.Vector3(star.x, 0, star.y);
const referenceAngle = morphology(7);

function exposurePlate(seed: number) {
  const shape = morphology(seed);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    uniforms: {
      plate: { value: loadColorMap("/assets/galactic-disk.webp") },
      visibility: { value: 0 },
    },
    vertexShader: `
      varying vec2 coords;
      void main() {
        coords = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D plate;
      uniform float visibility;
      varying vec2 coords;
      void main() {
        vec2 edge = smoothstep(vec2(0.0), vec2(0.16), min(coords, vec2(1.0) - coords));
        vec3 light = texture2D(plate, coords).rgb;
        gl_FragColor = vec4(light, visibility * edge.x * edge.y);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2510, 1690), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.rotateOnWorldAxis(
    axis,
    Math.atan2(shape.sin, shape.cos) -
      Math.atan2(referenceAngle.sin, referenceAngle.cos),
  );
  mesh.scale.y = shape.winding * referenceAngle.winding;
  mesh.position.y = -55;
  mesh.renderOrder = -6;
  return mesh;
}

let fullField: StellarField | undefined;
const palette = pigments.map(([r, g, b]) =>
  new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace),
);

function addStars(
  points: Dots,
  stars: Float32Array,
  start: number,
  end: number,
  stride = 1,
) {
  const position = new THREE.Vector3();
  for (let i = start; i < end; i += 5 * stride) {
    const energy = stars[i + 3];
    position.set(stars[i], stars[i + 2], stars[i + 1]);
    points.add(
      position,
      palette[stars[i + 4]],
      1.5 + energy ** 2 * 2.9,
      0.25 + energy * 0.51,
    );
  }
}

function lightCloud(stars: Float32Array) {
  const points = new Dots(stars.length / 5, true);
  addStars(points, stars, 0, stars.length);
  points.commit();
  points.object.renderOrder = -4;
  return points;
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
  inclination: number;
  motion: number;
}

export class GalacticScene {
  readonly root = new THREE.Group();
  private readonly plate;
  private field;
  private stars: StellarField;
  private readonly localField = new Dots(24000, true);
  private localRange = "";
  private worker: Worker | undefined;
  private readonly markers = new Dots(4800);
  private readonly routes = new Routes(32000);
  private readonly positions = new Map<string, THREE.Vector3>();
  private readonly colors = new Map<string, THREE.Color>();
  private readonly xyz = new THREE.Vector3();
  private readonly previousEvents = new Map<number, number>();

  constructor(private readonly seed: number) {
    this.root.name = "Galactic disk";
    this.plate = exposurePlate(seed);
    const cached = fullField?.seed === seed ? fullField : undefined;
    this.stars = cached ?? buildStellarField(seed, 0.065);
    this.field = lightCloud(this.stars.stars);
    this.localField.object.renderOrder = -4;
    this.root.add(
      this.plate,
      this.field.object,
      this.localField.object,
      this.routes.object,
      this.markers.object,
    );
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
      fullField = this.stars = data;
      this.localRange = "";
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
  }

  private updateStarlight(frame: ChartFrame) {
    const wide = frame.band === "galaxy";
    this.field.object.visible = wide;
    this.localField.object.visible = !wide;
    if (wide) return;
    this.localField.setPixelRatio(frame.density);
    this.localField.object.material.uniforms.opacity.value = 0.72;
    const { center, span, width, height } = frame;
    const extent =
      (span / LIGHT_YEARS_PER_UNIT) * Math.max(1, height / width) * 1.1 + 49;
    const left = Math.floor((center.x - extent) / stellarCellSize),
      right = Math.floor((center.x + extent) / stellarCellSize);
    const top = Math.floor((center.z - extent) / stellarCellSize),
      bottom = Math.floor((center.z + extent) / stellarCellSize);
    const key = [left, right, top, bottom].join("/");
    if (this.localRange === key) return;
    this.localRange = key;
    const ranges: [number, number][] = [];
    let count = 0;
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const range = this.stars.groups.get(stellarCellKey(x, y));
        if (!range) continue;
        ranges.push(range);
        count += (range[1] - range[0]) / 5;
      }
    const stride = Math.max(1, Math.ceil(count / 23500));
    for (const [start, end] of ranges)
      addStars(this.localField, this.stars.stars, start, end, stride);
    this.localField.commit();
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

  private chartPosition(star: Star, home: Star | undefined, frame: ChartFrame) {
    const point = positionOf(star);
    if (
      !home ||
      star.id === home.id ||
      frame.band !== "galaxy" ||
      frame.layer === "resources"
    )
      return point;
    const length = distanceLY(star, home);
    if (length === 0 || length > 150) return point;
    const fade = clamp((frame.span - 14000) / 40000, 0, 1);
    const offset =
      Math.log1p(length) * (frame.span / LIGHT_YEARS_PER_UNIT) * 0.015 * fade;
    if (offset <= length / LIGHT_YEARS_PER_UNIT) return point;
    return positionOf(home).lerp(
      point,
      offset / (length / LIGHT_YEARS_PER_UNIT),
    );
  }

  private addTerritories(frame: ChartFrame, stars: Star[]) {
    if (frame.layer !== "political") return;
    const regions = new Map<
      string,
      { owner: number; points: THREE.Vector3[] }
    >();
    const padding = (frame.span / LIGHT_YEARS_PER_UNIT) * 0.011;
    for (const star of stars) {
      if (star.owner < 0 || star.destroyed) continue;
      const position = this.positions.get(star.id);
      if (!position || !this.onScreen(position, frame)) continue;
      const key = star.owner + "/" + star.region;
      if (!regions.has(key))
        regions.set(key, { owner: star.owner, points: [] });
      const points = regions.get(key)!.points;
      for (let i = 0; i < 8; i++) {
        const angle = (i * TAU) / 8;
        points.push(
          new THREE.Vector3(
            position.x + Math.cos(angle) * padding,
            -padding * 0.13,
            position.z + Math.sin(angle) * padding,
          ),
        );
      }
    }
    for (const { owner, points } of regions.values()) {
      const outline = hull(points);
      const ink = this.ink(frame.sim.factions[owner].color);
      for (let i = 0; i < outline.length; i++)
        this.routes.add(
          outline[i],
          outline[(i + 1) % outline.length],
          ink,
          0.38,
        );
    }
  }

  update(frame: ChartFrame): Contact[] {
    const { sim, span, band, width, height, center } = frame;
    const wide = band === "galaxy";
    const fade = clamp((span - 14000) / 60000, 0, 1);
    this.plate.visible = fade > 0;
    this.plate.material.uniforms.visibility.value =
      fade * (0.86 - frame.inclination / 350);
    this.field.object.material.uniforms.opacity.value = wide
      ? 0.92 - fade * 0.65
      : 0.67;
    this.field.setPixelRatio(frame.density);
    this.updateStarlight(frame);
    this.markers.setPixelRatio(frame.density);

    const contacts: Contact[] = [];
    const capitals = new Set(sim.factions.map((faction) => faction.home));
    const homes = new Map(
      sim.stars
        .filter((star) => capitals.has(star.id))
        .map((star) => [star.region, star]),
    );
    const endpoints = new Set(
      sim.ships.flatMap((ship) => [ship.origin, ship.destination]),
    );
    const show = (star: Star) =>
      !star.id.startsWith("survey-") ||
      star.owner >= 0 ||
      endpoints.has(star.id) ||
      star.id === frame.selectedId;
    const active = sim.stars.filter((star) => !wide || show(star));
    this.positions.clear();
    const candidates = active
      .map((star) => {
        const selected = star.id === frame.selectedId;
        const capital = capitals.has(star.id);
        const priority = selected
          ? 7
          : capital
            ? 6
            : star.owner >= 0
              ? 4
              : endpoints.has(star.id)
                ? 3
                : 1;
        const position = this.chartPosition(
          star,
          star.owner >= 0 || endpoints.has(star.id)
            ? homes.get(star.region)
            : undefined,
          frame,
        );
        this.positions.set(star.id, position);
        return { star, selected, capital, priority, position };
      })
      .sort((a, b) => b.priority - a.priority);
    this.addTerritories(frame, active);
    const cellSize = wide ? 13 : band === "sector" ? 10 : 7;
    const cells = new Map<number, Contact>();
    const cell = () =>
      Math.floor(((this.xyz.x + 1) * width) / (2 * cellSize)) +
      Math.floor(((1 - this.xyz.y) * height) / (2 * cellSize)) * 8192;
    for (const { star, selected, capital, priority, position } of candidates) {
      if (!this.onScreen(position, frame)) continue;
      const key = cell();
      const cluster = cells.get(key);
      if (cluster && !capital && !selected) {
        cluster.target.members = (cluster.target.members ?? 1) + 1;
        continue;
      }
      const tint = star.destroyed ? "#9b6b79" : spectrum(star.type);
      const faction = sim.factions[star.owner];
      const beacon = selected || capital || !!faction;
      const color =
        frame.layer === "resources" ? "#e2be86" : (faction?.color ?? tint);
      this.markers.add(
        position,
        this.ink(tint),
        selected ? 26 : beacon ? 17 : 7,
        beacon ? 0.75 : 0.78,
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
      const contact: Contact = {
        position,
        target: {
          id: star.id,
          kind: "star",
          label: star.name,
          r: beacon ? 12 : 8,
        },
        label:
          selected || capital || (faction && !wide) ? star.name : undefined,
        priority,
      };
      contacts.push(contact);
      cells.set(key, contact);
    }

    if (!wide) {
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
        const position = positionOf(source);
        if (!this.onScreen(position, frame)) continue;
        const key = cell();
        const cluster = cells.get(key);
        if (cluster) {
          cluster.target.members = (cluster.target.members ?? 1) + 1;
          continue;
        }
        const contact: Contact = {
          position,
          target: { id: source.id, kind: "star", label: source.name, r: 8 },
          label:
            band === "neighborhood" && labels++ < 5 ? source.name : undefined,
        };
        contacts.push(contact);
        cells.set(key, contact);
        this.markers.add(position, this.ink(source.color), 7, 0.63);
        if (contacts.length > 1600) break;
      }
    }

    const pathPoint = (
      from: THREE.Vector3,
      to: THREE.Vector3,
      t: number,
      target: THREE.Vector3,
    ) => {
      target.lerpVectors(from, to, t);
      target.y +=
        Math.sin(Math.PI * t) * Math.min(from.distanceTo(to) * 0.12, 29);
      return target;
    };
    const routeStart = new THREE.Vector3(),
      routeEnd = new THREE.Vector3();
    for (const ship of sim.ships) {
      const from = this.positions.get(ship.origin),
        to = this.positions.get(ship.destination);
      if (!from || !to) continue;
      const focused = frame.vesselId === ship.id || frame.followId === ship.id;
      const color = this.ink(sim.factions[ship.owner]?.color ?? "#abc7e2");
      const progress = visibleProgress(ship, sim.remainder);
      const position = pathPoint(from, to, progress, new THREE.Vector3());
      if (focused || frame.layer !== "resources") {
        const steps = 12;
        routeStart.copy(from);
        for (let i = 1; i <= steps; i++) {
          pathPoint(from, to, i / steps, routeEnd);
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
        this.markers.add(position, color, focused ? 24 : 12, 0.94, 1);
      if (visible || focused)
        contacts.push({
          position,
          target: { kind: "ship", id: ship.id, label: ship.name, r: 12 },
          label: focused ? ship.name : undefined,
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
      const color = this.ink(
        nova
          ? "#f4a470"
          : event.phenomenon === "engagement"
            ? "#e5908c"
            : "#98d8c4",
      );
      this.markers.add(
        position,
        color,
        (nova ? 28 : 14) + age * (nova ? 31 : 14),
        (1 - age / 3.4) * 0.7,
      );
    }
    if (this.previousEvents.size > 120)
      for (const [id, start] of this.previousEvents)
        if (frame.motion - start > 5) this.previousEvents.delete(id);
    this.markers.commit();
    this.routes.commit();
    return contacts;
  }

  dispose() {
    this.worker?.terminate();
    disposeScene(this.root);
  }
}
