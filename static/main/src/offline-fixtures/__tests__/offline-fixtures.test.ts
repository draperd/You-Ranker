import { storageKey, type Todo } from "@backend/todos";
import { createOfflineHost, resetOfflineStorage } from "../../forge-offline";
import type { HostFetchResult, OfflineEnv } from "../../forge-offline";
import app from "..";
import { context } from "../context";
import { myself } from "../routes";

// The offline fixtures through the real harness: the app's own resolvers
// (src/todos.ts) on the localStorage KVS, the mock REST routes and the
// module context, exactly as `npm run start:offline` serves them.

const KVS_PREFIX = "forge-offline:kvs:";
const kvsKey = (accountId: string) => KVS_PREFIX + storageKey(accountId);

const host = createOfflineHost(app);

const fetchProduct = (restPath: string) =>
  host.callBridge("fetchProduct", {
    product: "jira",
    restPath,
    fetchRequestInit: { headers: [] },
    isMultipartFormData: false,
  }) as Promise<HostFetchResult>;

const invoke = (functionKey: string, payload?: unknown) =>
  host.callBridge("invoke", { functionKey, payload }) as Promise<Todo[]>;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe("resolvers", () => {
  it("adds a todo and reads it back from the localStorage KVS", async () => {
    const added = await invoke("addTodo", { title: "Buy milk" });
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ title: "Buy milk", done: false });
    expect(await invoke("getTodos")).toEqual(added);
    expect(localStorage.getItem(kvsKey("offline-user-1"))).not.toBeNull();
  });

  it("reaches updateTodo, deleteTodo and clearCompleted", async () => {
    await invoke("addTodo", { title: "Buy milk" });
    const [milk, bread] = await invoke("addTodo", { title: "Buy bread" });
    if (!milk || !bread) throw new Error("expected two todos");

    const toggled = await invoke("updateTodo", { id: milk.id, done: true });
    expect(toggled.find((t) => t.id === milk.id)?.done).toBe(true);

    const renamed = await invoke("updateTodo", {
      id: bread.id,
      title: "Buy rye bread",
    });
    expect(renamed.find((t) => t.id === bread.id)?.title).toBe("Buy rye bread");

    const cleared = await invoke("clearCompleted");
    expect(cleared.map((t) => t.id)).toEqual([bread.id]);

    expect(await invoke("deleteTodo", { id: bread.id })).toEqual([]);
    expect(await invoke("getTodos")).toEqual([]);
  });

  it("rejects an invalid title", async () => {
    await expect(invoke("addTodo", { title: "  " })).rejects.toThrow(
      /Invalid todo title/
    );
    expect(await invoke("getTodos")).toEqual([]);
  });

  it("rejects an unknown function key", async () => {
    await expect(invoke("nope")).rejects.toThrow(
      "Resolver has no definition for 'nope'."
    );
  });
});

describe("per-user isolation", () => {
  it("keeps each ?accountId= list separate", async () => {
    sessionStorage.clear();
    const other = createOfflineHost(app, {
      search: () => "?accountId=someone-else",
      storage: sessionStorage,
    } as unknown as OfflineEnv);
    const otherInvoke = (functionKey: string, payload?: unknown) =>
      other.callBridge("invoke", { functionKey, payload }) as Promise<Todo[]>;

    await invoke("addTodo", { title: "Mine" });
    expect(await otherInvoke("getTodos")).toEqual([]);

    await otherInvoke("addTodo", { title: "Theirs" });
    expect(localStorage.getItem(kvsKey("someone-else"))).not.toBeNull();
    expect((await invoke("getTodos")).map((t) => t.title)).toEqual(["Mine"]);
  });

  it("keeps a resolverContext accountId's list separate", async () => {
    const other = createOfflineHost({
      ...app,
      resolverContext: { accountId: "rc-user" },
    });
    const otherInvoke = (functionKey: string, payload?: unknown) =>
      other.callBridge("invoke", { functionKey, payload }) as Promise<Todo[]>;

    await invoke("addTodo", { title: "Mine" });
    expect(await otherInvoke("getTodos")).toEqual([]);

    await otherInvoke("addTodo", { title: "Theirs" });
    expect(localStorage.getItem(kvsKey("rc-user"))).not.toBeNull();
    expect((await invoke("getTodos")).map((t) => t.title)).toEqual(["Mine"]);
  });
});

describe("routes", () => {
  it("serves /rest/api/3/myself as the offline user", async () => {
    const result = await fetchProduct("/rest/api/3/myself");
    expect(result.status).toBe(200);
    const body = JSON.parse(result.body ?? "null") as typeof myself;
    expect(body.displayName).toBe("Offline Olive");
    expect(body.accountId).toBe(context.accountId);
  });

  it("answers 404 for an unmapped path", async () => {
    const result = await fetchProduct("/rest/api/3/nope");
    expect(result.status).toBe(404);
  });
});

describe("getContext", () => {
  it("is the manifest's jira:globalPage module for the offline user", async () => {
    expect(await host.callBridge("getContext")).toMatchObject({
      accountId: "offline-user-1",
      moduleKey: "todo-global-page",
      extension: { type: "jira:globalPage" },
    });
  });
});

describe("resetOfflineStorage", () => {
  it("removes the offline KVS keys and leaves others alone", async () => {
    await invoke("addTodo", { title: "Buy milk" });
    localStorage.setItem("unrelated", "keep me");

    resetOfflineStorage();

    expect(localStorage.getItem(kvsKey("offline-user-1"))).toBeNull();
    expect(localStorage.getItem("unrelated")).toBe("keep me");
    expect(await invoke("getTodos")).toEqual([]);
  });
});
