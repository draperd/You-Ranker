// Test helpers for ranker/: JiraIssue builders, a fake JiraApi and
// in-memory storage caches.
import type {
  ChangelogHistory,
  IssueLinkType,
  JiraApi,
  JiraIssue,
  JiraIssueLink,
  SearchOptions,
  SearchResult,
  StatusCategoryKey,
  StatusInfo,
} from "../../jira";
import {
  createCategoryEntryCache,
  createMemoryBackend,
  createNamespacedStorage,
  createStatusCategoryCache,
} from "../../storage";
import type { RunRankerStorage } from "../runRanker";

export const STATUSES: Record<string, StatusInfo> = {
  "1": { name: "To Do", categoryKey: "new" },
  "2": { name: "Selected", categoryKey: "new" },
  "3": { name: "In Progress", categoryKey: "indeterminate" },
  "4": { name: "In Review", categoryKey: "indeterminate" },
  "5": { name: "Done", categoryKey: "done" },
};

const STATUS_BY_CATEGORY: Record<StatusCategoryKey, string> = {
  new: "1",
  indeterminate: "3",
  done: "5",
};

export const PRIORITIES = ["1", "2", "3"];
const PRIORITY_NAMES: Record<string, string> = {
  "1": "High",
  "2": "Medium",
  "3": "Low",
};

export const LINK_TYPES: IssueLinkType[] = [
  { id: "10000", name: "Blocks", inward: "is blocked by", outward: "blocks" },
  { id: "10001", name: "Relates", inward: "relates to", outward: "relates to" },
  {
    id: "10002",
    name: "Dependency",
    inward: "depends on",
    outward: "is a dependency of",
  },
];

export type IssueSpec = {
  key: string;
  category?: StatusCategoryKey;
  statusId?: string;
  priorityId?: string | null;
  categoryChanged?: string | null;
  created?: string;
  updated?: string;
  dueDate?: string | null;
  subtask?: boolean;
  links?: JiraIssueLink[];
  extraFields?: Record<string, unknown>;
};

export const idOf = (key: string): string =>
  String(10000 + Number(key.split("-")[1]));

export function issue({
  key,
  category = "new",
  statusId = STATUS_BY_CATEGORY[category],
  priorityId = "2",
  categoryChanged = "2026-01-10T10:00:00.000+0000",
  created = "2026-01-01T10:00:00.000+0000",
  updated = "2026-01-20T10:00:00.000+0000",
  dueDate = null,
  subtask = false,
  links = [],
  extraFields,
}: IssueSpec): JiraIssue {
  const status = STATUSES[statusId] as StatusInfo;
  return {
    id: idOf(key),
    key,
    summary: `Summary of ${key}`,
    issueType: subtask
      ? { name: "Sub-task", subtask: true }
      : { name: "Story", subtask: false },
    status: {
      id: statusId,
      name: status.name,
      categoryKey: status.categoryKey,
    },
    priority:
      priorityId === null
        ? null
        : { id: priorityId, name: PRIORITY_NAMES[priorityId] ?? priorityId },
    created,
    updated,
    resolutionDate: null,
    statusCategoryChangeDate: categoryChanged,
    dueDate,
    parentKey: null,
    links,
    ...(extraFields ? { extraFields } : {}),
  };
}

export const blocks = (
  otherKey: string,
  otherCategoryKey: StatusCategoryKey = "new",
  typeName = "Blocks"
): JiraIssueLink => ({
  typeName,
  direction: "outward",
  otherKey,
  otherCategoryKey,
});

export const blockedBy = (
  otherKey: string,
  otherCategoryKey: StatusCategoryKey = "new",
  typeName = "Blocks"
): JiraIssueLink => ({
  typeName,
  direction: "inward",
  otherKey,
  otherCategoryKey,
});

export type FakeJiraOptions = {
  issues: JiraIssue[];
  truncated?: boolean;
  changelogs?: Record<string, ChangelogHistory[]>;
  linkTypes?: IssueLinkType[];
};

export function fakeJira({
  issues,
  truncated = false,
  changelogs = {},
  linkTypes = LINK_TYPES,
}: FakeJiraOptions) {
  return {
    searchIssues: vi.fn(
      async (
        _jql: string,
        _options?: SearchOptions
      ): Promise<SearchResult> => ({
        issues,
        truncated,
      })
    ),
    getStatuses: vi.fn(async () => new Map(Object.entries(STATUSES))),
    getPriorities: vi.fn(async () => [...PRIORITIES]),
    getIssueLinkTypes: vi.fn(async () => linkTypes),
    bulkFetchStatusChangelogs: vi.fn(async (ids: string[]) => {
      const result = new Map<string, ChangelogHistory[]>();
      for (const id of ids) {
        const histories = changelogs[id];
        if (histories) result.set(id, histories);
      }
      return result;
    }),
    rankIssues: vi.fn(async () => {
      throw new Error("rankIssues must not be called");
    }),
  } satisfies JiraApi;
}

export function memoryStorage(persistent = true): RunRankerStorage {
  const ns = createNamespacedStorage({
    backend: persistent ? createMemoryBackend() : null,
    cloudId: "c1",
    accountId: "a1",
  });
  return {
    statusCategories: createStatusCategoryCache(ns),
    categoryEntries: createCategoryEntryCache(ns),
    get isPersistent() {
      return ns.isPersistent;
    },
  };
}
