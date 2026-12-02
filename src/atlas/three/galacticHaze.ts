import * as THREE from "three";
import {
  diskArmPoint,
  diskElevation,
  diskPoint,
  morphology,
} from "../../galacticSpace";
import { randomSource } from "../StellarPopulations";
import { Dots } from "./rendering";

export function galacticHaze(seed: number) {
  const random = randomSource(seed ^ 0x428a7de);
  const shape = morphology(seed);
  const noise = () => (random() + random() + random() - 1.5) * 2;
  const emission = new Dots(630, true);
  const position = new THREE.Vector3();
  const bulge = new THREE.Color("#e3aa68");
  const ribbon = new THREE.Color("#759ec7");
  const cloud = new THREE.Color("#a59bd0");
  for (let i = 0; i < 105; i++) {
    const azimuth = random() * 2 * Math.PI;
    const radius = 145 * random() ** 1.9;
    const center = diskPoint(
      shape,
      Math.cos(azimuth) * radius,
      Math.sin(azimuth) * radius,
    );
    position.set(center.x, noise() * (38 - radius * 0.13), center.y);
    emission.add(position, bulge, 42 + 86 * random(), 0.045 + random() * 0.028);
  }
  for (let arm = 0; arm < 3; arm++) {
    const deposits = arm === 2 ? 105 : 210;
    for (let i = 0; i < deposits; i++) {
      const t = 0.09 + 0.89 * random();
      const center = diskArmPoint(seed, arm, t);
      const width = 15 + 47 * t;
      const x = center.x + noise() * width;
      const y = center.y + noise() * width * 0.75;
      position.set(x, diskElevation(x, y) + noise() * (9 + t * 13), y);
      emission.add(
        position,
        i % 6 === 0 ? cloud : ribbon,
        42 + 94 * random(),
        (0.075 + random() * 0.055) * (1 - t * 0.72),
      );
    }
  }
  emission.commit();
  emission.object.renderOrder = -5;
  return emission;
}
