import type { OfflineOpTable } from "./types";
import { logger } from "./log";

type Callback = (payload: unknown) => unknown;
type OnPayload = { event: string; callback: Callback };
type EmitPayload = { event: string; payload?: unknown };

/** What `events.on` / `events.onPublic` resolve. */
export type OfflineSubscription = { unsubscribe(): void };

/** An in-memory event channel: `event name -> subscribers`. */
function createChannel() {
  const subscribers = new Map<string, Set<Callback>>();
  return {
    on({ event, callback }: OnPayload): OfflineSubscription {
      let set = subscribers.get(event);
      if (!set) {
        set = new Set();
        subscribers.set(event, set);
      }
      set.add(callback);
      return {
        unsubscribe() {
          set.delete(callback);
        },
      };
    },
    async emit({ event, payload }: EmitPayload): Promise<void> {
      const set = subscribers.get(event);
      if (!set) return;
      // Payloads go through as-is (the bridge may have blob-serialised them).
      await Promise.all(
        [...set].map(async (callback) => {
          try {
            await callback(payload);
          } catch (error) {
            logger.error(`A subscriber of "${event}" threw`, error);
          }
        })
      );
    },
  };
}

/**
 * The `events.*` bus: `on`/`emit` and, in a separate namespace,
 * `onPublic`/`emitPublic`. One bus per host, so frames sharing the host
 * (M10b's modals) share it.
 */
export type OfflineEventBus = Record<
  "on" | "emit" | "onPublic" | "emitPublic",
  OfflineOpTable[string]
>;

export function createEventBus(): OfflineEventBus {
  const app = createChannel();
  const pub = createChannel();
  return {
    on: (payload) => app.on(payload as OnPayload),
    emit: (payload) => app.emit(payload as EmitPayload),
    onPublic: (payload) => pub.on(payload as OnPayload),
    emitPublic: (payload) => pub.emit(payload as EmitPayload),
  };
}
