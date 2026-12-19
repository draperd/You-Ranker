import {
  ACTIVE_SPRINTS_FALLBACK_NOTICE,
  BOARD_FILTER_FALLBACK_NOTICE,
  backlogActionPresets,
  sprintActionPreset,
  type BoardApi,
} from "../contextPresets";
import type { FullContext } from "../../forge";
import { NoBoardFilterError, type BoardConfiguration } from "../../jira";

// The context-driven presets for the backlog and sprint action modules
// (Y08): pure logic, the Jira calls faked per test.

const contextWith = (extension: Record<string, unknown>) =>
  ({ extension }) as unknown as FullContext;

const SPRINT_CTX = contextWith({
  type: "jira:sprintAction",
  // The documented context types deliver ids as strings, and so do the
  // offline URL overrides.
  sprint: { id: "7", state: "active" },
  board: { id: "1", type: "scrum" },
});

const BACKLOG_CTX = contextWith({
  type: "jira:backlogAction",
  board: { id: "1", type: "scrum" },
  project: { key: "YR", id: "10000" },
});

type FakeBoardApiOptions = {
  configuration?: BoardConfiguration;
  sprints?: { id: number; name?: string }[];
  configurationError?: unknown;
  sprintsError?: unknown;
};

/** A BoardApi answering canned data, recording the calls. */
function fakeBoardApi({
  configuration = { id: 1, name: "Board", type: "scrum", filterId: "10001" },
  sprints = [{ id: 7, name: "Sprint 7" }],
  configurationError,
  sprintsError,
}: FakeBoardApiOptions = {}): BoardApi & {
  configurationCalls: (number | string)[];
  sprintsCalls: (number | string)[];
} {
  const configurationCalls: (number | string)[] = [];
  const sprintsCalls: (number | string)[] = [];
  return {
    configurationCalls,
    sprintsCalls,
    async getBoardConfiguration(boardId) {
      configurationCalls.push(boardId);
      if (configurationError) throw configurationError;
      return configuration;
    },
    async getActiveBoardSprints(boardId) {
      sprintsCalls.push(boardId);
      if (sprintsError) throw sprintsError;
      return sprints;
    },
  };
}

describe("sprintActionPreset", () => {
  it("ranks the sprint the menu was opened on", () => {
    expect(sprintActionPreset(SPRINT_CTX)).toEqual({
      id: "context:sprint",
      name: "This sprint",
      jql: "sprint = 7 AND issuetype not in subTaskIssueTypes()",
      createdAt: "",
      updatedAt: "",
    });
  });

  it("accepts a numeric sprint id and no sprint at all", () => {
    const numeric = sprintActionPreset(
      contextWith({ type: "jira:sprintAction", sprint: { id: 3 } })
    );
    expect(numeric?.jql).toBe(
      "sprint = 3 AND issuetype not in subTaskIssueTypes()"
    );
    expect(sprintActionPreset(contextWith({ type: "jira:sprintAction" }))).toBe(
      null
    );
    expect(
      sprintActionPreset(contextWith({ type: "jira:sprintAction", sprint: {} }))
    ).toBe(null);
    expect(
      sprintActionPreset(
        contextWith({ type: "jira:sprintAction", sprint: { id: "" } })
      )
    ).toBe(null);
  });
});

describe("backlogActionPresets", () => {
  it("builds both presets from the board's filter and active sprint", async () => {
    const jira = fakeBoardApi();
    const result = await backlogActionPresets(BACKLOG_CTX, jira);
    expect(jira.configurationCalls).toEqual(["1"]);
    expect(jira.sprintsCalls).toEqual(["1"]);
    expect(result.notice).toBe(null);
    expect(result.presets).toHaveLength(2);
    // "Whole backlog" first: it's the default selection.
    expect(result.presets[0]).toMatchObject({
      id: "context:backlog",
      name: "Whole backlog",
      jql: "filter = 10001 AND (sprint in openSprints() OR sprint is EMPTY) AND statusCategory != Done AND issuetype not in subTaskIssueTypes()",
    });
    expect(result.presets[1]).toMatchObject({
      id: "context:sprint",
      name: "This sprint",
      jql: "sprint = 7 AND issuetype not in subTaskIssueTypes()",
    });
  });

  it("omits This sprint when the board has no active sprint", async () => {
    const result = await backlogActionPresets(
      BACKLOG_CTX,
      fakeBoardApi({ sprints: [] })
    );
    expect(result.presets.map((p) => p.name)).toEqual(["Whole backlog"]);
    expect(result.notice).toBe(null);
  });

  it("falls back to the project when the board configuration fails", async () => {
    const result = await backlogActionPresets(
      BACKLOG_CTX,
      fakeBoardApi({ configurationError: new Error("403") })
    );
    expect(result.presets[0]?.jql).toBe(
      "project = YR AND (sprint in openSprints() OR sprint is EMPTY) AND statusCategory != Done AND issuetype not in subTaskIssueTypes()"
    );
    expect(result.notice).toBe(BOARD_FILTER_FALLBACK_NOTICE);
    // The sprint preset still comes from the sprints call.
    expect(result.presets[1]?.jql).toBe(
      "sprint = 7 AND issuetype not in subTaskIssueTypes()"
    );
  });

  it("falls back on a board with no filter, and on a 404-shaped error", async () => {
    for (const configurationError of [
      new NoBoardFilterError(1),
      Object.assign(new Error("not found"), { status: 404 }),
    ]) {
      const result = await backlogActionPresets(
        BACKLOG_CTX,
        fakeBoardApi({ configurationError })
      );
      expect(result.presets[0]?.jql).toContain("project = YR AND");
      expect(result.notice).toBe(BOARD_FILTER_FALLBACK_NOTICE);
    }
  });

  it("falls back to the project's open sprints when the sprints call fails", async () => {
    const result = await backlogActionPresets(
      BACKLOG_CTX,
      fakeBoardApi({ sprintsError: new Error("scope missing") })
    );
    expect(result.presets.map((p) => p.name)).toEqual([
      "Whole backlog",
      "This sprint",
    ]);
    expect(result.presets[1]?.jql).toBe(
      "project = YR AND sprint in openSprints() AND issuetype not in subTaskIssueTypes()"
    );
    expect(result.notice).toBe(ACTIVE_SPRINTS_FALLBACK_NOTICE);
  });

  it("joins both notices when both calls fail", async () => {
    const result = await backlogActionPresets(
      BACKLOG_CTX,
      fakeBoardApi({
        configurationError: new Error("403"),
        sprintsError: new Error("403"),
      })
    );
    expect(result.notice).toBe(
      `${BOARD_FILTER_FALLBACK_NOTICE} ${ACTIVE_SPRINTS_FALLBACK_NOTICE}`
    );
  });

  it("omits a preset it can't build a fallback for", async () => {
    // No project key in the context: nothing to fall back to.
    const bare = contextWith({
      type: "jira:backlogAction",
      board: { id: "1" },
    });
    const result = await backlogActionPresets(
      bare,
      fakeBoardApi({
        configurationError: new Error("403"),
        sprintsError: new Error("403"),
      })
    );
    expect(result.presets).toEqual([]);
    expect(result.notice).toBe(null);
  });
});
