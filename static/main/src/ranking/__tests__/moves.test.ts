import {
  applyMoves,
  longestIncreasingSubsequence,
  planMoves,
  type RankMove,
} from "../moves";

/** Small seeded PRNG (mulberry32): deterministic property tests, no dependencies. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const randInt = (rand: () => number, n: number) => Math.floor(rand() * n);

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randInt(rand, i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const keys = (n: number, prefix = "K") =>
  Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`);

/** An identity order with a few adjacent swaps, far swaps or block moves. */
function mostlySorted(items: string[], rand: () => number): string[] {
  const out = [...items];
  const n = out.length;
  if (n < 2) return out;
  const edits = 1 + randInt(rand, 5);
  for (let e = 0; e < edits; e++) {
    const kind = randInt(rand, 3);
    if (kind === 0) {
      const i = randInt(rand, n - 1);
      [out[i], out[i + 1]] = [out[i + 1] as string, out[i] as string];
    } else if (kind === 1) {
      const i = randInt(rand, n);
      const j = randInt(rand, n);
      [out[i], out[j]] = [out[j] as string, out[i] as string];
    } else {
      const start = randInt(rand, n);
      const len = 1 + randInt(rand, Math.min(120, n - start));
      const block = out.splice(start, len);
      out.splice(randInt(rand, out.length + 1), 0, ...block);
    }
  }
  return out;
}

/** O(n²) DP reference for the LIS length. */
function lisLengthReference(seq: number[]): number {
  const best: number[] = [];
  let max = 0;
  seq.forEach((v, i) => {
    let b = 1;
    for (let j = 0; j < i; j++) {
      if ((seq[j] as number) < v) b = Math.max(b, (best[j] as number) + 1);
    }
    best.push(b);
    max = Math.max(max, b);
  });
  return max;
}

function expectStrictlyIncreasing(seq: number[], indices: number[]): void {
  for (let j = 1; j < indices.length; j++) {
    expect(indices[j] as number).toBeGreaterThan(indices[j - 1] as number);
    expect(seq[indices[j] as number] as number).toBeGreaterThan(
      seq[indices[j - 1] as number] as number
    );
  }
}

const lisLengthOf = (baseline: string[], target: string[]) => {
  const pos = new Map(baseline.map((k, i) => [k, i]));
  return longestIncreasingSubsequence(target.map((k) => pos.get(k) as number))
    .length;
};

describe("longestIncreasingSubsequence", () => {
  it("handles empty and single-element input", () => {
    expect(longestIncreasingSubsequence([])).toEqual([]);
    expect(longestIncreasingSubsequence([7])).toEqual([0]);
  });

  it("returns the deterministic LIS ending at the smallest final value", () => {
    expect(longestIncreasingSubsequence([3, 1, 2, 5, 4])).toEqual([1, 2, 4]);
    expect(longestIncreasingSubsequence([0, 1, 2, 3])).toEqual([0, 1, 2, 3]);
    expect(longestIncreasingSubsequence([3, 2, 1, 0])).toEqual([3]);
    const classic = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];
    expect(longestIncreasingSubsequence(classic)).toEqual([0, 4, 6, 9, 13, 15]);
  });

  it("never chains equal values", () => {
    expect(longestIncreasingSubsequence([2, 2, 2])).toHaveLength(1);
    const seq = [1, 3, 3, 2, 4, 4, 5];
    const lis = longestIncreasingSubsequence(seq);
    expect(lis).toHaveLength(4);
    expectStrictlyIncreasing(seq, lis);
  });

  it("matches the O(n²) DP reference length on random inputs", () => {
    const rand = mulberry32(42);
    for (let c = 0; c < 300; c++) {
      const n = randInt(rand, 201);
      const range = 1 + randInt(rand, 2 * n + 1);
      const seq = Array.from({ length: n }, () => randInt(rand, range));
      const lis = longestIncreasingSubsequence(seq);
      expect(lis).toHaveLength(lisLengthReference(seq));
      expectStrictlyIncreasing(seq, lis);
    }
  });
});

describe("planMoves examples", () => {
  it("plans no moves for identical orders", () => {
    const order = keys(5);
    expect(planMoves(order, [...order])).toEqual({
      moves: [],
      movedKeys: [],
      stableKeys: order,
    });
  });

  it("handles n = 0 and n = 1", () => {
    expect(planMoves([], [])).toEqual({
      moves: [],
      movedKeys: [],
      stableKeys: [],
    });
    expect(planMoves(["A"], ["A"])).toEqual({
      moves: [],
      movedKeys: [],
      stableKeys: ["A"],
    });
  });

  it("moves one issue in one call for a single swap", () => {
    const baseline = ["A", "B", "C", "D"];
    const target = ["A", "C", "B", "D"];
    const plan = planMoves(baseline, target);
    expect(plan.movedKeys).toHaveLength(1);
    expect(plan.moves).toHaveLength(1);
    expect(applyMoves(baseline, plan.moves)).toEqual(target);
  });

  it("moves an issue to the very top with rankBeforeIssue", () => {
    const baseline = ["A", "B", "C", "D"];
    const target = ["D", "A", "B", "C"];
    const plan = planMoves(baseline, target);
    expect(plan).toEqual({
      moves: [{ issues: ["D"], rankBeforeIssue: "A" }],
      movedKeys: ["D"],
      stableKeys: ["A", "B", "C"],
    });
    expect(applyMoves(baseline, plan.moves)).toEqual(target);
  });

  it("moves an issue to the very bottom with rankAfterIssue", () => {
    const baseline = ["A", "B", "C", "D"];
    const target = ["B", "C", "D", "A"];
    const plan = planMoves(baseline, target);
    expect(plan).toEqual({
      moves: [{ issues: ["A"], rankAfterIssue: "D" }],
      movedKeys: ["A"],
      stableKeys: ["B", "C", "D"],
    });
    expect(applyMoves(baseline, plan.moves)).toEqual(target);
  });

  it("moves 4 of 5 for a full reversal", () => {
    const baseline = ["A", "B", "C", "D", "E"];
    const target = [...baseline].reverse();
    const plan = planMoves(baseline, target);
    expect(plan.movedKeys).toHaveLength(4);
    expect(plan.stableKeys).toHaveLength(1);
    expect(applyMoves(baseline, plan.moves)).toEqual(target);
  });

  it("splits a run of 120 moved issues into 50/50/20 with chained anchors", () => {
    const block = keys(120, "M");
    const stable = keys(200, "S");
    const baseline = [...stable, ...block];
    const target = ["S-1", ...block, ...stable.slice(1)];
    const plan = planMoves(baseline, target);
    expect(plan.movedKeys).toEqual(block);
    expect(plan.stableKeys).toEqual(stable);
    expect(plan.moves.map((m) => m.issues.length)).toEqual([50, 50, 20]);
    expect(plan.moves.map((m) => m.rankAfterIssue)).toEqual([
      "S-1",
      "M-50",
      "M-100",
    ]);
    expect(plan.moves.every((m) => m.rankBeforeIssue === undefined)).toBe(true);
    expect(applyMoves(baseline, plan.moves)).toEqual(target);
  });

  it("chains a top run across chunks, the first anchored before", () => {
    const baseline = ["A", "B", "C", "D", "E", "S"];
    const target = ["E", "D", "C", "B", "A", "S"];
    // seq = [4, 3, 2, 1, 0, 5]: the LIS is [0, 5] → A and S stay put.
    const plan = planMoves(baseline, target, { batchSize: 3 });
    expect(plan.stableKeys).toEqual(["A", "S"]);
    expect(plan.moves).toEqual([
      { issues: ["E", "D", "C"], rankBeforeIssue: "A" },
      { issues: ["B"], rankAfterIssue: "C" },
    ]);
    expect(applyMoves(baseline, plan.moves)).toEqual(target);
  });

  it("emits interleaved runs top-down with batchSize respected", () => {
    const baseline = keys(12);
    const target = [
      "K-3",
      "K-1",
      "K-12",
      "K-11",
      "K-2",
      "K-4",
      "K-10",
      "K-9",
      "K-8",
      "K-7",
      "K-5",
      "K-6",
    ];
    const plan = planMoves(baseline, target, { batchSize: 3 });
    expect(plan.movedKeys).toHaveLength(12 - lisLengthOf(baseline, target));
    expect(plan.moves.length).toBeGreaterThan(1);
    for (const move of plan.moves) {
      expect(move.issues.length).toBeLessThanOrEqual(3);
    }
    expect(applyMoves(baseline, plan.moves)).toEqual(target);
  });

  it("is undone by planning back to the baseline snapshot", () => {
    const baseline = ["A", "B", "C", "D", "E", "F"];
    const target = ["C", "A", "F", "B", "E", "D"];
    const applied = applyMoves(baseline, planMoves(baseline, target).moves);
    expect(applied).toEqual(target);
    const undo = planMoves(applied, baseline);
    expect(applyMoves(applied, undo.moves)).toEqual(baseline);
  });

  it("throws on mismatched or invalid input", () => {
    expect(() => planMoves(["A", "B"], ["A"])).toThrow(/2 keys.*1/);
    expect(() => planMoves(["A", "A"], ["A", "B"])).toThrow(
      /duplicate key "A" in baseline/
    );
    expect(() => planMoves(["A", "B"], ["B", "B"])).toThrow(
      /duplicate key "B" in target/
    );
    expect(() => planMoves(["A", "B"], ["A", "C"])).toThrow(
      /"C" is in target but not baseline/
    );
  });

  it("throws on a batchSize that isn't a positive integer", () => {
    for (const batchSize of [0, -1, 2.5, Number.NaN]) {
      expect(() => planMoves(["A"], ["A"], { batchSize })).toThrow(
        /batchSize must be a positive integer/
      );
    }
  });
});

describe("applyMoves", () => {
  const order = ["A", "B", "C", "D"];

  it("reinserts the block after or before the anchor without mutating input", () => {
    const input = [...order];
    expect(
      applyMoves(input, [{ issues: ["D", "A"], rankAfterIssue: "B" }])
    ).toEqual(["B", "D", "A", "C"]);
    expect(
      applyMoves(input, [{ issues: ["A"], rankBeforeIssue: "D" }])
    ).toEqual(["B", "C", "A", "D"]);
    expect(input).toEqual(order);
    expect(applyMoves(input, [])).toEqual(order);
  });

  it.each<[string, RankMove, RegExp]>([
    [
      "both anchors",
      { issues: ["A"], rankAfterIssue: "B", rankBeforeIssue: "C" },
      /exactly one/,
    ],
    ["no anchor", { issues: ["A"] }, /exactly one/],
    ["no issues", { issues: [], rankAfterIssue: "B" }, /no issues/],
    [
      "a duplicate issue",
      { issues: ["A", "A"], rankAfterIssue: "B" },
      /more than once/,
    ],
    [
      "the anchor among its issues",
      { issues: ["A", "B"], rankAfterIssue: "B" },
      /anchor "B" is one of its own issues/,
    ],
    [
      "an unknown issue",
      { issues: ["X"], rankAfterIssue: "B" },
      /issue "X" is not in the order/,
    ],
    [
      "a missing anchor",
      { issues: ["A"], rankBeforeIssue: "Z" },
      /anchor "Z" is not in the order/,
    ],
  ])("throws on %s", (_name, move, message) => {
    expect(() => applyMoves(order, [move])).toThrow(message);
  });
});

describe("planMoves properties", () => {
  it("holds (a)–(f) over 500 seeded random cases", () => {
    const rand = mulberry32(20261214);
    for (let c = 0; c < 500; c++) {
      // Mostly small n, with a handful of cases near 2000.
      const n =
        c % 100 === 0
          ? 1900 + randInt(rand, 101)
          : c % 10 === 0
            ? randInt(rand, 500)
            : randInt(rand, 80);
      const baseline = keys(n);
      const target =
        c % 2 === 0 ? shuffle(baseline, rand) : mostlySorted(baseline, rand);
      const batchSize = c % 3 === 0 ? 1 + randInt(rand, 10) : 50;
      const plan = planMoves(baseline, target, { batchSize });

      // (a) the simulator reproduces the target.
      expect(applyMoves(baseline, plan.moves)).toEqual(target);
      // (b) minimal: n − |LIS| issues move.
      expect(plan.movedKeys).toHaveLength(n - lisLengthOf(baseline, target));
      expect(plan.movedKeys.length + plan.stableKeys.length).toBe(n);
      // (c) batch size and exactly one anchor, not among the move's issues.
      for (const move of plan.moves) {
        expect(move.issues.length).toBeGreaterThan(0);
        expect(move.issues.length).toBeLessThanOrEqual(batchSize);
        const anchors = [move.rankAfterIssue, move.rankBeforeIssue].filter(
          (a) => a !== undefined
        );
        expect(anchors).toHaveLength(1);
        expect(move.issues).not.toContain(anchors[0]);
      }
      // (d) the stable keys keep their relative order (in baseline and target).
      const stable = new Set(plan.stableKeys);
      expect(baseline.filter((k) => stable.has(k))).toEqual(plan.stableKeys);
      expect(target.filter((k) => stable.has(k))).toEqual(plan.stableKeys);
      // (e) undo restores the baseline.
      expect(applyMoves(target, planMoves(target, baseline).moves)).toEqual(
        baseline
      );
      // (f) re-planning target → target is a no-op.
      expect(planMoves(target, target).moves).toEqual([]);
    }
  });
});

describe("planMoves performance", () => {
  it("plans a 10,000-issue random permutation in under 200 ms", () => {
    const rand = mulberry32(7);
    const baseline = keys(10_000);
    const target = shuffle(baseline, rand);
    planMoves(baseline, target); // warm-up
    const start = performance.now();
    const plan = planMoves(baseline, target);
    const elapsed = performance.now() - start;
    expect(plan.movedKeys.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(200);
  });
});
