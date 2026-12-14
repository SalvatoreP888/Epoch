import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { Fills } from "./atlas/three/rendering";

test("Fills commits one triangle with vertex colours scaled by light", () => {
  const fills = new Fills(4);
  const a = new THREE.Vector3(0, 0, 0);
  const b = new THREE.Vector3(2, 0, 0);
  const c = new THREE.Vector3(0, 0, 3);
  const tint = new THREE.Color(1, 0.5, 0.25);
  fills.addTriangle(a, b, c, tint, 0.5);
  fills.commit();

  const geometry = fills.object.geometry;
  assert.equal(geometry.drawRange.count, 3);
  const position = geometry.getAttribute("position");
  const color = geometry.getAttribute("color");
  assert.deepEqual([position.getX(0), position.getY(0), position.getZ(0)], [0, 0, 0]);
  assert.deepEqual([position.getX(1), position.getY(1), position.getZ(1)], [2, 0, 0]);
  assert.deepEqual([position.getX(2), position.getY(2), position.getZ(2)], [0, 0, 3]);
  for (let i = 0; i < 3; i++) {
    assert.equal(color.getX(i), 0.5);
    assert.equal(color.getY(i), 0.25);
    assert.equal(color.getZ(i), 0.125);
  }
  // Material follows the Routes-style transparent, depth-write-off setup.
  assert.equal(fills.object.material.vertexColors, true);
  assert.equal(fills.object.material.transparent, true);
  assert.equal(fills.object.material.depthWrite, false);
  assert.equal(fills.object.material.side, THREE.DoubleSide);
  assert.equal(fills.object.frustumCulled, false);
});

test("Fills drops triangles past triangle capacity", () => {
  const fills = new Fills(1);
  const tint = new THREE.Color(1, 1, 1);
  const origin = new THREE.Vector3(0, 0, 0);
  const x = new THREE.Vector3(1, 0, 0);
  const z = new THREE.Vector3(0, 0, 1);
  fills.addTriangle(origin, x, z, tint, 1);
  fills.addTriangle(x, z, origin, tint, 1);
  fills.commit();
  assert.equal(fills.object.geometry.drawRange.count, 3);
  assert.equal(fills.object.geometry.getAttribute("position").count, 3);
});

test("Fills second commit resets the draw range", () => {
  const fills = new Fills(2);
  const tint = new THREE.Color(1, 1, 1);
  fills.addTriangle(
    new THREE.Vector3(),
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, 1),
    tint,
    1,
  );
  fills.commit();
  assert.equal(fills.object.geometry.drawRange.count, 3);
  fills.commit();
  assert.equal(fills.object.geometry.drawRange.count, 0);
});
