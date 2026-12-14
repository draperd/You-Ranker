import type { Invoke } from "../../forge";
import { createFakeForgeClient } from "../../test-support/fakeForgeClient";
import {
  GET_USER_DOCUMENT,
  PUT_USER_DOCUMENT,
  createForgeAppStorage,
  createInvokeUserDocumentBackend,
  type RankerSettings,
} from "..";
import { emptyUserDocument } from "../userDocument";
import { createFakeStorage, projectContext } from "./fakeStorage";

const settingsDefaults: RankerSettings = {
  linkTypeNames: ["Blocks"],
  todoStrategy: "dates",
  inversionPolicy: "pullBlockerUp",
  todoStartDateField: null,
  todoEndDateField: "duedate",
  maxIssues: 500,
};

const fakeInvoke = (impl: (key: string, payload?: unknown) => unknown) =>
  vi.fn(async (key: string, payload?: unknown) => impl(key, payload));

describe("createInvokeUserDocumentBackend", () => {
  it("loads the resolver's document", async () => {
    const document = emptyUserDocument();
    const invoke = fakeInvoke(() => ({ document }));
    const backend = createInvokeUserDocumentBackend(
      invoke as unknown as Invoke
    );
    await expect(backend.load()).resolves.toEqual(document);
    expect(invoke).toHaveBeenCalledWith(GET_USER_DOCUMENT);
  });

  it("loads null when nothing is stored", async () => {
    const backend = createInvokeUserDocumentBackend(
      fakeInvoke(() => ({ document: null })) as unknown as Invoke
    );
    await expect(backend.load()).resolves.toBeNull();
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "junk"],
    ["an object without document", { ok: true }],
  ])("loads undefined for a malformed answer (%s)", async (_label, answer) => {
    const backend = createInvokeUserDocumentBackend(
      fakeInvoke(() => answer) as unknown as Invoke
    );
    await expect(backend.load()).resolves.toBeUndefined();
  });

  it("saves through putUserDocument", async () => {
    const invoke = fakeInvoke(() => ({ ok: true }));
    const backend = createInvokeUserDocumentBackend(
      invoke as unknown as Invoke
    );
    const doc = emptyUserDocument();
    await backend.save(doc);
    expect(invoke).toHaveBeenCalledWith(PUT_USER_DOCUMENT, { document: doc });
  });

  it("propagates errors", async () => {
    const backend = createInvokeUserDocumentBackend(
      fakeInvoke(() => {
        throw new Error("offline");
      }) as unknown as Invoke
    );
    await expect(backend.load()).rejects.toThrow("offline");
    await expect(backend.save(emptyUserDocument())).rejects.toThrow("offline");
  });
});

describe("createForgeAppStorage", () => {
  const create = (
    client: Parameters<typeof createForgeAppStorage>[0]["client"]
  ) => {
    const backend = createFakeStorage();
    const storage = createForgeAppStorage({
      client,
      context: projectContext("YR", { cloudId: "site", accountId: "me" }),
      settingsDefaults,
      backend,
      newId: () => "fixed",
      now: () => 0,
    });
    return { storage, backend };
  };

  it("keeps presets and settings behind the resolver and caches locally", async () => {
    const fake = createFakeForgeClient();
    const { storage, backend } = create(fake.client);

    const [preset] = await storage.presets.list();
    expect(preset).toMatchObject({ id: "fixed", name: "Current sprint (YR)" });
    expect(fake.userDocument).toMatchObject({
      version: 1,
      presets: [{ id: "fixed" }],
    });
    // The user document isn't in localStorage; the caches still are.
    expect(Array.from(backend.data.keys())).toEqual([]);
    storage.statusCategories.set({
      "1": { name: "To Do", categoryKey: "new" },
    });
    expect(backend.data.has("you-ranker:v1:site:me:status_category_map")).toBe(
      true
    );

    // A second tab (or a reload) reads the same document from the resolver.
    const again = create(fake.client).storage;
    expect(await again.presets.list()).toEqual(await storage.presets.list());
  });

  it("leaves the document unchanged when the save fails", async () => {
    const fake = createFakeForgeClient();
    const { storage } = create(fake.client);
    const before = await storage.presets.list();
    const stored = fake.userDocument;

    vi.mocked(fake.client.invoke).mockRejectedValueOnce(
      new Error("Invalid user document: too big")
    );
    await expect(
      storage.presets.save({ name: "Mine", jql: "project = YR" })
    ).rejects.toThrow("Invalid user document: too big");

    expect(await storage.presets.list()).toEqual(before);
    expect(fake.userDocument).toEqual(stored);
  });
});
