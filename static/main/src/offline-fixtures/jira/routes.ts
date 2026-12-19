import {
  jiraError,
  offlineError,
  offlineResponse,
  pageAgile,
} from "../../forge-offline";
import type { OfflineRoute } from "../../forge-offline";
import { buildDataset } from "./dataset";
import type { MockChangeHistory, MockDataset, MockIssue } from "./dataset";
import { JqlError, parseJql } from "./jql";
import type { JqlPredicate } from "./jql";
import { createMockJiraState } from "./state";
import type { MockJiraState, MockJiraStorage } from "./state";

// The offline mock Jira: issue search, statuses, priorities, link types,
// board configuration and sprints (agile), changelog bulkfetch and agile
// rank, over the fixed dataset (dataset.ts) and a persisted rank order
// (state.ts). docs/OFFLINE_MODE.md "Offline mock Jira" lists the endpoints,
// the JQL subset and the knobs.

export interface MockJiraRoutesOptions {
  /** Where the rank order persists. Default localStorage (or memory). */
  storage?: MockJiraStorage;
  /** The page's query string, read per request for the app knobs. */
  search?: () => string;
  /** Fixed search page size; `?offlineSearchPageSize=` overrides it. */
  pageSize?: number;
}

const SEARCH_DEFAULT_MAX = 50;
const SEARCH_CAP = 100;
const BULKFETCH_MAX_ISSUES = 1000;
const BULKFETCH_DEFAULT_MAX = 1000;
const BULKFETCH_CAP = 10000;
const RANK_MAX_ISSUES = 50;

const badRequest = (message: string): Error =>
  offlineError(400, jiraError(message));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireBody(body: unknown): Record<string, unknown> {
  if (!isRecord(body)) {
    throw badRequest("The request body must be a JSON object.");
  }
  return body;
}

function optionalCount(
  body: Record<string, unknown>,
  name: string
): number | undefined {
  const value = body[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw badRequest(`'${name}' must be a non-negative integer.`);
  }
  return value;
}

function optionalStrings(
  body: Record<string, unknown>,
  name: string
): string[] | undefined {
  const value = body[name];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
    throw badRequest(`'${name}' must be an array of strings.`);
  }
  return value as string[];
}

const encodeToken = (offset: number): string => btoa(`offset:${offset}`);

function decodeToken(body: Record<string, unknown>): number {
  const token = body.nextPageToken;
  if (token === undefined || token === null) return 0;
  if (typeof token === "string") {
    try {
      const match = /^offset:(\d+)$/.exec(atob(token));
      if (match) return Number(match[1]);
    } catch {
      // not base64: invalid
    }
  }
  throw badRequest("The provided next page token is invalid or expired.");
}

const positiveInt = (value: string | null): number | undefined =>
  value !== null && /^\d+$/.test(value.trim()) && Number(value) > 0
    ? Number(value)
    : undefined;

/** Projects an issue onto the requested fields, the way Jira does. */
function project(issue: MockIssue, fields: string[] | undefined) {
  const all = issue.fields as Record<string, unknown>;
  const wanted = fields ?? [];
  if (wanted.includes("*all") || wanted.includes("*navigable")) {
    return { id: issue.id, key: issue.key, fields: { ...all } };
  }
  const projected: Record<string, unknown> = {};
  for (const id of wanted) {
    if (Object.prototype.hasOwnProperty.call(all, id)) projected[id] = all[id];
  }
  return { id: issue.id, key: issue.key, fields: projected };
}

/** Jira's rank semantics: pull the block out, reinsert it at the anchor. */
function applyRank(
  order: readonly string[],
  block: readonly string[],
  anchor: { after: string } | { before: string }
): string[] {
  const moving = new Set(block);
  const rest = order.filter((key) => !moving.has(key));
  const anchorKey = "after" in anchor ? anchor.after : anchor.before;
  const at = rest.indexOf(anchorKey) + ("after" in anchor ? 1 : 0);
  rest.splice(at, 0, ...block);
  return rest;
}

export function createMockJiraRoutes({
  storage,
  search = () => globalThis.location?.search ?? "",
  pageSize,
}: MockJiraRoutesOptions = {}): OfflineRoute[] {
  // Built on first use: creating the routes reads nothing.
  let dataset: MockDataset | undefined;
  let state: MockJiraState | undefined;
  let byKey: Map<string, MockIssue> | undefined;
  let byId: Map<string, MockIssue> | undefined;
  let rankConflictUsed = false;
  // How many rank calls completed (204 or 207), for offlineRankErrorAfter.
  let rankCallsCompleted = 0;
  let rankErrorAfterUsed = false;

  const data = () => (dataset ??= buildDataset());
  const mockState = () => (state ??= createMockJiraState({ storage }));
  const issueByKey = () =>
    (byKey ??= new Map(data().issues.map((issue) => [issue.key, issue])));
  const issueById = () =>
    (byId ??= new Map(data().issues.map((issue) => [issue.id, issue])));
  const findIssue = (idOrKey: string): MockIssue | undefined =>
    issueByKey().get(idOrKey.toUpperCase()) ?? issueById().get(idOrKey);
  const knobs = () => {
    try {
      return new URLSearchParams(search());
    } catch {
      return new URLSearchParams();
    }
  };
  const activeSprintIds = () =>
    data()
      .sprints.filter((s) => s.state === "active")
      .map((s) => s.id);

  /** The board a route's :boardId names; 404s like Jira for anything else. */
  function findBoard(boardId: string | undefined) {
    const board =
      boardId !== undefined
        ? data().boards.find((b) => String(b.id) === boardId)
        : undefined;
    if (!board) {
      throw offlineError(
        404,
        jiraError(
          `The board with id ${boardId ?? "?"} does not exist or you do not have permission to view it.`
        )
      );
    }
    return board;
  }

  function searchJql(body: unknown) {
    const req = requireBody(body);
    if (typeof req.jql !== "string") {
      throw badRequest("The 'jql' field is required and must be a string.");
    }
    const fields = optionalStrings(req, "fields");
    const maxResults = optionalCount(req, "maxResults");
    const offset = decodeToken(req);

    let predicate: JqlPredicate;
    try {
      predicate = parseJql(req.jql, data());
    } catch (err) {
      if (err instanceof JqlError) throw badRequest(err.message);
      throw badRequest(`Error in the JQL Query: ${String(err)}`);
    }

    const ctx = { activeSprintIds: activeSprintIds() };
    const matches: MockIssue[] = [];
    for (const key of mockState().getOrder()) {
      const issue = issueByKey().get(key);
      if (issue && predicate(issue, ctx)) matches.push(issue);
    }

    const size =
      positiveInt(knobs().get("offlineSearchPageSize")) ??
      pageSize ??
      Math.min(Math.max(maxResults ?? SEARCH_DEFAULT_MAX, 1), SEARCH_CAP);
    const page = matches.slice(offset, offset + size);
    const next = offset + page.length;
    const isLast = next >= matches.length;
    return {
      issues: page.map((issue) => project(issue, fields)),
      ...(isLast ? {} : { nextPageToken: encodeToken(next) }),
      isLast,
    };
  }

  function bulkfetch(body: unknown) {
    const req = requireBody(body);
    const idsOrKeys = optionalStrings(req, "issueIdsOrKeys") ?? [];
    if (idsOrKeys.length < 1 || idsOrKeys.length > BULKFETCH_MAX_ISSUES) {
      throw badRequest(
        `'issueIdsOrKeys' must have between 1 and ${BULKFETCH_MAX_ISSUES} items.`
      );
    }
    const fieldIds = optionalStrings(req, "fieldIds");
    const maxResults = Math.min(
      Math.max(optionalCount(req, "maxResults") ?? BULKFETCH_DEFAULT_MAX, 1),
      BULKFETCH_CAP
    );
    const offset = decodeToken(req);

    const logs: { issueId: string; changeHistories: MockChangeHistory[] }[] =
      [];
    const seen = new Set<string>();
    for (const idOrKey of idsOrKeys) {
      const issue = findIssue(idOrKey);
      if (!issue || seen.has(issue.id)) continue;
      seen.add(issue.id);
      const histories = (data().changelogs.get(issue.id) ?? [])
        .map((h) => ({
          ...h,
          items: h.items.filter(
            (it) =>
              !fieldIds ||
              fieldIds.includes(it.fieldId) ||
              fieldIds.includes(it.field)
          ),
        }))
        .filter((h) => h.items.length > 0);
      if (histories.length > 0) {
        logs.push({ issueId: issue.id, changeHistories: histories });
      }
    }

    // Pages break between issues, after at most maxResults histories (but
    // always at least one issue, so paging can't stall).
    const page: typeof logs = [];
    let count = 0;
    let next = offset;
    for (; next < logs.length; next++) {
      const log = logs[next];
      if (!log) break;
      if (page.length > 0 && count + log.changeHistories.length > maxResults) {
        break;
      }
      page.push(log);
      count += log.changeHistories.length;
    }
    return {
      issueChangeLogs: page,
      ...(next < logs.length ? { nextPageToken: encodeToken(next) } : {}),
    };
  }

  function rank(body: unknown) {
    const req = requireBody(body);
    const issues = optionalStrings(req, "issues") ?? [];
    if (issues.length < 1 || issues.length > RANK_MAX_ISSUES) {
      throw badRequest(
        `'issues' must have between 1 and ${RANK_MAX_ISSUES} issues.`
      );
    }
    const after = req.rankAfterIssue;
    const before = req.rankBeforeIssue;
    const hasAfter = after !== undefined && after !== null;
    const hasBefore = before !== undefined && before !== null;
    if (hasAfter === hasBefore) {
      throw badRequest(
        "Exactly one of 'rankBeforeIssue' or 'rankAfterIssue' must be given."
      );
    }
    const anchorRef = hasAfter ? after : before;
    if (typeof anchorRef !== "string") {
      throw badRequest("The rank anchor must be an issue key or id.");
    }

    const block: MockIssue[] = [];
    for (const ref of issues) {
      const issue = findIssue(ref);
      if (!issue) {
        throw badRequest(
          `Issue does not exist or you do not have permission to see it: '${ref}'.`
        );
      }
      if (!block.includes(issue)) block.push(issue);
    }
    const anchor = findIssue(anchorRef);
    if (!anchor) {
      throw badRequest(
        `Issue does not exist or you do not have permission to see it: '${anchorRef}'.`
      );
    }
    if (block.includes(anchor)) {
      throw badRequest(
        `Cannot rank an issue relative to itself: '${anchor.key}'.`
      );
    }

    const params = knobs();
    if (params.get("offlineRankConflictOnce") === "1" && !rankConflictUsed) {
      rankConflictUsed = true;
      throw offlineError(409, jiraError("Rank conflict, please retry"));
    }
    // ?offlineRankErrorAfter=<n>: once <n> rank calls have completed, the
    // next one answers 403 (once), so an apply stops mid-plan.
    const errorAfter = positiveInt(params.get("offlineRankErrorAfter"));
    if (
      errorAfter !== undefined &&
      !rankErrorAfterUsed &&
      rankCallsCompleted >= errorAfter
    ) {
      rankErrorAfterUsed = true;
      throw offlineError(
        403,
        jiraError("You do not have permission to manage issues")
      );
    }
    const failing = new Set(
      (params.get("offlineRankFail") ?? "")
        .split(",")
        .map((key) => key.trim().toUpperCase())
        .filter((key) => key !== "")
    );
    const failed = block.filter((issue) => failing.has(issue.key));
    const applied = block.filter((issue) => !failing.has(issue.key));

    if (applied.length > 0) {
      const order = mockState().getOrder();
      mockState().setOrder(
        applyRank(
          order,
          applied.map((issue) => issue.key),
          hasAfter ? { after: anchor.key } : { before: anchor.key }
        )
      );
    }
    rankCallsCompleted++;
    if (failed.length === 0) {
      return offlineResponse({ status: 204 });
    }
    return offlineResponse({
      status: 207,
      body: {
        entries: block.map((issue) => {
          const isFailed = failed.includes(issue);
          return {
            issueId: Number(issue.id),
            issueKey: issue.key,
            status: isFailed ? 400 : 200,
            errors: isFailed ? ["Injected rank failure"] : [],
          };
        }),
      },
    });
  }

  return [
    {
      method: "POST",
      path: "/rest/api/3/search/jql",
      handler: ({ body }) => searchJql(body),
    },
    { path: "/rest/api/3/status", handler: () => data().statuses },
    {
      path: "/rest/api/3/priority/search",
      handler: ({ query }) =>
        pageAgile(data().priorities, query, {
          defaultMaxResults: 50,
          maxResultsCap: 50,
        }),
    },
    { path: "/rest/api/3/priority", handler: () => data().priorities },
    {
      path: "/rest/api/3/issueLinkType",
      handler: () => ({ issueLinkTypes: data().linkTypes }),
    },
    {
      // GET /rest/api/3/field: the site's fields, so the Settings panel can
      // offer the date ones (the client keeps only date/datetime schemas).
      path: "/rest/api/3/field",
      handler: () => data().fields,
    },
    {
      method: "POST",
      path: "/rest/api/3/changelog/bulkfetch",
      handler: ({ body }) => bulkfetch(body),
    },
    {
      method: "PUT",
      path: "/rest/agile/1.0/issue/rank",
      handler: ({ body }) => rank(body),
    },
    {
      // GET /rest/agile/1.0/board/{boardId}/configuration: the board's saved
      // filter, which the backlog action's "Whole backlog" preset ranks by
      // (Y08). A board without a filter answers `filter: null`, so the client
      // takes its "board has no filter" path and the app falls back.
      path: "/rest/agile/1.0/board/:boardId/configuration",
      handler: ({ params }) => {
        const board = findBoard(params.boardId);
        return {
          id: board.id,
          name: board.name,
          type: board.type,
          filter:
            board.filterId === null
              ? null
              : {
                  id: String(board.filterId),
                  name:
                    data().filters.find((f) => f.id === board.filterId)?.name ??
                    "",
                },
        };
      },
    },
    {
      // GET /rest/agile/1.0/board/{boardId}/sprint: the board's sprints,
      // agile-paged; `state=` (repeatable or comma-separated) filters them.
      path: "/rest/agile/1.0/board/:boardId/sprint",
      handler: ({ params, query }) => {
        const board = findBoard(params.boardId);
        let sprints = data().sprints.filter(
          (s) => s.originBoardId === board.id
        );
        const states = query
          .getAll("state")
          .flatMap((value) => value.split(","))
          .map((value) => value.trim().toLowerCase())
          .filter((value) => value !== "");
        if (states.length > 0) {
          sprints = sprints.filter((s) => states.includes(s.state));
        }
        return pageAgile(sprints, query, {
          defaultMaxResults: 50,
          maxResultsCap: 50,
        });
      },
    },
  ];
}
