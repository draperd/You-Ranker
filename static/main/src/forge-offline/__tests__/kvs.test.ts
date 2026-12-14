import {
  createLocalStorageKvs,
  createMemoryKvs,
  createOfflineHost,
  installOfflineHost,
  resetOfflineStorage,
} from "..";

type ForgeOfflineGlobal = typeof globalThis & {
  __forgeOffline?: Record<string, unknown>;
};

beforeEach(() => {
  localStorage.clear();
});

describe("createLocalStorageKvs", () => {
  it("sets, gets and deletes values under forge-offline:kvs:", async () => {
    const kvs = createLocalStorageKvs();
    await kvs.set("boardId:1", { a: [1] });
    expect(localStorage.getItem("forge-offline:kvs:boardId:1")).toBe(
      JSON.stringify({ a: [1] })
    );
    expect(await kvs.get("boardId:1")).toEqual({ a: [1] });
    await kvs.delete("boardId:1");
    expect(await kvs.get("boardId:1")).toBeUndefined();
    expect(localStorage.getItem("forge-offline:kvs:boardId:1")).toBeNull();
  });

  it("returns undefined for a missing key", async () => {
    expect(await createLocalStorageKvs().get("nope")).toBeUndefined();
  });

  it("stores falsy values", async () => {
    const kvs = createLocalStorageKvs();
    await kvs.set("zero", 0);
    await kvs.set("empty", "");
    expect(await kvs.get("zero")).toBe(0);
    expect(await kvs.get("empty")).toBe("");
  });

  it("persists across instances (i.e. reloads)", async () => {
    await createLocalStorageKvs().set("k", "v");
    expect(await createLocalStorageKvs().get("k")).toBe("v");
  });

  it("honours a custom namespace", async () => {
    await createLocalStorageKvs({ namespace: "ns:" }).set("k", 1);
    expect(localStorage.getItem("ns:k")).toBe("1");
  });
});

describe("resetOfflineStorage", () => {
  it("clears only the namespaced keys", async () => {
    const kvs = createLocalStorageKvs();
    await kvs.set("a", 1);
    await kvs.set("b", 2);
    await kvs.set("c", 3);
    localStorage.setItem("unrelated", "keep");
    localStorage.setItem("boardId:1", "old");

    resetOfflineStorage();

    expect(await kvs.get("a")).toBeUndefined();
    expect(await kvs.get("b")).toBeUndefined();
    expect(await kvs.get("c")).toBeUndefined();
    expect(localStorage.getItem("unrelated")).toBe("keep");
    expect(localStorage.getItem("boardId:1")).toBe("old");
    expect(localStorage.length).toBe(2);
  });
});

describe("createMemoryKvs", () => {
  it("sets, gets and deletes values", async () => {
    const kvs = createMemoryKvs();
    expect(await kvs.get("k")).toBeUndefined();
    await kvs.set("k", { a: 1 });
    expect(await kvs.get("k")).toEqual({ a: 1 });
    await kvs.delete("k");
    expect(await kvs.get("k")).toBeUndefined();
    expect(localStorage.length).toBe(0);
  });

  it("copies values on set and get", async () => {
    const kvs = createMemoryKvs();
    const value = { list: [1] };
    await kvs.set("k", value);
    value.list.push(2);
    const read = await kvs.get<{ list: number[] }>("k");
    expect(read).toEqual({ list: [1] });
    read?.list.push(3);
    expect(await kvs.get("k")).toEqual({ list: [1] });
  });
});

describe("installOfflineHost", () => {
  const g = globalThis as ForgeOfflineGlobal;
  const host = createOfflineHost({ context: {}, routes: [], resolvers: {} });

  afterEach(() => {
    delete g.__forgeOffline;
  });

  it("exposes window.__forgeOffline.resetOfflineStorage", async () => {
    installOfflineHost(host);
    await createLocalStorageKvs().set("k", 1);
    const reset = (window as ForgeOfflineGlobal).__forgeOffline
      ?.resetOfflineStorage as () => void;
    expect(reset).toBe(resetOfflineStorage);
    reset();
    expect(localStorage.length).toBe(0);
  });

  it("merges into an existing window.__forgeOffline", () => {
    const other = () => {};
    g.__forgeOffline = { other };
    installOfflineHost(host);
    expect(g.__forgeOffline).toMatchObject({ other, resetOfflineStorage });
  });
});
