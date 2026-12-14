/**
 * The offline harness's console output, prefixed `[forge-offline]`. The only
 * place in forge-offline that touches `console` directly.
 *
 * Quiet mode mutes `log` and `warn`; `error` always prints, since it reports
 * a harness or route failure. Turn it on with `?offlineQuiet=1` or
 * `localStorage.setItem("forge-offline:quiet", "1")`.
 */

export const QUIET_STORAGE_KEY = "forge-offline:quiet";
export const QUIET_PARAM = "offlineQuiet";

const PREFIX = "[forge-offline]";

function isTruthyFlag(value: string | null | undefined): boolean {
  return value !== null && value !== undefined && value !== "" && value !== "0";
}

/** Whether `log`/`warn` are muted. Read on every call, so it can be toggled live. */
export function isQuiet(): boolean {
  try {
    const search = globalThis.location?.search ?? "";
    if (isTruthyFlag(new URLSearchParams(search).get(QUIET_PARAM))) {
      return true;
    }
    return isTruthyFlag(globalThis.localStorage?.getItem(QUIET_STORAGE_KEY));
  } catch {
    // localStorage can throw (e.g. blocked storage in a sandboxed frame).
    return false;
  }
}

function prefixed(message: string): string {
  return message.startsWith(PREFIX) ? message : `${PREFIX} ${message}`;
}

export const logger = {
  log(message: string, ...details: unknown[]): void {
    if (isQuiet()) return;
    console.log(prefixed(message), ...details);
  },
  warn(message: string, ...details: unknown[]): void {
    if (isQuiet()) return;
    console.warn(prefixed(message), ...details);
  },
  error(message: string, ...details: unknown[]): void {
    console.error(prefixed(message), ...details);
  },
};
