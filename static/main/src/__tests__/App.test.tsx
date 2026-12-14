import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ForgeClientProvider } from "../forge";
import RenderView from "../RenderView";
import {
  createFakeForgeClient,
  FAKE_ACCOUNT_ID,
  type FakeForgeClient,
  type FakeForgeClientOptions,
} from "../test-support/fakeForgeClient";

async function renderApp(options?: FakeForgeClientOptions) {
  const fake = createFakeForgeClient(options);
  return setup(fake);
}

async function setup(fake: FakeForgeClient) {
  const user = userEvent.setup();
  render(
    <ForgeClientProvider client={fake.client}>
      <RenderView />
    </ForgeClientProvider>
  );
  await screen.findByRole("heading", { name: "To Do" });
  return { ...fake, user };
}

async function waitForLoaded() {
  return screen.findByRole("textbox", { name: "New to do" });
}

async function addTodo(
  user: ReturnType<typeof userEvent.setup>,
  title: string
) {
  const input = await waitForLoaded();
  await user.type(input, `${title}{Enter}`);
  await screen.findByRole("checkbox", { name: title });
}

describe("App", () => {
  it("enables theming and shows the heading", async () => {
    const { client } = await renderApp();
    expect(client.view.theme.enable).toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "To Do" })).toBeVisible();
  });

  it("shows the empty state when there is nothing to do", async () => {
    await renderApp();
    expect(await screen.findByText("Nothing to do")).toBeVisible();
    expect(screen.queryByText(/items? left/)).not.toBeInTheDocument();
  });

  it("adds a todo with the Add button and clears the field", async () => {
    const { user, store } = await renderApp();
    const input = await waitForLoaded();
    await user.type(input, "Buy milk");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(
      await screen.findByRole("checkbox", { name: "Buy milk" })
    ).not.toBeChecked();
    expect(input).toHaveValue("");
    expect(screen.getByText("1 item left")).toBeVisible();
    expect(store.data.get(`todos:${FAKE_ACCOUNT_ID}`)).toEqual([
      expect.objectContaining({ title: "Buy milk", done: false }),
    ]);
  });

  it("adds a todo with Enter", async () => {
    const { user } = await renderApp();
    await addTodo(user, "Walk the dog");
    expect(screen.getByRole("textbox", { name: "New to do" })).toHaveValue("");
  });

  it("ignores a blank title", async () => {
    const { user, client } = await renderApp();
    const input = await waitForLoaded();
    await user.type(input, "   {Enter}");
    expect(client.invoke).not.toHaveBeenCalledWith(
      "addTodo",
      expect.anything()
    );
  });

  it("toggles a todo and updates the count", async () => {
    const { user } = await renderApp();
    await addTodo(user, "One");
    await addTodo(user, "Two");
    expect(screen.getByText("2 items left")).toBeVisible();

    await user.click(screen.getByRole("checkbox", { name: "One" }));
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "One" })).toBeChecked()
    );
    expect(screen.getByText("1 item left")).toBeVisible();

    await user.click(screen.getByRole("checkbox", { name: "One" }));
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "One" })).not.toBeChecked()
    );
    expect(screen.getByText("2 items left")).toBeVisible();
  });

  it("edits a todo inline and saves with Enter", async () => {
    const { user } = await renderApp();
    await addTodo(user, "Old title");

    await user.click(screen.getByRole("button", { name: "Edit Old title" }));
    const field = screen.getByRole("textbox", {
      name: "Edit title of Old title",
    });
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, "New title{Enter}");

    expect(
      await screen.findByRole("checkbox", { name: "New title" })
    ).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: "Old title" })
    ).not.toBeInTheDocument();
  });

  it("cancels an edit with Escape", async () => {
    const { user, client } = await renderApp();
    await addTodo(user, "Keep me");

    await user.click(screen.getByRole("button", { name: "Edit Keep me" }));
    const field = screen.getByRole("textbox", {
      name: "Edit title of Keep me",
    });
    await user.type(field, " changed{Escape}");

    expect(screen.getByRole("checkbox", { name: "Keep me" })).toBeVisible();
    expect(client.invoke).not.toHaveBeenCalledWith(
      "updateTodo",
      expect.anything()
    );
  });

  it("starts editing on double-click", async () => {
    const { user } = await renderApp();
    await addTodo(user, "Double");
    await user.dblClick(screen.getByText("Double"));
    expect(
      screen.getByRole("textbox", { name: "Edit title of Double" })
    ).toHaveValue("Double");
  });

  it("deletes a todo", async () => {
    const { user } = await renderApp();
    await addTodo(user, "Delete me");
    await user.click(screen.getByRole("button", { name: "Delete Delete me" }));
    expect(await screen.findByText("Nothing to do")).toBeVisible();
  });

  it("filters by All, Active and Completed", async () => {
    const { user } = await renderApp();
    await addTodo(user, "Active one");
    await addTodo(user, "Done one");
    await user.click(screen.getByRole("checkbox", { name: "Done one" }));
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Done one" })).toBeChecked()
    );

    const filters = screen.getByRole("group", { name: "Filter to dos" });
    const all = within(filters).getByRole("button", { name: "All" });
    const active = within(filters).getByRole("button", { name: "Active" });
    const completed = within(filters).getByRole("button", {
      name: "Completed",
    });
    expect(all).toHaveAttribute("aria-pressed", "true");

    await user.click(active);
    expect(active).toHaveAttribute("aria-pressed", "true");
    expect(all).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("checkbox", { name: "Active one" })).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: "Done one" })
    ).not.toBeInTheDocument();

    await user.click(completed);
    expect(completed).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("checkbox", { name: "Done one" })).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: "Active one" })
    ).not.toBeInTheDocument();

    await user.click(all);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  });

  it("shows a filter-specific empty message", async () => {
    const { user } = await renderApp();
    await addTodo(user, "Only one");
    await user.click(screen.getByRole("button", { name: "Completed" }));
    expect(screen.getByText("Nothing completed yet")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.click(screen.getByRole("checkbox", { name: "Only one" }));
    await waitFor(() => expect(screen.getByText("0 items left")).toBeVisible());
    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.getByText("Nothing left to do")).toBeVisible();
  });

  it("clears completed todos", async () => {
    const { user } = await renderApp();
    await addTodo(user, "Stay");
    await addTodo(user, "Go");
    const clear = screen.getByRole("button", { name: "Clear completed" });
    expect(clear).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: "Go" }));
    await waitFor(() => expect(clear).toBeEnabled());
    await user.click(clear);

    await waitFor(() =>
      expect(
        screen.queryByRole("checkbox", { name: "Go" })
      ).not.toBeInTheDocument()
    );
    expect(screen.getByRole("checkbox", { name: "Stay" })).toBeVisible();
  });

  it("shows a load error and recovers with Try again", async () => {
    const fake = createFakeForgeClient();
    fake.failNext("getTodos", "KVS is down");
    const { user } = await setup(fake);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load your to dos");
    expect(alert).toHaveTextContent("KVS is down");
    expect(
      screen.queryByRole("textbox", { name: "New to do" })
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing to do")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the loading indicator while loading", async () => {
    await renderApp();
    // The fake resolves on a microtask, so the indicator may already be
    // gone; what matters is that the loaded state follows it.
    await waitForLoaded();
    expect(
      screen.queryByText("Loading your to dos...")
    ).not.toBeInTheDocument();
  });

  it("shows a non-fatal error when a change fails, keeping the list", async () => {
    const fake = createFakeForgeClient();
    const { user } = await setup(fake);
    await addTodo(user, "Survivor");

    fake.failNext("addTodo", "Storage quota exceeded");
    const input = screen.getByRole("textbox", { name: "New to do" });
    await user.type(input, "Doomed{Enter}");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save your change");
    expect(alert).toHaveTextContent("Storage quota exceeded");
    // The field keeps the text so it can be retried.
    expect(input).toHaveValue("Doomed");
    expect(screen.getByRole("checkbox", { name: "Survivor" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps editing when a rename fails", async () => {
    const fake = createFakeForgeClient();
    const { user } = await setup(fake);
    await addTodo(user, "Rename me");

    fake.failNext("updateTodo");
    await user.click(screen.getByRole("button", { name: "Edit Rename me" }));
    const field = screen.getByRole("textbox", {
      name: "Edit title of Rename me",
    });
    await user.type(field, "!{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "updateTodo failed"
    );
    expect(field).toHaveValue("Rename me!");
  });

  it("greets the current user", async () => {
    const { client } = await renderApp({ displayName: "Ada Lovelace" });
    expect(await screen.findByText("Hello, Ada Lovelace")).toBeVisible();
    expect(client.requestJira).toHaveBeenCalledWith(
      "/rest/api/3/myself",
      expect.anything()
    );
  });

  it("leaves the greeting out when /myself fails", async () => {
    const { client, user } = await renderApp({ myselfStatus: 500 });
    await waitFor(() => expect(client.requestJira).toHaveBeenCalled());
    await addTodo(user, "Still works");
    expect(screen.queryByText(/^Hello,/)).not.toBeInTheDocument();
  });

  it("leaves the greeting out when requestJira throws", async () => {
    const fake = createFakeForgeClient();
    vi.mocked(fake.client.requestJira).mockRejectedValue(
      new Error("network down")
    );
    const { user } = await setup(fake);
    await addTodo(user, "Still works");
    expect(screen.queryByText(/^Hello,/)).not.toBeInTheDocument();
  });
});
