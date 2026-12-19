import type { RequestJira } from "../forge";
import { NoBoardFilterError, toJiraApiError } from "./errors";
import { withRankOrder } from "./jql";
import { normaliseIssue, toCategoryKey } from "./normalise";
import type {
  BoardConfiguration,
  BoardSprint,
  ChangelogHistory,
  IssueLinkType,
  JiraApi,
  JiraApiOptions,
  JiraFieldOption,
  JiraIssue,
  RankFailure,
  RankRequest,
  RankResult,
  RawAgilePage,
  RawBoardConfiguration,
  RawBoardSprint,
  RawBulkChangelogPage,
  RawField,
  RawIssueLinkType,
  RawPriority,
  RawPriorityPage,
  RawRankMultiStatus,
  RawSearchPage,
  RawStatus,
  SearchOptions,
  SearchResult,
  StatusInfo,
} from "./types";

/** The fields every search fetches; callers may ask for more on top. */
export const DEFAULT_FIELDS: readonly string[] = [
  "summary",
  "status",
  "priority",
  "issuelinks",
  "parent",
  "issuetype",
  "created",
  "updated",
  "resolutiondate",
  "statuscategorychangedate",
  "duedate",
];

const SEARCH_PAGE_SIZE = 100;
const PRIORITY_PAGE_SIZE = 50;
const SPRINT_PAGE_SIZE = 50;
const BULKFETCH_CHUNK = 1000;
const BULKFETCH_MAX_RESULTS = 10000;
const RANK_MAX_ISSUES = 50;
// Jira answers these while a rank operation is contended or throttled.
const RETRYABLE_RANK_STATUSES = new Set([409, 429, 503]);

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("Aborted", "AbortError");
}

/** Retry-After is either delta-seconds or an HTTP-date; else back off. */
function retryDelayMs(
  response: Response,
  attempt: number,
  retryBaseMs: number
): number {
  const header = response.headers.get("Retry-After")?.trim();
  if (header) {
    if (/^\d+$/.test(header)) return Number(header) * 1000;
    const at = Date.parse(header);
    if (!Number.isNaN(at)) return Math.max(0, at - Date.now());
  }
  return retryBaseMs * 2 ** attempt;
}

export function createJiraApi(
  requestJira: RequestJira,
  {
    sleep = defaultSleep,
    maxRetries = 4,
    retryBaseMs = 1000,
  }: JiraApiOptions = {}
): JiraApi {
  // Never pass `signal` here: @forge/bridge strips it and logs console.error.
  function send(
    path: string,
    method: "GET" | "POST" | "PUT",
    body?: unknown
  ): Promise<Response> {
    if (body === undefined) {
      return requestJira(path, {
        method,
        headers: { Accept: "application/json" },
      });
    }
    // The offline router only parses JSON when the content-type says so.
    return requestJira(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    });
  }

  async function sendJson<T>(
    path: string,
    method: "GET" | "POST" | "PUT",
    body?: unknown
  ): Promise<T> {
    const response = await send(path, method, body);
    if (!response.ok) throw await toJiraApiError(response, path);
    return (await response.json()) as T;
  }

  async function searchIssues(
    jql: string,
    { fields = [], maxIssues = 5000, signal, onPage }: SearchOptions = {}
  ): Promise<SearchResult> {
    const path = "/rest/api/3/search/jql";
    const extra = [...new Set(fields)].filter(
      (f) => !DEFAULT_FIELDS.includes(f)
    );
    const allFields = [...DEFAULT_FIELDS, ...extra];
    const rankedJql = withRankOrder(jql);
    const issues: JiraIssue[] = [];
    let nextPageToken: string | undefined;
    let truncated = false;

    for (let pageIndex = 0; ; pageIndex++) {
      // Checked between pages too, since requestJira itself can't be aborted.
      if (signal?.aborted) throw abortError(signal);
      const page = await sendJson<RawSearchPage>(path, "POST", {
        jql: rankedJql,
        fields: allFields,
        maxResults: SEARCH_PAGE_SIZE,
        ...(nextPageToken ? { nextPageToken } : {}),
      });
      for (const raw of page.issues) issues.push(normaliseIssue(raw, extra));
      const hasMore = page.isLast !== true && !!page.nextPageToken;
      onPage?.({ pageIndex, issuesSoFar: Math.min(issues.length, maxIssues) });
      if (issues.length >= maxIssues) {
        truncated = issues.length > maxIssues || hasMore;
        break;
      }
      if (!hasMore) break;
      nextPageToken = page.nextPageToken;
    }
    return { issues: issues.slice(0, maxIssues), truncated };
  }

  async function getStatuses(): Promise<Map<string, StatusInfo>> {
    const statuses = await sendJson<RawStatus[]>("/rest/api/3/status", "GET");
    return new Map(
      statuses.map((s) => [
        s.id,
        { name: s.name, categoryKey: toCategoryKey(s.statusCategory.key) },
      ])
    );
  }

  async function getPriorities(): Promise<string[]> {
    const ids: string[] = [];
    for (let startAt = 0; ;) {
      const path = `/rest/api/3/priority/search?startAt=${startAt}&maxResults=${PRIORITY_PAGE_SIZE}`;
      const response = await send(path, "GET");
      if (response.status === 404 && startAt === 0) {
        // Older sites lack the paged endpoint; the plain list is ordered too.
        const all = await sendJson<RawPriority[]>(
          "/rest/api/3/priority",
          "GET"
        );
        return all.map((p) => p.id);
      }
      if (!response.ok) throw await toJiraApiError(response, path);
      const page = (await response.json()) as RawPriorityPage;
      for (const p of page.values) ids.push(p.id);
      // An empty page also stops us, so a misreported isLast can't loop forever.
      if (page.isLast || page.values.length === 0) return ids;
      startAt += page.values.length;
    }
  }

  async function getIssueLinkTypes(): Promise<IssueLinkType[]> {
    const body = await sendJson<{ issueLinkTypes: RawIssueLinkType[] }>(
      "/rest/api/3/issueLinkType",
      "GET"
    );
    return body.issueLinkTypes.map(({ id, name, inward, outward }) => ({
      id,
      name,
      inward,
      outward,
    }));
  }

  /**
   * The site's date and date-time fields, sorted by name, so the Settings
   * panel can offer them instead of asking for field ids. System fields
   * (`duedate`, `created`, ...) are included: their schema type is the same.
   * Docs: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-fields/#api-rest-api-3-field-get
   */
  async function getFields(): Promise<JiraFieldOption[]> {
    const body = await sendJson<RawField[]>("/rest/api/3/field", "GET");
    const fields: JiraFieldOption[] = [];
    for (const { id, name, schema } of body) {
      if (schema?.type === "date" || schema?.type === "datetime") {
        fields.push({ id, name, type: schema.type });
      }
    }
    return fields.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    );
  }

  /**
   * The board's configuration, reduced to its saved filter (the backlog
   * action ranks by it). Needs `read:board-scope.admin:jira-software` and
   * board-config permission, so a regular user can get a 403 here: callers
   * must fall back, not fail.
   * Docs: https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-agile-1-0-board-boardid-configuration-get
   */
  async function getBoardConfiguration(
    boardId: number | string
  ): Promise<BoardConfiguration> {
    const path = `/rest/agile/1.0/board/${encodeURIComponent(String(boardId))}/configuration`;
    const raw = await sendJson<RawBoardConfiguration>(path, "GET");
    const filterId =
      raw.filter?.id === undefined || raw.filter?.id === null
        ? ""
        : String(raw.filter.id).trim();
    // Some boards (simple boards, for one) have no filter: that's a distinct
    // error path for the caller, not a malformed answer.
    if (filterId === "") throw new NoBoardFilterError(boardId);
    return {
      id: raw.id ?? null,
      name: raw.name ?? null,
      type: raw.type ?? null,
      filterId,
    };
  }

  /**
   * The board's active sprints, all pages of them. Needs
   * `read:sprint:jira-software`.
   * Docs: https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-agile-1-0-board-boardid-sprint-get
   */
  async function getActiveBoardSprints(
    boardId: number | string
  ): Promise<BoardSprint[]> {
    const sprints: BoardSprint[] = [];
    for (let startAt = 0; ;) {
      const path = `/rest/agile/1.0/board/${encodeURIComponent(String(boardId))}/sprint?state=active&startAt=${startAt}&maxResults=${SPRINT_PAGE_SIZE}`;
      const page = await sendJson<RawAgilePage<RawBoardSprint>>(path, "GET");
      const values = page.values ?? [];
      for (const sprint of values) {
        sprints.push(
          sprint.name === undefined
            ? { id: sprint.id }
            : { id: sprint.id, name: sprint.name }
        );
      }
      // An empty page also stops us, so a missing isLast can't loop forever.
      if (page.isLast !== false || values.length === 0) return sprints;
      startAt += values.length;
    }
  }

  /**
   * Status changelogs for many issues at once.
   * Docs: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-changelog-bulkfetch-post
   * Response: { issueChangeLogs: [{ issueId, changeHistories: [{ id, created,
   * items: [{ field, fieldId, from, to, ... }] }] }], nextPageToken? }, where
   * issueId is the numeric issue id as a string. At most 1000 issues per call.
   */
  async function bulkFetchStatusChangelogs(
    issueIdsOrKeys: string[]
  ): Promise<Map<string, ChangelogHistory[]>> {
    const path = "/rest/api/3/changelog/bulkfetch";
    const result = new Map<string, ChangelogHistory[]>();
    for (let i = 0; i < issueIdsOrKeys.length; i += BULKFETCH_CHUNK) {
      const chunk = issueIdsOrKeys.slice(i, i + BULKFETCH_CHUNK);
      let nextPageToken: string | undefined;
      do {
        const page = await sendJson<RawBulkChangelogPage>(path, "POST", {
          issueIdsOrKeys: chunk,
          fieldIds: ["status"],
          maxResults: BULKFETCH_MAX_RESULTS,
          ...(nextPageToken ? { nextPageToken } : {}),
        });
        for (const log of page.issueChangeLogs) {
          const histories = result.get(log.issueId) ?? [];
          for (const history of log.changeHistories) {
            const items = history.items
              .filter((it) => it.field === "status" || it.fieldId === "status")
              .map(({ from, to }) => ({ from, to }));
            if (items.length > 0) {
              histories.push({ created: history.created, items });
            }
          }
          result.set(log.issueId, histories);
        }
        nextPageToken = page.nextPageToken;
      } while (nextPageToken);
    }
    return result;
  }

  async function rankIssues(req: RankRequest): Promise<RankResult> {
    const anchors = req as {
      rankAfterIssue?: string;
      rankBeforeIssue?: string;
    };
    const hasAfter = anchors.rankAfterIssue !== undefined;
    const hasBefore = anchors.rankBeforeIssue !== undefined;
    if (req.issues.length === 0 || req.issues.length > RANK_MAX_ISSUES) {
      throw new Error(
        `rankIssues needs 1-${RANK_MAX_ISSUES} issues, got ${req.issues.length}`
      );
    }
    if (hasAfter === hasBefore) {
      throw new Error(
        "rankIssues needs exactly one of rankAfterIssue or rankBeforeIssue"
      );
    }

    const path = "/rest/agile/1.0/issue/rank";
    const body = hasAfter
      ? { issues: req.issues, rankAfterIssue: anchors.rankAfterIssue }
      : { issues: req.issues, rankBeforeIssue: anchors.rankBeforeIssue };

    for (let attempt = 0; ; attempt++) {
      const response = await send(path, "PUT", body);
      if (response.status === 207) {
        // Partial success: each entry carries its own HTTP status.
        const multi = (await response.json()) as RawRankMultiStatus;
        const failures: RankFailure[] = multi.entries
          .filter((e) => e.status < 200 || e.status >= 300)
          .map((e) => ({
            issueKey: e.issueKey,
            status: e.status,
            errors: e.errors ?? [],
          }));
        return { ok: failures.length === 0, failures };
      }
      if (response.ok) return { ok: true, failures: [] };
      if (
        RETRYABLE_RANK_STATUSES.has(response.status) &&
        attempt < maxRetries
      ) {
        await sleep(retryDelayMs(response, attempt, retryBaseMs));
        continue;
      }
      throw await toJiraApiError(response, path);
    }
  }

  return {
    searchIssues,
    getStatuses,
    getPriorities,
    getIssueLinkTypes,
    getFields,
    getBoardConfiguration,
    getActiveBoardSprints,
    bulkFetchStatusChangelogs,
    rankIssues,
  };
}
