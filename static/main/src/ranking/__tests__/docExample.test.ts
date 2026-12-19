// Guards the worked example in docs/RANKING.md (Y09). The block between the
// `worked-example` markers is *generated* from the real engine and planner by
// `renderWorkedExample()` below, and this test requires the doc to match it
// byte for byte: change the comparators, the pull-up rule or the planner and
// the doc has to be regenerated, so it can't quietly drift.
//
// The doc is read with Vite's raw import. `node:fs` doesn't typecheck here:
// static/main/tsconfig.json sets `types: ["vitest/globals", "vite/client"]`,
// and `vite/client` is what declares `*?raw`.
import rankingDoc from "../../../../../docs/RANKING.md?raw";
import { computeTargetOrder } from "../engine";
import { applyMoves, longestIncreasingSubsequence, planMoves } from "../moves";
import type { DependencyLink, RankableIssue, Tier } from "../types";

const START = "<!-- worked-example:start -->";
const END = "<!-- worked-example:end -->";

const day = (text: string): number => Date.parse(`${text}T00:00:00.000Z`);

/** 0 = highest, as in `RankableIssue.priorityOrder`; no priority = Infinity. */
const PRIORITY: Record<string, number> = {
  Highest: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};

interface FixtureIssue {
  key: string;
  tier: Tier;
  priority: string | null;
  /** When it entered its current status category, for tiers 1 and 2. */
  entered: string | null;
  /** The `dates` strategy's end date (the due date), for tier 3. */
  due: string | null;
}

/**
 * Eight issues in this baseline (current rank) order, chosen so the example
 * shows every rule that matters: a dependency inside To Do (YR-8 → YR-4), an
 * inversion that `pullBlockerUp` resolves (YR-6 → YR-5), a null due date
 * (YR-1), and real moves in both directions.
 */
const FIXTURE: FixtureIssue[] = [
  { key: "YR-1", tier: 3, priority: "Medium", entered: null, due: null },
  { key: "YR-2", tier: 2, priority: "High", entered: "2026-01-10", due: null },
  { key: "YR-3", tier: 1, priority: "Low", entered: "2026-01-05", due: null },
  {
    key: "YR-4",
    tier: 3,
    priority: "Highest",
    entered: null,
    due: "2026-02-01",
  },
  { key: "YR-5", tier: 2, priority: "Low", entered: "2026-01-20", due: null },
  { key: "YR-6", tier: 3, priority: "High", entered: null, due: "2026-01-15" },
  { key: "YR-7", tier: 1, priority: "High", entered: "2026-01-01", due: null },
  { key: "YR-8", tier: 3, priority: null, entered: null, due: "2026-03-01" },
];

/** YR-6 blocks YR-5 (an inversion) and YR-8 blocks YR-4 (same tier). */
const LINKS: DependencyLink[] = [
  { blocker: "YR-6", blocked: "YR-5" },
  { blocker: "YR-8", blocked: "YR-4" },
];

const ISSUES: RankableIssue[] = FIXTURE.map((issue, baselineIndex) => ({
  key: issue.key,
  baselineIndex,
  tier: issue.tier,
  categoryEnteredAt: issue.entered === null ? null : day(issue.entered),
  priorityOrder:
    issue.priority === null
      ? Number.POSITIVE_INFINITY
      : (PRIORITY[issue.priority] as number),
  created: day("2025-12-01") + baselineIndex * 60_000,
  startDate: null,
  endDate: issue.due === null ? null : day(issue.due),
  isSubtask: false,
}));

const BASELINE = ISSUES.map((issue) => issue.key);
const BY_KEY = new Map(FIXTURE.map((issue) => [issue.key, issue]));

const TIER_NAME: Record<Tier, string> = {
  1: "Done",
  2: "In Progress",
  3: "To Do",
};

const cell = (text: string, width: number): string => text.padEnd(width);
const position = (index: number): string => String(index + 1).padStart(2);

const fixtureOf = (key: string): FixtureIssue =>
  BY_KEY.get(key) as FixtureIssue;

/** The engine's sort fields for an issue of tier 1 or 2, rendered. */
function enteredText(key: string): string {
  const issue = fixtureOf(key);
  const entered = issue.entered ?? "never";
  return `entered ${entered}, ${issue.priority ?? "no priority"}`;
}

/** The `dates` strategy's sort fields for a To Do issue, rendered. */
function datesText(key: string): string {
  const issue = fixtureOf(key);
  if (issue.due === null) return "no dates (last)";
  return `due ${issue.due}, ${issue.priority ?? "no priority"}`;
}

/**
 * The worked example, generated from the real code: the baseline, the
 * computed target order and why each issue sits there, the stable and moved
 * issues, the rank calls and the order those calls produce.
 */
export function renderWorkedExample(): string {
  // No options: the defaults are exactly Dates + Pull blockers up.
  const result = computeTargetOrder(ISSUES, LINKS);
  const plan = planMoves(BASELINE, result.order);
  const after = applyMoves(BASELINE, plan.moves);

  const pulledUpBy = new Map(
    result.pulledUp.map((pulled) => [pulled.key, pulled])
  );
  const moved = new Set(plan.movedKeys);
  const baselinePosition = new Map(BASELINE.map((key, index) => [key, index]));
  const blockersOf = (key: string): string[] =>
    LINKS.filter((link) => link.blocked === key).map((link) => link.blocker);

  const lines: string[] = [];
  lines.push("Baseline (the current rank order)");
  FIXTURE.forEach((issue, index) => {
    const sort =
      issue.tier === 3 ? datesText(issue.key) : enteredText(issue.key);
    lines.push(
      `  ${position(index)}  ${cell(issue.key, 5)} ${cell(TIER_NAME[issue.tier], 12)} ${sort}`
    );
  });

  lines.push("");
  lines.push(
    `Target order (Dates, Pull blockers up, Blocks) — ${plan.movedKeys.length} moves in ${plan.moves.length} rank calls`
  );
  result.order.forEach((key, index) => {
    const issue = fixtureOf(key);
    const pulled = pulledUpBy.get(key);
    // A pulled-up issue sorts on its anchor's fields, not its own.
    const tier =
      pulled === undefined ? TIER_NAME[issue.tier] : `${TIER_NAME[2]} ↑`;
    const sort =
      pulled === undefined
        ? issue.tier === 3
          ? datesText(key)
          : enteredText(key)
        : enteredText(pulled.anchor);
    const notes: string[] = [
      moved.has(key)
        ? `moved, from ${String((baselinePosition.get(key) as number) + 1)}`
        : "stable",
    ];
    if (pulled !== undefined) {
      notes.push(
        `pulled up above ${pulled.anchor}, which it blocks, so it takes ${pulled.anchor}'s sort position`
      );
    }
    for (const blocker of blockersOf(key)) {
      notes.push(`after ${blocker}, which blocks it`);
    }
    lines.push(
      `  ${position(index)}  ${cell(key, 5)} ${cell(tier, 14)} ${cell(sort, 34)} ${notes.join("; ")}`
    );
  });

  const sequence = result.order.map(
    (key) => baselinePosition.get(key) as number
  );
  const stable = longestIncreasingSubsequence(sequence);
  lines.push("");
  lines.push(
    `Stable — a longest increasing subsequence of baseline positions: ${stable
      .map(
        (at) =>
          `${result.order[at] as string} (position ${(sequence[at] as number) + 1})`
      )
      .join(", ")}`
  );
  lines.push(
    `Moved (${String(plan.movedKeys.length)}): ${plan.movedKeys.join(", ")}`
  );

  lines.push("");
  lines.push("Rank calls, in this order");
  plan.moves.forEach((move, index) => {
    const anchor =
      move.rankAfterIssue === undefined
        ? `rankBeforeIssue=${String(move.rankBeforeIssue)}`
        : `rankAfterIssue=${move.rankAfterIssue}`;
    lines.push(
      `  call ${String(index + 1)}: ${anchor}, issues=[${move.issues.join(", ")}]`
    );
  });

  lines.push("");
  lines.push("Order after the calls");
  lines.push(`  ${after.join(", ")}`);
  return lines.join("\n");
}

/** The single fenced block between the doc's worked-example markers. */
function blockInDoc(): string {
  if (rankingDoc.split(START).length !== 2) {
    throw new Error(
      `docs/RANKING.md must contain exactly one ${START} marker pair`
    );
  }
  if (rankingDoc.split(END).length !== 2) {
    throw new Error(
      `docs/RANKING.md must contain exactly one ${END} marker pair`
    );
  }
  const from = rankingDoc.indexOf(START) + START.length;
  const inner = rankingDoc.slice(from, rankingDoc.indexOf(END)).trim();
  const lines = inner.split("\n");
  const first = lines[0] ?? "";
  const last = lines[lines.length - 1] ?? "";
  if (!first.startsWith("```") || last !== "```") {
    throw new Error(
      "the worked example between the markers must be one fenced block"
    );
  }
  return lines.slice(1, -1).join("\n");
}

const computed = computeTargetOrder(ISSUES, LINKS);
const computedPlan = planMoves(BASELINE, computed.order);

test("the worked example in docs/RANKING.md is what the code produces", () => {
  const rendered = renderWorkedExample();
  const documented = blockInDoc();
  if (rendered !== documented) {
    // Print it on drift, so the new block can be pasted into the doc.
    // eslint-disable-next-line no-console
    console.log(rendered);
  }
  expect(rendered).toBe(documented);
});

test("the plan reproduces the target order", () => {
  expect(applyMoves(BASELINE, computedPlan.moves)).toEqual(computed.order);
});

test("the plan moves exactly the issues outside a longest increasing subsequence", () => {
  const baselinePosition = new Map(BASELINE.map((key, index) => [key, index]));
  const sequence = computed.order.map(
    (key) => baselinePosition.get(key) as number
  );
  expect(computedPlan.movedKeys.length).toBe(
    computed.order.length - longestIncreasingSubsequence(sequence).length
  );
});

test("a second run over the target order plans no moves", () => {
  expect(planMoves(computed.order, computed.order).moves).toEqual([]);
});

test("the fixture covers the shapes the doc claims", () => {
  expect(BY_KEY.size).toBe(8);
  expect(computed.pulledUp.map((pulled) => pulled.key)).toEqual(["YR-6"]);
  expect(computed.inversions.map((inversion) => inversion.resolvedBy)).toEqual([
    "pullBlockerUp",
  ]);
  expect(computed.brokenLinks).toEqual([]);
  expect(computed.externalBlockers).toEqual([]);
  expect(computed.skipped).toEqual([]);
});
