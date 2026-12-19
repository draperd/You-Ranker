import { INITIAL_RANK, SCENARIOS, buildDataset } from "../jira/dataset";
import { JqlError, parseJql } from "../jira/jql";
import {
  MOCK_JIRA_STORAGE_KEY,
  createMockJiraState,
  type MockJiraStorage,
} from "../jira/state";

// The offline mock Jira's pure parts: the dataset, the JQL subset and the
// persisted rank order. The routes are covered through the real bridge in
// mock-jira.test.ts.

const dataset = buildDataset();
const ctx = { activeSprintIds: [1] };

/** The keys `jql` matches, in key (dataset) order. */
const keys = (jql: string) => {
  const predicate = parseJql(jql, dataset);
  return dataset.issues
    .filter((issue) => predicate(issue, ctx))
    .map((issue) => issue.key);
};

const errorOf = (jql: string): string => {
  try {
    parseJql(jql, dataset);
  } catch (err) {
    expect(err).toBeInstanceOf(JqlError);
    return (err as Error).message;
  }
  throw new Error(`expected ${jql} to fail`);
};

describe("dataset", () => {
  it("has 40 issues and INITIAL_RANK is a permutation of them", () => {
    expect(dataset.issues).toHaveLength(40);
    expect([...INITIAL_RANK].sort()).toEqual(
      dataset.issues.map((i) => i.key).sort()
    );
    expect(INITIAL_RANK).not.toEqual(dataset.issues.map((i) => i.key));
  });

  it("is deterministic", () => {
    expect(JSON.stringify(buildDataset().issues)).toBe(
      JSON.stringify(dataset.issues)
    );
  });

  it("derives links both ways", () => {
    const byKey = new Map(dataset.issues.map((i) => [i.key, i]));
    const { blocker, blocked } = SCENARIOS.externalBlocker;
    expect(byKey.get(blocker)?.fields.issuelinks).toEqual([
      expect.objectContaining({
        type: expect.objectContaining({ name: "Blocks" }),
        outwardIssue: expect.objectContaining({ key: blocked }),
      }),
    ]);
    expect(byKey.get(blocked)?.fields.issuelinks).toEqual([
      expect.objectContaining({
        inwardIssue: expect.objectContaining({
          key: blocker,
          fields: expect.objectContaining({
            status: expect.objectContaining({
              statusCategory: expect.objectContaining({ key: "new" }),
            }),
          }),
        }),
      }),
    ]);
  });

  it("has the changelog-fallback issues with no category date", () => {
    for (const key of SCENARIOS.changelogFallback) {
      const issue = dataset.issues.find((i) => i.key === key);
      expect(issue?.fields.statuscategorychangedate).toBeNull();
      expect(dataset.changelogs.get(issue?.id ?? "")?.length).toBeGreaterThan(
        2
      );
    }
    expect(
      dataset.issues.filter((i) => i.fields.statuscategorychangedate === null)
    ).toHaveLength(3);
  });

  it("lists the active sprint's issues in rank order, YR-7 and YR-9 included", () => {
    expect(SCENARIOS.activeSprintKeys).toHaveLength(19);
    expect(SCENARIOS.activeSprintKeys).toEqual(
      expect.arrayContaining(["YR-7", "YR-9", SCENARIOS.subtask.key])
    );
  });
});

describe("parseJql", () => {
  it("matches everything for an empty query or just ORDER BY Rank", () => {
    expect(keys("")).toHaveLength(40);
    expect(keys("ORDER BY Rank ASC")).toHaveLength(40);
    expect(keys("order by rank")).toHaveLength(40);
  });

  it("filters by project, by key or id, with = != in and not in", () => {
    expect(keys("project = YR")).toHaveLength(28);
    expect(keys("project = 10001")).toHaveLength(12);
    expect(keys("project != YR")).toHaveLength(12);
    expect(keys("project in (YR, OPS)")).toHaveLength(40);
    expect(keys("project not in (yr)")).toHaveLength(12);
  });

  it("filters by a saved filter's project set, by filter id", () => {
    // Filter 10001 covers project YR (dataset.ts).
    expect(keys("filter = 10001")).toEqual(keys("project = YR"));
    expect(keys("filter = 10001")).toHaveLength(28);
    expect(keys("filter != 10001")).toEqual(keys("project = OPS"));
    expect(keys("filter in (10001)")).toHaveLength(28);
    expect(keys("filter not in (10001)")).toHaveLength(12);
    expect(errorOf("filter = 99999")).toBe(
      "The value '99999' does not exist for the field 'filter'."
    );
    expect(errorOf("filter ~ 10001")).toBe(
      "The operator '~' is not supported by the 'filter' field."
    );
  });

  it("filters by sprint", () => {
    expect(keys("sprint in openSprints()")).toHaveLength(19);
    expect(keys("sprint = 2")).toHaveLength(9);
    expect(keys('sprint = "YR Sprint 2"')).toHaveLength(9);
    expect(keys("sprint is EMPTY")).toContain(
      SCENARIOS.externalBlocker.blocker
    );
    expect(keys("sprint is EMPTY")).toHaveLength(12);
    expect(keys("sprint is not empty")).toHaveLength(28);
    expect(keys("sprint in futureSprints()")).toEqual(keys("sprint = 2"));
  });

  it("filters by status category, by name or key, quoted or bare", () => {
    const inProgress = keys('statusCategory = "In Progress"');
    expect(inProgress).toEqual(keys("statuscategory = indeterminate"));
    expect(inProgress).toEqual(keys("STATUSCATEGORY = 'in progress'"));
    expect(keys("statusCategory != Done")).toHaveLength(
      40 - keys("statusCategory = done").length
    );
    expect(keys("statusCategory in ('To Do', Done)")).toHaveLength(
      40 - inProgress.length
    );
  });

  it("filters by issue type and key", () => {
    expect(keys("issuetype = Sub-task")).toEqual([SCENARIOS.subtask.key]);
    expect(keys("issuetype = subtask")).toEqual([SCENARIOS.subtask.key]);
    expect(keys('type != "Sub-task"')).toHaveLength(39);
    expect(keys("key in (YR-7, yr-9, 10201)")).toEqual([
      "YR-7",
      "YR-9",
      "OPS-1",
    ]);
  });

  it("filters by subTaskIssueTypes() and standardIssueTypes()", () => {
    expect(keys("issuetype in subTaskIssueTypes()")).toEqual([
      SCENARIOS.subtask.key,
    ]);
    expect(keys("type not in subtaskissuetypes()")).toHaveLength(39);
    expect(keys("issuetype in standardIssueTypes()")).toEqual(
      keys("issuetype not in subTaskIssueTypes()")
    );
    expect(keys("issuetype not in standardIssueTypes()")).toEqual([
      SCENARIOS.subtask.key,
    ]);
    // The default presets' query.
    const sprintKeys = keys(
      "sprint in openSprints() AND issuetype not in subTaskIssueTypes()"
    );
    expect(sprintKeys).not.toContain(SCENARIOS.subtask.key);
    expect(sprintKeys).toHaveLength(keys("sprint in openSprints()").length - 1);
  });

  it("rejects other issue type functions and operators", () => {
    expect(errorOf("issuetype in linkedIssues()")).toBe(
      "Unable to find JQL function 'linkedIssues()' for the field 'issuetype'."
    );
    expect(errorOf("issuetype = subTaskIssueTypes()")).toBe(
      "The operator '=' is not supported by the function 'subTaskIssueTypes()' for the field 'issuetype'."
    );
    expect(errorOf("project in subTaskIssueTypes()")).toBe(
      "Unable to find JQL function 'subTaskIssueTypes()' for the field 'project'."
    );
  });

  it("binds AND tighter than OR, and honours parentheses", () => {
    const loose = keys("project = OPS AND sprint = 2 OR key = YR-1");
    expect(loose).toEqual(["YR-1", "OPS-4", "OPS-5", "OPS-6"]);
    const grouped = keys("project = OPS AND (sprint = 2 OR key = YR-1)");
    expect(grouped).toEqual(["OPS-4", "OPS-5", "OPS-6"]);
    expect(keys("NOT project = YR")).toHaveLength(12);
  });

  it("keeps keywords case-insensitive and quoted values literal", () => {
    expect(keys("project = yr and SPRINT IN openSprints()")).toEqual(
      keys("project = YR AND sprint in openSprints()")
    );
    expect(keys('sprint = "YR Sprint 1" Order By RANK asc')).toHaveLength(19);
    // Backslash escapes inside quotes.
    expect(errorOf('project = "Y\\"R"')).toBe(
      "The value 'Y\"R' does not exist for the field 'project'."
    );
  });

  it("rejects unknown fields and values with Jira's messages", () => {
    expect(errorOf("foo = bar")).toBe(
      "Field 'foo' does not exist or you do not have permission to view it."
    );
    expect(errorOf("project = NOPE")).toBe(
      "The value 'NOPE' does not exist for the field 'project'."
    );
    expect(errorOf("sprint = 99")).toBe(
      "The value '99' does not exist for the field 'sprint'."
    );
    expect(errorOf("statusCategory = Blocked")).toBe(
      "The value 'Blocked' does not exist for the field 'statusCategory'."
    );
    expect(errorOf("project ~ YR")).toBe(
      "The operator '~' is not supported by the 'project' field."
    );
    expect(errorOf("sprint in nextSprints()")).toBe(
      "Unable to find JQL function 'nextSprints()'."
    );
  });

  it("rejects syntax errors", () => {
    expect(errorOf("project YR")).toBe(
      "Error in the JQL Query: Expecting an operator but got 'YR'. (line 1, character 9)"
    );
    expect(errorOf("project = YR AND")).toBe(
      "Error in the JQL Query: Expecting a field name but reached the end of the query."
    );
    expect(errorOf("(project = YR")).toBe(
      "Error in the JQL Query: Expecting ')' but reached the end of the query."
    );
    expect(errorOf("project = YR sprint = 1")).toBe(
      "Error in the JQL Query: Expecting either 'OR' or 'AND' but got 'sprint'. (line 1, character 14)"
    );
    expect(errorOf("project = ORDER BY Rank ASC")).toBe(
      "Error in the JQL Query: Expecting either a value, list or function but got 'ORDER'. (line 1, character 11)"
    );
    expect(errorOf("key in (YR-1, AND)")).toBe(
      "Error in the JQL Query: Expecting a value but got 'AND'. (line 1, character 15)"
    );
    expect(errorOf('project = "YR')).toBe(
      "Error in the JQL Query: The quoted string 'YR' has not been completed. (line 1, character 11)"
    );
  });

  it("supports only ORDER BY Rank ASC", () => {
    expect(errorOf("project = YR ORDER BY created DESC")).toBe(
      "The offline mock Jira only supports ORDER BY Rank ASC, not ORDER BY created."
    );
    expect(errorOf("ORDER BY Rank DESC")).toBe(
      "The offline mock Jira only supports ORDER BY Rank ASC."
    );
    expect(errorOf("ORDER BY bogus")).toBe(
      "Not able to sort using field 'bogus'."
    );
  });
});

describe("createMockJiraState", () => {
  const memory = (): MockJiraStorage & { items: Map<string, string> } => {
    const items = new Map<string, string>();
    return {
      items,
      getItem: (k) => items.get(k) ?? null,
      setItem: (k, v) => void items.set(k, v),
      removeItem: (k) => void items.delete(k),
    };
  };

  it("starts from INITIAL_RANK and persists { version: 1, order }", () => {
    const storage = memory();
    const state = createMockJiraState({ storage });
    expect(state.getOrder()).toEqual(INITIAL_RANK);
    const reversed = [...INITIAL_RANK].reverse();
    state.setOrder(reversed);
    expect(JSON.parse(storage.items.get(MOCK_JIRA_STORAGE_KEY) ?? "")).toEqual({
      version: 1,
      order: reversed,
    });
    expect(createMockJiraState({ storage }).getOrder()).toEqual(reversed);
    state.reset();
    expect(state.getOrder()).toEqual(INITIAL_RANK);
  });

  it("uses the namespaced key", () => {
    expect(MOCK_JIRA_STORAGE_KEY).toBe(
      "forge-offline:kvs:you-ranker:mock-jira"
    );
  });

  it.each([
    ["garbage", "not json"],
    ["a wrong version", JSON.stringify({ version: 2, order: INITIAL_RANK })],
    [
      "missing keys",
      JSON.stringify({ version: 1, order: INITIAL_RANK.slice(1) }),
    ],
    [
      "unknown keys",
      JSON.stringify({
        version: 1,
        order: [...INITIAL_RANK.slice(1), "ZZ-1"],
      }),
    ],
    [
      "duplicates",
      JSON.stringify({
        version: 1,
        order: [...INITIAL_RANK.slice(1), INITIAL_RANK[2]],
      }),
    ],
    ["null", "null"],
  ])("falls back to INITIAL_RANK for %s", (_name, raw) => {
    const storage = memory();
    storage.items.set(MOCK_JIRA_STORAGE_KEY, raw);
    expect(createMockJiraState({ storage }).getOrder()).toEqual(INITIAL_RANK);
  });

  it("survives a storage that throws, keeping the order in memory", () => {
    const throwing: MockJiraStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    const state = createMockJiraState({ storage: throwing });
    expect(state.getOrder()).toEqual(INITIAL_RANK);
    const reversed = [...INITIAL_RANK].reverse();
    state.setOrder(reversed);
    expect(state.getOrder()).toEqual(reversed);
    state.reset();
    expect(state.getOrder()).toEqual(INITIAL_RANK);
  });

  it("falls back to memory when localStorage itself is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);
    try {
      const state = createMockJiraState();
      state.setOrder([...INITIAL_RANK].reverse());
      expect(state.getOrder()[0]).toBe(INITIAL_RANK.at(-1));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
