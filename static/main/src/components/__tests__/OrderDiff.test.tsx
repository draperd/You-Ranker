import { fireEvent, render, screen, within } from "@testing-library/react";
import Lozenge from "@atlaskit/lozenge";
import type { PreviewIssue } from "../../ranker";
import { ForgeClientProvider } from "../../forge";
import {
  createFakeForgeClient,
  type FakeForgeClient,
} from "../../test-support/fakeForgeClient";
import { IssueKeyLink, issueUrl } from "../IssueKeyLink";
import { moveBadge, OrderDiff, ORDER_DIFF_PAGE_SIZE } from "../OrderDiff";
import { TIER_APPEARANCE, TIER_NAMES, TierLozenge } from "../TierLozenge";

const previewIssue = (
  key: string,
  overrides: Partial<PreviewIssue> = {}
): PreviewIssue => ({
  key,
  id: `id-${key}`,
  summary: `Summary of ${key}`,
  issueTypeName: "Story",
  statusName: "To Do",
  categoryKey: "new",
  tier: 3,
  priorityName: "Medium",
  beforeIndex: 0,
  afterIndex: 0,
  delta: 0,
  moved: false,
  ...overrides,
});

type DiffSpec = {
  issues: Record<string, PreviewIssue>;
  before: string[];
  after: string[];
  siteUrl?: string;
};

/** A three-issue diff: before A B C, after B A C, with B moved up by 1. */
function simpleDiff(): DiffSpec {
  return {
    issues: {
      "YR-A": previewIssue("YR-A"),
      "YR-B": previewIssue("YR-B", {
        statusName: "Done",
        categoryKey: "done",
        tier: 1,
        beforeIndex: 1,
        afterIndex: 0,
        delta: 1,
        moved: true,
      }),
      "YR-C": previewIssue("YR-C"),
    },
    before: ["YR-A", "YR-B", "YR-C"],
    after: ["YR-B", "YR-A", "YR-C"],
  };
}

function renderDiff({
  issues,
  before,
  after,
  siteUrl,
}: DiffSpec): FakeForgeClient {
  const fake = createFakeForgeClient();
  render(
    <ForgeClientProvider client={fake.client}>
      <OrderDiff
        issues={issues}
        before={before}
        after={after}
        siteUrl={siteUrl}
      />
    </ForgeClientProvider>
  );
  return fake;
}

const beforeList = () => screen.getByRole("list", { name: "Before" });
const afterList = () => screen.getByRole("list", { name: "After" });
const movedOnlyCheckbox = () =>
  screen.getByRole("checkbox", { name: "Show moved only" });

describe("TierLozenge", () => {
  it("gives each tier its lozenge appearance and name", () => {
    const tiers = render(
      <>
        <TierLozenge tier={1} />
        <TierLozenge tier={2} />
        <TierLozenge tier={3} />
      </>
    );
    const expected = render(
      <>
        <Lozenge appearance={TIER_APPEARANCE[1]} testId="tier-lozenge">
          {TIER_NAMES[1]}
        </Lozenge>
        <Lozenge appearance={TIER_APPEARANCE[2]} testId="tier-lozenge">
          {TIER_NAMES[2]}
        </Lozenge>
        <Lozenge appearance={TIER_APPEARANCE[3]} testId="tier-lozenge">
          {TIER_NAMES[3]}
        </Lozenge>
      </>
    );
    const rendered = tiers.container.querySelectorAll(
      '[data-testid="tier-lozenge"]'
    );
    // The class names are compiled hashes, so compare the whole element
    // against a reference lozenge rendered with the mapped appearance.
    const references = expected.container.querySelectorAll(
      '[data-testid="tier-lozenge"]'
    );
    expect(rendered).toHaveLength(3);
    rendered.forEach((lozenge, index) => {
      expect(lozenge.outerHTML).toBe(references[index]?.outerHTML);
    });
    expect(rendered[0]).toHaveTextContent("Done");
    expect(rendered[1]).toHaveTextContent("In Progress");
    expect(rendered[2]).toHaveTextContent("To Do");
  });
});

describe("OrderDiff", () => {
  it("lists both orders with keys, summaries and statuses", () => {
    renderDiff(simpleDiff());
    expect(within(afterList()).getAllByRole("listitem")).toHaveLength(3);
    expect(
      within(afterList())
        .getAllByRole("listitem")
        .map((row) => within(row).getByTestId("issue-key").textContent)
    ).toEqual(["YR-B", "YR-A", "YR-C"]);
    // The Before column keeps the current order.
    expect(
      within(beforeList())
        .getAllByRole("listitem")
        .map((row) => within(row).getByTestId("issue-key").textContent)
    ).toEqual(["YR-A", "YR-B", "YR-C"]);
    // Each row shows its position, tier lozenge, summary, status and priority.
    const row = within(beforeList()).getAllByRole("listitem")[0]!;
    expect(within(row).getByText("Summary of YR-A")).toBeVisible();
    // The tier lozenge and the status column both say the category.
    expect(within(row).getAllByText("To Do")).toHaveLength(2);
    expect(within(row).getByText("Medium")).toBeVisible();
    expect(row.textContent).toMatch(/^1/);
  });

  it("highlights moved rows in After only, with their ↑n/↓n badge", () => {
    const issues = {
      "YR-UP": previewIssue("YR-UP", {
        beforeIndex: 2,
        afterIndex: 1,
        delta: 3,
        moved: true,
      }),
      "YR-DOWN": previewIssue("YR-DOWN", {
        beforeIndex: 0,
        afterIndex: 2,
        delta: -2,
        moved: true,
      }),
      "YR-STAY": previewIssue("YR-STAY", {
        beforeIndex: 1,
        afterIndex: 0,
        delta: 1,
        moved: false,
      }),
    };
    renderDiff({
      issues,
      before: ["YR-DOWN", "YR-STAY", "YR-UP"],
      after: ["YR-STAY", "YR-UP", "YR-DOWN"],
    });

    const after = within(afterList());
    expect(after.getByTestId("row-YR-UP")).toHaveTextContent("↑3");
    expect(after.getByTestId("row-YR-DOWN")).toHaveTextContent("↓2");
    expect(after.getByTestId("row-YR-STAY")).not.toHaveTextContent("↑");
    expect(after.getByTestId("row-YR-STAY")).not.toHaveTextContent("↓");
    expect(after.queryAllByTestId("move-badge")).toHaveLength(2);
    expect(moveBadge(3)).toBe("↑3");
    expect(moveBadge(-2)).toBe("↓2");

    // The Before column never badges or highlights, even for moved issues.
    const before = within(beforeList());
    expect(before.queryAllByTestId("move-badge")).toHaveLength(0);
    const unmovedClasses = before
      .getByTestId("row-YR-STAY")
      .getAttribute("class");
    expect(before.getByTestId("row-YR-UP").getAttribute("class")).toBe(
      unmovedClasses
    );
    // In After, only the moved rows carry the highlight class.
    expect(after.getByTestId("row-YR-UP").getAttribute("class")).not.toBe(
      unmovedClasses
    );
    expect(after.getByTestId("row-YR-STAY").getAttribute("class")).toBe(
      unmovedClasses
    );
  });

  it("filters both lists to moved rows when the checkbox is on", () => {
    renderDiff(simpleDiff());
    expect(within(beforeList()).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(movedOnlyCheckbox());
    expect(within(beforeList()).getAllByRole("listitem")).toHaveLength(1);
    expect(within(beforeList()).getByText("YR-B")).toBeVisible();
    expect(within(afterList()).getAllByRole("listitem")).toHaveLength(1);
    expect(within(afterList()).getByText("YR-B")).toBeVisible();
    // The positions stay the ones from the full list.
    expect(within(afterList()).getByRole("listitem")).toHaveTextContent(/^1/);
    fireEvent.click(movedOnlyCheckbox());
    expect(within(beforeList()).getAllByRole("listitem")).toHaveLength(3);
  });

  it("paginates 100 rows per column, with independent pagers", () => {
    const keys = Array.from(
      { length: ORDER_DIFF_PAGE_SIZE * 2 + 5 },
      (_, n) => `YR-${n + 1}`
    );
    const issues = Object.fromEntries(
      keys.map((key) => [key, previewIssue(key)])
    );
    renderDiff({ issues, before: keys, after: [...keys].reverse() });

    expect(screen.getByTestId("before-previous")).toBeDisabled();
    expect(screen.getByTestId("after-previous")).toBeDisabled();
    expect(screen.getAllByText("Page 1 of 3")).toHaveLength(2);

    expect(within(beforeList()).getAllByRole("listitem")).toHaveLength(
      ORDER_DIFF_PAGE_SIZE
    );
    expect(within(beforeList()).getByText("YR-1")).toBeVisible();
    expect(within(beforeList()).queryByText("YR-101")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("before-next"));
    // Only Before moved on; After is still on page 1.
    expect(screen.getAllByText("Page 2 of 3")).toHaveLength(1);
    expect(screen.getAllByText("Page 1 of 3")).toHaveLength(1);
    expect(within(beforeList()).getByText("YR-101")).toBeVisible();
    expect(within(beforeList()).queryByText("YR-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("before-previous")).toBeEnabled();

    fireEvent.click(screen.getByTestId("before-next"));
    expect(within(beforeList()).getByText("YR-205")).toBeVisible();
    expect(within(beforeList()).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByTestId("before-next")).toBeDisabled();

    fireEvent.click(screen.getByTestId("before-previous"));
    fireEvent.click(screen.getByTestId("before-previous"));
    expect(within(beforeList()).getByText("YR-1")).toBeVisible();
    expect(screen.getByTestId("before-previous")).toBeDisabled();

    // The After column (reversed) pages independently of Before.
    expect(within(afterList()).getByText("YR-205")).toBeVisible();
    fireEvent.click(screen.getByTestId("after-next"));
    expect(within(afterList()).getByText("YR-105")).toBeVisible();
    expect(within(afterList()).queryByText("YR-205")).not.toBeInTheDocument();
  });

  it("hides the pager while the column fits on one page", () => {
    renderDiff(simpleDiff());
    expect(screen.queryByTestId("before-previous")).not.toBeInTheDocument();
    expect(screen.queryByTestId("before-next")).not.toBeInTheDocument();
    expect(screen.queryByTestId("after-previous")).not.toBeInTheDocument();
    expect(screen.queryByTestId("after-next")).not.toBeInTheDocument();
  });

  it("clamps the page when the moved-only filter shrinks the list", () => {
    const keys = Array.from(
      { length: ORDER_DIFF_PAGE_SIZE + 3 },
      (_, n) => `YR-${n + 1}`
    );
    const issues = Object.fromEntries(
      keys.map((key) => [key, previewIssue(key, { moved: key === "YR-1" })])
    );
    renderDiff({ issues, before: keys, after: keys });
    fireEvent.click(screen.getByTestId("after-next"));
    expect(within(afterList()).getByText("YR-103")).toBeVisible();
    fireEvent.click(movedOnlyCheckbox());
    // Back to the one moved row, not stuck on a page that no longer exists.
    expect(within(afterList()).getAllByRole("listitem")).toHaveLength(1);
    expect(within(afterList()).getByText("YR-1")).toBeVisible();
  });

  it("links keys to the site and opens them through the router", () => {
    const fake = renderDiff({
      ...simpleDiff(),
      siteUrl: "https://example.atlassian.net",
    });
    const link = within(afterList()).getByRole("link", { name: "YR-B" });
    expect(link).toHaveAttribute(
      "href",
      "https://example.atlassian.net/browse/YR-B"
    );
    fireEvent.click(link);
    expect(fake.client.router.open).toHaveBeenCalledTimes(1);
    expect(fake.client.router.open).toHaveBeenCalledWith(
      "https://example.atlassian.net/browse/YR-B"
    );
  });

  it("renders keys as plain text when the context has no site", () => {
    const fake = renderDiff(simpleDiff());
    expect(within(afterList()).queryByRole("link")).not.toBeInTheDocument();
    expect(within(afterList()).getAllByTestId("issue-key")).toHaveLength(3);
    fireEvent.click(within(afterList()).getAllByTestId("issue-key")[0]!);
    expect(fake.client.router.open).not.toHaveBeenCalled();
  });
});

describe("IssueKeyLink", () => {
  it("opens the issue in Jira through the router", () => {
    const fake = createFakeForgeClient();
    render(
      <ForgeClientProvider client={fake.client}>
        <IssueKeyLink issueKey="YR-1" siteUrl="https://example.atlassian.net" />
      </ForgeClientProvider>
    );
    const link = screen.getByRole("link", { name: "YR-1" });
    expect(link).toHaveAttribute(
      "href",
      "https://example.atlassian.net/browse/YR-1"
    );
    fireEvent.click(link);
    expect(fake.client.router.open).toHaveBeenCalledWith(
      "https://example.atlassian.net/browse/YR-1"
    );
  });

  it("renders the key as plain text without a site", () => {
    const fake = createFakeForgeClient();
    render(
      <ForgeClientProvider client={fake.client}>
        <IssueKeyLink issueKey="YR-1" />
      </ForgeClientProvider>
    );
    expect(screen.getByTestId("issue-key")).toHaveTextContent("YR-1");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("issue-key"));
    expect(fake.client.router.open).not.toHaveBeenCalled();
  });

  it("builds the browse URL only with a site", () => {
    expect(issueUrl("https://example.atlassian.net", "YR-1")).toBe(
      "https://example.atlassian.net/browse/YR-1"
    );
    expect(issueUrl(undefined, "YR-1")).toBeUndefined();
    expect(issueUrl("", "YR-1")).toBeUndefined();
  });
});
