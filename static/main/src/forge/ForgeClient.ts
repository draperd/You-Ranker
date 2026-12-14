// The app's one seam onto the Forge host (docs/OFFLINE_MODE.md §3.2).
//
// IMPORTANT: type-only imports. Importing @forge/bridge values outside a Forge
// host (or before the offline host is installed) throws at module evaluation
// (docs/OFFLINE_MODE.md §3.4), so the only value import lives in
// onlineClient.ts, behind a dynamic import().
import type * as Bridge from "@forge/bridge";

export type FullContext = Bridge.FullContext;

export type View = Pick<
  typeof Bridge.view,
  | "submit"
  | "close"
  | "onClose"
  | "refresh"
  | "createHistory"
  | "getContext"
  | "theme"
>;

export type ShowFlag = typeof Bridge.showFlag;

export type FlagOptions = Bridge.FlagOptions;

export type Events = typeof Bridge.events;

export type Router = typeof Bridge.router;

export type RequestJira = typeof Bridge.requestJira;

export type Invoke = typeof Bridge.invoke;

export type InvokePayload = Parameters<typeof Bridge.invoke>[1];

export type RequestTarget = Parameters<typeof Bridge.requestJira>[0];

export type ModalOptions = Bridge.ModalOptions;

export type ForgeModal = { open(): Promise<void> };

/**
 * Everything the app may ask of the Forge host. React code gets it from
 * `useForgeClient()`; non-React code takes it as a parameter. The same
 * implementation (the real @forge/bridge) runs online and offline: offline
 * mode fakes the host underneath it, not this interface.
 */
export interface ForgeClient {
  requestJira: RequestJira;
  invoke: Invoke;
  view: View;
  createModal: (opts: ModalOptions) => ForgeModal;
  showFlag: ShowFlag;
  events: Events;
  router: Router;
}
