import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "./sim";
import type { SimApi } from "./simApi";
import { applyNudge } from "./nudges";

test("nudges placeholder: not implemented", () => {
  const sim = createSimulation();
  const result = applyNudge(sim, "sol", "omen", {} as SimApi);
  assert.equal(result.ok, false);
  assert.equal(result.message, "Not implemented.");
});
