import { fileURLToPath } from "node:url";
import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";

// The Forge backend's pure resolver logic (../../src), which offline mode runs
// in the browser (src/offline-fixtures/resolvers.ts imports `@backend/...`).
const backendDir = fileURLToPath(new URL("../../src", import.meta.url));

// Note: in dev mode (`npm start`), @vitejs/plugin-react injects an inline React
// Refresh preamble script into index.html, which the Custom UI CSP may block
// under `forge tunnel`. Production builds contain no inline scripts.
export default defineConfig({
  // Forge Custom UI serves the app from a sub-path, so asset URLs must be relative.
  base: "./",
  plugins: [react()],
  resolve: { alias: { "@backend": backendDir } },
  build: {
    // manifest.yml `resources[].path` points at static/main/build.
    outDir: "build",
    emptyOutDir: true,
    // The polyfill is an inline script, which the Custom UI CSP disallows.
    modulePreload: { polyfill: false },
  },
  // The app reaches @forge/bridge only through a dynamic import (src/forge),
  // which the dev server would otherwise discover late and reload mid-boot.
  optimizeDeps: { include: ["@forge/bridge"] },
  // manifest.yml `tunnel.port` is 3000. `fs.allow` replaces Vite's default,
  // so it keeps the workspace root and adds the backend sources.
  server: {
    port: 3000,
    strictPort: true,
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), backendDir] },
  },
  preview: { port: 3000, strictPort: true },
  // Vite 8 (rolldown) defaults to "consistent" CommonJS interop, under which a
  // default import of a CJS module that sets `exports.default` + `__esModule`
  // yields the module object instead of the component, so React throws error
  // #130 and the whole app renders blank, in production builds too
  // (docs/OFFLINE_MODE.md §3.5). It is needed while
  // @atlaskit/icon 38 ships its `core/*` icons only as CommonJS (there
  // is no ESM build of them), and both the app's own code and the dist/esm of
  // @atlaskit/button, avatar, form, inline-edit, lozenge, modal-dialog,
  // react-select, section-message, select, tag and toggle default-import them.
  // Keep it until
  // @atlaskit/icon publishes ESM icon entry points.
  legacy: { inconsistentCjsInterop: true },
});
