import { render, screen } from "@testing-library/react";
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
