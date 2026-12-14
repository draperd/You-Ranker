import { render, screen } from "@testing-library/react";
import { scopeLabel } from "../App";
import { ForgeClientProvider, type FullContext } from "../forge";
import RenderView from "../RenderView";
import {
  createFakeForgeClient,
  type FakeForgeClientOptions,
} from "../test-support/fakeForgeClient";

async function renderApp(options?: FakeForgeClientOptions) {
  const fake = createFakeForgeClient(options);
  render(
    <ForgeClientProvider client={fake.client}>
      <RenderView />
    </ForgeClientProvider>
  );
  await screen.findByRole("heading", { name: "You Ranker" });
  return fake;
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
  });

  it("names the project on the project page", async () => {
    await renderApp({
      extension: {
        type: "jira:projectPage",
        project: { key: "YR", id: "10000" },
      },
    });
    expect(screen.getByText("Project YR")).toBeVisible();
    expect(screen.queryByText("All projects")).not.toBeInTheDocument();
  });

  it("falls back to all projects when the project page has no key", async () => {
    await renderApp({ extension: { type: "jira:projectPage" } });
    expect(screen.getByText("All projects")).toBeVisible();
  });

  it("calls neither a resolver nor Jira", async () => {
    const { client } = await renderApp();
    expect(client.invoke).not.toHaveBeenCalled();
    expect(client.requestJira).not.toHaveBeenCalled();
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
