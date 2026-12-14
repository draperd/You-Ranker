import { offlineHooks } from "./env";
import type { OfflineEnv, OfflineOpTable } from "./types";
import { logger } from "./log";

/** What @forge/bridge's `router.navigate` / `router.open` send. */
export type NavigatePayload = {
  url?: string;
  type?: "same-tab" | "new-tab";
  target?: string;
  [key: string]: unknown;
};

/** A `NavigationLocation`: `{ target, ...target-specific keys }`. */
type NavigationLocation = { target?: string; [key: string]: unknown };

function recordNavigation(payload: NavigatePayload): void {
  const hooks = offlineHooks();
  const navigations = Array.isArray(hooks.navigations)
    ? (hooks.navigations as NavigatePayload[])
    : [];
  navigations.push({ ...payload });
  hooks.navigations = navigations;
}

/**
 * The `router.*` ops. `navigate` records every call on
 * `window.__forgeOffline.navigations`; new-tab string URLs open a window,
 * same-tab absolute http(s) URLs leave the page, and relative URLs and
 * `NavigationLocation`s are only recorded, logged and passed to `notify`
 * (the host shows a "would navigate" toast).
 */
export function createRouterOps(
  env: Pick<OfflineEnv, "assign" | "open" | "reload" | "origin">,
  getContext: () => Record<string, unknown>,
  notify?: (message: string) => void
): OfflineOpTable {
  const siteUrl = () => {
    const url = getContext().siteUrl;
    return typeof url === "string" && url ? url : env.origin();
  };

  return {
    navigate: (raw) => {
      const payload = (raw ?? {}) as NavigatePayload;
      recordNavigation(payload);
      const { url, type } = payload;
      if (typeof url === "string" && type === "new-tab") {
        logger.log(`router.open ${url}`);
        env.open(url, "_blank", "noopener");
      } else if (typeof url === "string" && /^https?:\/\//i.test(url)) {
        logger.log(`router.navigate ${url}`);
        env.assign(url);
      } else {
        logger.log(
          `Not navigating offline (${type ?? "same-tab"}):`,
          typeof url === "string" ? url : payload
        );
        notify?.(
          `[forge-offline] would navigate to ${
            typeof url === "string" ? url : JSON.stringify(payload)
          }`
        );
      }
      return undefined;
    },
    getUrl: (raw) => {
      const location = (raw ?? {}) as NavigationLocation;
      const key = (name: string) => encodeURIComponent(String(location[name]));
      switch (location.target) {
        case "issue":
          return new URL(`/browse/${key("issueKey")}`, siteUrl()).href;
        case "projectSettingsDetails":
          return new URL(
            `/plugins/servlet/project-config/${key("projectKey")}`,
            siteUrl()
          ).href;
        default:
          return new URL(siteUrl()).href;
      }
    },
    reload: () => {
      env.reload();
      return undefined;
    },
  };
}
