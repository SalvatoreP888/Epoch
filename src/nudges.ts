/**
 * God narrative nudges (fun pass, feature 23).
 *
 * Five small "god powers" that bend one star system and tell the galaxy a
 * story about it: an omen, a relic, a plague, a phantom blockade and a
 * whispered doubt. Every nudge is deterministic (no sim.rng draws), logs a
 * plain-language "god" headline through the shared SimApi, and leaves the
 * material ledger balanced when it removes resources.
 */
import type { Simulation } from "./sim";
import type { Faction, Leader } from "./sim";
import type { NudgeResult, SimApi } from "./simApi";
import { placeSite } from "./events";
import { leaderOf } from "./leaders";

export type NudgeKind = "omen" | "relic" | "plague" | "blockade" | "whisper";

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const finiteOr = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const FACTIONS_DEFAULT_WAR_SUPPORT = 60;

function warSupportOf(faction: Faction): number {
  return finiteOr(faction.warSupport, FACTIONS_DEFAULT_WAR_SUPPORT);
}

function militarizationOf(faction: Faction): number {
  return finiteOr(faction.militarization, 0);
}

/**
 * Find the ruling leader of a faction. The leaders module is authoritative;
 * if its stub/implementation returns nothing we fall back to reading
 * sim.leaders directly so a living ruler's stress still reacts.
 */
function rulerOf(sim: Simulation, factionId: number): Leader | undefined {
  const viaModule = leaderOf(sim, factionId, "ruler");
  if (viaModule) return viaModule;
  if (!Array.isArray(sim.leaders)) return undefined;
  return sim.leaders.find(
    (leader) =>
      leader &&
      leader.factionId === factionId &&
      leader.role === "ruler" &&
      leader.alive,
  );
}

export function applyNudge(
  sim: Simulation,
  starId: string,
  kind: NudgeKind,
  api: SimApi,
): NudgeResult {
  const star = sim.stars.find((s) => s.id === starId);
  if (!star) return { ok: false, message: "Choose a star system first." };
  if (star.destroyed)
    return { ok: false, message: "Only the remnants of this system remain." };

  switch (kind) {
    case "omen": {
      const faction = star.owner >= 0 ? sim.factions[star.owner] : undefined;
      if (!faction)
        return {
          ok: false,
          message: `${star.name} has no people to receive an omen.`,
        };
      faction.militarization = clamp(militarizationOf(faction) + 0.12, 0, 1);
      faction.warSupport = clamp(warSupportOf(faction) + 12, 5, 95);
      api.log(
        sim,
        "god",
        `An omen blazes over ${star.name}: the people of ${faction.name} take it as a sign of destiny.`,
        star.id,
        "enrichment",
      );
      return {
        ok: true,
        message: `Omen sent: ${faction.name} rallies (+12 war support, +12% militarization).`,
      };
    }

    case "relic": {
      const owner = star.owner >= 0 ? star.owner : undefined;
      if (placeSite(sim, star.id, "dig", owner)) {
        api.log(
          sim,
          "god",
          `A relic surfaces on ${star.name}; scholars rush to study it.`,
          star.id,
          "enrichment",
        );
        return {
          ok: true,
          message: `A relic surfaces on ${star.name}: scholars rush to study it.`,
        };
      }
      return {
        ok: false,
        message: `${star.name} already holds an active mystery or cannot host one.`,
      };
    }

    case "plague": {
      const population = Math.max(0, finiteOr(star.population, 0));
      const troops = Math.max(0, finiteOr(star.troops, 0));
      star.population = population * 0.88;
      star.troops = Math.min(troops, star.population);
      const faction = star.owner >= 0 ? sim.factions[star.owner] : undefined;
      if (faction) {
        faction.warSupport = clamp(warSupportOf(faction) - 8, 5, 95);
      }
      api.log(
        sim,
        "god",
        `A plague sweeps ${star.name}; its streets empty and its banners droop.`,
        star.id,
      );
      return {
        ok: true,
        message: `Plague loosed on ${star.name}: 12% of its people perish.`,
      };
    }

    case "blockade": {
      const port = (star.facilities ?? []).find((f) => f.kind === "port");
      if (!port)
        return {
          ok: false,
          message: `${star.name} has no port to blockade.`,
        };
      for (const resource of ["metal", "fuel", "food"] as const) {
        const stock = port.inventory[resource];
        const amount = Math.max(0, finiteOr(stock, 0));
        const removed = amount * 0.5;
        port.inventory[resource] = amount - removed;
        // The drained cargo leaves the world: book it as consumed so the
        // initial = current + consumed - produced material invariant holds.
        sim.ledger.consumed[resource] += removed;
      }
      const fleet = Math.max(0, finiteOr(star.fleetHealth, 0));
      star.fleetHealth = fleet * 0.6;
      api.log(
        sim,
        "god",
        `A phantom blockade throttles ${star.name}: convoys turn back and the fleet rusts at anchor.`,
        star.id,
      );
      return {
        ok: true,
        message: `Blockade laid on ${star.name}: half its port stocks are lost and its fleet is weakened.`,
      };
    }

    case "whisper": {
      const faction = star.owner >= 0 ? sim.factions[star.owner] : undefined;
      if (!faction)
        return {
          ok: false,
          message: `${star.name} has no court to whisper into.`,
        };
      const ruler = rulerOf(sim, star.owner);
      if (ruler) {
        ruler.stress = clamp(finiteOr(ruler.stress, 0) + 25, 0, 100);
        if (Array.isArray(ruler.deeds)) {
          const deed = "Shaken by a whispered doubt";
          if (!ruler.deeds.includes(deed)) ruler.deeds.push(deed);
          if (ruler.deeds.length > 12)
            ruler.deeds.splice(0, ruler.deeds.length - 12);
        }
      }
      faction.warSupport = clamp(warSupportOf(faction) - 15, 5, 95);
      api.log(
        sim,
        "god",
        `A whispered doubt curls through the court of ${faction.name}...`,
        star.id,
      );
      return {
        ok: true,
        message: ruler
          ? `A whisper reaches ${faction.name}: its ruler is shaken (+25 stress) and war support falls (-15).`
          : `A whisper reaches ${faction.name}: war support falls (-15).`,
      };
    }

    default:
      return { ok: false, message: "That nudge is not recognized." };
  }
}
