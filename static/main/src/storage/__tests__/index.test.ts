import type { FullContext } from "../../forge";
import {
  CATEGORY_ENTRY_CACHE_KEY,
  createAppStorage,
  createMemoryUserDocumentBackend,
  type RankerSettings,
  type StorageProblem,
} from "..";
import {
  createFakeStorage,
  projectContext,
  quotaError,
  securityError,
} from "./fakeStorage";

const settingsDefaults: RankerSettings = {
  linkTypeNames: ["Blocks"],
  todoStrategy: "dates",
  inversionPolicy: "pullBlockerUp",
  todoStartDateField: null,
  todoEndDateField: "duedate",
  maxIssues: 500,
};

beforeEach(() => {
  localStorage.clear();
});

describe("createAppStorage", () => {
  it("namespaces by the context's site and user", async () => {
    const backend = createFakeStorage();
    const storage = createAppStorage({
      context: projectContext("YR", { cloudId: "site", accountId: "me" }),
      settingsDefaults,
      backend,
      newId: () => "fixed",
      now: () => 0,
    });
    expect(storage.isPersistent).toBe(true);
    const [preset] = await storage.presets.list();
    expect(preset).toMatchObject({
      id: "fixed",
      name: "Current sprint (YR)",
      createdAt: new Date(0).toISOString(),
    });
    expect(Array.from(backend.data.keys())).toEqual([
      "you-ranker:v1:site:me:user_document",
    ]);
    storage.statusCategories.set({
      "1": { name: "To Do", categoryKey: "new" },
    });
    expect(storage.statusCategories.get(1)).toBeDefined();
    expect(backend.data.has("you-ranker:v1:site:me:status_category_map")).toBe(
      true
    );
    expect(await storage.settings.get()).toEqual(settingsDefaults);
  });

  it.each([
    [{}, "you-ranker:v1:unknown-site:anonymous:"],
    [{ cloudId: "", accountId: "" }, "you-ranker:v1:unknown-site:anonymous:"],
  ])("falls back for missing ids %j", (ids, prefix) => {
    const backend = createFakeStorage();
    const storage = createAppStorage({
      context: projectContext("YR", ids),
      settingsDefaults,
      backend,
    });
    storage.categoryEntries.setMany([
      {
        issueKey: "YR-1",
        updated: "u",
        categoryKey: "new",
        categoryEnteredAt: 1,
      },
    ]);
    expect(Array.from(backend.data.keys())).toEqual([
      prefix + CATEGORY_ENTRY_CACHE_KEY,
    ]);
  });

  it("keeps everything in memory with a null backend", async () => {
    const storage = createAppStorage({
      context: projectContext("YR"),
      settingsDefaults,
      backend: null,
    });
    expect(storage.isPersistent).toBe(false);
    await storage.settings.save({ maxIssues: 7 });
    expect((await storage.settings.get()).maxIssues).toBe(7);
    expect(localStorage.length).toBe(0);
  });

  it("detects localStorage when no backend is given", async () => {
    const storage = createAppStorage({
      context: projectContext("YR"),
      settingsDefaults,
    });
    expect(storage.isPersistent).toBe(true);
    await storage.settings.save({ maxIssues: 7 });
    expect(
      localStorage.getItem("you-ranker:v1:c1:a1:user_document")
    ).not.toBeNull();
  });

  it("reflects a runtime fallback in isPersistent", () => {
    const backend = createFakeStorage();
    const problems: StorageProblem[] = [];
    const storage = createAppStorage({
      context: projectContext("YR"),
      settingsDefaults,
      backend,
      onProblem: (p) => problems.push(p),
    });
    backend.failAll = securityError();
    storage.statusCategories.set({});
    expect(storage.isPersistent).toBe(false);
    expect(problems).toEqual([{ kind: "unavailable" }]);
  });

  it("evicts the category entry cache on a full quota", () => {
    const backend = createFakeStorage();
    const storage = createAppStorage({
      context: projectContext("YR"),
      settingsDefaults,
      backend,
    });
    storage.categoryEntries.setMany([
      {
        issueKey: "YR-1",
        updated: "u",
        categoryKey: "new",
        categoryEnteredAt: 1,
      },
    ]);
    backend.failSets.push(quotaError());
    storage.statusCategories.set({});
    expect(Array.from(backend.data.keys())).toEqual([
      "you-ranker:v1:c1:a1:status_category_map",
    ]);
  });

  it("uses an injected user document backend", async () => {
    const backend = createFakeStorage();
    const userDocuments = createMemoryUserDocumentBackend();
    const context = {
      extension: { type: "jira:globalPage" },
    } as unknown as FullContext;
    const storage = createAppStorage({
      context,
      settingsDefaults,
      backend,
      userDocuments,
    });
    await storage.settings.save({ maxIssues: 3 });
    expect((await storage.presets.list()).map((p) => p.name)).toEqual([
      "My open sprints",
      "Plan roadmap (edit me)",
    ]);
    expect(backend.data.size).toBe(0);
    expect(await userDocuments.load()).toMatchObject({
      settings: { maxIssues: 3 },
    });
  });
});
