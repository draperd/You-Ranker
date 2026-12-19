import { act, renderHook, waitFor } from "@testing-library/react";
import { createFakeForgeClient } from "../../test-support/fakeForgeClient";
import type { ForgeClient } from "../../forge";
import { JiraApiError, type JiraApi, type SearchResult } from "../../jira";
import { planMoves } from "../../ranking";
import { createMemoryBackend } from "../../storage";
import { DEFAULT_SETTINGS } from "../settings";
import { runRanker, type PreviewModel } from "../runRanker";
import { useApply, type PreviewRef } from "../useApply";
import { createUndoSnapshotStore } from "../undoSnapshot";
import { RANK_OK, fakeJira, issue, memoryStorage, scriptedRank } from "./fakes";

const outOfOrder = [
  issue({ key: "A-1", category: "new" }),
  issue({ key: "A-2", category: "done" }),
];
const inOrder = [outOfOrder[1]!, outOfOrder[0]!];

const JQL = "project = A";

/** A hand-built preview model: only before/after/plan/stats matter here. */
function previewModel(before: string[], after: string[]): PreviewModel {
  const plan = planMoves(before, after);
  return {
    issues: {},
    before,
    after,
    plan,
    result: {
      order: after,
      skipped: [],
      inversions: [],
      brokenLinks: [],
      externalBlockers: [],
      pulledUp: [],
    },
    truncated: false,
    stats: {
      total: before.length,
      moved: plan.movedKeys.length,
      calls: plan.moves.length,
      changelogFetched: 0,
      cacheHits: 0,
    },
    warnings: [],
  };
}

type SetupOptions = {
  /** What searchIssues returns; defaults to the out-of-order pair. */
  search?: () => SearchResult;
  /** What the mock Jira's order becomes once a rank call completes. */
  applied?: typeof inOrder;
  steps?: Parameters<typeof scriptedRank>[0];
  snapshotStore?: ReturnType<typeof createUndoSnapshotStore>;
  /** Runs inside rankIssues after each scripted call resolves. */
  betweenCalls?: () => void;
};

/**
 * A fake Jira whose search answers from a mutable box, and whose rankIssues
 * flips the box to `applied` after each call — the mock Jira's semantics.
 */
function setupJira({
  search,
  applied,
  steps,
  betweenCalls,
}: SetupOptions = {}) {
  const box: { issues: typeof outOfOrder } = { issues: outOfOrder };
  const script = scriptedRank(steps);
  const rankIssues: JiraApi["rankIssues"] = async (req) => {
    const result = await script.fn(req);
    betweenCalls?.();
    if (applied && result.ok) box.issues = applied;
    return result;
  };
  const jira = fakeJira({ issues: outOfOrder, rankIssues });
  jira.searchIssues.mockImplementation(
    async () => search?.() ?? { issues: box.issues, truncated: false }
  );
  return { jira, script, box };
}

function setup(options: SetupOptions = {}) {
  const { client } = createFakeForgeClient();
  const { jira, script, box } = setupJira(options);
  const storage = memoryStorage();
  const snapshotStore =
    options.snapshotStore ??
    createUndoSnapshotStore({
      cloudId: "c1",
      accountId: "a1",
      backend: null,
    });
  const onPreview = vi.fn();
  const showFlag = vi.mocked(client.showFlag) as ForgeClient["showFlag"];
  const hook = renderHook(() =>
    useApply({ jira, storage, showFlag, onPreview, snapshotStore })
  );
  const previewOf = async (): Promise<PreviewRef> => {
    const model = await runRanker({
      jira,
      storage,
      jql: JQL,
      settings: DEFAULT_SETTINGS,
    });
    return { model, jql: JQL, settings: DEFAULT_SETTINGS };
  };
  return {
    jira,
    script,
    box,
    client,
    storage,
    snapshotStore,
    onPreview,
    showFlag,
    previewOf,
    ...hook,
  };
}

describe("useApply", () => {
  it("applies a fresh preview, verifies it and flags success", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    expect(preview.model.stats.moved).toBe(1);

    await act(() => s.result.current.apply(preview));
    const { state } = s.result.current;
    expect(state).toEqual({
      status: "done",
      result: {
        kind: "applied",
        total: 2,
        calls: 1,
        stillMoved: 0,
        failures: [],
      },
    });
    // The single planned move went to Jira, sequentially.
    expect(s.script.requests).toEqual(preview.model.plan.moves);
    // The snapshot of the pre-apply order is kept for Undo.
    expect(s.result.current.snapshot).toEqual({
      version: 1,
      jql: JQL,
      before: ["A-1", "A-2"],
    });
    // The verify re-run's model became the preview.
    expect(s.onPreview).toHaveBeenCalled();
    expect(s.showFlag).toHaveBeenCalledWith(
      expect.objectContaining({ type: "success" })
    );
  });

  it("reports the per-issue failures of a 207 with a warning flag", async () => {
    const s = setup({
      applied: inOrder,
      steps: [
        {
          result: {
            ok: false,
            failures: [
              {
                issueKey: "A-2",
                status: 400,
                errors: ["Injected rank failure"],
              },
            ],
          },
        },
      ],
    });
    const preview = await s.previewOf();
    await act(() => s.result.current.apply(preview));
    const { state } = s.result.current;
    if (state.status !== "done") throw new Error("not done");
    // A-2 failed to move, so the verify run finds it out of order.
    expect(state.result).toMatchObject({ kind: "applied", stillMoved: 1 });
    expect(state.result.kind === "applied" && state.result.failures).toEqual([
      { issueKey: "A-2", status: 400, errors: ["Injected rank failure"] },
    ]);
    expect(s.showFlag).toHaveBeenCalledWith(
      expect.objectContaining({ type: "warning" })
    );
  });

  it("re-plans and asks when the order changed since the preview", async () => {
    // Between the preview and Apply, someone else swaps the two issues.
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    s.box.issues = inOrder;

    let done!: Promise<void>;
    act(() => {
      done = s.result.current.apply(preview);
    });
    await waitFor(() =>
      expect(s.result.current.state).toMatchObject({
        status: "confirming",
        kind: "stale",
      })
    );
    // The re-planned preview replaced the old one.
    expect(s.onPreview).toHaveBeenCalledTimes(1);
    const [freshModel] = s.onPreview.mock.calls[0]!;
    expect(freshModel.stats.moved).toBe(0);

    await act(async () => {
      s.result.current.confirm();
      await done;
    });
    expect(s.result.current.state).toMatchObject({
      status: "done",
      result: { kind: "applied", stillMoved: 0 },
    });
    // Nothing needed to move, so nothing was ranked.
    expect(s.script.stats.calls).toBe(0);
  });

  it("keeps the earlier snapshot when a stale re-plan finds nothing to move", async () => {
    // Apply once: the snapshot now holds that apply's pre-apply order.
    const s = setup({ applied: inOrder });
    const first = await s.previewOf();
    await act(() => s.result.current.apply(first));
    expect(s.result.current.snapshot).toEqual({
      version: 1,
      jql: JQL,
      before: ["A-1", "A-2"],
    });
    expect(s.script.stats.calls).toBe(1);

    // A second preview (someone jumbled the order again), then someone else
    // ranks it to the target before Apply: the stale re-plan finds 0 moves,
    // so the apply is a no-op and must not clobber the snapshot.
    s.box.issues = outOfOrder;
    const second = await s.previewOf();
    expect(second.model.stats.moved).toBe(1);
    s.box.issues = inOrder;

    let done!: Promise<void>;
    act(() => {
      done = s.result.current.apply(second);
    });
    await waitFor(() =>
      expect(s.result.current.state).toMatchObject({
        status: "confirming",
        kind: "stale",
      })
    );
    await act(async () => {
      s.result.current.confirm();
      await done;
    });
    expect(s.result.current.state).toMatchObject({
      status: "done",
      result: { kind: "applied", stillMoved: 0, calls: 0 },
    });
    // No rank call ran, so the first apply's snapshot survives for Undo.
    expect(s.script.stats.calls).toBe(1);
    expect(s.result.current.snapshot).toEqual({
      version: 1,
      jql: JQL,
      before: ["A-1", "A-2"],
    });
  });

  it("keeps the earlier snapshot when the apply stops before any call", async () => {
    // The snapshot an earlier apply left, loaded at mount.
    const backend = createMemoryBackend();
    const snapshotStore = createUndoSnapshotStore({
      cloudId: "c1",
      accountId: "a1",
      backend,
    });
    snapshotStore.set({ version: 1, jql: JQL, before: ["A-2", "A-1"] });
    const s = setup({
      snapshotStore,
      steps: [
        {
          error: new JiraApiError(
            "Forbidden",
            403,
            "/rest/agile/1.0/issue/rank",
            ["You do not have permission to manage issues"]
          ),
        },
      ],
    });
    const preview = await s.previewOf();
    await act(() => s.result.current.apply(preview));
    expect(s.result.current.state).toMatchObject({
      status: "done",
      result: { kind: "error", completedCalls: 0 },
    });
    // The first rank call threw, so nothing was applied and the earlier
    // apply's snapshot survives for Undo.
    expect(s.result.current.snapshot).toEqual({
      version: 1,
      jql: JQL,
      before: ["A-2", "A-1"],
    });
  });

  it("declining the stale confirm goes back to idle", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    s.box.issues = inOrder;

    let done!: Promise<void>;
    act(() => {
      done = s.result.current.apply(preview);
    });
    await waitFor(() =>
      expect(s.result.current.state).toMatchObject({ status: "confirming" })
    );
    await act(async () => {
      s.result.current.cancel();
      await done;
    });
    expect(s.result.current.state).toEqual({ status: "idle" });
    expect(s.script.stats.calls).toBe(0);
  });

  it("replaces the preview and stops when the issue set changed", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    s.box.issues = [
      ...outOfOrder,
      issue({ key: "A-3", category: "indeterminate" }),
    ];

    await act(() => s.result.current.apply(preview));
    expect(s.result.current.state).toEqual({
      status: "done",
      result: { kind: "setChanged" },
    });
    expect(s.onPreview).toHaveBeenCalledTimes(1);
    expect(s.script.stats.calls).toBe(0);
    expect(s.result.current.snapshot).toBeNull();
  });

  it("asks for confirmation when more than 100 issues move", async () => {
    // 150 same-tier issues: the plan moves 149 of them, in 3 calls.
    const keys = Array.from({ length: 150 }, (_, i) => `A-${i + 1}`);
    const before = keys.map((key) => issue({ key }));
    const after = [...before].reverse();
    const s = setup({
      search: () => ({ issues: before, truncated: false }),
      applied: after,
    });
    const model = previewModel(keys, [...keys].reverse());
    expect(model.stats.moved).toBe(149);
    expect(model.stats.calls).toBe(3);

    let done!: Promise<void>;
    act(() => {
      done = s.result.current.apply({
        model,
        jql: JQL,
        settings: DEFAULT_SETTINGS,
      });
    });
    await waitFor(() =>
      expect(s.result.current.state).toEqual({
        status: "confirming",
        kind: "large",
        moved: 149,
        calls: 3,
      })
    );
    expect(s.script.stats.calls).toBe(0);

    await act(async () => {
      s.result.current.confirm();
      await done;
    });
    expect(s.result.current.state).toMatchObject({
      status: "done",
      result: { kind: "applied", calls: 3, stillMoved: 0 },
    });
  });

  it("cancels between rank calls, keeping the completed ones", async () => {
    const keys = Array.from({ length: 130 }, (_, i) => `A-${i + 1}`);
    const issues = keys.map((key) => issue({ key }));
    const after = [...issues].reverse();
    let cancelled = false;
    const s = setup({
      search: () => ({ issues, truncated: false }),
      applied: after,
      // Cancel once two of the three calls have completed; the executor
      // stops before the third.
      betweenCalls: () => {
        if (s.script.stats.calls === 2 && !cancelled) {
          cancelled = true;
          act(() => s.result.current.cancel());
        }
      },
    });
    const model = previewModel(keys, [...keys].reverse());

    let done!: Promise<void>;
    act(() => {
      done = s.result.current.apply({
        model,
        jql: JQL,
        settings: DEFAULT_SETTINGS,
      });
    });
    // 129 moves is large, so confirm it first.
    await waitFor(() =>
      expect(s.result.current.state).toMatchObject({
        status: "confirming",
        kind: "large",
      })
    );
    await act(async () => {
      s.result.current.confirm();
      await done;
    });
    expect(s.result.current.state).toEqual({
      status: "done",
      result: { kind: "cancelled", completedCalls: 2, calls: 3 },
    });
    expect(s.script.stats.calls).toBe(2);
    // The snapshot stays: the partial apply can still be undone.
    expect(s.result.current.snapshot).not.toBeNull();
  });

  it("stops with the permission message on a 403", async () => {
    const s = setup({
      applied: inOrder,
      steps: [
        {
          error: new JiraApiError(
            "Forbidden",
            403,
            "/rest/agile/1.0/issue/rank",
            ["You do not have permission to manage issues"]
          ),
        },
      ],
    });
    const preview = await s.previewOf();
    await act(() => s.result.current.apply(preview));
    const { state } = s.result.current;
    expect(state).toEqual({
      status: "done",
      result: {
        kind: "error",
        error: {
          title: "Jira refused to rank the issues",
          messages: [
            expect.stringMatching(/Schedule issues permission/),
            expect.stringMatching(
              /Jira answered HTTP 403 for \/rest\/agile\/1\.0\/issue\/rank/
            ),
            "Jira said: You do not have permission to manage issues",
          ],
        },
        completedCalls: 0,
        calls: 1,
      },
    });
    expect(s.showFlag).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error" })
    );
  });

  it("does not explain a stale-check search 403 as the rank permission", async () => {
    const s = setup({ applied: inOrder });
    // The preview was built fine; the stale-check search now refuses.
    s.jira.searchIssues.mockImplementation(async () => {
      throw new JiraApiError("Forbidden", 403, "/rest/api/3/search/jql", [
        "Forbidden",
      ]);
    });
    const model = previewModel(["A-1", "A-2"], ["A-2", "A-1"]);
    await act(() =>
      s.result.current.apply({ model, jql: JQL, settings: DEFAULT_SETTINGS })
    );
    expect(s.result.current.state).toEqual({
      status: "done",
      result: {
        kind: "error",
        error: {
          title: "Jira refused access",
          messages: [
            expect.stringMatching(/Browse projects/),
            expect.stringMatching(
              /Jira answered HTTP 403 for \/rest\/api\/3\/search\/jql/
            ),
            "Jira said: Forbidden",
          ],
        },
        completedCalls: 0,
        calls: 0,
      },
    });
    expect(s.showFlag).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "error",
        title: "Jira refused access",
        description: expect.stringContaining("Browse projects"),
      })
    );
  });

  it("reports the calls applied before an error stop", async () => {
    // 129 moves over 3 calls; the second call throws a 403, so the apply
    // stops with the first call already in Jira.
    const keys = Array.from({ length: 130 }, (_, i) => `A-${i + 1}`);
    const issues = keys.map((key) => issue({ key }));
    const s = setup({
      search: () => ({ issues, truncated: false }),
      applied: [...issues].reverse(),
      steps: [
        RANK_OK,
        {
          error: new JiraApiError(
            "Forbidden",
            403,
            "/rest/agile/1.0/issue/rank",
            ["You do not have permission to manage issues"]
          ),
        },
      ],
    });
    const model = previewModel(keys, [...keys].reverse());

    let done!: Promise<void>;
    act(() => {
      done = s.result.current.apply({
        model,
        jql: JQL,
        settings: DEFAULT_SETTINGS,
      });
    });
    await waitFor(() =>
      expect(s.result.current.state).toMatchObject({
        status: "confirming",
        kind: "large",
      })
    );
    await act(async () => {
      s.result.current.confirm();
      await done;
    });
    expect(s.result.current.state).toEqual({
      status: "done",
      result: {
        kind: "error",
        error: {
          title: "Jira refused to rank the issues",
          messages: [
            expect.stringMatching(/Schedule issues permission/),
            expect.stringMatching(
              /Jira answered HTTP 403 for \/rest\/agile\/1\.0\/issue\/rank/
            ),
            "Jira said: You do not have permission to manage issues",
          ],
        },
        completedCalls: 1,
        calls: 3,
      },
    });
    // The flag says how much was applied, not just that it failed.
    expect(s.showFlag).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "error",
        description: expect.stringContaining(
          "1 of 3 rank calls were applied before the error"
        ),
      })
    );
  });

  it("reset clears a finished result but keeps the snapshot", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    await act(() => s.result.current.apply(preview));
    expect(s.result.current.state.status).toBe("done");

    act(() => s.result.current.reset());
    expect(s.result.current.state).toEqual({ status: "idle" });
    // The snapshot survives: the partial apply can still be undone.
    expect(s.result.current.snapshot).not.toBeNull();

    // Resetting again (e.g. a Run from the idle state) is a no-op.
    act(() => s.result.current.reset());
    expect(s.result.current.state).toEqual({ status: "idle" });
  });

  it("undoes an apply back to the snapshot's order", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    await act(() => s.result.current.apply(preview));
    expect(s.result.current.snapshot).not.toBeNull();
    const applied = s.onPreview.mock.calls.at(-1)?.[0] as PreviewModel;
    expect(applied.before).toEqual(["A-2", "A-1"]);

    // The mock Jira's order flips back once the undo's rank call runs.
    s.box.issues = inOrder;
    const undoRank: JiraApi["rankIssues"] = async (req) => {
      const result = await s.script.fn(req);
      s.box.issues = outOfOrder;
      return result;
    };
    s.jira.rankIssues = undoRank;

    await act(() =>
      s.result.current.undo({
        model: applied,
        jql: JQL,
        settings: DEFAULT_SETTINGS,
      })
    );
    expect(s.result.current.state).toEqual({
      status: "done",
      result: { kind: "restored", total: 2, calls: 1, failures: [] },
    });
    // The undo planned back to the baseline.
    expect(s.script.requests.at(-1)).toEqual({
      issues: ["A-1"],
      rankBeforeIssue: "A-2",
    });
    // Undo consumed the snapshot.
    expect(s.result.current.snapshot).toBeNull();
    expect(s.showFlag).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "success" })
    );
  });

  it("reports an undo that didn't restore as a failed restore", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    await act(() => s.result.current.apply(preview));
    expect(s.result.current.snapshot).not.toBeNull();
    const applied = s.onPreview.mock.calls.at(-1)?.[0] as PreviewModel;
    expect(applied.before).toEqual(["A-2", "A-1"]);

    // The undo's rank call answers a 207 for A-2 and moves nothing, so the
    // order stays as the apply left it: the undo failed to restore.
    s.jira.rankIssues = async (req) => {
      await s.script.fn(req);
      return {
        ok: false,
        failures: [
          { issueKey: "A-2", status: 400, errors: ["Injected rank failure"] },
        ],
      };
    };

    await act(() =>
      s.result.current.undo({
        model: applied,
        jql: JQL,
        settings: DEFAULT_SETTINGS,
      })
    );
    expect(s.result.current.state).toEqual({
      status: "done",
      result: {
        kind: "restoreFailed",
        total: 2,
        calls: 1,
        stillMoved: 2,
        failures: [
          { issueKey: "A-2", status: 400, errors: ["Injected rank failure"] },
        ],
      },
    });
    // The flag names the failed restore, not an apply's "out of order".
    expect(s.showFlag).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "warning",
        title: "Undo didn't fully restore the original order",
      })
    );
    // The snapshot survives: Undo can be tried again.
    expect(s.result.current.snapshot).toEqual({
      version: 1,
      jql: JQL,
      before: ["A-1", "A-2"],
    });
  });

  it("reports an undo stopped by an error as a failed undo", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    await act(() => s.result.current.apply(preview));
    const applied = s.onPreview.mock.calls.at(-1)?.[0] as PreviewModel;

    s.jira.rankIssues = async () => {
      throw new JiraApiError("Forbidden", 403, "/rest/agile/1.0/issue/rank", [
        "You do not have permission to manage issues",
      ]);
    };

    await act(() =>
      s.result.current.undo({
        model: applied,
        jql: JQL,
        settings: DEFAULT_SETTINGS,
      })
    );
    expect(s.result.current.state).toEqual({
      status: "done",
      result: {
        kind: "error",
        error: {
          title: "Jira refused to rank the issues",
          messages: [
            expect.stringMatching(/Schedule issues permission/),
            expect.stringMatching(
              /Jira answered HTTP 403 for \/rest\/agile\/1\.0\/issue\/rank/
            ),
            "Jira said: You do not have permission to manage issues",
          ],
        },
        completedCalls: 0,
        calls: 1,
        isUndo: true,
      },
    });
    // The flag names the undo, and the snapshot is kept for a retry.
    expect(s.showFlag).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "error",
        title: "Undo failed: Jira refused to rank the issues",
      })
    );
    expect(s.result.current.snapshot).not.toBeNull();
  });

  it("explains when undo's issue set no longer matches the snapshot", async () => {
    // The snapshot (loaded at mount) holds a different issue set than the
    // preview, so undo refuses instead of restoring a mixed order.
    const backend = createMemoryBackend();
    const snapshotStore = createUndoSnapshotStore({
      cloudId: "c1",
      accountId: "a1",
      backend,
    });
    snapshotStore.set({ version: 1, jql: JQL, before: ["A-1", "A-2", "A-9"] });
    const s = setup({ snapshotStore });
    const preview = await s.previewOf();
    expect(s.result.current.snapshot).toEqual({
      version: 1,
      jql: JQL,
      before: ["A-1", "A-2", "A-9"],
    });

    await act(() => s.result.current.undo(preview));
    expect(s.result.current.state).toEqual({
      status: "done",
      result: { kind: "undoUnavailable" },
    });
    expect(s.script.stats.calls).toBe(0);
  });

  it("ignores undo with no snapshot", async () => {
    const s = setup();
    const preview = await s.previewOf();
    await act(() => s.result.current.undo(preview));
    expect(s.result.current.state).toEqual({ status: "idle" });
    expect(s.script.stats.calls).toBe(0);
  });

  it("ignores a second apply while one is in flight", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    let first!: Promise<void>;
    act(() => {
      first = s.result.current.apply(preview);
    });
    await act(() => s.result.current.apply(preview));
    await act(() => first);
    expect(s.script.stats.calls).toBe(1);
  });

  it("aborts on unmount", async () => {
    const s = setup({ applied: inOrder });
    const preview = await s.previewOf();
    let done!: Promise<void>;
    act(() => {
      done = s.result.current.apply(preview);
    });
    s.unmount();
    await done;
    // No further flag or preview after unmount.
    expect(s.showFlag).not.toHaveBeenCalled();
  });
});
