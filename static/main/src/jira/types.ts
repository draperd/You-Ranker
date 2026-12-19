// Raw Jira REST shapes (only the parts we read) and the normalised types the
// rest of the app uses. Kept minimal on purpose: anything not listed here is
// ignored, so Jira adding fields never breaks us.

export type StatusCategoryKey = "new" | "indeterminate" | "done";

export interface RawStatus {
  id: string;
  name: string;
  statusCategory: { key: string };
}

export interface RawPriority {
  id: string;
  name: string;
}

export interface RawPriorityPage {
  values: RawPriority[];
  startAt: number;
  maxResults: number;
  total: number;
  isLast: boolean;
}

export interface RawIssueLinkType {
  id: string;
  name: string;
  inward: string;
  outward: string;
}

export interface RawLinkedIssue {
  id?: string;
  key: string;
  fields?: { status?: RawStatus };
}

export interface RawIssueLink {
  id?: string;
  type: RawIssueLinkType;
  inwardIssue?: RawLinkedIssue;
  outwardIssue?: RawLinkedIssue;
}

/** A field from `GET /rest/api/3/field` (only the parts we read). */
export interface RawField {
  id: string;
  key?: string;
  name: string;
  custom: boolean;
  schema?: {
    type: string;
    items?: string;
    custom?: string;
    customId?: number;
    system?: string;
  };
}

export interface RawIssueFields {
  summary?: string;
  status?: RawStatus;
  priority?: RawPriority | null;
  issuelinks?: RawIssueLink[];
  parent?: { id?: string; key: string } | null;
  issuetype?: { id?: string; name: string; subtask?: boolean };
  created?: string;
  updated?: string;
  resolutiondate?: string | null;
  statuscategorychangedate?: string | null;
  duedate?: string | null;
  [field: string]: unknown;
}

export interface RawIssue {
  id: string;
  key: string;
  fields: RawIssueFields;
}

export interface RawSearchPage {
  issues: RawIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

// No `toString` member on purpose: declaring one clashes with
// Object.prototype.toString and makes every object literal fail to typecheck.
export interface RawChangelogItem {
  field: string;
  fieldId?: string;
  from: string | null;
  to: string | null;
  fromString?: string | null;
}

export interface RawBulkChangelogPage {
  issueChangeLogs: {
    issueId: string;
    changeHistories: {
      id: string;
      created: string;
      items: RawChangelogItem[];
    }[];
  }[];
  nextPageToken?: string;
}

/** The filter reference in a board's configuration (only parts we read). */
export interface RawBoardFilterRef {
  id?: string | number;
  name?: string;
}

export interface RawBoardConfiguration {
  id?: number;
  name?: string;
  type?: string;
  filter?: RawBoardFilterRef | null;
}

export interface RawBoardSprint {
  id: number;
  name?: string;
  state?: string;
  originBoardId?: number;
}

/** The agile "values" envelope (sprints, priorities, ...); `isLast` may be absent. */
export interface RawAgilePage<T> {
  values: T[];
  startAt?: number;
  maxResults?: number;
  total?: number;
  isLast?: boolean;
}

export interface RawRankMultiStatus {
  entries: {
    issueId: number;
    issueKey: string;
    status: number;
    errors?: string[];
  }[];
}

export interface JiraIssueLink {
  typeName: string;
  direction: "inward" | "outward";
  otherKey: string;
  otherCategoryKey: StatusCategoryKey;
}

export interface JiraIssue {
  id: string;
  key: string;
  summary: string;
  issueType: { name: string; subtask: boolean };
  status: { id: string; name: string; categoryKey: StatusCategoryKey };
  priority: { id: string; name: string } | null;
  created: string;
  updated: string;
  resolutionDate: string | null;
  statusCategoryChangeDate: string | null;
  dueDate: string | null;
  parentKey: string | null;
  links: JiraIssueLink[];
  /** Values of any extra `fields` the caller asked for, keyed by field id. */
  extraFields?: Record<string, unknown>;
}

export interface StatusInfo {
  name: string;
  categoryKey: StatusCategoryKey;
}

export interface IssueLinkType {
  id: string;
  name: string;
  inward: string;
  outward: string;
}

/** A date field of the site, for the To Do "dates" strategy. */
export interface JiraFieldOption {
  id: string;
  name: string;
  type: "date" | "datetime";
}

export interface ChangelogHistory {
  created: string;
  items: { from: string | null; to: string | null }[];
}

/** The parts of a board's configuration the app reads. `filterId` is the
 * board's saved filter, as a string: the backlog action ranks by it. */
export interface BoardConfiguration {
  id: number | null;
  name: string | null;
  type: string | null;
  filterId: string;
}

/** A sprint of a board (the active ones, from the board's sprint endpoint). */
export interface BoardSprint {
  id: number;
  name?: string;
}

export type RankRequest =
  | { issues: string[]; rankAfterIssue: string }
  | { issues: string[]; rankBeforeIssue: string };

export interface RankFailure {
  issueKey: string;
  status: number;
  errors: string[];
}

export interface RankResult {
  ok: boolean;
  failures: RankFailure[];
}

export interface SearchResult {
  issues: JiraIssue[];
  truncated: boolean;
}

export interface SearchOptions {
  /** Extra field ids to fetch on top of DEFAULT_FIELDS. */
  fields?: string[];
  maxIssues?: number;
  signal?: AbortSignal;
  onPage?: (progress: { pageIndex: number; issuesSoFar: number }) => void;
}

export interface JiraApi {
  searchIssues(jql: string, options?: SearchOptions): Promise<SearchResult>;
  getStatuses(): Promise<Map<string, StatusInfo>>;
  getPriorities(): Promise<string[]>;
  getIssueLinkTypes(): Promise<IssueLinkType[]>;
  /** The site's date and date-time fields, by name; for the dates strategy. */
  getFields(): Promise<JiraFieldOption[]>;
  /**
   * The board's configuration, reduced to what the app reads. Throws
   * `NoBoardFilterError` when the board has no saved filter (a simple board,
   * for one), and `JiraApiError` when Jira refuses (403 to a user without
   * board-config permission, 404 for an unknown board).
   */
  getBoardConfiguration(boardId: number | string): Promise<BoardConfiguration>;
  /** The board's sprint(s) in the `active` state; [] when it has none. */
  getActiveBoardSprints(boardId: number | string): Promise<BoardSprint[]>;
  bulkFetchStatusChangelogs(
    issueIdsOrKeys: string[]
  ): Promise<Map<string, ChangelogHistory[]>>;
  rankIssues(req: RankRequest): Promise<RankResult>;
}

export interface JiraApiOptions {
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  retryBaseMs?: number;
}
