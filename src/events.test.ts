import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "./sim";
import { activeSites, placeSite } from "./events";

test("events placeholder: no sites placed", () => {
  const sim = createSimulation();
  assert.deepEqual(activeSites(sim), []);
  assert.equal(placeSite(sim, "sol"), false);
});
