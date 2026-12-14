// Kahn's algorithm with a min-heap over the enforced edges (epic §3B).
// Comparators compare with < / >, never by subtraction: Infinity - Infinity
// is NaN.

import { MinHeap } from "./heap";
import type { RankNode } from "./graph";
import type { TodoStrategy } from "./types";

type Comparator = (a: RankNode, b: RankNode) => number;

function compareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareNullLast(
  a: number | null | undefined,
  b: number | null | undefined
): number {
  const aMissing = a === null || a === undefined;
  const bMissing = b === null || b === undefined;
  if (aMissing) return bMissing ? 0 : 1;
  if (bMissing) return -1;
  return compareNumbers(a, b);
}

/** baselineIndex, then natural key (= node index). */
function byBaseline(a: RankNode, b: RankNode): number {
  return (
    compareNumbers(a.issue.baselineIndex, b.issue.baselineIndex) ||
    compareNumbers(a.index, b.index)
  );
}

/** Done / In Progress: entered category ↑ (null last), priority, baseline, key. */
function byCategoryEntry(a: RankNode, b: RankNode): number {
  return (
    compareNullLast(a.sortEnteredAt, b.sortEnteredAt) ||
    compareNumbers(a.sortPriority, b.sortPriority) ||
    byBaseline(a, b)
  );
}

const todoComparators: Record<TodoStrategy, Comparator> = {
  currentRank: byBaseline,
  priority: (a, b) =>
    compareNumbers(a.issue.priorityOrder, b.issue.priorityOrder) ||
    byBaseline(a, b),
  dates: (a, b) =>
    compareNullLast(
      a.issue.startDate ?? a.issue.endDate,
      b.issue.startDate ?? b.issue.endDate
    ) ||
    compareNullLast(a.issue.endDate, b.issue.endDate) ||
    byBaseline(a, b),
  created: (a, b) =>
    compareNumbers(
      a.issue.categoryEnteredAt ?? a.issue.created,
      b.issue.categoryEnteredAt ?? b.issue.created
    ) ||
    compareNumbers(a.issue.priorityOrder, b.issue.priorityOrder) ||
    byBaseline(a, b),
};

/** The sort comparator for a To Do strategy: effective tier first, lower wins. */
export function compareFor(strategy: TodoStrategy): Comparator {
  const todo = todoComparators[strategy];
  return (a, b) => {
    if (a.effTier !== b.effTier) return a.effTier < b.effTier ? -1 : 1;
    return a.effTier === 3 ? todo(a, b) : byCategoryEntry(a, b);
  };
}

/**
 * Topological order of `nodes` over the acyclic `enforced` edges, always
 * taking the best available node by `compare`. Throws if a cycle is left.
 */
export function kahnOrder(
  nodes: readonly RankNode[],
  enforced: readonly (readonly number[])[],
  compare: Comparator
): RankNode[] {
  const inDegree = new Int32Array(nodes.length);
  for (const out of enforced) {
    for (const w of out) inDegree[w] = (inDegree[w] as number) + 1;
  }
  const heap = new MinHeap<RankNode>(compare);
  for (const node of nodes) {
    if (inDegree[node.index] === 0) heap.push(node);
  }
  const order: RankNode[] = [];
  for (let node = heap.pop(); node !== undefined; node = heap.pop()) {
    order.push(node);
    for (const w of enforced[node.index] as readonly number[]) {
      const left = (inDegree[w] as number) - 1;
      inDegree[w] = left;
      if (left === 0) heap.push(nodes[w] as RankNode);
    }
  }
  if (order.length !== nodes.length) {
    throw new Error(
      `Ranking bug: ${nodes.length - order.length} issues left in a dependency cycle`
    );
  }
  return order;
}
