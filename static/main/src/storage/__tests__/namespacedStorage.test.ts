import {
  PROBE_KEY,
  createMemoryBackend,
  createNamespacedStorage,
  detectBackend,
  isQuotaError,
  type StorageProblem,
} from "../namespacedStorage";
import { createFakeStorage, quotaError, securityError } from "./fakeStorage";

const isNumber = (v: unknown): v is number => typeof v === "number";
const isAnything = (v: unknown): v is unknown => true;

function setup(evictableKeys: string[] = ["cache"]) {
  const fake = createFakeStorage();
  const problems: StorageProblem[] = [];
  const storage = createNamespacedStorage({
    backend: fake,
    cloudId: "c1",
    accountId: "a1",
    evictableKeys,
    onProblem: (p) => problems.push(p),
  });
  return { fake, problems, storage };
}

describe("createMemoryBackend", () => {
  it("implements getItem/setItem/removeItem/key/length", () => {
    const m = createMemoryBackend();
    expect(m.getItem("a")).toBeNull();
    m.setItem("a", "1");
    m.setItem("b", "2");
    expect(m.length).toBe(2);
    expect(m.key(0)).toBe("a");
    expect(m.key(1)).toBe("b");
    expect(m.key(2)).toBeNull();
    expect(m.getItem("a")).toBe("1");
    m.removeItem("a");
    expect(m.getItem("a")).toBeNull();
    expect(m.length).toBe(1);
  });
});

describe("detectBackend", () => {
  it("returns jsdom's localStorage and leaves no probe key behind", () => {
    expect(detectBackend()).toBe(window.localStorage);
    expect(localStorage.getItem(PROBE_KEY)).toBeNull();
  });

  it("returns a working storage from the getter", () => {
    const fake = createFakeStorage();
    expect(detectBackend(() => fake)).toBe(fake);
    expect(fake.data.size).toBe(0);
  });

  it("returns null when access throws a SecurityError", () => {
    expect(
      detectBackend(() => {
        throw securityError();
      })
    ).toBeNull();
  });

  it("returns null when storage is absent", () => {
    expect(detectBackend(() => undefined)).toBeNull();
    expect(detectBackend(() => null)).toBeNull();
  });

  it("returns null when the probe write fails", () => {
    const fake = createFakeStorage();
    fake.failSets.push(quotaError());
    expect(detectBackend(() => fake)).toBeNull();
  });
});

describe("isQuotaError", () => {
  it("recognises the quota errors of each browser", () => {
    expect(isQuotaError(quotaError())).toBe(true);
    expect(
      isQuotaError(new DOMException("x", "NS_ERROR_DOM_QUOTA_REACHED"))
    ).toBe(true);
    expect(isQuotaError(securityError())).toBe(false);
    expect(isQuotaError(new Error("QuotaExceededError"))).toBe(false);
  });
});

describe("createNamespacedStorage", () => {
  it("isolates every site and user under its own prefix", () => {
    const fake = createFakeStorage();
    const stores = ["c1", "c2"].flatMap((cloudId) =>
      ["a1", "a2"].map((accountId) =>
        createNamespacedStorage({ backend: fake, cloudId, accountId })
      )
    );
    stores.forEach((s, i) => s.setJSON("k", i));
    stores.forEach((s, i) => expect(s.getJSON("k", isNumber)).toBe(i));
    expect(stores[0]?.prefix).toBe("you-ranker:v1:c1:a1:");
    expect(fake.data.get("you-ranker:v1:c2:a2:k")).toBe("3");
    expect(fake.data.size).toBe(4);
  });

  it("clearAll removes only its own prefix", () => {
    const fake = createFakeStorage({
      other: "x",
      "you-ranker:v1:c1:a2:k": "1",
      "you-ranker:v1:c1:a1:": "0",
    });
    const s = createNamespacedStorage({
      backend: fake,
      cloudId: "c1",
      accountId: "a1",
    });
    s.setJSON("a", 1);
    s.setJSON("b", 2);
    s.clearAll();
    expect(Array.from(fake.data.keys()).sort()).toEqual([
      "other",
      "you-ranker:v1:c1:a2:k",
    ]);
  });

  it("round-trips JSON, removes on undefined and returns undefined when missing", () => {
    const { storage, fake } = setup();
    expect(storage.isPersistent).toBe(true);
    expect(storage.getJSON("k", isAnything)).toBeUndefined();
    storage.setJSON("k", { a: [1] });
    expect(storage.getJSON("k", isAnything)).toEqual({ a: [1] });
    storage.setJSON("k", undefined);
    expect(fake.data.size).toBe(0);
    storage.setJSON("k", 1);
    storage.remove("k");
    expect(fake.data.size).toBe(0);
  });

  it("heals corrupt JSON", () => {
    const { storage, fake, problems } = setup();
    fake.data.set("you-ranker:v1:c1:a1:k", "{nope");
    expect(storage.getJSON("k", isAnything)).toBeUndefined();
    expect(fake.data.has("you-ranker:v1:c1:a1:k")).toBe(false);
    expect(problems).toEqual([{ kind: "corrupt", key: "k" }]);
  });

  it("heals a value that fails its validator", () => {
    const { storage, fake, problems } = setup();
    storage.setJSON("k", "text");
    expect(storage.getJSON("k", isNumber)).toBeUndefined();
    expect(fake.data.size).toBe(0);
    expect(problems).toEqual([{ kind: "corrupt", key: "k" }]);
  });

  it("evicts the evictable caches and retries on a full quota", () => {
    const { storage, fake, problems } = setup();
    storage.setJSON("cache", "big");
    fake.failSets.push(quotaError());
    storage.setJSON("k", 1);
    expect(storage.getJSON("k", isNumber)).toBe(1);
    expect(fake.data.has("you-ranker:v1:c1:a1:cache")).toBe(false);
    expect(problems).toEqual([]);
    expect(storage.isPersistent).toBe(true);
  });

  it("keeps the key being written even when it is evictable", () => {
    const { storage, fake, problems } = setup();
    storage.setJSON("cache", "old");
    fake.failSets.push(quotaError());
    storage.setJSON("cache", "new");
    expect(storage.getJSON("cache", isAnything)).toBe("new");
    expect(problems).toEqual([]);
  });

  it("gives up silently when the quota is still full after evicting", () => {
    const { storage, fake, problems } = setup();
    storage.setJSON("k", 1);
    fake.failSets.push(quotaError(), quotaError());
    expect(() => storage.setJSON("k", 2)).not.toThrow();
    expect(storage.getJSON("k", isNumber)).toBe(1);
    expect(problems).toEqual([{ kind: "quota", key: "k" }]);
    expect(storage.isPersistent).toBe(true);
  });

  it("falls back to memory when a write throws a SecurityError", () => {
    const { storage, fake, problems } = setup();
    fake.failSets.push(securityError());
    storage.setJSON("k", 1);
    expect(storage.isPersistent).toBe(false);
    expect(storage.getJSON("k", isNumber)).toBe(1);
    expect(fake.data.size).toBe(0);
    expect(problems).toEqual([{ kind: "unavailable" }]);
  });

  it("falls back to memory when the retry after evicting fails otherwise", () => {
    const { storage, fake, problems } = setup();
    fake.failSets.push(quotaError(), securityError());
    storage.setJSON("k", 1);
    expect(storage.isPersistent).toBe(false);
    expect(storage.getJSON("k", isNumber)).toBe(1);
    expect(problems).toEqual([{ kind: "unavailable" }]);
  });

  it("falls back to memory once when every call throws, and keeps working", () => {
    const { storage, fake, problems } = setup();
    storage.setJSON("k", 1);
    fake.failAll = securityError();
    expect(storage.getJSON("k", isNumber)).toBeUndefined();
    expect(storage.isPersistent).toBe(false);
    storage.setJSON("k", 2);
    expect(storage.getJSON("k", isNumber)).toBe(2);
    storage.remove("k");
    expect(storage.getJSON("k", isNumber)).toBeUndefined();
    storage.setJSON("j", 3);
    storage.clearAll();
    expect(storage.getJSON("j", isNumber)).toBeUndefined();
    expect(problems).toEqual([{ kind: "unavailable" }]);
  });

  it("falls back to memory when an eviction throws a SecurityError", () => {
    const { storage, fake, problems } = setup();
    fake.failSets.push(quotaError());
    const removeItem = fake.removeItem;
    fake.removeItem = () => {
      throw securityError();
    };
    storage.setJSON("k", 1);
    fake.removeItem = removeItem;
    expect(storage.isPersistent).toBe(false);
    expect(storage.getJSON("k", isNumber)).toBe(1);
    expect(problems).toEqual([{ kind: "unavailable" }]);
  });

  it("clearAll falls back to memory when the backend fails", () => {
    const { storage, fake, problems } = setup();
    fake.failAll = securityError();
    expect(() => storage.clearAll()).not.toThrow();
    expect(storage.isPersistent).toBe(false);
    expect(problems).toEqual([{ kind: "unavailable" }]);
  });

  it("keeps everything in memory with a null backend", () => {
    const s = createNamespacedStorage({
      backend: null,
      cloudId: "c",
      accountId: "a",
    });
    expect(s.isPersistent).toBe(false);
    s.setJSON("k", 1);
    expect(s.getJSON("k", isNumber)).toBe(1);
    s.clearAll();
    expect(s.getJSON("k", isNumber)).toBeUndefined();
  });

  it("reports nothing without an onProblem", () => {
    const fake = createFakeStorage();
    const s = createNamespacedStorage({
      backend: fake,
      cloudId: "c",
      accountId: "a",
    });
    fake.failSets.push(quotaError(), quotaError());
    expect(() => s.setJSON("k", 1)).not.toThrow();
    fake.data.set("you-ranker:v1:c:a:k", "{");
    expect(s.getJSON("k", isNumber)).toBeUndefined();
  });
});
