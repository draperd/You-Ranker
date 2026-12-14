// The per-user document behind JQL presets and settings: one JSON value,
// loaded once and updated through a serialised queue so concurrent preset
// and settings writes in a tab never clobber each other. Where it lives is
// a pluggable backend: localStorage here, Forge KVS through a resolver in
// the app proper (Y05b).
import type { NamespacedStorage } from "./namespacedStorage";

/** A saved JQL query. Timestamps are ISO strings. */
export type Preset = {
  id: string;
  name: string;
  jql: string;
  createdAt: string;
  updatedAt: string;
};

export interface UserDocument {
  version: 1;
  presets: Preset[];
  lastUsedId: string | null;
  /** Slugs of default presets already seeded; never seeded again. */
  seededDefaults: string[];
  /** Raw settings; settings.ts normalises them on read. */
  settings: unknown;
}

/** Where the document is kept. `load` may return anything; it is healed. */
export interface UserDocumentBackend {
  load(): Promise<unknown>;
  save(doc: UserDocument): Promise<void>;
}

export type UserDocumentStore = {
  /** The current document (a copy), after any pending updates. */
  read(): Promise<UserDocument>;
  /**
   * Applies `mutate` to a copy of the document (it may edit the draft or
   * return a new one), saves the result and returns a copy of it. A throwing
   * `mutate` or a failed save rejects and leaves the document unchanged.
   */
  update(
    mutate: (doc: UserDocument) => UserDocument | void
  ): Promise<UserDocument>;
};

export const USER_DOCUMENT_KEY = "user_document";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPreset(value: unknown): value is Preset {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id !== "" &&
    typeof value.name === "string" &&
    typeof value.jql === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

export function emptyUserDocument(): UserDocument {
  return {
    version: 1,
    presets: [],
    lastUsedId: null,
    seededDefaults: [],
    settings: null,
  };
}

/** A valid document from anything: invalid parts are dropped or reset. */
export function parseUserDocument(raw: unknown): UserDocument {
  if (!isRecord(raw)) return emptyUserDocument();
  const ids = new Set<string>();
  const presets: Preset[] = [];
  if (Array.isArray(raw.presets)) {
    for (const p of raw.presets) {
      if (!isPreset(p) || ids.has(p.id)) continue;
      ids.add(p.id);
      presets.push({
        id: p.id,
        name: p.name,
        jql: p.jql,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      });
    }
  }
  const lastUsedId =
    typeof raw.lastUsedId === "string" && ids.has(raw.lastUsedId)
      ? raw.lastUsedId
      : null;
  const seededDefaults = Array.isArray(raw.seededDefaults)
    ? Array.from(
        new Set(
          raw.seededDefaults.filter((s): s is string => typeof s === "string")
        )
      )
    : [];
  return {
    version: 1,
    presets,
    lastUsedId,
    seededDefaults,
    settings: raw.settings === undefined ? null : raw.settings,
  };
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createUserDocumentStore(
  backend: UserDocumentBackend
): UserDocumentStore {
  let cached: UserDocument | undefined;
  let chain: Promise<unknown> = Promise.resolve();

  // Only ever called inside the queue, so it never loads twice at once. A
  // failed load caches nothing, so the next call retries it.
  async function load(): Promise<UserDocument> {
    if (cached === undefined) cached = parseUserDocument(await backend.load());
    return cached;
  }

  function enqueue<T>(op: () => Promise<T>): Promise<T> {
    const result = chain.then(op);
    chain = result.catch(() => undefined);
    return result;
  }

  return {
    read() {
      return enqueue(async () => copy(await load()));
    },
    update(mutate) {
      return enqueue(async () => {
        const base = await load();
        const draft = copy(base);
        const next = parseUserDocument(mutate(draft) ?? draft);
        await backend.save(copy(next));
        cached = next;
        return copy(next);
      });
    },
  };
}

/** Keeps the document in the namespaced browser storage. */
export function createLocalUserDocumentBackend(
  storage: NamespacedStorage
): UserDocumentBackend {
  return {
    async load() {
      return storage.getJSON(
        USER_DOCUMENT_KEY,
        (value: unknown): value is unknown => true
      );
    },
    async save(doc) {
      storage.setJSON(USER_DOCUMENT_KEY, doc);
    },
  };
}

/** Keeps the document in memory, JSON-copied like a real store. */
export function createMemoryUserDocumentBackend(): UserDocumentBackend {
  let raw: string | undefined;
  return {
    async load() {
      return raw === undefined ? undefined : (JSON.parse(raw) as unknown);
    },
    async save(doc) {
      raw = JSON.stringify(doc);
    },
  };
}
