import type { RankNode } from "../graph";
import { compareFor, kahnOrder } from "../sort";
import type { RankableIssue, TodoStrategy } from "../types";
import { issue } from "./helpers";

let nextIndex = 0;

/** A node whose natural-key index is its creation order in the test. */
function node(
  key: string,
  extra: Partial<RankableIssue> = {},
  sort: Partial<
    Pick<RankNode, "effTier" | "sortEnteredAt" | "sortPriority">
  > = {}
): RankNode {
  const item = issue(key, extra);
  return {
    key,
    issue: item,
    index: nextIndex++,
    effTier: item.tier,
    sortEnteredAt: item.categoryEnteredAt,
    sortPriority: item.priorityOrder,
    ...sort,
  };
}

function sorted(strategy: TodoStrategy, nodes: RankNode[]): string[] {
  return [...nodes].sort(compareFor(strategy)).map((n) => n.key);
}

beforeEach(() => {
  nextIndex = 0;
});

describe("compareFor", () => {
  it("puts lower effective tiers first, whatever the strategy", () => {
    const nodes = [
      node("T-1", { tier: 3, baselineIndex: 0 }),
      node("P-1", { tier: 2, baselineIndex: 1 }),
      node("D-1", { tier: 1, baselineIndex: 2 }),
      node("T-2", { tier: 3, baselineIndex: 3 }, { effTier: 2 }),
    ];
    for (const strategy of [
      "currentRank",
      "priority",
      "dates",
      "created",
    ] as const) {
      expect(sorted(strategy, nodes)).toEqual(["D-1", "P-1", "T-2", "T-1"]);
    }
  });

  it("orders Done / In Progress by entry (null last), priority, baseline, key", () => {
    const nodes = [
      node("A-1", { tier: 2, categoryEnteredAt: null, baselineIndex: 0 }),
      node("A-2", {
        tier: 2,
        categoryEnteredAt: 50,
        priorityOrder: 3,
        baselineIndex: 1,
      }),
      node("A-3", {
        tier: 2,
        categoryEnteredAt: 50,
        priorityOrder: 1,
        baselineIndex: 5,
      }),
      node("A-4", {
        tier: 2,
        categoryEnteredAt: 50,
        priorityOrder: 1,
        baselineIndex: 2,
      }),
      node("A-5", {
        tier: 2,
        categoryEnteredAt: 10,
        priorityOrder: 4,
        baselineIndex: 9,
      }),
      node("A-6", { tier: 2, categoryEnteredAt: null, baselineIndex: 0 }),
    ];
    expect(sorted("currentRank", nodes)).toEqual([
      "A-5",
      "A-4",
      "A-3",
      "A-2",
      "A-1",
      "A-6",
    ]);
  });

  it("uses the inherited sort fields of a pulled-up node", () => {
    const nodes = [
      node("P-1", { tier: 2, categoryEnteredAt: 100, baselineIndex: 3 }),
      node("P-2", { tier: 2, categoryEnteredAt: 200, baselineIndex: 0 }),
      node(
        "T-1",
        { tier: 3, categoryEnteredAt: 999, baselineIndex: 1 },
        { effTier: 2, sortEnteredAt: 200, sortPriority: 2 }
      ),
    ];
    expect(sorted("currentRank", nodes)).toEqual(["P-1", "P-2", "T-1"]);
  });

  it("compares +Infinity priorities as equal, not NaN", () => {
    const infinite = Number.POSITIVE_INFINITY;
    const nodes = [
      node("A-1", { tier: 2, priorityOrder: infinite, baselineIndex: 2 }),
      node("A-2", { tier: 2, priorityOrder: infinite, baselineIndex: 1 }),
      node("A-3", { tier: 2, priorityOrder: 0, baselineIndex: 3 }),
    ];
    expect(sorted("currentRank", nodes)).toEqual(["A-3", "A-2", "A-1"]);
  });

  it("currentRank: baseline, then key", () => {
    const nodes = [
      node("A-1", { baselineIndex: 2, priorityOrder: 0 }),
      node("A-2", { baselineIndex: 1, priorityOrder: 4 }),
      node("A-3", { baselineIndex: 1, priorityOrder: 4 }),
    ];
    expect(sorted("currentRank", nodes)).toEqual(["A-2", "A-3", "A-1"]);
  });

  it("priority: priority, then baseline", () => {
    const nodes = [
      node("A-1", {
        baselineIndex: 0,
        priorityOrder: Number.POSITIVE_INFINITY,
      }),
      node("A-2", { baselineIndex: 2, priorityOrder: 1 }),
      node("A-3", { baselineIndex: 1, priorityOrder: 1 }),
      node("A-4", { baselineIndex: 3, priorityOrder: 0 }),
    ];
    expect(sorted("priority", nodes)).toEqual(["A-4", "A-3", "A-2", "A-1"]);
  });

  it("dates: start (or end) ↑ null last, then end ↑ null last, then baseline", () => {
    const nodes = [
      node("A-1", { baselineIndex: 0 }), // no dates at all
      node("A-2", { baselineIndex: 1, startDate: 20, endDate: 40 }),
      node("A-3", { baselineIndex: 2, startDate: null, endDate: 10 }), // end stands in
      node("A-4", { baselineIndex: 3, startDate: 20, endDate: null }),
      node("A-5", { baselineIndex: 4, startDate: 20, endDate: 30 }),
      node("A-6", { baselineIndex: 5, startDate: 20, endDate: 30 }),
      node("A-7", { baselineIndex: 6, startDate: null, endDate: null }),
    ];
    expect(sorted("dates", nodes)).toEqual([
      "A-3",
      "A-5",
      "A-6",
      "A-2",
      "A-4",
      "A-1",
      "A-7",
    ]);
  });

  it("created: entered category (else created) ↑, then priority, then baseline", () => {
    const nodes = [
      node("A-1", { baselineIndex: 0, created: 50, categoryEnteredAt: null }),
      node("A-2", { baselineIndex: 1, created: 1, categoryEnteredAt: 40 }),
      node("A-3", {
        baselineIndex: 2,
        created: 40,
        categoryEnteredAt: null,
        priorityOrder: 0,
      }),
      node("A-4", { baselineIndex: 3, created: 30, categoryEnteredAt: 40 }),
    ];
    expect(sorted("created", nodes)).toEqual(["A-3", "A-2", "A-4", "A-1"]);
  });
});

describe("kahnOrder", () => {
  it("respects the edges and otherwise takes the best available node", () => {
    const nodes = [
      node("A-1", { baselineIndex: 0 }),
      node("A-2", { baselineIndex: 1 }),
      node("A-3", { baselineIndex: 2 }),
    ];
    // A-3 blocks A-1.
    const order = kahnOrder(nodes, [[], [], [0]], compareFor("currentRank"));
    expect(order.map((n) => n.key)).toEqual(["A-2", "A-3", "A-1"]);
  });

  it("throws if a cycle is left", () => {
    const nodes = [node("A-1"), node("A-2"), node("A-3")];
    expect(() =>
      kahnOrder(nodes, [[1], [0], []], compareFor("currentRank"))
    ).toThrow(/2 issues left in a dependency cycle/);
  });
});
