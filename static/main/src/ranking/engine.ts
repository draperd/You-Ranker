// computeTargetOrder: graph → cycle breaking → Kahn ordering (epic §3B).

import { breakCycles, buildGraph } from "./graph";
import { compareFor, kahnOrder } from "./sort";
import {
  DEFAULT_RANK_OPTIONS,
  type DependencyLink,
  type RankableIssue,
  type RankOptions,
  type RankResult,
} from "./types";

/**
 * The target rank order of `issues` and everything the preview must warn
 * about. Pure: doesn't mutate its inputs, and the whole result is
 * independent of the order of the input arrays.
 */
export function computeTargetOrder(
  issues: readonly RankableIssue[],
  links: readonly DependencyLink[],
  options: RankOptions = DEFAULT_RANK_OPTIONS
): RankResult {
  const graph = buildGraph(issues, links, options.inversionPolicy);
  const brokenLinks = breakCycles(graph);
  const order = kahnOrder(
    graph.nodes,
    graph.enforced,
    compareFor(options.todoStrategy)
  );
  return {
    order: order.map((node) => node.key),
    skipped: graph.skipped,
    inversions: graph.inversions,
    brokenLinks,
    externalBlockers: graph.externalBlockers,
    pulledUp: graph.pulledUp,
  };
}
