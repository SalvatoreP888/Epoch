/**
 * Almanac, war records, battle reports and the Story Director feed.
 *
 * All persistent records live on the Simulation (almanac, wars, battles) and
 * on its stars (fleetHonors / fleetVeterancy) so they save and migrate with
 * the normal simulation state. Hooks never call api.log/api (noteEvent runs
 * inside log() behind a re-entrancy guard) and never draw from sim.rng.
 */
import type { Faction, SimEvent, Simulation, Star } from "./sim";
import type { FactionRelation, RelationStatus } from "./diplomacy";
import {
  hashInt,
  type AlmanacEntry,
  type BattleRecord,
  type CaptureSummary,
  type HallEntry,
  type OrbitalBattleSummary,
  type PowerRanking,
  type WarRecord,
} from "./simApi";
import { leaderOf } from "./leaders";

const ALMANAC_CAP = 600;
const BATTLE_CAP = 240;
const ENDED_WARS_CAP = 40;
const WARLIST_CAP = 60;
const STORY_WINDOW_YEARS = 40;
const MAP_WINDOW_YEARS = 10;
const MAP_STORY_LIMIT = 6;
/**
 * Structured records (battles, wars, hook-authored almanac entries) allocate
 * ids from a reserved high range so they never collide with event ids
 * (which are small monotonically increasing integers) and never consume
 * sim.nextId (keeping the existing event/ship id stream untouched).
 */
const STRUCTURED_ID_BASE = 1_000_000_000;

const FLEET_EPITHETS = [
  "Vanguard",
  "Home Guard",
  "Strike Group",
  "Iron Watch",
  "Tide Wardens",
  "Ashen Fleet",
  "Star Lancers",
] as const;

const ORDINAL_WORDS = [
  "First",
  "Second",
  "Third",
  "Fourth",
  "Fifth",
  "Sixth",
  "Seventh",
  "Eighth",
  "Ninth",
  "Tenth",
  "Eleventh",
  "Twelfth",
  "Thirteenth",
  "Fourteenth",
  "Fifteenth",
  "Sixteenth",
  "Seventeenth",
  "Eighteenth",
  "Nineteenth",
  "Twentieth",
] as const;

function ordinalWord(n: number): string {
  return ORDINAL_WORDS[n - 1] ?? `${n}th`;
}

function ensureStoryState(sim: Simulation): void {
  if (!Array.isArray(sim.almanac)) sim.almanac = [];
  if (!Array.isArray(sim.wars)) sim.wars = [];
  if (!Array.isArray(sim.battles)) sim.battles = [];
}

function nextStructuredId(list: readonly { id: number }[]): number {
  let max = STRUCTURED_ID_BASE;
  for (const item of list) {
    if (item && Number.isFinite(item.id) && item.id > max) max = item.id;
  }
  return max + 1;
}

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function round2(value: number): number {
  return Math.round(nonNegative(value) * 100) / 100;
}

function round1(value: number): number {
  return Math.round(nonNegative(value) * 10) / 10;
}

function cleanText(value: string): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** Clip to at most `max` characters (ellipsis counts toward the limit). */
function clip(value: string, max: number): string {
  const text = cleanText(value);
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).replace(/[\s,;:.-]+$/, "")}…`;
}

function clampImportance(value: number): number {
  const n = Number.isFinite(value) ? value : 1;
  return Math.min(10, Math.max(1, n));
}

function numberList(values?: readonly number[]): number[] {
  const out: number[] = [];
  if (!Array.isArray(values)) return out;
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value) && !out.includes(value)) {
      out.push(value);
    }
  }
  return out;
}

function factionName(sim: Simulation, id: number): string {
  return sim.factions?.[id]?.name ?? `Faction ${id}`;
}

function starNameById(sim: Simulation, starId?: string): string | undefined {
  if (!starId) return undefined;
  return sim.stars?.find((star) => star.id === starId)?.name;
}

function ownerFactionsAtStar(sim: Simulation, starId?: string): number[] {
  if (!starId) return [];
  const star = sim.stars?.find((candidate) => candidate.id === starId);
  if (!star || !Number.isInteger(star.owner) || star.owner < 0) return [];
  if (!sim.factions?.[star.owner]) return [];
  return [star.owner];
}

function factionsMentioned(sim: Simulation, text: string): number[] {
  const ids: number[] = [];
  for (const faction of sim.factions ?? []) {
    if (!faction || typeof faction.name !== "string" || !faction.name) continue;
    if (text.includes(faction.name)) ids.push(faction.id);
  }
  return ids;
}

function firstSentence(message: string): string {
  const text = cleanText(message);
  const period = text.search(/\.(?:\s|$)|…/);
  const head = period > 0 ? text.slice(0, period) : text;
  return cleanText(head.replace(/[.!?…]+$/, ""));
}

/** Headline for generic narrative events: first sentence, or clause before a colon. */
function sentenceHeadline(message: string): string {
  const text = cleanText(message);
  let head = firstSentence(text);
  const colon = head.indexOf(":");
  if (colon >= 12) head = head.slice(0, colon);
  head = cleanText(head.replace(/[.!?…]+$/, ""));
  return clip(head || text, 90);
}

function pruneAlmanac(list: AlmanacEntry[]): void {
  while (list.length > ALMANAC_CAP) {
    // Drop the earliest low-importance entry first; if every entry is
    // important, drop the earliest overall.
    let index = list.findIndex((entry) => entry.importance < 7);
    if (index < 0) index = 0;
    list.splice(index, 1);
  }
}

function addAlmanac(
  sim: Simulation,
  entry: Omit<AlmanacEntry, "id"> & { id?: number },
): AlmanacEntry {
  const list = sim.almanac;
  const record: AlmanacEntry = {
    id: entry.id ?? nextStructuredId(list),
    year: Number.isFinite(entry.year) ? entry.year : sim.year,
    kind: entry.kind,
    headline: clip(entry.headline, 90),
    text: clip(entry.text, 220),
    factionIds: numberList(entry.factionIds),
    importance: clampImportance(entry.importance),
  };
  if (typeof entry.starId === "string" && entry.starId) record.starId = entry.starId;
  list.push(record);
  pruneAlmanac(list);
  return record;
}

function pruneBattles(sim: Simulation): void {
  const list = sim.battles;
  while (list.length > BATTLE_CAP) {
    let oldest = 0;
    for (let i = 1; i < list.length; i++) {
      const a = list[i];
      const b = list[oldest];
      if (a.year < b.year || (a.year === b.year && a.id < b.id)) oldest = i;
    }
    list.splice(oldest, 1);
  }
}

function addBattle(sim: Simulation, battle: Omit<BattleRecord, "id">): BattleRecord {
  const record: BattleRecord = { id: nextStructuredId(sim.battles), ...battle };
  sim.battles.push(record);
  pruneBattles(sim);
  return record;
}

function pruneWars(sim: Simulation): void {
  const ended = sim.wars.filter((war) => war.endYear !== undefined);
  if (ended.length <= ENDED_WARS_CAP) return;
  const keep = new Set(
    [...ended]
      .sort((a, b) => (b.endYear! - a.endYear!) || b.id - a.id)
      .slice(0, ENDED_WARS_CAP),
  );
  sim.wars = sim.wars.filter((war) => war.endYear === undefined || keep.has(war));
}

function pairMatches(war: WarRecord, a: number, b: number): boolean {
  return (
    (war.attackerId === a && war.defenderId === b) ||
    (war.attackerId === b && war.defenderId === a)
  );
}

function activeWarForPair(sim: Simulation, a: number, b: number): WarRecord | undefined {
  let best: WarRecord | undefined;
  for (const war of sim.wars) {
    if (war.endYear !== undefined) continue;
    if (!pairMatches(war, a, b)) continue;
    if (
      !best ||
      war.startYear > best.startYear ||
      (war.startYear === best.startYear && war.id > best.id)
    ) {
      best = war;
    }
  }
  return best;
}

function updateAimProgress(sim: Simulation, war: WarRecord): void {
  let held = 0;
  for (const aimId of war.aims) {
    const star = sim.stars?.find((candidate) => candidate.id === aimId);
    if (star && !star.destroyed && star.owner === war.attackerId) held++;
  }
  // Stored as a 0..1 share (fraction of aims held), rounded to 4 decimals.
  war.aimProgress = Math.round((held / Math.max(1, war.aims.length)) * 10000) / 10000;
}

function commanderFor(sim: Simulation, factionId: number): string | undefined {
  const admiral = leaderOf(sim, factionId, "admiral");
  if (admiral && typeof admiral.name === "string" && admiral.name) return admiral.name;
  const ruler = leaderOf(sim, factionId, "ruler");
  if (ruler && typeof ruler.name === "string" && ruler.name) return ruler.name;
  return undefined;
}

/** True when this event is owned by a structured hook and must not be duplicated. */
function skipInNoteEvent(event: SimEvent, message: string): boolean {
  const dip = event.diplomacy;
  // Foundings / crisis spawns logged by foundCivilization are recorded by
  // onFactionFounded / onCrisisSpawned. (The seed "Long Dawn" event has no
  // phenomenon and stays with noteEvent.)
  if (
    event.phenomenon === "settlement" &&
    (event.type === "founding" || event.type === "crisis" || event.type === "god")
  ) {
    return true;
  }
  // Routine logistics, barren-world breakdown spam, and orbital/capture
  // conflict lines (structured battle + capture hooks own those).
  if (event.type === "logistics" || event.type === "system" || event.type === "conflict") {
    return true;
  }
  if (/battle report/i.test(message)) return true;
  if (/has been broken down for materials/i.test(message)) return true;
  if (dip) {
    // War / truce / lapse changes are owned by onRelationChange.
    if (dip.kind === "war" || dip.kind === "truce" || dip.kind === "neutral") return true;
    // Routine trade traffic and border incidents.
    if (
      dip.kind === "dispatch" ||
      dip.kind === "exchange" ||
      dip.kind === "return" ||
      dip.kind === "refused" ||
      dip.kind === "border"
    ) {
      return true;
    }
    // Only accord / rivalry remain for noteEvent to chronicle.
    if (dip.kind !== "accord" && dip.kind !== "rivalry") return true;
  }
  // Crisis spawn/defeat lines logged by the crisis module would duplicate
  // onCrisisSpawned / onCrisisDefeated entries.
  if (
    event.type === "crisis" &&
    (/emerged from the dark/i.test(message) ||
      /has been broken/i.test(message) ||
      /crisis is broken/i.test(message) ||
      /erupts from/i.test(message))
  ) {
    return true;
  }
  return false;
}

function noteEventHeadline(
  sim: Simulation,
  event: SimEvent,
  message: string,
): string {
  switch (event.type) {
    case "diplomacy": {
      const accord = message.match(/^(.+?) and (.+?) opened a trade accord/);
      if (accord) return `Trade accord: ${accord[1]} and ${accord[2]}`;
      const rivalry = message.match(/^(.+?) and (.+?) suspended trade/);
      if (rivalry) return `Trade suspended: ${rivalry[1]} and ${rivalry[2]}`;
      return sentenceHeadline(message);
    }
    case "founding": {
      const dawn = message.match(/^(The Long Dawn begins in [^,]+)/i);
      if (dawn) return dawn[1];
      return sentenceHeadline(message);
    }
    case "colony": {
      const match = message.match(/^(.+?) established a settlement in (.+?)\./);
      if (match) return `${match[1]} settles ${match[2]}`;
      return sentenceHeadline(message);
    }
    case "research": {
      const match = message.match(/^(.+?) completed\b/);
      if (match) return `Breakthrough: ${match[1]}`;
      return sentenceHeadline(message);
    }
    case "god": {
      const nova = message.match(/^(.+?) went supernova/);
      if (nova) return `${nova[1]} goes supernova`;
      const reservoir = message.match(/^Deep reservoirs awaken beneath (.+?)\./);
      if (reservoir) return `Deep reservoirs awaken beneath ${reservoir[1]}`;
      if (/blessed with deep mineral seams/.test(message)) {
        const name = starNameById(sim, event.starId) ?? "A world";
        return `${name} is blessed with bounty`;
      }
      return sentenceHeadline(message);
    }
    default:
      return sentenceHeadline(message);
  }
}

export function noteEvent(sim: Simulation, event: SimEvent): void {
  if (!sim || !event) return;
  ensureStoryState(sim);
  const message = cleanText(event.message);
  if (!message) return;
  if (skipInNoteEvent(event, message)) return;

  let importance: number;
  let kind: string = event.type;
  let factionIds: number[] = [];
  const starId = typeof event.starId === "string" && event.starId ? event.starId : undefined;

  if (event.type === "diplomacy") {
    const dip = event.diplomacy;
    if (!dip) return;
    factionIds = numberList(dip.factions);
    importance = 5; // accord / rivalry
  } else if (event.type === "founding") {
    importance = 8; // The Long Dawn (seed founding)
    factionIds = ownerFactionsAtStar(sim, starId);
  } else if (event.type === "colony") {
    importance = 4;
    factionIds = ownerFactionsAtStar(sim, starId);
  } else if (event.type === "research") {
    if (/research initiated/i.test(message) || /initiated\./i.test(message)) return;
    if (/\bcompleted\b/i.test(message)) {
      importance = 5;
    } else {
      importance = 4;
    }
    factionIds = ownerFactionsAtStar(sim, starId);
  } else if (event.type === "god") {
    importance = 7;
    factionIds = ownerFactionsAtStar(sim, starId);
  } else if (event.type === "leader") {
    importance = /died|dead|death|obituar|assassinat|murder|killed|slain|overthrow|abdicat|succession/i.test(
      message,
    )
      ? 8
      : 7;
    factionIds = numberList([
      ...ownerFactionsAtStar(sim, starId),
      ...factionsMentioned(sim, message),
    ]);
  } else if (event.type === "event") {
    if (/answers the Silence|Silence answered|is transformed/i.test(message)) {
      importance = 10;
    } else if (/was assassinated by agents/i.test(message)) {
      importance = 8;
    } else if (
      /Saboteurs strike|coup attempt|Secrets stolen|botched an attempt|wasting fever sweeps|succession crisis grips|boom in .*workshops blaze|War fervour sweeps|golden age dawns/i.test(
        message,
      )
    ) {
      importance = 7;
    } else if (/extinction|endgame|myth|the silence/i.test(message)) {
      importance = 7;
    } else {
      importance = 6;
    }
    factionIds = numberList([
      ...ownerFactionsAtStar(sim, starId),
      ...factionsMentioned(sim, message),
    ]);
  } else if (event.type === "crisis") {
    if (
      /enters the Age/i.test(message) ||
      /Strange gravitic readings|Rim worlds fall silent|is coming/i.test(message)
    ) {
      importance = 9;
    } else if (
      /broken|endures/i.test(message) ||
      /crisis|extinction|endgame|tide|awaken/i.test(message)
    ) {
      importance = 10;
    } else {
      importance = 9;
    }
    factionIds = numberList([
      ...ownerFactionsAtStar(sim, starId),
      ...factionsMentioned(sim, message),
    ]);
  } else {
    return;
  }

  if (importance < 4) return;
  const headline = noteEventHeadline(sim, event, message);
  addAlmanac(sim, {
    id: event.id,
    year: event.year,
    kind,
    headline,
    text: message,
    factionIds,
    ...(starId ? { starId } : {}),
    importance,
  });
}

export function onOrbitalBattle(
  sim: Simulation,
  star: Star,
  info: OrbitalBattleSummary,
): void {
  if (!sim || !star || !info) return;
  ensureStoryState(sim);
  const outcome = info.outcome;
  const decisive = outcome !== "ongoing";
  const attackerHullsLost = Math.round(nonNegative(info.attackerHullsLost));
  const defenderHullsLost = Math.round(nonNegative(info.defenderHullsLost));
  // Defensive: a zero-loss, zero-damage, indecisive fight is not a battle.
  if (
    !decisive &&
    attackerHullsLost + defenderHullsLost < 1 &&
    nonNegative(info.orbitalDamage) < 1e-9
  )
    return;

  const attackerId = info.attackerId;
  const defenderId = info.defenderId;
  const war = activeWarForPair(sim, attackerId, defenderId);

  let priorAtStar = 0;
  for (const battle of sim.battles) {
    if (battle.kind !== "orbital" || battle.starId !== star.id) continue;
    if (war && battle.year < war.startYear - 1e-9) continue;
    priorAtStar++;
  }
  const ordinal = priorAtStar + 1;
  const name =
    ordinal <= 1
      ? `Battle of ${star.name}`
      : `${ordinalWord(ordinal)} Battle of ${star.name}`;

  const commander = commanderFor(sim, outcome === "defender" ? defenderId : attackerId);
  const salvage = round2(info.salvage);
  const battle: Omit<BattleRecord, "id"> = {
    name,
    year: sim.year,
    starId: star.id,
    attackerId,
    defenderId,
    kind: "orbital",
    hullsLostAttacker: attackerHullsLost,
    hullsLostDefender: defenderHullsLost,
    troopsLostAttacker: 0,
    troopsLostDefender: 0,
    civilians: 0,
    salvage,
    outcome,
  };
  if (commander) battle.commander = commander;
  addBattle(sim, battle);
  if (war) war.battles += 1;

  // The defenders held: the attacking fleet was broken and the system stood.
  const held = outcome === "defender";
  if (held) {
    const honors = Array.isArray(star.fleetHonors) ? star.fleetHonors.slice() : [];
    const honor = `Held at ${star.name}`;
    if (!honors.includes(honor)) honors.push(honor);
    if (honors.length > 4) honors.splice(0, honors.length - 4);
    star.fleetHonors = honors;
    const veterancy = Number.isFinite(star.fleetVeterancy) ? star.fleetVeterancy! : 0;
    star.fleetVeterancy = Math.min(100, Math.max(0, veterancy) + 1);
  }

  if (decisive) {
    const attacker = factionName(sim, attackerId);
    const defender = factionName(sim, defenderId);
    const headline =
      outcome === "attacker"
        ? `Battle of ${star.name}: ${defender} fleet scattered`
        : `Battle of ${star.name}: ${attacker} fleet broken`;
    const text = `${attacker} attacked ${star.name}. Hulls lost: ${attackerHullsLost} attacker, ${defenderHullsLost} defender.${held ? " The defenders held the system." : ""} Salvage: ${salvage} kt.`;
    addAlmanac(sim, {
      year: sim.year,
      kind: "conflict",
      headline,
      text,
      factionIds: [attackerId, defenderId],
      starId: star.id,
      importance: 6,
    });
  }
}

export function onCapture(
  sim: Simulation,
  star: Star,
  formerOwnerId: number,
  capturerId: number,
  info: CaptureSummary,
): void {
  if (!sim || !star || !info) return;
  ensureStoryState(sim);
  const invaderLoss = round2(info.invaderLoss);
  const defenderLoss = round2(info.defenderLoss);
  const collateral = round2(info.collateral);
  const salvageMetal = round2(info.salvageMetal);
  const siegeYears = round1(info.siegeYears);

  const commander = commanderFor(sim, capturerId);
  const battle: Omit<BattleRecord, "id"> = {
    name: `Fall of ${star.name}`,
    year: sim.year,
    starId: star.id,
    attackerId: capturerId,
    defenderId: formerOwnerId,
    kind: "capture",
    hullsLostAttacker: 0,
    hullsLostDefender: 0,
    troopsLostAttacker: invaderLoss,
    troopsLostDefender: defenderLoss,
    civilians: collateral,
    salvage: salvageMetal,
    outcome: "attacker",
  };
  if (commander) battle.commander = commander;
  addBattle(sim, battle);

  const war = activeWarForPair(sim, capturerId, formerOwnerId);
  if (war) {
    // Only the war's original attacker scores captures; a defender recapturing
    // its own world still shifts the aim-progress share back.
    if (capturerId === war.attackerId) war.captures += 1;
    updateAimProgress(sim, war);
  }

  // The defending fleet dies with the system: its honors and veterancy go too.
  star.fleetHonors = [];
  star.fleetVeterancy = 0;

  const capturer = factionName(sim, capturerId);
  const formerOwner = factionName(sim, formerOwnerId);
  addAlmanac(sim, {
    year: sim.year,
    kind: "capture",
    headline: `${capturer} captures ${star.name}`,
    text: `${capturer} captured ${star.name} from ${formerOwner} after a siege of ${siegeYears} years. Losses: invader ${invaderLoss} troops, defender ${defenderLoss} troops, ${collateral} civilians; salvage ${salvageMetal} kt.`,
    factionIds: [capturerId, formerOwnerId],
    starId: star.id,
    importance: 8,
  });
}

/** Pick the declaring side from the declaration message, falling back to relation order. */
function detectAggressor(sim: Simulation, relation: FactionRelation): [number, number] {
  const first = relation.factions[0];
  const second = relation.factions[1];
  const message = relation.lastChange?.message ?? "";
  if (typeof message === "string" && message) {
    // Standing military order arrival: "<ship> arrived at <target> under a
    // standing military order, opening hostilities between <A> and <B>."
    // A (the ship's owner) is the attacker, B (target owner) the defender.
    const standing = message.match(
      /opening hostilities between (.+?) and (.+?)\.?$/,
    );
    if (standing) {
      const attackerName = standing[1].trim();
      for (const [candidate, other] of [
        [first, second],
        [second, first],
      ] as const) {
        if (sim.factions?.[candidate]?.name === attackerName) {
          return [candidate, other];
        }
      }
    }
    for (const [candidate, other] of [
      [first, second],
      [second, first],
    ] as const) {
      const name = sim.factions?.[candidate]?.name;
      if (!name) continue;
      if (
        message.startsWith(`${name} declared war`) ||
        message.startsWith(`${name} declares war`) ||
        message.startsWith(`${name} renewed war`) ||
        message.startsWith(`${name} renews war`) ||
        message.startsWith(`${name} opened hostilities`) ||
        message.startsWith(`${name} falls upon`) ||
        message.startsWith(`${name} acknowledges no treaty and falls upon`)
      ) {
        return [candidate, other];
      }
    }
  }
  return [first, second];
}

function warNameSeed(
  sim: Simulation,
  relation: FactionRelation,
  attackerId: number,
  defenderId: number,
): string {
  const incidentId =
    relation.lastChange?.starId ??
    relation.lastIncident?.starId ??
    relation.ports?.[0];
  const incident = incidentId
    ? sim.stars?.find((star) => star.id === incidentId)
    : undefined;
  if (incident && incident.name) return incident.name;
  const homeId =
    sim.factions?.[defenderId]?.home ?? sim.factions?.[attackerId]?.home;
  const home = homeId ? sim.stars?.find((star) => star.id === homeId) : undefined;
  if (home) return home.regionName || home.name;
  const fallbackStar =
    sim.stars?.find((star) => star.owner === defenderId && !star.destroyed) ??
    sim.stars?.find((star) => star.owner === attackerId && !star.destroyed);
  if (fallbackStar) return fallbackStar.regionName || fallbackStar.name;
  return "Frontier";
}

function uniqueWarName(sim: Simulation, seed: string): string {
  const taken = new Set(sim.wars.map((war) => war.name));
  const base = `The ${seed} War`;
  if (!taken.has(base)) return base;
  for (let n = 2; n <= 99; n++) {
    const name = `The ${ordinalWord(n)} ${seed} War`;
    if (!taken.has(name)) return name;
  }
  return `The ${seed} War ${Math.round(sim.year)}`;
}

function pickAims(sim: Simulation, relation: FactionRelation, defenderId: number): string[] {
  const aims: string[] = [];
  const incidentId = relation.lastChange?.starId ?? relation.lastIncident?.starId;
  if (incidentId) {
    const incident = sim.stars?.find((star) => star.id === incidentId);
    if (incident && incident.owner === defenderId && !incident.destroyed) {
      aims.push(incident.id);
    }
  }
  for (const star of sim.stars ?? []) {
    if (aims.length >= 3) break;
    if (star.owner === defenderId && !star.destroyed && !aims.includes(star.id)) {
      aims.push(star.id);
    }
  }
  return aims;
}

function closeWarsForPair(sim: Simulation, a: number, b: number): WarRecord[] {
  const closed: WarRecord[] = [];
  for (const war of sim.wars) {
    if (war.endYear !== undefined) continue;
    if (!pairMatches(war, a, b)) continue;
    war.endYear = sim.year;
    closed.push(war);
  }
  if (closed.length) pruneWars(sim);
  return closed;
}

export function onRelationChange(
  sim: Simulation,
  relation: FactionRelation,
  previous: RelationStatus,
  next: RelationStatus,
): void {
  if (!sim || !relation || !Array.isArray(relation.factions)) return;
  ensureStoryState(sim);
  const [firstId, secondId] = relation.factions;

  if (next === "war" && previous !== "war") {
    const [attackerId, defenderId] = detectAggressor(sim, relation);
    const seed = warNameSeed(sim, relation, attackerId, defenderId);
    const name = uniqueWarName(sim, seed);
    const war: WarRecord = {
      id: nextStructuredId(sim.wars),
      name,
      attackerId,
      defenderId,
      startYear: sim.year,
      battles: 0,
      captures: 0,
      aims: pickAims(sim, relation, defenderId),
      aimProgress: 0,
    };
    sim.wars.push(war);

    const attacker = factionName(sim, attackerId);
    const defender = factionName(sim, defenderId);
    const message = relation.lastChange?.message ?? "";
    const renewed = /renew(?:ed|s)? war/i.test(message);
    const headline = renewed
      ? `${attacker} renews war on ${defender}`
      : `${attacker} declares war on ${defender}`;
    const text =
      message || `${attacker} declared war on ${defender} over ${seed}.`;
    const starId =
      relation.lastChange?.starId ?? relation.lastIncident?.starId ?? war.aims[0];
    addAlmanac(sim, {
      year: sim.year,
      kind: "diplomacy",
      headline,
      text,
      factionIds: [attackerId, defenderId],
      ...(starId ? { starId } : {}),
      importance: 8,
    });
    return;
  }

  if (previous === "war" && next !== "war") {
    const closed = closeWarsForPair(sim, firstId, secondId);
    const war = closed[0];
    const first = factionName(sim, firstId);
    const second = factionName(sim, secondId);
    const message = relation.lastChange?.message ?? "";
    const headline =
      next === "truce"
        ? `${first} and ${second} agree armistice`
        : war
          ? `${war.name} ends`
          : `${first} and ${second} end their war`;
    let text = message;
    if (!text) {
      if (war) {
        const years = Math.max(0, Math.round(sim.year - war.startYear));
        text =
          next === "truce"
            ? `${first} and ${second} agreed to an armistice after ${years} years of ${war.name}.`
            : `${first} and ${second} ended ${war.name} after ${years} years.`;
      } else {
        text = `${first} and ${second} ended hostilities.`;
      }
    }
    const starId = relation.lastChange?.starId ?? war?.aims[0];
    addAlmanac(sim, {
      year: sim.year,
      kind: "diplomacy",
      headline,
      text,
      factionIds: [firstId, secondId],
      ...(starId ? { starId } : {}),
      importance: 6,
    });
  }
}

/** Record the first meeting of two non-Hive powers in the Almanac. */
export function onFirstContact(
  sim: Simulation,
  relation: FactionRelation,
): void {
  if (!sim || !relation || !Array.isArray(relation.factions)) return;
  ensureStoryState(sim);
  const [firstId, secondId] = relation.factions;
  const first = factionName(sim, firstId);
  const second = factionName(sim, secondId);
  const message =
    relation.lastChange?.message ?? `${first} and ${second} made first contact.`;
  const starId = relation.lastChange?.starId ?? relation.ports?.[0];
  addAlmanac(sim, {
    year: sim.year,
    kind: "diplomacy",
    headline: `First contact: ${first} and ${second}`,
    text: message,
    factionIds: [firstId, secondId],
    ...(starId ? { starId } : {}),
    importance: 7,
  });
}

export function onFactionFounded(
  sim: Simulation,
  faction: Faction,
  star: Star,
  parent?: Faction,
): void {
  if (!sim || !faction) return;
  ensureStoryState(sim);
  const event = faction.founding?.event;
  // Crisis foundings are recorded by onCrisisSpawned (importance 10).
  if (event?.type === "crisis") return;
  if (sim.crisis && sim.crisis.factionId === faction.id) return;

  const homeStar =
    star && typeof star === "object"
      ? star
      : sim.stars?.find((candidate) => candidate.id === faction.home);
  const starName = homeStar?.name ?? "unknown space";
  const message =
    event?.message ??
    (parent
      ? `${starName} declared independence from the ${parent.name} and founded the ${faction.name}.`
      : `${faction.name} was founded at ${starName}.`);
  let headline: string;
  if (/rose in revolt/i.test(message)) {
    headline = `Revolt in ${starName}: ${faction.name} rises`;
  } else if (/declared independence|granted .* independence/i.test(message)) {
    headline = `${starName} breaks away: ${faction.name} founded`;
  } else {
    headline = `New power rises: ${faction.name}`;
  }
  const factionIds = [faction.id];
  if (parent && parent.id !== faction.id) factionIds.push(parent.id);
  addAlmanac(sim, {
    year: event?.year ?? sim.year,
    kind: "founding",
    headline,
    text: message,
    factionIds,
    ...(homeStar?.id ? { starId: homeStar.id } : {}),
    importance: 8,
  });
}

export function onWorldConsumed(
  sim: Simulation,
  star: Star,
  worldName: string,
): void {
  // Deliberately silent: breaking down barren worlds happens too often to
  // fill the almanac. The tally lives in hallOfFame via barrenOreExtracted
  // and consumed world flags; noteEvent skips the breakdown log line too.
  void sim;
  void star;
  void worldName;
}

export function onCrisisSpawned(
  sim: Simulation,
  faction: Faction,
  kind: string,
): void {
  if (!sim || !faction) return;
  ensureStoryState(sim);
  const homeStar = sim.stars?.find((star) => star.id === faction.home);
  const where = homeStar?.name ?? faction.home ?? "the rim";
  const label =
    typeof kind === "string" && kind.trim() ? kind.trim() : "crisis";
  addAlmanac(sim, {
    year: sim.year,
    kind: "crisis",
    headline: `${faction.name} rises from the dark`,
    text: `${faction.name} has emerged from the dark at ${where}. A new crisis (${label}) now threatens the galaxy.`,
    factionIds: [faction.id],
    ...(faction.home ? { starId: faction.home } : {}),
    importance: 10,
  });
}

export function onCrisisDefeated(sim: Simulation): void {
  if (!sim) return;
  ensureStoryState(sim);
  const factionId = sim.crisis?.factionId;
  const validId =
    typeof factionId === "number" && Number.isFinite(factionId)
      ? factionId
      : undefined;
  const crisisFaction =
    validId !== undefined ? sim.factions?.[validId] : undefined;
  const name = crisisFaction?.name;
  addAlmanac(sim, {
    year: sim.year,
    kind: "crisis",
    headline: "The crisis is broken",
    text: name
      ? `${name} has been defeated. Its last strongholds are silent, and the galaxy endures.`
      : "The crisis has ended. The galaxy endures.",
    factionIds: validId !== undefined ? [validId] : [],
    importance: 10,
  });
}

function compareStories(a: AlmanacEntry, b: AlmanacEntry): number {
  return b.importance - a.importance || b.year - a.year || b.id - a.id;
}

export function topStories(sim: Simulation, limit = 3): AlmanacEntry[] {
  if (!sim || limit <= 0) return [];
  const all = sim.almanac ?? [];
  const cutoff = sim.year - STORY_WINDOW_YEARS;
  let pool = all.filter(
    (entry) => entry.year >= cutoff - 1e-9 && entry.year <= sim.year + 1e-6,
  );
  if (!pool.length) pool = all.slice();
  return pool.sort(compareStories).slice(0, Math.max(0, Math.floor(limit)));
}

export function factionTimeline(
  sim: Simulation,
  factionId: number,
  limit = 40,
): AlmanacEntry[] {
  if (!sim || limit <= 0) return [];
  return (sim.almanac ?? [])
    .filter((entry) => Array.isArray(entry.factionIds) && entry.factionIds.includes(factionId))
    .sort((a, b) => b.year - a.year || b.id - a.id)
    .slice(0, Math.max(0, Math.floor(limit)));
}

export function powerRankings(sim: Simulation): PowerRanking[] {
  if (!sim) return [];
  const stars = sim.stars ?? [];
  const ships = sim.ships ?? [];
  const battles = sim.battles ?? [];
  const wars = sim.wars ?? [];
  const factions = sim.factions ?? [];

  const records = new Map<
    number,
    { systems: number; troops: number; warships: number }
  >();
  const recordFor = (id: number) => {
    let record = records.get(id);
    if (!record) {
      record = { systems: 0, troops: 0, warships: 0 };
      records.set(id, record);
    }
    return record;
  };

  for (const star of stars) {
    if (Number.isInteger(star.owner) && star.owner >= 0) {
      const record = recordFor(star.owner);
      if (!star.destroyed) {
        record.systems += 1;
        record.warships += nonNegative(star.warships);
      }
      record.troops += nonNegative(star.troops);
    }
    if (star.invasion && Number.isFinite(star.invasion.troops)) {
      const invaderId = star.invasion.factionId;
      if (Number.isInteger(invaderId) && invaderId >= 0) {
        recordFor(invaderId).troops += nonNegative(star.invasion.troops);
      }
    }
  }

  const shipOwners = new Set<number>();
  for (const ship of ships) {
    if (!Number.isInteger(ship.owner) || ship.owner < 0) continue;
    shipOwners.add(ship.owner);
    const record = recordFor(ship.owner);
    if (ship.kind === "warship") record.warships += 1;
    if (ship.troops !== undefined) record.troops += nonNegative(ship.troops);
  }

  const wins = new Map<number, number>();
  const addWin = (id: number) => {
    if (!Number.isInteger(id) || id < 0) return;
    wins.set(id, (wins.get(id) ?? 0) + 1);
  };
  for (const battle of battles) {
    if (battle.outcome === "attacker") addWin(battle.attackerId);
    else if (battle.outcome === "defender") addWin(battle.defenderId);
  }

  const activeWars = new Map<number, number>();
  for (const war of wars) {
    if (war.endYear !== undefined) continue;
    for (const id of [war.attackerId, war.defenderId]) {
      if (!Number.isInteger(id) || id < 0) continue;
      activeWars.set(id, (activeWars.get(id) ?? 0) + 1);
    }
  }

  const rankings: PowerRanking[] = [];
  for (const faction of factions) {
    if (!faction) continue;
    const id = faction.id;
    const record = records.get(id) ?? { systems: 0, troops: 0, warships: 0 };
    const systems = record.systems;
    const troops = round2(record.troops);
    const warships = round2(record.warships);
    const battlesWon = wins.get(id) ?? 0;
    const alive =
      systems > 0 || troops > 0 || warships > 0 || shipOwners.has(id);
    if (!alive) continue;
    const score =
      Math.round(
        (systems * 3 + troops * 2 + warships * 1.5 + battlesWon * 2) * 100,
      ) / 100;
    rankings.push({
      factionId: id,
      score,
      systems,
      troops,
      warships,
      battlesWon,
      wars: activeWars.get(id) ?? 0,
    });
  }
  rankings.sort((a, b) => b.score - a.score || a.factionId - b.factionId);
  return rankings;
}

function battleSeverity(battle: BattleRecord): number {
  return (
    nonNegative(battle.hullsLostAttacker) +
    nonNegative(battle.hullsLostDefender) +
    nonNegative(battle.troopsLostAttacker) +
    nonNegative(battle.troopsLostDefender) +
    nonNegative(battle.civilians)
  );
}

function fmtNumber(value: number): string {
  const rounded = Math.round(nonNegative(value) * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function hallOfFame(sim: Simulation): HallEntry[] {
  if (!sim) return [];
  const entries: HallEntry[] = [];
  const stars = sim.stars ?? [];
  const factions = sim.factions ?? [];

  // Largest empire (by currently owned, undestroyed systems).
  const systemsByFaction = new Map<number, number>();
  for (const star of stars) {
    if (star.owner >= 0 && !star.destroyed) {
      systemsByFaction.set(star.owner, (systemsByFaction.get(star.owner) ?? 0) + 1);
    }
  }
  let largestId = -1;
  let largestSystems = 0;
  for (const faction of factions) {
    if (!faction) continue;
    const count = systemsByFaction.get(faction.id) ?? 0;
    if (count > largestSystems) {
      largestSystems = count;
      largestId = faction.id;
    }
  }
  if (largestSystems > 0 && largestId >= 0) {
    entries.push({
      label: "Largest empire",
      holder: factionName(sim, largestId),
      value: `${largestSystems} ${largestSystems === 1 ? "system" : "systems"}`,
    });
  }

  // Most battle honours (battles won, including captures as attacker wins).
  const wins = new Map<number, number>();
  for (const battle of sim.battles ?? []) {
    if (battle.outcome === "attacker" && Number.isInteger(battle.attackerId)) {
      wins.set(battle.attackerId, (wins.get(battle.attackerId) ?? 0) + 1);
    } else if (battle.outcome === "defender" && Number.isInteger(battle.defenderId)) {
      wins.set(battle.defenderId, (wins.get(battle.defenderId) ?? 0) + 1);
    }
  }
  let honouredId = -1;
  let honouredWins = 0;
  for (const faction of factions) {
    if (!faction) continue;
    const count = wins.get(faction.id) ?? 0;
    if (count > honouredWins) {
      honouredWins = count;
      honouredId = faction.id;
    }
  }
  if (honouredId >= 0 && honouredWins > 0) {
    entries.push({
      label: "Most battle honours",
      holder: factionName(sim, honouredId),
      value: `${honouredWins} ${honouredWins === 1 ? "victory" : "victories"}`,
    });
  }

  // Deadliest battle (hulls + troops + civilians).
  const battles = sim.battles ?? [];
  if (battles.length) {
    let deadliest = battles[0];
    let deadliestScore = battleSeverity(deadliest);
    for (let i = 1; i < battles.length; i++) {
      const battle = battles[i];
      const score = battleSeverity(battle);
      if (
        score > deadliestScore ||
        (score === deadliestScore &&
          (battle.year > deadliest.year ||
            (battle.year === deadliest.year && battle.id > deadliest.id)))
      ) {
        deadliest = battle;
        deadliestScore = score;
      }
    }
    const parts: string[] = [];
    if (deadliest.hullsLostAttacker + deadliest.hullsLostDefender > 0) {
      parts.push(
        `${fmtNumber(deadliest.hullsLostAttacker + deadliest.hullsLostDefender)} hulls`,
      );
    }
    if (deadliest.troopsLostAttacker + deadliest.troopsLostDefender > 0) {
      parts.push(
        `${fmtNumber(deadliest.troopsLostAttacker + deadliest.troopsLostDefender)} troops`,
      );
    }
    if (deadliest.civilians > 0) {
      parts.push(`${fmtNumber(deadliest.civilians)} civilians`);
    }
    entries.push({
      label: "Deadliest battle",
      holder: deadliest.name,
      value: parts.length ? parts.join(", ") : "0 lost",
      year: deadliest.year,
    });
  }

  // Oldest serving ruler (oldest living ruler of a living faction).
  const livingFactions = new Set<number>();
  for (const star of stars) {
    if (!star.destroyed && star.owner >= 0) livingFactions.add(star.owner);
  }
  const rulers = (sim.leaders ?? []).filter(
    (leader) =>
      leader &&
      leader.alive &&
      leader.role === "ruler" &&
      Number.isFinite(leader.age) &&
      livingFactions.has(leader.factionId),
  );
  if (rulers.length) {
    let oldest = rulers[0];
    for (const leader of rulers.slice(1)) {
      if (
        leader.age > oldest.age ||
        (leader.age === oldest.age && leader.id < oldest.id)
      ) {
        oldest = leader;
      }
    }
    const faction = sim.factions?.[oldest.factionId]?.name;
    entries.push({
      label: "Oldest serving ruler",
      holder: faction ? `${oldest.name} (${faction})` : oldest.name,
      value: `${Math.round(oldest.age)} years old`,
    });
  }

  // Worlds broken down across the galaxy.
  let consumedWorlds = 0;
  for (const star of stars) {
    for (const world of star.worlds ?? []) {
      if (world && world.consumed === true) consumedWorlds++;
    }
  }
  const ore = nonNegative(sim.barrenOreExtracted);
  if (consumedWorlds > 0 || ore > 0) {
    entries.push({
      label: "Worlds broken down",
      holder: "Known galaxy",
      value: `${consumedWorlds} ${consumedWorlds === 1 ? "world" : "worlds"}, ${fmtNumber(ore)} kt ore`,
    });
  }

  // Wars fought across recorded history.
  const totalWars = (sim.wars ?? []).length;
  if (totalWars > 0) {
    entries.push({
      label: "Wars fought",
      holder: "Known galaxy",
      value: `${totalWars} ${totalWars === 1 ? "war" : "wars"}`,
    });
  }

  return entries;
}

export function battleReports(sim: Simulation, limit = 40): BattleRecord[] {
  if (!sim || limit <= 0) return [];
  return [...(sim.battles ?? [])]
    .sort((a, b) => b.year - a.year || b.id - a.id)
    .slice(0, Math.max(0, Math.floor(limit)));
}

export function warsList(sim: Simulation): WarRecord[] {
  if (!sim) return [];
  const all = sim.wars ?? [];
  const active = all
    .filter((war) => war.endYear === undefined)
    .sort((a, b) => b.startYear - a.startYear || b.id - a.id);
  const ended = all
    .filter((war) => war.endYear !== undefined)
    .sort(
      (a, b) =>
        b.endYear! - a.endYear! ||
        b.startYear - a.startYear ||
        b.id - a.id,
    );
  return [...active, ...ended].slice(0, WARLIST_CAP);
}

export function warForRelation(
  sim: Simulation,
  relation: FactionRelation,
): WarRecord | undefined {
  if (!sim || !relation || !Array.isArray(relation.factions)) return undefined;
  const [first, second] = relation.factions;
  return activeWarForPair(sim, first, second);
}

export function storiesForMap(sim: Simulation): AlmanacEntry[] {
  if (!sim) return [];
  const cutoff = sim.year - MAP_WINDOW_YEARS;
  const pool = (sim.almanac ?? []).filter(
    (entry) =>
      typeof entry.starId === "string" &&
      entry.starId.length > 0 &&
      entry.importance >= 6 &&
      entry.year >= cutoff - 1e-9 &&
      entry.year <= sim.year + 1e-6,
  );
  pool.sort(compareStories);
  const result: AlmanacEntry[] = [];
  const seenStars = new Set<string>();
  for (const entry of pool) {
    if (result.length >= MAP_STORY_LIMIT) break;
    if (!entry.starId || seenStars.has(entry.starId)) continue;
    seenStars.add(entry.starId);
    result.push(entry);
  }
  return result;
}

export function fleetNameFor(sim: Simulation, star: Star): string {
  if (!star || typeof star.name !== "string" || !star.name) return "Unnamed Fleet";
  const owner = Number.isFinite(star.owner) ? Math.floor(star.owner) : -1;
  const faction = owner >= 0 ? sim?.factions?.[owner] : undefined;
  if (faction && faction.home === star.id) return `${star.name} 1st Fleet`;
  const id = typeof star.id === "string" ? star.id : "";
  const seed = Number.isFinite(sim?.seed) ? sim.seed : 0;
  const parts: number[] = [owner, id.length];
  for (let i = 0; i < id.length; i++) parts.push(id.charCodeAt(i));
  const index = hashInt(seed, FLEET_EPITHETS.length, ...parts);
  return `${star.name} ${FLEET_EPITHETS[index]}`;
}
