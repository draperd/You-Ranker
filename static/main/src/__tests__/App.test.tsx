import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { scopeLabel } from "../App";
import { ForgeClientProvider, type FullContext } from "../forge";
import RenderView from "../RenderView";
import {
  createFakeForgeClient,
  type FakeForgeClient,
  type FakeForgeClientOptions,
} from "../test-support/fakeForgeClient";
import type { RawIssueLink } from "../jira";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const STATUSES = [
  { id: "1", name: "To Do", statusCategory: { key: "new" } },
  { id: "5", name: "Done", statusCategory: { key: "done" } },
];

const rawIssue = (
  n: number,
  statusIndex: number,
  categoryChanged: string | null,
  links: RawIssueLink[] = []
) => ({
  id: String(10000 + n),
  key: `YR-${n}`,
  fields: {
    summary: `Issue ${n}`,
    status: STATUSES[statusIndex],
    priority: { id: "2", name: "Medium" },
    issuelinks: links,
    issuetype: { name: "Story", subtask: false },
    created: "2026-01-01T10:00:00.000+0000",
    updated: "2026-01-20T10:00:00.000+0000",
    statuscategorychangedate: categoryChanged,
  },
});

type Searches = { jql: string; fields?: string[] }[];

/** A tiny Jira: two issues, To Do ranked above Done; YR-2 needs its changelog. */
function jiraRoutes(
  searches: Searches,
  searchReply: () => Response = () =>
    json({
      issues: [
        rawIssue(1, 0, "2026-01-10T10:00:00.000+0000"),
        rawIssue(2, 1, null),
      ],
      isLast: true,
    })
) {
  return (path: string, init?: RequestInit): Response => {
    const method = init?.method ?? "GET";
    if (path === "/rest/api/3/status") return json(STATUSES);
    if (path.startsWith("/rest/api/3/priority/search")) {
      return json({
        values: [{ id: "2", name: "Medium" }],
        startAt: 0,
        maxResults: 50,
        total: 1,
        isLast: true,
      });
    }
    if (path === "/rest/api/3/issueLinkType") {
      return json({
        issueLinkTypes: [
          {
            id: "1",
            name: "Blocks",
            inward: "is blocked by",
            outward: "blocks",
          },
        ],
      });
    }
    if (path === "/rest/api/3/field") {
      return json([
        {
          id: "customfield_10015",
          key: "customfield_10015",
          name: "Target start",
          custom: true,
          schema: {
            type: "date",
            custom:
              "com.atlassian.jira.plugin.system.customfieldtypes:datepicker",
            customId: 10015,
          },
        },
        {
          id: "duedate",
          name: "Due date",
          custom: false,
          schema: { type: "date", system: "duedate" },
        },
      ]);
    }
    if (path === "/rest/api/3/search/jql" && method === "POST") {
      searches.push(JSON.parse(String(init?.body)) as Searches[number]);
      return searchReply();
    }
    if (path === "/rest/api/3/changelog/bulkfetch" && method === "POST") {
      return json({ issueChangeLogs: [] });
    }
    return json({ errorMessages: ["Not found"] }, 404);
  };
}

async function renderApp(options?: FakeForgeClientOptions | FakeForgeClient) {
  const fake =
    options && "client" in options ? options : createFakeForgeClient(options);
  const view = render(
    <ForgeClientProvider client={fake.client}>
      <RenderView />
    </ForgeClientProvider>
  );
  await screen.findByTestId("you-ranker-app");
  return { ...fake, view };
}

const runButton = () => screen.getByRole("button", { name: "Run" });

async function presetLoaded(name: string) {
  await waitFor(() =>
    expect(screen.getByTestId("preset-select--control")).toHaveTextContent(name)
  );
  expect(runButton()).toBeEnabled();
}

const contextWith = (extension: Record<string, unknown>) =>
  ({ extension }) as unknown as FullContext;

/** The board endpoints the backlog action reads (Y08). */
function boardJira(
  searches: Searches,
  {
    configuration = () =>
      json({
        id: 1,
        name: "YR board",
        type: "scrum",
        filter: { id: "10001", name: "YR issues" },
      }),
    sprints = () =>
      json({
        values: [{ id: 7, name: "Sprint 7" }],
        startAt: 0,
        maxResults: 50,
        total: 1,
        isLast: true,
      }),
  }: { configuration?: () => Response; sprints?: () => Response } = {}
) {
  const base = jiraRoutes(searches);
  return (path: string, init?: RequestInit): Response => {
    if (path === "/rest/agile/1.0/board/1/configuration") {
      return configuration();
    }
    if (path.startsWith("/rest/agile/1.0/board/1/sprint")) return sprints();
    return base(path, init);
  };
}

// The documented action contexts: ids arrive as strings.
const SPRINT_ACTION_CONTEXT = {
  type: "jira:sprintAction",
  project: { key: "YR", id: "10000", type: "software" },
  board: { id: "1", type: "scrum" },
  sprint: { id: "7", state: "active" },
};

const BACKLOG_ACTION_CONTEXT = {
  type: "jira:backlogAction",
  project: { key: "YR", id: "10000", type: "software" },
  board: { id: "1", type: "scrum" },
};

describe("App", () => {
  it("enables theming and renders the app without a duplicate title", async () => {
    const { client } = await renderApp();
    expect(client.view.theme.enable).toHaveBeenCalled();
    expect(client.view.getContext).toHaveBeenCalled();
    expect(screen.getByTestId("you-ranker-app")).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "You Ranker" })
    ).not.toBeInTheDocument();
  });

  it("opens and closes the in-app help", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    const dialog = await screen.findByTestId("help-dialog");
    expect(
      within(dialog).getByRole("heading", { name: "What it does" })
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("help-dialog")).not.toBeInTheDocument();
  });

  it("covers all projects on the global page and shows the empty state", async () => {
    await renderApp();
    expect(screen.getByText("All projects")).toBeVisible();
    expect(screen.getByText("Pick a preset and press Run")).toBeVisible();
    await presetLoaded("My open sprints");
    // Close is the action modals' own: a page has Jira's own chrome.
    expect(screen.queryByTestId("close-button")).not.toBeInTheDocument();
  });

  it("names the project on the project page, with its sprint preset", async () => {
    await renderApp({
      extension: {
        type: "jira:projectPage",
        project: { key: "YR", id: "10000" },
      },
    });
    expect(screen.getByText("Project YR")).toBeVisible();
    expect(screen.queryByText("All projects")).not.toBeInTheDocument();
    await presetLoaded("Current sprint (YR)");
    expect(screen.queryByTestId("close-button")).not.toBeInTheDocument();
  });

  it("falls back to all projects when the project page has no key", async () => {
    await renderApp({ extension: { type: "jira:projectPage" } });
    expect(screen.getByText("All projects")).toBeVisible();
  });

  it("doesn't call Jira until Run, and never ranks anything", async () => {
    const searches: Searches = [];
    const { client } = await renderApp({ requestJira: jiraRoutes(searches) });
    await presetLoaded("My open sprints");
    expect(client.requestJira).not.toHaveBeenCalled();

    fireEvent.click(runButton());
    expect(screen.getByTestId("preview-summary")).toHaveTextContent(
      "Loading Jira metadata…"
    );
    expect(
      await screen.findByText("2 issues · 1 to move · 1 rank calls")
    ).toBeVisible();
    expect(searches).toEqual([
      expect.objectContaining({
        jql: "sprint in openSprints() AND issuetype not in subTaskIssueTypes() ORDER BY Rank ASC",
      }),
    ]);
    const paths = vi
      .mocked(client.requestJira)
      .mock.calls.map(([path]) => path);
    expect(paths).toContain("/rest/api/3/changelog/bulkfetch");
    expect(paths).not.toContain("/rest/agile/1.0/issue/rank");
    expect(
      screen.queryByText("Pick a preset and press Run")
    ).not.toBeInTheDocument();
    // The preview also carries the Before/After diff (no warnings here:
    // the fixture's issues have no links).
    expect(
      within(screen.getByRole("list", { name: "After" })).getAllByRole(
        "listitem"
      )
    ).toHaveLength(2);
    expect(screen.queryByTestId("warnings-panel")).not.toBeInTheDocument();
  });

  it("shows the order diff and the warnings after a run", async () => {
    const searches: Searches = [];
    // YR-2 (Done) is blocked by YR-1 (To Do): an inversion pullBlockerUp
    // won't resolve (it never pulls into Done), so it reaches the preview.
    const blockedByYR1: RawIssueLink[] = [
      {
        id: "1",
        type: {
          id: "1",
          name: "Blocks",
          inward: "is blocked by",
          outward: "blocks",
        },
        inwardIssue: { key: "YR-1", fields: { status: STATUSES[0] } },
      },
    ];
    await renderApp({
      requestJira: jiraRoutes(searches, () =>
        json({
          issues: [
            rawIssue(1, 0, "2026-01-10T10:00:00.000+0000"),
            rawIssue(2, 1, null, blockedByYR1),
          ],
          isLast: true,
        })
      ),
    });
    await presetLoaded("My open sprints");
    fireEvent.click(runButton());
    expect(
      await screen.findByText("2 issues · 1 to move · 1 rank calls")
    ).toBeVisible();

    // The Before | After diff: the current order next to the target order.
    const keysOf = (list: HTMLElement) =>
      within(list)
        .getAllByRole("listitem")
        .map((row) => within(row).getByTestId("issue-key").textContent);
    expect(keysOf(screen.getByRole("list", { name: "Before" }))).toEqual([
      "YR-1",
      "YR-2",
    ]);
    expect(keysOf(screen.getByRole("list", { name: "After" }))).toEqual([
      "YR-2",
      "YR-1",
    ]);
    // The moved issue (YR-2, up one place) carries its badge; YR-1 doesn't.
    const afterList = screen.getByRole("list", { name: "After" });
    expect(within(afterList).getByTestId("row-YR-2")).toHaveTextContent("↑1");
    expect(within(afterList).getByTestId("row-YR-1")).not.toHaveTextContent(
      "↑"
    );
    expect(screen.getAllByTestId("move-badge")).toHaveLength(1);
    // The fake context has no siteUrl: the keys are plain text, not links.
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    // The warnings panel: total and per-kind counts, the inversion's text.
    expect(screen.getByRole("button", { name: "Warnings (1)" })).toBeVisible();
    expect(screen.getByTestId("warnings-counts")).toHaveTextContent(
      "Inversions 1"
    );
    expect(
      screen.getByText("YR-2 is Done but blocked by YR-1 (To Do)")
    ).toBeVisible();

    // "Show moved only" filters both lists down to the moved row.
    fireEvent.click(screen.getByRole("checkbox", { name: "Show moved only" }));
    expect(
      within(screen.getByRole("list", { name: "Before" })).getAllByRole(
        "listitem"
      )
    ).toHaveLength(1);
  });

  it("runs with the settings saved in the Settings panel", async () => {
    const searches: Searches = [];
    const fake = createFakeForgeClient({ requestJira: jiraRoutes(searches) });
    const { client } = await renderApp(fake);
    await presetLoaded("My open sprints");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    });
    expect(client.requestJira).toHaveBeenCalledWith(
      "/rest/api/3/issueLinkType",
      expect.anything()
    );
    const start = screen.getByLabelText("Start date field");
    fireEvent.focus(start);
    fireEvent.keyDown(start, { key: "ArrowDown" });
    fireEvent.click(
      await screen.findByRole("option", {
        name: "Target start (customfield_10015)",
      })
    );
    await waitFor(() =>
      expect(fake.userDocument).toMatchObject({
        settings: { todoStartDateField: "customfield_10015" },
      })
    );

    fireEvent.click(runButton());
    expect(
      await screen.findByText("2 issues · 1 to move · 1 rank calls")
    ).toBeVisible();
    const fieldsOf = (index: number) => searches[index]?.fields;
    expect(fieldsOf(0)).toContain("customfield_10015");

    const order = screen.getByLabelText("To Do order");
    fireEvent.focus(order);
    fireEvent.keyDown(order, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: "Created" }));
    await waitFor(() =>
      expect(
        screen.queryByLabelText("Start date field")
      ).not.toBeInTheDocument()
    );
    expect(fake.userDocument).toMatchObject({
      settings: {
        todoStrategy: "created",
        todoStartDateField: "customfield_10015",
      },
    });

    fireEvent.click(runButton());
    await waitFor(() => expect(searches).toHaveLength(2));
    expect(fieldsOf(1)).not.toContain("customfield_10015");
    expect(
      await screen.findByText("2 issues · 1 to move · 1 rank calls")
    ).toBeVisible();
  });

  it("says when the issues are already in order", async () => {
    const searches: Searches = [];
    await renderApp({
      requestJira: jiraRoutes(searches, () =>
        json({
          issues: [rawIssue(2, 1, "2026-01-05T10:00:00.000+0000")],
          isLast: true,
        })
      ),
    });
    await presetLoaded("My open sprints");
    fireEvent.click(runButton());
    expect(await screen.findByText("✓ Already in order")).toBeVisible();
  });

  it("runs the last-used preset", async () => {
    const first = await renderApp();
    await presetLoaded("My open sprints");
    const doc = first.userDocument as {
      presets: { id: string; name: string }[];
      lastUsedId: string | null;
    };
    first.view.unmount();
    const plan = doc.presets.find((p) => p.name.startsWith("Plan roadmap"));
    if (!plan) throw new Error("no Plan roadmap preset");

    await renderApp({
      userDocument: { ...doc, lastUsedId: plan.id },
      requestJira: jiraRoutes([]),
    });
    await presetLoaded(plan.name);
  });

  it("shows Jira's message when the query fails", async () => {
    const searches: Searches = [];
    await renderApp({
      requestJira: jiraRoutes(searches, () =>
        json(
          { errorMessages: ["The value 'NOPE' does not exist."], errors: {} },
          400
        )
      ),
    });
    await presetLoaded("My open sprints");
    fireEvent.click(runButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-testid", "run-error");
    expect(
      within(alert).getByText("Jira couldn't run the query")
    ).toBeVisible();
    expect(
      within(alert).getByText("The value 'NOPE' does not exist.")
    ).toBeVisible();
  });

  it("offers a retry when the presets can't be loaded", async () => {
    const fake = createFakeForgeClient();
    vi.mocked(fake.client.invoke).mockRejectedValueOnce(
      new Error("resolver down")
    );
    await renderApp(fake);
    const alert = await screen.findByTestId("load-error");
    expect(alert).toHaveTextContent("Couldn't load your presets");
    expect(alert).toHaveTextContent("resolver down");

    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    });
    await presetLoaded("My open sprints");
  });

  it("shows a non-Error failure as text", async () => {
    const fake = createFakeForgeClient();
    vi.mocked(fake.client.invoke).mockRejectedValueOnce("offline");
    await renderApp(fake);
    expect(await screen.findByTestId("load-error")).toHaveTextContent(
      "offline"
    );
  });

  it("runs edited JQL with ORDER BY Rank ASC", async () => {
    const searches: Searches = [];
    await renderApp({ requestJira: jiraRoutes(searches) });
    await presetLoaded("My open sprints");

    fireEvent.change(screen.getByLabelText("JQL", { exact: true }), {
      target: { value: "project = YR" },
    });
    fireEvent.click(runButton());
    expect(
      await screen.findByText("2 issues · 1 to move · 1 rank calls")
    ).toBeVisible();
    expect(searches[0]?.jql).toBe("project = YR ORDER BY Rank ASC");
  });

  it("runs on Ctrl+Enter from the JQL textarea", async () => {
    const searches: Searches = [];
    await renderApp({ requestJira: jiraRoutes(searches) });
    await presetLoaded("My open sprints");

    fireEvent.change(screen.getByLabelText("JQL", { exact: true }), {
      target: { value: "project = YR" },
    });
    fireEvent.keyDown(screen.getByLabelText("JQL", { exact: true }), {
      key: "Enter",
      ctrlKey: true,
    });
    expect(
      await screen.findByText("2 issues · 1 to move · 1 rank calls")
    ).toBeVisible();
    expect(searches[0]?.jql).toBe("project = YR ORDER BY Rank ASC");
  });

  it("opens the sprint action on the sprint it was invoked on", async () => {
    const searches: Searches = [];
    const fake = createFakeForgeClient({
      extension: SPRINT_ACTION_CONTEXT,
      requestJira: boardJira(searches),
    });
    const { client } = await renderApp(fake);
    expect(screen.getByText("Sprint")).toBeVisible();
    await presetLoaded("This sprint");
    expect(screen.getByLabelText("JQL", { exact: true })).toHaveValue(
      "sprint = 7 AND issuetype not in subTaskIssueTypes()"
    );
    // The sprint action's preset comes from the context: no Jira call until
    // Run, and no board endpoint either.
    expect(client.requestJira).not.toHaveBeenCalled();

    fireEvent.click(runButton());
    expect(
      await screen.findByText("2 issues · 1 to move · 1 rank calls")
    ).toBeVisible();
    expect(searches[0]?.jql).toBe(
      "sprint = 7 AND issuetype not in subTaskIssueTypes() ORDER BY Rank ASC"
    );
    // The action modals open with the diff filtered to the moved issues.
    expect(
      screen.getByRole("checkbox", { name: "Show moved only" })
    ).toBeChecked();
    expect(
      within(screen.getByRole("list", { name: "Before" })).getAllByRole(
        "listitem"
      )
    ).toHaveLength(1);
  });

  it("opens the backlog action on the board's filter", async () => {
    const searches: Searches = [];
    const fake = createFakeForgeClient({
      extension: BACKLOG_ACTION_CONTEXT,
      requestJira: boardJira(searches),
    });
    const { client } = await renderApp(fake);
    expect(screen.getByText("Board backlog")).toBeVisible();
    await presetLoaded("Whole backlog");
    expect(screen.getByLabelText("JQL", { exact: true })).toHaveValue(
      "filter = 10001 AND (sprint in openSprints() OR sprint is EMPTY) AND statusCategory != Done AND issuetype not in subTaskIssueTypes()"
    );
    expect(
      screen.queryByTestId("context-preset-notice")
    ).not.toBeInTheDocument();
    // requestJira takes a path or a { path, contextAri } target.
    const paths = vi
      .mocked(client.requestJira)
      .mock.calls.map(([target]) =>
        typeof target === "string" ? target : target.path
      );
    expect(paths).toContain("/rest/agile/1.0/board/1/configuration");
    expect(
      paths.some((path) => path.startsWith("/rest/agile/1.0/board/1/sprint"))
    ).toBe(true);
  });

  it.each([
    [
      "the board configuration is denied",
      () => json({ errorMessages: ["No permission"] }, 403),
    ],
    [
      "the board has no saved filter",
      () =>
        json({
          id: 2,
          name: "OPS simple board",
          type: "simple",
          filter: null,
        }),
    ],
  ])(
    "falls back to the project when %s",
    async (_name, configuration: () => Response) => {
      const fake = createFakeForgeClient({
        extension: BACKLOG_ACTION_CONTEXT,
        requestJira: boardJira([], { configuration }),
      });
      await renderApp(fake);
      await presetLoaded("Whole backlog");
      expect(screen.getByLabelText("JQL", { exact: true })).toHaveValue(
        "project = YR AND (sprint in openSprints() OR sprint is EMPTY) AND statusCategory != Done AND issuetype not in subTaskIssueTypes()"
      );
      expect(screen.getByTestId("context-preset-notice")).toHaveTextContent(
        "Board filter unavailable — ranking by project instead"
      );
    }
  );

  it("closes the action modal, and says so when Jira won't", async () => {
    const fake = createFakeForgeClient({
      extension: SPRINT_ACTION_CONTEXT,
      requestJira: boardJira([]),
    });
    await renderApp(fake);
    fireEvent.click(screen.getByTestId("close-button"));
    await waitFor(() =>
      expect(fake.client.view.close).toHaveBeenCalledTimes(1)
    );
    expect(screen.queryByTestId("close-error")).not.toBeInTheDocument();

    vi.mocked(fake.client.view.close).mockRejectedValueOnce(
      new Error("The view is not closable.")
    );
    fireEvent.click(screen.getByTestId("close-button"));
    expect(await screen.findByTestId("close-error")).toHaveTextContent(
      "Couldn't close the dialog: The view is not closable."
    );
    expect(fake.client.showFlag).toHaveBeenCalledWith(
      expect.objectContaining({ id: "you-ranker-close-failed", type: "error" })
    );
  });
});

describe("scopeLabel", () => {
  it.each([
    [{ type: "jira:globalPage" }, "All projects"],
    [{ type: "jira:projectPage", project: { key: "YR" } }, "Project YR"],
    [{ type: "jira:projectPage", project: { key: "" } }, "All projects"],
    [{ type: "jira:projectPage", project: { key: 42 } }, "All projects"],
    [{ type: "jira:projectPage", project: null }, "All projects"],
    [{ type: "jira:projectPage", project: {} }, "All projects"],
    [{ type: "jira:globalPage", project: { key: "YR" } }, "All projects"],
    [{ type: "jira:backlogAction", board: { id: "1" } }, "Board backlog"],
    [{ type: "jira:sprintAction", sprint: { id: "7" } }, "Sprint"],
  ])("labels %j as %s", (extension, label) => {
    expect(scopeLabel(contextWith(extension))).toBe(label);
  });
});
