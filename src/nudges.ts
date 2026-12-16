/**
 * God narrative nudges (fun-pass foundation stub).
 *
 * Neutral placeholder: every nudge reports "Not implemented." and changes
 * nothing. Wave A replaces this module.
 */
import type { Simulation } from "./sim";
import type { NudgeResult, SimApi } from "./simApi";

export type NudgeKind = "omen" | "relic" | "plague" | "blockade" | "whisper";

export function applyNudge(
  sim: Simulation,
  starId: string,
  kind: NudgeKind,
  api: SimApi,
): NudgeResult {
  void sim;
  void starId;
  void kind;
  void api;
  return { ok: false, message: "Not implemented." };
}
