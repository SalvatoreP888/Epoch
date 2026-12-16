import type { CSSProperties } from "react";
import type { Simulation } from "../sim";
import type {
  DoctrineId,
  IdentityModifiers,
} from "../simApi";
import {
  CIVICS,
  DOCTRINES,
  ORIGINS,
  TECH_LEANINGS,
  TRAITS,
  type CivicDef,
  type DoctrineInfo,
  type IdentityEffect,
  type OriginDef,
  type TechDef,
  type TraitDef,
} from "../identity";
import * as identityPools from "../identity";

export const wholeFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});
export const scoreFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});

export function factionName(sim: Simulation, id: number): string {
  return sim.factions?.[id]?.name ?? `Faction ${id}`;
}

export function factionColor(sim: Simulation, id: number): string {
  return sim.factions?.[id]?.color ?? "#7fd4e8";
}

export function starName(sim: Simulation, starId: string): string {
  return sim.stars.find((star) => star.id === starId)?.name ?? starId;
}

export const KIND_LABELS: Record<string, string> = {
  conflict: "Battle",
  capture: "Capture",
  diplomacy: "Diplomacy",
  founding: "Founding",
  colony: "Colony",
  research: "Discovery",
  god: "Intervention",
  leader: "Leader",
  event: "Event",
  crisis: "Crisis",
};

export function storyKindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

export const BATTLE_KIND_LABELS: Record<string, string> = {
  orbital: "Orbital battle",
  siege: "Siege",
  capture: "Capture",
  landing: "Landing",
  crisis: "Crisis",
};

export const OUTCOME_LABELS: Record<string, string> = {
  attacker: "Attacker won",
  defender: "Defender held",
  ongoing: "Ongoing",
};

export const SITE_KIND_LABELS: Record<string, string> = {
  anomaly: "Anomaly",
  dig: "Archaeology dig",
  myth: "The Silence",
};

const MOD_LABELS: Record<keyof IdentityModifiers, string> = {
  mineOutput: "Mines",
  farmOutput: "Farms",
  growth: "Population growth",
  shipStrength: "Fleet power",
  garrisonCap: "Garrisons",
  expansion: "Colonisation",
  aggression: "Aggression",
  fortBuild: "Fortifications",
  fleetCap: "Fleet size",
};

const MOD_ORDER: readonly (keyof IdentityModifiers)[] = [
  "mineOutput",
  "farmOutput",
  "expansion",
  "growth",
  "shipStrength",
  "garrisonCap",
  "fleetCap",
  "fortBuild",
  "aggression",
];

export interface ModifierChip {
  key: string;
  label: string;
  value: number;
  /** Signed percentage change, e.g. "+23%" or "−8%". */
  change: string;
  up: boolean;
}

function signedChange(factor: number): string {
  const rounded = Math.round(Math.abs(factor - 1) * 100);
  return `${factor >= 1 ? "+" : "−"}${rounded}%`;
}

/** Plain-word chips for every modifier deviating from neutral (1) by more than 2%. */
export function modifierChips(mods: IdentityModifiers): ModifierChip[] {
  const chips: ModifierChip[] = [];
  for (const key of MOD_ORDER) {
    const value = mods?.[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (Math.abs(value - 1) <= 0.02) continue;
    const change = signedChange(value);
    chips.push({
      key,
      label: MOD_LABELS[key],
      value,
      change,
      up: value > 1,
    });
  }
  return chips;
}

/** Plain-word effect summary for a civic/trait/tech definition. */
export function effectChips(effects: IdentityEffect | undefined): string[] {
  if (!effects) return [];
  const chips: string[] = [];
  for (const key of MOD_ORDER) {
    const value = effects[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (Math.abs(value - 1) <= 0.005) continue;
    chips.push(`${MOD_LABELS[key]} ${signedChange(value)}`);
  }
  return chips;
}

export function lookupDoctrine(id: DoctrineId): DoctrineInfo | undefined {
  return (DOCTRINES as Record<string, DoctrineInfo | undefined>)[id];
}

/**
 * Find an origin's blurb from the alien pool, the human-descended pool
 * (imported defensively in case an older build lacks it), or the special
 * Terran / crisis origins.
 */
export function lookupOrigin(id: string, name: string): OriginDef | undefined {
  const humanPool =
    (identityPools as { HUMAN_ORIGINS?: readonly OriginDef[] }).HUMAN_ORIGINS ??
    [];
  const pools: readonly (readonly OriginDef[])[] = [ORIGINS, humanPool];
  for (const pool of pools) {
    const found = pool.find(
      (origin) => origin.name === name || origin.id === id,
    );
    if (found) return found;
  }
  return undefined;
}

export function originBlurb(id: string, name: string): string {
  const found = lookupOrigin(id, name);
  if (found) return found.blurb;
  if (name === "The Long Dawn") {
    return "Humanity's first voyage beyond Sol — a mercantile frontier people.";
  }
  if (name === "Beyond the Rim") {
    return "An ancient hunger from beyond the rim. It does not negotiate.";
  }
  return "";
}

const CIVIC_BY_NAME = new Map<string, CivicDef>(
  CIVICS.map((civic) => [civic.name, civic]),
);
const TRAIT_BY_NAME = new Map<string, TraitDef>(
  TRAITS.map((trait) => [trait.name, trait]),
);
const TECH_BY_NAME = new Map<string, TechDef>(
  TECH_LEANINGS.map((tech) => [tech.name, tech]),
);

export interface PoolEntry {
  name: string;
  blurb?: string;
  effects?: string[];
}

export function civicEntry(name: string): PoolEntry {
  const found = CIVIC_BY_NAME.get(name);
  return found
    ? { name, blurb: found.blurb, effects: effectChips(found.effects) }
    : { name };
}

export function traitEntry(name: string): PoolEntry {
  const found = TRAIT_BY_NAME.get(name);
  return found
    ? { name, blurb: found.blurb, effects: effectChips(found.effects) }
    : { name };
}

export function techEntry(name: string): PoolEntry {
  const found = TECH_BY_NAME.get(name);
  return found
    ? { name, blurb: found.blurb, effects: effectChips(found.effects) }
    : { name };
}

/** A slim labelled progress bar used by the Almanac and War Board. */
export function Meter({
  value,
  max = 100,
  tone = "neutral",
  label,
}: {
  value: number;
  max?: number;
  tone?: "neutral" | "calm" | "warn" | "danger" | "gold";
  label: string;
}) {
  const safeMax = max > 0 ? max : 1;
  const clamped = Math.min(safeMax, Math.max(0, value));
  const pct = Math.round((clamped / safeMax) * 100);
  return (
    <div
      className="obs-meter"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Math.round(clamped)}
      aria-label={label}
    >
      <i
        data-tone={tone}
        style={{ "--fill": `${pct}%` } as CSSProperties}
      />
    </div>
  );
}
