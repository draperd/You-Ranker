import { createUserDocumentResolvers } from "@backend/userDocuments";
import { createLocalStorageKvs, type OfflineResolver } from "../forge-offline";

type BackendResolver = (req: unknown) => unknown;

// The app's real resolver functions (src/userDocuments.ts: getUserDocument,
// putUserDocument), run against a localStorage fake of @forge/kvs (keys under
// `forge-offline:kvs:`). They validate their payload and context at runtime,
// so handing them the harness's `unknown` payload is safe. Any other function
// key rejects with "Resolver has no definition for '<key>'.", as in Jira.
export const resolvers: Record<string, OfflineResolver> = Object.fromEntries(
  Object.entries(createUserDocumentResolvers(createLocalStorageKvs())).map(
    ([functionKey, resolver]) => [functionKey, resolver as BackendResolver]
  )
);
