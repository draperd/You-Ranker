import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryUserDocumentBackend,
  createPresetStore,
  createUserDocumentStore,
  type PresetStore,
} from "../../storage";
import { PresetBar } from "../PresetBar";

let idCounter = 0;
function newStore() {
  idCounter = 0;
  return createPresetStore({
    documents: createUserDocumentStore(createMemoryUserDocumentBackend()),
    context: {
      extension: { type: "jira:globalPage" },
    } as unknown as import("../../forge").FullContext,
    newId: () => `p${++idCounter}`,
  });
}

async function renderBar(store: PresetStore, extra = {}) {
  const presets = await store.list();
  const onRun = vi.fn();
  render(
    <PresetBar
      store={store}
      initialPresets={presets}
      initialSelectedId={presets[0]?.id ?? null}
      running={false}
      onRun={onRun}
      {...extra}
    />
  );
  return { store, onRun, presets };
}

const selectControl = () => screen.getByTestId("preset-select--control");
const jqlInput = () => screen.getByLabelText("JQL", { exact: true });
const runButton = () => screen.getByRole("button", { name: /^Run$/ });

async function choosePreset(name: string) {
  const input = screen.getByLabelText("Preset", { exact: true });
  fireEvent.focus(input);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name }));
}

describe("PresetBar", () => {
  it("selects a preset, loads its JQL and updates lastUsedId", async () => {
    const { store } = await renderBar(newStore());
    await choosePreset("Plan roadmap (edit me)");
    await waitFor(() =>
      expect(selectControl()).toHaveTextContent("Plan roadmap (edit me)")
    );
    expect(jqlInput()).toHaveValue(
      "project in (YOUR-PROJECT-KEYS) AND issuetype not in subTaskIssueTypes()"
    );
    expect(await store.getLastUsedId()).toBe("p2");
  });

  it("shows unsaved changes and saves", async () => {
    const { store } = await renderBar(newStore());
    const input = jqlInput();
    fireEvent.change(input, { target: { value: "project = TEST" } });
    expect(screen.getByTestId("preset-dirty")).toHaveTextContent(
      "Unsaved changes"
    );

    const saveBtn = screen.getByRole("button", { name: "Save" });
    expect(saveBtn).toBeEnabled();
    await act(async () => {
      fireEvent.click(saveBtn);
    });
    expect(screen.queryByTestId("preset-dirty")).not.toBeInTheDocument();
    const saved = await store.get("p1");
    expect(saved?.jql).toBe("project = TEST");
    expect(screen.getByTestId("preset-notice")).toHaveTextContent(
      "Preset saved."
    );
  });

  it("save-as with default unique name", async () => {
    const { store } = await renderBar(newStore());
    fireEvent.click(screen.getByRole("button", { name: "Save as" }));
    const dialog = screen.getByRole("dialog");
    const nameField = within(dialog).getByTestId("preset-name");
    expect(nameField).toHaveValue("My open sprints (2)");

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
    expect(selectControl()).toHaveTextContent("My open sprints (2)");
    expect(await store.getLastUsedId()).toBe("p3");
    expect(jqlInput()).toHaveValue(
      "sprint in openSprints() AND issuetype not in subTaskIssueTypes()"
    );
  });

  it("save-as rejects an empty name", async () => {
    const { store } = await renderBar(newStore());
    fireEvent.click(screen.getByRole("button", { name: "Save as" }));
    const dialog = screen.getByRole("dialog");
    const nameField = within(dialog).getByTestId("preset-name");
    fireEvent.change(nameField, { target: { value: "   " } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    expect(within(dialog).getByTestId("name-dialog-error")).toHaveTextContent(
      "The name is empty."
    );
    expect(await store.list()).toHaveLength(2);
  });

  it("renames a preset", async () => {
    const { store } = await renderBar(newStore());
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const dialog = screen.getByRole("dialog");
    const nameField = within(dialog).getByTestId("preset-name");
    fireEvent.change(nameField, { target: { value: "Renamed preset" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
    expect(selectControl()).toHaveTextContent("Renamed preset");
    expect((await store.get("p1"))?.name).toBe("Renamed preset");
  });

  it("rename duplicate shows error in dialog", async () => {
    await renderBar(newStore());
    await choosePreset("Plan roadmap (edit me)");
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const dialog = screen.getByRole("dialog");
    const nameField = within(dialog).getByTestId("preset-name");
    fireEvent.change(nameField, {
      target: { value: "My open sprints" },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    });
    expect(within(dialog).getByTestId("name-dialog-error")).toHaveTextContent(
      'A preset named "My open sprints" already exists.'
    );
  });

  it("deletes a preset and selects the first remaining", async () => {
    const { store } = await renderBar(newStore());
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
    expect(selectControl()).toHaveTextContent("Plan roadmap (edit me)");
    expect(await store.getLastUsedId()).toBe("p2");
  });

  it("deleting all presets shows no presets placeholder", async () => {
    const store = newStore();
    let presets = await store.list();
    for (const p of presets) {
      await store.delete(p.id);
    }
    presets = await store.list();
    await renderBar(store, {
      initialPresets: presets,
      initialSelectedId: null,
    });
    expect(selectControl()).toHaveTextContent("No presets yet");
    // Pre-fill JQL so Save as works
    fireEvent.change(jqlInput(), { target: { value: "project = FRESH" } });
    // Save as still works
    fireEvent.click(screen.getByRole("button", { name: "Save as" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByTestId("preset-name"), {
      target: { value: "Fresh preset" },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
    expect(selectControl()).toHaveTextContent("Fresh preset");
  });

  describe("Import", () => {
    it("rejects invalid JSON", async () => {
      const { store } = await renderBar(newStore());
      fireEvent.click(screen.getByRole("button", { name: "Import" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByTestId("import-json"), {
        target: { value: "not json" },
      });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
      });
      expect(
        within(dialog).getByTestId("import-dialog-error")
      ).toHaveTextContent("The file is not valid JSON.");
      expect(await store.list()).toHaveLength(2);
    });

    it("rejects wrong app", async () => {
      const { store } = await renderBar(newStore());
      fireEvent.click(screen.getByRole("button", { name: "Import" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByTestId("import-json"), {
        target: {
          value: JSON.stringify({ app: "other", version: 1, presets: [] }),
        },
      });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
      });
      expect(
        within(dialog).getByTestId("import-dialog-error")
      ).toHaveTextContent("The file is not a You Ranker export.");
      expect(await store.list()).toHaveLength(2);
    });

    it("merges and reports renames", async () => {
      const { store } = await renderBar(newStore());
      fireEvent.click(screen.getByRole("button", { name: "Import" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByTestId("import-json"), {
        target: {
          value: JSON.stringify({
            app: "you-ranker",
            version: 1,
            presets: [
              { name: "My open sprints", jql: "x = 1" },
              { name: "New", jql: "y = 2" },
            ],
          }),
        },
      });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
      });
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      );
      const notice = screen.getByTestId("preset-notice");
      expect(notice).toHaveTextContent("Imported 2 presets");
      expect(notice).toHaveTextContent(
        'Renamed "My open sprints" to "My open sprints (2)"'
      );
      const list = await store.list();
      expect(list).toHaveLength(4);
    });

    it("replace selects the first imported preset", async () => {
      const { store } = await renderBar(newStore());
      fireEvent.click(screen.getByRole("button", { name: "Import" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByTestId("import-json"), {
        target: {
          value: JSON.stringify({
            app: "you-ranker",
            version: 1,
            presets: [{ name: "Only", jql: "z = 3" }],
          }),
        },
      });
      // Choose replace
      const replaceInput = within(dialog).getByLabelText("Replace my presets");
      fireEvent.click(replaceInput);
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
      });
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      );
      const list = await store.list();
      expect(list).toHaveLength(1);
      expect(selectControl()).toHaveTextContent("Only");
      expect(await store.getLastUsedId()).toBe(list[0]!.id);
    });
  });

  describe("Export", () => {
    it("downloads and shows notice", async () => {
      const createObjectURL = vi.fn(() => "blob:x");
      const revokeObjectURL = vi.fn();
      const originalCreate = URL.createObjectURL;
      const originalRevoke = URL.revokeObjectURL;
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {});

      await renderBar(newStore());
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Export" }));
      });

      expect(createObjectURL).toHaveBeenCalled();
      expect(clickSpy.mock.calls.length).toBeGreaterThan(0);
      // Find the anchor that was clicked
      const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement | undefined;
      expect(anchor?.download).toBe("you-ranker-presets.json");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:x");
      expect(screen.getByTestId("preset-notice")).toHaveTextContent(
        "Downloaded you-ranker-presets.json"
      );

      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      clickSpy.mockRestore();
    });

    it("falls back to clipboard when download throws", async () => {
      URL.createObjectURL = vi.fn(() => {
        throw new Error("blocked");
      });
      URL.revokeObjectURL = vi.fn();
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });

      await renderBar(newStore());
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Export" }));
      });

      expect(writeText).toHaveBeenCalled();
      expect(screen.getByTestId("preset-notice")).toHaveTextContent(
        "Copied your presets to the clipboard."
      );
    });

    it("falls back to manual dialog when clipboard rejects", async () => {
      URL.createObjectURL = vi.fn(() => {
        throw new Error("blocked");
      });
      URL.revokeObjectURL = vi.fn();
      const writeText = vi.fn().mockRejectedValue(new Error("denied"));
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });

      await renderBar(newStore());
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Export" }));
      });

      const dialog = screen.getByRole("dialog");
      expect(dialog).toBeInTheDocument();
      const jsonField = within(dialog).getByTestId(
        "export-json"
      ) as HTMLTextAreaElement;
      expect(jsonField.value).toContain('"app": "you-ranker"');
    });

    it("opens manual dialog from Show JSON in download notice", async () => {
      const createObjectURL = vi.fn(() => "blob:x");
      const revokeObjectURL = vi.fn();
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        () => {}
      );

      await renderBar(newStore());
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Export" }));
      });

      fireEvent.click(screen.getByRole("button", { name: "Show JSON" }));
      const dialog = screen.getByRole("dialog");
      expect(dialog).toBeInTheDocument();
      const jsonField = within(dialog).getByTestId(
        "export-json"
      ) as HTMLTextAreaElement;
      expect(jsonField.value).toContain('"app": "you-ranker"');
    });
  });

  it("runs on Ctrl+Enter and Meta+Enter, not on plain Enter", async () => {
    const { onRun } = await renderBar(newStore());
    const textarea = jqlInput();
    fireEvent.change(textarea, { target: { value: "project = TEST" } });

    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(onRun).toHaveBeenCalledWith("project = TEST");

    onRun.mockClear();
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
    expect(onRun).toHaveBeenCalledWith("project = TEST");

    onRun.mockClear();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onRun).not.toHaveBeenCalled();
  });

  it("runs on Run button click and is disabled for blank JQL", async () => {
    const { onRun } = await renderBar(newStore());
    expect(runButton()).toBeEnabled();

    fireEvent.change(jqlInput(), { target: { value: "   " } });
    expect(runButton()).toBeDisabled();

    fireEvent.change(jqlInput(), { target: { value: "project = X" } });
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenCalledWith("project = X");
  });

  it("shows loading state on Run when running", async () => {
    await renderBar(newStore(), { running: true });
    // The Run button keeps its accessible name "Run" while running; the
    // loading state is conveyed by disabling it and showing a spinner beside it.
    expect(runButton()).toBeDisabled();
    expect(screen.getByTestId("preset-run-spinner")).toBeInTheDocument();
  });

  it("shows error when store.save rejects", async () => {
    const store = newStore();
    vi.spyOn(store, "save").mockRejectedValueOnce(new Error("KVS down"));
    await renderBar(store);
    fireEvent.change(jqlInput(), { target: { value: "edited" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    const alert = screen.getByTestId("preset-error");
    expect(alert).toHaveTextContent("Couldn't update your presets");
    expect(alert).toHaveTextContent("KVS down");
  });

  it("shows error when setLastUsedId rejects on select", async () => {
    const store = newStore();
    vi.spyOn(store, "setLastUsedId").mockRejectedValueOnce(new Error("bad id"));
    await renderBar(store);
    await choosePreset("Plan roadmap (edit me)");
    const alert = await screen.findByTestId("preset-error");
    expect(alert).toHaveTextContent("bad id");
  });
});
