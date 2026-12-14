// Saved JQL presets, kept in the user document: CRUD with validation, the
// last-used preset, per-page default presets seeded once each, and a JSON
// export/import format for moving presets between sites or users.
import type { FullContext } from "../forge";
import type { Preset, UserDocument, UserDocumentStore } from "./userDocument";

export type { Preset } from "./userDocument";

export const MAX_PRESET_NAME_LENGTH = 200;
export const MAX_PRESET_JQL_LENGTH = 10_000;
/** Keeps the user document well under Forge KVS's 240 KiB value limit. */
export const MAX_PRESETS = 500;

/** The token the "Plan roadmap" default's JQL asks the user to replace. */
export const PLAN_ROADMAP_PLACEHOLDER = "YOUR-PROJECT-KEYS";

export const PRESET_EXPORT_APP = "you-ranker";
export const PRESET_EXPORT_VERSION = 1;

export type PresetErrorCode =
  | "empty-name"
  | "empty-jql"
  | "duplicate-name"
  | "not-found"
  | "too-long"
  | "too-many";

export class PresetError extends Error {
  readonly code: PresetErrorCode;

  constructor(code: PresetErrorCode, message: string) {
    super(message);
    this.name = "PresetError";
    this.code = code;
  }
}

export type DefaultPreset = { slug: string; name: string; jql: string };

export type ImportErrorCode =
  | "invalid-json"
  | "wrong-app"
  | "unsupported-version"
  | "not-an-array"
  | "invalid-preset"
  | "too-many";

export type ImportError = {
  /** Where in the file, e.g. `presets[2].name`; `$` is the whole file. */
  path: string;
  code: ImportErrorCode;
  message: string;
};

export type ImportResult =
  | { ok: true; added: number; renamed: { from: string; to: string }[] }
  | { ok: false; errors: ImportError[] };

export type ImportOptions = {
  /** `merge` keeps the existing presets; `replace` drops them first. */
  mode: "merge" | "replace";
};

export type PresetInput = {
  /** An existing preset's id to update it; omitted to add a new one. */
  id?: string;
  name: string;
  jql: string;
};

export interface PresetStore {
  /** Every preset, in stored order. */
  list(): Promise<Preset[]>;
  get(id: string): Promise<Preset | undefined>;
  /** Adds a preset, or updates the one with `id`; returns the saved preset. */
  save(input: PresetInput): Promise<Preset>;
  rename(id: string, name: string): Promise<Preset>;
  delete(id: string): Promise<void>;
  getLastUsedId(): Promise<string | null>;
  setLastUsedId(id: string | null): Promise<void>;
  /** Every preset's name and JQL, as pretty JSON. */
  exportPresets(): Promise<string>;
  /** Adds the presets in an export; on any error nothing is written. */
  importPresets(json: string, options: ImportOptions): Promise<ImportResult>;
}

export type PresetStoreOptions = {
  /** The user document the presets live in. */
  documents: UserDocumentStore;
  /** The module context; decides which default presets are seeded. */
  context: FullContext;
  /** The clock, in epoch ms. Defaults to `Date.now`. */
  now?: () => number;
  /** New preset ids. Defaults to `crypto.randomUUID()`. */
  newId?: () => string;
};

function projectKey(context: FullContext): string | undefined {
  const { extension } = context;
  if (extension.type !== "jira:projectPage") return undefined;
  const project: unknown = extension.project;
  if (typeof project === "object" && project !== null && "key" in project) {
    const { key } = project;
    if (typeof key === "string" && key !== "") return key;
  }
  return undefined;
}

/** The presets a new user starts with on this page. */
export function defaultPresets(context: FullContext): DefaultPreset[] {
  const key = projectKey(context);
  if (key !== undefined) {
    return [
      {
        slug: `current-sprint:${key}`,
        name: `Current sprint (${key})`,
        jql: `project = ${key} AND sprint in openSprints() AND issuetype not in subTaskIssueTypes()`,
      },
    ];
  }
  return [
    {
      slug: "my-open-sprints",
      name: "My open sprints",
      jql: "sprint in openSprints() AND issuetype not in subTaskIssueTypes()",
    },
    {
      slug: "plan-roadmap",
      name: "Plan roadmap (edit me)",
      jql: `project in (${PLAN_ROADMAP_PLACEHOLDER}) AND issuetype not in subTaskIssueTypes()`,
    },
  ];
}

/**
 * `name` if no taken name matches it case-insensitively, else the first free
 * `name (2)`, `name (3)`, ...; the base is cut so the result fits the cap.
 */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate =
      name.slice(0, MAX_PRESET_NAME_LENGTH - suffix.length) + suffix;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

type FieldProblem = { field: "name" | "jql"; code: PresetErrorCode };

/** Problems with a trimmed name and JQL, name first. */
function fieldProblems(name: string, jql: string): FieldProblem[] {
  const problems: FieldProblem[] = [];
  if (name === "") problems.push({ field: "name", code: "empty-name" });
  else if (name.length > MAX_PRESET_NAME_LENGTH)
    problems.push({ field: "name", code: "too-long" });
  if (jql === "") problems.push({ field: "jql", code: "empty-jql" });
  else if (jql.length > MAX_PRESET_JQL_LENGTH)
    problems.push({ field: "jql", code: "too-long" });
  return problems;
}

const problemMessages: Record<string, string> = {
  "name:empty-name": "The name is empty.",
  "name:too-long": `The name is longer than ${MAX_PRESET_NAME_LENGTH} characters.`,
  "jql:empty-jql": "The JQL is empty.",
  "jql:too-long": `The JQL is longer than ${MAX_PRESET_JQL_LENGTH} characters.`,
};

function messageFor({ field, code }: FieldProblem): string {
  return problemMessages[`${field}:${code}`] ?? code;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function notFound(id: string): PresetError {
  return new PresetError("not-found", `There is no preset with id ${id}.`);
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Parses an export; the presets (trimmed) or every error found. */
function parseExport(json: string):
  | { ok: true; presets: { name: string; jql: string }[] }
  | {
      ok: false;
      errors: ImportError[];
    } {
  const fail = (path: string, code: ImportErrorCode, message: string) => ({
    ok: false as const,
    errors: [{ path, code, message }],
  });
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return fail("$", "invalid-json", "The file is not valid JSON.");
  }
  if (!isRecord(data) || data.app !== PRESET_EXPORT_APP) {
    return fail("app", "wrong-app", "The file is not a You Ranker export.");
  }
  if (data.version !== PRESET_EXPORT_VERSION) {
    return fail(
      "version",
      "unsupported-version",
      `Only version ${PRESET_EXPORT_VERSION} exports can be imported.`
    );
  }
  if (!Array.isArray(data.presets)) {
    return fail("presets", "not-an-array", "presets must be a list.");
  }
  const errors: ImportError[] = [];
  const presets: { name: string; jql: string }[] = [];
  data.presets.forEach((item: unknown, i) => {
    const path = `presets[${i}]`;
    if (!isRecord(item)) {
      errors.push({
        path,
        code: "invalid-preset",
        message: "A preset must be an object with a name and JQL.",
      });
      return;
    }
    let ok = true;
    for (const field of ["name", "jql"] as const) {
      if (typeof item[field] !== "string") {
        ok = false;
        errors.push({
          path: `${path}.${field}`,
          code: "invalid-preset",
          message: `The ${field === "name" ? "name" : "JQL"} must be text.`,
        });
      }
    }
    if (!ok) return;
    const name = String(item.name).trim();
    const jql = String(item.jql).trim();
    const problems = fieldProblems(name, jql);
    for (const problem of problems) {
      errors.push({
        path: `${path}.${problem.field}`,
        code: "invalid-preset",
        message: messageFor(problem),
      });
    }
    if (problems.length === 0) presets.push({ name, jql });
  });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, presets };
}

export function createPresetStore({
  documents,
  context,
  now = Date.now,
  newId = () => globalThis.crypto.randomUUID(),
}: PresetStoreOptions): PresetStore {
  const defaults = defaultPresets(context);
  let seeding: Promise<void> | undefined;

  const timestamp = () => new Date(now()).toISOString();

  function seedInto(doc: UserDocument): void {
    for (const preset of defaults) {
      if (doc.seededDefaults.includes(preset.slug)) continue;
      doc.seededDefaults.push(preset.slug);
      if (doc.presets.length >= MAX_PRESETS) continue;
      const taken = new Set(doc.presets.map((p) => p.name.toLowerCase()));
      const at = timestamp();
      doc.presets.push({
        id: newId(),
        name: uniqueName(preset.name, taken),
        jql: preset.jql,
        createdAt: at,
        updatedAt: at,
      });
    }
  }

  async function seed(): Promise<void> {
    const doc = await documents.read();
    if (defaults.every((d) => doc.seededDefaults.includes(d.slug))) return;
    await documents.update(seedInto);
  }

  function ensureSeeded(): Promise<void> {
    if (seeding === undefined) {
      seeding = seed().catch((e: unknown) => {
        seeding = undefined;
        throw e;
      });
    }
    return seeding;
  }

  async function read(): Promise<UserDocument> {
    await ensureSeeded();
    return documents.read();
  }

  async function update(
    mutate: (doc: UserDocument) => UserDocument | void
  ): Promise<UserDocument> {
    await ensureSeeded();
    return documents.update(mutate);
  }

  /** Throws `duplicate-name` if another preset has this name (any case). */
  function throwIfNameTaken(
    draft: UserDocument,
    name: string,
    selfId: string | undefined
  ): void {
    const lower = name.toLowerCase();
    if (
      draft.presets.some(
        (p) => p.id !== selfId && p.name.toLowerCase() === lower
      )
    ) {
      throw new PresetError(
        "duplicate-name",
        `A preset named "${name}" already exists.`
      );
    }
  }

  async function save({ id, name, jql }: PresetInput): Promise<Preset> {
    const trimmedName = name.trim();
    const trimmedJql = jql.trim();
    const [problem] = fieldProblems(trimmedName, trimmedJql);
    if (problem) throw new PresetError(problem.code, messageFor(problem));
    let saved: Preset | undefined;
    await update((draft) => {
      const existing =
        id === undefined ? undefined : draft.presets.find((p) => p.id === id);
      if (id !== undefined && existing === undefined) throw notFound(id);
      throwIfNameTaken(draft, trimmedName, id);
      const at = timestamp();
      if (existing !== undefined) {
        existing.name = trimmedName;
        existing.jql = trimmedJql;
        existing.updatedAt = at;
        saved = copy(existing);
        return;
      }
      if (draft.presets.length >= MAX_PRESETS) {
        throw new PresetError(
          "too-many",
          `You can keep at most ${MAX_PRESETS} presets.`
        );
      }
      saved = {
        id: newId(),
        name: trimmedName,
        jql: trimmedJql,
        createdAt: at,
        updatedAt: at,
      };
      draft.presets.push(copy(saved));
    });
    // update() resolved, so mutate ran to the end and set it.
    return saved as Preset;
  }

  return {
    async list() {
      return (await read()).presets;
    },
    async get(id) {
      return (await read()).presets.find((p) => p.id === id);
    },
    save,
    async rename(id, name) {
      const trimmedName = name.trim();
      const [problem] = fieldProblems(trimmedName, "x").filter(
        (p) => p.field === "name"
      );
      if (problem) throw new PresetError(problem.code, messageFor(problem));
      let saved: Preset | undefined;
      // Everything happens inside the serialised update, so the JQL written
      // back is the draft's current one, never a stale read.
      await update((draft) => {
        const existing = draft.presets.find((p) => p.id === id);
        if (existing === undefined) throw notFound(id);
        throwIfNameTaken(draft, trimmedName, id);
        existing.name = trimmedName;
        existing.updatedAt = timestamp();
        saved = copy(existing);
      });
      // update() resolved, so mutate ran to the end and set it.
      return saved as Preset;
    },
    async delete(id) {
      await update((draft) => {
        const index = draft.presets.findIndex((p) => p.id === id);
        if (index === -1) throw notFound(id);
        draft.presets.splice(index, 1);
        if (draft.lastUsedId === id) draft.lastUsedId = null;
      });
    },
    async getLastUsedId() {
      return (await read()).lastUsedId;
    },
    async setLastUsedId(id) {
      await update((draft) => {
        if (id !== null && !draft.presets.some((p) => p.id === id)) {
          throw notFound(id);
        }
        draft.lastUsedId = id;
      });
    },
    async exportPresets() {
      const { presets } = await read();
      const payload = {
        app: PRESET_EXPORT_APP,
        version: PRESET_EXPORT_VERSION,
        presets: presets.map(({ name, jql }) => ({ name, jql })),
      };
      return JSON.stringify(payload, null, 2);
    },
    async importPresets(json, { mode }) {
      const parsed = parseExport(json);
      if (!parsed.ok) return { ok: false, errors: parsed.errors };
      const tooMany = new PresetError(
        "too-many",
        `You can keep at most ${MAX_PRESETS} presets.`
      );
      let result: ImportResult = { ok: true, added: 0, renamed: [] };
      try {
        await update((draft) => {
          const existing = mode === "replace" ? [] : draft.presets;
          if (existing.length + parsed.presets.length > MAX_PRESETS) {
            throw tooMany;
          }
          const taken = new Set(existing.map((p) => p.name.toLowerCase()));
          const renamed: { from: string; to: string }[] = [];
          const added: Preset[] = parsed.presets.map(({ name, jql }) => {
            const unique = uniqueName(name, taken);
            taken.add(unique.toLowerCase());
            if (unique !== name) renamed.push({ from: name, to: unique });
            const at = timestamp();
            return {
              id: newId(),
              name: unique,
              jql,
              createdAt: at,
              updatedAt: at,
            };
          });
          draft.presets = [...existing, ...added];
          if (mode === "replace") draft.lastUsedId = null;
          result = { ok: true, added: added.length, renamed };
        });
      } catch (e) {
        if (e !== tooMany) throw e;
        return {
          ok: false,
          errors: [
            { path: "presets", code: "too-many", message: tooMany.message },
          ],
        };
      }
      return result;
    },
  };
}
