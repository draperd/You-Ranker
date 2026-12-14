// Pure resolver logic for You Ranker's one backend function pair
// (getUserDocument, putUserDocument): the per-user document holding JQL
// presets and settings, kept in Forge KVS (decision D4 = b).
//
// This module deliberately has NO `@forge/*` imports (runtime or type): the
// storage backend is injected, so the same code can run against Forge KVS in
// production (see src/index.ts) and against an in-memory or localStorage-backed
// store in tests and in offline mode (static/main/src/offline-fixtures).
//
// It only checks the document's envelope; the browser heals the rest
// (parseUserDocument in static/main/src/storage/userDocument.ts).

/** The minimal key-value storage surface the resolvers need. */
export interface KeyValueStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T): Promise<void>;
}

/** Same shape as @forge/resolver's Request, so the functions plug straight into `resolver.define`. */
export type ResolverRequest<P> = { payload?: P; context?: unknown };

export type PutUserDocumentPayload = { document: unknown };

/**
 * The default size limit of a stored document, in UTF-8 bytes of its JSON:
 * safely under the 240 KiB Forge KVS value limit.
 */
export const DEFAULT_MAX_DOCUMENT_BYTES = 200_000;

export type UserDocumentResolverOptions = {
  /** The largest accepted document, in UTF-8 bytes of its JSON. */
  maxBytes?: number;
};

/**
 * The storage key holding one user's document. KVS is per installation (one
 * Jira site), so the site is implicit.
 */
export function userDocumentKey(accountId: string): string {
  return `you-ranker:v1:user:${accountId}`;
}

function accountIdOf(req: ResolverRequest<unknown> | undefined): string {
  const context = req?.context as { accountId?: unknown } | null | undefined;
  const accountId = context?.accountId;
  if (typeof accountId !== "string" || accountId === "") {
    throw new Error("Missing accountId in resolver context");
  }
  return accountId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The UTF-8 byte length of a string (TextEncoder isn't typed in this tsconfig). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function validateDocument(
  document: unknown,
  maxBytes: number
): Record<string, unknown> {
  if (!isRecord(document)) {
    throw new Error("Invalid user document: expected an object");
  }
  if (document.version !== 1) {
    throw new Error("Invalid user document: expected version 1");
  }
  const bytes = utf8Length(JSON.stringify(document));
  if (bytes > maxBytes) {
    throw new Error(
      `Invalid user document: ${bytes} bytes exceeds the ${maxBytes}-byte limit`
    );
  }
  return document;
}

export function createUserDocumentResolvers(
  store: KeyValueStore,
  { maxBytes = DEFAULT_MAX_DOCUMENT_BYTES }: UserDocumentResolverOptions = {}
) {
  return {
    async getUserDocument(
      req: ResolverRequest<unknown>
    ): Promise<{ document: unknown }> {
      const stored = await store.get(userDocumentKey(accountIdOf(req)));
      return { document: stored ?? null };
    },

    async putUserDocument(
      req: ResolverRequest<Partial<PutUserDocumentPayload>>
    ): Promise<{ ok: true }> {
      const accountId = accountIdOf(req);
      const payload: unknown = req?.payload;
      if (!isRecord(payload)) {
        throw new Error("Invalid user document: missing payload");
      }
      const document = validateDocument(payload.document, maxBytes);
      await store.set(userDocumentKey(accountId), document);
      return { ok: true };
    },
  };
}
