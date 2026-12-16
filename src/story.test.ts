import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation } from "./sim";
import {
  battleReports,
  fleetNameFor,
  hallOfFame,
  powerRankings,
  storiesForMap,
  topStories,
  warsList,
} from "./story";

test("story placeholder: empty feeds", () => {
  const sim = createSimulation();
  assert.deepEqual(topStories(sim), []);
  assert.deepEqual(storiesForMap(sim), []);
  assert.deepEqual(battleReports(sim), []);
  assert.deepEqual(warsList(sim), []);
  assert.deepEqual(powerRankings(sim), []);
  assert.deepEqual(hallOfFame(sim), []);
  assert.ok(fleetNameFor(sim, sim.stars[0]).length > 0);
});
