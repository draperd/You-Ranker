import type { OfflineResolver, OfflineResolverContext } from "../types";

/** The fields of @forge/bridge's `invoke` payload this emulation reads. */
export type OfflineInvokeRequest = { functionKey: string; payload?: unknown };

export type OfflineInvokeOptions = {
  /** Resolver functions, keyed by function key. */
  resolvers: Record<string, OfflineResolver>;
  /** The current Forge context; read on every call, so changes apply. */
  getContext: () => Record<string, unknown> | Promise<Record<string, unknown>>;
  /** Extra or overriding fields for the resolver's `context`. */
  resolverContext?: Record<string, unknown>;
  /**
   * Failure injection: when it returns true for a function key, `invoke`
   * rejects with `[forge-offline] Injected failure for invoke <key>` before
   * the resolver runs. Read on every call, so runtime changes apply.
   */
  isFailing?: (functionKey: string) => boolean;
};

// A JSON round-trip, like @forge/resolver's sanitizeObject. `undefined` has
// no JSON form, so it stays `undefined`.
const jsonClone = <T>(value: T): T =>
  value === undefined ? value : JSON.parse(JSON.stringify(value));

/**
 * Emulates a Forge resolver function call (`invoke(functionKey, payload)`),
 * mirroring @forge/resolver@2.0.2's `getDefinitions()`: the handler gets
 * `{ payload: payload || {}, context }`, an object (or null) result is JSON
 * round-tripped, anything else is returned as-is, and an unknown function key
 * rejects with `Resolver has no definition for '<key>'.`
 */
export function createOfflineInvoke({
  resolvers,
  getContext,
  resolverContext,
  isFailing,
}: OfflineInvokeOptions) {
  return async ({ functionKey, payload }: OfflineInvokeRequest) => {
    if (isFailing?.(functionKey)) {
      throw new Error(
        `[forge-offline] Injected failure for invoke ${functionKey}`
      );
    }
    if (!Object.prototype.hasOwnProperty.call(resolvers, functionKey)) {
      throw new Error(`Resolver has no definition for '${functionKey}'.`);
    }
    const handler = resolvers[functionKey];
    if (!handler) {
      throw new Error(`Resolver has no definition for '${functionKey}'.`);
    }
    const ctx = jsonClone(await getContext()) ?? {};
    const cloudId = ctx.cloudId;
    const context: OfflineResolverContext = {
      ...ctx,
      installContext:
        ctx.installContext ??
        (cloudId ? `ari:cloud:jira::site/${String(cloudId)}` : undefined),
      accountId: ctx.accountId,
      license: ctx.license,
      jobId: undefined,
      installation: undefined,
      ...(resolverContext ?? {}),
    };
    const result = await handler({
      payload: jsonClone(payload) || {},
      context,
    });
    return typeof result === "object" ? jsonClone(result) : result;
  };
}
