// Pure resolver logic for the To Do app's backend functions (getTodos,
// addTodo, updateTodo, deleteTodo, clearCompleted).
//
// This module deliberately has NO `@forge/*` imports (runtime or type): the
// storage backend is injected, so the same code can run against Forge KVS in
// production (see src/index.ts) and against an in-memory or localStorage-backed
// store in tests and in offline mode (static/main/src/offline-fixtures).

/** The minimal key-value storage surface the resolvers need. */
export interface KeyValueStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T): Promise<void>;
}

/** Same shape as @forge/resolver's Request, so the functions plug straight into `resolver.define`. */
export type ResolverRequest<P> = { payload?: P; context?: unknown };

export type Todo = {
  id: string;
  title: string;
  done: boolean;
  /** ISO 8601 timestamp. */
  createdAt: string;
};

export type AddTodoPayload = { title: string };
export type UpdateTodoPayload = { id: string; title?: string; done?: boolean };
export type DeleteTodoPayload = { id: string };

export const MAX_TITLE_LENGTH = 500;

// Web Crypto is global in Node (19+) and in browsers, but the backend's
// tsconfig has neither DOM nor Node globals, so declare the one call used.
declare const crypto: { randomUUID(): string };

export type TodoResolverOptions = {
  /** The clock used for `createdAt`. */
  now?: () => Date;
  /** Generates ids for new todos. */
  newId?: () => string;
};

/** The storage key holding one user's list. */
export function storageKey(accountId: string): string {
  return `todos:${accountId}`;
}

function accountIdOf(req: ResolverRequest<unknown> | undefined): string {
  const context = req?.context as { accountId?: unknown } | null | undefined;
  const accountId = context?.accountId;
  if (typeof accountId !== "string" || accountId === "") {
    throw new Error("Missing accountId in resolver context");
  }
  return accountId;
}

function payloadOf<P>(req: ResolverRequest<P> | undefined): P {
  const payload = req?.payload;
  if (payload === undefined || payload === null) {
    throw new Error("Invalid request: missing payload");
  }
  return payload;
}

function validateTitle(title: unknown): string {
  const trimmed = typeof title === "string" ? title.trim() : "";
  if (trimmed === "" || trimmed.length > MAX_TITLE_LENGTH) {
    throw new Error(
      `Invalid todo title: expected 1-${MAX_TITLE_LENGTH} characters of text`
    );
  }
  return trimmed;
}

function validateId(id: unknown): string {
  if (typeof id !== "string" || id === "") {
    throw new Error("Invalid request: missing todo id");
  }
  return id;
}

function findIndex(todos: Todo[], id: string): number {
  const index = todos.findIndex((todo) => todo.id === id);
  if (index === -1) throw new Error(`Todo not found: ${id}`);
  return index;
}

export function createTodoResolvers(
  store: KeyValueStore,
  {
    now = () => new Date(),
    newId = () => crypto.randomUUID(),
  }: TodoResolverOptions = {}
) {
  const load = async (accountId: string): Promise<Todo[]> =>
    (await store.get<Todo[]>(storageKey(accountId))) ?? [];

  const save = async (accountId: string, todos: Todo[]): Promise<Todo[]> => {
    await store.set(storageKey(accountId), todos);
    return todos;
  };

  return {
    async getTodos(req: ResolverRequest<unknown>): Promise<Todo[]> {
      return load(accountIdOf(req));
    },

    async addTodo(
      req: ResolverRequest<Partial<AddTodoPayload>>
    ): Promise<Todo[]> {
      const accountId = accountIdOf(req);
      const title = validateTitle(payloadOf(req).title);
      const todos = await load(accountId);
      const todo: Todo = {
        id: newId(),
        title,
        done: false,
        createdAt: now().toISOString(),
      };
      return save(accountId, [...todos, todo]);
    },

    async updateTodo(
      req: ResolverRequest<Partial<UpdateTodoPayload>>
    ): Promise<Todo[]> {
      const accountId = accountIdOf(req);
      const payload = payloadOf(req);
      const id = validateId(payload.id);
      if (payload.done !== undefined && typeof payload.done !== "boolean") {
        throw new Error("Invalid request: done must be a boolean");
      }
      const title =
        payload.title === undefined ? undefined : validateTitle(payload.title);
      const todos = await load(accountId);
      const index = findIndex(todos, id);
      const updated = todos.map((todo, i) =>
        i === index
          ? {
              ...todo,
              ...(title !== undefined ? { title } : {}),
              ...(payload.done !== undefined ? { done: payload.done } : {}),
            }
          : todo
      );
      return save(accountId, updated);
    },

    async deleteTodo(
      req: ResolverRequest<Partial<DeleteTodoPayload>>
    ): Promise<Todo[]> {
      const accountId = accountIdOf(req);
      const id = validateId(payloadOf(req).id);
      const todos = await load(accountId);
      const index = findIndex(todos, id);
      return save(
        accountId,
        todos.filter((_, i) => i !== index)
      );
    },

    async clearCompleted(req: ResolverRequest<unknown>): Promise<Todo[]> {
      const accountId = accountIdOf(req);
      const todos = await load(accountId);
      return save(
        accountId,
        todos.filter((todo) => !todo.done)
      );
    },
  };
}
