import {
  createUserDocumentResolvers,
  DEFAULT_MAX_DOCUMENT_BYTES,
  KeyValueStore,
  userDocumentKey,
  utf8Length,
} from "../userDocuments";

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.data.get(key) as T | undefined;
  }

  async set<T = unknown>(key: string, value: T): Promise<void> {
    this.data.set(key, value);
  }
}

const ALICE = { accountId: "alice" };
const BOB = { accountId: "bob" };

const doc = (extra: Record<string, unknown> = {}) => ({
  version: 1,
  presets: [],
  lastUsedId: null,
  seededDefaults: [],
  settings: null,
  ...extra,
});

describe("userDocumentKey", () => {
  it("namespaces by app, schema version and account", () => {
    expect(userDocumentKey("alice")).toBe("you-ranker:v1:user:alice");
  });
});

describe("utf8Length", () => {
  it.each([
    ["", 0],
    ["abc", 3],
    ["é", 2],
    ["€", 3],
    ["😀", 4],
    ["aé€😀", 10],
  ])("counts %j as %i bytes", (text, bytes) => {
    expect(utf8Length(text)).toBe(bytes);
  });
});

describe("createUserDocumentResolvers", () => {
  let store: MemoryStore;
  let resolvers: ReturnType<typeof createUserDocumentResolvers>;

  beforeEach(() => {
    store = new MemoryStore();
    resolvers = createUserDocumentResolvers(store);
  });

  describe("getUserDocument", () => {
    it("returns a null document when nothing is stored", async () => {
      await expect(
        resolvers.getUserDocument({ context: ALICE })
      ).resolves.toEqual({ document: null });
    });

    it("returns whatever is stored, unvalidated", async () => {
      store.data.set(userDocumentKey("alice"), "junk");
      await expect(
        resolvers.getUserDocument({ context: ALICE })
      ).resolves.toEqual({ document: "junk" });
    });
  });

  describe("putUserDocument", () => {
    it("stores the document under the user's key and round-trips it", async () => {
      const document = doc({ settings: { maxIssues: 10 } });
      await expect(
        resolvers.putUserDocument({ payload: { document }, context: ALICE })
      ).resolves.toEqual({ ok: true });
      expect(Array.from(store.data.keys())).toEqual([userDocumentKey("alice")]);
      await expect(
        resolvers.getUserDocument({ context: ALICE })
      ).resolves.toEqual({ document });
    });

    it("keeps each account's document apart", async () => {
      await resolvers.putUserDocument({
        payload: { document: doc({ lastUsedId: "a" }) },
        context: ALICE,
      });
      await resolvers.putUserDocument({
        payload: { document: doc({ lastUsedId: "b" }) },
        context: BOB,
      });
      expect(
        (await resolvers.getUserDocument({ context: ALICE })).document
      ).toMatchObject({ lastUsedId: "a" });
      expect(
        (await resolvers.getUserDocument({ context: BOB })).document
      ).toMatchObject({ lastUsedId: "b" });
    });

    it("ignores an accountId in the payload", async () => {
      await resolvers.putUserDocument({
        payload: { document: doc(), accountId: "bob" } as never,
        context: ALICE,
      });
      expect(Array.from(store.data.keys())).toEqual([userDocumentKey("alice")]);
      await expect(
        resolvers.getUserDocument({
          payload: { accountId: "bob" },
          context: ALICE,
        })
      ).resolves.toEqual({ document: doc() });
    });

    it.each([
      ["a string", "doc", "expected an object"],
      ["null", null, "expected an object"],
      ["an array", [1], "expected an object"],
      ["a missing document", undefined, "expected an object"],
      ["a wrong version", doc({ version: 2 }), "expected version 1"],
      ["no version", { presets: [] }, "expected version 1"],
    ])("rejects %s", async (_label, document, reason) => {
      await expect(
        resolvers.putUserDocument({ payload: { document }, context: ALICE })
      ).rejects.toThrow(`Invalid user document: ${reason}`);
      expect(store.data.size).toBe(0);
    });

    it.each([
      ["no payload", undefined],
      ["a null payload", null],
      ["a non-object payload", "doc"],
    ])("rejects %s", async (_label, payload) => {
      await expect(
        resolvers.putUserDocument({ payload: payload as never, context: ALICE })
      ).rejects.toThrow("Invalid user document: missing payload");
      expect(store.data.size).toBe(0);
    });

    it("rejects a document over maxBytes, counted in UTF-8 bytes", async () => {
      const small = createUserDocumentResolvers(store, { maxBytes: 24 });
      const atLimit = { version: 1, s: "éé" }; // 20 characters, 24 bytes
      const over = { version: 1, s: "ééé" }; // 21 characters, 26 bytes
      await expect(
        small.putUserDocument({
          payload: { document: atLimit },
          context: ALICE,
        })
      ).resolves.toEqual({ ok: true });
      await expect(
        small.putUserDocument({ payload: { document: over }, context: ALICE })
      ).rejects.toThrow(
        "Invalid user document: 26 bytes exceeds the 24-byte limit"
      );
      expect(store.data.get(userDocumentKey("alice"))).toEqual(atLimit);
    });

    it("defaults to a limit under the 240 KiB KVS value limit", async () => {
      expect(DEFAULT_MAX_DOCUMENT_BYTES).toBeLessThan(240 * 1024);
      const huge = doc({ settings: "x".repeat(DEFAULT_MAX_DOCUMENT_BYTES) });
      await expect(
        resolvers.putUserDocument({
          payload: { document: huge },
          context: ALICE,
        })
      ).rejects.toThrow("Invalid user document:");
    });
  });

  describe.each([
    ["no request", undefined],
    ["no context", {}],
    ["a null context", { context: null }],
    ["an empty accountId", { context: { accountId: "" } }],
    ["a non-string accountId", { context: { accountId: 42 } }],
  ])("with %s", (_label, req) => {
    it("getUserDocument rejects", async () => {
      await expect(resolvers.getUserDocument(req as never)).rejects.toThrow(
        "Missing accountId in resolver context"
      );
    });

    it("putUserDocument rejects without storing", async () => {
      await expect(
        resolvers.putUserDocument({
          ...(req ?? {}),
          payload: { document: doc() },
        } as never)
      ).rejects.toThrow("Missing accountId in resolver context");
      expect(store.data.size).toBe(0);
    });
  });
});
