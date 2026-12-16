import type { CSSProperties } from "react";
import { Crown, Star, Trophy } from "lucide-react";
import type { Simulation } from "../sim";
import { hallOfFame, powerRankings } from "../story";
import { formatTroopsDisplay } from "../persistence";
import {
  factionColor,
  factionName,
  scoreFormat,
  wholeFormat,
} from "./almanacShared";

/**
 * Records tab: the hall of fame (superlatives across the galaxy) and the live
 * power ranking with the player's champion highlighted.
 */
export default function AlmanacRecords({
  sim,
  championId,
}: {
  sim: Simulation;
  championId: number | null;
}) {
  const hall = hallOfFame(sim);
  const rankings = powerRankings(sim);
  const championName =
    championId !== null && sim.factions[championId]
      ? factionName(sim, championId)
      : undefined;

  return (
    <div className="obs-almanac-records">
      <section aria-label="Hall of fame">
        <div className="obs-almanac-section-head">
          <h2>
            <Trophy size={19} aria-hidden="true" /> Hall of fame
          </h2>
          <small>The galaxy&apos;s superlatives so far</small>
        </div>
        {hall.length ? (
          <ul className="obs-hall-grid">
            {hall.map((entry) => (
              <li key={entry.label} className="obs-hall-card">
                <small>{entry.label}</small>
                <b>{entry.holder}</b>
                <span>{entry.value}</span>
                {entry.year !== undefined && (
                  <em>Year {Math.floor(entry.year)}</em>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="obs-empty" role="status">
            Records will be written as empires rise, fight and fall.
          </p>
        )}
      </section>

      <section className="obs-almanac-rankings" aria-label="Power ranking">
        <div className="obs-almanac-section-head">
          <div>
            <h2>Who will win?</h2>
            <p className="obs-almanac-caption">
              Power ranking — who looks strongest right now.
              {championName ? ` Your champion: ${championName}.` : ""}
            </p>
          </div>
          <small>Score weighs systems, troops, warships and battles won</small>
        </div>
        {rankings.length ? (
          <div className="obs-rank-wrap">
            <table className="obs-rank-table">
              <caption className="obs-sr">
                Power ranking of living empires, strongest first
              </caption>
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Empire</th>
                  <th scope="col">Score</th>
                  <th scope="col">Systems</th>
                  <th scope="col">Troops</th>
                  <th scope="col">Warships</th>
                  <th scope="col">Battles won</th>
                  <th scope="col">Active wars</th>
                </tr>
              </thead>
              <tbody>
                {rankings.map((row, index) => {
                  const isChampion = row.factionId === championId;
                  const color = factionColor(sim, row.factionId);
                  return (
                    <tr
                      key={row.factionId}
                      data-champion={isChampion ? "true" : undefined}
                      style={{ "--faction": color } as CSSProperties}
                    >
                      <td data-label="Rank">
                        <span className="obs-rank-number">{index + 1}</span>
                      </td>
                      <th scope="row" data-label="Empire">
                        <span className="obs-rank-faction">
                          <i aria-hidden="true" style={{ "--faction": color } as CSSProperties} />
                          <b>{factionName(sim, row.factionId)}</b>
                          {isChampion && (
                            <span className="obs-rank-champion">
                              <Crown size={12} aria-hidden="true" /> Champion
                            </span>
                          )}
                        </span>
                      </th>
                      <td data-label="Score">{scoreFormat.format(row.score)}</td>
                      <td data-label="Systems">{wholeFormat.format(row.systems)}</td>
                      <td data-label="Troops">{formatTroopsDisplay(row.troops)}</td>
                      <td data-label="Warships">
                        {wholeFormat.format(Math.round(row.warships))}
                      </td>
                      <td data-label="Battles won">
                        {wholeFormat.format(row.battlesWon)}
                      </td>
                      <td data-label="Active wars" data-war={row.wars > 0 ? "true" : "false"}>
                        {row.wars}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="obs-empty" role="status">
            No living empires to rank yet.
          </p>
        )}
        {championId === null && rankings.length > 0 && (
          <p className="obs-almanac-hint">
            <Star size={12} aria-hidden="true" /> Tip: open Empires and choose
            &ldquo;Make champion&rdquo; to follow an empire here.
          </p>
        )}
      </section>
    </div>
  );
}
