// Input and output types of the pure ranking engine (epic §3 A–B). They are
// defined here rather than imported from jira/ so the engine stays pure; the
// orchestrator (ranker/) normalises Jira issues into RankableIssue.

/** 1 = Done, 2 = In Progress, 3 = To Do (from statusCategory.key). */
export type Tier = 1 | 2 | 3;

export interface RankableIssue {
  key: string;
  /** Position in the `ORDER BY Rank ASC` result. */
  baselineIndex: number;
  tier: Tier;
  /** When the issue entered its current status category (epoch ms). */
  categoryEnteredAt: number | null;
  /** 0 = highest; unknown or no priority = +Infinity. */
  priorityOrder: number;
  /** Creation time (epoch ms). */
  created: number;
  /**
   * Start and end dates (epoch ms) for the `dates` To Do strategy, read from
   * whichever Jira fields the user picked (e.g. Target start / Target end).
   */
  startDate?: number | null;
  endDate?: number | null;
  isSubtask: boolean;
}

/** A dependency: `blocker` must come before `blocked`. Keys may be outside the set. */
export interface DependencyLink {
  blocker: string;
  blocked: string;
}

export const TODO_STRATEGIES = [
  "currentRank",
  "priority",
  "dates",
  "created",
] as const;
/** How the To Do tier is ordered (D1). */
export type TodoStrategy = (typeof TODO_STRATEGIES)[number];

export const INVERSION_POLICIES = ["warn", "pullBlockerUp"] as const;
/** What happens when a blocker sits in a later tier than the work it blocks (D2). */
export type InversionPolicy = (typeof INVERSION_POLICIES)[number];

export interface RankOptions {
  todoStrategy: TodoStrategy;
  inversionPolicy: InversionPolicy;
}

/** A link whose blocker is in a later tier than the issue it blocks. */
export interface Inversion {
  blocker: string;
  blocked: string;
  blockerTier: Tier;
  blockedTier: Tier;
  /** `pullBlockerUp` when the engine moved the blocker up; `warn` when it is only reported. */
  resolvedBy: InversionPolicy;
}

/** An enforced link dropped to break a dependency cycle. */
export interface BrokenLink {
  blocker: string;
  blocked: string;
  /** Keys of the whole cycle (strongly connected component), in natural-key order. */
  cycle: string[];
}

export interface ExternalBlocker {
  blocker: string;
  blocked: string;
}

/** A To Do blocker pulled into In Progress, just above the work it blocks. */
export interface PulledUp {
  key: string;
  fromTier: Tier;
  toTier: Tier;
  /** The In Progress issue whose sort position it takes. */
  anchor: string;
}

export interface RankResult {
  /** Target order of the non-subtask keys. */
  order: string[];
  skipped: { key: string; reason: "subtask" }[];
  inversions: Inversion[];
  brokenLinks: BrokenLink[];
  /** Links whose blocker is not in the issue set. */
  externalBlockers: ExternalBlocker[];
  /** Empty under the `warn` policy. */
  pulledUp: PulledUp[];
}

/** Dave's decisions D1 (dates) and D2 (pull blockers up). */
export const DEFAULT_RANK_OPTIONS: RankOptions = {
  todoStrategy: "dates",
  inversionPolicy: "pullBlockerUp",
};
