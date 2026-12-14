import type { ForgeClient, FullContext } from "../forge";

export const FAKE_ACCOUNT_ID = "test-user-1";

export type FakeForgeClientOptions = {
  /**
   * The `extension` of the context `view.getContext()` answers with;
   * defaults to the global page, `{ type: "jira:globalPage" }`.
   */
  extension?: Record<string, unknown>;
  /**
   * Answers `requestJira`; defaults to a 404 for every path. `path` is the
   * route string the app passed, query included.
   */
  requestJira?: (
    path: string,
    init?: RequestInit
  ) => Response | Promise<Response>;
  /** What getUserDocument answers until putUserDocument stores something. */
  userDocument?: unknown;
};

export type FakeForgeClient = {
  client: ForgeClient;
  /** What putUserDocument last stored (undefined until then). */
  readonly userDocument: unknown;
};

/**
 * A ForgeClient for UI tests: `requestJira` answers 404 for every path
 * unless `options.requestJira` routes it, `invoke` serves the app's resolver (getUserDocument and
 * putUserDocument, from memory) and rejects any other key, and the view is
 * stubbed. Everything else is a vi.fn().
 */
export function createFakeForgeClient({
  extension = { type: "jira:globalPage" },
  requestJira: routeJira,
  userDocument: initialDocument,
}: FakeForgeClientOptions = {}): FakeForgeClient {
  let userDocument: unknown = structuredClone(initialDocument);
  const invoke = vi.fn(async (functionKey: string, payload?: unknown) => {
    if (functionKey === "getUserDocument") {
      return { document: userDocument ?? null };
    }
    if (functionKey === "putUserDocument") {
      userDocument = structuredClone(
        (payload as { document?: unknown } | undefined)?.document
      );
      return { ok: true };
    }
    throw new Error(`No resolver for ${functionKey}`);
  });

  const requestJira = vi.fn(async (path: string, init?: RequestInit) =>
    routeJira
      ? routeJira(path, init)
      : new Response(JSON.stringify({ errorMessages: ["Not found"] }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        })
  );

  const context = {
    accountId: FAKE_ACCOUNT_ID,
    extension,
  } as unknown as FullContext;

  const client = {
    invoke,
    requestJira,
    view: {
      getContext: vi.fn(async () => context),
      theme: { enable: vi.fn(async () => {}) },
      submit: vi.fn(),
      close: vi.fn(),
      onClose: vi.fn(),
      refresh: vi.fn(),
      createHistory: vi.fn(),
    },
    createModal: vi.fn(),
    showFlag: vi.fn(),
    events: { emit: vi.fn(), on: vi.fn() },
    router: { navigate: vi.fn(), open: vi.fn(), reload: vi.fn() },
  } as unknown as ForgeClient;

  return {
    client,
    get userDocument() {
      return userDocument;
    },
  };
}
