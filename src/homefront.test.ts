import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "./sim";
import {
  occupationOutputFactor,
  warAimsFor,
  warExhaustion,
} from "./homefront";

test("homefront placeholder: neutral occupation and aims", () => {
  const sim = createSimulation();
  assert.equal(occupationOutputFactor(sim.stars[0]), 1);
  assert.equal(typeof warExhaustion(sim, 0), "number");
  const relation = { factions: [0, 0] } as never;
  assert.deepEqual(warAimsFor(sim, relation).aims, []);
});
