import * as THREE from "three";
import { diskElevation, type GalacticPoint } from "../../galacticSpace";

export function starPosition(
  star: GalacticPoint,
  position = new THREE.Vector3(),
) {
  return position.set(star.x, diskElevation(star.x, star.y), star.y);
}

export function crossingPosition(
  from: THREE.Vector3,
  to: THREE.Vector3,
  progress: number,
  position = new THREE.Vector3(),
) {
  position.lerpVectors(from, to, progress);
  position.y +=
    Math.sin(Math.PI * progress) * Math.min(from.distanceTo(to) * 0.12, 29);
  return position;
}
