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

const rankError = (status: number, errorMessages: string[] = []) =>
  new JiraApiError(
    `HTTP ${status}`,
    status,
    "/rest/agile/1.0/issue/rank",
    errorMessages
  );

const pathError = (
  status: number,
  path: string,
  errorMessages: string[] = []
) => new JiraApiError(`HTTP ${status}`, status, path, errorMessages);

/** The rank permission line, shared by the rank 401s and 403s. */
const RANK_NEED =
  "You need the Schedule issues permission (Jira's rank permission) in the projects of the issues being ranked.";

const RANK_DETAIL = "Jira answered HTTP 403 for /rest/agile/1.0/issue/rank.";

/** The line a 401 leads with: the app's own access, not the user's. */
const APP_ACCESS_LEAD =
  "Jira refused the app's own access to this call, not your Jira permissions.";

/** The fix a 401 names for a missing scope on the installed app. */
const APP_ACCESS_FIX =
  /installed app may lack the scope.*forge deploy.*forge install --upgrade/;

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

  it("explains a search 403 as Browse projects", () => {
    // A 403 is genuinely the signed-in user's permission, so it still leads
    // with what the call needed.
    expect(describeRunError(jiraError(403, ["Forbidden"]))).toEqual({
      title: "Jira refused access",
      messages: [
        "You need the Browse projects permission on the issues these calls cover.",
        "Jira answered HTTP 403 for /rest/api/3/search/jql.",
        "Jira said: Forbidden",
      ],
    });
  });

  it("leads a search 401 with the app's own access, not Browse projects", () => {
    const messages = describeRunError(jiraError(401, ["Forbidden"]))?.messages;
    expect(describeRunError(jiraError(401, ["Forbidden"]))).toEqual({
      title: "Jira refused access",
      messages: [
        APP_ACCESS_LEAD,
        "Jira answered HTTP 401 for /rest/api/3/search/jql.",
        "Jira said: Forbidden",
        expect.stringMatching(APP_ACCESS_FIX),
        // The permission need survives only as a fallback, after the fix.
        expect.stringMatching(
          /^If the app's scope is already granted.*Browse projects/
        ),
      ],
    });
    expect(messages?.[0]).not.toMatch(/Browse projects/);
  });

  it("names the scope and step that fix an app-level 401", () => {
    // Forge refuses with `{ code, message }` when the app's token lacks the
    // scope an endpoint needs: that message has to survive, and the fix has
    // to be named, or the popup is a dead end.
    const messages = describeRunError(
      jiraError(401, ["Unauthorized; scope does not match"])
    )?.messages;
    expect(messages).toEqual(
      expect.arrayContaining([
        "Jira said: Unauthorized; scope does not match",
        expect.stringContaining("forge install --upgrade"),
      ])
    );
    expect(messages?.join(" ")).not.toMatch(/^Something went wrong/);
  });

  it("keeps Jira's own wording alongside the guidance", () => {
    const messages = describeRunError(
      jiraError(403, [], { jql: "You do not have permission to view it" })
    )?.messages;
    expect(messages).toContain(
      "Jira said: You do not have permission to view it"
    );
  });

  it("explains a rank refusal as the rank permission", () => {
    expect(describeRunError(rankError(403, ["Forbidden"]))).toEqual({
      title: "Jira refused to rank the issues",
      messages: [RANK_NEED, RANK_DETAIL, "Jira said: Forbidden"],
    });
  });

  it("explains the metadata calls as Administer Jira", () => {
    for (const path of ["/rest/api/3/status", "/rest/api/3/issueLinkType"]) {
      expect(describeRunError(pathError(403, path))).toEqual({
        title: "Jira refused access",
        messages: [
          expect.stringMatching(/Administer Jira.*manage:jira-configuration/),
          `Jira answered HTTP 403 for ${path}.`,
        ],
      });
    }
  });

  it.each([
    ["/rest/agile/1.0/board/1/configuration", /see this board\./],
    ["/rest/agile/1.0/board/1/sprint", /see this board and its sprints/],
  ])("explains a %s refusal as board access", (path, need) => {
    expect(describeRunError(pathError(403, path))?.messages[0]).toMatch(need);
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
  it("explains the rank permission for a 403", () => {
    expect(describeApplyError(rankError(403, ["Forbidden"]))).toEqual({
      title: "Jira refused to rank the issues",
      messages: [RANK_NEED, RANK_DETAIL, "Jira said: Forbidden"],
    });
  });

  it("leads a rank 401 with app access, not the rank permission", () => {
    // The live failure this mapping exists for: Jira refuses the rank call
    // with a 401. That is the app's missing scope, so the rank permission is
    // only a fallback — leading with it sent people to project permissions.
    const described = describeApplyError(rankError(401));
    expect(described).toEqual({
      title: "Jira refused to rank the issues",
      messages: [
        APP_ACCESS_LEAD,
        "Jira answered HTTP 401 for /rest/agile/1.0/issue/rank.",
        expect.stringMatching(APP_ACCESS_FIX),
        expect.stringMatching(
          /^If the app's scope is already granted.*Schedule issues permission/
        ),
      ],
    });
    expect(described?.messages[0]).not.toMatch(/Schedule issues permission/);
  });

  it("recognises the permission by Jira's own message", () => {
    expect(
      describeApplyError(
        rankError(400, ["You do not have the Schedule issues permission."])
      )
    ).toEqual({
      title: "Jira refused to rank the issues",
      messages: [
        RANK_NEED,
        "Jira answered HTTP 400 for /rest/agile/1.0/issue/rank.",
        "Jira said: You do not have the Schedule issues permission.",
      ],
    });
  });

  it("shows Jira's message for another rank 400", () => {
    expect(describeApplyError(rankError(400, ["Bad anchor"]))).toEqual({
      title: "Jira couldn't rank the issues",
      messages: ["Bad anchor"],
    });
  });

  it("does not call a search 400 a rank failure", () => {
    expect(describeApplyError(jiraError(400, ["Bad JQL"]))).toEqual({
      title: "Jira couldn't run the query",
      messages: ["Bad JQL"],
    });
  });

  it("reuses the run mapping otherwise", () => {
    expect(describeApplyError(rankError(503))).toEqual(
      describeRunError(rankError(503))
    );
  });

  it("does not explain a search 403 as the rank permission", () => {
    // The flow also searches (stale check, verify): a 403 there is a
    // Browse-projects problem, not a Schedule-issues one.
    const search403 = jiraError(403, ["Forbidden"]);
    expect(describeApplyError(search403)).toEqual(describeRunError(search403));
    expect(describeApplyError(search403)).toMatchObject({
      title: "Jira refused access",
    });
    expect(describeApplyError(search403)?.messages[0]).toMatch(
      /Browse projects/
    );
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
