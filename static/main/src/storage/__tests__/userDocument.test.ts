import { createNamespacedStorage } from "../namespacedStorage";
import {
  USER_DOCUMENT_KEY,
  createLocalUserDocumentBackend,
  createMemoryUserDocumentBackend,
  createUserDocumentStore,
  emptyUserDocument,
  parseUserDocument,
  type UserDocument,
  type UserDocumentBackend,
} from "../userDocument";
import { createFakeStorage } from "./fakeStorage";

const preset = (id: string, name = `P ${id}`) => ({
  id,
  name,
  jql: "project = YR",
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
});

describe("parseUserDocument", () => {
  it.each([null, undefined, 5, "x", []])(
    "turns %j into an empty document",
    (raw) => {
      expect(parseUserDocument(raw)).toEqual(emptyUserDocument());
    }
  );

  it("keeps a valid document", () => {
    const doc: UserDocument = {
      version: 1,
      presets: [preset("a"), preset("b")],
      lastUsedId: "b",
      seededDefaults: ["my-open-sprints"],
      settings: { maxIssues: 10 },
    };
    expect(parseUserDocument(doc)).toEqual(doc);
  });

  it("drops malformed presets and duplicate ids, and extra fields", () => {
    const doc = parseUserDocument({
      version: 7,
      presets: [
        preset("a"),
        { ...preset("b"), extra: true },
        preset("a", "dupe"),
        { ...preset("c"), jql: 1 },
        { ...preset(""), name: "no id" },
        "x",
      ],
      lastUsedId: "a",
      seededDefaults: ["x", 1, "x", "y"],
    });
    expect(doc.version).toBe(1);
    expect(doc.presets).toEqual([preset("a"), preset("b")]);
    expect(doc.lastUsedId).toBe("a");
    expect(doc.seededDefaults).toEqual(["x", "y"]);
    expect(doc.settings).toBeNull();
  });

  it("resets a lastUsedId that points nowhere, and non-array lists", () => {
    const doc = parseUserDocument({
      presets: "x",
      lastUsedId: "gone",
      seededDefaults: "x",
      settings: { a: 1 },
    });
    expect(doc).toEqual({ ...emptyUserDocument(), settings: { a: 1 } });
    expect(parseUserDocument({ lastUsedId: 5 }).lastUsedId).toBeNull();
  });
});

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createUserDocumentStore", () => {
  it("loads once, heals the loaded value and returns copies", async () => {
    const backend: UserDocumentBackend = {
      load: vi.fn(async () => ({ presets: [preset("a"), "bad"] })),
      save: vi.fn(async () => undefined),
    };
    const store = createUserDocumentStore(backend);
    const first = await store.read();
    expect(first.presets).toEqual([preset("a")]);
    first.presets.length = 0;
    expect((await store.read()).presets).toHaveLength(1);
    expect(backend.load).toHaveBeenCalledTimes(1);
    expect(backend.save).not.toHaveBeenCalled();
  });

  it("applies updates by mutation or by returning a new document", async () => {
    const backend = createMemoryUserDocumentBackend();
    const store = createUserDocumentStore(backend);
    await store.update((doc) => {
      doc.presets.push(preset("a"));
    });
    const result = await store.update((doc) => ({ ...doc, lastUsedId: "a" }));
    expect(result.lastUsedId).toBe("a");
    expect(await backend.load()).toEqual({
      ...emptyUserDocument(),
      presets: [preset("a")],
      lastUsedId: "a",
    });
    const reloaded = createUserDocumentStore(backend);
    expect((await reloaded.read()).lastUsedId).toBe("a");
  });

  it("serialises concurrent updates so none is lost", async () => {
    const saves: UserDocument[] = [];
    const gate = deferred();
    const backend: UserDocumentBackend = {
      load: async () => undefined,
      save: async (doc) => {
        if (saves.length === 0) await gate.promise;
        saves.push(doc);
      },
    };
    const store = createUserDocumentStore(backend);
    const one = store.update((doc) => {
      doc.presets.push(preset("a"));
    });
    const two = store.update((doc) => {
      doc.settings = { maxIssues: 5 };
    });
    const read = store.read();
    gate.resolve();
    await Promise.all([one, two]);
    expect(saves).toHaveLength(2);
    expect(saves[1]?.presets).toEqual([preset("a")]);
    expect(saves[1]?.settings).toEqual({ maxIssues: 5 });
    expect((await read).settings).toEqual({ maxIssues: 5 });
  });

  it("rolls back when a save fails, and keeps going", async () => {
    let fail = true;
    const backend: UserDocumentBackend = {
      load: async () => ({ presets: [preset("a")] }),
      save: async () => {
        if (fail) throw new Error("offline");
      },
    };
    const store = createUserDocumentStore(backend);
    await expect(
      store.update((doc) => {
        doc.presets = [];
      })
    ).rejects.toThrow("offline");
    expect((await store.read()).presets).toEqual([preset("a")]);
    fail = false;
    const next = await store.update((doc) => {
      doc.lastUsedId = "a";
    });
    expect(next.presets).toEqual([preset("a")]);
    expect(next.lastUsedId).toBe("a");
  });

  it("rejects when mutate throws and leaves the document alone", async () => {
    const backend = createMemoryUserDocumentBackend();
    const save = vi.spyOn(backend, "save");
    const store = createUserDocumentStore(backend);
    await expect(
      store.update((doc) => {
        doc.lastUsedId = "x";
        throw new Error("nope");
      })
    ).rejects.toThrow("nope");
    expect(save).not.toHaveBeenCalled();
    expect((await store.read()).lastUsedId).toBeNull();
  });

  it("retries a failed load on the next call", async () => {
    let calls = 0;
    const backend: UserDocumentBackend = {
      load: async () => {
        calls += 1;
        if (calls === 1) throw new Error("network");
        return { seededDefaults: ["x"] };
      },
      save: async () => undefined,
    };
    const store = createUserDocumentStore(backend);
    await expect(store.read()).rejects.toThrow("network");
    expect((await store.read()).seededDefaults).toEqual(["x"]);
    expect(calls).toBe(2);
  });
});

describe("createLocalUserDocumentBackend", () => {
  it("keeps the document under user_document", async () => {
    const fake = createFakeStorage();
    const storage = createNamespacedStorage({
      backend: fake,
      cloudId: "c",
      accountId: "a",
    });
    const backend = createLocalUserDocumentBackend(storage);
    expect(await backend.load()).toBeUndefined();
    const doc = { ...emptyUserDocument(), seededDefaults: ["x"] };
    await backend.save(doc);
    expect(
      JSON.parse(fake.data.get(`you-ranker:v1:c:a:${USER_DOCUMENT_KEY}`) ?? "")
    ).toEqual(doc);
    expect(await backend.load()).toEqual(doc);
  });
});

describe("createMemoryUserDocumentBackend", () => {
  it("copies on save and load", async () => {
    const backend = createMemoryUserDocumentBackend();
    expect(await backend.load()).toBeUndefined();
    const doc = emptyUserDocument();
    await backend.save(doc);
    doc.seededDefaults.push("x");
    expect(await backend.load()).toEqual(emptyUserDocument());
  });
});
