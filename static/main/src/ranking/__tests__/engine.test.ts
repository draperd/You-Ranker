import { computeTargetOrder } from "../engine";
import {
  DEFAULT_RANK_OPTIONS,
  INVERSION_POLICIES,
  TODO_STRATEGIES,
  type DependencyLink,
  type InversionPolicy,
  type RankableIssue,
  type RankOptions,
  type RankResult,
  type TodoStrategy,
} from "../types";
import {
  ALL_OPTIONS,
  effectiveTiers,
  inBaselineOrder,
  issue,
  label,
  link,
  positions,
  respectedLinks,
} from "./helpers";

const DAY = 86_400_000;
const done = (key: string, extra: Partial<RankableIssue> = {}) =>
  issue(key, { tier: 1, ...extra });
const inProgress = (key: string, extra: Partial<RankableIssue> = {}) =>
  issue(key, { tier: 2, ...extra });
const todo = (key: string, extra: Partial<RankableIssue> = {}) =>
  issue(key, { tier: 3, ...extra });

/** Invariants every result must satisfy, checked independently of the engine. */
function expectInvariants(
  issues: readonly RankableIssue[],
  links: readonly DependencyLink[],
  options: RankOptions,
  result: RankResult
): void {
  const at = positions(result.order);
  for (const l of respectedLinks(issues, links, result)) {
    expect(at.get(l.blocker)).toBeLessThan(at.get(l.blocked) as number);
  }
  const tiers = effectiveTiers(issues, result);
  const ordered = result.order.map((key) => tiers.get(key) as number);
  expect(ordered).toEqual([...ordered].sort((a, b) => a - b));
  if (options.inversionPolicy === "warn") expect(result.pulledUp).toEqual([]);
}

interface Scenario {
  name: string;
  issues: RankableIssue[];
  links?: DependencyLink[];
  /** Restrict to some strategies (default: all of them). */
  strategies?: readonly TodoStrategy[];
  expected: Partial<Record<InversionPolicy, Partial<RankResult>>> & {
    both?: Partial<RankResult>;
  };
}

const scenarios: Scenario[] = [
  {
    name: "Dave's daily case: Done, then In Progress, then To Do",
    issues: inBaselineOrder([
      todo("YR-1"),
      inProgress("YR-2", { categoryEnteredAt: 5 * DAY }),
      done("YR-3", { categoryEnteredAt: 2 * DAY }),
      todo("YR-4"),
      done("YR-5", { categoryEnteredAt: 1 * DAY }),
      inProgress("YR-6", { categoryEnteredAt: 3 * DAY }),
    ]),
    expected: {
      both: { order: ["YR-5", "YR-3", "YR-6", "YR-2", "YR-1", "YR-4"] },
    },
  },
  {
    name: "a waterfall by categoryEnteredAt (null last), priority breaking ties",
    issues: inBaselineOrder([
      inProgress("W-1", { categoryEnteredAt: null }),
      inProgress("W-2", { categoryEnteredAt: 30 }),
      inProgress("W-3", { categoryEnteredAt: 10, priorityOrder: 3 }),
      inProgress("W-4", { categoryEnteredAt: 10, priorityOrder: 1 }),
      inProgress("W-5", { categoryEnteredAt: 20 }),
    ]),
    expected: { both: { order: ["W-4", "W-3", "W-5", "W-2", "W-1"] } },
  },
  {
    name: "a To Do blocker ranked below the work it blocks moves above it",
    issues: inBaselineOrder([todo("T-1"), todo("T-2"), todo("T-3")]),
    links: [link("T-3", "T-1")],
    expected: { both: { order: ["T-2", "T-3", "T-1"], inversions: [] } },
  },
  {
    name: "In Progress blocked by a To Do chain A → B → C",
    issues: inBaselineOrder([
      inProgress("P-1", { categoryEnteredAt: 1 }),
      todo("A-1"),
      todo("Z-1"),
      inProgress("C-1", { categoryEnteredAt: 2 }),
      inProgress("P-2", { categoryEnteredAt: 3 }),
      todo("B-1"),
    ]),
    links: [link("A-1", "B-1"), link("B-1", "C-1")],
    expected: {
      warn: {
        order: ["P-1", "C-1", "P-2", "A-1", "Z-1", "B-1"],
        inversions: [
          {
            blocker: "B-1",
            blocked: "C-1",
            blockerTier: 3,
            blockedTier: 2,
            resolvedBy: "warn",
          },
        ],
        pulledUp: [],
      },
      pullBlockerUp: {
        // A and B land directly above C.
        order: ["P-1", "A-1", "B-1", "C-1", "P-2", "Z-1"],
        inversions: [
          {
            blocker: "B-1",
            blocked: "C-1",
            blockerTier: 3,
            blockedTier: 2,
            resolvedBy: "pullBlockerUp",
          },
        ],
        pulledUp: [
          { key: "A-1", fromTier: 3, toTier: 2, anchor: "C-1" },
          { key: "B-1", fromTier: 3, toTier: 2, anchor: "C-1" },
        ],
      },
    },
  },
  {
    name: "a Done issue with open blockers stays in Done",
    issues: inBaselineOrder([
      done("D-1", { categoryEnteredAt: 1 }),
      done("D-2", { categoryEnteredAt: 2 }),
      inProgress("P-1"),
      todo("T-1"),
    ]),
    links: [link("P-1", "D-1"), link("T-1", "D-1")],
    expected: {
      both: {
        order: ["D-1", "D-2", "P-1", "T-1"],
        inversions: [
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
        ],
        pulledUp: [],
      },
    },
  },
  {
    name: "a 2-cycle broken at the lowest-priority issue (its blocker link is dropped)",
    issues: inBaselineOrder([
      todo("C-1", { priorityOrder: 0 }),
      todo("C-2", { priorityOrder: 4 }),
    ]),
    links: [link("C-1", "C-2"), link("C-2", "C-1")],
    expected: {
      both: {
        order: ["C-2", "C-1"],
        brokenLinks: [
          { blocker: "C-1", blocked: "C-2", cycle: ["C-1", "C-2"] },
        ],
      },
    },
  },
  {
    name: "a 3-cycle broken at the lowest-priority issue",
    issues: inBaselineOrder([
      inProgress("C-1", { priorityOrder: 1 }),
      inProgress("C-2", { priorityOrder: 1 }),
      inProgress("C-3", { priorityOrder: 3 }),
    ]),
    links: [link("C-1", "C-2"), link("C-2", "C-3"), link("C-3", "C-1")],
    expected: {
      both: {
        // C-2 → C-3 is dropped, leaving C-3 → C-1 → C-2.
        order: ["C-3", "C-1", "C-2"],
        brokenLinks: [
          { blocker: "C-2", blocked: "C-3", cycle: ["C-1", "C-2", "C-3"] },
        ],
      },
    },
  },
  {
    name: "an external blocker is reported, not ranked",
    issues: inBaselineOrder([todo("E-1"), todo("E-2")]),
    links: [link("OTHER-7", "E-2")],
    expected: {
      both: {
        order: ["E-1", "E-2"],
        externalBlockers: [{ blocker: "OTHER-7", blocked: "E-2" }],
      },
    },
  },
  {
    name: "a subtask is skipped",
    issues: inBaselineOrder([
      todo("S-1"),
      todo("S-2", { isSubtask: true }),
      todo("S-3"),
    ]),
    links: [link("S-2", "S-1")],
    expected: {
      both: {
        order: ["S-1", "S-3"],
        skipped: [{ key: "S-2", reason: "subtask" }],
        externalBlockers: [],
      },
    },
  },
];

describe("computeTargetOrder scenarios", () => {
  for (const scenario of scenarios) {
    for (const options of ALL_OPTIONS) {
      if (
        scenario.strategies &&
        !scenario.strategies.includes(options.todoStrategy)
      ) {
        continue;
      }
      it(`${scenario.name} (${label(options)})`, () => {
        const links = scenario.links ?? [];
        const result = computeTargetOrder(scenario.issues, links, options);
        const expected = {
          ...scenario.expected.both,
          ...scenario.expected[options.inversionPolicy],
        };
        expect(result).toMatchObject(expected);
        expectInvariants(scenario.issues, links, options, result);
      });
    }
  }
});

describe("To Do strategies", () => {
  // Baseline, priority, dates and created all disagree.
  const issues = inBaselineOrder([
    todo("T-1", { priorityOrder: 3, startDate: 30 * DAY, created: 2 * DAY }),
    todo("T-2", { priorityOrder: 1, endDate: 10 * DAY, created: 3 * DAY }),
    todo("T-3", { priorityOrder: 2, created: 1 * DAY }),
    todo("T-4", {
      priorityOrder: 0,
      startDate: 20 * DAY,
      created: 4 * DAY,
      categoryEnteredAt: 0,
    }),
  ]);
  const expected: Record<TodoStrategy, string[]> = {
    currentRank: ["T-1", "T-2", "T-3", "T-4"],
    priority: ["T-4", "T-2", "T-3", "T-1"],
    dates: ["T-2", "T-4", "T-1", "T-3"],
    created: ["T-4", "T-3", "T-1", "T-2"],
  };
  for (const todoStrategy of TODO_STRATEGIES) {
    for (const inversionPolicy of INVERSION_POLICIES) {
      it(`${todoStrategy}/${inversionPolicy}`, () => {
        expect(
          computeTargetOrder(issues, [], { todoStrategy, inversionPolicy })
            .order
        ).toEqual(expected[todoStrategy]);
      });
    }
  }

  it("still lets a dependency override the strategy", () => {
    const result = computeTargetOrder(issues, [link("T-3", "T-2")], {
      todoStrategy: "dates",
      inversionPolicy: "warn",
    });
    expect(result.order).toEqual(["T-4", "T-1", "T-3", "T-2"]);
  });
});

describe("computeTargetOrder", () => {
  it("defaults to Dave's decisions: dates, pull blockers up", () => {
    expect(DEFAULT_RANK_OPTIONS).toEqual({
      todoStrategy: "dates",
      inversionPolicy: "pullBlockerUp",
    });
    const issues = inBaselineOrder([
      inProgress("P-1"),
      todo("T-1", { startDate: 5 }),
      todo("T-2", { startDate: 1 }),
    ]);
    const result = computeTargetOrder(issues, [link("T-1", "P-1")]);
    expect(result.order).toEqual(["T-1", "P-1", "T-2"]);
    expect(result.pulledUp).toHaveLength(1);
  });

  it("doesn't mutate its inputs", () => {
    const issues = inBaselineOrder([
      inProgress("P-1"),
      todo("T-2"),
      todo("T-1"),
    ]);
    const links = [link("T-1", "P-1"), link("T-2", "T-1"), link("T-1", "T-2")];
    const issuesCopy = structuredClone(issues);
    const linksCopy = structuredClone(links);
    Object.freeze(issues);
    Object.freeze(links);
    for (const options of ALL_OPTIONS)
      computeTargetOrder(issues, links, options);
    expect(issues).toEqual(issuesCopy);
    expect(links).toEqual(linksCopy);
  });

  it("returns an empty result for no issues", () => {
    expect(computeTargetOrder([], [link("A-1", "A-2")])).toEqual({
      order: [],
      skipped: [],
      inversions: [],
      brokenLinks: [],
      externalBlockers: [],
      pulledUp: [],
    });
  });

  it("throws on duplicate keys", () => {
    expect(() => computeTargetOrder([todo("A-1"), todo("A-1")], [])).toThrow(
      /Duplicate/
    );
  });
});
