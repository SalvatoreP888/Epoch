import * as THREE from "three";
import {
  type Facility,
  type FacilityKind,
  type Hauler,
  type Simulation,
  type Star,
} from "../../sim";
import {
  getFacilityWorld,
  shipActiveLeg,
  worldPhase,
  type World,
} from "../../worlds";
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
import {
  observedMapPath,
  planetHash,
  surfaceAngle,
  textureFor,
} from "../PlanetSurface";

const surfaceRadius = 2.5;
const sunDirection = new THREE.Vector3(-0.68, 0.38, 0.74).normalize();
const orbitTint = new THREE.Color("#8fadaf");
const transportTint = new THREE.Color("#a9d5cc");
const siteColors: Record<FacilityKind, string> = {
  mine: "#e8bf86",
  refinery: "#d8a986",
  lab: "#c5b6eb",
  farm: "#9cd0ac",
  port: "#9fd2df",
};

function worldMap(world: World, seed: number, small: boolean) {
  const observed = observedMapPath(world);
  if (observed) return loadColorMap(observed);
  const surface = textureFor(world, seed, small);
  const map = new THREE.DataTexture(
    new Uint8Array(surface.data),
    surface.width,
    surface.height,
  );
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = true;
  map.wrapS = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

function orbitalRing(
  radius: number,
  tilt: number,
  tint: THREE.Color,
  opacity: number,
) {
  const points = Array.from({ length: 128 }, (_, i) => {
    const angle = (i / 128) * TAU;
    return new THREE.Vector3(
      radius * Math.cos(angle),
      radius * tilt * Math.sin(angle),
      radius * Math.sin(angle),
    );
  });
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  return new THREE.LineLoop(
    geometry,
    new THREE.LineBasicMaterial({
      color: tint,
      transparent: true,
      opacity,
      depthWrite: false,
    }),
  );
}

function rings(world: World, radius: number) {
  const group = new THREE.Group();
  const start = radius * (world.name === "Saturn" ? 1.36 : 1.54);
  const tint = new THREE.Color(world.name === "Saturn" ? "#b7a794" : "#82a2af");
  for (let i = 0; i < 16; i++) {
    if (i === 9) continue;
    const inner = start + i * radius * 0.041;
    const geometry = new THREE.RingGeometry(inner, inner + radius * 0.036, 96);
    geometry.rotateX(Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      color: tint,
      side: THREE.DoubleSide,
      depthWrite: false,
      transparent: true,
      opacity:
        (0.26 + 0.19 * Math.sin(i * 0.62 + 0.9) ** 2) *
        (world.name === "Saturn" ? 1 : 0.43),
    });
    group.add(new THREE.Mesh(geometry, material));
  }
  group.rotation.z = -0.24;
  return group;
}

function globe(world: World, radius: number, seed: number, close: boolean) {
  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(radius, close ? 96 : 28, close ? 64 : 18),
    new THREE.MeshStandardMaterial({
      map: worldMap(world, seed, !close),
      roughness: world.name === "Earth" ? 0.69 : 0.93,
      metalness: 0.0,
    }),
  );
  const group = new THREE.Group();
  group.add(sphere);
  if (world.name === "Saturn" || world.name === "Uranus")
    group.add(rings(world, radius));
  return { group, sphere };
}

function atmosphere(world: World) {
  const type = world.type;
  const color = new THREE.Color(
    type === "Desert world" || type === "Lava world"
      ? "#fdad75"
      : type === "Gas giant"
        ? "#f1c492"
        : "#79bcff",
  );
  return new THREE.Mesh(
    new THREE.SphereGeometry(
      surfaceRadius * (type === "Rocky world" ? 1.012 : 1.043),
      80,
      52,
    ),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        hue: { value: color },
        sunlight: { value: sunDirection },
        density: {
          value:
            type === "Rocky world" ? 0.13 : type === "Gas giant" ? 0.55 : 0.83,
        },
      },
      vertexShader: `
        varying vec3 viewNormal;
        varying vec3 viewPosition;
        varying vec3 direction;
        void main() {
          vec4 point = modelViewMatrix * vec4(position, 1.0);
          viewPosition = -point.xyz;
          viewNormal = normalize(normalMatrix * normal);
          direction = mat3(modelMatrix) * normal;
          gl_Position = projectionMatrix * point;
        }
      `,
      fragmentShader: `
        uniform vec3 hue;
        uniform vec3 sunlight;
        uniform float density;
        varying vec3 viewNormal;
        varying vec3 viewPosition;
        varying vec3 direction;
        void main() {
          float fresnel = pow(1.0 - clamp(dot(normalize(viewPosition), normalize(viewNormal)), 0.0, 1.0), 3.5);
          float lit = smoothstep(-0.3, 0.55, dot(normalize(direction), sunlight));
          gl_FragColor = vec4(hue, density * fresnel * (0.11 + 0.89 * lit));
          #include <colorspace_fragment>
        }
      `,
    }),
  );
}

function litClouds() {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { drift: { value: 0 }, sunlight: { value: sunDirection } },
    vertexShader: `
      varying vec3 direction;
      varying vec3 spherePoint;
      void main() {
        direction = mat3(modelMatrix) * normal;
        spherePoint = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 direction;
      varying vec3 spherePoint;
      uniform vec3 sunlight;
      uniform float drift;
      float hash(vec3 p) {
        return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
      }
      float field(vec3 p) {
        vec3 v = floor(p), r = fract(p);
        r = r * r * (3.0 - 2.0 * r);
        return mix(mix(mix(hash(v), hash(v + vec3(1,0,0)), r.x),
          mix(hash(v + vec3(0,1,0)), hash(v + vec3(1,1,0)), r.x), r.y),
          mix(mix(hash(v + vec3(0,0,1)), hash(v + vec3(1,0,1)), r.x),
          mix(hash(v + vec3(0,1,1)), hash(v + vec3(1,1,1)), r.x), r.y), r.z);
      }
      void main() {
        vec3 p = normalize(spherePoint) * vec3(10.0, 17.0, 10.0) + vec3(drift, 0.0, 13.0);
        float cover = field(p) * 0.54 + field(p * 2.21) * 0.27 + field(p * 4.47) * 0.13 + field(p * 9.23) * 0.06;
        float lit = smoothstep(-0.17, 0.34, dot(normalize(direction), sunlight));
        gl_FragColor = vec4(vec3(0.67, 0.79, 0.92) * lit, smoothstep(0.53, 0.76, cover) * 0.64 * lit);
        #include <colorspace_fragment>
      }
    `,
  });
  return new THREE.Mesh(
    new THREE.SphereGeometry(surfaceRadius * 1.007, 72, 48),
    material,
  );
}

function stellarBody(star: Star) {
  const hue = new THREE.Color(star.destroyed ? "#6b7486" : spectrum(star.type));
  const material = new THREE.ShaderMaterial({
    uniforms: {
      hue: { value: hue },
      drift: { value: 0 },
      remnant: { value: star.destroyed ? 0.25 : 1 },
    },
    vertexShader: `
      varying vec3 spherePoint;
      varying vec3 viewNormal;
      varying vec3 viewPosition;
      void main() {
        spherePoint = normal;
        viewNormal = normalize(normalMatrix * normal);
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        viewPosition = -p.xyz;
        gl_Position = projectionMatrix * p;
      }
    `,
    fragmentShader: `
      uniform vec3 hue;
      uniform float drift;
      uniform float remnant;
      varying vec3 spherePoint;
      varying vec3 viewNormal;
      varying vec3 viewPosition;
      void main() {
        vec3 p = normalize(spherePoint);
        float detail = 0.53 + 0.17 * sin(141.0 * p.x + 4.0 * sin(81.0 * p.y + drift)) *
          sin(117.0 * p.y + 5.0 * sin(101.0 * p.z - drift)) + 0.14 * sin(13.0 * p.y + 4.0 * sin(11.0 * p.z));
        float center = max(0.0, dot(normalize(viewNormal), normalize(viewPosition)));
        vec3 light = mix(hue * 0.64, vec3(1.0, 0.94, 0.81), (0.36 + detail * 0.51) * sqrt(center));
        gl_FragColor = vec4(light * remnant, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  return new THREE.Mesh(
    new THREE.SphereGeometry(star.destroyed ? 0.56 : 1.94, 52, 32),
    material,
  );
}

interface LocalFrame {
  sim: Simulation;
  view: THREE.PerspectiveCamera;
  height: number;
  density: number;
  motion: number;
  selectedId: string | null;
  extraYears: number;
}

function transport(
  routes: Routes,
  marker: Dots,
  path: THREE.Curve<THREE.Vector3>,
  carrier: { id: string; name: string; progress: number; totalYears: number },
  kind: "ship" | "hauler",
  frame: LocalFrame,
  visible: (p: THREE.Vector3) => boolean = () => true,
) {
  const progress = visibleProgress(carrier, frame.extraYears);
  const focused = frame.selectedId === carrier.id;
  const position = path.getPoint(progress);
  let previous = path.getPoint(0);
  for (let i = 1; i <= 18; i++) {
    const next = path.getPoint(i / 18);
    routes.add(previous, next, transportTint, focused ? 0.64 : 0.24);
    previous = next;
  }
  if (visible(position))
    marker.add(position, transportTint, focused ? 20 : 13, 0.95, 1);
  return {
    position,
    target: { id: carrier.id, kind, label: carrier.name, r: 11 },
    label: focused && visible(position) ? carrier.name : undefined,
    priority: 5,
  } satisfies Contact;
}

function orbitRadius(world: World, outer: number) {
  return 4 + (23 * Math.log1p(7 * world.radiusAU)) / Math.log1p(7 * outer);
}
const orbitTilt = (world: World) =>
  world.index === 2 ? 0 : ((world.index * 7 + 2) % 6) * 0.021 - 0.045;
function orbitPoint(world: World, outer: number, phase: number) {
  const radius = orbitRadius(world, outer),
    sin = Math.sin(phase);
  return new THREE.Vector3(
    radius * Math.cos(phase),
    radius * sin * orbitTilt(world),
    sin * radius,
  );
}

export class SystemScene {
  readonly root = new THREE.Group();
  private readonly spheres;
  private readonly starMesh;
  private readonly dots = new Dots(900, true);
  private readonly routes = new Routes(5000);
  private readonly outer;
  private readonly hue;

  constructor(
    readonly star: Star,
    seed: number,
  ) {
    this.root.name = star.name + " system";
    this.outer = star.worlds.at(-1)?.radiusAU ?? 1;
    this.hue = new THREE.Color(spectrum(star.type));
    this.starMesh = stellarBody(star);
    const starlight = new THREE.PointLight(
      this.hue,
      star.destroyed ? 70 : 1060,
      0,
      2,
    );
    this.root.add(
      this.starMesh,
      this.routes.object,
      this.dots.object,
      starlight,
      new THREE.AmbientLight("#b5c5e0", 0.56),
    );
    this.spheres = star.destroyed
      ? []
      : star.worlds.map((world) => {
          const radius = clamp(
            0.38 + Math.pow(world.radiusKm / 6371, 0.45) * 0.32,
            0.45,
            1.75,
          );
          const model = globe(world, radius, seed, false);
          this.root.add(
            model.group,
            orbitalRing(
              orbitRadius(world, this.outer),
              orbitTilt(world),
              orbitTint,
              0.29,
            ),
          );
          return { ...model, radius, world };
        });
  }

  update(frame: LocalFrame): Contact[] {
    this.dots.setPixelRatio(frame.density);
    const distance = Math.max(1, frame.view.position.length());
    const glow = (frame.height / distance) * (this.star.destroyed ? 2.2 : 13);
    this.dots.add(
      this.starMesh.position,
      this.hue,
      clamp(glow, 20, 270),
      this.star.destroyed ? 0.13 : 0.56,
    );
    this.starMesh.material.uniforms.drift.value = frame.motion * 0.37;
    const year = frame.sim.year + frame.extraYears;
    const contacts = this.spheres.map(({ world, sphere, group, radius }) => {
      group.position.copy(
        orbitPoint(world, this.outer, worldPhase(world, year)),
      );
      sphere.rotation.y = -Math.PI / 2 - surfaceAngle(world, year);
      return {
        position: group.position,
        target: {
          kind: "world",
          id: world.id,
          label: world.name,
          worldIndex: world.index,
          r: Math.max(9, ((frame.height * radius) / distance) * 1.4),
        },
        label: world.name,
        priority: 3,
      } satisfies Contact;
    });
    const result: Contact[] = contacts;
    for (const hauler of this.star.haulers) {
      const from = this.star.worlds[hauler.originWorld],
        to = this.star.worlds[hauler.destinationWorld];
      if (!from || !to || hauler.mode !== "interplanetary") continue;
      const origin = orbitPoint(from, this.outer, hauler.originPhase);
      const arrival = orbitPoint(to, this.outer, hauler.destinationPhase);
      const bend = origin
        .clone()
        .lerp(arrival, 0.5)
        .add(new THREE.Vector3(0, origin.distanceTo(arrival) * 0.38, 0));
      result.push(
        transport(
          this.routes,
          this.dots,
          new THREE.QuadraticBezierCurve3(origin, bend, arrival),
          hauler,
          "hauler",
          frame,
        ),
      );
    }
    for (const ship of frame.sim.ships) {
      const overall = visibleProgress(ship, frame.extraYears);
      const leg = shipActiveLeg(ship, overall);
      const departing = leg.from === this.star.id;
      const arriving = leg.to === this.star.id;
      if (!departing && !arriving) continue;
      const hops = ship.route?.hops;
      const lastIndex = hops && hops.length > 0 ? hops.length - 1 : 0;
      let worldIndex: number;
      let phase: number;
      if (departing && leg.index === 0) {
        worldIndex = ship.route.origin.worldIndex;
        phase = ship.route.origin.phase;
      } else if (arriving && leg.index === lastIndex) {
        worldIndex = ship.route.destination.worldIndex;
        phase = ship.route.destination.phase;
      } else {
        const portFacility = this.star.facilities.find(
          (facility) => facility.kind === "port",
        );
        worldIndex = portFacility
          ? getFacilityWorld(this.star, portFacility)
          : 0;
        const portWorld = this.star.worlds[worldIndex];
        phase = portWorld ? worldPhase(portWorld, year) : 0;
      }
      const local = this.star.worlds[worldIndex];
      const other = frame.sim.stars.find(
        (s) => s.id === (departing ? leg.to : leg.from),
      );
      if (!other || !local) continue;
      const portion = departing ? leg.progress : 1 - leg.progress;
      if (portion > 0.15) continue;
      const portPosition = orbitPoint(local, this.outer, phase);
      const edge = new THREE.Vector3(
        other.x - this.star.x,
        0,
        other.y - this.star.y,
      ).setLength(36);
      const track = new THREE.LineCurve3(
        departing ? portPosition : edge,
        departing ? edge : portPosition,
      );
      const lead = {
        ...ship,
        progress: departing ? portion / 0.15 : 1 - portion / 0.15,
      };
      result.push(
        transport(this.routes, this.dots, track, lead, "ship", {
          ...frame,
          extraYears: 0,
          sim: { ...frame.sim, remainder: 0 },
        }),
      );
    }
    this.routes.commit();
    this.dots.commit();
    return result;
  }

  dispose() {
    disposeScene(this.root);
  }
}

const siteGeo: Record<FacilityKind, [number, number]> = {
  mine: [-0.52, 0.12],
  refinery: [0.41, 0.32],
  lab: [0.44, 0.34],
  farm: [-0.5, -0.25],
  port: [0, 0],
};

function sitePoint(facility: Facility, world: World, year: number) {
  if (facility.location === "orbit") {
    const phase = 1.07 + (year - 2200) * 0.18;
    return new THREE.Vector3(
      Math.cos(phase) * surfaceRadius * 1.38,
      Math.sin(phase) * surfaceRadius * 0.31,
      Math.sin(phase) * surfaceRadius * 1.38,
    );
  }
  const [baseLon, baseLat] = siteGeo[facility.kind];
  const jitter = ((planetHash(facility.id) % 29) - 14) * 0.004;
  let lon = surfaceAngle(world, 2200) + baseLon + jitter,
    lat = baseLat + jitter / 4;
  if (world.name === "Earth" && facility.kind === "farm") {
    lon = (31.7 * Math.PI) / 180;
    lat = (-15.3 * Math.PI) / 180;
  }
  if (world.name === "Earth" && facility.kind === "lab") {
    lon = (77.59 * Math.PI) / 180;
    lat = (12.97 * Math.PI) / 180;
  }
  const theta = lon - surfaceAngle(world, year);
  return new THREE.Vector3(
    Math.sin(theta) * Math.cos(lat),
    Math.sin(lat),
    Math.cos(theta) * Math.cos(lat),
  ).multiplyScalar(surfaceRadius * 1.022);
}

function transferPath(hauler: Hauler, a: THREE.Vector3, b: THREE.Vector3) {
  const middle = a.clone().lerp(b, 0.5);
  if (hauler.mode === "ground") middle.setLength(surfaceRadius * 1.17);
  else if (hauler.mode === "ascent") middle.setLength(surfaceRadius * 1.27);
  else middle.y += 0.84;
  return new THREE.QuadraticBezierCurve3(a, middle, b);
}

function facilityModel(facility: Facility) {
  const group = new THREE.Group();
  const base = new THREE.MeshStandardMaterial({
    color: "#70808b",
    roughness: 0.52,
    metalness: 0.27,
  });
  const lamps = new THREE.MeshBasicMaterial({
    color: siteColors[facility.kind],
  });
  const part = (
    width: number,
    height: number,
    length: number,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
  ) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, length),
      material,
    );
    mesh.position.set(x, y, z);
    group.add(mesh);
  };
  if (facility.location === "orbit") {
    const panels = new THREE.MeshStandardMaterial({
      color: "#2f617e",
      emissive: "#25536b",
      emissiveIntensity: 0.35,
      roughness: 0.42,
    });
    part(0.09, 0.067, 0.16, base);
    part(0.27, 0.027, 0.035, base);
    part(0.055, 0.035, 0.051, lamps, 0, 0, 0.08);
    for (const side of [-1, 1]) {
      part(0.11, 0.019, 0.105, panels, side * 0.13);
      part(0.007, 0.023, 0.1, base, side * 0.135);
    }
  } else {
    part(0.074, 0.025, 0.054, base);
    part(0.03, 0.018, 0.018, lamps, 0.01, 0.017);
  }
  return group;
}

export class WorldScene {
  readonly root = new THREE.Group();
  readonly facilityCount: number;
  private readonly body;
  private readonly clouds;
  private readonly markers = new Dots(300);
  private readonly routes = new Routes(3000);
  private readonly facilities: Map<
    string,
    { facility: Facility; mesh: THREE.Group }
  >;
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(
    readonly star: Star,
    readonly world: World,
    seed: number,
  ) {
    this.root.name = world.name;
    this.facilityCount = star.facilities.length;
    this.body = globe(world, surfaceRadius, seed, true);
    this.root.add(
      this.body.group,
      this.routes.object,
      this.markers.object,
      atmosphere(world),
    );
    this.clouds =
      world.type === "Terrestrial world" || world.type === "Ocean world"
        ? litClouds()
        : undefined;
    if (this.clouds) this.root.add(this.clouds);
    const sun = new THREE.DirectionalLight("#fff0d9", 3.4);
    sun.position.copy(sunDirection).multiplyScalar(15);
    this.root.add(sun, new THREE.AmbientLight("#91b0d1", 0.36));
    this.facilities = new Map(
      star.facilities
        .filter((facility) => facility.worldIndex === world.index)
        .map((facility) => {
          const mesh = facilityModel(facility);
          this.root.add(mesh);
          if (facility.location === "orbit")
            this.root.add(
              orbitalRing(surfaceRadius * 1.38, 0.31 / 1.38, orbitTint, 0.38),
            );
          return [facility.id, { facility, mesh }];
        }),
    );
  }

  update(frame: LocalFrame): Contact[] {
    const year = frame.sim.year + frame.extraYears;
    this.body.sphere.rotation.y = -Math.PI / 2 - surfaceAngle(this.world, year);
    if (this.clouds) {
      this.clouds.rotation.y = this.body.sphere.rotation.y;
      this.clouds.material.uniforms.drift.value = frame.motion * 0.135;
    }
    this.markers.setPixelRatio(frame.density);
    const visible = (position: THREE.Vector3) => {
      const ray = position.clone().sub(frame.view.position);
      const closest = -frame.view.position.dot(ray) / ray.lengthSq();
      return (
        closest < 0 ||
        closest >= 0.998 ||
        frame.view.position.clone().addScaledVector(ray, closest).lengthSq() >
          surfaceRadius ** 2
      );
    };
    const contacts: Contact[] = [];
    for (const { facility, mesh } of this.facilities.values()) {
      mesh.position.copy(sitePoint(facility, this.world, year));
      mesh.quaternion.setFromUnitVectors(
        this.up,
        mesh.position.clone().normalize(),
      );
      if (!visible(mesh.position)) continue;
      const focused = frame.selectedId === facility.id;
      this.markers.add(
        mesh.position,
        new THREE.Color(siteColors[facility.kind]),
        focused ? 20 : 14,
        0.86,
        2,
      );
      contacts.push({
        position: mesh.position,
        target: {
          kind: "facility",
          id: facility.id,
          label: facility.name,
          r: 12,
        },
        label: facility.name,
        priority: 4,
      });
    }
    for (const hauler of this.star.haulers) {
      if (
        hauler.originWorld !== this.world.index &&
        hauler.destinationWorld !== this.world.index
      )
        continue;
      const from = this.facilities.get(hauler.origin)?.mesh.position;
      const to = this.facilities.get(hauler.destination)?.mesh.position;
      if (!from && !to) continue;
      const approach = new THREE.Vector3(4.4, 1.35, -3.9);
      const contact = transport(
        this.routes,
        this.markers,
        transferPath(hauler, from ?? approach, to ?? approach),
        hauler,
        "hauler",
        frame,
        visible,
      );
      if (visible(contact.position) || frame.selectedId === hauler.id) {
        if (!visible(contact.position)) contact.target.r = 0;
        contacts.push(contact);
      }
    }
    this.routes.commit();
    this.markers.commit();
    return contacts;
  }

  dispose() {
    disposeScene(this.root);
  }
}
