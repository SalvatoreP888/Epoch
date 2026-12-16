import { defineConfig } from "vite";

// Relative base keeps the production build portable: it works from the
// domain root (desktop launcher / local preview) and from a subfolder such as
// https://<user>.github.io/Epoch/ on GitHub Pages.
export default defineConfig({
  base: "./",
});
