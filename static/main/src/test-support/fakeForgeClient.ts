import type { ForgeClient, FullContext } from "../forge";

export const FAKE_ACCOUNT_ID = "test-user-1";

export type FakeForgeClientOptions = {
  /**
   * The `extension` of the context `view.getContext()` answers with;
   * defaults to the global page, `{ type: "jira:globalPage" }`.
   */
  extension?: Record<string, unknown>;
};

export type FakeForgeClient = {
  client: ForgeClient;
};

/**
 * A ForgeClient for UI tests: `requestJira` answers 404 for every path (no
 * Jira mocks yet), `invoke` rejects (the app has no backend), and the view
 * is stubbed. Everything else is a vi.fn().
 */
export function createFakeForgeClient({
  extension = { type: "jira:globalPage" },
}: FakeForgeClientOptions = {}): FakeForgeClient {
  const invoke = vi.fn(async (functionKey: string) => {
    throw new Error(`No resolver for ${functionKey}`);
  });

  const requestJira = vi.fn(
    async () =>
      new Response(JSON.stringify({ errorMessages: ["Not found"] }), {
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

  return { client };
}
