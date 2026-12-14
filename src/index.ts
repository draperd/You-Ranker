import Resolver from "@forge/resolver";
import { kvs } from "@forge/kvs";
import { createUserDocumentResolvers, KeyValueStore } from "./userDocuments";

// Adapter: kvs.get/set are overloaded, so expose just the plain overloads.
const store: KeyValueStore = {
  get: (key) => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
};

const { getUserDocument, putUserDocument } = createUserDocumentResolvers(store);

const resolver = new Resolver()
  .define("getUserDocument", getUserDocument)
  .define("putUserDocument", putUserDocument);

export const handler = resolver.getDefinitions();
