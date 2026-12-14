// Property tests over seeded random instances, for every To Do strategy and
// both inversion policies. Expected link sets are recomputed here from the
// tiers and pulledUp, not taken from engine internals.

import { computeTargetOrder } from "../engine";
import { compareNaturalKey } from "../graph";
import type {
  DependencyLink,
  RankableIssue,
  RankOptions,
  RankResult,
} from "../types";
import {
  ALL_OPTIONS,
  effectiveTiers,
  issue,
  label,
  mulberry32,
  positions,
  randomInstance,
  randomInt,
  respectedLinks,
  shuffled,
  type RandomInstance,
} from "./helpers";

const INSTANCES_PER_OPTION = 40; // × 8 option combinations = 320 instances

function instancesFor(seed: number): RandomInstance[] {
  const rand = mulberry32(seed);
  return Array.from({ length: INSTANCES_PER_OPTION }, (_, i) => {
    // Some small, dense instances (lots of cycles), some large, sparse ones.
    const size = i % 4 === 0 ? 2 + randomInt(rand, 10) : randomInt(rand, 201);
    const linkCount =
      i % 4 === 0 ? randomInt(rand, size * 3) : randomInt(rand, size * 2 + 1);
    return randomInstance(rand, size, linkCount);
  });
}

/**
 * Which To Do issues pull-up must move, and their anchors, recomputed by
 * brute force: X is pulled iff a chain of To Do issues leads from X (as a
 * blocker) to an In Progress issue; its anchor is the smallest such issue by
 * (categoryEnteredAt ↑ null last, priorityOrder, natural key).
 */
function expectedPulledUp(
  issues: readonly RankableIssue[],
  links: readonly DependencyLink[]
): Map<string, string> {
  const byKey = new Map(
    issues.filter((i) => !i.isSubtask).map((i) => [i.key, i])
  );
  const blocks = new Map<string, string[]>();
  for (const l of links) {
    if (l.blocker === l.blocked) continue;
    if (!byKey.has(l.blocker) || !byKey.has(l.blocked)) continue;
    blocks.set(l.blocker, [...(blocks.get(l.blocker) ?? []), l.blocked]);
  }
  const anchorBefore = (a: RankableIssue, b: RankableIssue): boolean => {
    const ea = a.categoryEnteredAt ?? Number.POSITIVE_INFINITY;
    const eb = b.categoryEnteredAt ?? Number.POSITIVE_INFINITY;
    if (a.categoryEnteredAt !== null && b.categoryEnteredAt === null)
      return true;
    if (a.categoryEnteredAt === null && b.categoryEnteredAt !== null)
      return false;
    if (ea !== eb) return ea < eb;
    if (a.priorityOrder !== b.priorityOrder)
      return a.priorityOrder < b.priorityOrder;
    return compareNaturalKey(a.key, b.key) < 0;
  };
  const result = new Map<string, string>();
  for (const start of byKey.values()) {
    if (start.tier !== 3) continue;
    let best: RankableIssue | undefined;
    const seen = new Set([start.key]);
    const queue = [start.key];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const next of blocks.get(current) ?? []) {
        const target = byKey.get(next) as RankableIssue;
        if (target.tier === 2) {
          if (best === undefined || anchorBefore(target, best)) best = target;
        } else if (target.tier === 3 && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    if (best !== undefined) result.set(start.key, best.key);
  }
  return result;
}

function checkProperties(
  { issues, links }: RandomInstance,
  options: RankOptions,
  rand: () => number
): void {
  const result = computeTargetOrder(issues, links, options);
  const at = positions(result.order);

  // (a) a permutation of the non-subtask keys
  const ranked = issues.filter((i) => !i.isSubtask).map((i) => i.key);
  expect([...result.order].sort()).toEqual([...ranked].sort());
  expect(result.skipped.map((s) => s.key).sort()).toEqual(
    issues
      .filter((i) => i.isSubtask)
      .map((i) => i.key)
      .sort()
  );

  // (b) every enforced, non-broken link has the blocker first
  for (const l of respectedLinks(issues, links, result)) {
    expect(at.get(l.blocker)).toBeLessThan(at.get(l.blocked) as number);
  }
  // Broken links are real links between ranked issues.
  for (const b of result.brokenLinks) {
    expect(links).toContainEqual({ blocker: b.blocker, blocked: b.blocked });
    expect(b.cycle).toContain(b.blocker);
    expect(b.cycle).toContain(b.blocked);
  }

  // (c) effective tiers (plain tiers under warn) never decrease
  const tiers = effectiveTiers(issues, result);
  for (let i = 1; i < result.order.length; i++) {
    expect(tiers.get(result.order[i - 1] as string)).toBeLessThanOrEqual(
      tiers.get(result.order[i] as string) as number
    );
  }

  const tierOf = new Map(issues.map((i) => [i.key, i.tier]));
  for (const inversion of result.inversions) {
    expect(inversion.blockerTier).toBe(tierOf.get(inversion.blocker));
    expect(inversion.blockedTier).toBe(tierOf.get(inversion.blocked));
    expect(inversion.blockerTier).toBeGreaterThan(inversion.blockedTier);
    expect(inversion.resolvedBy).toBe(
      options.inversionPolicy === "pullBlockerUp" && inversion.blockedTier !== 1
        ? "pullBlockerUp"
        : "warn"
    );
  }

  if (options.inversionPolicy === "warn") {
    expect(result.pulledUp).toEqual([]);
  } else {
    // pulledUp matches the brute-force model.
    const expectedAnchors = expectedPulledUp(issues, links);
    expect(new Map(result.pulledUp.map((p) => [p.key, p.anchor]))).toEqual(
      expectedAnchors
    );
    for (const pulled of result.pulledUp) {
      expect([pulled.fromTier, pulled.toTier]).toEqual([3, 2]);
    }
    // (g) a resolved inversion has its blocker first (unless the link was
    // dropped to break a cycle, which is reported in brokenLinks).
    const broken = new Set(
      result.brokenLinks.map((b) => `${b.blocker}->${b.blocked}`)
    );
    for (const inversion of result.inversions) {
      if (inversion.blockedTier === 1) continue;
      if (broken.has(`${inversion.blocker}->${inversion.blocked}`)) continue;
      expect(at.get(inversion.blocker)).toBeLessThan(
        at.get(inversion.blocked) as number
      );
    }
  }

  // (d) independent of the order of the input arrays
  const reshuffled = computeTargetOrder(
    shuffled(issues, rand),
    shuffled(links, rand),
    options
  );
  expect(reshuffled).toEqual(result);

  // (e) idempotent: the order fed back as the baseline gives the same result
  const rebased = issues.map((i) =>
    i.isSubtask ? i : { ...i, baselineIndex: at.get(i.key) as number }
  );
  const rerun: RankResult = computeTargetOrder(rebased, links, options);
  expect(rerun.order).toEqual(result.order);
  expect(rerun.brokenLinks).toEqual(result.brokenLinks);
  expect(rerun.pulledUp).toEqual(result.pulledUp);
}

describe("computeTargetOrder properties", () => {
  ALL_OPTIONS.forEach((options, optionIndex) => {
    it(`holds (a)–(e), (g) on random instances (${label(options)})`, () => {
      const rand = mulberry32(1000 + optionIndex);
      for (const instance of instancesFor(7 + optionIndex)) {
        checkProperties(instance, options, rand);
      }
    });
  });

  it("(f) with no links and currentRank, To Do keeps its baseline order", () => {
    const rand = mulberry32(99);
    for (let round = 0; round < 50; round++) {
      const { issues } = randomInstance(rand, randomInt(rand, 150), 0);
      for (const inversionPolicy of ["warn", "pullBlockerUp"] as const) {
        const { order } = computeTargetOrder(issues, [], {
          todoStrategy: "currentRank",
          inversionPolicy,
        });
        const todoInBaseline = issues
          .filter((i) => i.tier === 3 && !i.isSubtask)
          .sort((a, b) => a.baselineIndex - b.baselineIndex)
          .map((i) => i.key);
        const todoKeys = new Set(todoInBaseline);
        expect(order.filter((key) => todoKeys.has(key))).toEqual(
          todoInBaseline
        );
      }
    }
  });

  it("keeps the order and broken links after an apply even with cycles", () => {
    // A ring of equal-priority To Do issues plus chords: many cycles.
    const keys = Array.from({ length: 30 }, (_, i) => `R-${i + 1}`);
    const issues = keys.map((key, baselineIndex) =>
      issue(key, { baselineIndex: 29 - baselineIndex })
    );
    const links = keys.flatMap((key, i) => [
      { blocker: key, blocked: keys[(i + 1) % 30] as string },
      { blocker: key, blocked: keys[(i + 7) % 30] as string },
    ]);
    for (const options of ALL_OPTIONS) {
      const first = computeTargetOrder(issues, links, options);
      expect(first.brokenLinks.length).toBeGreaterThan(0);
      const at = positions(first.order);
      const second = computeTargetOrder(
        issues.map((i) => ({ ...i, baselineIndex: at.get(i.key) as number })),
        links,
        options
      );
      expect(second.order).toEqual(first.order);
      expect(second.brokenLinks).toEqual(first.brokenLinks);
    }
  });
});
