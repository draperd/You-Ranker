/**
 * Minimal-move planner and Jira rank simulator (epic §3 C).
 *
 * `planMoves(baseline, target)` turns the current order of a set of issues
 * into the target order with the fewest issue moves, expressed as a sequence
 * of `PUT /rest/agile/1.0/issue/rank` calls (≤ `batchSize` issues each,
 * anchored with exactly one of `rankAfterIssue` / `rankBeforeIssue`).
 * `applyMoves(order, moves)` reproduces Jira's semantics so the plan can be
 * proven: `applyMoves(baseline, planMoves(baseline, target).moves)` equals
 * `target`.
 *
 * **Global rank.** Jira's Rank is a single global ordering, and the real order
 * also contains issues outside the JQL set. The plan only guarantees the
 * **relative** order of the issues inside the set: every anchor is a set
 * member whose position is already final (it is stable, or was placed by an
 * earlier move of the same plan), so issues outside the set that sit between
 * set members never affect the result. The moves must be applied sequentially,
 * in the order given.
 *
 * **Undo** needs no extra code: snapshot the baseline before applying, then
 * plan `planMoves(orderAfterApply, baselineSnapshot)`.
 *
 * Pure: no React, Forge or Jira imports.
 */

/** One rank call: `issues` (in order) become one block next to the anchor. Exactly one anchor is set. */
export interface RankMove {
  issues: string[];
  rankAfterIssue?: string;
  rankBeforeIssue?: string;
}

/**
 * A plan of rank calls. `movedKeys` and `stableKeys` are both listed in
 * **target order**; `movedKeys.length` is the proven minimum number of issues
 * that must move.
 */
export interface MovePlan {
  moves: RankMove[];
  movedKeys: string[];
  stableKeys: string[];
}

/** Default and Jira's maximum number of issues per rank call. */
const DEFAULT_BATCH_SIZE = 50;

/**
 * A longest strictly increasing subsequence of `seq`, as ascending indices
 * into `seq`, in O(n log n) (patience sorting with predecessor links).
 *
 * Equal values never chain (strict comparison: each value goes on the pile
 * found by lower_bound over the pile tails). When several LIS exist, the one
 * returned is deterministic: each pile's tail always holds the smallest end
 * value seen for that length (the latest index among equal values), every
 * element links to the tail of the previous pile at the moment it was placed,
 * and the result is reconstructed backwards from the final tail of the last
 * pile. So it ends at the smallest possible final value, e.g.
 * `[3, 1, 2, 5, 4]` → indices `[1, 2, 4]` (values 1, 2, 4).
 */
export function longestIncreasingSubsequence(seq: number[]): number[] {
  const n = seq.length;
  const values = Float64Array.from(seq);
  // tails[k] = index into seq of the current tail of pile k (LIS length k + 1).
  const tails = new Int32Array(n);
  // prev[i] = index of the element before i in its subsequence, or -1.
  const prev = new Int32Array(n).fill(-1);
  let length = 0;

  for (let i = 0; i < n; i++) {
    const v = values[i] as number;
    // lower_bound: first pile whose tail value is >= v.
    let lo = 0;
    let hi = length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((values[tails[mid] as number] as number) < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1] as number;
    tails[lo] = i;
    if (lo === length) length++;
  }

  const result = new Array<number>(length);
  let k = length > 0 ? (tails[length - 1] as number) : -1;
  for (let j = length - 1; j >= 0; j--) {
    result[j] = k;
    k = prev[k] as number;
  }
  return result;
}

/** Map each key to its index, throwing on duplicates. */
function indexKeys(keys: string[], name: string): Map<string, number> {
  const index = new Map<string, number>();
  keys.forEach((key, i) => {
    if (index.has(key)) {
      throw new Error(`planMoves: duplicate key "${key}" in ${name}`);
    }
    index.set(key, i);
  });
  return index;
}

/**
 * Plan the fewest issue moves that turn `baseline` into `target`.
 *
 * The baseline position of each issue, listed in target order, forms a
 * sequence; its longest increasing subsequence (see
 * {@link longestIncreasingSubsequence}) is left untouched (`stableKeys`) and
 * every other issue moves (`movedKeys`, n − |LIS|, the minimum). The moved
 * issues are grouped into maximal runs of consecutive keys in target order and
 * emitted top-down:
 * - a run at target index i > 0 is placed `rankAfterIssue: target[i - 1]`,
 *   which is stable or already placed by an earlier move;
 * - a run at the very top is placed `rankBeforeIssue` the first issue after it,
 *   which is stable because the run is maximal;
 * - a run longer than `batchSize` is split into chunks, each later chunk placed
 *   `rankAfterIssue` the last key of the previous chunk.
 *
 * Throws if the two orders aren't the same set of distinct keys, or if
 * `batchSize` isn't a positive integer. See the module comment for the global
 * rank caveat and undo.
 */
export function planMoves(
  baseline: string[],
  target: string[],
  opts: { batchSize?: number } = {}
): MovePlan {
  const batchSize = opts.batchSize ?? DEFAULT_BATCH_SIZE;
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error(
      `planMoves: batchSize must be a positive integer, got ${batchSize}`
    );
  }
  if (baseline.length !== target.length) {
    throw new Error(
      `planMoves: baseline has ${baseline.length} keys but target has ${target.length}`
    );
  }
  const pos = indexKeys(baseline, "baseline");
  indexKeys(target, "target");

  const n = target.length;
  const seq = new Array<number>(n);
  let identical = true;
  target.forEach((key, i) => {
    const p = pos.get(key);
    if (p === undefined) {
      throw new Error(`planMoves: key "${key}" is in target but not baseline`);
    }
    seq[i] = p;
    if (p !== i) identical = false;
  });

  if (n <= 1 || identical) {
    return { moves: [], movedKeys: [], stableKeys: [...target] };
  }

  const stable = new Uint8Array(n);
  for (const i of longestIncreasingSubsequence(seq)) stable[i] = 1;

  const moves: RankMove[] = [];
  const movedKeys: string[] = [];
  const stableKeys: string[] = [];

  const emitRun = (
    run: string[],
    anchor: { rankAfterIssue: string } | { rankBeforeIssue: string }
  ): void => {
    for (let start = 0; start < run.length; start += batchSize) {
      const issues = run.slice(start, start + batchSize);
      const prevLast = run[start - 1];
      if (prevLast === undefined) moves.push({ issues, ...anchor });
      else moves.push({ issues, rankAfterIssue: prevLast });
    }
  };

  let run: string[] = [];
  // The key just before the current run in target order (undefined at the top).
  let runAfter: string | undefined;
  let prevKey: string | undefined;
  target.forEach((key, i) => {
    if (stable[i] === 1) {
      stableKeys.push(key);
      if (run.length > 0) {
        emitRun(
          run,
          runAfter === undefined
            ? { rankBeforeIssue: key }
            : { rankAfterIssue: runAfter }
        );
        run = [];
      }
    } else {
      movedKeys.push(key);
      if (run.length === 0) runAfter = prevKey;
      run.push(key);
    }
    prevKey = key;
  });
  // A trailing run can't start at the top: |LIS| >= 1, so a stable key precedes it.
  if (run.length > 0 && runAfter !== undefined) {
    emitRun(run, { rankAfterIssue: runAfter });
  }

  return { moves, movedKeys, stableKeys };
}

/**
 * Simulate Jira's rank calls on `order`: for each move, in sequence, remove
 * the listed issues and reinsert them as one block, in the listed order,
 * immediately after `rankAfterIssue` (or before `rankBeforeIssue`).
 *
 * Returns a new array; `order` isn't mutated. Throws if a move has no issues,
 * duplicate issues, an issue not in the order, not exactly one anchor, or an
 * anchor that is missing from the order or among the move's own issues.
 */
export function applyMoves(order: string[], moves: RankMove[]): string[] {
  let current = [...order];
  moves.forEach((move, m) => {
    const where = `applyMoves: move ${m}`;
    const after = move.rankAfterIssue;
    const before = move.rankBeforeIssue;
    if ((after === undefined) === (before === undefined)) {
      throw new Error(
        `${where} must set exactly one of rankAfterIssue / rankBeforeIssue`
      );
    }
    const anchor = (after ?? before) as string;
    if (move.issues.length === 0) {
      throw new Error(`${where} has no issues`);
    }
    const moving = new Set(move.issues);
    if (moving.size !== move.issues.length) {
      throw new Error(`${where} lists an issue more than once`);
    }
    if (moving.has(anchor)) {
      throw new Error(`${where}: anchor "${anchor}" is one of its own issues`);
    }
    const present = new Set(current);
    for (const issue of move.issues) {
      if (!present.has(issue)) {
        throw new Error(`${where}: issue "${issue}" is not in the order`);
      }
    }
    if (!present.has(anchor)) {
      throw new Error(`${where}: anchor "${anchor}" is not in the order`);
    }

    const rest = current.filter((key) => !moving.has(key));
    const at = rest.indexOf(anchor) + (after !== undefined ? 1 : 0);
    rest.splice(at, 0, ...move.issues);
    current = rest;
  });
  return current;
}
