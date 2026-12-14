import {
  MAX_ISSUES_CAP,
  createSettingsStore,
  normalizeSettings,
  type RankerSettings,
} from "../settings";
import {
  createMemoryUserDocumentBackend,
  createUserDocumentStore,
} from "../userDocument";

const defaults: RankerSettings = {
  linkTypeNames: ["Blocks"],
  todoStrategy: "dates",
  inversionPolicy: "pullBlockerUp",
  todoStartDateField: "customfield_10015",
  todoEndDateField: "duedate",
  maxIssues: 500,
};

describe("normalizeSettings", () => {
  it.each([null, undefined, 5, "x", []])(
    "returns the defaults for %j",
    (raw) => {
      const result = normalizeSettings(raw, defaults);
      expect(result).toEqual(defaults);
      expect(result.linkTypeNames).not.toBe(defaults.linkTypeNames);
    }
  );

  it("keeps valid values and drops unknown keys", () => {
    const valid: RankerSettings = {
      linkTypeNames: ["Depends"],
      todoStrategy: "priority",
      inversionPolicy: "warn",
      todoStartDateField: null,
      todoEndDateField: "customfield_1",
      maxIssues: MAX_ISSUES_CAP,
    };
    expect(normalizeSettings({ ...valid, extra: 1 }, defaults)).toEqual(valid);
  });

  it("defaults each invalid field on its own", () => {
    expect(
      normalizeSettings(
        {
          linkTypeNames: "Blocks",
          todoStrategy: "random",
          inversionPolicy: "ignore",
          todoStartDateField: "",
          todoEndDateField: 5,
          maxIssues: 10,
        },
        defaults
      )
    ).toEqual({ ...defaults, maxIssues: 10 });
  });

  it("trims, filters and dedupes link type names, keeping the first spelling", () => {
    expect(
      normalizeSettings(
        { linkTypeNames: [" Blocks ", "blocks", "", "  ", 3, "Relates"] },
        defaults
      ).linkTypeNames
    ).toEqual(["Blocks", "Relates"]);
  });

  it("keeps an empty link type list", () => {
    expect(
      normalizeSettings({ linkTypeNames: [] }, defaults).linkTypeNames
    ).toEqual([]);
  });

  it("trims date fields", () => {
    expect(
      normalizeSettings({ todoStartDateField: " duedate " }, defaults)
        .todoStartDateField
    ).toBe("duedate");
  });

  it.each([
    [0, 500],
    [1, 1],
    [MAX_ISSUES_CAP, MAX_ISSUES_CAP],
    [MAX_ISSUES_CAP + 1, 500],
    [1.5, 500],
    ["10", 500],
  ])("maxIssues %j becomes %j", (value, expected) => {
    expect(normalizeSettings({ maxIssues: value }, defaults).maxIssues).toBe(
      expected
    );
  });
});

describe("createSettingsStore", () => {
  function setup() {
    const backend = createMemoryUserDocumentBackend();
    const documents = createUserDocumentStore(backend);
    return {
      backend,
      documents,
      store: createSettingsStore({ documents, defaults }),
    };
  }

  it("gets the defaults without writing", async () => {
    const { backend, store } = setup();
    expect(await store.get()).toEqual(defaults);
    expect(await backend.load()).toBeUndefined();
  });

  it("merges, normalises and persists a partial save", async () => {
    const { store, documents } = setup();
    expect(await store.save({ maxIssues: 20, linkTypeNames: [] })).toEqual({
      ...defaults,
      maxIssues: 20,
      linkTypeNames: [],
    });
    const result = await store.save({ todoStrategy: "created", maxIssues: -1 });
    expect(result).toEqual({
      ...defaults,
      maxIssues: 20,
      linkTypeNames: [],
      todoStrategy: "created",
    });
    expect(await store.get()).toEqual(result);
    expect((await documents.read()).settings).toEqual(result);
  });

  it("resets to the defaults by forgetting the stored settings", async () => {
    const { store, documents } = setup();
    await store.save({ maxIssues: 20 });
    expect(await store.reset()).toEqual(defaults);
    expect((await documents.read()).settings).toBeNull();
    expect(await store.get()).toEqual(defaults);
  });
});
