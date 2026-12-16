import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "./sim";
import { doctrineName, identityOf, initIdentity } from "./identity";

test("identity placeholder: neutral identity defaults", () => {
  const sim = createSimulation();
  const identity = identityOf(sim, 0);
  assert.ok(identity.originId.length > 0);
  assert.ok(doctrineName(identity.doctrine).length > 0);
  assert.equal(sim.factions[0].mods?.mineOutput, 1);
  initIdentity(sim, sim.factions[0]);
  assert.equal(sim.factions[0].mods?.shipStrength, 1);
});
