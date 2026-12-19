import type { RequestJira } from "../../forge";
import { createJiraApi, DEFAULT_FIELDS } from "../client";
import { JiraApiError, NoBoardFilterError } from "../errors";
import type { RawIssue } from "../types";

type Reply = { status: number; body?: unknown; headers?: HeadersInit };

/** A fake requestJira answering the given replies in order. */
function fakeJira(...replies: Reply[]) {
  const queue = [...replies];
  const fn = vi.fn(async (_target: unknown, _init?: RequestInit) => {
    const next = queue.shift();
    if (!next) throw new Error("fakeJira: no more replies");
    if (next.status === 204 || next.body === undefined) {
      return new Response(null, { status: next.status, headers: next.headers });
    }
    const text =
      typeof next.body === "string" ? next.body : JSON.stringify(next.body);
    return new Response(text, {
      status: next.status,
      headers: { "Content-Type": "application/json", ...next.headers },
    });
  });
  return { fn, requestJira: fn as unknown as RequestJira };
}

function call(fn: ReturnType<typeof fakeJira>["fn"], i: number) {
  const c = fn.mock.calls[i];
  if (!c) throw new Error(`no call ${i}`);
  const init = c[1] ?? {};
  return {
    path: c[0] as string,
    init,
    body: init.body ? JSON.parse(init.body as string) : undefined,
  };
}

const raw = (n: number): RawIssue => ({
  id: String(10000 + n),
  key: `ABC-${n}`,
  fields: {
    summary: `Issue ${n}`,
    status: { id: "1", name: "To Do", statusCategory: { key: "new" } },
    customfield_1: n,
  },
});

const range = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => raw(from + i));

function expectNoSignal(fn: ReturnType<typeof fakeJira>["fn"]) {
  for (let i = 0; i < fn.mock.calls.length; i++) {
    expect("signal" in call(fn, i).init).toBe(false);
  }
}

describe("searchIssues", () => {
  it("pages through results with the rank order and default fields", async () => {
    const { fn, requestJira } = fakeJira(
      { status: 200, body: { issues: range(1, 2), nextPageToken: "t1" } },
      {
        status: 200,
        body: { issues: range(3, 2), nextPageToken: "t2", isLast: false },
      },
      { status: 200, body: { issues: range(5, 1), isLast: true } }
    );
    const onPage = vi.fn();
    const api = createJiraApi(requestJira);
    const result = await api.searchIssues("project = ABC ORDER BY created", {
      onPage,
    });

    expect(result.truncated).toBe(false);
    expect(result.issues.map((i) => i.key)).toEqual([
      "ABC-1",
      "ABC-2",
      "ABC-3",
      "ABC-4",
      "ABC-5",
    ]);
    expect(result.issues[0]?.extraFields).toBeUndefined();
    expect(fn).toHaveBeenCalledTimes(3);
    const tokens = [undefined, "t1", "t2"];
    tokens.forEach((token, i) => {
      const { path, init, body } = call(fn, i);
      expect(path).toBe("/rest/api/3/search/jql");
      expect(init.method).toBe("POST");
      expect(init.headers).toEqual({
        "Content-Type": "application/json",
        Accept: "application/json",
      });
      expect(body.jql).toBe("project = ABC ORDER BY Rank ASC");
      expect(body.fields).toEqual([...DEFAULT_FIELDS]);
      expect(body.maxResults).toBe(100);
      expect("expand" in body).toBe(false);
      if (token === undefined) expect("nextPageToken" in body).toBe(false);
      else expect(body.nextPageToken).toBe(token);
    });
    expect(onPage.mock.calls).toEqual([
      [{ pageIndex: 0, issuesSoFar: 2 }],
      [{ pageIndex: 1, issuesSoFar: 4 }],
      [{ pageIndex: 2, issuesSoFar: 5 }],
    ]);
    expectNoSignal(fn);
  });

  it("stops when isLast is missing and no token comes back", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: { issues: [] },
    });
    const result = await createJiraApi(requestJira).searchIssues("");
    expect(result).toEqual({ issues: [], truncated: false });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(call(fn, 0).body.jql).toBe("ORDER BY Rank ASC");
  });

  it("stops on isLast even if a token comes back", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: { issues: range(1, 1), nextPageToken: "x", isLast: true },
    });
    await createJiraApi(requestJira).searchIssues("a = 1");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("truncates when the page holds more than maxIssues", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: { issues: range(1, 5), isLast: true },
    });
    const result = await createJiraApi(requestJira).searchIssues("a = 1", {
      maxIssues: 3,
    });
    expect(result.truncated).toBe(true);
    expect(result.issues).toHaveLength(3);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("truncates when maxIssues is hit with a further page", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: { issues: range(1, 3), nextPageToken: "more" },
    });
    const result = await createJiraApi(requestJira).searchIssues("a = 1", {
      maxIssues: 3,
    });
    expect(result.truncated).toBe(true);
    expect(result.issues).toHaveLength(3);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("is not truncated at exactly maxIssues on the last page", async () => {
    const { requestJira } = fakeJira({
      status: 200,
      body: { issues: range(1, 3), isLast: true },
    });
    const result = await createJiraApi(requestJira).searchIssues("a = 1", {
      maxIssues: 3,
    });
    expect(result.truncated).toBe(false);
    expect(result.issues).toHaveLength(3);
  });

  it("asks for extra fields, deduped, and returns their values", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: { issues: range(1, 1), isLast: true },
    });
    const result = await createJiraApi(requestJira).searchIssues("a = 1", {
      fields: ["customfield_1", "status", "customfield_1"],
    });
    expect(call(fn, 0).body.fields).toEqual([
      ...DEFAULT_FIELDS,
      "customfield_1",
    ]);
    expect(result.issues[0]?.extraFields).toEqual({ customfield_1: 1 });
  });

  it("throws the abort reason without calling Jira when already aborted", async () => {
    const { fn, requestJira } = fakeJira();
    const c = new AbortController();
    c.abort();
    await expect(
      createJiraApi(requestJira).searchIssues("a = 1", { signal: c.signal })
    ).rejects.toBe(c.signal.reason);
    expect(fn).not.toHaveBeenCalled();
  });

  it("falls back to an AbortError when the signal has no reason", async () => {
    const { fn, requestJira } = fakeJira();
    const signal = { aborted: true, reason: undefined } as AbortSignal;
    await expect(
      createJiraApi(requestJira).searchIssues("a = 1", { signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fn).not.toHaveBeenCalled();
  });

  it("checks the signal between pages and never passes it on", async () => {
    const { fn, requestJira } = fakeJira(
      { status: 200, body: { issues: range(1, 1), nextPageToken: "t1" } },
      { status: 200, body: { issues: range(2, 1), isLast: true } }
    );
    const c = new AbortController();
    const reason = new Error("stop");
    await expect(
      createJiraApi(requestJira).searchIssues("a = 1", {
        signal: c.signal,
        onPage: () => c.abort(reason),
      })
    ).rejects.toBe(reason);
    expect(fn).toHaveBeenCalledTimes(1);
    expectNoSignal(fn);
  });

  it("throws a JiraApiError with Jira's messages verbatim on a JQL 400", async () => {
    const messages = [
      "Field 'foo' does not exist or you do not have permission to view it.",
    ];
    const { requestJira } = fakeJira({
      status: 400,
      body: { errorMessages: messages, errors: {} },
    });
    const error = await createJiraApi(requestJira)
      .searchIssues("foo = 1")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JiraApiError);
    expect(error).toMatchObject({
      status: 400,
      path: "/rest/api/3/search/jql",
      errorMessages: messages,
      errors: {},
      message: messages[0],
      name: "JiraApiError",
    });
  });

  it("joins errorMessages and errors values into the message", async () => {
    const { requestJira } = fakeJira({
      status: 400,
      body: {
        errorMessages: ["one", 7],
        errors: { jql: "two", n: 3 },
      },
    });
    await expect(
      createJiraApi(requestJira).searchIssues("x")
    ).rejects.toMatchObject({
      message: "one; two",
      errorMessages: ["one"],
      errors: { jql: "two" },
    });
  });

  it("uses errors values alone when there are no errorMessages", async () => {
    const { requestJira } = fakeJira({
      status: 400,
      body: { errors: { rankBeforeIssue: "bad anchor" } },
    });
    await expect(
      createJiraApi(requestJira).searchIssues("x")
    ).rejects.toMatchObject({ message: "bad anchor", errorMessages: [] });
  });

  it("keeps a proxy's own message, as Forge's 401 body carries it", async () => {
    // Forge refuses a call the app's token has no scope for with
    // `{ code, message }`: no errorMessages, so dropping `message` would
    // leave the refusal unexplained.
    const { requestJira } = fakeJira({
      status: 401,
      body: { code: 401, message: "Unauthorized; scope does not match" },
    });
    await expect(
      createJiraApi(requestJira).searchIssues("x")
    ).rejects.toMatchObject({
      status: 401,
      message: "Unauthorized; scope does not match",
      errorMessages: ["Unauthorized; scope does not match"],
    });
  });

  it("tolerates a non-JSON error body", async () => {
    const { requestJira } = fakeJira({
      status: 502,
      body: "<html>Bad gateway</html>",
    });
    await expect(
      createJiraApi(requestJira).searchIssues("x")
    ).rejects.toMatchObject({
      status: 502,
      message: "Jira returned HTTP 502 for /rest/api/3/search/jql",
      errorMessages: [],
      errors: {},
    });
  });

  it("tolerates an empty or array error body", async () => {
    const { requestJira } = fakeJira(
      { status: 500 },
      { status: 500, body: ["nope"] }
    );
    const api = createJiraApi(requestJira);
    await expect(api.searchIssues("x")).rejects.toMatchObject({
      message: "Jira returned HTTP 500 for /rest/api/3/search/jql",
    });
    await expect(api.searchIssues("x")).rejects.toMatchObject({
      message: "Jira returned HTTP 500 for /rest/api/3/search/jql",
    });
  });
});

describe("getStatuses", () => {
  it("maps statuses by id", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: [
        { id: "1", name: "To Do", statusCategory: { key: "new" } },
        { id: "3", name: "Doing", statusCategory: { key: "indeterminate" } },
        { id: "5", name: "Done", statusCategory: { key: "done" } },
      ],
    });
    const statuses = await createJiraApi(requestJira).getStatuses();
    expect([...statuses]).toEqual([
      ["1", { name: "To Do", categoryKey: "new" }],
      ["3", { name: "Doing", categoryKey: "indeterminate" }],
      ["5", { name: "Done", categoryKey: "done" }],
    ]);
    expect(call(fn, 0)).toMatchObject({
      path: "/rest/api/3/status",
      init: { method: "GET", headers: { Accept: "application/json" } },
    });
    expect("body" in call(fn, 0).init).toBe(false);
  });
});

describe("getPriorities", () => {
  const p = (id: string) => ({ id, name: `P${id}` });

  it("pages through the priority search in order", async () => {
    const { fn, requestJira } = fakeJira(
      {
        status: 200,
        body: {
          values: [p("1"), p("2")],
          startAt: 0,
          maxResults: 2,
          total: 3,
          isLast: false,
        },
      },
      {
        status: 200,
        body: {
          values: [p("3")],
          startAt: 2,
          maxResults: 2,
          total: 3,
          isLast: true,
        },
      }
    );
    expect(await createJiraApi(requestJira).getPriorities()).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(call(fn, 0).path).toBe(
      "/rest/api/3/priority/search?startAt=0&maxResults=50"
    );
    expect(call(fn, 1).path).toBe(
      "/rest/api/3/priority/search?startAt=2&maxResults=50"
    );
  });

  it("stops on an empty page", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: { values: [], startAt: 0, maxResults: 50, total: 0, isLast: false },
    });
    expect(await createJiraApi(requestJira).getPriorities()).toEqual([]);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("falls back to the plain list when the search endpoint 404s", async () => {
    const { fn, requestJira } = fakeJira(
      { status: 404, body: { errorMessages: ["nope"] } },
      { status: 200, body: [p("7"), p("8")] }
    );
    expect(await createJiraApi(requestJira).getPriorities()).toEqual([
      "7",
      "8",
    ]);
    expect(call(fn, 1).path).toBe("/rest/api/3/priority");
  });

  it("throws on a non-404 error", async () => {
    const { fn, requestJira } = fakeJira({ status: 500, body: {} });
    await expect(
      createJiraApi(requestJira).getPriorities()
    ).rejects.toMatchObject({
      status: 500,
      path: "/rest/api/3/priority/search?startAt=0&maxResults=50",
    });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not fall back on a 404 after the first page", async () => {
    const { fn, requestJira } = fakeJira(
      {
        status: 200,
        body: {
          values: [p("1")],
          startAt: 0,
          maxResults: 1,
          total: 2,
          isLast: false,
        },
      },
      { status: 404, body: {} }
    );
    await expect(
      createJiraApi(requestJira).getPriorities()
    ).rejects.toMatchObject({ status: 404 });
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe("getIssueLinkTypes", () => {
  it("returns the link types", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: {
        issueLinkTypes: [
          {
            id: "10000",
            name: "Blocks",
            inward: "is blocked by",
            outward: "blocks",
            self: "https://example/rest/api/3/issueLinkType/10000",
          },
        ],
      },
    });
    expect(await createJiraApi(requestJira).getIssueLinkTypes()).toEqual([
      {
        id: "10000",
        name: "Blocks",
        inward: "is blocked by",
        outward: "blocks",
      },
    ]);
    expect(call(fn, 0).path).toBe("/rest/api/3/issueLinkType");
  });
});

describe("getFields", () => {
  const fields = [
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

  it("keeps only the date and date-time fields, sorted by name", async () => {
    const { fn, requestJira } = fakeJira({ status: 200, body: fields });
    expect(await createJiraApi(requestJira).getFields()).toEqual([
      { id: "created", name: "Created", type: "datetime" },
      { id: "duedate", name: "Due date", type: "date" },
      { id: "customfield_10015", name: "Target start", type: "date" },
    ]);
    expect(call(fn, 0).path).toBe("/rest/api/3/field");
    expect(call(fn, 0).init.method).toBe("GET");
  });

  it("throws a JiraApiError on failure", async () => {
    const { requestJira } = fakeJira({
      status: 500,
      body: { errorMessages: ["boom"] },
    });
    await expect(createJiraApi(requestJira).getFields()).rejects.toMatchObject({
      status: 500,
      path: "/rest/api/3/field",
      message: "boom",
    });
  });
});

describe("bulkFetchStatusChangelogs", () => {
  const empty = { status: 200, body: { issueChangeLogs: [] } };

  it("makes no call for an empty input", async () => {
    const { fn, requestJira } = fakeJira();
    const result = await createJiraApi(requestJira).bulkFetchStatusChangelogs(
      []
    );
    expect(result.size).toBe(0);
    expect(fn).not.toHaveBeenCalled();
  });

  it("chunks the input into at most 1000 per call", async () => {
    const { fn, requestJira } = fakeJira(empty, empty, empty);
    const ids = Array.from({ length: 2500 }, (_, i) => String(i));
    await createJiraApi(requestJira).bulkFetchStatusChangelogs(ids);
    expect(fn).toHaveBeenCalledTimes(3);
    const chunks = [0, 1, 2].map((i) => call(fn, i).body.issueIdsOrKeys);
    expect(chunks.map((c: string[]) => c.length)).toEqual([1000, 1000, 500]);
    expect(chunks[0][0]).toBe("0");
    expect(chunks[1][0]).toBe("1000");
    expect(chunks[2][499]).toBe("2499");
    const first = call(fn, 0);
    expect(first.path).toBe("/rest/api/3/changelog/bulkfetch");
    expect(first.init.method).toBe("POST");
    expect(first.body).toMatchObject({
      fieldIds: ["status"],
      maxResults: 10000,
    });
    expect("nextPageToken" in first.body).toBe(false);
  });

  it("follows nextPageToken and merges status items per issue", async () => {
    const { fn, requestJira } = fakeJira(
      {
        status: 200,
        body: {
          issueChangeLogs: [
            {
              issueId: "10001",
              changeHistories: [
                {
                  id: "1",
                  created: "2026-01-01T00:00:00.000+0000",
                  items: [
                    {
                      field: "status",
                      from: "1",
                      to: "3",
                      fromString: "To Do",
                    },
                    { field: "assignee", from: null, to: "abc" },
                  ],
                },
                {
                  id: "2",
                  created: "2026-01-01T01:00:00.000+0000",
                  items: [{ field: "labels", from: null, to: "x" }],
                },
              ],
            },
          ],
          nextPageToken: "p2",
        },
      },
      {
        status: 200,
        body: {
          issueChangeLogs: [
            {
              issueId: "10001",
              changeHistories: [
                {
                  id: "3",
                  created: "2026-01-02T00:00:00.000+0000",
                  items: [
                    { field: "Status", fieldId: "status", from: "3", to: "5" },
                  ],
                },
              ],
            },
            {
              issueId: "10002",
              changeHistories: [
                {
                  id: "4",
                  created: "2026-01-03T00:00:00.000+0000",
                  items: [{ field: "status", from: "1", to: "5" }],
                },
              ],
            },
          ],
        },
      }
    );
    const result = await createJiraApi(requestJira).bulkFetchStatusChangelogs([
      "ABC-1",
      "ABC-2",
    ]);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(call(fn, 1).body).toMatchObject({
      issueIdsOrKeys: ["ABC-1", "ABC-2"],
      nextPageToken: "p2",
    });
    expect([...result]).toEqual([
      [
        "10001",
        [
          {
            created: "2026-01-01T00:00:00.000+0000",
            items: [{ from: "1", to: "3" }],
          },
          {
            created: "2026-01-02T00:00:00.000+0000",
            items: [{ from: "3", to: "5" }],
          },
        ],
      ],
      [
        "10002",
        [
          {
            created: "2026-01-03T00:00:00.000+0000",
            items: [{ from: "1", to: "5" }],
          },
        ],
      ],
    ]);
  });

  it("throws a JiraApiError on failure", async () => {
    const { requestJira } = fakeJira({
      status: 403,
      body: { errorMessages: ["forbidden"] },
    });
    await expect(
      createJiraApi(requestJira).bulkFetchStatusChangelogs(["1"])
    ).rejects.toMatchObject({
      status: 403,
      path: "/rest/api/3/changelog/bulkfetch",
      message: "forbidden",
    });
  });
});

describe("getBoardConfiguration", () => {
  it("returns the board's filter id", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: {
        id: 1,
        name: "YR board",
        type: "scrum",
        filter: { id: "10001", name: "YR filter" },
      },
    });
    expect(await createJiraApi(requestJira).getBoardConfiguration(1)).toEqual({
      id: 1,
      name: "YR board",
      type: "scrum",
      filterId: "10001",
    });
    const { path, init } = call(fn, 0);
    expect(path).toBe("/rest/agile/1.0/board/1/configuration");
    expect(init.method ?? "GET").toBe("GET");
  });

  it("accepts a numeric filter id and a string board id", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: { filter: { id: 10001 } },
    });
    expect(
      await createJiraApi(requestJira).getBoardConfiguration("42")
    ).toEqual({ id: null, name: null, type: null, filterId: "10001" });
    expect(call(fn, 0).path).toBe("/rest/agile/1.0/board/42/configuration");
  });

  it("throws NoBoardFilterError when the board has no filter", async () => {
    // A simple board answers without a filter, and `filter: null` for one.
    for (const body of [
      { id: 2, type: "simple" },
      { id: 2, filter: null },
    ]) {
      const { requestJira } = fakeJira({ status: 200, body });
      await expect(
        createJiraApi(requestJira).getBoardConfiguration(2)
      ).rejects.toMatchObject({ name: "NoBoardFilterError", boardId: "2" });
    }
    const emptyId = fakeJira({ status: 200, body: { filter: { id: "" } } });
    await expect(
      createJiraApi(emptyId.requestJira).getBoardConfiguration(2)
    ).rejects.toBeInstanceOf(NoBoardFilterError);
  });

  it("throws a JiraApiError on failure", async () => {
    const { requestJira } = fakeJira({
      status: 403,
      body: { errorMessages: ["no board permission"] },
    });
    await expect(
      createJiraApi(requestJira).getBoardConfiguration(1)
    ).rejects.toMatchObject({
      status: 403,
      path: "/rest/agile/1.0/board/1/configuration",
      message: "no board permission",
    });
  });
});

describe("getActiveBoardSprints", () => {
  it("asks for the board's active sprints", async () => {
    const { fn, requestJira } = fakeJira({
      status: 200,
      body: {
        values: [
          { id: 1, name: "YR Sprint 1", state: "active", originBoardId: 1 },
        ],
        startAt: 0,
        maxResults: 50,
        total: 1,
        isLast: true,
      },
    });
    expect(await createJiraApi(requestJira).getActiveBoardSprints(1)).toEqual([
      { id: 1, name: "YR Sprint 1" },
    ]);
    expect(call(fn, 0).path).toBe(
      "/rest/agile/1.0/board/1/sprint?state=active&startAt=0&maxResults=50"
    );
  });

  it("pages through the sprints", async () => {
    const { fn, requestJira } = fakeJira(
      {
        status: 200,
        body: { values: [{ id: 1 }, { id: 2, name: "Two" }], isLast: false },
      },
      {
        status: 200,
        body: { values: [{ id: 3, name: "Three" }], isLast: true },
      }
    );
    expect(await createJiraApi(requestJira).getActiveBoardSprints(1)).toEqual([
      { id: 1 },
      { id: 2, name: "Two" },
      { id: 3, name: "Three" },
    ]);
    expect(call(fn, 1).path).toBe(
      "/rest/agile/1.0/board/1/sprint?state=active&startAt=2&maxResults=50"
    );
  });

  it("returns nothing when the board has no active sprint", async () => {
    const { requestJira } = fakeJira({
      status: 200,
      body: { values: [], isLast: true },
    });
    expect(await createJiraApi(requestJira).getActiveBoardSprints(2)).toEqual(
      []
    );
  });

  it("throws a JiraApiError on failure", async () => {
    const { requestJira } = fakeJira({
      status: 404,
      body: { errorMessages: ["no such board"] },
    });
    await expect(
      createJiraApi(requestJira).getActiveBoardSprints(9)
    ).rejects.toMatchObject({ status: 404, message: "no such board" });
  });
});

describe("rankIssues", () => {
  const sleepFake = () => vi.fn((_ms: number) => Promise.resolve());

  it("ranks after an issue and returns ok on 204", async () => {
    const { fn, requestJira } = fakeJira({ status: 204 });
    const sleep = sleepFake();
    const result = await createJiraApi(requestJira, { sleep }).rankIssues({
      issues: ["ABC-1", "ABC-2"],
      rankAfterIssue: "ABC-9",
    });
    expect(result).toEqual({ ok: true, failures: [] });
    const { path, init, body } = call(fn, 0);
    expect(path).toBe("/rest/agile/1.0/issue/rank");
    expect(init.method).toBe("PUT");
    expect(body).toEqual({
      issues: ["ABC-1", "ABC-2"],
      rankAfterIssue: "ABC-9",
    });
    expect(sleep).not.toHaveBeenCalled();
    expectNoSignal(fn);
  });

  it("ranks before an issue and accepts another 2xx", async () => {
    const { fn, requestJira } = fakeJira({ status: 200, body: {} });
    const result = await createJiraApi(requestJira).rankIssues({
      issues: ["ABC-1"],
      rankBeforeIssue: "ABC-0",
    });
    expect(result).toEqual({ ok: true, failures: [] });
    expect(call(fn, 0).body).toEqual({
      issues: ["ABC-1"],
      rankBeforeIssue: "ABC-0",
    });
  });

  it("parses a 207 multi-status into failures", async () => {
    const { requestJira } = fakeJira({
      status: 207,
      body: {
        entries: [
          { issueId: 1, issueKey: "ABC-1", status: 200 },
          {
            issueId: 2,
            issueKey: "ABC-2",
            status: 400,
            errors: ["Cannot rank"],
          },
          { issueId: 3, issueKey: "ABC-3", status: 404 },
          { issueId: 4, issueKey: "ABC-4", status: 100 },
        ],
      },
    });
    const result = await createJiraApi(requestJira).rankIssues({
      issues: ["ABC-1", "ABC-2", "ABC-3", "ABC-4"],
      rankAfterIssue: "ABC-9",
    });
    expect(result).toEqual({
      ok: false,
      failures: [
        { issueKey: "ABC-2", status: 400, errors: ["Cannot rank"] },
        { issueKey: "ABC-3", status: 404, errors: [] },
        { issueKey: "ABC-4", status: 100, errors: [] },
      ],
    });
  });

  it("is ok on a 207 whose entries all succeeded", async () => {
    const { requestJira } = fakeJira({
      status: 207,
      body: { entries: [{ issueId: 1, issueKey: "ABC-1", status: 204 }] },
    });
    expect(
      await createJiraApi(requestJira).rankIssues({
        issues: ["ABC-1"],
        rankAfterIssue: "ABC-9",
      })
    ).toEqual({ ok: true, failures: [] });
  });

  it("retries 409 with exponential backoff", async () => {
    const { fn, requestJira } = fakeJira(
      { status: 409, body: {} },
      { status: 409, body: {} },
      { status: 204 }
    );
    const sleep = sleepFake();
    const result = await createJiraApi(requestJira, { sleep }).rankIssues({
      issues: ["ABC-1"],
      rankAfterIssue: "ABC-9",
    });
    expect(result.ok).toBe(true);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[1000], [2000]]);
  });

  it("honours Retry-After in seconds", async () => {
    const { requestJira } = fakeJira(
      { status: 429, headers: { "Retry-After": "3" } },
      { status: 204 }
    );
    const sleep = sleepFake();
    await createJiraApi(requestJira, { sleep }).rankIssues({
      issues: ["ABC-1"],
      rankAfterIssue: "ABC-9",
    });
    expect(sleep.mock.calls).toEqual([[3000]]);
  });

  describe("with a fixed clock", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("honours a Retry-After HTTP-date, clamped to zero", async () => {
      const { requestJira } = fakeJira(
        {
          status: 503,
          headers: { "Retry-After": "Sun, 01 Mar 2026 12:00:05 GMT" },
        },
        {
          status: 503,
          headers: { "Retry-After": "Sun, 01 Mar 2026 11:59:00 GMT" },
        },
        { status: 204 }
      );
      const sleep = sleepFake();
      await createJiraApi(requestJira, { sleep }).rankIssues({
        issues: ["ABC-1"],
        rankAfterIssue: "ABC-9",
      });
      expect(sleep.mock.calls).toEqual([[5000], [0]]);
    });
  });

  it("falls back to backoff on an unparseable Retry-After", async () => {
    const { requestJira } = fakeJira(
      { status: 503, headers: { "Retry-After": "soon" } },
      { status: 204 }
    );
    const sleep = sleepFake();
    await createJiraApi(requestJira, { sleep, retryBaseMs: 10 }).rankIssues({
      issues: ["ABC-1"],
      rankAfterIssue: "ABC-9",
    });
    expect(sleep.mock.calls).toEqual([[10]]);
  });

  it("gives up after maxRetries and throws the last error", async () => {
    const { fn, requestJira } = fakeJira(
      { status: 429, body: {} },
      { status: 503, body: {} },
      { status: 409, body: {} },
      { status: 429, body: {} },
      { status: 409, body: { errorMessages: ["Rank conflict"] } }
    );
    const sleep = sleepFake();
    const error = await createJiraApi(requestJira, { sleep })
      .rankIssues({ issues: ["ABC-1"], rankAfterIssue: "ABC-9" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JiraApiError);
    expect(error).toMatchObject({
      status: 409,
      message: "Rank conflict",
      path: "/rest/agile/1.0/issue/rank",
    });
    expect(fn).toHaveBeenCalledTimes(5);
    expect(sleep.mock.calls).toEqual([[1000], [2000], [4000], [8000]]);
  });

  it("throws immediately on a non-retryable error", async () => {
    const { fn, requestJira } = fakeJira({
      status: 400,
      body: { errorMessages: ["bad"] },
    });
    const sleep = sleepFake();
    await expect(
      createJiraApi(requestJira, { sleep }).rankIssues({
        issues: ["ABC-1"],
        rankAfterIssue: "ABC-9",
      })
    ).rejects.toMatchObject({ status: 400, message: "bad" });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("uses the real timer sleep by default", async () => {
    vi.useFakeTimers();
    try {
      const { fn, requestJira } = fakeJira({ status: 409 }, { status: 204 });
      const pending = createJiraApi(requestJira, {
        retryBaseMs: 50,
      }).rankIssues({ issues: ["ABC-1"], rankAfterIssue: "ABC-9" });
      await vi.advanceTimersByTimeAsync(50);
      await expect(pending).resolves.toEqual({ ok: true, failures: [] });
      expect(fn).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("guards its input without calling Jira", async () => {
    const { fn, requestJira } = fakeJira();
    const api = createJiraApi(requestJira);
    const many = Array.from({ length: 51 }, (_, i) => `ABC-${i}`);
    await expect(
      api.rankIssues({ issues: many, rankAfterIssue: "X-1" })
    ).rejects.toThrow("1-50 issues");
    await expect(
      api.rankIssues({ issues: [], rankAfterIssue: "X-1" })
    ).rejects.toThrow("1-50 issues");
    await expect(
      api.rankIssues({
        issues: ["A-1"],
        rankAfterIssue: "X-1",
        rankBeforeIssue: "X-2",
      } as never)
    ).rejects.toThrow("exactly one");
    await expect(api.rankIssues({ issues: ["A-1"] } as never)).rejects.toThrow(
      "exactly one"
    );
    expect(fn).not.toHaveBeenCalled();
  });

  it("accepts exactly 50 issues", async () => {
    const { fn, requestJira } = fakeJira({ status: 204 });
    const fifty = Array.from({ length: 50 }, (_, i) => `ABC-${i}`);
    await createJiraApi(requestJira).rankIssues({
      issues: fifty,
      rankBeforeIssue: "X-1",
    });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
