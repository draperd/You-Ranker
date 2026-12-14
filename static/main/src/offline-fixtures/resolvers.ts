import { createTodoResolvers } from "@backend/todos";
import { createLocalStorageKvs, type OfflineResolver } from "../forge-offline";

type BackendResolver = (req: unknown) => unknown;

// The app's real resolver functions (src/todos.ts), run against a
// localStorage fake of @forge/kvs (keys under `forge-offline:kvs:`). They
// validate their payload and context at runtime, so handing them the
// harness's `unknown` payload is safe.
export const resolvers: Record<string, OfflineResolver> = Object.fromEntries(
  Object.entries(createTodoResolvers(createLocalStorageKvs())).map(
    ([functionKey, resolver]) => [functionKey, resolver as BackendResolver]
  )
);
