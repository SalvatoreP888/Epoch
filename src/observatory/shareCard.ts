import type { BattleRecord } from "../simApi";
import type { Simulation } from "../sim";
import { hashUnit } from "../simApi";
import { crisisOf, eraOf } from "../crisis";
import { powerRankings, topStories, warsList } from "../story";
import { formatTonnes, formatTroopsDisplay } from "../persistence";
import { BATTLE_KIND_LABELS, OUTCOME_LABELS } from "./almanacShared";

const CARD_WIDTH = 1200;
const CARD_HEIGHT = 675;
const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = '"Segoe UI", system-ui, -apple-system, Arial, sans-serif';

const KIND_LABELS: Record<string, string> = {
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

const KIND_ACCENTS: Record<string, string> = {
  crisis: "#ff5a3c",
  capture: "#ff7a5c",
  conflict: "#ff5a3c",
  leader: "#e5c697",
  diplomacy: "#e5c697",
  founding: "#e5c697",
  event: "#b7a2f5",
  god: "#b7a2f5",
  research: "#7fd4e8",
  colony: "#7fd4e8",
};

function whole(n: number): string {
  return Math.round(Number.isFinite(n) ? n : 0).toLocaleString("en-US");
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draw text with manual letter-spacing (works in every canvas build). */
function drawTracked(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacing: number,
  weight: number,
  size: number,
  family: string,
  color: string,
  align: "left" | "right" | "center" = "left",
): void {
  ctx.save();
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const chars = Array.from(text);
  const widths = chars.map((char) => ctx.measureText(char).width);
  let total = widths.reduce((sum, width) => sum + width, 0);
  total += spacing * Math.max(0, chars.length - 1);
  let cursor =
    align === "right" ? x - total : align === "center" ? x - total / 2 : x;
  chars.forEach((char, index) => {
    ctx.fillText(char, cursor, y);
    cursor += widths[index] + spacing;
  });
  ctx.restore();
}

function fitLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let cut = clean.length;
  while (cut > 1 && ctx.measureText(`${clean.slice(0, cut).trimEnd()}…`).width > maxWidth) {
    cut -= 1;
  }
  return `${clean.slice(0, cut).trimEnd()}…`;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  raw: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = (raw ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length || maxLines <= 0) return [];
  const lines: string[] = [];
  let index = 0;
  while (index < words.length && lines.length < maxLines) {
    if (lines.length === maxLines - 1) {
      // Last allowed line: fit as much as possible, then truncate with ellipsis.
      let line = "";
      while (index < words.length) {
        const test = line ? `${line} ${words[index]}` : words[index];
        if (ctx.measureText(`${test}…`).width <= maxWidth) {
          line = test;
          index += 1;
        } else break;
      }
      if (!line) {
        const word = words[index];
        let cut = word.length;
        while (cut > 1 && ctx.measureText(`${word.slice(0, cut)}…`).width > maxWidth) {
          cut -= 1;
        }
        line = word.slice(0, cut);
        index += 1;
      }
      lines.push(index < words.length ? `${line}…` : line);
      return lines;
    }
    let line = "";
    while (index < words.length) {
      const word = words[index];
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth) {
        line = test;
        index += 1;
        continue;
      }
      if (!line) {
        let cut = word.length;
        while (cut > 1 && ctx.measureText(`${word.slice(0, cut)}…`).width > maxWidth) {
          cut -= 1;
        }
        lines.push(`${word.slice(0, cut)}…`);
        words[index] = word.slice(cut);
        line = "";
        break;
      }
      break;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function paintBackdrop(
  ctx: CanvasRenderingContext2D,
  sim: Simulation,
  width: number,
  height: number,
): void {
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "#05080d");
  bg.addColorStop(0.55, "#0a1420");
  bg.addColorStop(1, "#07101c");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const cool = ctx.createRadialGradient(
    width * 0.82,
    height * 0.06,
    0,
    width * 0.82,
    height * 0.06,
    width * 0.62,
  );
  cool.addColorStop(0, "rgba(127, 212, 232, 0.16)");
  cool.addColorStop(0.45, "rgba(127, 212, 232, 0.045)");
  cool.addColorStop(1, "rgba(127, 212, 232, 0)");
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, width, height);

  const warm = ctx.createRadialGradient(
    width * 0.06,
    height * 0.96,
    0,
    width * 0.06,
    height * 0.96,
    width * 0.52,
  );
  warm.addColorStop(0, "rgba(229, 198, 151, 0.1)");
  warm.addColorStop(1, "rgba(229, 198, 151, 0)");
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, width, height);

  // Deterministic starfield so every card for a galaxy shares its sky.
  const seed = Number.isFinite(sim.seed) ? sim.seed : 7;
  for (let i = 0; i < 150; i += 1) {
    const x = hashUnit(seed, 101, i) * width;
    const y = hashUnit(seed, 102, i) * height;
    const big = i % 19 === 0;
    const radius = big
      ? 1.5 + hashUnit(seed, 103, i) * 1.1
      : 0.4 + hashUnit(seed, 103, i) * 0.85;
    const alpha = big ? 0.7 : 0.16 + hashUnit(seed, 104, i) * 0.36;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = i % 5 === 0 ? "#e5c697" : "#cfe7f5";
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    if (big) {
      ctx.globalAlpha = alpha * 0.16;
      ctx.beginPath();
      ctx.arc(x, y, radius * 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  ctx.strokeStyle = "rgba(148, 180, 220, 0.14)";
  ctx.lineWidth = 1;
  roundRect(ctx, 22, 22, width - 44, height - 44, 22);
  ctx.stroke();
}

function paintWordmark(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.strokeStyle = "#7fd4e8";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(64, 66, 15, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(64, 66, 26, 8, -0.33, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#e5c697";
  ctx.beginPath();
  ctx.arc(64, 66, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  drawTracked(ctx, "EPOCH", 102, 75, 5, 700, 30, SANS, "#e9eef5");
  drawTracked(ctx, "GALAXY OBSERVER", 104, 98, 3.2, 600, 10.5, SANS, "#93a1b5");
}

function paintDivider(
  ctx: CanvasRenderingContext2D,
  y: number,
  x0 = 80,
  x1 = 1120,
): void {
  ctx.save();
  ctx.strokeStyle = "rgba(148, 180, 220, 0.16)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.restore();
}

function drawDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
): void {
  ctx.save();
  ctx.fillStyle = "#7fd4e8";
  try {
    ctx.fillStyle = color;
  } catch {
    /* keep fallback color */
  }
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintStatCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
): void {
  roundRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = "rgba(13, 20, 29, 0.74)";
  ctx.fill();
  ctx.strokeStyle = "rgba(148, 180, 220, 0.17)";
  ctx.lineWidth = 1;
  ctx.stroke();
  drawTracked(ctx, label, x + 20, y + 27, 1.8, 600, 9.5, SANS, "#93a1b5");
}

function battleSideLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  maxWidth: number,
  align: "left" | "right",
  factionName: string,
  color: string,
): void {
  ctx.save();
  ctx.font = `500 25px ${SERIF}`;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const fitted = fitLine(ctx, factionName, maxWidth - 22);
  const width = ctx.measureText(fitted).width;
  ctx.textAlign = align;
  ctx.fillStyle = "#e9eef5";
  ctx.fillText(fitted, x, y);
  const dotX = align === "left" ? x + width + 14 : x - width - 14;
  drawDot(ctx, dotX, y - 8, 6, color);
  ctx.restore();
}

/**
 * Build the 1200×675 "share card" summary canvas: year + era, top story,
 * strongest empire, champion, wars and crisis. Fully offline (no screenshot).
 */
export function buildShareCardCanvas(
  sim: Simulation,
  championId: number | null,
  width = CARD_WIDTH,
  height = CARD_HEIGHT,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  paintBackdrop(ctx, sim, width, height);
  paintWordmark(ctx);

  const year = Math.floor(Number.isFinite(sim.year) ? sim.year : 0);
  let eraName = "The long future";
  try {
    eraName = eraOf(sim).name;
  } catch {
    /* fallback era */
  }

  // Right header: year + era.
  drawTracked(ctx, "YEAR", 1120, 56, 3.2, 600, 11, SANS, "#93a1b5", "right");
  ctx.save();
  ctx.font = `500 68px ${SERIF}`;
  ctx.fillStyle = "#e9eef5";
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(String(year), 1122, 121);
  ctx.restore();
  drawTracked(ctx, eraName.toUpperCase(), 1120, 148, 2.6, 600, 12.5, SANS, "#e5c697", "right");
  paintDivider(ctx, 170);

  // Hero: top story.
  let story: ReturnType<typeof topStories>[number] | undefined;
  try {
    story = topStories(sim, 1)[0];
  } catch {
    story = undefined;
  }
  drawTracked(ctx, "TOP STORY", 80, 204, 2.4, 600, 10.5, SANS, "#93a1b5");
  const accent = story ? KIND_ACCENTS[story.kind] ?? "#7fd4e8" : "#93a1b5";
  ctx.save();
  ctx.fillStyle = accent;
  roundRect(ctx, 80, 238, 4, 152, 2);
  ctx.fill();
  ctx.restore();
  if (story) {
    const kicker = `${(KIND_LABELS[story.kind] ?? story.kind).toUpperCase()} · YEAR ${Math.floor(story.year)}`;
    drawTracked(ctx, kicker, 102, 236, 1.8, 700, 10.5, SANS, accent);
    ctx.save();
    ctx.font = `500 44px ${SERIF}`;
    ctx.fillStyle = "#eef3fa";
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    const lines = wrapLines(ctx, story.headline, 1000, 3);
    lines.forEach((line, index) => {
      ctx.fillText(line, 102, 286 + index * 50);
    });
    ctx.restore();
  } else {
    ctx.save();
    ctx.font = `italic 500 38px ${SERIF}`;
    ctx.fillStyle = "#b7c2d2";
    ctx.fillText("The galaxy is quiet… no great tales yet.", 102, 292);
    ctx.restore();
  }

  // Stats cards.
  let rankings: ReturnType<typeof powerRankings> = [];
  try {
    rankings = powerRankings(sim);
  } catch {
    rankings = [];
  }
  const top = rankings[0];
  const topFaction = top
    ? sim.factions.find((faction) => faction.id === top.factionId) ??
      sim.factions[top.factionId]
    : undefined;
  const activeWars = (() => {
    try {
      return warsList(sim).filter((war) => war.endYear === undefined).length;
    } catch {
      return 0;
    }
  })();
  const crisis = (() => {
    try {
      return crisisOf(sim);
    } catch {
      return undefined;
    }
  })();

  const cardY = 446;
  const cardH = 112;

  // 1. Strongest empire now.
  paintStatCard(ctx, 80, cardY, 300, cardH, "STRONGEST EMPIRE RIGHT NOW");
  if (top && topFaction) {
    drawDot(ctx, 100, cardY + 55, 6, topFaction.color);
    ctx.save();
    ctx.font = `500 23px ${SERIF}`;
    ctx.fillStyle = "#eef3fa";
    ctx.fillText(fitLine(ctx, topFaction.name, 244), 118, cardY + 63);
    ctx.font = `500 12px ${SANS}`;
    ctx.fillStyle = "#a9b6c8";
    ctx.fillText(
      fitLine(
        ctx,
        `${whole(top.score)} power · ${whole(top.systems)} ${top.systems === 1 ? "system" : "systems"}`,
        262,
      ),
      100,
      cardY + 90,
    );
    ctx.restore();
  } else {
    ctx.save();
    ctx.font = `italic 400 18px ${SERIF}`;
    ctx.fillStyle = "#93a1b5";
    ctx.fillText("No empire has risen yet.", 100, cardY + 68);
    ctx.restore();
  }

  // 2. Your champion.
  paintStatCard(ctx, 396, cardY, 300, cardH, "YOUR CHAMPION");
  const championRank =
    championId !== null
      ? rankings.findIndex((entry) => entry.factionId === championId)
      : -1;
  const championEntry = championRank >= 0 ? rankings[championRank] : undefined;
  const championFaction =
    championId !== null
      ? sim.factions.find((faction) => faction.id === championId) ??
        sim.factions[championId]
      : undefined;
  if (championFaction) {
    drawDot(ctx, 416, cardY + 55, 6, championFaction.color);
    ctx.save();
    ctx.font = `500 23px ${SERIF}`;
    ctx.fillStyle = "#eef3fa";
    ctx.fillText(fitLine(ctx, championFaction.name, 244), 434, cardY + 63);
    ctx.font = `500 12px ${SANS}`;
    ctx.fillStyle = championEntry ? "#a9b6c8" : "#e5c697";
    ctx.fillText(
      championEntry
        ? `Rank #${championRank + 1} · ${whole(championEntry.score)} power`
        : "Fallen · no longer ranked",
      416,
      cardY + 90,
    );
    ctx.restore();
  } else if (championId !== null) {
    ctx.save();
    ctx.font = `italic 400 17px ${SERIF}`;
    ctx.fillStyle = "#93a1b5";
    ctx.fillText("Champion no longer exists.", 416, cardY + 62);
    ctx.font = `500 11.5px ${SANS}`;
    ctx.fillText("Pick a new one in the Almanac.", 416, cardY + 86);
    ctx.restore();
  } else {
    ctx.save();
    ctx.font = `italic 400 17px ${SERIF}`;
    ctx.fillStyle = "#93a1b5";
    ctx.fillText("No champion picked yet.", 416, cardY + 62);
    ctx.font = `500 11.5px ${SANS}`;
    ctx.fillText("Pick one in the Almanac.", 416, cardY + 86);
    ctx.restore();
  }

  // 3. Galaxy watch: wars + crisis.
  paintStatCard(ctx, 712, cardY, 408, cardH, "GALAXY WATCH");
  ctx.save();
  ctx.font = `600 15px ${SANS}`;
  ctx.fillStyle = "#e9eef5";
  ctx.fillText(
    activeWars === 0
      ? "No active wars"
      : `${activeWars} active ${activeWars === 1 ? "war" : "wars"}`,
    732,
    cardY + 56,
  );
  if (crisis) {
    const active = crisis.active;
    const defeated = crisis.defeatedYear !== undefined;
    ctx.font = `500 19px ${SERIF}`;
    ctx.fillStyle = "#eef3fa";
    const title = fitLine(ctx, crisis.kind, 230);
    ctx.fillText(title, 732, cardY + 86);
    const titleWidth = ctx.measureText(title).width;
    ctx.font = `600 11.5px ${SANS}`;
    ctx.fillStyle = active ? "#ff8a70" : defeated ? "#9bd8b8" : "#e5c697";
    const status = active
      ? "the galaxy is under threat"
      : defeated
        ? `defeated in Year ${Math.floor(crisis.defeatedYear ?? 0)}`
        : "ominous signs at the rim";
    ctx.fillText(
      fitLine(ctx, status, 380 - titleWidth - 12),
      Math.min(732 + titleWidth + 10, 920),
      cardY + 86,
    );
  } else {
    ctx.font = `italic 400 16px ${SERIF}`;
    ctx.fillStyle = "#93a1b5";
    ctx.fillText("No great crisis stirring.", 732, cardY + 84);
  }
  ctx.restore();

  paintDivider(ctx, 592);
  ctx.save();
  ctx.font = `400 21px ${SERIF}`;
  ctx.fillStyle = "#c9d3e0";
  ctx.fillText("Every world has a story. Watch it unfold.", 80, 628);
  ctx.restore();
  drawTracked(
    ctx,
    `SEED ${sim.seed}`,
    1120,
    626,
    2.2,
    600,
    10,
    SANS,
    "#6f7f94",
    "right",
  );

  return canvas;
}

/**
 * Build a 1200×675 shareable battle-report card for one battle record.
 */
export function buildBattleReportCanvas(
  sim: Simulation,
  battle: BattleRecord,
  width = CARD_WIDTH,
  height = CARD_HEIGHT,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  paintBackdrop(ctx, sim, width, height);
  paintWordmark(ctx);

  drawTracked(
    ctx,
    `BATTLE REPORT · YEAR ${Math.floor(battle.year)}`,
    1120,
    70,
    2.4,
    600,
    11,
    SANS,
    "#e5c697",
    "right",
  );
  paintDivider(ctx, 124);

  // Battle name (up to 2 lines).
  ctx.save();
  ctx.font = `500 50px ${SERIF}`;
  ctx.fillStyle = "#eef3fa";
  ctx.textBaseline = "alphabetic";
  const nameLines = wrapLines(ctx, battle.name, 1030, 2);
  nameLines.forEach((line, index) => {
    ctx.fillText(line, 80, 200 + index * 56);
  });
  ctx.restore();

  const pillsTop = 200 + Math.max(0, nameLines.length - 1) * 56 + 28;
  // Flow the meta line, side labels and side names below the pills so a long
  // two-line battle name can never collide with them.
  const metaY = pillsTop + 62;
  const sideLabelsY = Math.max(342, metaY + 36);
  const sidesY = sideLabelsY + 30;
  const tileY = Math.max(430, sidesY + 24);
  const kindLabel = (BATTLE_KIND_LABELS[battle.kind] ?? battle.kind).toUpperCase();
  const outcomeLabel = (OUTCOME_LABELS[battle.outcome] ?? battle.outcome).toUpperCase();
  const outcomeColor =
    battle.outcome === "attacker"
      ? "#ff8a70"
      : battle.outcome === "defender"
        ? "#7fd4e8"
        : "#e5c697";
  const drawPill = (
    x: number,
    label: string,
    color: string,
  ): number => {
    ctx.save();
    ctx.font = `700 11px ${SANS}`;
    const textWidth = ctx.measureText(label).width;
    const pillW = textWidth + 28;
    roundRect(ctx, x, pillsTop, pillW, 30, 15);
    ctx.fillStyle = "rgba(13, 20, 29, 0.72)";
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + 14, pillsTop + 15.5);
    ctx.restore();
    return pillW;
  };
  const kindW = drawPill(80, kindLabel, "#b7a2f5");
  drawPill(80 + kindW + 10, outcomeLabel, outcomeColor);

  const star = sim.stars.find((candidate) => candidate.id === battle.starId);
  const metaParts = [`At ${star?.name ?? battle.starId}`];
  if (battle.commander) metaParts.push(`Commanded by ${battle.commander}`);
  ctx.save();
  ctx.font = `500 13.5px ${SANS}`;
  ctx.fillStyle = "#a9b6c8";
  ctx.fillText(
    fitLine(ctx, metaParts.join(" · "), 1000),
    80,
    metaY,
  );
  ctx.restore();

  // Sides.
  const attacker =
    sim.factions.find((faction) => faction.id === battle.attackerId) ??
    sim.factions[battle.attackerId];
  const defender =
    sim.factions.find((faction) => faction.id === battle.defenderId) ??
    sim.factions[battle.defenderId];
  drawTracked(ctx, "ATTACKER", 80, sideLabelsY, 2, 600, 10, SANS, "#93a1b5");
  battleSideLabel(
    ctx,
    80,
    sidesY,
    440,
    "left",
    attacker?.name ?? `Faction ${battle.attackerId}`,
    attacker?.color ?? "#7fd4e8",
  );
  ctx.save();
  ctx.font = `italic 500 20px ${SERIF}`;
  ctx.fillStyle = "#93a1b5";
  ctx.textAlign = "center";
  ctx.fillText("vs", 600, sidesY - 4);
  ctx.restore();
  drawTracked(ctx, "DEFENDER", 1120, sideLabelsY, 2, 600, 10, SANS, "#93a1b5", "right");
  battleSideLabel(
    ctx,
    1120,
    sidesY,
    440,
    "right",
    defender?.name ?? `Faction ${battle.defenderId}`,
    defender?.color ?? "#e5c697",
  );

  // Stat tiles.
  const hulls =
    (battle.hullsLostAttacker ?? 0) + (battle.hullsLostDefender ?? 0);
  const troops =
    (battle.troopsLostAttacker ?? 0) + (battle.troopsLostDefender ?? 0);
  const tiles = [
    { label: "HULLS LOST", value: whole(hulls) },
    { label: "TROOPS LOST", value: formatTroopsDisplay(troops) },
    { label: "CIVILIANS LOST", value: formatTroopsDisplay(battle.civilians ?? 0) },
    { label: "SALVAGE", value: `${formatTonnes(battle.salvage ?? 0)} kt` },
  ];
  const tileW = 248;
  const tileH = 118;
  tiles.forEach((tile, index) => {
    const x = 80 + index * (tileW + 16);
    roundRect(ctx, x, tileY, tileW, tileH, 14);
    ctx.fillStyle = "rgba(13, 20, 29, 0.74)";
    ctx.fill();
    ctx.strokeStyle = "rgba(148, 180, 220, 0.17)";
    ctx.lineWidth = 1;
    ctx.stroke();
    drawTracked(ctx, tile.label, x + 20, tileY + 32, 1.7, 600, 9.5, SANS, "#93a1b5");
    ctx.save();
    ctx.font = `500 34px ${SERIF}`;
    ctx.fillStyle = "#eef3fa";
    ctx.fillText(fitLine(ctx, tile.value, tileW - 40), x + 20, tileY + 86);
    ctx.restore();
  });

  paintDivider(ctx, 592);
  ctx.save();
  ctx.font = `400 21px ${SERIF}`;
  ctx.fillStyle = "#c9d3e0";
  ctx.fillText("Every world has a story. Watch it unfold.", 80, 628);
  ctx.restore();
  drawTracked(
    ctx,
    `SEED ${sim.seed}`,
    1120,
    626,
    2.2,
    600,
    10,
    SANS,
    "#6f7f94",
    "right",
  );

  return canvas;
}

function triggerDownload(
  canvas: HTMLCanvasElement,
  filename: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve(false);
          return;
        }
        try {
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = filename;
          link.style.display = "none";
          document.body.appendChild(link);
          link.click();
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 4000);
          resolve(true);
        } catch {
          resolve(false);
        }
      }, "image/png");
    } catch {
      resolve(false);
    }
  });
}

/** Generate and download the galaxy share card PNG. Resolves true when saved. */
export function downloadShareCard(
  sim: Simulation,
  championId: number | null,
): Promise<boolean> {
  try {
    const canvas = buildShareCardCanvas(sim, championId);
    return triggerDownload(canvas, `epoch-share-${Math.floor(sim.year)}.png`);
  } catch {
    return Promise.resolve(false);
  }
}

/** Generate and download a battle report share card PNG. */
export function downloadBattleReportCard(
  sim: Simulation,
  battle: BattleRecord,
): Promise<boolean> {
  try {
    const canvas = buildBattleReportCanvas(sim, battle);
    return triggerDownload(
      canvas,
      `epoch-battle-${Math.floor(battle.year)}-${battle.id}.png`,
    );
  } catch {
    return Promise.resolve(false);
  }
}
