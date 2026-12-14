import type { ForgeClient } from "./ForgeClient";

/**
 * Builds the ForgeClient on top of the real @forge/bridge. The dynamic import
 * matters: the bridge captures the host's `callBridge` when it's first
 * evaluated, so offline mode must install its fake host before this runs.
 */
export async function createOnlineClient(): Promise<ForgeClient> {
  const bridge = await import("@forge/bridge");
  return {
    requestJira: bridge.requestJira,
    invoke: bridge.invoke,
    view: bridge.view,
    createModal: (opts) => new bridge.Modal(opts),
    showFlag: bridge.showFlag,
    events: bridge.events,
    router: bridge.router,
  };
}
