// The dependency graph (epic §3B): which links are enforced, the inversion
// rule (warn / pull blockers up), and cycle breaking with Tarjan's SCC.
// Nodes are integer indices in natural-key order, so iterating 0..n-1 (and
// ascending adjacency lists) is deterministic regardless of input order.

import type {
  BrokenLink,
  DependencyLink,
  ExternalBlocker,
  Inversion,
  InversionPolicy,
  PulledUp,
  RankableIssue,
  Tier,
} from "./types";

interface KeyParts {
  key: string;
  prefix: string;
  /** The numeric suffix without leading zeros, or null when not numeric. */
  digits: string | null;
}

function keyParts(key: string): KeyParts {
  const dash = key.lastIndexOf("-");
  if (dash <= 0) return { key, prefix: key, digits: null };
  const suffix = key.slice(dash + 1);
  return {
    key,
    prefix: key.slice(0, dash),
    digits: /^\d+$/.test(suffix) ? suffix.replace(/^0+(?=\d)/, "") : null,
  };
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareParts(a: KeyParts, b: KeyParts): number {
  const byPrefix = compareStrings(a.prefix, b.prefix);
  if (byPrefix !== 0) return byPrefix;
  if (a.digits !== null && b.digits !== null) {
    // Numeric without Number(): exact for any length.
    if (a.digits.length !== b.digits.length) {
      return a.digits.length < b.digits.length ? -1 : 1;
    }
    const byNumber = compareStrings(a.digits, b.digits);
    if (byNumber !== 0) return byNumber;
  } else if (a.digits !== null) {
    return -1; // numeric suffixes before non-numeric ones (keeps it transitive)
  } else if (b.digits !== null) {
    return 1;
  }
  return compareStrings(a.key, b.key);
}

/**
 * Jira key order: project prefix (plain code-unit comparison, not
 * locale-dependent), then the issue number numerically. Keys without a
 * numeric suffix sort after numbered keys of the same prefix, by plain string.
 */
export function compareNaturalKey(a: string, b: string): number {
  return compareParts(keyParts(a), keyParts(b));
}

export interface RankNode {
  key: string;
  issue: RankableIssue;
  /** Natural-key position, also the node's index in RankGraph.nodes. */
  index: number;
  /** The issue's tier after pull-up (= its own tier under `warn`). */
  effTier: Tier;
  /** Tier 1–2 sort fields; pulled-up nodes inherit their anchor's. */
  sortEnteredAt: number | null;
  sortPriority: number;
}

export interface RankGraph {
  /** Non-subtask issues in natural-key order. */
  nodes: RankNode[];
  /** Enforced edges: blocker index → ascending blocked indices. */
  enforced: number[][];
  skipped: { key: string; reason: "subtask" }[];
  externalBlockers: ExternalBlocker[];
  inversions: Inversion[];
  pulledUp: PulledUp[];
}

function compareNullLast(a: number | null, b: number | null): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byKeyPair(
  a: { blocked: string; blocker: string },
  b: { blocked: string; blocker: string }
): number {
  return (
    compareNaturalKey(a.blocked, b.blocked) ||
    compareNaturalKey(a.blocker, b.blocker)
  );
}

/**
 * Builds the graph: drops subtasks (and their links), reports external
 * blockers, classifies edges by tier, applies the inversion policy and
 * returns the enforced edges. Throws on duplicate issue keys.
 */
export function buildGraph(
  issues: readonly RankableIssue[],
  links: readonly DependencyLink[],
  policy: InversionPolicy
): RankGraph {
  const allKeys = new Set<string>();
  const subtaskKeys = new Set<string>();
  const ranked: { issue: RankableIssue; parts: KeyParts }[] = [];
  for (const issue of issues) {
    if (allKeys.has(issue.key)) {
      throw new Error(`Duplicate issue key in ranking input: ${issue.key}`);
    }
    allKeys.add(issue.key);
    if (issue.isSubtask) subtaskKeys.add(issue.key);
    else ranked.push({ issue, parts: keyParts(issue.key) });
  }
  ranked.sort((a, b) => compareParts(a.parts, b.parts));

  const skipped = [...subtaskKeys]
    .sort(compareNaturalKey)
    .map((key) => ({ key, reason: "subtask" as const }));

  const indexOf = new Map<string, number>();
  const nodes: RankNode[] = ranked.map(({ issue }, index) => {
    indexOf.set(issue.key, index);
    return {
      key: issue.key,
      issue,
      index,
      effTier: issue.tier,
      sortEnteredAt: issue.categoryEnteredAt,
      sortPriority: issue.priorityOrder,
    };
  });
  const n = nodes.length;

  // In-set edges, de-duplicated; external blockers reported.
  const edgeBlocker: number[] = [];
  const edgeBlocked: number[] = [];
  const seenEdges = new Set<number>();
  const external = new Map<string, ExternalBlocker>();
  for (const link of links) {
    if (subtaskKeys.has(link.blocker) || subtaskKeys.has(link.blocked)) {
      continue;
    }
    const blocked = indexOf.get(link.blocked);
    if (blocked === undefined) continue;
    const blocker = indexOf.get(link.blocker);
    if (blocker === undefined) {
      external.set(`${link.blocked}\u0000${link.blocker}`, {
        blocker: link.blocker,
        blocked: link.blocked,
      });
      continue;
    }
    if (blocker === blocked) continue;
    const id = blocker * n + blocked;
    if (seenEdges.has(id)) continue;
    seenEdges.add(id);
    edgeBlocker.push(blocker);
    edgeBlocked.push(blocked);
  }
  const externalBlockers = [...external.values()].sort(byKeyPair);
  const edgeCount = edgeBlocker.length;

  const pulledUp: PulledUp[] = [];
  if (policy === "pullBlockerUp") {
    pullBlockersUp(nodes, edgeBlocker, edgeBlocked, pulledUp);
  }

  const inversions: Inversion[] = [];
  const enforced: number[][] = nodes.map(() => []);
  for (let e = 0; e < edgeCount; e++) {
    const blocker = nodes[edgeBlocker[e] as number] as RankNode;
    const blocked = nodes[edgeBlocked[e] as number] as RankNode;
    if (blocker.issue.tier > blocked.issue.tier) {
      inversions.push({
        blocker: blocker.key,
        blocked: blocked.key,
        blockerTier: blocker.issue.tier,
        blockedTier: blocked.issue.tier,
        resolvedBy:
          policy === "pullBlockerUp" && blocked.issue.tier !== 1
            ? "pullBlockerUp"
            : "warn",
      });
    }
    if (blocker.effTier === blocked.effTier) {
      (enforced[blocker.index] as number[]).push(blocked.index);
    }
  }
  for (const out of enforced) out.sort(compareNumbers);
  inversions.sort(byKeyPair);
  pulledUp.sort((a, b) => compareNaturalKey(a.key, b.key));

  return { nodes, enforced, skipped, externalBlockers, inversions, pulledUp };
}

/**
 * Pulls To Do blockers of In Progress work into In Progress, transitively
 * along To Do blocker chains (never into Done; Done work pulls nothing).
 * Sources are processed in anchor-key order and nodes are visited once, so
 * each pulled node takes the smallest anchor that reaches it and sorts just
 * above the work it blocks. The anchor key has no baselineIndex, which keeps
 * the result idempotent.
 */
function pullBlockersUp(
  nodes: RankNode[],
  edgeBlocker: readonly number[],
  edgeBlocked: readonly number[],
  pulledUp: PulledUp[]
): void {
  const blockersOf: number[][] = nodes.map(() => []);
  for (let e = 0; e < edgeBlocker.length; e++) {
    (blockersOf[edgeBlocked[e] as number] as number[]).push(
      edgeBlocker[e] as number
    );
  }
  const sources = nodes
    .filter((node) => node.issue.tier === 2)
    .sort(
      (a, b) =>
        compareNullLast(a.issue.categoryEnteredAt, b.issue.categoryEnteredAt) ||
        compareNumbers(a.issue.priorityOrder, b.issue.priorityOrder) ||
        a.index - b.index
    );
  const visited = new Uint8Array(nodes.length);
  const stack: number[] = [];
  for (const source of sources) {
    stack.push(source.index);
    while (stack.length > 0) {
      const v = stack.pop() as number;
      for (const u of blockersOf[v] as number[]) {
        const node = nodes[u] as RankNode;
        if (node.issue.tier !== 3 || visited[u] === 1) continue;
        visited[u] = 1;
        node.effTier = 2;
        node.sortEnteredAt = source.issue.categoryEnteredAt;
        node.sortPriority = source.issue.priorityOrder;
        pulledUp.push({
          key: node.key,
          fromTier: 3,
          toTier: 2,
          anchor: source.key,
        });
        stack.push(u);
      }
    }
  }
}

/** Reusable scratch space for Tarjan runs over subsets of the graph. */
interface TarjanScratch {
  index: Int32Array;
  low: Int32Array;
  onStack: Uint8Array;
  member: Int32Array;
  stamp: number;
}

/**
 * Iterative Tarjan SCC over `subset` (ascending indices), following only
 * edges between members of the subset. Returns the components with more than
 * one node, each in ascending index order.
 */
function stronglyConnected(
  subset: readonly number[],
  out: readonly (readonly number[])[],
  s: TarjanScratch
): number[][] {
  const stamp = ++s.stamp;
  for (const v of subset) {
    s.member[v] = stamp;
    s.index[v] = -1;
  }
  const components: number[][] = [];
  const stack: number[] = [];
  const callNode: number[] = [];
  const callEdge: number[] = [];
  let counter = 0;
  const visit = (v: number): void => {
    s.index[v] = counter;
    s.low[v] = counter;
    counter++;
    stack.push(v);
    s.onStack[v] = 1;
    callNode.push(v);
    callEdge.push(0);
  };
  for (const root of subset) {
    if (s.index[root] !== -1) continue;
    visit(root);
    while (callNode.length > 0) {
      const top = callNode.length - 1;
      const v = callNode[top] as number;
      const adjacent = out[v] as readonly number[];
      const i = callEdge[top] as number;
      if (i < adjacent.length) {
        callEdge[top] = i + 1;
        const w = adjacent[i] as number;
        if (s.member[w] !== stamp) continue;
        if (s.index[w] === -1) visit(w);
        else if (
          s.onStack[w] === 1 &&
          (s.index[w] as number) < (s.low[v] as number)
        ) {
          s.low[v] = s.index[w] as number;
        }
        continue;
      }
      callNode.pop();
      callEdge.pop();
      if (s.low[v] === s.index[v]) {
        const component: number[] = [];
        let w: number;
        do {
          w = stack.pop() as number;
          s.onStack[w] = 0;
          component.push(w);
        } while (w !== v);
        if (component.length > 1) {
          components.push(component.sort(compareNumbers));
        }
      }
      if (callNode.length > 0) {
        const parent = callNode[callNode.length - 1] as number;
        if ((s.low[v] as number) < (s.low[parent] as number)) {
          s.low[parent] = s.low[v] as number;
        }
      }
    }
  }
  return components;
}

/**
 * Breaks every cycle in `graph.enforced` (mutating it). Inside each strongly
 * connected component it repeatedly drops the internal edge whose blocked
 * issue has the worst priority (ties: higher key), then the blocker's worst
 * priority and higher key, until no cycle is left. baselineIndex is never
 * used, so the same links break after an apply. Returns the dropped links in
 * natural-key order (blocked, blocker).
 */
export function breakCycles(graph: RankGraph): BrokenLink[] {
  const { nodes, enforced } = graph;
  const n = nodes.length;
  const scratch: TarjanScratch = {
    index: new Int32Array(n),
    low: new Int32Array(n),
    onStack: new Uint8Array(n),
    member: new Int32Array(n),
    stamp: 0,
  };
  const all = nodes.map((node) => node.index);
  const work: { members: number[]; cycle: string[] }[] = stronglyConnected(
    all,
    enforced,
    scratch
  ).map((members) => ({
    members,
    cycle: members.map((v) => (nodes[v] as RankNode).key),
  }));

  // Is blocker → blocked a better edge to drop than `best`?
  const worse = (
    blocked: RankNode,
    blocker: RankNode,
    best: { blocker: RankNode; blocked: RankNode }
  ): boolean =>
    (compareNumbers(
      blocked.issue.priorityOrder,
      best.blocked.issue.priorityOrder
    ) ||
      blocked.index - best.blocked.index ||
      compareNumbers(
        blocker.issue.priorityOrder,
        best.blocker.issue.priorityOrder
      ) ||
      blocker.index - best.blocker.index) > 0;

  const broken: {
    blockerIndex: number;
    blockedIndex: number;
    cycle: string[];
  }[] = [];
  const inComponent = new Uint8Array(n);
  for (let item = work.pop(); item !== undefined; item = work.pop()) {
    const { members, cycle } = item;
    for (const v of members) inComponent[v] = 1;
    let best: { blocker: RankNode; blocked: RankNode } | undefined;
    for (const v of members) {
      const blocker = nodes[v] as RankNode;
      for (const w of enforced[v] as number[]) {
        if (inComponent[w] !== 1) continue;
        const blocked = nodes[w] as RankNode;
        if (best === undefined || worse(blocked, blocker, best)) {
          best = { blocker, blocked };
        }
      }
    }
    for (const v of members) inComponent[v] = 0;
    // A component with more than one node always has an internal edge.
    const { blocker, blocked } = best as {
      blocker: RankNode;
      blocked: RankNode;
    };
    const out = enforced[blocker.index] as number[];
    out.splice(out.indexOf(blocked.index), 1);
    broken.push({
      blockerIndex: blocker.index,
      blockedIndex: blocked.index,
      cycle,
    });
    for (const sub of stronglyConnected(members, enforced, scratch)) {
      work.push({ members: sub, cycle });
    }
  }

  return broken
    .sort(
      (a, b) =>
        a.blockedIndex - b.blockedIndex || a.blockerIndex - b.blockerIndex
    )
    .map(({ blockerIndex, blockedIndex, cycle }) => ({
      blocker: (nodes[blockerIndex] as RankNode).key,
      blocked: (nodes[blockedIndex] as RankNode).key,
      cycle: [...cycle],
    }));
}
