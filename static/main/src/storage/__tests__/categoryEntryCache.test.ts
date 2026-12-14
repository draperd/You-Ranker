import {
  CATEGORY_ENTRY_CACHE_KEY,
  createCategoryEntryCache,
} from "../categoryEntryCache";
import { createNamespacedStorage } from "../namespacedStorage";
import { createFakeStorage } from "./fakeStorage";

const KEY = `you-ranker:v1:c:a:${CATEGORY_ENTRY_CACHE_KEY}`;

function setup(maxEntries?: number) {
  const fake = createFakeStorage();
  const storage = createNamespacedStorage({
    backend: fake,
    cloudId: "c",
    accountId: "a",
  });
  const cache = createCategoryEntryCache(
    storage,
    maxEntries === undefined ? undefined : { maxEntries }
  );
  return { fake, storage, cache };
}

const entry = (issueKey: string, updated = "u1", at = 100) => ({
  issueKey,
  updated,
  categoryKey: "indeterminate",
  categoryEnteredAt: at,
});

describe("createCategoryEntryCache", () => {
  it("hits only on the exact updated string", () => {
    const { cache } = setup();
    cache.setMany([entry("YR-1", "2024-01-01T00:00:00.000+0000")]);
    expect(cache.get("YR-1", "2024-01-01T00:00:00.000+0000")).toEqual({
      categoryKey: "indeterminate",
      categoryEnteredAt: 100,
    });
    expect(cache.get("YR-1", "2024-01-01T00:00:00.000Z")).toBeUndefined();
    expect(cache.get("YR-2", "2024-01-01T00:00:00.000+0000")).toBeUndefined();
    expect(cache.get("toString", "u1")).toBeUndefined();
  });

  it("overwrites an existing entry", () => {
    const { cache } = setup();
    cache.setMany([entry("YR-1", "u1", 1)]);
    cache.setMany([entry("YR-1", "u2", 2)]);
    expect(cache.get("YR-1", "u1")).toBeUndefined();
    expect(cache.get("YR-1", "u2")?.categoryEnteredAt).toBe(2);
  });

  it("writes once per call and persists across instances", () => {
    const { cache, fake, storage } = setup();
    cache.setMany([entry("YR-1"), entry("YR-2"), entry("YR-1", "u1", 7)]);
    expect(fake.setCalls).toEqual([KEY]);
    const again = createCategoryEntryCache(storage);
    expect(again.get("YR-1", "u1")?.categoryEnteredAt).toBe(7);
    expect(again.get("YR-2", "u1")).toBeDefined();
  });

  it("parses the stored value once", () => {
    const { cache, fake } = setup();
    cache.setMany([entry("YR-1")]);
    const getItem = vi.spyOn(fake, "getItem");
    const fresh = createCategoryEntryCache(
      createNamespacedStorage({ backend: fake, cloudId: "c", accountId: "a" })
    );
    for (let i = 0; i < 10; i++) fresh.get("YR-1", "u1");
    expect(getItem).toHaveBeenCalledTimes(1);
  });

  it("prunes the oldest-written entries down to maxEntries", () => {
    const { cache, storage } = setup(3);
    cache.setMany([entry("A"), entry("B"), entry("C")]);
    cache.setMany([entry("A", "u2")]); // A is now the newest
    cache.setMany([entry("D"), entry("E")]);
    expect(cache.get("B", "u1")).toBeUndefined();
    expect(cache.get("C", "u1")).toBeUndefined();
    expect(cache.get("A", "u2")).toBeDefined();
    expect(cache.get("D", "u1")).toBeDefined();
    expect(cache.get("E", "u1")).toBeDefined();
    const stored = storage.getJSON(
      CATEGORY_ENTRY_CACHE_KEY,
      (v): v is { entries: object } => true
    );
    expect(Object.keys(stored?.entries ?? {}).sort()).toEqual(["A", "D", "E"]);
  });

  it("clears", () => {
    const { cache, fake } = setup();
    cache.setMany([entry("YR-1")]);
    cache.clear();
    expect(cache.get("YR-1", "u1")).toBeUndefined();
    expect(fake.data.size).toBe(0);
  });

  it.each([
    ["not an object", [1]],
    ["a bad seq", { seq: "1", entries: {} }],
    ["no entries", { seq: 1 }],
    ["a non-object entry", { seq: 1, entries: { A: 1 } }],
    [
      "an entry missing updated",
      {
        seq: 1,
        entries: { A: { categoryKey: "new", categoryEnteredAt: 1, seq: 1 } },
      },
    ],
    [
      "an entry with a bad categoryKey",
      {
        seq: 1,
        entries: {
          A: { updated: "u", categoryKey: 1, categoryEnteredAt: 1, seq: 1 },
        },
      },
    ],
    [
      "an entry with a bad categoryEnteredAt",
      {
        seq: 1,
        entries: {
          A: {
            updated: "u",
            categoryKey: "new",
            categoryEnteredAt: "1",
            seq: 1,
          },
        },
      },
    ],
    [
      "an entry with a bad seq",
      {
        seq: 1,
        entries: {
          A: { updated: "u", categoryKey: "new", categoryEnteredAt: 1 },
        },
      },
    ],
  ])("treats %s as empty and heals it", (_, value) => {
    const { fake, storage } = setup();
    storage.setJSON(CATEGORY_ENTRY_CACHE_KEY, value);
    const cache = createCategoryEntryCache(storage);
    expect(cache.get("A", "u")).toBeUndefined();
    expect(fake.data.has(KEY)).toBe(false);
    cache.setMany([entry("B")]);
    expect(cache.get("B", "u1")).toBeDefined();
  });

  it("loads a valid stored value", () => {
    const { storage } = setup();
    storage.setJSON(CATEGORY_ENTRY_CACHE_KEY, {
      seq: 5,
      entries: {
        A: { updated: "u", categoryKey: "done", categoryEnteredAt: 9, seq: 5 },
      },
    });
    const cache = createCategoryEntryCache(storage);
    expect(cache.get("A", "u")).toEqual({
      categoryKey: "done",
      categoryEnteredAt: 9,
    });
  });
});
