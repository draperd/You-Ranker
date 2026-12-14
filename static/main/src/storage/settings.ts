// The ranker's settings, kept in the user document. Stored values are
// normalised field by field on every read and write, so one bad field falls
// back to its default without resetting the others. The defaults come from
// the caller (the ranking engine's) and apply while nothing is stored, or
// where a stored field is missing or invalid. A save persists the full
// normalised object, so every field is then pinned to the value it had at
// that moment and later changes to the defaults no longer reach that user;
// `reset()` forgets the stored settings and returns to the defaults.
import type { UserDocumentStore } from "./userDocument";

/** How To Do issues are ordered; the names match the ranking engine's. */
export const TODO_STRATEGIES = [
  "currentRank",
  "priority",
  "dates",
  "created",
] as const;
export type TodoStrategy = (typeof TODO_STRATEGIES)[number];

/** What to do when a blocker ranks below what it blocks. */
export const INVERSION_POLICIES = ["warn", "pullBlockerUp"] as const;
export type InversionPolicy = (typeof INVERSION_POLICIES)[number];

/** The most issues one ranking run may touch. */
export const MAX_ISSUES_CAP = 5000;

export interface RankerSettings {
  /** Issue link type names that count as "blocks"; empty means none do. */
  linkTypeNames: string[];
  todoStrategy: TodoStrategy;
  inversionPolicy: InversionPolicy;
  /** Jira field id of the start date for the `dates` strategy, e.g. `customfield_10015`. */
  todoStartDateField: string | null;
  /** Jira field id of the end date for the `dates` strategy, e.g. `duedate`. */
  todoEndDateField: string | null;
  /** An integer from 1 to MAX_ISSUES_CAP. */
  maxIssues: number;
}

export type SettingsStoreOptions = {
  /** The user document the settings live in. */
  documents: UserDocumentStore;
  /** Used for every field that is missing or invalid. */
  defaults: RankerSettings;
};

export type SettingsStore = {
  get(): Promise<RankerSettings>;
  /** Merges `partial` into the settings and persists ALL fields; returns them. */
  save(partial: Partial<RankerSettings>): Promise<RankerSettings>;
  /** Forgets every stored setting, so the defaults apply again. */
  reset(): Promise<RankerSettings>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(
  options: readonly T[],
  value: unknown,
  fallback: T
): T {
  return options.find((option) => option === value) ?? fallback;
}

function linkTypeNames(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (name === "" || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    names.push(name);
  }
  return names;
}

function dateField(value: unknown, fallback: string | null): string | null {
  if (value === null) return null;
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  return fallback;
}

function maxIssues(value: unknown, fallback: number): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_ISSUES_CAP
    ? value
    : fallback;
}

/** Valid settings from anything, field by field; unknown keys are dropped. */
export function normalizeSettings(
  raw: unknown,
  defaults: RankerSettings
): RankerSettings {
  const r = isRecord(raw) ? raw : {};
  return {
    linkTypeNames: linkTypeNames(r.linkTypeNames, defaults.linkTypeNames),
    todoStrategy: oneOf(TODO_STRATEGIES, r.todoStrategy, defaults.todoStrategy),
    inversionPolicy: oneOf(
      INVERSION_POLICIES,
      r.inversionPolicy,
      defaults.inversionPolicy
    ),
    todoStartDateField: dateField(
      r.todoStartDateField,
      defaults.todoStartDateField
    ),
    todoEndDateField: dateField(r.todoEndDateField, defaults.todoEndDateField),
    maxIssues: maxIssues(r.maxIssues, defaults.maxIssues),
  };
}

export function createSettingsStore({
  documents,
  defaults,
}: SettingsStoreOptions): SettingsStore {
  const normalize = (raw: unknown) => normalizeSettings(raw, defaults);
  return {
    async get() {
      return normalize((await documents.read()).settings);
    },
    async save(partial) {
      const doc = await documents.update((draft) => {
        // An invalid field in `partial` keeps the stored value.
        const current = normalize(draft.settings);
        draft.settings = normalizeSettings({ ...current, ...partial }, current);
      });
      return normalize(doc.settings);
    },
    async reset() {
      await documents.update((draft) => {
        draft.settings = null;
      });
      return normalize(null);
    },
  };
}
