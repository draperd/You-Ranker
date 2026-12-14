// Dev knobs for the offline host: latency and failure injection (REST and
// `invoke`), read from the page URL, plus a controller that changes them at
// runtime. See docs/OFFLINE_MODE.md "How to add a mock route".
import type { FailureRule, OfflineKnobController, OfflineKnobs } from "./types";
import { logger } from "./log";

// `[<status>:][<METHOD> ]<path>`, e.g. "/sprint" or
// "503:GET /rest/agile/1.0/board/:boardId/sprint".
const RULE = /^(?:([2-5]\d\d):)?(?:([A-Za-z]+)\s+)?(\S.*)$/;

/** Parses one `offlineFail` rule; undefined if it's malformed. */
export function parseFailureRule(rule: string): FailureRule | undefined {
  const match = RULE.exec(rule.trim());
  if (!match) return undefined;
  const [, status, method, path] = match;
  return {
    status: status ? Number(status) : 500,
    ...(method ? { method: method.toUpperCase() } : {}),
    path: (path ?? "").trim(),
  };
}

/**
 * Reads `?offlineLatency=<ms>`, (repeatable) `?offlineFail=<rule>` and
 * (repeatable) `?offlineFailInvoke=<functionKey>` from `search` (e.g.
 * `location.search`), on top of `defaults`. URL failures are appended to the
 * defaults' lists.
 */
export function readOfflineKnobs(
  search: string,
  defaults: Partial<OfflineKnobs> = {}
): OfflineKnobs {
  const params = new URLSearchParams(search);
  const latency = Number(params.get("offlineLatency") ?? NaN);
  const failures = params
    .getAll("offlineFail")
    .map(parseFailureRule)
    .filter((rule): rule is FailureRule => rule !== undefined);
  const invokeFailures = params
    .getAll("offlineFailInvoke")
    .map((key) => key.trim())
    .filter((key) => key !== "");
  return {
    latencyMs:
      Number.isFinite(latency) && latency >= 0
        ? latency
        : (defaults.latencyMs ?? 0),
    failures: [...(defaults.failures ?? []), ...failures],
    invokeFailures: [...(defaults.invokeFailures ?? []), ...invokeFailures],
  };
}

/**
 * Holds a host's knobs and lets tests change the failures at runtime. The
 * setters replace the lists rather than mutating them, so an earlier `get()`
 * snapshot doesn't change under its caller.
 */
export function createKnobController(
  initial: Partial<OfflineKnobs> = {}
): OfflineKnobController {
  let knobs: OfflineKnobs = {
    latencyMs: initial.latencyMs ?? 0,
    failures: [...(initial.failures ?? [])],
    invokeFailures: [...(initial.invokeFailures ?? [])],
  };
  return {
    get: () => knobs,
    setFailures(rules) {
      const failures: FailureRule[] = [];
      for (const rule of rules) {
        const parsed = parseFailureRule(rule);
        if (parsed) {
          failures.push(parsed);
        } else {
          logger.warn(
            `Ignoring malformed failure rule ${JSON.stringify(rule)}`
          );
        }
      }
      knobs = { ...knobs, failures };
      return failures;
    },
    setInvokeFailures(keys) {
      knobs = { ...knobs, invokeFailures: [...keys] };
    },
    clearFailures() {
      knobs = { ...knobs, failures: [], invokeFailures: [] };
    },
  };
}
