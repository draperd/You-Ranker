// One ranking run, without React: Jira metadata → search → category-entry
// dates (cache, then one changelog bulkfetch) → engine → move plan, ending in
// a PreviewModel. Read-only: it never ranks anything in Jira.
import type { JiraApi, JiraIssue } from "../jira";
import {
  computeTargetOrder,
  planMoves,
  resolveCategoryEnteredAt,
  type DependencyLink,
  type MovePlan,
  type RankableIssue,
  type RankResult as EngineRankResult,
  type Tier,
} from "../ranking";
import type {
  AppStorage,
  CategoryEntryInput as CachedCategoryEntry,
  RankerSettings,
} from "../storage";
import { RankerError } from "./errors";
import { toRankOptions } from "./settings";
import { buildWarnings, type PreviewWarning } from "./warnings";

export const RUN_PHASES = [
  "metadata",
  "search",
  "changelog",
  "rank",
  "plan",
] as const;
export type RunPhase = (typeof RUN_PHASES)[number];

/** One ranked issue as the preview shows it. */
export interface PreviewIssue {
  key: string;
  id: string;
  summary: string;
  issueTypeName: string;
  statusName: string;
  categoryKey: JiraIssue["status"]["categoryKey"];
  tier: Tier;
  priorityName: string | null;
  /** Position in `before` (the current rank order). */
  beforeIndex: number;
  /** Position in `after` (the target order). */
  afterIndex: number;
  /** beforeIndex − afterIndex: > 0 moved up, < 0 moved down. */
  delta: number;
  /** The plan moves it (in `plan.movedKeys`); highlight by this, not by delta. */
  moved: boolean;
}

export interface PreviewStats {
  /** Issues ranked (`before.length`; sub-tasks excluded). */
  total: number;
  /** Issues the plan moves. */
  moved: number;
  /** Rank calls the plan needs. */
  calls: number;
  /** Issues whose changelog was bulk-fetched. */
  changelogFetched: number;
  /** Issues whose category-entry date came from the browser cache. */
  cacheHits: number;
}

/**
 * The result of a run: enough to show the preview, apply the plan and undo it.
 * `issues`, `before` and `after` hold the ranked issues only: sub-tasks are
 * left to Jira (it ranks them inside their parent) and appear only as
 * `skippedSubtask` warnings.
 */
export interface PreviewModel {
  issues: Record<string, PreviewIssue>;
  /** Ranked keys in the current rank order. */
  before: string[];
  /** Ranked keys in the target order. */
  after: string[];
  plan: MovePlan;
  result: EngineRankResult;
  /** The search stopped at `settings.maxIssues`. */
  truncated: boolean;
  stats: PreviewStats;
  warnings: PreviewWarning[];
}

export type RunRankerStorage = Pick<
  AppStorage,
  "statusCategories" | "categoryEntries" | "isPersistent"
>;

export interface RunRankerOptions {
  jira: JiraApi;
  storage: RunRankerStorage;
  jql: string;
  settings: RankerSettings;
  signal?: AbortSignal;
  /** Told as each phase starts, in RUN_PHASES order. */
  onPhase?: (phase: RunPhase) => void;
}

type StatusMap = ReadonlyMap<string, { name: string; categoryKey: string }>;

const TIERS: Record<JiraIssue["status"]["categoryKey"], Tier> = {
  done: 1,
  indeterminate: 2,
  new: 3,
};

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }
}

async function loadStatuses(
  jira: JiraApi,
  storage: RunRankerStorage
): Promise<StatusMap> {
  const cached = storage.statusCategories.get();
  if (cached !== undefined) return new Map(Object.entries(cached));
  const fetched = await jira.getStatuses();
  storage.statusCategories.set(Object.fromEntries(fetched));
  return fetched;
}

/** The configured link type names, lower-cased; throws if Jira lacks one. */
async function resolveLinkTypes(
  jira: JiraApi,
  names: readonly string[]
): Promise<Set<string>> {
  const types = await jira.getIssueLinkTypes();
  const known = new Set(types.map((t) => t.name.toLowerCase()));
  const missing = names.filter((name) => !known.has(name.toLowerCase()));
  if (missing.length > 0) {
    const available = types.map((t) => t.name).join(", ") || "none";
    const quoted = missing.map((name) => `"${name}"`).join(", ");
    throw new RankerError(
      "linkTypeMissing",
      `Jira has no issue link type named ${quoted}. Available link types: ${available}.`
    );
  }
  return new Set(names.map((name) => name.toLowerCase()));
}

/** The date-field ids the search must ask for (duedate is always fetched). */
export function extraDateFields(settings: RankerSettings): string[] {
  if (settings.todoStrategy !== "dates") return [];
  return [settings.todoStartDateField, settings.todoEndDateField].filter(
    (field): field is string => field !== null && field !== "duedate"
  );
}

function parseDate(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** An unparsable `created` makes resolveCategoryEnteredAt answer NaN. */
function finiteOrNull(ms: number | undefined): number | null {
  return ms !== undefined && Number.isFinite(ms) ? ms : null;
}

function dateOf(issue: JiraIssue, field: string | null): number | null {
  if (field === null) return null;
  if (field === "duedate") return parseDate(issue.dueDate);
  return parseDate(issue.extraFields?.[field]);
}

/** Blocks-style links between the issues, each once, blocker first. */
function collectLinks(
  issues: readonly JiraIssue[],
  linkTypes: ReadonlySet<string>
): DependencyLink[] {
  const inSet = new Set(issues.map((issue) => issue.key));
  const seen = new Set<string>();
  const links: DependencyLink[] = [];
  for (const issue of issues) {
    for (const link of issue.links) {
      if (!linkTypes.has(link.typeName.toLowerCase())) continue;
      const outward = link.direction === "outward";
      const blocker = outward ? issue.key : link.otherKey;
      const blocked = outward ? link.otherKey : issue.key;
      // An outside blocker that's already Done blocks nothing.
      if (!outward && !inSet.has(blocker) && link.otherCategoryKey === "done") {
        continue;
      }
      const id = `${blocker}\u0000${blocked}`;
      if (seen.has(id)) continue;
      seen.add(id);
      links.push({ blocker, blocked });
    }
  }
  return links;
}

interface CategoryDates {
  enteredAt: Map<string, number>;
  changelogFetched: number;
  cacheHits: number;
}

/**
 * When each issue entered its current category: from the field, else from the
 * cache (for the same `updated` and category), else from ONE changelog
 * bulkfetch for all the misses, whose results are cached.
 */
async function resolveCategoryDates(
  jira: JiraApi,
  storage: RunRankerStorage,
  issues: readonly JiraIssue[],
  statusCategories: StatusMap
): Promise<CategoryDates> {
  const enteredAt = new Map<string, number>();
  const misses: JiraIssue[] = [];
  let cacheHits = 0;
  for (const issue of issues) {
    if (issue.statusCategoryChangeDate !== null) {
      const entry = resolveCategoryEnteredAt({
        statusCategoryChangeDate: issue.statusCategoryChangeDate,
        created: issue.created,
        currentStatusId: issue.status.id,
        statusCategories,
      });
      enteredAt.set(issue.key, entry.enteredAt);
      continue;
    }
    const cached = storage.categoryEntries.get(issue.key, issue.updated);
    if (
      cached !== undefined &&
      cached.categoryKey === issue.status.categoryKey
    ) {
      enteredAt.set(issue.key, cached.categoryEnteredAt);
      cacheHits++;
      continue;
    }
    misses.push(issue);
  }
  if (misses.length === 0) {
    return { enteredAt, changelogFetched: 0, cacheHits };
  }

  const changelogs = await jira.bulkFetchStatusChangelogs(
    misses.map((issue) => issue.id)
  );
  const toCache: CachedCategoryEntry[] = [];
  for (const issue of misses) {
    const entry = resolveCategoryEnteredAt({
      statusCategoryChangeDate: null,
      created: issue.created,
      currentStatusId: issue.status.id,
      statusChangelog: changelogs.get(issue.id) ?? [],
      statusCategories,
    });
    enteredAt.set(issue.key, entry.enteredAt);
    if (entry.source === "changelog") {
      toCache.push({
        issueKey: issue.key,
        updated: issue.updated,
        categoryKey: issue.status.categoryKey,
        categoryEnteredAt: entry.enteredAt,
      });
    }
  }
  if (toCache.length > 0) storage.categoryEntries.setMany(toCache);
  return { enteredAt, changelogFetched: misses.length, cacheHits };
}

function toRankable(
  issue: JiraIssue,
  baselineIndex: number,
  priorityIndex: ReadonlyMap<string, number>,
  enteredAt: ReadonlyMap<string, number>,
  settings: RankerSettings
): RankableIssue {
  const priority =
    issue.priority === null ? undefined : priorityIndex.get(issue.priority.id);
  return {
    key: issue.key,
    baselineIndex,
    tier: TIERS[issue.status.categoryKey],
    categoryEnteredAt: finiteOrNull(enteredAt.get(issue.key)),
    priorityOrder: priority ?? Number.POSITIVE_INFINITY,
    created: parseDate(issue.created) ?? 0,
    startDate: dateOf(issue, settings.todoStartDateField),
    endDate: dateOf(issue, settings.todoEndDateField),
    isSubtask: issue.issueType.subtask,
  };
}

/** Runs the ranker read-only and returns the preview of what it would do. */
export async function runRanker({
  jira,
  storage,
  jql,
  settings,
  signal,
  onPhase,
}: RunRankerOptions): Promise<PreviewModel> {
  throwIfAborted(signal);
  onPhase?.("metadata");
  const [statusCategories, priorities, linkTypes] = await Promise.all([
    loadStatuses(jira, storage),
    jira.getPriorities(),
    resolveLinkTypes(jira, settings.linkTypeNames),
  ]);

  throwIfAborted(signal);
  onPhase?.("search");
  const { issues: found, truncated } = await jira.searchIssues(jql, {
    maxIssues: settings.maxIssues,
    signal,
    fields: extraDateFields(settings),
  });

  throwIfAborted(signal);
  onPhase?.("changelog");
  const ranked = found.filter((issue) => !issue.issueType.subtask);
  const { enteredAt, changelogFetched, cacheHits } = await resolveCategoryDates(
    jira,
    storage,
    ranked,
    statusCategories
  );

  throwIfAborted(signal);
  onPhase?.("rank");
  const priorityIndex = new Map(priorities.map((id, index) => [id, index]));
  const rankables = found.map((issue, index) =>
    toRankable(issue, index, priorityIndex, enteredAt, settings)
  );
  const result = computeTargetOrder(
    rankables,
    collectLinks(found, linkTypes),
    toRankOptions(settings)
  );

  throwIfAborted(signal);
  onPhase?.("plan");
  const before = ranked.map((issue) => issue.key);
  const after = result.order;
  const plan = planMoves(before, after);

  const movedKeys = new Set(plan.movedKeys);
  const afterIndex = new Map(after.map((key, index) => [key, index]));
  const issues: Record<string, PreviewIssue> = {};
  ranked.forEach((issue, beforeIndex) => {
    // planMoves has checked that before and after hold the same keys.
    const target = afterIndex.get(issue.key) as number;
    issues[issue.key] = {
      key: issue.key,
      id: issue.id,
      summary: issue.summary,
      issueTypeName: issue.issueType.name,
      statusName: issue.status.name,
      categoryKey: issue.status.categoryKey,
      tier: TIERS[issue.status.categoryKey],
      priorityName: issue.priority?.name ?? null,
      beforeIndex,
      afterIndex: target,
      delta: beforeIndex - target,
      moved: movedKeys.has(issue.key),
    };
  });

  return {
    issues,
    before,
    after,
    plan,
    result,
    truncated,
    stats: {
      total: before.length,
      moved: plan.movedKeys.length,
      calls: plan.moves.length,
      changelogFetched,
      cacheHits,
    },
    warnings: buildWarnings({
      result,
      issues,
      truncated,
      maxIssues: settings.maxIssues,
      isPersistent: storage.isPersistent,
      hasLinkTypes: settings.linkTypeNames.length > 0,
    }),
  };
}
