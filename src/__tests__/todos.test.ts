import {
  createTodoResolvers,
  KeyValueStore,
  MAX_TITLE_LENGTH,
  storageKey,
  type Todo,
} from "../todos";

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
const FIXED_NOW = new Date("2026-01-02T03:04:05.000Z");

describe("createTodoResolvers", () => {
  let store: MemoryStore;
  let resolvers: ReturnType<typeof createTodoResolvers>;
  let nextId: number;

  beforeEach(() => {
    store = new MemoryStore();
    nextId = 0;
    resolvers = createTodoResolvers(store, {
      now: () => FIXED_NOW,
      newId: () => `id-${++nextId}`,
    });
  });

  const add = (title: string, context: unknown = ALICE) =>
    resolvers.addTodo({ payload: { title }, context });

  describe("getTodos", () => {
    it("returns [] when nothing is stored", async () => {
      await expect(resolvers.getTodos({ context: ALICE })).resolves.toEqual([]);
    });

    it("returns the stored list", async () => {
      await add("Buy milk");
      await expect(resolvers.getTodos({ context: ALICE })).resolves.toEqual([
        {
          id: "id-1",
          title: "Buy milk",
          done: false,
          createdAt: FIXED_NOW.toISOString(),
        },
      ]);
    });
  });

  describe("addTodo", () => {
    it("appends a trimmed todo with injected id and timestamp", async () => {
      await add("First");
      const todos = await add("  Second  ");
      expect(todos).toEqual([
        {
          id: "id-1",
          title: "First",
          done: false,
          createdAt: "2026-01-02T03:04:05.000Z",
        },
        {
          id: "id-2",
          title: "Second",
          done: false,
          createdAt: "2026-01-02T03:04:05.000Z",
        },
      ]);
      expect(store.data.get(storageKey("alice"))).toEqual(todos);
    });

    it("accepts a title of exactly the maximum length", async () => {
      const title = "x".repeat(MAX_TITLE_LENGTH);
      await expect(add(title)).resolves.toHaveLength(1);
    });

    it.each([
      ["empty", ""],
      ["blank", "   "],
      ["too long", "x".repeat(MAX_TITLE_LENGTH + 1)],
      ["not a string", 42 as unknown as string],
    ])("rejects a %s title", async (_, title) => {
      await expect(add(title)).rejects.toThrow(/Invalid todo title/);
      expect(store.data.size).toBe(0);
    });

    it("rejects a missing payload", async () => {
      await expect(resolvers.addTodo({ context: ALICE })).rejects.toThrow(
        /missing payload/
      );
    });

    it("uses crypto.randomUUID and the real clock by default", async () => {
      const defaults = createTodoResolvers(new MemoryStore());
      const [todo] = await defaults.addTodo({
        payload: { title: "x" },
        context: ALICE,
      });
      expect(todo?.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      );
      expect(Number.isNaN(Date.parse(todo?.createdAt ?? ""))).toBe(false);
    });
  });

  describe("updateTodo", () => {
    beforeEach(async () => {
      await add("One");
      await add("Two");
    });

    it("toggles done", async () => {
      const todos = await resolvers.updateTodo({
        payload: { id: "id-2", done: true },
        context: ALICE,
      });
      expect(todos.map((t) => [t.id, t.done])).toEqual([
        ["id-1", false],
        ["id-2", true],
      ]);
    });

    it("renames, trimming the title, and keeps done", async () => {
      await resolvers.updateTodo({
        payload: { id: "id-1", done: true },
        context: ALICE,
      });
      const todos = await resolvers.updateTodo({
        payload: { id: "id-1", title: "  Uno " },
        context: ALICE,
      });
      expect(todos[0]).toMatchObject({ id: "id-1", title: "Uno", done: true });
    });

    it("rejects an unknown id", async () => {
      await expect(
        resolvers.updateTodo({
          payload: { id: "nope", done: true },
          context: ALICE,
        })
      ).rejects.toThrow("Todo not found: nope");
    });

    it("rejects a missing id", async () => {
      await expect(
        resolvers.updateTodo({ payload: { done: true }, context: ALICE })
      ).rejects.toThrow(/missing todo id/);
    });

    it("rejects an invalid title", async () => {
      await expect(
        resolvers.updateTodo({
          payload: { id: "id-1", title: " " },
          context: ALICE,
        })
      ).rejects.toThrow(/Invalid todo title/);
    });

    it("rejects a non-boolean done", async () => {
      await expect(
        resolvers.updateTodo({
          payload: { id: "id-1", done: "yes" as unknown as boolean },
          context: ALICE,
        })
      ).rejects.toThrow(/done must be a boolean/);
    });

    it("rejects a missing payload", async () => {
      await expect(resolvers.updateTodo({ context: ALICE })).rejects.toThrow(
        /missing payload/
      );
    });
  });

  describe("deleteTodo", () => {
    it("removes the todo and keeps the others in order", async () => {
      await add("One");
      await add("Two");
      await add("Three");
      const todos = await resolvers.deleteTodo({
        payload: { id: "id-2" },
        context: ALICE,
      });
      expect(todos.map((t) => t.title)).toEqual(["One", "Three"]);
    });

    it("rejects an unknown id", async () => {
      await expect(
        resolvers.deleteTodo({ payload: { id: "nope" }, context: ALICE })
      ).rejects.toThrow("Todo not found: nope");
    });

    it("rejects a missing payload", async () => {
      await expect(resolvers.deleteTodo({ context: ALICE })).rejects.toThrow(
        /missing payload/
      );
    });
  });

  describe("clearCompleted", () => {
    it("removes only the done todos", async () => {
      await add("One");
      await add("Two");
      await add("Three");
      await resolvers.updateTodo({
        payload: { id: "id-1", done: true },
        context: ALICE,
      });
      await resolvers.updateTodo({
        payload: { id: "id-3", done: true },
        context: ALICE,
      });
      const todos: Todo[] = await resolvers.clearCompleted({ context: ALICE });
      expect(todos.map((t) => t.title)).toEqual(["Two"]);
      await expect(resolvers.getTodos({ context: ALICE })).resolves.toEqual(
        todos
      );
    });

    it("returns [] for an empty list", async () => {
      await expect(
        resolvers.clearCompleted({ context: ALICE })
      ).resolves.toEqual([]);
    });
  });

  it("keeps each account's list separate", async () => {
    await add("Alice's", ALICE);
    await add("Bob's", BOB);
    await expect(resolvers.getTodos({ context: ALICE })).resolves.toEqual([
      expect.objectContaining({ title: "Alice's" }),
    ]);
    await expect(resolvers.getTodos({ context: BOB })).resolves.toEqual([
      expect.objectContaining({ title: "Bob's" }),
    ]);
    await expect(
      resolvers.deleteTodo({ payload: { id: "id-1" }, context: BOB })
    ).rejects.toThrow("Todo not found: id-1");
  });

  it.each([
    ["no context", undefined],
    ["null context", null],
    ["no accountId", {}],
    ["empty accountId", { accountId: "" }],
    ["non-string accountId", { accountId: 7 }],
  ])("rejects a request with %s", async (_, context) => {
    await expect(resolvers.getTodos({ context })).rejects.toThrow(
      "Missing accountId in resolver context"
    );
    await expect(
      resolvers.addTodo({ payload: { title: "x" }, context })
    ).rejects.toThrow("Missing accountId in resolver context");
    await expect(resolvers.clearCompleted({ context })).rejects.toThrow(
      "Missing accountId in resolver context"
    );
    expect(store.data.size).toBe(0);
  });
});
