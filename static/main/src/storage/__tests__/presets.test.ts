import type { FullContext } from "../../forge";
import {
  MAX_PRESETS,
  MAX_PRESET_JQL_LENGTH,
  MAX_PRESET_NAME_LENGTH,
  PLAN_ROADMAP_PLACEHOLDER,
  PresetError,
  createPresetStore,
  defaultPresets,
  uniqueName,
  type ImportResult,
  type PresetErrorCode,
} from "../presets";
import {
  createMemoryUserDocumentBackend,
  createUserDocumentStore,
  type UserDocumentBackend,
  type UserDocumentStore,
} from "../userDocument";
import { globalContext, projectContext } from "./fakeStorage";

const T0 = Date.UTC(2024, 0, 1);

function setup(
  context: FullContext = globalContext(),
  documents: UserDocumentStore = createUserDocumentStore(
    createMemoryUserDocumentBackend()
  ),
  idPrefix = "id"
) {
  let clock = T0;
  let n = 0;
  const store = createPresetStore({
    documents,
    context,
    now: () => clock,
    newId: () => `${idPrefix}${++n}`,
  });
  return {
    store,
    documents,
    tick: (ms = 1000) => {
      clock += ms;
    },
  };
}

/** A store with no defaults to seed: every slug already recorded. */
async function emptySetup(context: FullContext = globalContext()) {
  const documents = createUserDocumentStore(createMemoryUserDocumentBackend());
  await documents.update((doc) => {
    doc.seededDefaults = defaultPresets(context).map((d) => d.slug);
  });
  return setup(context, documents);
}

async function expectPresetError(
  promise: Promise<unknown>,
  code: PresetErrorCode
) {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(PresetError);
  expect((error as PresetError).code).toBe(code);
  expect((error as PresetError).name).toBe("PresetError");
}

describe("defaultPresets", () => {
  it("offers the current sprint of the project on a project page", () => {
    expect(defaultPresets(projectContext("YR"))).toEqual([
      {
        slug: "current-sprint:YR",
        name: "Current sprint (YR)",
        jql: "project = YR AND sprint in openSprints() AND issuetype not in subTaskIssueTypes()",
      },
    ]);
  });

  it("offers open sprints and a roadmap placeholder on the global page", () => {
    const defaults = defaultPresets(globalContext());
    expect(defaults.map((d) => d.slug)).toEqual([
      "my-open-sprints",
      "plan-roadmap",
    ]);
    expect(defaults[0]?.jql).toBe(
      "sprint in openSprints() AND issuetype not in subTaskIssueTypes()"
    );
    expect(defaults[1]?.name).toBe("Plan roadmap (edit me)");
    expect(defaults[1]?.jql).toContain(
      `project in (${PLAN_ROADMAP_PLACEHOLDER})`
    );
  });

  it.each([
    ["no project", {}],
    ["a null project", { project: null }],
    ["a project without a key", { project: {} }],
    ["an empty key", { project: { key: "" } }],
    ["a numeric key", { project: { key: 5 } }],
  ])("treats a project page with %s as global", (_, extra) => {
    const context = {
      extension: { type: "jira:projectPage", ...extra },
    } as unknown as FullContext;
    expect(defaultPresets(context).map((d) => d.slug)).toEqual([
      "my-open-sprints",
      "plan-roadmap",
    ]);
  });
});

describe("uniqueName", () => {
  it("suffixes taken names and keeps the result within the cap", () => {
    expect(uniqueName("A", new Set())).toBe("A");
    expect(uniqueName("A", new Set(["a"]))).toBe("A (2)");
    expect(uniqueName("A", new Set(["a", "a (2)"]))).toBe("A (3)");
    const long = "x".repeat(MAX_PRESET_NAME_LENGTH);
    const result = uniqueName(long, new Set([long]));
    expect(result).toHaveLength(MAX_PRESET_NAME_LENGTH);
    expect(result.endsWith("x (2)")).toBe(true);
  });
});

describe("seeding", () => {
  it("seeds the global defaults on first use", async () => {
    const { store } = setup();
    const presets = await store.list();
    expect(presets.map((p) => p.name)).toEqual([
      "My open sprints",
      "Plan roadmap (edit me)",
    ]);
    expect(presets[0]).toMatchObject({
      id: "id1",
      createdAt: new Date(T0).toISOString(),
      updatedAt: new Date(T0).toISOString(),
    });
  });

  it("seeds per context, once each, and never after deleting everything", async () => {
    const documents = createUserDocumentStore(
      createMemoryUserDocumentBackend()
    );
    const project = setup(projectContext("YR"), documents, "p").store;
    expect((await project.list()).map((p) => p.name)).toEqual([
      "Current sprint (YR)",
    ]);
    const global = setup(globalContext(), documents, "g").store;
    expect((await global.list()).map((p) => p.name)).toEqual([
      "Current sprint (YR)",
      "My open sprints",
      "Plan roadmap (edit me)",
    ]);
    for (const p of await global.list()) await global.delete(p.id);
    const again = setup(globalContext(), documents).store;
    expect(await again.list()).toEqual([]);
    const againProject = setup(projectContext("YR"), documents).store;
    expect(await againProject.list()).toEqual([]);
    expect((await documents.read()).seededDefaults).toEqual([
      "current-sprint:YR",
      "my-open-sprints",
      "plan-roadmap",
    ]);
  });

  it("writes nothing when every default is already seeded", async () => {
    const backend = createMemoryUserDocumentBackend();
    await backend.save({
      version: 1,
      presets: [],
      lastUsedId: null,
      seededDefaults: ["my-open-sprints", "plan-roadmap"],
      settings: null,
    });
    const save = vi.spyOn(backend, "save");
    const { store } = setup(globalContext(), createUserDocumentStore(backend));
    expect(await store.list()).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  it("suffixes a default whose name is taken", async () => {
    const documents = createUserDocumentStore(
      createMemoryUserDocumentBackend()
    );
    await documents.update((doc) => {
      doc.presets.push({
        id: "mine",
        name: "my open sprints",
        jql: "x",
        createdAt: "",
        updatedAt: "",
      });
    });
    const { store } = setup(globalContext(), documents);
    expect((await store.list()).map((p) => p.name)).toEqual([
      "my open sprints",
      "My open sprints (2)",
      "Plan roadmap (edit me)",
    ]);
  });

  it("records but skips defaults when the preset list is full", async () => {
    const documents = createUserDocumentStore(
      createMemoryUserDocumentBackend()
    );
    await documents.update((doc) => {
      for (let i = 0; i < MAX_PRESETS; i++) {
        doc.presets.push({
          id: `p${i}`,
          name: `P${i}`,
          jql: "x",
          createdAt: "",
          updatedAt: "",
        });
      }
    });
    const { store } = setup(globalContext(), documents);
    expect(await store.list()).toHaveLength(MAX_PRESETS);
    expect((await documents.read()).seededDefaults).toEqual([
      "my-open-sprints",
      "plan-roadmap",
    ]);
  });

  it("retries seeding after a failed load", async () => {
    let calls = 0;
    const memory = createMemoryUserDocumentBackend();
    const backend: UserDocumentBackend = {
      load: async () => {
        calls += 1;
        if (calls === 1) throw new Error("network");
        return memory.load();
      },
      save: (doc) => memory.save(doc),
    };
    const { store } = setup(globalContext(), createUserDocumentStore(backend));
    await expect(store.list()).rejects.toThrow("network");
    expect(await store.list()).toHaveLength(2);
  });

  it("defaults ids to random UUIDs and the clock to Date.now", async () => {
    const store = createPresetStore({
      documents: createUserDocumentStore(createMemoryUserDocumentBackend()),
      context: projectContext("YR"),
    });
    const [preset] = await store.list();
    expect(preset?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Number.isNaN(Date.parse(preset?.createdAt ?? ""))).toBe(false);
  });
});

describe("CRUD", () => {
  it("adds, gets, updates, renames and deletes presets", async () => {
    const { store, tick } = await emptySetup();
    const added = await store.save({ name: "  Mine ", jql: " project = YR " });
    expect(added).toEqual({
      id: "id1",
      name: "Mine",
      jql: "project = YR",
      createdAt: new Date(T0).toISOString(),
      updatedAt: new Date(T0).toISOString(),
    });
    expect(await store.get("id1")).toEqual(added);
    expect(await store.get("nope")).toBeUndefined();
    await store.save({ name: "Second", jql: "x" });
    tick();
    const updated = await store.save({ id: "id1", name: "MINE", jql: "y" });
    expect(updated).toMatchObject({
      id: "id1",
      name: "MINE",
      jql: "y",
      createdAt: new Date(T0).toISOString(),
      updatedAt: new Date(T0 + 1000).toISOString(),
    });
    const renamed = await store.rename("id1", "Renamed");
    expect(renamed).toMatchObject({ name: "Renamed", jql: "y" });
    expect((await store.list()).map((p) => p.name)).toEqual([
      "Renamed",
      "Second",
    ]);
    await store.delete("id1");
    expect((await store.list()).map((p) => p.id)).toEqual(["id2"]);
  });

  it("renames atomically, keeping a concurrently saved JQL", async () => {
    const { store } = await emptySetup();
    await store.save({ name: "Mine", jql: "old" });
    // No await in between: the rename must not write back a stale JQL.
    const [renamed] = await Promise.all([
      store.rename("id1", "Renamed"),
      store.save({ id: "id1", name: "Renamed", jql: "new" }),
    ]);
    expect(renamed.name).toBe("Renamed");
    expect(await store.get("id1")).toMatchObject({
      name: "Renamed",
      jql: "new",
    });
  });

  it("rejects invalid renames", async () => {
    const { store } = await emptySetup();
    await store.save({ name: "A", jql: "x" });
    await store.save({ name: "B", jql: "y" });
    await expectPresetError(store.rename("id1", "  "), "empty-name");
    await expectPresetError(
      store.rename("id1", "x".repeat(MAX_PRESET_NAME_LENGTH + 1)),
      "too-long"
    );
    await expectPresetError(store.rename("id1", "b"), "duplicate-name");
    expect((await store.list()).map((p) => p.name)).toEqual(["A", "B"]);
  });

  it("returns copies", async () => {
    const { store } = await emptySetup();
    const added = await store.save({ name: "A", jql: "x" });
    added.name = "changed";
    (await store.list()).pop();
    expect((await store.list()).map((p) => p.name)).toEqual(["A"]);
  });

  it("rejects invalid input", async () => {
    const { store } = await emptySetup();
    await store.save({ name: "Taken", jql: "x" });
    await expectPresetError(store.save({ name: "  ", jql: "x" }), "empty-name");
    await expectPresetError(store.save({ name: "A", jql: " " }), "empty-jql");
    await expectPresetError(
      store.save({ name: "tAKEN", jql: "x" }),
      "duplicate-name"
    );
    await expectPresetError(
      store.save({ name: "x".repeat(MAX_PRESET_NAME_LENGTH + 1), jql: "x" }),
      "too-long"
    );
    await expectPresetError(
      store.save({ name: "A", jql: "x".repeat(MAX_PRESET_JQL_LENGTH + 1) }),
      "too-long"
    );
    await expectPresetError(
      store.save({ id: "nope", name: "A", jql: "x" }),
      "not-found"
    );
    await expectPresetError(store.rename("nope", "A"), "not-found");
    await expectPresetError(store.delete("nope"), "not-found");
    expect(await store.list()).toHaveLength(1);
  });

  it("accepts names and JQL exactly at the caps", async () => {
    const { store } = await emptySetup();
    const saved = await store.save({
      name: "x".repeat(MAX_PRESET_NAME_LENGTH),
      jql: "y".repeat(MAX_PRESET_JQL_LENGTH),
    });
    expect(saved.name).toHaveLength(MAX_PRESET_NAME_LENGTH);
  });

  it("lets a preset keep its own name in another case", async () => {
    const { store } = await emptySetup();
    await store.save({ name: "Name", jql: "x" });
    expect((await store.save({ id: "id1", name: "NAME", jql: "x" })).name).toBe(
      "NAME"
    );
  });

  it("refuses a new preset past the cap", async () => {
    const { store, documents } = await emptySetup();
    await documents.update((doc) => {
      for (let i = 0; i < MAX_PRESETS; i++) {
        doc.presets.push({
          id: `p${i}`,
          name: `P${i}`,
          jql: "x",
          createdAt: "",
          updatedAt: "",
        });
      }
    });
    await expectPresetError(
      store.save({ name: "One more", jql: "x" }),
      "too-many"
    );
    expect(
      (await store.save({ id: "p0", name: "Edited", jql: "x" })).name
    ).toBe("Edited");
  });
});

describe("last used", () => {
  it("gets, sets and clears it on delete", async () => {
    const { store } = await emptySetup();
    expect(await store.getLastUsedId()).toBeNull();
    const a = await store.save({ name: "A", jql: "x" });
    const b = await store.save({ name: "B", jql: "x" });
    await store.setLastUsedId(a.id);
    expect(await store.getLastUsedId()).toBe(a.id);
    await store.delete(b.id);
    expect(await store.getLastUsedId()).toBe(a.id);
    await store.delete(a.id);
    expect(await store.getLastUsedId()).toBeNull();
    const c = await store.save({ name: "C", jql: "x" });
    await store.setLastUsedId(c.id);
    await store.setLastUsedId(null);
    expect(await store.getLastUsedId()).toBeNull();
    await expectPresetError(store.setLastUsedId("nope"), "not-found");
  });
});

function exportOf(presets: unknown, extra: Record<string, unknown> = {}) {
  return JSON.stringify({ app: "you-ranker", version: 1, presets, ...extra });
}

describe("export and import", () => {
  it("exports pretty JSON with names and JQL only", async () => {
    const { store } = await emptySetup();
    await store.save({ name: "A", jql: "x" });
    const json = await store.exportPresets();
    expect(json).toBe(
      JSON.stringify(
        { app: "you-ranker", version: 1, presets: [{ name: "A", jql: "x" }] },
        null,
        2
      )
    );
  });

  it("round-trips into another store with fresh ids", async () => {
    const source = (await emptySetup()).store;
    await source.save({ name: "A", jql: "x" });
    await source.save({ name: "B", jql: "y" });
    const target = await emptySetup();
    target.tick(5000);
    const result = await target.store.importPresets(
      await source.exportPresets(),
      {
        mode: "merge",
      }
    );
    expect(result).toEqual({ ok: true, added: 2, renamed: [] });
    expect(await target.store.list()).toEqual([
      {
        id: "id1",
        name: "A",
        jql: "x",
        createdAt: new Date(T0 + 5000).toISOString(),
        updatedAt: new Date(T0 + 5000).toISOString(),
      },
      expect.objectContaining({ id: "id2", name: "B", jql: "y" }),
    ]);
  });

  it("merges with renaming, including clashes inside the file", async () => {
    const { store } = await emptySetup();
    const mine = await store.save({ name: "A", jql: "mine" });
    await store.setLastUsedId(mine.id);
    const result = await store.importPresets(
      exportOf([
        { name: " a ", jql: " one " },
        { name: "A", jql: "two" },
        { name: "B", jql: "three" },
        { name: "b", jql: "four" },
      ]),
      { mode: "merge" }
    );
    expect(result).toEqual({
      ok: true,
      added: 4,
      renamed: [
        { from: "a", to: "a (2)" },
        { from: "A", to: "A (3)" },
        { from: "b", to: "b (2)" },
      ],
    });
    expect((await store.list()).map((p) => [p.name, p.jql])).toEqual([
      ["A", "mine"],
      ["a (2)", "one"],
      ["A (3)", "two"],
      ["B", "three"],
      ["b (2)", "four"],
    ]);
    expect(await store.getLastUsedId()).toBe(mine.id);
  });

  it("replaces the presets, resets last used and keeps the seeded slugs", async () => {
    const { store, documents } = setup();
    const [first] = await store.list();
    await store.setLastUsedId(first?.id ?? null);
    const result = await store.importPresets(
      exportOf([{ name: "My open sprints", jql: "x" }]),
      { mode: "replace" }
    );
    expect(result).toEqual({ ok: true, added: 1, renamed: [] });
    expect((await store.list()).map((p) => p.name)).toEqual([
      "My open sprints",
    ]);
    const doc = await documents.read();
    expect(doc.lastUsedId).toBeNull();
    expect(doc.seededDefaults).toEqual(["my-open-sprints", "plan-roadmap"]);
  });

  it.each<[string, string, string, string]>([
    ["invalid JSON", "{", "$", "invalid-json"],
    ["a non-object", "[]", "app", "wrong-app"],
    ["another app", exportOf([], { app: "other" }), "app", "wrong-app"],
    [
      "another version",
      exportOf([], { version: 2 }),
      "version",
      "unsupported-version",
    ],
    ["non-array presets", exportOf({}), "presets", "not-an-array"],
  ])("rejects %s", async (_, json, path, code) => {
    const { store, documents } = await emptySetup();
    const before = await documents.read();
    const result = await store.importPresets(json, { mode: "replace" });
    expect(result).toEqual({
      ok: false,
      errors: [{ path, code, message: expect.any(String) }],
    });
    expect(await documents.read()).toEqual(before);
  });

  it("collects every invalid preset and writes nothing", async () => {
    const { store } = await emptySetup();
    await store.save({ name: "Keep", jql: "x" });
    const result = await store.importPresets(
      exportOf([
        { name: "ok", jql: "ok" },
        "x",
        { name: 1, jql: null },
        { name: " ", jql: "" },
        {
          name: "x".repeat(MAX_PRESET_NAME_LENGTH + 1),
          jql: "x".repeat(MAX_PRESET_JQL_LENGTH + 1),
        },
      ]),
      { mode: "replace" }
    );
    expect(result.ok).toBe(false);
    const errors = (result as Extract<ImportResult, { ok: false }>).errors;
    expect(errors.map((e) => [e.path, e.code])).toEqual([
      ["presets[1]", "invalid-preset"],
      ["presets[2].name", "invalid-preset"],
      ["presets[2].jql", "invalid-preset"],
      ["presets[3].name", "invalid-preset"],
      ["presets[3].jql", "invalid-preset"],
      ["presets[4].name", "invalid-preset"],
      ["presets[4].jql", "invalid-preset"],
    ]);
    errors.forEach((e) => expect(e.message).not.toBe(""));
    expect((await store.list()).map((p) => p.name)).toEqual(["Keep"]);
  });

  it("rejects an import that would exceed the cap", async () => {
    const { store } = await emptySetup();
    await store.save({ name: "Keep", jql: "x" });
    const full = Array.from({ length: MAX_PRESETS }, (_, i) => ({
      name: `P${i}`,
      jql: "x",
    }));
    const merged = await store.importPresets(exportOf(full), { mode: "merge" });
    expect(merged).toEqual({
      ok: false,
      errors: [
        { path: "presets", code: "too-many", message: expect.any(String) },
      ],
    });
    expect((await store.list()).map((p) => p.name)).toEqual(["Keep"]);
    const replaced = await store.importPresets(exportOf(full), {
      mode: "replace",
    });
    expect(replaced).toMatchObject({ ok: true, added: MAX_PRESETS });
  });

  it("passes on a failed save", async () => {
    const memory = createMemoryUserDocumentBackend();
    const backend: UserDocumentBackend = {
      load: () => memory.load(),
      save: async () => {
        throw new Error("offline");
      },
    };
    await memory.save({
      version: 1,
      presets: [],
      lastUsedId: null,
      seededDefaults: ["my-open-sprints", "plan-roadmap"],
      settings: null,
    });
    const { store } = setup(globalContext(), createUserDocumentStore(backend));
    await expect(
      store.importPresets(exportOf([{ name: "A", jql: "x" }]), {
        mode: "merge",
      })
    ).rejects.toThrow("offline");
  });
});
