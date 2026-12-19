import { fireEvent, render, screen } from "@testing-library/react";
import { PHASE_TEXT, PreviewSummary, summaryText } from "../PreviewSummary";

const stats = (moved: number, calls: number) => ({
  total: 19,
  moved,
  calls,
  changelogFetched: 0,
  cacheHits: 0,
});

describe("PreviewSummary", () => {
  it("summarises the preview", () => {
    render(<PreviewSummary stats={stats(7, 3)} />);
    expect(screen.getByTestId("preview-summary")).toHaveTextContent(
      "19 issues · 7 to move · 3 rank calls"
    );
  });

  it("says when nothing needs to move", () => {
    render(<PreviewSummary stats={stats(0, 0)} />);
    expect(screen.getByRole("status")).toHaveTextContent("✓ Already in order");
  });

  it("shows the phase while running", () => {
    render(<PreviewSummary phase="changelog" />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Reading status history…"
    );
  });

  it("has a text for every phase", () => {
    expect(Object.keys(PHASE_TEXT)).toEqual([
      "metadata",
      "search",
      "changelog",
      "rank",
      "plan",
    ]);
    expect(summaryText(stats(1, 1))).toBe(
      "19 issues · 1 to move · 1 rank calls"
    );
  });
});

describe("PreviewSummary actions", () => {
  it("shows no action buttons by default", () => {
    render(<PreviewSummary stats={stats(7, 3)} />);
    expect(screen.queryByTestId("apply-button")).not.toBeInTheDocument();
    expect(screen.queryByTestId("undo-button")).not.toBeInTheDocument();
  });

  it("disables Apply when nothing needs to move", () => {
    render(<PreviewSummary stats={stats(0, 0)} onApply={vi.fn()} />);
    expect(screen.getByTestId("apply-button")).toBeDisabled();
  });

  it("fires onApply when something moves", () => {
    const onApply = vi.fn();
    render(<PreviewSummary stats={stats(7, 3)} onApply={onApply} />);
    fireEvent.click(screen.getByTestId("apply-button"));
    expect(onApply).toHaveBeenCalledOnce();
  });

  it("disables the actions while a flow is in flight", () => {
    render(
      <PreviewSummary
        stats={stats(7, 3)}
        applyBusy
        onApply={vi.fn()}
        undo={{ sameSet: true, onUndo: vi.fn() }}
      />
    );
    expect(screen.getByTestId("apply-button")).toBeDisabled();
    expect(screen.getByTestId("undo-button")).toBeDisabled();
  });

  it("keeps the actions enabled while idle", () => {
    render(
      <PreviewSummary
        stats={stats(7, 3)}
        applyBusy={false}
        onApply={vi.fn()}
        undo={{ sameSet: true, onUndo: vi.fn() }}
      />
    );
    expect(screen.getByTestId("apply-button")).toBeEnabled();
    expect(screen.getByTestId("undo-button")).toBeEnabled();
  });

  it("offers Undo while the issue set matches the snapshot", () => {
    const onUndo = vi.fn();
    render(
      <PreviewSummary stats={stats(1, 1)} undo={{ sameSet: true, onUndo }} />
    );
    fireEvent.click(screen.getByTestId("undo-button"));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("undo-explanation")).not.toBeInTheDocument();
  });

  it("disables Undo with an explanation when the sets differ", () => {
    render(
      <PreviewSummary
        stats={stats(1, 1)}
        undo={{ sameSet: false, onUndo: vi.fn() }}
      />
    );
    expect(screen.getByTestId("undo-button")).toBeDisabled();
    expect(screen.getByTestId("undo-explanation")).toHaveTextContent(
      /issues changed since the apply/
    );
  });
});
