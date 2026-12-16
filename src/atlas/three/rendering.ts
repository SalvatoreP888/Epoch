import * as THREE from "three";
import type { AtlasTarget, Point } from "../types";
import { randomSource } from "../StellarPopulations";
import { assetUrl } from "../../assetUrl";

export interface Contact {
  position: THREE.Vector3;
  target: Omit<AtlasTarget, keyof Point>;
  label?: string;
  labelColor?: string;
  priority?: number;
}

export const clamp = (n: number, low: number, high: number) =>
  Math.max(low, Math.min(high, n));
export const TAU = Math.PI * 2;

export function loadColorMap(path: string) {
  const texture = new THREE.TextureLoader().load(path);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function disposeScene(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    if ("geometry" in object && object.geometry instanceof THREE.BufferGeometry)
      geometries.add(object.geometry);
    if ("material" in object) {
      const list = Array.isArray(object.material)
        ? object.material
        : [object.material];
      for (const material of list)
        if (material instanceof THREE.Material) materials.add(material);
    }
  });
  for (const material of materials) {
    for (const value of Object.values(material))
      if (value instanceof THREE.Texture) textures.add(value);
    if (material instanceof THREE.ShaderMaterial)
      for (const { value } of Object.values(material.uniforms))
        if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
  root.clear();
}

function floatAttribute(
  geometry: THREE.BufferGeometry,
  name: string,
  count: number,
  size: number,
) {
  const attribute = new THREE.BufferAttribute(
    new Float32Array(count * size),
    size,
  );
  attribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute(name, attribute);
  return attribute;
}

function upload(attribute: THREE.BufferAttribute, count: number) {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/** Single draw call for point sources and chart symbols. Sizes are in CSS pixels. */
export class Dots {
  readonly object: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly position;
  private readonly pigment;
  private readonly profile;
  private count = 0;

  constructor(
    private readonly capacity: number,
    additive = false,
  ) {
    const geometry = new THREE.BufferGeometry();
    this.position = floatAttribute(geometry, "position", capacity, 3);
    this.pigment = floatAttribute(geometry, "pigment", capacity, 3);
    this.profile = floatAttribute(geometry, "profile", capacity, 3);
    geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        density: { value: 1 },
        opacity: { value: 1 },
        sizeScale: { value: 1 },
        perspectiveScale: { value: 0 },
      },
      vertexShader: `
        uniform float density;
        uniform float sizeScale;
        uniform float perspectiveScale;
        attribute vec3 pigment;
        attribute vec3 profile;
        varying vec3 ink;
        varying vec2 settings;
        void main() {
          ink = pigment;
          settings = profile.yz;
          vec4 center = modelViewMatrix * vec4(position, 1.0);
          float scale = perspectiveScale > 0.0
            ? min(70.0 / profile.x, perspectiveScale / max(1.0, -center.z))
            : sizeScale;
          gl_PointSize = density * profile.x * scale;
          gl_Position = projectionMatrix * center;
        }
      `,
      fragmentShader: `
        uniform float opacity;
        varying vec3 ink;
        varying vec2 settings;
        void main() {
          vec2 p = 2.0 * gl_PointCoord - 1.0;
          float radius = length(p);
          float light;
          if (settings.y < 0.5) {
            light = exp(-radius * radius * 4.6) * (1.0 - smoothstep(0.72, 1.0, radius));
          } else if (settings.y < 1.5) {
            float d = abs(p.x) + abs(p.y);
            light = (1.0 - smoothstep(0.28, 0.55, d)) +
              0.7 * (1.0 - smoothstep(0.02, 0.17, abs(d - 0.79)));
          } else {
            light = (1.0 - smoothstep(0.47, 0.78, max(abs(p.x), abs(p.y)))) *
              (0.52 + 0.48 * (1.0 - smoothstep(0.15, 0.54, radius)));
          }
          gl_FragColor = vec4(ink, clamp(light * settings.x * opacity, 0.0, 1.0));
          #include <colorspace_fragment>
        }
      `,
    });
    this.object = new THREE.Points(geometry, material);
    this.object.frustumCulled = false;
  }

  add(
    point: THREE.Vector3,
    color: THREE.Color,
    size: number,
    strength: number,
    shape = 0,
  ) {
    if (this.count === this.capacity) return;
    const i = this.count++;
    this.position.setXYZ(i, point.x, point.y, point.z);
    this.pigment.setXYZ(i, color.r, color.g, color.b);
    this.profile.setXYZ(i, size, strength, shape);
  }

  commit() {
    this.object.geometry.setDrawRange(0, this.count);
    if (this.count > 0) {
      upload(this.position, this.count);
      upload(this.pigment, this.count);
      upload(this.profile, this.count);
    }
    this.count = 0;
  }

  setPixelRatio(value: number) {
    this.object.material.uniforms.density.value = value;
  }

  setSizeScale(value: number) {
    this.object.material.uniforms.sizeScale.value = value;
  }

  setPerspectiveScale(value: number) {
    this.object.material.uniforms.perspectiveScale.value = value;
  }

  /** True when the next add() would be ignored because the buffer is full. */
  get isFull() {
    return this.count >= this.capacity;
  }
}

export class Routes {
  readonly object: THREE.LineSegments<
    THREE.BufferGeometry,
    THREE.LineBasicMaterial
  >;
  private readonly position;
  private readonly color;
  private count = 0;

  constructor(private readonly capacity: number) {
    const geometry = new THREE.BufferGeometry();
    this.position = floatAttribute(geometry, "position", capacity * 2, 3);
    this.color = floatAttribute(geometry, "color", capacity * 2, 3);
    geometry.setDrawRange(0, 0);
    this.object = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
      }),
    );
    this.object.frustumCulled = false;
  }

  add(a: THREE.Vector3, b: THREE.Vector3, tint: THREE.Color, light: number) {
    if (this.count >= this.capacity * 2) return;
    this.position.setXYZ(this.count, a.x, a.y, a.z);
    this.position.setXYZ(this.count + 1, b.x, b.y, b.z);
    this.color.setXYZ(
      this.count,
      tint.r * light,
      tint.g * light,
      tint.b * light,
    );
    this.color.setXYZ(
      this.count + 1,
      tint.r * light,
      tint.g * light,
      tint.b * light,
    );
    this.count += 2;
  }

  commit() {
    this.object.geometry.setDrawRange(0, this.count);
    if (this.count > 0) {
      upload(this.position, this.count);
      upload(this.color, this.count);
    }
    this.count = 0;
  }

  /** True when the next add() would be ignored because the buffer is full. */
  get isFull() {
    return this.count >= this.capacity * 2;
  }
}

/** Filled triangle soup for territory blocks; capacity is in triangles. */
export class Fills {
  readonly object: THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshBasicMaterial
  >;
  private readonly position;
  private readonly color;
  private count = 0;

  constructor(private readonly capacity: number) {
    const geometry = new THREE.BufferGeometry();
    this.position = floatAttribute(geometry, "position", capacity * 3, 3);
    this.color = floatAttribute(geometry, "color", capacity * 3, 3);
    geometry.setDrawRange(0, 0);
    this.object = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.object.frustumCulled = false;
  }

  addTriangle(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    tint: THREE.Color,
    light: number,
  ) {
    if (this.count + 3 > this.capacity * 3) return;
    this.position.setXYZ(this.count, a.x, a.y, a.z);
    this.position.setXYZ(this.count + 1, b.x, b.y, b.z);
    this.position.setXYZ(this.count + 2, c.x, c.y, c.z);
    this.color.setXYZ(
      this.count,
      tint.r * light,
      tint.g * light,
      tint.b * light,
    );
    this.color.setXYZ(
      this.count + 1,
      tint.r * light,
      tint.g * light,
      tint.b * light,
    );
    this.color.setXYZ(
      this.count + 2,
      tint.r * light,
      tint.g * light,
      tint.b * light,
    );
    this.count += 3;
  }

  commit() {
    this.object.geometry.setDrawRange(0, this.count);
    if (this.count > 0) {
      upload(this.position, this.count);
      upload(this.color, this.count);
    }
    this.count = 0;
  }

  /** True when the next addTriangle() would be ignored because the buffer is full. */
  get isFull() {
    return this.count + 3 > this.capacity * 3;
  }
}

export function spectrum(type: string) {
  if (type.startsWith("B")) return "#91bdfb";
  if (type.startsWith("A")) return "#cadcf8";
  if (type.startsWith("M")) return "#ed9b75";
  if (type.startsWith("K")) return "#f4c68e";
  if (type.startsWith("F")) return "#f7efdd";
  return "#ffdfb1";
}

export function spaceBackdrop() {
  const material = new THREE.MeshBasicMaterial({
    map: loadColorMap(assetUrl("assets/deep-field.webp")),
    side: THREE.BackSide,
    color: "#545d73",
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const sky = new THREE.Group();
  const photo = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), material);
  const random = randomSource(41591);
  const stars = new Dots(3100, true);
  const blue = new THREE.Color("#b7cee7");
  const amber = new THREE.Color("#dec4a5");
  const point = new THREE.Vector3();
  for (let i = 0; i < 3100; i++) {
    const elevation = 2 * random() - 1;
    const angle = TAU * random();
    const radius = Math.sqrt(1 - elevation ** 2);
    point
      .set(Math.cos(angle) * radius, elevation, Math.sin(angle) * radius)
      .multiplyScalar(0.99);
    const light = random();
    stars.add(
      point,
      random() < 0.22 ? amber : blue,
      1.45 + light ** 6 * 2.35,
      0.22 + light ** 3 * 0.67,
    );
  }
  stars.commit();
  stars.object.renderOrder = -9;
  photo.renderOrder = -10;
  sky.add(photo, stars.object);
  sky.renderOrder = -10;
  sky.rotation.y = -0.68;
  return { sky, stars, photo };
}

export function visibleProgress(
  carrier: { progress: number; totalYears: number },
  remainder: number,
) {
  return clamp(carrier.progress + remainder / carrier.totalYears, 0, 1);
}
