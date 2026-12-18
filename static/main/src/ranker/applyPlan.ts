// The apply executor (Y07): runs a plan's rank calls in Jira, one at a time,
// and the stale-check comparison. Non-React like runRanker.ts, so it's
// unit-testable without rendering. The Jira client (jira/client.ts) already
// validates each request, retries 409/429/503 and maps a 207 to per-issue
// failures; this module only sequences the calls and reports progress.
import type { JiraApi, RankFailure, RankRequest } from "../jira";
import type { RankMove } from "../ranking";

/** A plan executor needs only the rank endpoint. */
export type ApplyPlanJira = Pick<JiraApi, "rankIssues">;

export interface ApplyPlanOptions {
  jira: ApplyPlanJira;
  /** The calls to make, in order (MovePlan.moves). Empty is a no-op. */
  moves: readonly RankMove[];
  /** Aborted between calls, never mid-call. */
  signal?: AbortSignal;
  /** Fired after each completed call (success or 207), in order. */
  onProgress?: (progress: ApplyProgress) => void;
}

export interface ApplyProgress {
  /** 1-based number of the call that just completed. */
  callIndex: number;
  /** The total number of calls in the plan. */
  calls: number;
  /** Issues attempted in completed calls, per-issue failures included. */
  movedSoFar: number;
}

export interface ApplyPlanResult {
  /** Calls that completed (success or 207); a call that threw doesn't count. */
  completedCalls: number;
  /** Every per-issue failure from 207 answers, in call order. */
  failures: RankFailure[];
  /** Why the run stopped early; undefined when every call completed. */
  stoppedBy?: "cancel" | "error";
  /** The error a call threw when stoppedBy is "error". */
  error?: unknown;
}

/** A RankMove always sets exactly one anchor; turn it into the client's request. */
function toRankRequest(move: RankMove): RankRequest {
  const after = move.rankAfterIssue;
  const before = move.rankBeforeIssue;
  if (after !== undefined && before === undefined) {
    return { issues: [...move.issues], rankAfterIssue: after };
  }
  if (before !== undefined && after === undefined) {
    return { issues: [...move.issues], rankBeforeIssue: before };
  }
  throw new Error(
    "applyPlan: a move must set exactly one of rankAfterIssue / rankBeforeIssue"
  );
}

/**
 * Runs the moves strictly one at a time, awaiting each rank call before the
 * next. A 207 (partial success) collects its failures and continues; a thrown
 * JiraApiError (400 / 403 / exhausted retries) stops the run. An aborted
 * signal stops it between calls, never mid-call.
 */
export async function applyPlan({
  jira,
  moves,
  signal,
  onProgress,
}: ApplyPlanOptions): Promise<ApplyPlanResult> {
  const failures: RankFailure[] = [];
  let completedCalls = 0;
  let movedSoFar = 0;

  for (const move of moves) {
    // Between calls only: requestJira can't be aborted mid-call.
    if (signal?.aborted) {
      return { completedCalls, failures, stoppedBy: "cancel" };
    }
    try {
      const result = await jira.rankIssues(toRankRequest(move));
      completedCalls++;
      movedSoFar += move.issues.length;
      if (!result.ok) failures.push(...result.failures);
      onProgress?.({
        callIndex: completedCalls,
        calls: moves.length,
        movedSoFar,
      });
    } catch (error) {
      // 400 / 403 / exhausted retries: stop, but keep what did complete.
      return { completedCalls, failures, stoppedBy: "error", error };
    }
  }

  return { completedCalls, failures };
}

/** How a fresh search's order relates to the previewed baseline. */
export type BaselineComparison = "fresh" | "orderChanged" | "setChanged";

/**
 * Compares the preview's baseline with a fresh search: the same keys in the
 * same order → "fresh"; the same keys in a different order → "orderChanged";
 * a different key set → "setChanged".
 */
export function compareBaselines(
  before: readonly string[],
  fresh: readonly string[]
): BaselineComparison {
  const beforeSet = new Set(before);
  const freshSet = new Set(fresh);
  const sameSet =
    beforeSet.size === freshSet.size &&
    [...freshSet].every((key) => beforeSet.has(key));
  if (!sameSet) return "setChanged";
  if (before.length !== fresh.length) return "orderChanged";
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== fresh[i]) return "orderChanged";
  }
  return "fresh";
}
