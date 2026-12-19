import { JiraApiError } from "../../jira";
import { applyMoves, planMoves } from "../../ranking";
import { applyPlan, compareBaselines, type ApplyProgress } from "../applyPlan";
import {
  RANK_OK,
  rankFailure,
  scriptedRank,
  type ScriptedRankStep,
} from "./fakes";

const move = (
  issues: string[],
  anchor: { rankAfterIssue: string } | { rankBeforeIssue: string }
) => ({ issues, ...anchor });

const okMoves = [
  move(["A-1"], { rankBeforeIssue: "A-2" }),
  move(["A-3", "A-4"], { rankAfterIssue: "A-2" }),
  move(["A-5"], { rankAfterIssue: "A-4" }),
];

/** Runs applyPlan over `steps` and collects the progress events. */
async function run(
  moves: ReturnType<typeof move>[],
  steps: readonly ScriptedRankStep[] = [],
  signal?: AbortSignal
) {
  const script = scriptedRank(steps);
  const progress: ApplyProgress[] = [];
  const result = await applyPlan({
    jira: { rankIssues: script.fn },
    moves,
    signal,
    onProgress: (p) => progress.push(p),
  });
  return { script, progress, result };
}

describe("applyPlan", () => {
  it("makes the calls sequentially, one in flight at a time", async () => {
    const { script, result } = await run(okMoves);
    // Every call defers one microtask, so a parallel implementation would
    // show more than one in flight.
    expect(script.stats.maxInFlight).toBe(1);
    expect(script.stats.calls).toBe(3);
    expect(script.requests).toEqual([
      { issues: ["A-1"], rankBeforeIssue: "A-2" },
      { issues: ["A-3", "A-4"], rankAfterIssue: "A-2" },
      { issues: ["A-5"], rankAfterIssue: "A-4" },
    ]);
    expect(result).toEqual({ completedCalls: 3, failures: [] });
  });

  it("fires progress in order with the issues attempted so far", async () => {
    const { progress } = await run(okMoves);
    expect(progress).toEqual([
      { callIndex: 1, calls: 3, movedSoFar: 1 },
      { callIndex: 2, calls: 3, movedSoFar: 3 },
      { callIndex: 3, calls: 3, movedSoFar: 4 },
    ]);
  });

  it("collects 207 failures and continues with the next call", async () => {
    const { script, result, progress } = await run(okMoves, [
      RANK_OK,
      rankFailure("A-3", ["Injected rank failure"]),
      RANK_OK,
    ]);
    expect(script.stats.calls).toBe(3);
    expect(result).toEqual({
      completedCalls: 3,
      failures: [
        { issueKey: "A-3", status: 400, errors: ["Injected rank failure"] },
      ],
    });
    // The failed issue still counts as attempted.
    expect(progress[1]).toEqual({ callIndex: 2, calls: 3, movedSoFar: 3 });
  });

  it("stops at a thrown JiraApiError, keeping what completed", async () => {
    const { script, result } = await run(okMoves, [
      RANK_OK,
      {
        error: new JiraApiError("Forbidden", 403, "/rest/agile/1.0/issue/rank"),
      },
    ]);
    expect(script.stats.calls).toBe(2);
    expect(result.completedCalls).toBe(1);
    expect(result.stoppedBy).toBe("error");
    expect(result.error).toBeInstanceOf(JiraApiError);
  });

  it("makes zero calls for an empty plan", async () => {
    const { script, result, progress } = await run([]);
    expect(script.stats.calls).toBe(0);
    expect(result).toEqual({ completedCalls: 0, failures: [] });
    expect(progress).toEqual([]);
  });
});

describe("applyPlan cancel", () => {
  it("stops between calls when the signal aborts after the first call", async () => {
    const script = scriptedRank([RANK_OK]);
    const controller = new AbortController();
    const progress: ApplyProgress[] = [];
    const promise = applyPlan({
      jira: { rankIssues: script.fn },
      moves: okMoves,
      signal: controller.signal,
      onProgress: (p) => {
        progress.push(p);
        // Abort once the first call reports progress.
        controller.abort();
      },
    });
    const result = await promise;
    expect(result).toEqual({
      completedCalls: 1,
      failures: [],
      stoppedBy: "cancel",
    });
    expect(script.stats.calls).toBe(1);
    expect(progress).toEqual([{ callIndex: 1, calls: 3, movedSoFar: 1 }]);
  });
});

describe("compareBaselines", () => {
  it("returns fresh for the same keys in the same order", () => {
    expect(compareBaselines(["A-1", "A-2", "A-3"], ["A-1", "A-2", "A-3"])).toBe(
      "fresh"
    );
  });

  it("returns orderChanged for the same set in a different order", () => {
    expect(compareBaselines(["A-1", "A-2", "A-3"], ["A-2", "A-1", "A-3"])).toBe(
      "orderChanged"
    );
  });

  it("returns setChanged for a different key set", () => {
    expect(compareBaselines(["A-1", "A-2"], ["A-1", "A-3"])).toBe("setChanged");
    expect(compareBaselines(["A-1", "A-2"], ["A-1", "A-2", "A-3"])).toBe(
      "setChanged"
    );
    expect(compareBaselines([], ["A-1"])).toBe("setChanged");
    expect(compareBaselines([], [])).toBe("fresh");
  });
});

describe("undo plan construction", () => {
  it("planMoves(after, before) round-trips through applyMoves", () => {
    const before = ["A-1", "A-2", "A-3", "A-4", "A-5"];
    const after = ["A-4", "A-2", "A-5", "A-1", "A-3"];
    const plan = planMoves(before, after);
    expect(applyMoves(before, plan.moves)).toEqual(after);
    // Undo: planning back from after to before restores the baseline.
    const undoPlan = planMoves(after, before);
    expect(applyMoves(after, undoPlan.moves)).toEqual(before);
    expect(undoPlan.movedKeys).toHaveLength(plan.movedKeys.length);
  });
});
