import { logOnce } from "./env";
import type { OfflineOpTable, OfflineStubConfig } from "./types";

type MetricPayload = { customMetricName?: string; value?: number };

/**
 * Platform ops with no meaningful local behaviour: each resolves a
 * predictable (or configured) default and logs once per op.
 * `emitFrontendCustomMetric` counts into `metrics` (name -> total).
 */
export function createStubOps(config: OfflineStubConfig = {}): {
  ops: OfflineOpTable;
  metrics: Map<string, number>;
} {
  const seen = new Set<string>();
  const metrics = new Map<string, number>();
  const stub =
    <T>(op: string, result: (payload: unknown) => T) =>
    (payload: unknown) => {
      logOnce(seen, op, `${op}: stubbed offline`);
      return result(payload);
    };

  const ops: OfflineOpTable = {
    isRovoEnabled: stub("isRovoEnabled", () => config.isRovoEnabled ?? false),
    // `false` would make the bridge throw.
    openRovo: stub("openRovo", () => true),
    getCookieConsentPreferences: stub(
      "getCookieConsentPreferences",
      () => config.cookieConsentPreferences ?? null
    ),
    initFeatureFlags: stub("initFeatureFlags", () =>
      JSON.parse(JSON.stringify(config.featureFlags ?? {}))
    ),
    emitFrontendCustomMetric: stub("emitFrontendCustomMetric", (payload) => {
      const { customMetricName, value } = (payload ?? {}) as MetricPayload;
      const name = String(customMetricName);
      metrics.set(name, (metrics.get(name) ?? 0) + (value ?? 1));
      return undefined;
    }),
    requestTeamworkGraph: stub("requestTeamworkGraph", () => ({
      errors: [{ message: "[forge-offline] No offline mock" }],
    })),
    publishRealtimeChannel: stub("publishRealtimeChannel", () => ({
      eventId: `forge-offline-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      eventTimestamp: new Date().toISOString(),
    })),
    subscribeRealtimeChannel: stub("subscribeRealtimeChannel", () => ({
      unsubscribe() {},
    })),
    fetchUserRecommendations: stub("fetchUserRecommendations", () => []),
    getFrameId: stub("getFrameId", () => "forge-offline-main"),
  };
  return { ops, metrics };
}
