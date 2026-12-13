/** Blood-orange red for war: frontlines, war relation links, battle flashes, and the war legend/status text. */
export const WAR_COLOR = "#ff5a3c";

export const relationLinks = {
  accord: { color: "#a2d5ba", segments: 1, fill: 1 },
  rivalry: { color: "#efc084", segments: 13, fill: 0.54 },
  war: { color: WAR_COLOR, segments: 24, fill: 0.36 },
  truce: { color: "#b2bde7", segments: 7, fill: 0.68 },
} as const;
