// Test helpers for storage/: a StorageLike that can be told to fail, and
// test module contexts.
import type { FullContext } from "../../forge";
import type { StorageLike } from "../namespacedStorage";

export type FakeStorage = StorageLike & {
  data: Map<string, string>;
  /** Errors thrown by the next setItem calls, in order. */
  failSets: Error[];
  /** When set, every call throws it. */
  failAll: Error | null;
  setCalls: string[];
};

export const quotaError = () => new DOMException("full", "QuotaExceededError");
export const securityError = () => new DOMException("denied", "SecurityError");

export function createFakeStorage(
  initial: Record<string, string> = {}
): FakeStorage {
  const fake: FakeStorage = {
    data: new Map(Object.entries(initial)),
    failSets: [],
    failAll: null,
    setCalls: [],
    getItem(key) {
      if (fake.failAll) throw fake.failAll;
      return fake.data.get(key) ?? null;
    },
    setItem(key, value) {
      if (fake.failAll) throw fake.failAll;
      fake.setCalls.push(key);
      const error = fake.failSets.shift();
      if (error) throw error;
      fake.data.set(key, value);
    },
    removeItem(key) {
      if (fake.failAll) throw fake.failAll;
      fake.data.delete(key);
    },
    key(index) {
      if (fake.failAll) throw fake.failAll;
      return Array.from(fake.data.keys())[index] ?? null;
    },
    get length() {
      if (fake.failAll) throw fake.failAll;
      return fake.data.size;
    },
  };
  return fake;
}

export function projectContext(
  key: string,
  ids: { cloudId?: string; accountId?: string } = {
    cloudId: "c1",
    accountId: "a1",
  }
): FullContext {
  return {
    extension: { type: "jira:projectPage", project: { key } },
    ...ids,
  } as unknown as FullContext;
}

export function globalContext(
  ids: { cloudId?: string; accountId?: string } = {
    cloudId: "c1",
    accountId: "a1",
  }
): FullContext {
  return {
    extension: { type: "jira:globalPage" },
    ...ids,
  } as unknown as FullContext;
}
