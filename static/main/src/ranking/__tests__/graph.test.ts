import { breakCycles, buildGraph, compareNaturalKey } from "../graph";
import type { RankableIssue } from "../types";
import { issue, link } from "./helpers";

/** Enforced edges as "blocker->blocked" strings. */
function enforcedEdges(graph: ReturnType<typeof buildGraph>): string[] {
  return graph.enforced.flatMap((out, v) =>
    out.map((w) => `${graph.nodes[v]?.key}->${graph.nodes[w]?.key}`)
  );
}

describe("compareNaturalKey", () => {
  it("orders by project, then issue number numerically", () => {
    const keys = ["ABC-10", "AB-2", "ABC-9", "ABC-100", "ABD-1", "ABC-09x"];
    expect([...keys].sort(compareNaturalKey)).toEqual([
      "AB-2",
      "ABC-9",
      "ABC-10",
      "ABC-100",
      "ABC-09x",
      "ABD-1",
    ]);
  });

  it("compares the prefix by code unit, not by locale", () => {
    // Uppercase sorts before lowercase in code-unit order.
    expect(compareNaturalKey("Zed-1", "abc-1")).toBeLessThan(0);
    expect(compareNaturalKey("abc-1", "Zed-1")).toBeGreaterThan(0);
  });

  it("splits on the last dash", () => {
    expect(compareNaturalKey("A-B-2", "A-B-10")).toBeLessThan(0);
    expect(compareNaturalKey("A-B-2", "A-2")).toBeGreaterThan(0);
  });

  it("compares very long numbers exactly, and ties on leading zeros by string", () => {
    expect(
      compareNaturalKey("A-90071992547409919", "A-90071992547409920")
    ).toBeLessThan(0);
    expect(compareNaturalKey("A-1", "A-01")).toBeGreaterThan(0);
    expect(compareNaturalKey("A-01", "A-1")).toBeLessThan(0);
    expect(compareNaturalKey("A-7", "A-7")).toBe(0);
  });

  it("sorts keys without a numeric suffix after numbered ones, by string", () => {
    expect(compareNaturalKey("A-x", "A-1")).toBeGreaterThan(0);
    expect(compareNaturalKey("A-1", "A-x")).toBeLessThan(0);
    expect(compareNaturalKey("A-x", "A-y")).toBeLessThan(0);
    expect(compareNaturalKey("PLAIN", "-5")).toBeGreaterThan(0);
    expect(compareNaturalKey("PLAIN", "PLAIN")).toBe(0);
  });

  it("is a consistent total order (transitive) on tricky keys", () => {
    const keys = ["A-2", "A-10", "A-1x", "A", "A-", "-1", "B-1", "A-002"];
    const sorted = [...keys].sort(compareNaturalKey);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        expect(
          compareNaturalKey(sorted[i] as string, sorted[j] as string)
        ).toBeLessThanOrEqual(0);
      }
    }
  });
});

describe("buildGraph", () => {
  const done = (key: string, extra: Partial<RankableIssue> = {}) =>
    issue(key, { tier: 1, ...extra });
  const inProgress = (key: string, extra: Partial<RankableIssue> = {}) =>
    issue(key, { tier: 2, ...extra });
  const todo = (key: string, extra: Partial<RankableIssue> = {}) =>
    issue(key, { tier: 3, ...extra });

  it("throws on duplicate keys", () => {
    expect(() => buildGraph([todo("A-1"), todo("A-1")], [], "warn")).toThrow(
      /Duplicate issue key.*A-1/
    );
  });

  it("orders nodes by natural key", () => {
    const graph = buildGraph(
      [todo("A-10"), todo("A-9"), todo("A-1")],
      [],
      "warn"
    );
    expect(graph.nodes.map((node) => node.key)).toEqual(["A-1", "A-9", "A-10"]);
    expect(graph.nodes.map((node) => node.index)).toEqual([0, 1, 2]);
  });

  it("skips subtasks and every link touching one", () => {
    const graph = buildGraph(
      [
        todo("A-1"),
        todo("A-3", { isSubtask: true }),
        todo("A-2", { isSubtask: true }),
      ],
      [link("A-3", "A-1"), link("A-1", "A-3"), link("EXT-1", "A-2")],
      "warn"
    );
    expect(graph.skipped).toEqual([
      { key: "A-2", reason: "subtask" },
      { key: "A-3", reason: "subtask" },
    ]);
    expect(graph.nodes.map((node) => node.key)).toEqual(["A-1"]);
    expect(enforcedEdges(graph)).toEqual([]);
    expect(graph.externalBlockers).toEqual([]);
  });

  it("reports external blockers once, sorted, and drops other out-of-set links", () => {
    const graph = buildGraph(
      [todo("A-1"), todo("A-2")],
      [
        link("Z-9", "A-2"),
        link("B-1", "A-2"),
        link("Z-9", "A-2"),
        link("B-1", "A-1"),
        link("A-1", "OUT-1"),
        link("OUT-2", "OUT-1"),
      ],
      "warn"
    );
    expect(graph.externalBlockers).toEqual([
      { blocker: "B-1", blocked: "A-1" },
      { blocker: "B-1", blocked: "A-2" },
      { blocker: "Z-9", blocked: "A-2" },
    ]);
    expect(enforcedEdges(graph)).toEqual([]);
  });

  it("drops self-links and duplicate pairs", () => {
    const graph = buildGraph(
      [todo("A-1"), todo("A-2")],
      [link("A-1", "A-1"), link("A-1", "A-2"), link("A-1", "A-2")],
      "warn"
    );
    expect(enforcedEdges(graph)).toEqual(["A-1->A-2"]);
  });

  it("classifies by tier: lower satisfied, equal enforced, higher an inversion (warn)", () => {
    const graph = buildGraph(
      [done("D-1"), inProgress("P-1"), inProgress("P-2"), todo("T-1")],
      [
        link("D-1", "P-1"), // satisfied
        link("P-1", "P-2"), // enforced
        link("T-1", "P-2"), // inversion
        link("P-2", "D-1"), // inversion into Done
      ],
      "warn"
    );
    expect(enforcedEdges(graph)).toEqual(["P-1->P-2"]);
    expect(graph.inversions).toEqual([
      {
        blocker: "P-2",
        blocked: "D-1",
        blockerTier: 2,
        blockedTier: 1,
        resolvedBy: "warn",
      },
      {
        blocker: "T-1",
        blocked: "P-2",
        blockerTier: 3,
        blockedTier: 2,
        resolvedBy: "warn",
      },
    ]);
    expect(graph.pulledUp).toEqual([]);
    expect(graph.nodes.map((node) => node.effTier)).toEqual([1, 2, 2, 3]);
  });

  describe("pullBlockerUp", () => {
    it("pulls a To Do chain into In Progress with the anchor's sort fields", () => {
      const graph = buildGraph(
        [
          todo("A-1", { categoryEnteredAt: 5, priorityOrder: 4 }),
          todo("A-2", { priorityOrder: 0 }),
          inProgress("A-3", { categoryEnteredAt: 100, priorityOrder: 1 }),
          todo("A-4"),
        ],
        [link("A-1", "A-2"), link("A-2", "A-3"), link("A-3", "A-4")],
        "pullBlockerUp"
      );
      expect(graph.pulledUp).toEqual([
        { key: "A-1", fromTier: 3, toTier: 2, anchor: "A-3" },
        { key: "A-2", fromTier: 3, toTier: 2, anchor: "A-3" },
      ]);
      const [a1, a2, a3, a4] = graph.nodes;
      expect([a1?.effTier, a2?.effTier, a3?.effTier, a4?.effTier]).toEqual([
        2, 2, 2, 3,
      ]);
      expect([a1?.sortEnteredAt, a1?.sortPriority]).toEqual([100, 1]);
      expect([a2?.sortEnteredAt, a2?.sortPriority]).toEqual([100, 1]);
      // A-3 → A-4 is satisfied (2 before 3); the chain is enforced.
      expect(enforcedEdges(graph)).toEqual(["A-1->A-2", "A-2->A-3"]);
      expect(graph.inversions).toEqual([
        {
          blocker: "A-2",
          blocked: "A-3",
          blockerTier: 3,
          blockedTier: 2,
          resolvedBy: "pullBlockerUp",
        },
      ]);
    });

    it("gives a shared blocker the smallest anchor (earliest entered, then priority, then key)", () => {
      const graph = buildGraph(
        [
          todo("T-1"),
          todo("T-2"),
          todo("T-3"),
          inProgress("P-1", { categoryEnteredAt: 300 }),
          inProgress("P-2", { categoryEnteredAt: 200, priorityOrder: 3 }),
          inProgress("P-3", { categoryEnteredAt: 200, priorityOrder: 1 }),
          inProgress("P-4", { categoryEnteredAt: null }),
          inProgress("P-5", { categoryEnteredAt: null }),
        ],
        [
          link("T-1", "P-1"),
          link("T-1", "P-2"),
          link("T-1", "P-3"),
          link("T-2", "P-4"),
          link("T-2", "P-5"),
          link("T-3", "P-1"),
          link("T-3", "P-2"),
        ],
        "pullBlockerUp"
      );
      expect(graph.pulledUp).toEqual([
        { key: "T-1", fromTier: 3, toTier: 2, anchor: "P-3" },
        { key: "T-2", fromTier: 3, toTier: 2, anchor: "P-4" },
        { key: "T-3", fromTier: 3, toTier: 2, anchor: "P-2" },
      ]);
    });

    it("never pulls into Done, and doesn't walk through Done or In Progress blockers", () => {
      const graph = buildGraph(
        [
          done("D-1"),
          inProgress("P-1"),
          inProgress("P-2"),
          todo("T-1"),
          todo("T-2"),
        ],
        [
          link("T-1", "D-1"), // Done exception: nothing pulled
          link("P-1", "D-1"),
          link("P-2", "P-1"),
          link("T-2", "P-2"),
        ],
        "pullBlockerUp"
      );
      expect(graph.pulledUp).toEqual([
        { key: "T-2", fromTier: 3, toTier: 2, anchor: "P-2" },
      ]);
      expect(graph.nodes.find((node) => node.key === "T-1")?.effTier).toBe(3);
      expect(graph.inversions).toEqual([
        {
          blocker: "P-1",
          blocked: "D-1",
          blockerTier: 2,
          blockedTier: 1,
          resolvedBy: "warn",
        },
        {
          blocker: "T-1",
          blocked: "D-1",
          blockerTier: 3,
          blockedTier: 1,
          resolvedBy: "warn",
        },
        {
          blocker: "T-2",
          blocked: "P-2",
          blockerTier: 3,
          blockedTier: 2,
          resolvedBy: "pullBlockerUp",
        },
      ]);
    });

    it("enforces an In Progress → pulled-up edge with the effective tiers", () => {
      const graph = buildGraph(
        [inProgress("P-1"), todo("T-1")],
        [link("T-1", "P-1"), link("P-1", "T-1")],
        "pullBlockerUp"
      );
      expect(enforcedEdges(graph)).toEqual(["P-1->T-1", "T-1->P-1"]);
    });
  });
});

describe("breakCycles", () => {
  it("does nothing on an acyclic graph", () => {
    const graph = buildGraph(
      [issue("A-1"), issue("A-2")],
      [link("A-1", "A-2")],
      "warn"
    );
    expect(breakCycles(graph)).toEqual([]);
    expect(enforcedEdges(graph)).toEqual(["A-1->A-2"]);
  });

  it("breaks a 2-cycle at the lower-priority blocked issue", () => {
    const graph = buildGraph(
      [issue("A-1", { priorityOrder: 4 }), issue("A-2", { priorityOrder: 0 })],
      [link("A-1", "A-2"), link("A-2", "A-1")],
      "warn"
    );
    expect(breakCycles(graph)).toEqual([
      { blocker: "A-2", blocked: "A-1", cycle: ["A-1", "A-2"] },
    ]);
    expect(enforcedEdges(graph)).toEqual(["A-1->A-2"]);
  });

  it("treats no priority (+Infinity) as the worst, and ties go to the higher key", () => {
    const infinite = Number.POSITIVE_INFINITY;
    const graph = buildGraph(
      [
        issue("A-1", { priorityOrder: infinite }),
        issue("A-2", { priorityOrder: infinite }),
        issue("A-10", { priorityOrder: 1 }),
      ],
      [
        link("A-1", "A-2"),
        link("A-2", "A-10"),
        link("A-10", "A-1"),
        link("A-10", "A-2"),
      ],
      "warn"
    );
    // Blocked A-2 (∞, higher key than A-1): candidates A-1→A-2 and A-10→A-2;
    // the blocker with the worse priority (A-1, ∞) goes first.
    expect(breakCycles(graph)).toEqual([
      { blocker: "A-1", blocked: "A-2", cycle: ["A-1", "A-2", "A-10"] },
      { blocker: "A-10", blocked: "A-2", cycle: ["A-1", "A-2", "A-10"] },
    ]);
    expect(enforcedEdges(graph)).toEqual(["A-2->A-10", "A-10->A-1"]);
  });

  it("breaks a 3-cycle once, and separate cycles independently", () => {
    const graph = buildGraph(
      ["A-1", "A-2", "A-3", "B-1", "B-2"].map((key) =>
        issue(key, { priorityOrder: key === "A-2" ? 3 : 1 })
      ),
      [
        link("A-1", "A-2"),
        link("A-2", "A-3"),
        link("A-3", "A-1"),
        link("B-1", "B-2"),
        link("B-2", "B-1"),
      ],
      "warn"
    );
    expect(breakCycles(graph)).toEqual([
      { blocker: "A-1", blocked: "A-2", cycle: ["A-1", "A-2", "A-3"] },
      { blocker: "B-1", blocked: "B-2", cycle: ["B-1", "B-2"] },
    ]);
  });

  it("keeps breaking inside sub-components until acyclic", () => {
    // A dense component: every pair linked both ways.
    const keys = ["K-1", "K-2", "K-3", "K-4"];
    const links = keys.flatMap((a) =>
      keys.filter((b) => b !== a).map((b) => link(a, b))
    );
    const graph = buildGraph(
      keys.map((key) => issue(key)),
      links,
      "warn"
    );
    const broken = breakCycles(graph);
    expect(broken).toHaveLength(6);
    for (const b of broken) expect(b.cycle).toEqual(keys);
    // Links into the higher keys go first, leaving K-4 → K-3 → K-2 → K-1.
    expect(enforcedEdges(graph).sort()).toEqual(
      [
        "K-4->K-1",
        "K-4->K-2",
        "K-4->K-3",
        "K-3->K-1",
        "K-3->K-2",
        "K-2->K-1",
      ].sort()
    );
  });

  it("only looks at enforced edges", () => {
    const graph = buildGraph(
      [issue("A-1", { tier: 2 }), issue("A-2", { tier: 3 })],
      [link("A-1", "A-2"), link("A-2", "A-1")],
      "warn"
    );
    expect(breakCycles(graph)).toEqual([]);
  });

  it("handles a long cycle iteratively", () => {
    const n = 20000;
    const keys = Array.from({ length: n }, (_, i) => `L-${i + 1}`);
    const graph = buildGraph(
      keys.map((key) => issue(key)),
      keys.map((key, i) => link(key, keys[(i + 1) % n] as string)),
      "warn"
    );
    const broken = breakCycles(graph);
    expect(broken).toHaveLength(1);
    expect(broken[0]?.blocked).toBe(`L-${n}`);
    expect(broken[0]?.cycle).toHaveLength(n);
  });
});
