import { createNamespacedStorage } from "../namespacedStorage";
import {
  STATUS_CATEGORY_CACHE_KEY,
  STATUS_CATEGORY_TTL_MS,
  createStatusCategoryCache,
} from "../statusCategoryCache";
import { createFakeStorage } from "./fakeStorage";

const statuses = {
  "1": { name: "To Do", categoryKey: "new" },
  "3": { name: "In Progress", categoryKey: "indeterminate" },
};

function setup() {
  const fake = createFakeStorage();
  const storage = createNamespacedStorage({
    backend: fake,
    cloudId: "c",
    accountId: "a",
  });
  let clock = 1_000_000;
  const cache = createStatusCategoryCache(storage, { now: () => clock });
  return {
    fake,
    storage,
    cache,
    setClock: (t: number) => {
      clock = t;
    },
  };
}

describe("createStatusCategoryCache", () => {
  it("is 24 hours", () => {
    expect(STATUS_CATEGORY_TTL_MS).toBe(86_400_000);
  });

  it("misses when empty", () => {
    expect(setup().cache.get()).toBeUndefined();
  });

  it("hits until 24 h - 1 ms and misses at exactly 24 h", () => {
    const { cache, setClock } = setup();
    cache.set(statuses);
    expect(cache.get()).toEqual(statuses);
    setClock(1_000_000 + STATUS_CATEGORY_TTL_MS - 1);
    expect(cache.get()).toEqual(statuses);
    setClock(1_000_000 + STATUS_CATEGORY_TTL_MS);
    expect(cache.get()).toBeUndefined();
  });

  it("misses when fetchedAt is in the future", () => {
    const { cache } = setup();
    cache.set(statuses, 2_000_000);
    expect(cache.get(1_999_999)).toBeUndefined();
    expect(cache.get(2_000_000)).toEqual(statuses);
  });

  it("clears", () => {
    const { cache, fake } = setup();
    cache.set(statuses);
    cache.clear();
    expect(cache.get()).toBeUndefined();
    expect(fake.data.size).toBe(0);
  });

  it.each([
    ["not an object", 5],
    ["a bad fetchedAt", { fetchedAt: "x", statuses }],
    ["a null fetchedAt", { fetchedAt: null, statuses }],
    ["no statuses", { fetchedAt: 1 }],
    ["a bad status", { fetchedAt: 1, statuses: { "1": { name: "x" } } }],
    ["a non-object status", { fetchedAt: 1, statuses: { "1": "x" } }],
  ])("heals a stored value with %s", (_, value) => {
    const { cache, storage, fake } = setup();
    storage.setJSON(STATUS_CATEGORY_CACHE_KEY, value);
    expect(cache.get()).toBeUndefined();
    expect(fake.data.size).toBe(0);
  });

  it("defaults to Date.now", () => {
    const storage = createNamespacedStorage({
      backend: null,
      cloudId: "c",
      accountId: "a",
    });
    const cache = createStatusCategoryCache(storage);
    cache.set(statuses);
    expect(cache.get()).toEqual(statuses);
  });
});
