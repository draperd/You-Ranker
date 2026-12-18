import { fireEvent, render, screen } from "@testing-library/react";
import {
  PREVIEW_WARNING_KINDS,
  type PreviewWarning,
  type PreviewWarningKind,
} from "../../ranker";
import { ForgeClientProvider } from "../../forge";
import {
  createFakeForgeClient,
  type FakeForgeClient,
} from "../../test-support/fakeForgeClient";
import {
  WARNING_KIND_LABELS,
  warningsByKind,
  WarningsPanel,
} from "../WarningsPanel";

const warning = (
  kind: PreviewWarningKind,
  text: string,
  keys: string[] = []
): PreviewWarning => ({ kind, keys, text });

/** One warning of every kind, each with its own text. */
const everyKind = (): PreviewWarning[] =>
  PREVIEW_WARNING_KINDS.map((kind, index) => ({
    kind,
    keys:
      kind === "truncated" || kind === "storageNotPersistent"
        ? []
        : [`KEY-${index}`],
    text: `Text of ${kind}`,
  }));

function renderPanel(
  warnings: PreviewWarning[],
  siteUrl?: string
): FakeForgeClient {
  const fake = createFakeForgeClient();
  render(
    <ForgeClientProvider client={fake.client}>
      <WarningsPanel warnings={warnings} siteUrl={siteUrl} />
    </ForgeClientProvider>
  );
  return fake;
}

describe("warningsByKind", () => {
  it("groups per kind in PREVIEW_WARNING_KINDS order, skipping empties", () => {
    const groups = warningsByKind([
      warning("externalBlocker", "b"),
      warning("inversion", "a"),
      warning("inversion", "a2"),
    ]);
    expect(groups.map((group) => group.kind)).toEqual([
      "inversion",
      "externalBlocker",
    ]);
    expect(groups[0]?.items).toHaveLength(2);
  });

  it("drops warnings whose kind isn't one of the known kinds", () => {
    expect(
      warningsByKind([
        { kind: "unknown" as PreviewWarningKind, keys: [], text: "x" },
      ])
    ).toEqual([]);
  });
});

describe("WarningsPanel", () => {
  it("renders nothing when there are no warnings", () => {
    renderPanel([]);
    expect(screen.queryByTestId("warnings-panel")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Warnings/ })
    ).not.toBeInTheDocument();
  });

  it("shows the total and per-kind counts in the header", () => {
    renderPanel([
      warning("inversion", "a"),
      warning("inversion", "a2"),
      warning("externalBlocker", "b"),
    ]);
    expect(screen.getByRole("button", { name: "Warnings (3)" })).toBeVisible();
    expect(screen.getByTestId("warnings-counts")).toHaveTextContent(
      "Inversions 2 · External blockers 1"
    );
  });

  it("renders every kind's text, grouped, with the keys linked", () => {
    const fake = renderPanel(everyKind(), "https://example.atlassian.net");
    for (const { text } of everyKind()) {
      expect(screen.getByText(text)).toBeVisible();
    }
    // Grouped per kind, in PREVIEW_WARNING_KINDS order.
    const groups = screen.getAllByRole("list");
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual(
      PREVIEW_WARNING_KINDS.map((kind) => WARNING_KIND_LABELS[kind])
    );
    // Keys link into the site and open through the router.
    const link = screen.getByRole("link", { name: "KEY-0" });
    expect(link).toHaveAttribute(
      "href",
      "https://example.atlassian.net/browse/KEY-0"
    );
    fireEvent.click(link);
    expect(fake.client.router.open).toHaveBeenCalledWith(
      "https://example.atlassian.net/browse/KEY-0"
    );
    // Kinds without keys (e.g. truncated) render no link.
    expect(
      screen.queryByRole("link", { name: "KEY-5" })
    ).not.toBeInTheDocument();
  });

  it("renders keys as plain text without a site", () => {
    renderPanel([warning("inversion", "a", ["YR-1"])]);
    expect(screen.getByTestId("issue-key")).toHaveTextContent("YR-1");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("collapses and expands on the header button", () => {
    renderPanel(everyKind());
    // Expanded by default, so every warning text is on screen.
    expect(screen.getByText("Text of inversion")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Warnings (8)" }));
    expect(screen.queryByText("Text of inversion")).not.toBeInTheDocument();
    // The header (and its counts) stay visible when collapsed.
    expect(screen.getByTestId("warnings-counts")).toHaveTextContent(
      "Inversions 1"
    );
    expect(
      screen.getByRole("button", { name: "Warnings (8)" })
    ).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getByRole("button", { name: "Warnings (8)" }));
    expect(screen.getByText("Text of inversion")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Warnings (8)" })
    ).toHaveAttribute("aria-expanded", "true");
  });
});
