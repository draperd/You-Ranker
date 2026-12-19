import { fireEvent, render, screen } from "@testing-library/react";
import type { ApplyResult, ApplyState } from "../../ranker";
import { ApplyControls, failureText } from "../ApplyControls";

const resultState = (result: ApplyResult): ApplyState => ({
  status: "done",
  result,
});

describe("ApplyControls", () => {
  it("renders nothing while idle", () => {
    const { container } = render(
      <ApplyControls
        state={{ status: "idle" }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the checking and verifying phases", () => {
    render(
      <ApplyControls
        state={{ status: "checking" }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Checking the current order…"
    );
  });

  it("shows the verifying phase", () => {
    render(
      <ApplyControls
        state={{ status: "verifying" }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Verifying the new order…"
    );
  });

  it("shows the progress and a Cancel button while applying", () => {
    const onCancel = vi.fn();
    render(
      <ApplyControls
        state={{ status: "applying", callIndex: 3, calls: 7 }}
        onConfirm={vi.fn()}
        onCancel={onCancel}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-progress")).toHaveTextContent(
      "Ranking… call 3 of 7"
    );
    fireEvent.click(screen.getByTestId("apply-cancel"));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("announces the calls before the first completes", () => {
    render(
      <ApplyControls
        state={{ status: "applying", callIndex: 0, calls: 4 }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-progress")).toHaveTextContent(
      "Ranking… 4 rank calls"
    );
  });

  it("confirms a large apply, with Apply and Cancel", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ApplyControls
        state={{
          status: "confirming",
          kind: "large",
          moved: 149,
          calls: 3,
        }}
        onConfirm={onConfirm}
        onCancel={onCancel}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "This will move 149 issues, in 3 rank calls."
    );
    fireEvent.click(screen.getByTestId("apply-confirm-yes"));
    expect(onConfirm).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId("apply-confirm-no"));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("confirms a stale re-plan with the new move count", () => {
    render(
      <ApplyControls
        state={{
          status: "confirming",
          kind: "stale",
          moved: 11,
          calls: 4,
        }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "The order changed since the preview — 11 moves now, in 4 rank calls."
    );
  });

  it("shows the success result", () => {
    render(
      <ApplyControls
        state={resultState({
          kind: "applied",
          total: 18,
          calls: 4,
          stillMoved: 0,
          failures: [],
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "✓ Ranked 18 issues in 4 calls — already in order"
    );
  });

  it("shows the per-issue failures with a Run again action", () => {
    const onRunAgain = vi.fn();
    render(
      <ApplyControls
        state={resultState({
          kind: "applied",
          total: 18,
          calls: 4,
          stillMoved: 2,
          failures: [
            {
              issueKey: "YR-6",
              status: 400,
              errors: ["Injected rank failure"],
            },
          ],
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={onRunAgain}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "⚠ 2 issues still out of order"
    );
    expect(screen.getByTestId("apply-failures")).toHaveTextContent(
      "YR-6 — Injected rank failure"
    );
    fireEvent.click(screen.getByRole("button", { name: "Run again" }));
    expect(onRunAgain).toHaveBeenCalledOnce();
  });

  it("shows a stop with how far it got", () => {
    render(
      <ApplyControls
        state={resultState({
          kind: "cancelled",
          completedCalls: 1,
          calls: 4,
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "Stopped after 1 of 4 rank calls"
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "Run the ranker again to plan the rest."
    );
  });

  it("shows a stopped undo as an undo, pointing back at Undo", () => {
    render(
      <ApplyControls
        state={resultState({
          kind: "cancelled",
          completedCalls: 1,
          calls: 4,
          isUndo: true,
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "Stopped after 1 of 4 rank calls"
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "The undo calls that completed are already in Jira. Try Undo again to finish restoring the original order."
    );
  });

  it("shows the permission message for a rank 403", () => {
    render(
      <ApplyControls
        state={resultState({
          kind: "error",
          error: {
            title: "Jira refused to rank the issues",
            messages: [
              "You need the Schedule issues permission (Jira's rank permission) in the projects of the issues being ranked.",
            ],
          },
          completedCalls: 0,
          calls: 1,
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "You need the Schedule issues permission (Jira's rank permission) in the projects of the issues being ranked."
    );
    // Nothing was applied, so there is no applied-calls line.
    expect(screen.getByTestId("apply-result")).not.toHaveTextContent(
      "rank calls were applied"
    );
  });

  it("shows how many calls were applied before an error stop", () => {
    render(
      <ApplyControls
        state={resultState({
          kind: "error",
          error: {
            title: "Jira refused to rank the issues",
            messages: [
              "You need the Schedule issues permission (Jira's rank permission) in the projects of the issues being ranked.",
            ],
          },
          completedCalls: 2,
          calls: 4,
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "2 of 4 rank calls were applied before the error. Run the ranker again to plan the rest."
    );
  });

  it("names an undo stopped by an error and counts its calls as undo calls", () => {
    render(
      <ApplyControls
        state={resultState({
          kind: "error",
          error: {
            title: "Jira refused to rank the issues",
            messages: [
              "You need the Schedule issues permission (Jira's rank permission) in the projects of the issues being ranked.",
            ],
          },
          completedCalls: 2,
          calls: 4,
          isUndo: true,
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "Undo failed: Jira refused to rank the issues"
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "2 of 4 undo rank calls completed before the error. Try Undo again to finish restoring the original order."
    );
  });

  it("shows the restored result and the set-changed explanation", () => {
    render(
      <ApplyControls
        state={resultState({
          kind: "restored",
          total: 18,
          calls: 4,
          failures: [],
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "✓ Restored 18 issues to the order before the apply"
    );
  });

  it("shows a failed restore as a failed undo, with its failures", () => {
    render(
      <ApplyControls
        state={resultState({
          kind: "restoreFailed",
          total: 18,
          calls: 4,
          stillMoved: 2,
          failures: [
            {
              issueKey: "YR-6",
              status: 400,
              errors: ["Injected rank failure"],
            },
          ],
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "⚠ Undo didn't fully restore the original order"
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "2 issues still differ from the order before the apply. The undo calls that completed are in Jira — try Undo again to finish restoring it."
    );
    expect(screen.getByTestId("apply-failures")).toHaveTextContent(
      "YR-6 — Injected rank failure"
    );
  });

  it("explains a set change and an unavailable undo", () => {
    const { rerender } = render(
      <ApplyControls
        state={resultState({ kind: "setChanged" })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "The issues changed since the preview"
    );
    rerender(
      <ApplyControls
        state={resultState({ kind: "undoUnavailable" })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRunAgain={vi.fn()}
      />
    );
    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "Undo isn't available"
    );
  });

  it("formats a failure as KEY — message", () => {
    expect(
      failureText({ issueKey: "YR-6", status: 400, errors: ["Nope", "Bad"] })
    ).toBe("YR-6 — Nope; Bad");
    expect(failureText({ issueKey: "YR-6", status: 403, errors: [] })).toBe(
      "YR-6 — HTTP 403"
    );
  });
});
