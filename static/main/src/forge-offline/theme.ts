import { setGlobalTheme } from "@atlaskit/tokens/set-global-theme";
import type {
  OfflineAppConfig,
  OfflineColorMode,
  OfflineEnv,
  OfflineThemeController,
} from "./types";
import { logger } from "./log";

/** sessionStorage key of the chosen colour mode. */
export const THEME_STORAGE_KEY = "forge-offline:theme";

const COLOR_MODES: readonly OfflineColorMode[] = ["light", "dark", "auto"];

function isColorMode(value: unknown): value is OfflineColorMode {
  return COLOR_MODES.includes(value as OfflineColorMode);
}

function readStorage(env: OfflineEnv): string | null {
  try {
    return env.storage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * The host's theme: `?theme=` wins, then sessionStorage
 * (`forge-offline:theme`), then `config.colorMode`, then `light`.
 */
export function createThemeController(
  env: OfflineEnv,
  config: Pick<OfflineAppConfig, "colorMode"> = {}
): OfflineThemeController {
  const fromUrl = new URLSearchParams(env.search()).get("theme");
  const fromStorage = readStorage(env);
  let mode: OfflineColorMode = isColorMode(fromUrl)
    ? fromUrl
    : isColorMode(fromStorage)
      ? fromStorage
      : (config.colorMode ?? "light");
  if (fromUrl !== null && !isColorMode(fromUrl)) {
    logger.warn(`Ignoring ?theme=${fromUrl}; use light, dark or auto`);
  }

  let enabled = false;
  // setGlobalTheme resolves an unbind function (it listens to the OS setting
  // for `auto`); call it before applying another theme.
  let unbind: (() => void) | undefined;
  const listeners = new Set<(mode: OfflineColorMode) => void>();

  const apply = async () => {
    const next = await setGlobalTheme({ colorMode: mode });
    unbind?.();
    unbind = next;
  };

  return {
    getTheme: () => mode,
    getColorMode: () => {
      if (mode !== "auto") return mode;
      const dark = env.matchMedia?.("(prefers-color-scheme: dark)").matches;
      return dark ? "dark" : "light";
    },
    enable: async () => {
      enabled = true;
      await apply();
    },
    setTheme: async (next) => {
      if (!isColorMode(next)) {
        throw new Error(
          `[forge-offline] Unknown theme "${String(next)}"; use light, dark or auto`
        );
      }
      mode = next;
      try {
        env.storage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Storage may be unavailable (e.g. blocked); the choice still applies.
      }
      if (enabled) await apply();
      for (const listener of [...listeners]) {
        // A listener may live in a closed modal's dead iframe realm; one
        // failing must not stop the others.
        try {
          listener(next);
        } catch (error) {
          logger.error("A theme listener threw", error);
        }
      }
    },
    onThemeChange: (callback) => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
  };
}

function installedTheme(): OfflineThemeController {
  const host = (
    globalThis as { __forgeOfflineHost?: { theme?: OfflineThemeController } }
  ).__forgeOfflineHost;
  if (!host?.theme) {
    throw new Error("[forge-offline] No offline host with a theme installed");
  }
  return host.theme;
}

/** Sets the installed host's colour mode at runtime (no reload needed). */
export function setTheme(mode: OfflineColorMode): Promise<void> {
  return installedTheme().setTheme(mode);
}

/** The installed host's chosen colour mode. */
export function getTheme(): OfflineColorMode {
  return installedTheme().getTheme();
}

/** Subscribes to the installed host's theme changes. */
export function onThemeChange(
  callback: (mode: OfflineColorMode) => void
): () => void {
  return installedTheme().onThemeChange(callback);
}
