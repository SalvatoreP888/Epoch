/**
 * Resolve a file in /public against the app's base URL so the build works
 * both at the domain root (desktop launcher) and in a subfolder (GitHub
 * Pages project sites). In Node-based tests, where Vite's import.meta.env is
 * absent, it falls back to the root path.
 */
export function assetUrl(path: string): string {
  const env = (import.meta as ImportMeta & { env?: { BASE_URL?: string } })
    .env;
  const base = env?.BASE_URL ?? "/";
  return `${base}${path.replace(/^\/+/, "")}`;
}
