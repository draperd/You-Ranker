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
  categoryChanged: string | null
) => ({
  id: String(10000 + n),
  key: `YR-${n}`,
  fields: {
    summary: `Issue ${n}`,
    status: STATUSES[statusIndex],
    priority: { id: "2", name: "Medium" },
    issuelinks: [],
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
  await screen.findByRole("heading", { name: "You Ranker" });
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

describe("App", () => {
  it("enables theming and shows the heading", async () => {
    const { client } = await renderApp();
    expect(client.view.theme.enable).toHaveBeenCalled();
    expect(client.view.getContext).toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "You Ranker" })).toBeVisible();
  });

  it("covers all projects on the global page and shows the empty state", async () => {
    await renderApp();
    expect(screen.getByText("All projects")).toBeVisible();
    expect(screen.getByText("Pick a preset and press Run")).toBeVisible();
    await presetLoaded("My open sprints");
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
    fireEvent.change(start, { target: { value: "customfield_10015" } });
    fireEvent.blur(start);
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
  ])("labels %j as %s", (extension, label) => {
    expect(scopeLabel(contextWith(extension))).toBe(label);
  });
});
