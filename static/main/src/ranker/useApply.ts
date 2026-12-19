// The apply flow (Y07): apply a previewed plan (with a stale check, an
// optional confirm, a snapshot for Undo and a verify re-run), and undo it.
// Mirrors useRanker's shape: its own AbortController per flow, a per-flow
// guard against stale setState, abort on unmount. showFlag is fire-and-forget
// (never awaited, never throws).
import { useCallback, useEffect, useRef, useState } from "react";
import type { JiraApi, RankFailure } from "../jira";
import type { ShowFlag } from "../forge";
import { planMoves } from "../ranking";
import type { RankerSettings } from "../storage";
import { applyPlan, compareBaselines } from "./applyPlan";
import {
  describeApplyError,
  isAbortError,
  type DescribedError,
} from "./errors";
import {
  extraDateFields,
  runRanker,
  type PreviewModel,
  type RunRankerStorage,
} from "./runRanker";
import {
  sameIssueSet,
  type UndoSnapshot,
  type UndoSnapshotStore,
} from "./undoSnapshot";

/** How many moved issues need an explicit confirm before applying. */
export const CONFIRM_MOVED_THRESHOLD = 100;

/**
 * The calls that did complete before an error stop, as the user reads it —
 * for an apply ("were applied … run the ranker again") and for an undo
 * ("completed … try Undo again"), because the two need different next steps.
 */
export function stoppedCallsText(
  completedCalls: number,
  calls: number,
  isUndo: boolean
): string {
  return isUndo
    ? `${completedCalls} of ${calls} undo rank calls completed before the error. Try Undo again to finish restoring the original order.`
    : `${completedCalls} of ${calls} rank calls were applied before the error. Run the ranker again to plan the rest.`;
}

/** The preview an apply runs against, exactly what useRanker's preview holds. */
export interface PreviewRef {
  model: PreviewModel;
  jql: string;
  settings: RankerSettings;
}

export type ApplyState =
  | { status: "idle" }
  /** Checking whether the preview is still fresh (the stale search / re-plan). */
  | { status: "checking" }
  /** Waiting for the user to answer: a large apply, or a stale re-plan. */
  | {
      status: "confirming";
      kind: "large" | "stale";
      moved: number;
      calls: number;
    }
  | { status: "applying"; callIndex: number; calls: number }
  | { status: "verifying" }
  | { status: "done"; result: ApplyResult };

export type ApplyResult =
  /** Every call completed; `stillMoved` is what the verify re-run found. */
  | {
      kind: "applied";
      total: number;
      calls: number;
      stillMoved: number;
      failures: RankFailure[];
    }
  | {
      kind: "cancelled";
      completedCalls: number;
      calls: number;
      isUndo?: boolean;
    }
  | {
      kind: "error";
      error: DescribedError;
      /** Calls that completed before the error (0 when the first one threw). */
      completedCalls: number;
      /** The calls the plan had. */
      calls: number;
      /** True when it was an undo that stopped, not an apply. */
      isUndo?: boolean;
    }
  /** The issue set changed since the preview: the preview was replaced, nothing applied. */
  | { kind: "setChanged" }
  /** Undo was asked for, but the current issue set isn't the snapshot's set. */
  | { kind: "undoUnavailable" }
  /** An undo completed: the order is back to the snapshot's baseline. */
  | { kind: "restored"; total: number; calls: number; failures: RankFailure[] }
  /**
   * An undo ran but the order is NOT back to the snapshot's baseline (a 207,
   * or a concurrent edit): reported as a failed restore, never as an apply
   * that "left issues out of order". The snapshot is kept, so Undo can be
   * tried again.
   */
  | {
      kind: "restoreFailed";
      total: number;
      calls: number;
      stillMoved: number;
      failures: RankFailure[];
    };

export interface UseApplyOptions {
  jira: JiraApi;
  storage: RunRankerStorage;
  /** The Forge client's showFlag; never awaited, never thrown. */
  showFlag: ShowFlag;
  /** Tells the app to adopt a re-run model as the current preview. */
  onPreview(model: PreviewModel, jql: string, settings: RankerSettings): void;
  /** The sessionStorage-backed snapshot store; App builds one per context. */
  snapshotStore: UndoSnapshotStore;
}

export interface UseApply {
  state: ApplyState;
  /** The snapshot a successful apply left, for the Undo button. */
  snapshot: UndoSnapshot | null;
  /** Applies the current preview (stale check → confirm → snapshot → execute → verify). */
  apply(preview: PreviewRef): Promise<void>;
  /** Restores the snapshot's baseline order, if the issue set still matches. */
  undo(preview: PreviewRef): Promise<void>;
  /** Answers a pending confirmation with yes. */
  confirm(): void;
  /** Aborts the flow in flight, or declines a pending confirmation. */
  cancel(): void;
  /**
   * Clears a finished result — a new Run replaces it with its own preview.
   * Never touches a flow in flight (the run controls stay disabled then).
   */
  reset(): void;
}

function deferred(): { promise: Promise<boolean>; resolve(v: boolean): void } {
  let resolve!: (v: boolean) => void;
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * The apply/undo flow: idle → checking → (confirming) → applying → verifying
 * → done. Each flow has its own AbortController; a superseded flow (a new
 * apply/undo, or unmount) never touches the state again, but cancel() lets
 * its flow finish by reporting itself as cancelled.
 */
export function useApply({
  jira,
  storage,
  showFlag,
  onPreview,
  snapshotStore,
}: UseApplyOptions): UseApply {
  const [state, setState] = useState<ApplyState>({ status: "idle" });
  const [snapshot, setSnapshot] = useState<UndoSnapshot | null>(
    snapshotStore.get() ?? null
  );
  const current = useRef<AbortController | null>(null);
  const confirmRef = useRef<{ resolve(v: boolean): void } | null>(null);

  // Per flow, not a once-set flag, so StrictMode's mount → cleanup → mount
  // doesn't disable the hook.
  useEffect(
    () => () => {
      current.current?.abort();
      current.current = null;
      confirmRef.current?.resolve(false);
      confirmRef.current = null;
    },
    []
  );

  const flag = useCallback(
    (
      kind: "success" | "warning" | "error",
      title: string,
      description: string
    ) => {
      showFlag({
        id: `you-ranker-apply-${Date.now()}-${Math.random()}`,
        title,
        description,
        type: kind,
      });
    },
    [showFlag]
  );

  /** Runs one apply/undo flow; a second flow supersedes the first. */
  const flow = useCallback(
    async (kind: "apply" | "undo", preview: PreviewRef) => {
      if (current.current !== null) return;
      const controller = new AbortController();
      current.current = controller;
      const { signal } = controller;
      const alive = () => current.current === controller;
      const put = (next: ApplyState) => {
        if (alive()) setState(next);
      };

      const askConfirm = (): Promise<boolean> => {
        const pending = deferred();
        confirmRef.current = { resolve: pending.resolve };
        return pending.promise;
      };

      // The last known progress, so a cancel during verify can still say
      // how many calls had completed.
      const progress = { completedCalls: 0, calls: 0 };

      // Reports an error stop: the described error, plus — when calls had
      // already completed — how many of the plan's calls were applied, so
      // the user knows what actually changed in Jira. An undo stop says so
      // and points back at Undo, not at a fresh run.
      const stopWithError = (
        error: DescribedError,
        completedCalls: number,
        calls: number,
        isUndo: boolean
      ) => {
        put({
          status: "done",
          result: {
            kind: "error",
            error,
            completedCalls,
            calls,
            ...(isUndo ? { isUndo: true } : {}),
          },
        });
        const description = error.messages.join(" ");
        flag(
          "error",
          isUndo ? `Undo failed: ${error.title}` : error.title,
          completedCalls > 0
            ? `${description} ${stoppedCallsText(completedCalls, calls, isUndo)}`
            : description
        );
      };

      try {
        let model = preview.model;
        let plan = model.plan;
        let isUndo = false;
        // For undo: the snapshot's baseline and the JQL it was run with.
        let undoTarget: string[] | null = null;
        let flowJql = preview.jql;
        // Set by the apply branch once the pre-apply snapshot is built, and
        // called only after the first rank call actually completes — see (c).
        let commitSnapshot: (() => void) | null = null;

        if (kind === "apply") {
          put({ status: "checking" });
          // (a) Stale check: re-search and compare, sub-tasks excluded the
          // way model.before excludes them.
          const found = await jira.searchIssues(preview.jql, {
            maxIssues: preview.settings.maxIssues,
            fields: extraDateFields(preview.settings),
            signal,
          });
          const freshKeys = found.issues
            .filter((issue) => !issue.issueType.subtask)
            .map((issue) => issue.key);
          const comparison = compareBaselines(model.before, freshKeys);
          if (comparison !== "fresh") {
            const fresh = await runRanker({
              jira,
              storage,
              jql: preview.jql,
              settings: preview.settings,
              signal,
            });
            if (alive()) onPreview(fresh, preview.jql, preview.settings);
            if (comparison === "setChanged") {
              put({ status: "done", result: { kind: "setChanged" } });
              return;
            }
            model = fresh;
            plan = fresh.plan;
            put({
              status: "confirming",
              kind: "stale",
              moved: fresh.stats.moved,
              calls: fresh.stats.calls,
            });
            const ok = await askConfirm();
            if (!ok || !alive()) {
              put({ status: "idle" });
              return;
            }
          }
          // (b) A large apply needs an explicit confirm.
          if (model.stats.moved > CONFIRM_MOVED_THRESHOLD) {
            put({
              status: "confirming",
              kind: "large",
              moved: model.stats.moved,
              calls: model.stats.calls,
            });
            const ok = await askConfirm();
            if (!ok || !alive()) {
              put({ status: "idle" });
              return;
            }
          }
          // (c) The pre-apply snapshot, in memory and in sessionStorage —
          // but committed only once a rank call actually completes. An
          // apply that turns out to be a no-op (typically a stale re-plan
          // that finds nothing left to move, or a stop before the first
          // call) must not clobber the snapshot an earlier apply left:
          // Undo still means "back to before that apply".
          const taken: UndoSnapshot = {
            version: 1,
            jql: preview.jql,
            before: [...model.before],
          };
          let snapshotCommitted = false;
          commitSnapshot = () => {
            if (snapshotCommitted) return;
            snapshotCommitted = true;
            setSnapshot(taken);
            snapshotStore.set(taken);
          };
        } else {
          const stored = snapshot;
          if (stored === null) {
            put({ status: "idle" });
            return;
          }
          put({ status: "checking" });
          if (!sameIssueSet(stored.before, model.before)) {
            put({ status: "done", result: { kind: "undoUnavailable" } });
            return;
          }
          // The fresh order: what the apply actually left behind.
          const fresh = await runRanker({
            jira,
            storage,
            jql: stored.jql,
            settings: preview.settings,
            signal,
          });
          if (alive()) onPreview(fresh, stored.jql, preview.settings);
          if (!sameIssueSet(stored.before, fresh.before)) {
            put({ status: "done", result: { kind: "undoUnavailable" } });
            return;
          }
          model = fresh;
          plan = planMoves(fresh.before, stored.before);
          isUndo = true;
          undoTarget = stored.before;
          flowJql = stored.jql;
        }

        // (d) Execute, one call at a time, with progress.
        progress.calls = plan.moves.length;
        put({ status: "applying", callIndex: 0, calls: plan.moves.length });
        const executed = await applyPlan({
          jira,
          moves: plan.moves,
          signal,
          onProgress: ({ callIndex, calls }) => {
            progress.completedCalls = callIndex;
            // The first completed call is the moment the apply really
            // changes something: that's when the snapshot becomes the one
            // to undo back to.
            commitSnapshot?.();
            put({ status: "applying", callIndex, calls });
          },
        });
        if (executed.stoppedBy === "error") {
          const error = describeApplyError(executed.error);
          if (error === null) {
            put({ status: "idle" });
          } else {
            stopWithError(
              error,
              executed.completedCalls,
              plan.moves.length,
              isUndo
            );
          }
          return;
        }
        if (executed.stoppedBy === "cancel") {
          put({
            status: "done",
            result: {
              kind: "cancelled",
              completedCalls: executed.completedCalls,
              calls: plan.moves.length,
              ...(isUndo ? { isUndo: true } : {}),
            },
          });
          return;
        }

        // (e) Verify: a fresh read-only run over the new order.
        put({ status: "verifying" });
        const verified = await runRanker({
          jira,
          storage,
          jql: flowJql,
          settings: preview.settings,
          signal,
        });
        if (alive()) onPreview(verified, flowJql, preview.settings);

        // (f) The result and its flag. An undo is done when the order is back
        // to the snapshot's baseline; an apply when the ranker's target is
        // reached.
        const restored =
          isUndo &&
          undoTarget !== null &&
          verified.before.length === undoTarget.length &&
          verified.before.every((key, i) => key === undoTarget[i]);
        const stillMoved = isUndo
          ? verified.before.filter((key, i) => key !== undoTarget?.[i]).length
          : verified.stats.moved;
        if (restored || (!isUndo && verified.stats.moved === 0)) {
          if (isUndo) {
            setSnapshot(null);
            snapshotStore.clear();
          }
          const total = verified.stats.total;
          const calls = executed.completedCalls;
          put({
            status: "done",
            result: isUndo
              ? { kind: "restored", total, calls, failures: executed.failures }
              : {
                  kind: "applied",
                  total,
                  calls,
                  stillMoved: 0,
                  failures: executed.failures,
                },
          });
          if (isUndo) {
            flag(
              "success",
              "Restored the original order",
              `✓ Restored ${total} issues to the order before the apply`
            );
          } else {
            flag(
              "success",
              `Ranked ${total} issues`,
              `✓ Ranked ${total} issues in ${calls} calls — already in order`
            );
          }
        } else if (isUndo) {
          // An undo that didn't get all the way back to the baseline is a
          // failed restore and is reported as one — never as an apply that
          // "left issues out of order". The snapshot is kept, so Undo can
          // be tried again.
          const total = verified.stats.total;
          const calls = executed.completedCalls;
          put({
            status: "done",
            result: {
              kind: "restoreFailed",
              total,
              calls,
              stillMoved,
              failures: executed.failures,
            },
          });
          flag(
            "warning",
            "Undo didn't fully restore the original order",
            `⚠ ${stillMoved} issue${stillMoved === 1 ? "" : "s"} still differ` +
              ` from the order before the apply — you can try Undo again`
          );
        } else {
          const total = verified.stats.total;
          const calls = executed.completedCalls;
          put({
            status: "done",
            result: {
              kind: "applied",
              total,
              calls,
              stillMoved,
              failures: executed.failures,
            },
          });
          flag(
            "warning",
            `${stillMoved} issues still out of order`,
            `⚠ ${stillMoved} issues still out of order after ${calls} rank calls`
          );
        }
      } catch (e) {
        const undoFailed = kind === "undo";
        if (isAbortError(e)) {
          put({
            status: "done",
            result: {
              kind: "cancelled",
              completedCalls: progress.completedCalls,
              calls: progress.calls,
              ...(undoFailed ? { isUndo: true } : {}),
            },
          });
          return;
        }
        const error = describeApplyError(e);
        if (error === null) {
          put({ status: "idle" });
        } else {
          stopWithError(
            error,
            progress.completedCalls,
            progress.calls,
            undoFailed
          );
        }
      } finally {
        if (current.current === controller) current.current = null;
      }
    },
    [jira, storage, onPreview, snapshot, snapshotStore, flag]
  );

  const apply = useCallback(
    (preview: PreviewRef) => flow("apply", preview),
    [flow]
  );
  const undo = useCallback(
    (preview: PreviewRef) => flow("undo", preview),
    [flow]
  );

  const confirm = useCallback(() => {
    const pending = confirmRef.current;
    if (pending === null) return;
    confirmRef.current = null;
    pending.resolve(true);
  }, []);

  const cancel = useCallback(() => {
    const pending = confirmRef.current;
    if (pending !== null) {
      // A pending confirmation: declining ends the flow as cancelled.
      confirmRef.current = null;
      pending.resolve(false);
      return;
    }
    current.current?.abort();
  }, []);

  // A new Run replaces a finished result with its own preview, so the old
  // result message must not linger next to it. Only a "done" state clears;
  // a flow in flight keeps its state (and blocks the Run button anyway).
  const reset = useCallback(() => {
    setState((s) => (s.status === "done" ? { status: "idle" } : s));
  }, []);

  return { state, snapshot, apply, undo, confirm, cancel, reset };
}
