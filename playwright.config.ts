import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices, type LaunchOptions } from "@playwright/test";

// The offline build is served by `vite preview` on its own port: 3000 is the
// dev / `forge tunnel` port, and reuseExistingServer must not pick up a
// developer's online dev server.
const PORT = 4173;
const baseURL = `http://localhost:${PORT}`;

/**
 * Without root, scripts/install-e2e-browser.sh unpacks Chromium's system
 * libraries and fonts into ~/.cache/forge-offline-e2e. Point the browser at
 * them when that directory exists (on CI, `--with-deps` installs them system
 * wide and this is a no-op).
 */
function userLocalBrowserEnv(): LaunchOptions["env"] | undefined {
  const dir =
    process.env.FORGE_OFFLINE_E2E_DIR ??
    join(homedir(), ".cache", "forge-offline-e2e");
  const root = join(dir, "root");
  if (!existsSync(root)) return undefined;
  const libDirs: string[] = [];
  for (const base of [join(root, "usr", "lib"), join(root, "lib")]) {
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) {
      if (name.endsWith("-linux-gnu")) libDirs.push(join(base, name));
    }
  }
  if (process.env.LD_LIBRARY_PATH) libDirs.push(process.env.LD_LIBRARY_PATH);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  env.LD_LIBRARY_PATH = libDirs.join(":");
  const fontsConf = join(dir, "fonts.conf");
  if (existsSync(fontsConf)) env.FONTCONFIG_FILE = fontsConf;
  return env;
}

const browserEnv = userLocalBrowserEnv();

export default defineConfig({
  testDir: "e2e",
  // The doc screenshots (docs/images/*.png) are regenerated on demand with
  // `npm run screenshots`; they are kept out of `npm run test:e2e` (and so
  // out of the gate) because reading the images back is a manual review step.
  testIgnore: process.env.SCREENSHOTS ? [] : ["**/screenshots.spec.ts"],
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(browserEnv ? { launchOptions: { env: browserEnv } } : {}),
      },
    },
  ],
  webServer: {
    command:
      "npm run build:offline --prefix static/main && npm run preview:offline --prefix static/main",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
