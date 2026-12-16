/**
 * Mystery sites, archaeology digs, the once-per-galaxy Silence myth, and
 * espionage black swans.
 *
 * All randomness comes from deterministic `hashUnit`/`hashInt` rolls keyed by
 * the simulation seed and review year, so `sim.rng` is never consumed.
 */
import { hashInt, hashUnit } from "./simApi";
import type { SimApi, Site, SiteKind } from "./simApi";
import type { FactionRelation } from "./diplomacy";
import type { Facility, Faction, Simulation, Star } from "./sim";
import { habitableWorldIndex, syncWorlds } from "./worlds";

// ---------------------------------------------------------------------------
// Pools & tuning constants
// ---------------------------------------------------------------------------

export const ANOMALY_TITLES = [
  "The Silent Signal",
  "A Choir Beneath the Ice",
  "The Vanishing Star",
  "Ghost Echoes",
  "The Glass Monolith",
] as const;

export const DIG_TITLES = [
  "Ruins of the <star> Deep",
  "The Buried Archive of <star>",
  "Tomb of the First Settlers",
  "The Sunken Vault",
  "Cradle of the Ancients",
] as const;

export const MYTH_TITLE = "The Silence";

export const RELICS = [
  "Crown of the First Dawn",
  "The Oblivion Codex",
  "Tear of the Sun",
  "Brass Heart",
  "Star-Seed Reliquary",
] as const;

const SILENCE_TRAIT = "Touched by the Silence";

/** Normal (anomaly/dig) sites active at once; the myth site is outside this cap. */
const MAX_ACTIVE_SITES = 12;
/** Completed non-myth sites kept for history; the myth site is kept forever. */
const MAX_COMPLETED_SITES = 8;
const MAX_IDENTITY_TRAITS = 6;

const SPAWN_CHANCE = 0.02;
const PROGRESS_CHANCE = 0.65;
const MYTH_UNLOCK_YEAR = 2500;
const MYTH_SPAWN_CHANCE = 0.12;
const ESPIONAGE_CHANCE = 0.06;
const ASSASSINATION_SUCCESS_CHANCE = 0.45;

const OP_WEIGHTS = {
  assassination: 25,
  theft: 30,
  sabotage: 25,
  coup: 20,
} as const;

type EspionageOp = keyof typeof OP_WEIGHTS;

// Distinct salts keep each roll domain independent.
const SALT_CHAPTERS_ANOMALY = 0x51a1;
const SALT_CHAPTERS_DIG = 0x51a2;
const SALT_TITLE_ANOMALY = 0x51a3;
const SALT_TITLE_DIG = 0x51a4;
const SALT_PROGRESS = 0x51b0;
const SALT_SPAWN = 0x57a7;
const SALT_SPAWN_KIND = 0x57a8;
const SALT_MYTH_SPAWN = 0x511e;
const SALT_REWARD = 0x4e1c;
const SALT_RELIC = 0x4e1d;
const SALT_MOD_PICK = 0x4e1e;
const SALT_MOD_AMOUNT = 0x4e1f;
const SALT_ESPIONAGE = 0x0e5;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Stable numeric hash of a string id (FNV-1a), for hashUnit parts. */
function stringHash(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function yearKeyOf(sim: Simulation): number {
  return Math.floor(sim.year * 100);
}

function clampMod(value: number, factor: number): number {
  const base = Number.isFinite(value) ? value : 1;
  return Math.max(0.1, Math.min(3, base * factor));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function ensureSites(sim: Simulation): Site[] {
  if (!Array.isArray(sim.sites)) sim.sites = [];
  return sim.sites;
}

function isActiveSite(site: Site): boolean {
  return !site.outcome && site.chapter < site.chapters;
}

function activeNormalCount(sim: Simulation): number {
  return sim.sites.filter((site) => site.kind !== "myth" && isActiveSite(site)).length;
}

/** Owned star with the most stocked science lab (home world wins ties). */
function bestLab(
  sim: Simulation,
  factionId: number,
): { star: Star; lab: Facility } | undefined {
  const homeId = sim.factions[factionId]?.home;
  let best: { star: Star; lab: Facility; science: number; home: boolean } | undefined;
  for (const star of sim.stars) {
    if (star.destroyed || star.owner !== factionId) continue;
    const isHome = star.id === homeId;
    for (const facility of star.facilities) {
      if (facility.kind !== "lab") continue;
      const science = finiteOr(facility.inventory.science, 0);
      if (
        !best ||
        science > best.science ||
        (science === best.science && isHome && !best.home)
      ) {
        best = { star, lab: facility, science, home: isHome };
      }
    }
  }
  return best ? { star: best.star, lab: best.lab } : undefined;
}

function grantScience(sim: Simulation, lab: Facility, amount: number): void {
  lab.inventory.science = finiteOr(lab.inventory.science, 0) + amount;
  sim.ledger.produced.science += amount;
}

function factionAlive(sim: Simulation, factionId: number): boolean {
  if (!sim.factions[factionId]) return false;
  for (const star of sim.stars) {
    if (star.owner === factionId && !star.destroyed) return true;
  }
  return false;
}

function findLivingRuler(sim: Simulation, factionId: number) {
  const leaders = Array.isArray(sim.leaders) ? sim.leaders : [];
  return leaders.find(
    (leader) =>
      leader.alive && leader.role === "ruler" && leader.factionId === factionId,
  );
}

function validStarId(sim: Simulation, starId: string | undefined): string | undefined {
  if (!starId) return undefined;
  return sim.stars.some((star) => star.id === starId) ? starId : undefined;
}

// ---------------------------------------------------------------------------
// Public surface: placeSite / activeSites
// ---------------------------------------------------------------------------

export function placeSite(
  sim: Simulation,
  starId: string,
  kind: SiteKind = "dig",
  owner?: number,
): boolean {
  if (kind !== "anomaly" && kind !== "dig" && kind !== "myth") return false;
  const sites = ensureSites(sim);
  const star = sim.stars.find((candidate) => candidate.id === starId);
  if (!star || star.destroyed) return false;

  // Reject malformed explicit owners (including NaN); a negative/omitted
  // owner falls back to the star's owner.
  if (owner !== undefined && !Number.isInteger(owner)) return false;
  const resolvedOwner =
    owner !== undefined && owner >= 0 ? owner : star.owner;
  if (!Number.isInteger(resolvedOwner) || resolvedOwner < 0) return false;
  if (!sim.factions[resolvedOwner]) return false;

  // No duplicate active site on a star.
  if (sites.some((site) => site.starId === starId && isActiveSite(site))) return false;

  if (kind === "myth") {
    // Once per galaxy, counting both active and completed myth sites.
    if (sites.some((site) => site.kind === "myth")) return false;
  } else if (activeNormalCount(sim) >= MAX_ACTIVE_SITES) {
    return false;
  }

  const starIndex = sim.stars.indexOf(star);
  const yearKey = yearKeyOf(sim);
  const starKey = stringHash(star.id);
  let title: string;
  let chapters: number;
  if (kind === "myth") {
    title = MYTH_TITLE;
    chapters = 5;
  } else if (kind === "anomaly") {
    const index = hashInt(
      sim.seed,
      ANOMALY_TITLES.length,
      SALT_TITLE_ANOMALY,
      yearKey,
      starIndex,
      starKey,
    );
    title = ANOMALY_TITLES[index];
    chapters = 2 + hashInt(sim.seed, 2, SALT_CHAPTERS_ANOMALY, yearKey, starIndex, starKey);
  } else {
    const index = hashInt(
      sim.seed,
      DIG_TITLES.length,
      SALT_TITLE_DIG,
      yearKey,
      starIndex,
      starKey,
    );
    title = DIG_TITLES[index].replace("<star>", star.name);
    chapters = 3 + hashInt(sim.seed, 3, SALT_CHAPTERS_DIG, yearKey, starIndex, starKey);
  }

  const baseId = `site-${starId}-${Math.round(sim.year * 10)}`;
  let id = baseId;
  let suffix = 1;
  while (sites.some((site) => site.id === id)) id = `${baseId}-${suffix++}`;

  sites.push({
    id,
    starId,
    owner: resolvedOwner,
    kind,
    title,
    chapter: 0,
    chapters,
    startedYear: sim.year,
    lastYear: sim.year,
  });
  return true;
}

export function activeSites(sim: Simulation, factionId?: number): Site[] {
  const sites = Array.isArray(sim.sites) ? sim.sites : [];
  return sites
    .filter(
      (site) =>
        isActiveSite(site) &&
        (factionId === undefined || site.owner === factionId),
    )
    .sort(
      (a, b) =>
        a.startedYear - b.startedYear ||
        compareIds(a.id, b.id),
    );
}

// ---------------------------------------------------------------------------
// Site progress, completion rewards and pruning
// ---------------------------------------------------------------------------

function completeSite(
  sim: Simulation,
  site: Site,
  star: Star,
  owner: Faction,
  api: SimApi,
): void {
  const yearKey = yearKeyOf(sim);
  const siteKey = stringHash(site.id);

  if (site.kind === "anomaly") {
    const reward =
      40 + hashInt(sim.seed, 81, SALT_REWARD, 0, siteKey, yearKey);
    const target = bestLab(sim, owner.id);
    if (target) {
      grantScience(sim, target.lab, reward);
      site.outcome = `Mapped the signal — +${reward} research`;
      api.log(
        sim,
        "event",
        `Scholars complete their study of ${site.title} at ${star.name}. ${owner.name} gains ${reward} research.`,
        star.id,
      );
    } else {
      site.outcome = "Mapped the signal — no research institute to receive the data";
      api.log(
        sim,
        "event",
        `Scholars complete their study of ${site.title} at ${star.name}, but ${owner.name} has no research institute to receive the findings.`,
        star.id,
      );
    }
    return;
  }

  if (site.kind === "dig") {
    const reward =
      80 + hashInt(sim.seed, 81, SALT_REWARD, 1, siteKey, yearKey);
    const relic = RELICS[hashInt(sim.seed, RELICS.length, SALT_RELIC, siteKey, yearKey)];
    const target = bestLab(sim, owner.id);
    if (target) grantScience(sim, target.lab, reward);

    let legacy = "";
    if (owner.mods) {
      const pickShip =
        hashInt(sim.seed, 2, SALT_MOD_PICK, siteKey, yearKey) === 0;
      const factor =
        1.03 + 0.01 * hashInt(sim.seed, 3, SALT_MOD_AMOUNT, siteKey, yearKey);
      // Diminishing returns: digs stop stacking once a stat reaches the
      // event-boost ceiling, spilling over to the other stat instead.
      const boost = (value: number, cap: number) =>
        value >= cap ? value : Math.min(cap, clampMod(value, factor));
      const shipCap = 1.8;
      const mineCap = 1.9;
      const canShip = owner.mods.shipStrength < shipCap;
      const canMine = owner.mods.mineOutput < mineCap;
      if (pickShip && (canShip || !canMine)) {
        if (canShip) {
          owner.mods.shipStrength = boost(owner.mods.shipStrength, shipCap);
          legacy = `${owner.name}'s fleets grow stronger.`;
        }
      } else if (canMine) {
        owner.mods.mineOutput = boost(owner.mods.mineOutput, mineCap);
        legacy = `${owner.name}'s mines grow richer.`;
      }
    }

    site.outcome = `Recovered relic: ${relic}`;
    const scienceLine = target
      ? `${owner.name} gains ${reward} research.`
      : `${owner.name} has no research institute to study it.`;
    api.log(
      sim,
      "event",
      `Archaeologists finish ${site.title} at ${star.name} and recover the ${relic}. ${scienceLine}${legacy ? ` ${legacy}` : ""}`,
      star.id,
    );
    return;
  }

  // Myth: The Silence changes the owner's capital forever.
  const home = sim.stars.find((candidate) => candidate.id === owner.home);
  const capital =
    home && !home.destroyed && home.owner === owner.id ? home : star;
  capital.habitability = Math.min(
    1,
    Math.max(0, finiteOr(capital.habitability, 0) + 0.15),
  );
  capital.population = finiteOr(capital.population, 0) * 1.05;
  const worlds = capital.worlds;
  if (Array.isArray(worlds) && worlds.length) {
    const habitable = worlds.find(
      (world) => world.index === habitableWorldIndex(capital),
    );
    if (
      habitable &&
      habitable.type !== "Gas giant" &&
      habitable.type !== "Ice giant"
    ) {
      habitable.habitability = capital.habitability;
    }
  }
  syncWorlds(capital);

  if (owner.identity && !owner.identity.traits.includes(SILENCE_TRAIT)) {
    if (owner.identity.traits.length < MAX_IDENTITY_TRAITS) {
      owner.identity.traits.push(SILENCE_TRAIT);
    } else if (owner.identity.traits.length > 0) {
      owner.identity.traits[MAX_IDENTITY_TRAITS - 1] = SILENCE_TRAIT;
    } else {
      owner.identity.traits.push(SILENCE_TRAIT);
    }
  }
  if (owner.mods) {
    owner.mods.shipStrength = Math.min(
      1.8,
      clampMod(owner.mods.shipStrength, 1.08),
    );
    owner.mods.growth = Math.min(1.75, clampMod(owner.mods.growth, 1.05));
  }

  site.outcome = "The Silence answered";
  api.log(
    sim,
    "event",
    `${owner.name} answers the Silence. ${capital.name} is transformed: its worlds grow more hospitable, its people multiply, and a strange new resolve settles on its fleets and farms.`,
    capital.id,
  );
}

function progressSites(sim: Simulation, api: SimApi): void {
  const yearKey = yearKeyOf(sim);
  // Snapshot active sites so completions/spawns later in the review do not
  // change what gets progressed this pass.
  const active = sim.sites.filter(isActiveSite);
  for (const site of active) {
    const star = sim.stars.find((candidate) => candidate.id === site.starId);
    if (!star) {
      site.lastYear = sim.year;
      site.outcome = "Lost — the system could not be found";
      continue;
    }
    if (star.destroyed) {
      site.lastYear = sim.year;
      site.outcome = `Lost when ${star.name} was destroyed`;
      api.log(
        sim,
        "event",
        `The ${site.title} was lost when ${star.name} was destroyed.`,
        star.id,
      );
      continue;
    }
    if (star.owner !== site.owner) {
      // Relics change hands with the system; an unclaimed system loses its site.
      if (star.owner < 0 || !sim.factions[star.owner]) {
        site.owner = star.owner;
        site.lastYear = sim.year;
        site.outcome = `Abandoned when ${star.name} was left unclaimed`;
        continue;
      }
      site.owner = star.owner;
    }
    const owner = sim.factions[site.owner];
    if (!owner) {
      site.lastYear = sim.year;
      site.outcome = `Lost when ${star.name} was abandoned`;
      continue;
    }

    site.lastYear = sim.year;
    const roll = hashUnit(
      sim.seed,
      SALT_PROGRESS,
      yearKey,
      stringHash(site.id),
      site.chapter,
      site.owner,
    );
    if (roll >= PROGRESS_CHANCE) continue;
    site.chapter += 1;
    if (site.chapter < site.chapters) continue;
    completeSite(sim, site, star, owner, api);
  }
}

function pruneCompletedSites(sim: Simulation): void {
  // Sites whose chapters are exhausted count as completed even when a partial
  // save left their outcome unset, so corrupt entries cannot linger forever.
  const completed = sim.sites.filter(
    (site) =>
      site.kind !== "myth" &&
      (site.outcome !== undefined || site.chapter >= site.chapters),
  );
  const excess = completed.length - MAX_COMPLETED_SITES;
  if (excess <= 0) return;
  const oldest = [...completed].sort(
    (a, b) =>
      a.startedYear - b.startedYear ||
      a.lastYear - b.lastYear ||
      compareIds(a.id, b.id),
  );
  const remove = new Set(oldest.slice(0, excess).map((site) => site.id));
  for (let i = sim.sites.length - 1; i >= 0; i--) {
    if (remove.has(sim.sites[i].id)) sim.sites.splice(i, 1);
  }
}

// ---------------------------------------------------------------------------
// Site spawning
// ---------------------------------------------------------------------------

function spawnMyth(sim: Simulation, api: SimApi): void {
  if (sim.sites.some((site) => site.kind === "myth")) return;
  if (sim.year < MYTH_UNLOCK_YEAR) return;
  if (hashUnit(sim.seed, sim.year, SALT_MYTH_SPAWN) >= MYTH_SPAWN_CHANCE) return;

  const ranked = sim.factions
    .map((faction) => {
      let systems = 0;
      let population = 0;
      for (const star of sim.stars) {
        if (star.owner !== faction.id || star.destroyed) continue;
        systems++;
        population += Math.max(0, finiteOr(star.population, 0));
      }
      return { faction, systems, population };
    })
    .filter((entry) => entry.systems > 0)
    .sort(
      (a, b) =>
        b.systems - a.systems ||
        b.population - a.population ||
        a.faction.id - b.faction.id,
    );

  for (const { faction } of ranked) {
    const candidates = sim.stars
      .map((star, index) => ({ star, index }))
      .filter(
        ({ star }) =>
          star.owner === faction.id &&
          !star.destroyed &&
          !sim.sites.some(
            (site) => site.starId === star.id && isActiveSite(site),
          ),
      );
    if (!candidates.length) continue;
    candidates.sort(
      (a, b) =>
        finiteOr(b.star.population, 0) - finiteOr(a.star.population, 0) ||
        a.index - b.index,
    );
    const target = candidates[0].star;
    if (!placeSite(sim, target.id, "myth", faction.id)) continue;
    const placed = sim.sites[sim.sites.length - 1];
    api.log(
      sim,
      "event",
      `A strange quiet settles over ${target.name}. Scholars name it ${placed.title}.`,
      target.id,
    );
    return;
  }
}

function spawnSites(sim: Simulation, api: SimApi): void {
  let activeNormal = activeNormalCount(sim);
  const yearKey = yearKeyOf(sim);
  for (let starIndex = 0; starIndex < sim.stars.length; starIndex++) {
    if (activeNormal >= MAX_ACTIVE_SITES) break;
    const star = sim.stars[starIndex];
    if (!star || star.destroyed || star.owner < 0 || !sim.factions[star.owner]) continue;
    if (sim.sites.some((site) => site.starId === star.id && isActiveSite(site))) {
      continue;
    }
    const roll = hashUnit(sim.seed, SALT_SPAWN, yearKey, starIndex, star.owner);
    if (roll >= SPAWN_CHANCE) continue;
    const kind: SiteKind =
      hashUnit(sim.seed, SALT_SPAWN_KIND, yearKey, starIndex, star.owner) < 0.4
        ? "anomaly"
        : "dig";
    if (!placeSite(sim, star.id, kind, star.owner)) continue;
    activeNormal++;
    const placed = sim.sites[sim.sites.length - 1];
    api.log(
      sim,
      "event",
      kind === "anomaly"
        ? `Scholars report an anomaly at ${star.name}: ${placed.title}.`
        : `Explorers report ruins at ${star.name}: ${placed.title}.`,
      star.id,
    );
  }
  spawnMyth(sim, api);
}

// ---------------------------------------------------------------------------
// Espionage black swans
// ---------------------------------------------------------------------------

function findTargetPort(
  sim: Simulation,
  factionId: number,
): { star: Star; port: Facility } | undefined {
  const portStock = (port: Facility) =>
    Math.max(0, finiteOr(port.inventory.food, 0)) +
    Math.max(0, finiteOr(port.inventory.fuel, 0)) +
    Math.max(0, finiteOr(port.inventory.metal, 0));

  const faction = sim.factions[factionId];
  const home = faction
    ? sim.stars.find((star) => star.id === faction.home)
    : undefined;
  if (home && home.owner === factionId && !home.destroyed) {
    const port = home.facilities.find((facility) => facility.kind === "port");
    if (port && portStock(port) > 0) return { star: home, port };
  }
  for (const star of sim.stars) {
    if (star.owner !== factionId || star.destroyed) continue;
    const port = star.facilities.find((facility) => facility.kind === "port");
    if (port && portStock(port) > 0) return { star, port };
  }
  return undefined;
}

function runEspionage(
  sim: Simulation,
  api: SimApi,
  first: number,
  second: number,
  yearKey: number,
): boolean {
  const actorIsFirst =
    hashUnit(sim.seed, SALT_ESPIONAGE, yearKey, first, second, 0x02) < 0.5;
  const actor = sim.factions[actorIsFirst ? first : second];
  const target = sim.factions[actorIsFirst ? second : first];
  if (!actor || !target) return false;
  const actorId = actor.id;
  const targetId = target.id;

  const ruler = findLivingRuler(sim, targetId);
  const actorLab = bestLab(sim, actorId);
  const targetPort = findTargetPort(sim, targetId);

  const available: EspionageOp[] = [];
  if (ruler) available.push("assassination");
  if (actorLab) available.push("theft");
  if (targetPort) available.push("sabotage");
  if (ruler) available.push("coup");
  if (!available.length) return false;

  const totalWeight = available.reduce((sum, op) => sum + OP_WEIGHTS[op], 0);
  const roll =
    hashUnit(sim.seed, SALT_ESPIONAGE, yearKey, actorId, targetId, 0x03) *
    totalWeight;
  let op: EspionageOp = available[available.length - 1];
  let cursor = 0;
  for (const candidate of available) {
    cursor += OP_WEIGHTS[candidate];
    if (roll < cursor) {
      op = candidate;
      break;
    }
  }

  const homeStarId = validStarId(sim, target.home);

  if (op === "assassination" && ruler) {
    const success =
      hashUnit(sim.seed, SALT_ESPIONAGE, yearKey, actorId, targetId, 0x04) <
      ASSASSINATION_SUCCESS_CHANCE;
    if (success) {
      ruler.alive = false;
      ruler.deathYear = sim.year;
      ruler.cause = `assassinated by ${actor.name} agents`;
      api.log(
        sim,
        "event",
        `${target.name}'s ruler ${ruler.name} was assassinated by agents of ${actor.name}.`,
        homeStarId,
      );
    } else {
      api.log(
        sim,
        "event",
        `${actor.name} agents botched an attempt on ${ruler.name}.`,
        homeStarId,
      );
    }
    return true;
  }

  if (op === "theft" && actorLab) {
    const reward =
      60 +
      hashInt(
        sim.seed,
        81,
        SALT_ESPIONAGE,
        0x05,
        yearKey,
        actorId,
        targetId,
      );
    grantScience(sim, actorLab.lab, reward);
    api.log(
      sim,
      "event",
      `Secrets stolen from ${target.name}: ${actor.name} gains ${reward} research.`,
      actorLab.star.id,
    );
    return true;
  }

  if (op === "sabotage" && targetPort) {
    const { star, port } = targetPort;
    for (const resource of ["food", "fuel", "metal"] as const) {
      const current = finiteOr(port.inventory[resource], 0);
      const lost = Math.max(0, current) * 0.2;
      if (lost > 0) {
        port.inventory[resource] = current - lost;
        sim.ledger.consumed[resource] += lost;
      }
    }
    api.log(
      sim,
      "event",
      `Saboteurs strike ${star.name}'s stockpiles. ${actor.name} is blamed, and ${target.name} loses a fifth of its food, fuel and metal there.`,
      star.id,
    );
    return true;
  }

  if (op === "coup" && ruler) {
    ruler.stress = Math.min(
      100,
      Math.max(0, finiteOr(ruler.stress, 0) + 25),
    );
    target.warSupport = Math.max(
      0,
      finiteOr(target.warSupport ?? 60, 60) - 10,
    );
    api.log(
      sim,
      "event",
      `A coup attempt shakes ${target.name}. Ruler ${ruler.name} clings to power as war support falls.`,
      homeStarId,
    );
    return true;
  }

  return false;
}

function runEspionageReview(sim: Simulation, api: SimApi): boolean {
  const relations: FactionRelation[] = Array.isArray(sim.relations)
    ? sim.relations
    : [];
  const pairs: { a: number; b: number }[] = [];
  for (const relation of relations) {
    if (relation.status !== "war" && relation.status !== "rivalry") continue;
    const [a, b] = relation.factions;
    if (a === b || !factionAlive(sim, a) || !factionAlive(sim, b)) continue;
    pairs.push({ a, b });
  }
  if (!pairs.length) return false;
  pairs.sort((x, y) => x.a - y.a || x.b - y.b);

  const yearKey = yearKeyOf(sim);
  for (const pair of pairs) {
    const roll = hashUnit(
      sim.seed,
      SALT_ESPIONAGE,
      yearKey,
      pair.a,
      pair.b,
      0x01,
    );
    if (roll >= ESPIONAGE_CHANCE) continue;
    if (runEspionage(sim, api, pair.a, pair.b, yearKey)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Review hook (called every 12 years by autonomy)
// ---------------------------------------------------------------------------

export function reviewEvents(sim: Simulation, api: SimApi): void {
  ensureSites(sim);
  progressSites(sim, api);
  pruneCompletedSites(sim);
  spawnSites(sim, api);
  runEspionageReview(sim, api);
}
