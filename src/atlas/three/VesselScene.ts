import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { distanceLY, type Ship, type Simulation, type Star } from "../../sim";
import { shipActiveLeg, type ActiveLeg } from "../../worlds";
import { crossingPosition, starPosition } from "./galacticGeometry";
import {
  Dots,
  TAU,
  disposeScene,
  spectrum,
  visibleProgress,
  type Contact,
} from "./rendering";

const forward = new THREE.Vector3(1, 0, 0);

interface VesselLeg {
  index: number;
  fromId: string;
  toId: string;
  from: THREE.Vector3;
  to: THREE.Vector3;
  neighbors: Array<{
    star: Star;
    position: THREE.Vector3;
    endpoint: boolean;
  }>;
  warp: boolean;
}

type Finish = THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
type Palette = ReturnType<typeof finishes>;

function finishes(color: string) {
  const alloy = (ink: string, metalness = 0.38) =>
    new THREE.MeshStandardMaterial({ color: ink, metalness, roughness: 0.43 });
  return {
    silver: alloy("#a6b0b6"),
    edge: alloy("#d6d8d3"),
    dark: alloy("#303b47", 0.28),
    trim: alloy(color, 0.29),
    copper: alloy("#9e7858"),
    glass: new THREE.MeshStandardMaterial({
      color: "#10323f",
      emissive: "#5ca7bc",
      emissiveIntensity: 0.65,
      metalness: 0.45,
      roughness: 0.15,
    }),
    windows: new THREE.MeshBasicMaterial({ color: "#ffddac" }),
    exhaust: new THREE.MeshBasicMaterial({ color: "#b0e9f9" }),
  };
}

function mesh(
  group: THREE.Group,
  geometry: THREE.BufferGeometry,
  finish: Finish,
  x: number,
  y: number,
  z: number,
) {
  const part = new THREE.Mesh(geometry, finish);
  part.position.set(x, y, z);
  group.add(part);
  return part;
}

function casing(
  group: THREE.Group,
  finish: Finish,
  x: number,
  y: number,
  z: number,
  length: number,
  height: number,
  width: number,
) {
  return mesh(
    group,
    new RoundedBoxGeometry(
      length,
      height,
      width,
      1,
      Math.min(length, height, width) * 0.18,
    ),
    finish,
    x,
    y,
    z,
  );
}

function tube(
  group: THREE.Group,
  finish: Finish,
  x: number,
  y: number,
  z: number,
  front: number,
  rear: number,
  length: number,
  sides = 12,
) {
  const part = mesh(
    group,
    new THREE.CylinderGeometry(front, rear, length, sides),
    finish,
    x,
    y,
    z,
  );
  part.rotation.z = -Math.PI / 2;
  return part;
}

function plate(
  group: THREE.Group,
  finish: Finish,
  profile: Array<[number, number]>,
  y: number,
  depth: number,
) {
  const shape = new THREE.Shape();
  shape.moveTo(...profile[0]);
  for (const [x, z] of profile.slice(1)) shape.lineTo(x, z);
  shape.closePath();
  const part = mesh(
    group,
    new THREE.ExtrudeGeometry(shape, {
      steps: 1,
      depth,
      bevelEnabled: true,
      bevelThickness: 0.075,
      bevelSize: 0.075,
      bevelSegments: 1,
    }),
    finish,
    0,
    y,
    0,
  );
  part.rotation.x = Math.PI / 2;
  return part;
}

function bridge(
  group: THREE.Group,
  palette: Palette,
  x: number,
  y: number,
  width: number,
) {
  casing(group, palette.silver, x, y, 0, 1.32, 0.36, width);
  casing(group, palette.glass, x + 0.48, y + 0.09, 0, 0.54, 0.12, width * 0.93);
  casing(group, palette.edge, x - 0.12, y + 0.25, 0, 0.47, 0.12, width * 0.36);
  casing(group, palette.dark, x - 0.36, y + 0.42, 0.13, 0.07, 0.52, 0.07);
  mesh(
    group,
    new THREE.SphereGeometry(0.082, 8, 6),
    palette.windows,
    x - 0.36,
    y + 0.67,
    0.13,
  );
}

function engines(
  group: THREE.Group,
  palette: Palette,
  offsets: number[],
  x: number,
  radius: number,
) {
  const jets: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>[] = [];
  for (const z of offsets) {
    tube(group, palette.silver, x + 0.55, 0, z, radius * 0.82, radius, 1.4);
    tube(
      group,
      palette.dark,
      x - 0.18,
      0,
      z,
      radius * 0.89,
      radius * 1.15,
      0.48,
    );
    tube(group, palette.edge, x - 0.4, 0, z, radius, radius * 1.08, 0.12);
    tube(
      group,
      palette.exhaust,
      x - 0.49,
      0,
      z,
      radius * 0.64,
      radius * 0.64,
      0.04,
    );
    const geometry = new THREE.CylinderGeometry(
      radius * 0.6,
      0,
      1.85,
      14,
      1,
      true,
    );
    const material = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { flicker: { value: 0.85 } },
      vertexShader: `
        varying vec2 coords;
        void main() {
          coords = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
        }
      `,
      fragmentShader: `
        varying vec2 coords;
        uniform float flicker;
        void main() {
          float pulse = pow(coords.y, 2.5) * flicker;
          gl_FragColor = vec4(mix(vec3(0.03, 0.34, 0.66), vec3(0.54, 0.87, 1.0), pulse), pulse * 0.77);
          #include <colorspace_fragment>
        }
      `,
    });
    const nozzle = new THREE.Group();
    nozzle.position.set(x - 0.51, 0, z);
    const jet = new THREE.Mesh(geometry, material);
    jet.rotation.z = -Math.PI / 2;
    jet.position.x = -0.925;
    nozzle.add(jet);
    group.add(nozzle);
    jets.push(jet);
  }
  return jets;
}

function freighter(group: THREE.Group, palette: Palette) {
  casing(group, palette.dark, -0.37, 0, 0, 7.7, 0.56, 0.97);
  casing(group, palette.silver, -0.2, 0.39, 0, 6.1, 0.27, 0.62);
  bridge(group, palette, 2.95, 0.49, 1.27);
  for (const side of [-1, 1]) {
    casing(group, palette.dark, -0.66, 0.02, side * 1.1, 5.1, 0.33, 1.76);
    casing(group, palette.silver, -0.56, -0.08, side * 2.07, 5.5, 0.26, 0.19);
    casing(group, palette.copper, -0.56, -0.25, side * 1.9, 5.2, 0.16, 0.18);
    for (let i = 0; i < 3; i++) {
      const x = -2.55 + i * 1.72;
      casing(
        group,
        i === 1 ? palette.copper : palette.silver,
        x,
        0.22,
        side * 1.31,
        1.49,
        0.89,
        1.11,
      );
      for (const sign of [-1, 1])
        casing(
          group,
          palette.edge,
          x + sign * 0.53,
          0.25,
          side * 1.32,
          0.11,
          0.96,
          1.15,
        );
      casing(group, palette.trim, x, 0.35, side * 1.89, 0.72, 0.23, 0.09);
      casing(group, palette.dark, x, 0.55, side * 1.91, 0.42, 0.12, 0.06);
    }
    casing(group, palette.windows, 1.96, 0.11, side * 1.96, 0.22, 0.09, 0.1);
  }
  return engines(group, palette, [-1.13, 1.13], -3.78, 0.47);
}

function colony(group: THREE.Group, palette: Palette) {
  tube(group, palette.dark, -0.07, 0, 0, 0.49, 0.71, 7.9, 16);
  tube(group, palette.edge, 3.32, 0, 0, 0.52, 1.23, 1.2, 24);
  tube(group, palette.copper, 3.78, 0, 0, 0.57, 0.68, 0.27, 24);
  tube(group, palette.glass, 4, 0, 0, 0.31, 0.5, 0.29, 16);
  const rings = new THREE.Group();
  group.add(rings);
  for (const x of [-1.7, 0.85]) {
    const station = new THREE.Group();
    station.position.x = x;
    rings.add(station);
    const ring = mesh(
      station,
      new THREE.TorusGeometry(1.64, 0.2, 9, 48),
      palette.edge,
      0,
      0,
      0,
    );
    ring.rotation.y = Math.PI / 2;
    const trim = mesh(
      station,
      new THREE.TorusGeometry(1.78, 0.067, 6, 48),
      palette.trim,
      0.16,
      0,
      0,
    );
    trim.rotation.y = Math.PI / 2;
    for (let i = 0; i < 8; i++) {
      const angle = (i * TAU) / 8;
      const segment = new THREE.Group();
      segment.rotation.x = angle;
      station.add(segment);
      casing(segment, palette.dark, 0, 1.1, 0, 0.29, 1.24, 0.14);
      casing(segment, palette.silver, 0, 1.64, 0, 0.62, 0.44, 0.47);
      casing(segment, palette.windows, 0.08, 1.87, 0, 0.29, 0.07, 0.22);
    }
  }
  return { jets: engines(group, palette, [-0.72, 0.72], -3.61, 0.51), rings };
}

function warship(group: THREE.Group, palette: Palette) {
  casing(group, palette.dark, -0.6, 0.03, 0, 6.9, 0.49, 0.78);
  for (const side of [-1, 1]) {
    plate(
      group,
      palette.silver,
      [
        [4.16, side * 0.07],
        [1.17, side * 1.13],
        [-3.48, side * 2.49],
        [-4.01, side * 1.76],
        [-2.44, side * 0.73],
        [-3.74, side * 0.36],
      ],
      0.24,
      0.56,
    );
    plate(
      group,
      palette.edge,
      [
        [3.55, side * 0.14],
        [-3.28, side * 2.19],
        [-1.27, side * 0.89],
      ],
      0.35,
      0.18,
    );
    plate(
      group,
      palette.trim,
      [
        [1.17, side * 0.75],
        [-2.83, side * 1.96],
        [-2.29, side * 1.51],
      ],
      0.39,
      0.1,
    );
    for (let i = 0; i < 4; i++) {
      casing(
        group,
        palette.dark,
        -2.1 + i * 0.49,
        0.37,
        side * 0.72,
        0.32,
        0.17,
        0.43,
      );
    }
  }
  bridge(group, palette, 0.96, 0.55, 0.98);
  return engines(group, palette, [-0.52, 0.52], -3.56, 0.35);
}

function keyLight(
  color: string,
  intensity: number,
  x: number,
  y: number,
  z: number,
) {
  const light = new THREE.DirectionalLight(color, intensity);
  light.position.set(x, y, z);
  return light;
}

export class VesselScene {
  readonly root = new THREE.Group();
  private readonly hull = new THREE.Group();
  private readonly stars = new Dots(26, true);
  private readonly color = new THREE.Color();
  private readonly jets;
  private readonly rings?: THREE.Group;
  private readonly reference = new THREE.Quaternion();
  private currentLeg: VesselLeg;

  constructor(
    readonly ship: Ship,
    sim: Simulation,
  ) {
    this.root.name = "Vessel exterior";
    this.stars.object.renderOrder = -4;
    this.root.add(
      this.stars.object,
      this.hull,
      new THREE.HemisphereLight("#deebff", "#423330", 1.13),
      keyLight("#fff1db", 2.9, 8, 10, 5),
      keyLight("#8bc5e2", 2.0, -4, 3, -7),
      keyLight("#c69f77", 0.36, 2, -4, 6),
    );
    const palette = finishes(sim.factions[ship.owner]?.color ?? "#8bc5b1");
    if (ship.kind === "colony") {
      const model = colony(this.hull, palette);
      this.jets = model.jets;
      this.rings = model.rings;
    } else {
      this.jets =
        ship.kind === "freighter" || ship.kind === "troopTransport"
          ? freighter(this.hull, palette)
          : warship(this.hull, palette);
    }
    this.currentLeg = this.makeLeg(
      shipActiveLeg(ship, visibleProgress(ship, 0)),
      sim,
    );
    this.orient(this.currentLeg);
  }

  private makeLeg(active: ActiveLeg, sim: Simulation): VesselLeg {
    const origin = sim.stars.find((star) => star.id === active.from);
    const destination = sim.stars.find((star) => star.id === active.to);
    const from = origin ? starPosition(origin) : new THREE.Vector3();
    const to = destination ? starPosition(destination) : forward.clone();
    const middle = from.clone().lerp(to, 0.5);
    const neighbors = sim.stars
      .filter(
        (star) => star !== origin && star !== destination && !star.destroyed,
      )
      .map((star) => ({ star, position: starPosition(star), endpoint: false }))
      .sort(
        (a, b) =>
          a.position.distanceToSquared(middle) -
          b.position.distanceToSquared(middle),
      )
      .slice(0, 24);
    if (origin)
      neighbors.push({ star: origin, position: from, endpoint: true });
    if (destination)
      neighbors.push({ star: destination, position: to, endpoint: true });
    return {
      index: active.index,
      fromId: active.from,
      toId: active.to,
      from,
      to,
      neighbors,
      warp: !!(
        origin &&
        destination &&
        active.years > 0 &&
        distanceLY(origin, destination) / active.years > 1
      ),
    };
  }

  private orient(leg: VesselLeg) {
    const heading = leg.to.clone().sub(leg.from);
    this.reference.setFromUnitVectors(
      heading.lengthSq() > 0 ? heading.normalize() : forward,
      forward,
    );
  }

  update(
    ship: Ship,
    sim: Simulation,
    motion: number,
    reduced: boolean,
    density: number,
    extraYears = 0,
  ): Contact[] {
    const active = shipActiveLeg(ship, visibleProgress(ship, extraYears));
    if (
      active.index !== this.currentLeg.index ||
      active.from !== this.currentLeg.fromId ||
      active.to !== this.currentLeg.toId
    ) {
      this.currentLeg = this.makeLeg(active, sim);
      this.orient(this.currentLeg);
    }
    const { from, to, neighbors } = this.currentLeg;
    const progress = active.progress;
    const position = crossingPosition(from, to, progress);
    const ahead = crossingPosition(from, to, Math.min(1, progress + 0.01));
    const behind = crossingPosition(from, to, Math.max(0, progress - 0.01));
    const direction = ahead
      .sub(behind)
      .normalize()
      .applyQuaternion(this.reference);
    if (direction.lengthSq() > 0)
      this.hull.quaternion.setFromUnitVectors(forward, direction);
    if (this.rings) this.rings.rotation.x = motion * 0.12;
    for (const [i, jet] of this.jets.entries()) {
      const pulse = 0.89 + Math.sin(motion * 7.9 + i) * 0.11;
      jet.material.uniforms.flicker.value = reduced ? 0.75 : pulse;
      jet.parent?.scale.setScalar(
        reduced ? 1 : pulse * (this.currentLeg.warp ? 1.55 : 1.05),
      );
    }
    const landmarks: Contact[] = [];
    const interval = Math.max(0.15, from.distanceTo(to) * 0.2);
    this.stars.setPixelRatio(density);
    for (const neighbor of neighbors) {
      const relative = neighbor.position.clone().sub(position);
      const distance = relative.length();
      if (distance < 1e-8) continue;
      relative
        .applyQuaternion(this.reference)
        .multiplyScalar(
          (52 + (46 * distance) / (distance + interval)) / distance,
        );
      const endpoint = neighbor.endpoint;
      this.stars.add(
        relative,
        this.color.set(spectrum(neighbor.star.type)),
        endpoint ? 14 : 5,
        endpoint ? 0.92 : 0.63,
      );
      if (endpoint) {
        const { id, name } = neighbor.star;
        landmarks.push({
          position: relative,
          target: { kind: "star", id, label: name, r: 0 },
          label: name,
        });
      }
    }
    this.stars.commit();
    return landmarks;
  }

  dispose() {
    disposeScene(this.root);
  }
}
