import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "./sim";
import { crisisOf, eraOf } from "./crisis";

test("crisis placeholder: Age of Sail and no crisis", () => {
  const sim = createSimulation();
  const era = eraOf(sim);
  assert.equal(era.index, 0);
  assert.equal(era.name, "Age of Sail");
  assert.equal(crisisOf(sim), undefined);
});
