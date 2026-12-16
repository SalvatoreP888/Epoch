import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "./sim";
import {
  currentLeaders,
  initLeaders,
  leaderModsOf,
  leaderOf,
} from "./leaders";

test("leaders placeholder: neutral leader modifiers", () => {
  const sim = createSimulation();
  assert.deepEqual(currentLeaders(sim, 0), []);
  assert.equal(leaderOf(sim, 0), undefined);
  assert.equal(leaderModsOf(sim, 0).aggression, 1);
  initLeaders(sim, sim.factions[0]);
  assert.equal(sim.factions[0].leaderMods?.garrisonCap, 1);
});
