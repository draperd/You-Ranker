import { useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { IssueLinkType, JiraFieldOption } from "../../jira";
import { DEFAULT_SETTINGS } from "../../ranker";
import {
  createMemoryUserDocumentBackend,
  createSettingsStore,
  createUserDocumentStore,
  MAX_ISSUES_CAP,
  type RankerSettings,
  type SettingsStore,
} from "../../storage";
import {
  MAX_ISSUES_ERROR,
  parseMaxIssues,
  SettingsPanel,
} from "../SettingsPanel";

const LINK_TYPES: IssueLinkType[] = [
  { id: "1", name: "Blocks", inward: "is blocked by", outward: "blocks" },
  { id: "2", name: "Relates", inward: "relates to", outward: "relates to" },
];

const DATE_FIELDS: JiraFieldOption[] = [
  { id: "customfield_10015", name: "Target start", type: "date" },
  { id: "duedate", name: "Due date", type: "date" },
  { id: "created", name: "Created", type: "datetime" },
];

const newStore = () =>
  createSettingsStore({
    documents: createUserDocumentStore(createMemoryUserDocumentBackend()),
    defaults: DEFAULT_SETTINGS,
  });

type Setup = {
  store?: SettingsStore;
  settings?: Partial<RankerSettings>;
  loadLinkTypes?: () => Promise<IssueLinkType[]>;
  loadDateFields?: () => Promise<JiraFieldOption[]>;
  expand?: boolean;
};

async function renderPanel({
  store = newStore(),
  settings = {},
  loadLinkTypes = vi.fn().mockResolvedValue(LINK_TYPES),
  loadDateFields = vi.fn().mockResolvedValue(DATE_FIELDS),
  expand = true,
}: Setup = {}) {
  const onChange = vi.fn();
  const onClearCaches = vi.fn();
  function Harness() {
    const [current, setCurrent] = useState<RankerSettings>({
      ...DEFAULT_SETTINGS,
      ...settings,
    });
    return (
      <SettingsPanel
        store={store}
        settings={current}
        onChange={(next) => {
          onChange(next);
          setCurrent(next);
        }}
        loadLinkTypes={loadLinkTypes}
        loadDateFields={loadDateFields}
        onClearCaches={onClearCaches}
      />
    );
  }
  render(<Harness />);
  if (expand) {
    await act(async () => {
      fireEvent.click(toggleButton());
    });
  }
  return { store, onChange, onClearCaches, loadLinkTypes, loadDateFields };
}

const toggleButton = () => screen.getByRole("button", { name: "Settings" });

/** Opens a select's menu by its label. */
function openSelect(label: string) {
  const input = screen.getByLabelText(label);
  fireEvent.focus(input);
  fireEvent.keyDown(input, { key: "ArrowDown" });
}

async function choose(label: string, option: string) {
  openSelect(label);
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

const selectValue = (testId: string) =>
  screen.getByTestId(`${testId}-select--control`);

/** The text a control points at with aria-describedby. */
function descriptionOf(control: HTMLElement) {
  const ids = (control.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const text = ids
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ")
    .trim();
  // The select appends its own live-region id, so only require real text.
  expect(ids.length).toBeGreaterThan(0);
  expect(text).not.toBe("");
  return text;
}

describe("SettingsPanel", () => {
  it("is collapsed by default and loads link types only once, when first opened", async () => {
    const loadLinkTypes = vi.fn().mockResolvedValue(LINK_TYPES);
    await renderPanel({ loadLinkTypes, expand: false });
    expect(toggleButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Link types")).not.toBeInTheDocument();
    expect(loadLinkTypes).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(toggleButton());
    });
    expect(toggleButton()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Link types")).toBeInTheDocument();
    expect(loadLinkTypes).toHaveBeenCalledTimes(1);

    fireEvent.click(toggleButton());
    expect(screen.queryByLabelText("Link types")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(toggleButton());
    });
    expect(loadLinkTypes).toHaveBeenCalledTimes(1);
  });

  it("shows a spinner while the link types load", async () => {
    let resolve: (types: IssueLinkType[]) => void = () => {};
    const loadLinkTypes = () =>
      new Promise<IssueLinkType[]>((r) => {
        resolve = r;
      });
    await renderPanel({ loadLinkTypes });
    expect(screen.getByText("Loading link types…")).toBeVisible();
    await act(async () => {
      resolve(LINK_TYPES);
    });
    expect(screen.queryByText("Loading link types…")).not.toBeInTheDocument();
  });

  it("lists Jira's link types and saves the ones picked", async () => {
    const { store, onChange } = await renderPanel();
    expect(selectValue("settings-link-types")).toHaveTextContent("Blocks");

    await choose("Link types", "Relates");
    await waitFor(async () =>
      expect((await store.get()).linkTypeNames).toEqual(["Blocks", "Relates"])
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ linkTypeNames: ["Blocks", "Relates"] })
    );
    expect(selectValue("settings-link-types")).toHaveTextContent("Relates");
  });

  it("allows no link types at all", async () => {
    const { store } = await renderPanel();
    expect(
      screen.queryByText("No link types selected: dependencies are ignored.")
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /remove blocks/i }));
    expect(
      await screen.findByText(
        "No link types selected: dependencies are ignored."
      )
    ).toBeVisible();
    expect((await store.get()).linkTypeNames).toEqual([]);
  });

  it("keeps a selected name Jira doesn't have, so it can be removed", async () => {
    const { store } = await renderPanel({
      settings: { linkTypeNames: ["Depends"] },
    });
    expect(selectValue("settings-link-types")).toHaveTextContent("Depends");
    fireEvent.click(screen.getByRole("button", { name: /remove depends/i }));
    await waitFor(async () =>
      expect((await store.get()).linkTypeNames).toEqual([])
    );
  });

  it("offers a retry when the link types can't be loaded", async () => {
    const loadLinkTypes = vi
      .fn()
      .mockRejectedValueOnce(new Error("Jira is down"))
      .mockRejectedValueOnce("offline")
      .mockResolvedValue(LINK_TYPES);
    await renderPanel({ loadLinkTypes });
    const alert = await screen.findByTestId("settings-link-types-error");
    expect(alert).toHaveTextContent("Couldn't load the link types");
    expect(alert).toHaveTextContent("Jira is down");

    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    });
    expect(
      await screen.findByTestId("settings-link-types-error")
    ).toHaveTextContent("offline");

    await act(async () => {
      fireEvent.click(
        within(screen.getByTestId("settings-link-types-error")).getByRole(
          "button",
          { name: "Retry" }
        )
      );
    });
    expect(
      screen.queryByTestId("settings-link-types-error")
    ).not.toBeInTheDocument();
    expect(loadLinkTypes).toHaveBeenCalledTimes(3);
    openSelect("Link types");
    expect(
      await screen.findByRole("option", { name: "Relates" })
    ).toBeVisible();
  });

  it("saves the To Do order and shows the date fields only for dates", async () => {
    const { store } = await renderPanel();
    expect(selectValue("settings-todo-order")).toHaveTextContent("Dates");
    expect(screen.getByLabelText("Start date field")).toBeInTheDocument();
    expect(selectValue("settings-start-date-field")).toHaveTextContent("None");
    expect(selectValue("settings-end-date-field")).toHaveTextContent(
      "Due date (duedate)"
    );

    await choose("To Do order", "Created");
    await waitFor(() =>
      expect(
        screen.queryByLabelText("Start date field")
      ).not.toBeInTheDocument()
    );
    expect(screen.queryByLabelText("End date field")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("settings-start-date-field")
    ).not.toBeInTheDocument();
    expect((await store.get()).todoStrategy).toBe("created");
    expect(selectValue("settings-todo-order")).toHaveTextContent("Created");

    await choose("To Do order", "Dates");
    expect(
      await screen.findByLabelText("Start date field")
    ).toBeInTheDocument();
  });

  it("saves the date field when picked, and None as null", async () => {
    const { store, onChange } = await renderPanel();
    await choose("Start date field", "Target start (customfield_10015)");
    await waitFor(async () =>
      expect((await store.get()).todoStartDateField).toBe("customfield_10015")
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ todoStartDateField: "customfield_10015" })
    );
    expect(selectValue("settings-start-date-field")).toHaveTextContent(
      "Target start (customfield_10015)"
    );

    await choose("Start date field", "None");
    await waitFor(async () =>
      expect((await store.get()).todoStartDateField).toBeNull()
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ todoStartDateField: null })
    );
    expect(selectValue("settings-start-date-field")).toHaveTextContent("None");
  });

  it("keeps a saved date field the site doesn't have", async () => {
    const { store } = await renderPanel({
      settings: { todoStartDateField: "customfield_99999" },
    });
    expect(selectValue("settings-start-date-field")).toHaveTextContent(
      "customfield_99999 (not found on this site)"
    );

    openSelect("Start date field");
    expect(
      await screen.findByRole("option", {
        name: "customfield_99999 (not found on this site)",
      })
    ).toBeVisible();

    // Picking it again changes nothing, so nothing is saved.
    fireEvent.click(
      screen.getByRole("option", {
        name: "customfield_99999 (not found on this site)",
      })
    );
    expect(selectValue("settings-start-date-field")).toHaveTextContent(
      "customfield_99999 (not found on this site)"
    );
    expect((await store.get()).todoStartDateField).toBeNull();
  });

  it("shows a spinner and disables the date fields while they load", async () => {
    const loadDateFields = () =>
      new Promise<JiraFieldOption[]>(() => {
        // Never resolves: the panel stays in its loading state.
      });
    await renderPanel({ loadDateFields });
    expect(screen.getByText("Loading date fields…")).toBeVisible();
    expect(screen.getByLabelText("Start date field")).toBeDisabled();
    expect(screen.getByLabelText("End date field")).toBeDisabled();
  });

  it("offers a retry when the date fields can't be loaded", async () => {
    const loadDateFields = vi
      .fn()
      .mockRejectedValueOnce(new Error("Jira is down"))
      .mockResolvedValue(DATE_FIELDS);
    await renderPanel({ loadDateFields });
    const alert = await screen.findByTestId("settings-date-fields-error");
    expect(alert).toHaveTextContent("Couldn't load the date fields");
    expect(alert).toHaveTextContent("Jira is down");
    // The list is the only way to pick a field: None still works.
    expect(selectValue("settings-start-date-field")).toHaveTextContent("None");

    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    });
    expect(
      screen.queryByTestId("settings-date-fields-error")
    ).not.toBeInTheDocument();
    expect(loadDateFields).toHaveBeenCalledTimes(2);
    openSelect("Start date field");
    expect(
      await screen.findByRole("option", {
        name: "Target start (customfield_10015)",
      })
    ).toBeVisible();
  });

  it("doesn't save when the same date field is picked again", async () => {
    const { onChange } = await renderPanel();
    await choose("End date field", "Target start (customfield_10015)");
    await waitFor(() =>
      expect(selectValue("settings-end-date-field")).toHaveTextContent(
        "Target start (customfield_10015)"
      )
    );

    onChange.mockClear();
    await choose("End date field", "Target start (customfield_10015)");
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
  });

  it("saves the inversion policy", async () => {
    const { store } = await renderPanel();
    expect(selectValue("settings-inversions")).toHaveTextContent(
      "Pull blockers up"
    );
    expect(
      screen.getByText(/Warn reports work that started before its blocker/)
    ).toBeVisible();
    await choose("Inversions", "Warn");
    await waitFor(async () =>
      expect((await store.get()).inversionPolicy).toBe("warn")
    );
    expect(selectValue("settings-inversions")).toHaveTextContent("Warn");
  });

  it("describes every setting", async () => {
    await renderPanel();
    expect(descriptionOf(screen.getByLabelText("Link types"))).toContain(
      "Blocks"
    );
    const todoOrder = descriptionOf(screen.getByLabelText("To Do order"));
    expect(todoOrder).toContain("Keep current rank");
    expect(todoOrder).toContain("Priority");
    expect(todoOrder).toContain("Dates");
    expect(todoOrder).toContain("Created");
    expect(descriptionOf(screen.getByLabelText("Start date field"))).toContain(
      "Dates"
    );
    expect(descriptionOf(screen.getByLabelText("End date field"))).toContain(
      "other date alone"
    );
    expect(descriptionOf(screen.getByLabelText("Inversions"))).toContain(
      "blocker"
    );
    const max = screen.getByLabelText("Max issues");
    expect(descriptionOf(max)).toContain("cap");
    expect(descriptionOf(max)).toContain(String(MAX_ISSUES_CAP));

    // The description stays reachable while the field reports an error.
    fireEvent.change(max, { target: { value: "0" } });
    fireEvent.blur(max);
    expect(descriptionOf(max)).toContain(MAX_ISSUES_ERROR);
  });

  it("saves a valid max issues and rejects anything else", async () => {
    const { store, onChange } = await renderPanel();
    const max = screen.getByLabelText("Max issues");
    expect(max).toHaveValue(5000);

    for (const bad of ["0", "5001", "1.5", ""]) {
      fireEvent.change(max, { target: { value: bad } });
      fireEvent.blur(max);
      expect(screen.getByText(MAX_ISSUES_ERROR)).toBeVisible();
    }
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
    expect((await store.get()).maxIssues).toBe(5000);

    fireEvent.change(max, { target: { value: "200" } });
    fireEvent.keyDown(max, { key: "Enter" });
    await waitFor(async () => expect((await store.get()).maxIssues).toBe(200));
    await waitFor(() =>
      expect(screen.queryByText(MAX_ISSUES_ERROR)).not.toBeInTheDocument()
    );

    // Unchanged: nothing to save.
    onChange.mockClear();
    fireEvent.change(max, { target: { value: "0200" } });
    fireEvent.blur(max);
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
    expect(max).toHaveValue(200);
  });

  it("resets to the defaults and resyncs the fields", async () => {
    const { store, onChange } = await renderPanel({
      settings: { todoStartDateField: "customfield_1", maxIssues: 300 },
    });
    await store.save({ todoStartDateField: "customfield_1", maxIssues: 300 });
    const max = screen.getByLabelText("Max issues");
    fireEvent.change(max, { target: { value: "0" } });
    fireEvent.blur(max);
    expect(screen.getByText(MAX_ISSUES_ERROR)).toBeVisible();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Reset to defaults" })
      );
    });
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_SETTINGS);
    expect(await store.get()).toEqual(DEFAULT_SETTINGS);
    expect(screen.getByLabelText("Max issues")).toHaveValue(5000);
    expect(selectValue("settings-start-date-field")).toHaveTextContent("None");
    expect(selectValue("settings-end-date-field")).toHaveTextContent(
      "Due date (duedate)"
    );
    expect(screen.queryByText(MAX_ISSUES_ERROR)).not.toBeInTheDocument();
  });

  it("clears the caches", async () => {
    const { onClearCaches } = await renderPanel();
    expect(screen.queryByText("Caches cleared")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear caches" }));
    expect(onClearCaches).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Caches cleared")).toBeVisible();
  });

  it("says when a save fails and stays usable", async () => {
    const real = newStore();
    const save = vi
      .fn<SettingsStore["save"]>()
      .mockRejectedValueOnce(new Error("KVS down"))
      .mockImplementation((partial) => real.save(partial));
    const { onChange } = await renderPanel({ store: { ...real, save } });

    await choose("Inversions", "Warn");
    const alert = await screen.findByTestId("settings-error");
    expect(alert).toHaveTextContent("Couldn't save your settings");
    expect(alert).toHaveTextContent("KVS down");
    expect(onChange).not.toHaveBeenCalled();

    await choose("Inversions", "Warn");
    await waitFor(() =>
      expect(screen.queryByTestId("settings-error")).not.toBeInTheDocument()
    );
    expect((await real.get()).inversionPolicy).toBe("warn");
  });

  it("says when a reset fails", async () => {
    const real = newStore();
    const reset = vi.fn().mockRejectedValue("offline");
    await renderPanel({ store: { ...real, reset } });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Reset to defaults" })
      );
    });
    expect(screen.getByTestId("settings-error")).toHaveTextContent("offline");
  });
});

describe("parseMaxIssues", () => {
  it.each([
    ["1", 1],
    [" 5000 ", 5000],
    ["42", 42],
    ["", null],
    ["  ", null],
    ["0", null],
    ["5001", null],
    ["1.5", null],
    ["abc", null],
    ["-3", null],
  ])("parses %j as %s", (text, expected) => {
    expect(parseMaxIssues(text)).toBe(expected);
  });
});
