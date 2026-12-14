// Browser storage: namespaced localStorage caches, JQL presets and settings.
// createAppStorage wires them for one Jira site and user. The caches always
// live in the browser; presets and settings live in a user document whose
// backend is pluggable (localStorage by default). createForgeAppStorage is
// the app's wiring: the user document in Forge KVS through the
// getUserDocument/putUserDocument resolver (forgeUserDocuments.ts).
import type { ForgeClient, FullContext } from "../forge";
import {
  CATEGORY_ENTRY_CACHE_KEY,
  createCategoryEntryCache,
  type CategoryEntryCache,
} from "./categoryEntryCache";
import {
  createNamespacedStorage,
  detectBackend,
  type StorageLike,
  type StorageProblem,
} from "./namespacedStorage";
import { createInvokeUserDocumentBackend } from "./forgeUserDocuments";
import { createPresetStore, type PresetStore } from "./presets";
import {
  createSettingsStore,
  type RankerSettings,
  type SettingsStore,
} from "./settings";
import {
  createStatusCategoryCache,
  type StatusCategoryCache,
} from "./statusCategoryCache";
import {
  createLocalUserDocumentBackend,
  createUserDocumentStore,
  type UserDocumentBackend,
} from "./userDocument";

export type AppStorageOptions = {
  /** The module context; gives the site, the user and the page. */
  context: FullContext;
  /** Settings defaults, for missing or invalid stored fields. */
  settingsDefaults: RankerSettings;
  /** The cache backend. Defaults to `detectBackend()`; null keeps it in memory. */
  backend?: StorageLike | null;
  /** Where presets and settings live. Defaults to the namespaced storage. */
  userDocuments?: UserDocumentBackend;
  /** The clock, in epoch ms. Defaults to `Date.now`. */
  now?: () => number;
  /** New preset ids. Defaults to `crypto.randomUUID()`. */
  newId?: () => string;
  /** Told about corrupt entries, a full quota and a lost backend. */
  onProblem?: (problem: StorageProblem) => void;
};

export type AppStorage = {
  statusCategories: StatusCategoryCache;
  categoryEntries: CategoryEntryCache;
  presets: PresetStore;
  settings: SettingsStore;
  /** False while the caches are kept in memory only. */
  readonly isPersistent: boolean;
};

function nonEmpty(value: string | undefined, fallback: string): string {
  return value === undefined || value === "" ? fallback : value;
}

export function createAppStorage({
  context,
  settingsDefaults,
  backend,
  userDocuments,
  now,
  newId,
  onProblem,
}: AppStorageOptions): AppStorage {
  const ns = createNamespacedStorage({
    backend: backend === undefined ? detectBackend() : backend,
    cloudId: nonEmpty(context.cloudId, "unknown-site"),
    accountId: nonEmpty(context.accountId, "anonymous"),
    evictableKeys: [CATEGORY_ENTRY_CACHE_KEY],
    onProblem,
  });
  const documents = createUserDocumentStore(
    userDocuments ?? createLocalUserDocumentBackend(ns)
  );
  return {
    statusCategories: createStatusCategoryCache(ns, { now }),
    categoryEntries: createCategoryEntryCache(ns),
    presets: createPresetStore({ documents, context, now, newId }),
    settings: createSettingsStore({ documents, defaults: settingsDefaults }),
    get isPersistent() {
      return ns.isPersistent;
    },
  };
}

export type ForgeAppStorageOptions = Omit<
  AppStorageOptions,
  "userDocuments"
> & {
  /** Reaches the resolver; only `invoke` is used. */
  client: Pick<ForgeClient, "invoke">;
};

/** createAppStorage with the user document in Forge KVS, via the resolver. */
export function createForgeAppStorage({
  client,
  ...rest
}: ForgeAppStorageOptions): AppStorage {
  return createAppStorage({
    ...rest,
    userDocuments: createInvokeUserDocumentBackend(client.invoke),
  });
}

export {
  CATEGORY_ENTRY_CACHE_KEY,
  DEFAULT_MAX_CATEGORY_ENTRIES,
  createCategoryEntryCache,
} from "./categoryEntryCache";
export type {
  CategoryEntry,
  CategoryEntryCache,
  CategoryEntryCacheOptions,
  CategoryEntryInput,
} from "./categoryEntryCache";
export {
  GET_USER_DOCUMENT,
  PUT_USER_DOCUMENT,
  createInvokeUserDocumentBackend,
} from "./forgeUserDocuments";
export {
  createMemoryBackend,
  createNamespacedStorage,
  detectBackend,
  isQuotaError,
} from "./namespacedStorage";
export type {
  NamespacedStorage,
  NamespacedStorageOptions,
  StorageLike,
  StorageProblem,
} from "./namespacedStorage";
export {
  MAX_PRESETS,
  MAX_PRESET_JQL_LENGTH,
  MAX_PRESET_NAME_LENGTH,
  PLAN_ROADMAP_PLACEHOLDER,
  PresetError,
  createPresetStore,
  defaultPresets,
  uniqueName,
} from "./presets";
export type {
  DefaultPreset,
  ImportError,
  ImportErrorCode,
  ImportOptions,
  ImportResult,
  Preset,
  PresetErrorCode,
  PresetInput,
  PresetStore,
  PresetStoreOptions,
} from "./presets";
export {
  INVERSION_POLICIES,
  MAX_ISSUES_CAP,
  TODO_STRATEGIES,
  createSettingsStore,
  normalizeSettings,
} from "./settings";
export type {
  InversionPolicy,
  RankerSettings,
  SettingsStore,
  SettingsStoreOptions,
  TodoStrategy,
} from "./settings";
export {
  STATUS_CATEGORY_TTL_MS,
  createStatusCategoryCache,
} from "./statusCategoryCache";
export type {
  StatusCategoryCache,
  StatusCategoryCacheOptions,
  StatusCategoryMap,
} from "./statusCategoryCache";
export {
  createLocalUserDocumentBackend,
  createMemoryUserDocumentBackend,
  createUserDocumentStore,
  parseUserDocument,
} from "./userDocument";
export type {
  UserDocument,
  UserDocumentBackend,
  UserDocumentStore,
} from "./userDocument";
