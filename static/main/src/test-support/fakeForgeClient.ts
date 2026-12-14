import { createTodoResolvers, type KeyValueStore } from "@backend/todos";
import type { ForgeClient, FullContext } from "../forge";

/** An in-memory stand-in for Forge KVS. */
export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.data.get(key) as T | undefined;
  }

  async set<T = unknown>(key: string, value: T): Promise<void> {
    this.data.set(key, value);
  }
}

export const FAKE_ACCOUNT_ID = "test-user-1";

export type FakeForgeClientOptions = {
  /** The `displayName` /rest/api/3/myself answers with. */
  displayName?: string;
  /** Answer /rest/api/3/myself with this status instead (e.g. 500). */
  myselfStatus?: number;
};

export type FakeForgeClient = {
  client: ForgeClient;
  store: MemoryStore;
  /** Makes the next `invoke(functionKey)` reject (once per call). */
  failNext(functionKey: string, message?: string): void;
};

type Resolver = (req: {
  payload?: unknown;
  context?: unknown;
}) => Promise<unknown>;

/**
 * A ForgeClient for UI tests: `invoke` runs the real backend resolvers
 * (src/todos.ts) against an in-memory store, `requestJira` answers
 * /rest/api/3/myself, and the view is stubbed. Everything else is a vi.fn().
 */
export function createFakeForgeClient({
  displayName = "Test Tess",
  myselfStatus = 200,
}: FakeForgeClientOptions = {}): FakeForgeClient {
  const store = new MemoryStore();
  let ids = 0;
  const resolvers = createTodoResolvers(store, {
    now: () => new Date("2026-01-01T00:00:00.000Z"),
    newId: () => `todo-${++ids}`,
  }) as unknown as Record<string, Resolver>;
  const failures: { functionKey: string; message: string }[] = [];

  const invoke = vi.fn(async (functionKey: string, payload?: unknown) => {
    const failure = failures.findIndex((f) => f.functionKey === functionKey);
    if (failure !== -1) {
      const [removed] = failures.splice(failure, 1);
      throw new Error(removed?.message);
    }
    const resolver = resolvers[functionKey];
    if (!resolver) throw new Error(`No resolver for ${functionKey}`);
    return resolver({ payload, context: { accountId: FAKE_ACCOUNT_ID } });
  });

  const requestJira = vi.fn(async (target: unknown) => {
    if (target === "/rest/api/3/myself") {
      return new Response(
        JSON.stringify({ accountId: FAKE_ACCOUNT_ID, displayName }),
        {
          status: myselfStatus,
          headers: { "Content-Type": "application/json" },
        }
      );
    }
    return new Response(JSON.stringify({ errorMessages: ["Not found"] }), {
      status: 404,
    });
  });

  const context = {
    accountId: FAKE_ACCOUNT_ID,
    extension: { type: "jira:globalPage" },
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
    store,
    failNext(functionKey, message = `${functionKey} failed`) {
      failures.push({ functionKey, message });
    },
  };
}
