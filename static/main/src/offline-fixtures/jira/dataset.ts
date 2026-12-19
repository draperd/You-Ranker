import type { RawIssueFields } from "../../jira";

// The offline mock Jira's fixed dataset (docs/OFFLINE_MODE.md "Offline mock
// Jira"): two projects, two sprints, one board with a saved filter, six
// statuses over the three categories, five priorities, two link types and 40
// issues covering the dependency shapes the ranker must handle.
// Deterministic: fixed dates, no Date.now().

export type MockCategoryKey = "new" | "indeterminate" | "done";

export interface MockStatusCategory {
  id: number;
  key: MockCategoryKey;
  name: string;
  colorName: string;
}

export interface MockStatus {
  id: string;
  name: string;
  untranslatedName: string;
  description: string;
  statusCategory: MockStatusCategory;
}

export interface MockPriority {
  id: string;
  name: string;
  statusColor: string;
  description: string;
}

export interface MockIssueType {
  id: string;
  name: string;
  subtask: boolean;
}

export interface MockLinkType {
  id: string;
  name: string;
  inward: string;
  outward: string;
}

/** A field from `GET /rest/api/3/field`: the Settings panel's date fields. */
export interface MockField {
  id: string;
  key?: string;
  name: string;
  custom: boolean;
  schema: {
    type: string;
    items?: string;
    custom?: string;
    customId?: number;
    system?: string;
  };
}

export interface MockProject {
  id: string;
  key: string;
  name: string;
}

export interface MockSprint {
  id: number;
  name: string;
  state: "active" | "future" | "closed";
  originBoardId: number;
}

/** A saved filter: what its `filter = <id>` JQL field matches. */
export interface MockFilter {
  id: number;
  name: string;
  projectKeys: string[];
}

/** An agile board, as `/rest/agile/1.0/board/{id}/configuration` answers it. */
export interface MockBoard {
  id: number;
  name: string;
  type: "scrum" | "kanban" | "simple";
  /** The saved filter the board ranks by; null for a simple board. */
  filterId: number | null;
}

/** The nested issue Jira puts in `issuelinks[].inwardIssue/outwardIssue`. */
export interface MockLinkedIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    status: MockStatus;
    priority: MockPriority | null;
    issuetype: MockIssueType;
  };
}

export interface MockIssueLink {
  id: string;
  type: MockLinkType;
  inwardIssue?: MockLinkedIssue;
  outwardIssue?: MockLinkedIssue;
}

/** Exactly the RawIssueFields shape (jira/types.ts), every field filled in. */
export interface MockIssueFields extends RawIssueFields {
  summary: string;
  status: MockStatus;
  priority: MockPriority | null;
  issuelinks: MockIssueLink[];
  parent: { id: string; key: string } | null;
  issuetype: MockIssueType;
  created: string;
  updated: string;
  resolutiondate: string | null;
  statuscategorychangedate: string | null;
  duedate: string | null;
}

/** An issue plus what JQL needs but `fields` doesn't carry. */
export interface MockIssue {
  id: string;
  key: string;
  projectKey: string;
  sprintId: number | null;
  fields: MockIssueFields;
}

export interface MockChangelogItem {
  field: string;
  fieldtype: string;
  fieldId: string;
  from: string | null;
  fromString: string | null;
  to: string | null;
  toString: string | null;
}

export interface MockChangeHistory {
  id: string;
  created: string;
  items: MockChangelogItem[];
}

export interface MockDataset {
  projects: MockProject[];
  sprints: MockSprint[];
  boards: MockBoard[];
  filters: MockFilter[];
  statuses: MockStatus[];
  priorities: MockPriority[];
  issueTypes: MockIssueType[];
  linkTypes: MockLinkType[];
  /** Site fields, as `/rest/api/3/field` answers them; only some are dates. */
  fields: MockField[];
  /** In key order (YR-1.., OPS-1..), not rank order: see INITIAL_RANK. */
  issues: MockIssue[];
  /** Change histories by issue id, oldest first. */
  changelogs: Map<string, MockChangeHistory[]>;
}

const CATEGORIES: Record<MockCategoryKey, MockStatusCategory> = {
  new: { id: 2, key: "new", name: "To Do", colorName: "blue-gray" },
  indeterminate: {
    id: 4,
    key: "indeterminate",
    name: "In Progress",
    colorName: "yellow",
  },
  done: { id: 3, key: "done", name: "Done", colorName: "green" },
};

const status = (
  id: string,
  name: string,
  category: MockCategoryKey
): MockStatus => ({
  id,
  name,
  untranslatedName: name,
  description: `${name} (offline mock).`,
  statusCategory: CATEGORIES[category],
});

const STATUSES = {
  todo: status("10000", "To Do", "new"),
  selected: status("10001", "Selected", "new"),
  inProgress: status("10002", "In Progress", "indeterminate"),
  inReview: status("10003", "In Review", "indeterminate"),
  done: status("10004", "Done", "done"),
  closed: status("10005", "Closed", "done"),
} satisfies Record<string, MockStatus>;
type StatusName = keyof typeof STATUSES;

const PRIORITIES: MockPriority[] = [
  ["1", "Highest", "#d04437"],
  ["2", "High", "#f15c75"],
  ["3", "Medium", "#f79232"],
  ["4", "Low", "#707070"],
  ["5", "Lowest", "#999999"],
].map(([id = "", name = "", statusColor = ""]) => ({
  id,
  name,
  statusColor,
  description: `${name} priority.`,
}));
type PriorityName = "Highest" | "High" | "Medium" | "Low" | "Lowest";

const ISSUE_TYPES = {
  Story: { id: "10001", name: "Story", subtask: false },
  Task: { id: "10002", name: "Task", subtask: false },
  Bug: { id: "10003", name: "Bug", subtask: false },
  "Sub-task": { id: "10004", name: "Sub-task", subtask: true },
} satisfies Record<string, MockIssueType>;
type TypeName = keyof typeof ISSUE_TYPES;

const LINK_TYPES = {
  Blocks: {
    id: "10000",
    name: "Blocks",
    inward: "is blocked by",
    outward: "blocks",
  },
  Relates: {
    id: "10003",
    name: "Relates",
    inward: "relates to",
    outward: "relates to",
  },
} satisfies Record<string, MockLinkType>;

const FIELDS: MockField[] = [
  {
    id: "customfield_10015",
    key: "customfield_10015",
    name: "Target start",
    custom: true,
    schema: {
      type: "date",
      custom: "com.atlassian.jira.plugin.system.customfieldtypes:datepicker",
      customId: 10015,
    },
  },
  {
    id: "customfield_10016",
    key: "customfield_10016",
    name: "Target end",
    custom: true,
    schema: {
      type: "date",
      custom: "com.atlassian.jira.plugin.system.customfieldtypes:datepicker",
      customId: 10016,
    },
  },
  {
    id: "duedate",
    key: "duedate",
    name: "Due date",
    custom: false,
    schema: { type: "date", system: "duedate" },
  },
  {
    id: "created",
    key: "created",
    name: "Created",
    custom: false,
    schema: { type: "datetime", system: "created" },
  },
  // Not dates: the client filters these out, which the tests rely on.
  {
    id: "customfield_10002",
    key: "customfield_10002",
    name: "Story Points",
    custom: true,
    schema: { type: "number", customId: 10002 },
  },
  {
    id: "labels",
    key: "labels",
    name: "Labels",
    custom: false,
    schema: { type: "array", items: "string", system: "labels" },
  },
];

const PROJECTS: MockProject[] = [
  { id: "10000", key: "YR", name: "You Ranker" },
  { id: "10001", key: "OPS", name: "Operations" },
];

const SPRINTS: MockSprint[] = [
  { id: 1, name: "YR Sprint 1", state: "active", originBoardId: 1 },
  { id: 2, name: "YR Sprint 2", state: "future", originBoardId: 1 },
];

// The board the backlog/sprint actions are emulated on (Y08): board 1 is a
// scrum board ranking by filter 10001 (project YR); board 2 is a simple board
// with no filter, so the app's "board has no filter" fallback is reachable.
const BOARDS: MockBoard[] = [
  { id: 1, name: "YR board", type: "scrum", filterId: 10001 },
  { id: 2, name: "OPS simple board", type: "simple", filterId: null },
];

const FILTERS: MockFilter[] = [
  { id: 10001, name: "YR issues", projectKeys: ["YR"] },
];

type IssueSpec = [
  key: string,
  sprint: number | null,
  type: TypeName,
  status: StatusName,
  priority: PriorityName,
  summary: string,
  extra?: { duedate?: string; parent?: string },
];

// Key order. The comments name the scenario each issue belongs to.
// prettier-ignore
const ISSUE_SPECS: IssueSpec[] = [
  // Sprint 1 (active)
  ["YR-1", 1, "Story", "todo", "High", "Import board settings", { duedate: "2026-02-06" }], // todoChain
  ["YR-2", 1, "Task", "todo", "Medium", "Map imported columns to statuses"], // todoChain
  ["YR-3", 1, "Story", "selected", "Medium", "Show the imported board in the ranker"], // todoChain
  ["YR-4", 1, "Bug", "todo", "High", "Preset list flickers on save"], // cycle
  ["YR-5", 1, "Task", "selected", "Medium", "Debounce preset storage writes"], // cycle
  ["YR-6", 1, "Task", "todo", "Low", "Define the rank API error copy"], // inversion blocker
  ["YR-7", 1, "Story", "todo", "Medium", "Explain why an issue moved"], // relates
  ["YR-8", 1, "Story", "inProgress", "High", "Show rank errors inline", { duedate: "2026-01-30" }], // inversion blocked
  ["YR-9", 1, "Bug", "selected", "Highest", "Move list loses focus after apply"], // relates
  ["YR-10", 1, "Story", "done", "Medium", "Preview the new order before applying"], // doneWithOpenBlocker
  ["YR-11", 1, "Task", "inProgress", "Medium", "Diff the current and proposed order"], // its open blocker
  ["YR-12", 1, "Story", "todo", "High", "Rank against the shared release board", { duedate: "2026-02-13" }], // externalBlocker blocked
  ["YR-13", 1, "Story", "inProgress", "Medium", "Undo the last apply"], // subtask parent
  ["YR-14", 1, "Sub-task", "todo", "Medium", "Store the undo plan", { parent: "YR-13" }], // subtask
  ["YR-15", 1, "Story", "inReview", "Medium", "Age issues by time in category"], // changelogFallback
  ["YR-16", 1, "Task", "inProgress", "Low", "Walk changelogs for old issues"], // changelogFallback
  ["YR-17", 1, "Bug", "closed", "High", "Category date missing on migrated issues"], // changelogFallback
  ["OPS-2", 1, "Task", "inProgress", "Medium", "Rotate the staging certificates", { duedate: "2026-01-28" }],
  ["OPS-3", 1, "Bug", "todo", "Lowest", "Nightly backup log is noisy"],
  // Sprint 2 (future)
  ["YR-18", 2, "Story", "todo", "Medium", "Save rankings as presets"],
  ["YR-19", 2, "Story", "selected", "Low", "Share presets with the team"],
  ["YR-20", 2, "Task", "todo", "Medium", "Migrate preset storage to v2"],
  ["YR-21", 2, "Bug", "todo", "High", "Preset names allow only ASCII", { duedate: "2026-02-20" }],
  ["YR-22", 2, "Story", "todo", "Lowest", "Dark mode polish"],
  ["YR-23", 2, "Task", "selected", "Medium", "Document the ranking rules"],
  ["OPS-4", 2, "Task", "todo", "Medium", "Upgrade the CI runners"],
  ["OPS-5", 2, "Story", "todo", "Low", "Status page for the rank service"],
  ["OPS-6", 2, "Bug", "selected", "High", "Alert storm on deploy"],
  // No sprint
  ["OPS-1", null, "Task", "todo", "High", "Provision the shared release board"], // externalBlocker blocker
  ["YR-24", null, "Story", "todo", "Low", "Keyboard shortcuts for moves"],
  ["YR-25", null, "Bug", "done", "Medium", "Toolbar overlaps the page title"],
  ["YR-26", null, "Task", "todo", "Lowest", "Clean up unused fixtures"],
  ["YR-27", null, "Story", "closed", "Low", "Prototype drag-and-drop ranking"],
  ["YR-28", null, "Story", "todo", "Medium", "Rank across several projects"],
  ["OPS-7", null, "Task", "inProgress", "Medium", "Move logs to the new cluster"],
  ["OPS-8", null, "Bug", "todo", "High", "Disk alerts fire twice", { duedate: "2026-03-02" }],
  ["OPS-9", null, "Story", "done", "Low", "On-call handbook"],
  ["OPS-10", null, "Task", "todo", "Medium", "Tune the disk alert thresholds"],
  ["OPS-11", null, "Task", "inReview", "Medium", "Patch the bastion hosts"],
  ["OPS-12", null, "Bug", "todo", "Low", "Old dashboards still linked from the wiki"],
];

// Links are stored once, from the outward side: `from` blocks / relates to `to`.
const LINK_SPECS: [from: string, type: keyof typeof LINK_TYPES, to: string][] =
  [
    ["YR-1", "Blocks", "YR-2"],
    ["YR-2", "Blocks", "YR-3"],
    ["YR-4", "Blocks", "YR-5"],
    ["YR-5", "Blocks", "YR-4"],
    ["YR-6", "Blocks", "YR-8"],
    ["YR-11", "Blocks", "YR-10"],
    ["OPS-1", "Blocks", "YR-12"],
    ["YR-18", "Blocks", "YR-21"],
    ["YR-7", "Relates", "YR-9"],
    ["OPS-8", "Relates", "OPS-10"],
  ];

// Status histories for the issues with no statuscategorychangedate, so the
// changelog walk has something to step back over: moves within a category
// (In Progress <-> In Review, To Do -> Selected, Done -> Closed) and across.
type HistorySpec = [
  created: string,
  from: StatusName | null,
  to: StatusName | null,
  other?: "assignee",
];
const HISTORY_SPECS: Record<string, HistorySpec[]> = {
  "YR-15": [
    ["2026-01-06T10:00:00.000+0000", "todo", "inProgress"],
    ["2026-01-07T12:00:00.000+0000", null, null, "assignee"],
    ["2026-01-08T14:00:00.000+0000", "inProgress", "inReview"],
    ["2026-01-09T09:30:00.000+0000", "inReview", "inProgress"],
    ["2026-01-12T11:00:00.000+0000", "inProgress", "inReview"],
  ],
  "YR-16": [
    ["2026-01-05T09:30:00.000+0000", "todo", "selected"],
    ["2026-01-07T13:00:00.000+0000", "selected", "inProgress"],
    ["2026-01-09T15:00:00.000+0000", "inProgress", "inReview"],
    ["2026-01-13T10:00:00.000+0000", "inReview", "inProgress"],
  ],
  "YR-17": [
    ["2026-01-03T10:00:00.000+0000", "todo", "inProgress"],
    ["2026-01-08T16:00:00.000+0000", "inProgress", "done"],
    ["2026-01-11T09:00:00.000+0000", "done", "closed"],
  ],
};

/** The initial rank order (all 40 keys), deliberately jumbled. */
// prettier-ignore
export const INITIAL_RANK: readonly string[] = [
  "YR-9", "OPS-2", "YR-3", "YR-12", "YR-1", "YR-8", "OPS-1", "YR-15",
  "YR-5", "YR-21", "YR-13", "YR-2", "OPS-6", "YR-6", "YR-17", "YR-4",
  "YR-24", "YR-10", "OPS-3", "YR-14", "YR-18", "YR-11", "OPS-8", "YR-7",
  "YR-27", "YR-16", "OPS-4", "YR-20", "YR-25", "OPS-10", "YR-19", "YR-22",
  "OPS-5", "YR-26", "OPS-7", "YR-23", "OPS-9", "YR-28", "OPS-11", "OPS-12",
];

const activeSprintIds = new Set(
  SPRINTS.filter((s) => s.state === "active").map((s) => s.id)
);
const sprintOf = new Map(ISSUE_SPECS.map(([key, sprint]) => [key, sprint]));

/** Named issues for the scenarios the ranker must handle. */
export const SCENARIOS = {
  /** A Blocks chain inside To Do: YR-1 blocks YR-2 blocks YR-3. */
  todoChain: ["YR-1", "YR-2", "YR-3"],
  /** A 2-issue Blocks cycle. */
  cycle: ["YR-4", "YR-5"],
  /** An In Progress issue blocked by a To Do one. */
  inversion: { blocker: "YR-6", blocked: "YR-8" },
  /** A Done issue whose blocker is still In Progress. */
  doneWithOpenBlocker: { done: "YR-10", blocker: "YR-11" },
  /** An issue in no sprint blocking a sprint-1 issue. */
  externalBlocker: { blocker: "OPS-1", blocked: "YR-12" },
  /** A sub-task and its parent. */
  subtask: { key: "YR-14", parent: "YR-13" },
  /** A Relates link (no ordering constraint). */
  relates: ["YR-7", "YR-9"],
  /** statuscategorychangedate is null; status changelogs exist. */
  changelogFallback: ["YR-15", "YR-16", "YR-17"],
  /** The active sprint's issues (sprint in openSprints()), in INITIAL_RANK order. */
  activeSprintKeys: INITIAL_RANK.filter((key) => {
    const sprint = sprintOf.get(key);
    return (
      sprint !== undefined && sprint !== null && activeSprintIds.has(sprint)
    );
  }),
} as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** Issue ids are numeric strings: YR-n → 10100+n, OPS-n → 10200+n. */
function issueId(key: string): string {
  const [project, num] = key.split("-");
  const base = project === "OPS" ? 10200 : 10100;
  return String(base + Number(num));
}

/** Builds a fresh copy of the dataset; same input, same output. */
export function buildDataset(): MockDataset {
  const changelogs = new Map<string, MockChangeHistory[]>();
  let historyId = 30000;
  for (const [key, specs] of Object.entries(HISTORY_SPECS)) {
    changelogs.set(
      issueId(key),
      specs.map(([created, from, to, other]) => {
        historyId += 1;
        const item: MockChangelogItem =
          other === "assignee"
            ? {
                field: "assignee",
                fieldtype: "jira",
                fieldId: "assignee",
                from: null,
                fromString: null,
                to: "offline-user-1",
                toString: "Offline User",
              }
            : {
                field: "status",
                fieldtype: "jira",
                fieldId: "status",
                from: from ? STATUSES[from].id : null,
                fromString: from ? STATUSES[from].name : null,
                to: to ? STATUSES[to].id : null,
                toString: to ? STATUSES[to].name : null,
              };
        return { id: String(historyId), created, items: [item] };
      })
    );
  }

  const issues: MockIssue[] = ISSUE_SPECS.map(
    ([key, sprint, type, statusName, priorityName, summary, extra], i) => {
      const id = issueId(key);
      const st = STATUSES[statusName];
      const category = st.statusCategory.key;
      const created = `2025-12-${pad(1 + (i % 28))}T09:00:00.000+0000`;
      const histories = changelogs.get(id);
      // The issues with histories are the changelog-fallback ones: no
      // category change date, and the resolution date comes from history.
      const categoryChanged = histories
        ? null
        : category === "new"
          ? created
          : `2026-01-${pad(2 + ((i * 7) % 24))}T11:15:00.000+0000`;
      const resolved =
        category !== "done"
          ? null
          : histories
            ? (histories.find((h) =>
                h.items.some(
                  (it) => it.to === STATUSES.done.id && it.field === "status"
                )
              )?.created ?? null)
            : categoryChanged;
      const parentKey = extra?.parent;
      return {
        id,
        key,
        projectKey: key.split("-")[0] ?? "",
        sprintId: sprint,
        fields: {
          summary,
          status: st,
          priority: PRIORITIES.find((p) => p.name === priorityName) ?? null,
          issuelinks: [],
          parent: parentKey ? { id: issueId(parentKey), key: parentKey } : null,
          issuetype: ISSUE_TYPES[type],
          created,
          updated: `2026-01-${pad(26 + (i % 3))}T16:30:00.000+0000`,
          resolutiondate: resolved,
          statuscategorychangedate: categoryChanged,
          duedate: extra?.duedate ?? null,
        },
      };
    }
  );

  const byKey = new Map(issues.map((issue) => [issue.key, issue]));
  const linked = (issue: MockIssue): MockLinkedIssue => ({
    id: issue.id,
    key: issue.key,
    fields: {
      summary: issue.fields.summary,
      status: issue.fields.status,
      priority: issue.fields.priority,
      issuetype: issue.fields.issuetype,
    },
  });
  LINK_SPECS.forEach(([fromKey, typeName, toKey], i) => {
    const from = byKey.get(fromKey);
    const to = byKey.get(toKey);
    if (!from || !to) return;
    const id = String(20001 + i);
    const type = LINK_TYPES[typeName];
    // Jira's view from each side: the blocker has the blocked issue as its
    // outwardIssue ("blocks"); the blocked one has the blocker as inwardIssue.
    from.fields.issuelinks.push({ id, type, outwardIssue: linked(to) });
    to.fields.issuelinks.push({ id, type, inwardIssue: linked(from) });
  });

  return {
    projects: PROJECTS.map((p) => ({ ...p })),
    sprints: SPRINTS.map((s) => ({ ...s })),
    boards: BOARDS.map((b) => ({ ...b })),
    filters: FILTERS.map((f) => ({ ...f, projectKeys: [...f.projectKeys] })),
    statuses: Object.values(STATUSES),
    priorities: PRIORITIES,
    issueTypes: Object.values(ISSUE_TYPES),
    linkTypes: Object.values(LINK_TYPES),
    fields: FIELDS.map((f) => ({ ...f, schema: { ...f.schema } })),
    issues,
    changelogs,
  };
}
