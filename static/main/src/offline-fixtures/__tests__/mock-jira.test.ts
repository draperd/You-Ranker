import {
  createOfflineHost,
  installOfflineHost,
  readOfflineKnobs,
  resetOfflineStorage,
} from "../../forge-offline";
import { createOnlineClient } from "../../forge";
import type { ForgeClient } from "../../forge";
import { createJiraApi, JiraApiError } from "../../jira";
import type { JiraApi } from "../../jira";
import app from "..";
import { INITIAL_RANK, SCENARIOS, buildDataset } from "../jira/dataset";
import { createMockJiraRoutes } from "../jira/routes";
import { MOCK_JIRA_STORAGE_KEY } from "../jira/state";

// The offline mock Jira through the real harness and the real @forge/bridge
// (like forge-offline/__tests__/contract.test.ts), driven by the app's own
// Jira client, so the mock and the client are checked against each other.

// The bridge builds `new Request("", init)`; Node's Request rejects "".
class BrowserLikeRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(
      typeof input === "string" ? new URL(input, location.href).href : input,
      init
    );
  }
}

let currentSearch = "";
let client: ForgeClient;
let jira: JiraApi;
let consoleError: ReturnType<typeof vi.spyOn>;

/** A fresh host and routes (so per-instance knob state doesn't leak). */
function install(pageSize?: number, knobSearch = ""): void {
  const routes = createMockJiraRoutes({
    storage: localStorage,
    search: () => currentSearch,
    ...(pageSize === undefined ? {} : { pageSize }),
  });
  installOfflineHost(
    createOfflineHost({
      ...app,
      routes,
      ...(knobSearch === "" ? {} : { knobs: readOfflineKnobs(knobSearch) }),
    }),
    undefined,
    { toolbar: false }
  );
}

/** A raw JSON request, for the cases the client never sends. */
async function raw(
  path: string,
  method: string,
  body?: unknown
): Promise<{ status: number; body: unknown }> {
  const response = await client.requestJira(path, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const searchKeys = async (jql: string) =>
  (await jira.searchIssues(jql)).issues.map((i) => i.key);

const dataset = buildDataset();
const sprintOf = new Map(dataset.issues.map((i) => [i.key, i.sprintId]));
const projectOf = new Map(dataset.issues.map((i) => [i.key, i.projectKey]));
const idOf = (key: string) =>
  dataset.issues.find((i) => i.key === key)?.id ?? "";

beforeAll(async () => {
  vi.stubGlobal("Request", BrowserLikeRequest);
  // Must happen before the bridge is first evaluated.
  install();
  client = await createOnlineClient();
  jira = createJiraApi(client.requestJira, { sleep: async () => {} });
});

beforeEach(() => {
  localStorage.clear();
  currentSearch = "";
  install();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  consoleError = vi.spyOn(console, "error");
});

afterEach(() => {
  // A handler that throws anything but offlineError logs console.error,
  // which would fail the e2e tests.
  expect(consoleError).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

afterAll(() => vi.unstubAllGlobals());

describe("search", () => {
  it("returns every issue in rank order for an empty query", async () => {
    expect(await searchKeys("")).toEqual(INITIAL_RANK);
  });

  it("filters by project", async () => {
    expect(await searchKeys("project = OPS")).toEqual(
      INITIAL_RANK.filter((k) => projectOf.get(k) === "OPS")
    );
    expect(await searchKeys("project in (OPS, YR)")).toEqual(INITIAL_RANK);
  });

  it("filters by sprint", async () => {
    expect(await searchKeys("sprint in openSprints()")).toEqual(
      SCENARIOS.activeSprintKeys
    );
    expect(await searchKeys("sprint = 2")).toEqual(
      INITIAL_RANK.filter((k) => sprintOf.get(k) === 2)
    );
    expect(await searchKeys("sprint is EMPTY")).toContain(
      SCENARIOS.externalBlocker.blocker
    );
  });

  it("filters by status category and issue type", async () => {
    const notDone = await jira.searchIssues("statusCategory != Done");
    expect(notDone.issues.length).toBeGreaterThan(0);
    expect(notDone.issues.every((i) => i.status.categoryKey !== "done")).toBe(
      true
    );
    const inProgress = await jira.searchIssues(
      'statusCategory = "In Progress"'
    );
    expect(inProgress.issues.map((i) => i.status.categoryKey)).toEqual(
      inProgress.issues.map(() => "indeterminate")
    );
    const noSubtasks = await searchKeys("issuetype != Sub-task");
    expect(noSubtasks).toHaveLength(39);
    expect(noSubtasks).not.toContain(SCENARIOS.subtask.key);
  });

  it("combines AND and OR with parentheses", async () => {
    expect(
      await searchKeys(
        "sprint in openSprints() AND (project = OPS OR key = YR-7)"
      )
    ).toEqual(
      SCENARIOS.activeSprintKeys.filter(
        (k) => projectOf.get(k) === "OPS" || k === "YR-7"
      )
    );
  });

  it("normalises the issues the client reads", async () => {
    const { issues } = await jira.searchIssues(
      `key in (${SCENARIOS.subtask.key}, ${SCENARIOS.inversion.blocked})`
    );
    const subtask = issues.find((i) => i.key === SCENARIOS.subtask.key);
    expect(subtask?.parentKey).toBe(SCENARIOS.subtask.parent);
    expect(subtask?.issueType).toEqual({ name: "Sub-task", subtask: true });
    const blocked = issues.find((i) => i.key === SCENARIOS.inversion.blocked);
    expect(blocked?.status.categoryKey).toBe("indeterminate");
    expect(blocked?.links).toEqual([
      {
        typeName: "Blocks",
        direction: "inward",
        otherKey: SCENARIOS.inversion.blocker,
        otherCategoryKey: "new",
      },
    ]);
  });

  it("ignores a user ORDER BY, which the client replaces", async () => {
    expect(await searchKeys("project = YR ORDER BY created DESC")).toEqual(
      INITIAL_RANK.filter((k) => projectOf.get(k) === "YR")
    );
  });

  it("answers bad JQL with 400 and Jira's verbatim errorMessages", async () => {
    const error = await jira.searchIssues("foo = bar").catch((e) => e);
    expect(error).toBeInstanceOf(JiraApiError);
    expect(error).toMatchObject({
      status: 400,
      errorMessages: [
        "Field 'foo' does not exist or you do not have permission to view it.",
      ],
    });
    const syntax = await jira.searchIssues("project = ").catch((e) => e);
    expect(syntax).toMatchObject({ status: 400 });
    expect((syntax as JiraApiError).errorMessages[0]).toMatch(
      /^Error in the JQL Query: /
    );
  });

  it("rejects a raw non-Rank ORDER BY", async () => {
    const result = await raw("/rest/api/3/search/jql", "POST", {
      jql: "project = YR ORDER BY created DESC",
    });
    expect(result.status).toBe(400);
    expect(result.body).toEqual({
      errorMessages: [
        "The offline mock Jira only supports ORDER BY Rank ASC, not ORDER BY created.",
      ],
      errors: {},
    });
  });

  it("projects only the requested fields", async () => {
    const summaryOnly = await raw("/rest/api/3/search/jql", "POST", {
      jql: "key = YR-1",
      fields: ["summary", "nope"],
    });
    expect(summaryOnly).toEqual({
      status: 200,
      body: {
        issues: [
          {
            id: idOf("YR-1"),
            key: "YR-1",
            fields: { summary: "Import board settings" },
          },
        ],
        isLast: true,
      },
    });
    const idOnly = await raw("/rest/api/3/search/jql", "POST", {
      jql: "key = YR-1",
    });
    expect(idOnly.body).toMatchObject({
      issues: [{ id: idOf("YR-1"), key: "YR-1", fields: {} }],
    });
    const all = await raw("/rest/api/3/search/jql", "POST", {
      jql: "key = YR-1",
      fields: ["*all"],
    });
    expect(
      Object.keys(
        (all.body as { issues: { fields: object }[] }).issues[0]?.fields ?? {}
      )
    ).toContain("statuscategorychangedate");
  });

  it("rejects a malformed body and an invalid nextPageToken", async () => {
    expect(
      (await raw("/rest/api/3/search/jql", "POST", { fields: [] })).status
    ).toBe(400);
    const badToken = await raw("/rest/api/3/search/jql", "POST", {
      jql: "",
      nextPageToken: "garbage!",
    });
    expect(badToken.status).toBe(400);
    expect(badToken.body).toEqual({
      errorMessages: ["The provided next page token is invalid or expired."],
      errors: {},
    });
  });

  it("pages through results in rank order", async () => {
    install(7);
    const onPage = vi.fn();
    const result = await jira.searchIssues("project = YR", { onPage });
    const expected = INITIAL_RANK.filter((k) => projectOf.get(k) === "YR");
    expect(result.issues.map((i) => i.key)).toEqual(expected);
    expect(result.truncated).toBe(false);
    expect(onPage).toHaveBeenCalledTimes(Math.ceil(expected.length / 7));
  });

  it("pages by the ?offlineSearchPageSize= knob", async () => {
    currentSearch = "?offlineSearchPageSize=10";
    const onPage = vi.fn();
    expect((await jira.searchIssues("", { onPage })).issues).toHaveLength(40);
    expect(onPage).toHaveBeenCalledTimes(4);
  });

  it("truncates at maxIssues", async () => {
    install(7);
    const result = await jira.searchIssues("", { maxIssues: 10 });
    expect(result.issues.map((i) => i.key)).toEqual(INITIAL_RANK.slice(0, 10));
    expect(result.truncated).toBe(true);
  });
});

describe("metadata", () => {
  it("serves statuses, priorities, link types and fields", async () => {
    const statuses = await jira.getStatuses();
    expect([...statuses.values()]).toEqual([
      { name: "To Do", categoryKey: "new" },
      { name: "Selected", categoryKey: "new" },
      { name: "In Progress", categoryKey: "indeterminate" },
      { name: "In Review", categoryKey: "indeterminate" },
      { name: "Done", categoryKey: "done" },
      { name: "Closed", categoryKey: "done" },
    ]);
    expect(await jira.getPriorities()).toEqual(["1", "2", "3", "4", "5"]);
    expect(await jira.getIssueLinkTypes()).toEqual([
      {
        id: "10000",
        name: "Blocks",
        inward: "is blocked by",
        outward: "blocks",
      },
      {
        id: "10003",
        name: "Relates",
        inward: "relates to",
        outward: "relates to",
      },
    ]);
    expect(await jira.getFields()).toEqual([
      { id: "created", name: "Created", type: "datetime" },
      { id: "duedate", name: "Due date", type: "date" },
      { id: "customfield_10016", name: "Target end", type: "date" },
      { id: "customfield_10015", name: "Target start", type: "date" },
    ]);
    const plain = await raw("/rest/api/3/priority", "GET");
    expect((plain.body as { name: string }[]).map((p) => p.name)).toEqual([
      "Highest",
      "High",
      "Medium",
      "Low",
      "Lowest",
    ]);
  });
});

describe("board endpoints", () => {
  it("serves the board's filter and its active sprints", async () => {
    expect(await jira.getBoardConfiguration(1)).toEqual({
      id: 1,
      name: "YR board",
      type: "scrum",
      filterId: "10001",
    });
    expect(await jira.getActiveBoardSprints(1)).toEqual([
      { id: 1, name: "YR Sprint 1" },
    ]);
  });

  it("answers a board with no filter, so the app can fall back", async () => {
    await expect(jira.getBoardConfiguration(2)).rejects.toMatchObject({
      name: "NoBoardFilterError",
      boardId: "2",
    });
    const plain = await raw("/rest/agile/1.0/board/2/configuration", "GET");
    expect(plain.body).toMatchObject({ id: 2, type: "simple", filter: null });
  });

  it("404s an unknown board, like Jira", async () => {
    await expect(jira.getBoardConfiguration(9)).rejects.toMatchObject({
      status: 404,
    });
    await expect(jira.getActiveBoardSprints(9)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("filters the board's sprints by state, agile-paged", async () => {
    const all = await raw("/rest/agile/1.0/board/1/sprint", "GET");
    const page = all.body as {
      values: { id: number; name: string }[];
      total: number;
      isLast: boolean;
    };
    expect(page.values.map((s) => s.id)).toEqual([1, 2]);
    expect(page.total).toBe(2);
    expect(page.isLast).toBe(true);

    const future = await raw(
      "/rest/agile/1.0/board/1/sprint?state=future",
      "GET"
    );
    expect((future.body as { values: { id: number }[] }).values).toEqual([
      expect.objectContaining({ id: 2 }),
    ]);
    // `state` is repeatable and comma-separated, as the REST API allows.
    const both = await raw(
      "/rest/agile/1.0/board/1/sprint?state=active,future&maxResults=1",
      "GET"
    );
    const bothPage = both.body as { values: { id: number }[]; isLast: boolean };
    expect(bothPage.values).toHaveLength(1);
    expect(bothPage.isLast).toBe(false);
  });

  it("takes the shared failure knob", async () => {
    install(
      undefined,
      "?offlineFail=403:GET%20/rest/agile/1.0/board/1/configuration"
    );
    const api = createJiraApi(client.requestJira, { sleep: async () => {} });
    await expect(api.getBoardConfiguration(1)).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("changelog bulkfetch", () => {
  it("returns status histories keyed by issue id", async () => {
    const keys = [...SCENARIOS.changelogFallback];
    const logs = await jira.bulkFetchStatusChangelogs([...keys, "YR-1"]);
    expect([...logs.keys()]).toEqual(keys.map(idOf));
    const yr15 = logs.get(idOf("YR-15"));
    // The assignee-only history is filtered out by fieldIds.
    expect(yr15).toHaveLength(4);
    expect(yr15?.[0]).toEqual({
      created: "2026-01-06T10:00:00.000+0000",
      items: [{ from: "10000", to: "10002" }],
    });
  });

  it("accepts ids, includes other fields without fieldIds, and skips unknowns", async () => {
    const result = await raw("/rest/api/3/changelog/bulkfetch", "POST", {
      issueIdsOrKeys: [idOf("YR-15"), "ZZ-1", "YR-2"],
    });
    expect(result.status).toBe(200);
    const body = result.body as {
      issueChangeLogs: { issueId: string; changeHistories: unknown[] }[];
    };
    expect(body.issueChangeLogs).toHaveLength(1);
    expect(body.issueChangeLogs[0]?.changeHistories).toHaveLength(5);
  });

  it("rejects more than 1000 issues", async () => {
    const result = await raw("/rest/api/3/changelog/bulkfetch", "POST", {
      issueIdsOrKeys: Array.from({ length: 1001 }, (_, i) => `YR-${i}`),
    });
    expect(result.status).toBe(400);
  });
});

describe("rank", () => {
  const moved = (order: readonly string[], keys: string[], at: number) => {
    const rest = order.filter((k) => !keys.includes(k));
    rest.splice(at, 0, ...keys);
    return rest;
  };

  it("ranks a block after an issue", async () => {
    const result = await jira.rankIssues({
      issues: ["YR-1", "YR-2"],
      rankAfterIssue: "OPS-12",
    });
    expect(result).toEqual({ ok: true, failures: [] });
    expect(await searchKeys("")).toEqual(
      moved(INITIAL_RANK, ["YR-1", "YR-2"], 38)
    );
  });

  it("ranks a block before an issue, in the given order, by key or id", async () => {
    await jira.rankIssues({
      issues: ["YR-3", idOf("YR-2"), "YR-3"],
      rankBeforeIssue: "YR-10",
    });
    const rest = INITIAL_RANK.filter((k) => k !== "YR-3" && k !== "YR-2");
    expect(await searchKeys("")).toEqual(
      moved(INITIAL_RANK, ["YR-3", "YR-2"], rest.indexOf("YR-10"))
    );
  });

  it("ranks to the very top", async () => {
    const first = INITIAL_RANK[0] ?? "";
    await jira.rankIssues({ issues: ["OPS-12"], rankBeforeIssue: first });
    expect((await searchKeys(""))[0]).toBe("OPS-12");
    expect((await searchKeys(""))[1]).toBe(first);
  });

  it("persists the order across a new host instance", async () => {
    await jira.rankIssues({ issues: ["OPS-12"], rankBeforeIssue: "YR-9" });
    expect(localStorage.getItem(MOCK_JIRA_STORAGE_KEY)).not.toBeNull();
    install();
    expect((await searchKeys(""))[0]).toBe("OPS-12");
  });

  it("resetOfflineStorage() restores INITIAL_RANK", async () => {
    await jira.rankIssues({ issues: ["OPS-12"], rankBeforeIssue: "YR-9" });
    resetOfflineStorage();
    expect(await searchKeys("")).toEqual(INITIAL_RANK);
  });

  it("answers 409 once with ?offlineRankConflictOnce=1; the client retries", async () => {
    currentSearch = "?offlineRankConflictOnce=1";
    const result = await jira.rankIssues({
      issues: ["OPS-12"],
      rankBeforeIssue: "YR-9",
    });
    expect(result.ok).toBe(true);
    expect((await searchKeys(""))[0]).toBe("OPS-12");

    install();
    const body = { issues: ["OPS-11"], rankBeforeIssue: "OPS-12" };
    const first = await raw("/rest/agile/1.0/issue/rank", "PUT", body);
    expect(first).toEqual({
      status: 409,
      body: { errorMessages: ["Rank conflict, please retry"], errors: {} },
    });
    expect((await searchKeys(""))[1]).toBe("YR-9"); // nothing applied
    expect((await raw("/rest/agile/1.0/issue/rank", "PUT", body)).status).toBe(
      204
    );
    expect((await searchKeys("")).slice(0, 2)).toEqual(["OPS-11", "OPS-12"]);
  });

  it("fails the listed issues with ?offlineRankFail= and moves the rest", async () => {
    currentSearch = "?offlineRankFail=YR-7,YR-9";
    const result = await jira.rankIssues({
      issues: ["YR-7", "OPS-11", "YR-9", "OPS-12"],
      rankBeforeIssue: "OPS-2",
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toEqual([
      { issueKey: "YR-7", status: 400, errors: ["Injected rank failure"] },
      { issueKey: "YR-9", status: 400, errors: ["Injected rank failure"] },
    ]);
    const order = await searchKeys("");
    const rest = INITIAL_RANK.filter((k) => k !== "OPS-11" && k !== "OPS-12");
    // Only OPS-11 and OPS-12 moved, as one block; YR-7 and YR-9 stayed put.
    expect(order).toEqual(
      moved(INITIAL_RANK, ["OPS-11", "OPS-12"], rest.indexOf("OPS-2"))
    );
  });

  it.each([
    [
      "both anchors",
      { issues: ["YR-1"], rankAfterIssue: "YR-2", rankBeforeIssue: "YR-3" },
      "Exactly one of 'rankBeforeIssue' or 'rankAfterIssue' must be given.",
    ],
    [
      "no anchor",
      { issues: ["YR-1"] },
      "Exactly one of 'rankBeforeIssue' or 'rankAfterIssue' must be given.",
    ],
    [
      "no issues",
      { issues: [], rankAfterIssue: "YR-2" },
      "'issues' must have between 1 and 50 issues.",
    ],
    [
      "an unknown anchor",
      { issues: ["YR-1"], rankAfterIssue: "ZZ-9" },
      "Issue does not exist or you do not have permission to see it: 'ZZ-9'.",
    ],
    [
      "an unknown issue",
      { issues: ["ZZ-1"], rankAfterIssue: "YR-2" },
      "Issue does not exist or you do not have permission to see it: 'ZZ-1'.",
    ],
    [
      "the anchor among the issues",
      { issues: ["YR-1", "YR-2"], rankAfterIssue: "YR-2" },
      "Cannot rank an issue relative to itself: 'YR-2'.",
    ],
  ])("rejects %s with 400", async (_name, body, message) => {
    const result = await raw("/rest/agile/1.0/issue/rank", "PUT", body);
    expect(result).toEqual({
      status: 400,
      body: { errorMessages: [message], errors: {} },
    });
    expect(await searchKeys("")).toEqual(INITIAL_RANK);
  });
});
