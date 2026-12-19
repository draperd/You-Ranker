import { JiraApiError } from "../../jira";
import {
  RankerError,
  describeApplyError,
  describeRunError,
  isAbortError,
} from "../errors";

const jiraError = (
  status: number,
  errorMessages: string[] = [],
  errors: Record<string, string> = {}
) =>
  new JiraApiError(
    `HTTP ${status}`,
    status,
    "/rest/api/3/search/jql",
    errorMessages,
    errors
  );

describe("describeRunError", () => {
  it("shows Jira's own messages for a 400", () => {
    expect(
      describeRunError(
        jiraError(400, ["Field 'foo' does not exist."], { jql: "Bad JQL" })
      )
    ).toEqual({
      title: "Jira couldn't run the query",
      messages: ["Field 'foo' does not exist.", "Bad JQL"],
    });
  });

  it("falls back to the error message for a 400 with no body", () => {
    expect(describeRunError(jiraError(400))).toEqual({
      title: "Jira couldn't run the query",
      messages: ["HTTP 400"],
    });
  });

  it.each([401, 403])("explains the permissions for a %i", (status) => {
    expect(describeRunError(jiraError(status))).toEqual({
      title: "Jira refused access",
      messages: [expect.stringMatching(/Browse projects.*Schedule issues/)],
    });
  });

  it.each([404, 500, 503])("says Jira is unavailable for a %i", (status) => {
    expect(describeRunError(jiraError(status))).toEqual({
      title: "Jira is unavailable",
      messages: [
        `Jira answered HTTP ${status} for /rest/api/3/search/jql. Try again in a moment.`,
      ],
    });
  });

  it("passes any other Jira status through", () => {
    expect(describeRunError(jiraError(409, ["Conflict"]))).toEqual({
      title: "Jira returned an error",
      messages: ["HTTP 409"],
    });
  });

  it("explains a network failure", () => {
    expect(describeRunError(new TypeError("Failed to fetch"))).toEqual({
      title: "Couldn't reach Jira",
      messages: ["Check your network connection, then try again."],
    });
  });

  it("shows a RankerError's message", () => {
    expect(
      describeRunError(new RankerError("linkTypeMissing", "No Clones type."))
    ).toEqual({
      title: "Check the ranker settings",
      messages: ["No Clones type."],
    });
  });

  it("shows nothing for an aborted run", () => {
    expect(
      describeRunError(new DOMException("Aborted", "AbortError"))
    ).toBeNull();
  });

  it("shows anything else as it is", () => {
    expect(describeRunError(new Error("boom"))).toEqual({
      title: "Something went wrong",
      messages: ["boom"],
    });
    expect(describeRunError("weird")).toEqual({
      title: "Something went wrong",
      messages: ["weird"],
    });
  });
});

describe("isAbortError", () => {
  it("recognises anything named AbortError", () => {
    expect(isAbortError({ name: "AbortError" })).toBe(true);
    expect(isAbortError(new Error("x"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(isAbortError("AbortError")).toBe(false);
  });
});

describe("describeApplyError", () => {
  const rankError = (status: number, errorMessages: string[] = []) =>
    new JiraApiError(
      `HTTP ${status}`,
      status,
      "/rest/agile/1.0/issue/rank",
      errorMessages
    );

  it("explains the rank permission for a 403", () => {
    expect(describeApplyError(rankError(403, ["Forbidden"]))).toEqual({
      title: "Jira refused to rank the issues",
      messages: ["You need the Schedule issues permission in these projects."],
    });
  });

  it("recognises the permission by Jira's own message", () => {
    expect(
      describeApplyError(
        rankError(400, ["You do not have the Schedule issues permission."])
      )
    ).toEqual({
      title: "Jira refused to rank the issues",
      messages: ["You need the Schedule issues permission in these projects."],
    });
  });

  it("shows Jira's message for another rank 400", () => {
    expect(describeApplyError(rankError(400, ["Bad anchor"]))).toEqual({
      title: "Jira couldn't rank the issues",
      messages: ["Bad anchor"],
    });
  });

  it("reuses the run mapping otherwise", () => {
    expect(describeApplyError(jiraError(503))).toEqual(
      describeRunError(jiraError(503))
    );
  });

  it("does not explain a search 403 as the rank permission", () => {
    // The flow also searches (stale check, verify): a 403 there is a
    // Browse-projects problem, not a Schedule-issues one.
    const search403 = jiraError(403, ["Forbidden"]);
    expect(describeApplyError(search403)).toEqual(describeRunError(search403));
    expect(describeApplyError(search403)).toEqual({
      title: "Jira refused access",
      messages: [expect.stringMatching(/Browse projects/)],
    });
  });

  it("does not explain a permission-named message off the rank endpoint", () => {
    const searchNamed = jiraError(403, [
      "You do not have the Schedule issues permission.",
    ]);
    expect(describeApplyError(searchNamed)).toEqual(
      describeRunError(searchNamed)
    );
  });

  it("returns null for an abort", () => {
    expect(
      describeApplyError(new DOMException("Aborted", "AbortError"))
    ).toBeNull();
  });
});
