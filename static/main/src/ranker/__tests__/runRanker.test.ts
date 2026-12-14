import { computeTargetOrder } from "../../ranking";
import type { RankerSettings } from "../../storage";
import { RankerError } from "../errors";
import { RUN_PHASES, runRanker, type RunRankerOptions } from "../runRanker";
import { DEFAULT_SETTINGS } from "../settings";
import {
  STATUSES,
  blockedBy,
  blocks,
  fakeJira,
  idOf,
  issue,
  memoryStorage,
  type FakeJiraOptions,
} from "./fakes";

vi.mock("../../ranking", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../ranking")>();
  return { ...actual, computeTargetOrder: vi.fn(actual.computeTargetOrder) };
});

const linksPassed = () => vi.mocked(computeTargetOrder).mock.calls.at(-1)?.[1];

const day = (d: number) =>
  `2026-01-${String(d).padStart(2, "0")}T10:00:00.000+0000`;

function setup(
  jiraOptions: FakeJiraOptions,
  settings: Partial<RankerSettings> = {},
  storage = memoryStorage()
) {
  const jira = fakeJira(jiraOptions);
  const options: RunRankerOptions = {
    jira,
    storage,
    jql: "project = A",
    settings: { ...DEFAULT_SETTINGS, ...settings },
  };
  return { jira, storage, options, run: () => runRanker(options) };
}

describe("runRanker", () => {
  it("ranks Done, In Progress, To Do and plans the moves", async () => {
    const { jira, run } = setup({
      issues: [
        issue({ key: "A-1", category: "new", priorityId: "3" }),
        issue({ key: "A-2", category: "indeterminate", priorityId: null }),
        issue({ key: "A-3", category: "done" }),
      ],
    });
    const model = await run();

    expect(model.before).toEqual(["A-1", "A-2", "A-3"]);
    expect(model.after).toEqual(["A-3", "A-2", "A-1"]);
    expect(model.plan.movedKeys).toHaveLength(2);
    expect(model.stats).toEqual({
      total: 3,
      moved: 2,
      calls: model.plan.moves.length,
      changelogFetched: 0,
      cacheHits: 0,
    });
    expect(model.stats.calls).toBeGreaterThan(0);
    expect(model.issues["A-3"]).toEqual({
      key: "A-3",
      id: idOf("A-3"),
      summary: "Summary of A-3",
      issueTypeName: "Story",
      statusName: "Done",
      categoryKey: "done",
      tier: 1,
      priorityName: "Medium",
      beforeIndex: 2,
      afterIndex: 0,
      delta: 2,
      moved: model.plan.movedKeys.includes("A-3"),
    });
    expect(model.issues["A-1"]?.delta).toBe(-2);
    expect(model.issues["A-2"]).toMatchObject({
      tier: 2,
      priorityName: null,
      delta: 0,
    });
    for (const key of model.before) {
      expect(model.issues[key]?.moved).toBe(model.plan.movedKeys.includes(key));
    }
    expect(model.truncated).toBe(false);
    expect(model.warnings).toEqual([]);
    expect(jira.rankIssues).not.toHaveBeenCalled();
  });

  it("plans nothing when the issues are already in order", async () => {
    const { run } = setup({
      issues: [
        issue({ key: "A-3", category: "done" }),
        issue({ key: "A-2", category: "indeterminate" }),
        issue({ key: "A-1", category: "new" }),
      ],
    });
    const model = await run();
    expect(model.after).toEqual(model.before);
    expect(model.stats).toMatchObject({ total: 3, moved: 0, calls: 0 });
    expect(Object.values(model.issues).every((i) => !i.moved)).toBe(true);
    expect(Object.values(model.issues).every((i) => i.delta === 0)).toBe(true);
  });

  it("reports each phase in order", async () => {
    const { options } = setup({ issues: [issue({ key: "A-1" })] });
    const onPhase = vi.fn();
    await runRanker({ ...options, onPhase });
    expect(onPhase.mock.calls.map(([phase]) => phase)).toEqual([...RUN_PHASES]);
  });

  describe("status categories", () => {
    it("uses the cached map without calling Jira", async () => {
      const storage = memoryStorage();
      storage.statusCategories.set({ ...STATUSES });
      const { jira, run } = setup(
        { issues: [issue({ key: "A-1" })] },
        {},
        storage
      );
      await run();
      expect(jira.getStatuses).not.toHaveBeenCalled();
    });

    it("fetches and caches the map on a miss", async () => {
      const { jira, storage, run } = setup({ issues: [issue({ key: "A-1" })] });
      await run();
      expect(jira.getStatuses).toHaveBeenCalledTimes(1);
      expect(storage.statusCategories.get()).toEqual(STATUSES);
    });
  });

  describe("category entry dates", () => {
    const updated = day(20);

    it("takes the field, then the cache, then ONE bulkfetch for the misses", async () => {
      const storage = memoryStorage();
      storage.categoryEntries.setMany([
        // Hit: same updated and category.
        {
          issueKey: "A-2",
          updated,
          categoryKey: "indeterminate",
          categoryEnteredAt: Date.parse(day(5)),
        },
        // Miss: the category changed since.
        {
          issueKey: "A-4",
          updated,
          categoryKey: "new",
          categoryEnteredAt: Date.parse(day(2)),
        },
        // Miss: stored for another `updated`.
        {
          issueKey: "A-5",
          updated: day(19),
          categoryKey: "indeterminate",
          categoryEnteredAt: Date.parse(day(30)),
        },
      ]);
      const ip = { category: "indeterminate" as const, updated };
      const { jira, run } = setup(
        {
          issues: [
            issue({ key: "A-1", ...ip, categoryChanged: day(15) }),
            issue({ key: "A-2", ...ip, categoryChanged: null }),
            issue({ key: "A-3", ...ip, categoryChanged: null }),
            issue({ key: "A-4", ...ip, categoryChanged: null }),
            issue({ key: "A-5", ...ip, categoryChanged: null, statusId: "4" }),
            issue({ key: "A-6", ...ip, categoryChanged: null, subtask: true }),
          ],
          changelogs: {
            [idOf("A-3")]: [
              { created: day(10), items: [{ from: "1", to: "3" }] },
            ],
            [idOf("A-5")]: [
              { created: day(3), items: [{ from: "2", to: "3" }] },
              { created: day(12), items: [{ from: "3", to: "4" }] },
            ],
          },
        },
        {},
        storage
      );
      const model = await run();

      expect(jira.bulkFetchStatusChangelogs).toHaveBeenCalledTimes(1);
      expect(jira.bulkFetchStatusChangelogs).toHaveBeenCalledWith([
        idOf("A-3"),
        idOf("A-4"),
        idOf("A-5"),
      ]);
      // In Progress sorts by when it entered the category, oldest first:
      // A-4 has no history (created, Jan 1), A-5 Jan 3, A-2 Jan 5 (cache),
      // A-3 Jan 10, A-1 Jan 15 (field).
      expect(model.after).toEqual(["A-4", "A-5", "A-2", "A-3", "A-1"]);
      expect(model.stats).toMatchObject({ changelogFetched: 3, cacheHits: 1 });
      expect(storage.categoryEntries.get("A-3", updated)).toEqual({
        categoryKey: "indeterminate",
        categoryEnteredAt: Date.parse(day(10)),
      });
      expect(storage.categoryEntries.get("A-4", updated)).toEqual({
        categoryKey: "indeterminate",
        categoryEnteredAt: Date.parse(day(1)),
      });

      // A second run hits the cache for every miss: no bulkfetch at all.
      const again = await runRanker({
        jira,
        storage,
        jql: "x",
        settings: DEFAULT_SETTINGS,
      });
      expect(jira.bulkFetchStatusChangelogs).toHaveBeenCalledTimes(1);
      expect(again.stats).toMatchObject({ changelogFetched: 0, cacheHits: 4 });
      expect(again.after).toEqual(model.after);
    });

    it("doesn't cache an issue whose status is unknown", async () => {
      const base = issue({
        key: "A-1",
        category: "indeterminate",
        categoryChanged: null,
      });
      const mystery = {
        ...base,
        status: {
          id: "99",
          name: "Mystery",
          categoryKey: "indeterminate" as const,
        },
      };
      const { jira, storage, run } = setup({ issues: [mystery] });
      await run();
      expect(jira.bulkFetchStatusChangelogs).toHaveBeenCalledWith([
        idOf("A-1"),
      ]);
      expect(storage.categoryEntries.get("A-1", base.updated)).toBeUndefined();
    });
  });

  describe("links", () => {
    it("maps both directions, dedupes, and drops Done outside blockers", async () => {
      const { run } = setup(
        {
          issues: [
            issue({ key: "A-1", links: [blocks("A-2")] }),
            issue({ key: "A-2", links: [blockedBy("A-1")] }),
            issue({ key: "A-3", links: [blockedBy("X-9")] }),
            issue({ key: "A-4", links: [blockedBy("X-8", "done")] }),
            issue({ key: "A-5", links: [blocks("A-1", "new", "Relates")] }),
            issue({ key: "A-6", links: [blocks("A-1", "new", "Dependency")] }),
            issue({
              key: "A-7",
              links: [blockedBy("A-6", "done", "Dependency")],
            }),
          ],
        },
        { linkTypeNames: ["blocks", "DEPENDENCY"], todoStrategy: "currentRank" }
      );
      const model = await run();
      expect(linksPassed()).toEqual([
        { blocker: "A-1", blocked: "A-2" },
        { blocker: "X-9", blocked: "A-3" },
        { blocker: "A-6", blocked: "A-1" },
        // A Done blocker inside the set still counts.
        { blocker: "A-6", blocked: "A-7" },
      ]);
      expect(model.after).toEqual([
        "A-3",
        "A-4",
        "A-5",
        "A-6",
        "A-1",
        "A-2",
        "A-7",
      ]);
      expect(model.warnings).toEqual([
        {
          kind: "externalBlocker",
          keys: ["A-3", "X-9"],
          text: "A-3 is blocked by X-9, which isn't in this set",
        },
      ]);
    });

    it("fails with the available names when a link type is missing", async () => {
      const { jira, run } = setup(
        { issues: [issue({ key: "A-1" })] },
        { linkTypeNames: ["Blocks", "Clones"] }
      );
      const error = await run().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RankerError);
      expect(error).toMatchObject({ code: "linkTypeMissing" });
      expect((error as Error).message).toBe(
        'Jira has no issue link type named "Clones". Available link types: Blocks, Relates, Dependency.'
      );
      expect(jira.searchIssues).not.toHaveBeenCalled();
    });

    it("says so when the site has no link types at all", async () => {
      const { run } = setup(
        { issues: [issue({ key: "A-1" })], linkTypes: [] },
        { linkTypeNames: ["Blocks"] }
      );
      await expect(run()).rejects.toThrow("Available link types: none.");
    });

    it("ignores every link with no link types, and warns", async () => {
      const { run } = setup(
        {
          issues: [
            issue({ key: "A-1", links: [blockedBy("A-2")] }),
            issue({ key: "A-2", links: [blocks("A-1")] }),
          ],
        },
        { linkTypeNames: [], todoStrategy: "currentRank" }
      );
      const model = await run();
      expect(linksPassed()).toEqual([]);
      expect(model.after).toEqual(["A-1", "A-2"]);
      expect(model.warnings.map((w) => w.kind)).toEqual(["noLinkTypes"]);
    });

    it("pulls a To Do blocker up and warns about it", async () => {
      const { run } = setup({
        issues: [
          issue({
            key: "A-1",
            category: "indeterminate",
            links: [blockedBy("A-2")],
          }),
          issue({ key: "A-2", links: [blocks("A-1", "indeterminate")] }),
        ],
      });
      const model = await run();
      expect(model.after).toEqual(["A-2", "A-1"]);
      expect(model.warnings).toEqual([
        {
          kind: "pulledUp",
          keys: ["A-2", "A-1"],
          text: "A-2 (To Do) was pulled up above A-1 (In Progress), which it blocks — fix the link or the status",
        },
      ]);
    });
  });

  describe("search", () => {
    it("asks for the picked date fields and orders To Do by them", async () => {
      const { jira, options } = setup(
        {
          issues: [
            issue({ key: "A-1", extraFields: { customfield_1: "2026-02-10" } }),
            issue({ key: "A-2", dueDate: "2026-02-05" }),
            issue({ key: "A-3", extraFields: { customfield_1: "nope" } }),
            issue({ key: "A-4", extraFields: { customfield_1: "2026-02-01" } }),
            issue({ key: "A-5", extraFields: { customfield_1: 42 } }),
          ],
        },
        {
          todoStrategy: "dates",
          todoStartDateField: "customfield_1",
          todoEndDateField: "duedate",
          maxIssues: 123,
        }
      );
      const controller = new AbortController();
      const model = await runRanker({ ...options, signal: controller.signal });
      expect(jira.searchIssues).toHaveBeenCalledWith("project = A", {
        maxIssues: 123,
        signal: controller.signal,
        fields: ["customfield_1"],
      });
      expect(model.after).toEqual(["A-4", "A-2", "A-1", "A-3", "A-5"]);
    });

    it("asks for a custom end field, and no date fields for other strategies", async () => {
      const issues = [issue({ key: "A-1" })];
      const dated = setup(
        { issues },
        {
          todoStrategy: "dates",
          todoStartDateField: null,
          todoEndDateField: "customfield_2",
        }
      );
      await dated.run();
      expect(dated.jira.searchIssues.mock.calls[0]).toEqual([
        "project = A",
        expect.objectContaining({ fields: ["customfield_2"] }),
      ]);
      const ranked = setup(
        { issues },
        { todoStrategy: "currentRank", todoStartDateField: "customfield_1" }
      );
      await ranked.run();
      expect(ranked.jira.searchIssues.mock.calls[0]).toEqual([
        "project = A",
        expect.objectContaining({ fields: [] }),
      ]);
    });

    it("orders To Do by priority, unknown and no priority last", async () => {
      const { run } = setup(
        {
          issues: [
            issue({ key: "A-1", priorityId: null }),
            issue({ key: "A-2", priorityId: "3" }),
            issue({ key: "A-3", priorityId: "1" }),
            issue({ key: "A-4", priorityId: "9" }),
          ],
        },
        { todoStrategy: "priority" }
      );
      expect((await run()).after).toEqual(["A-3", "A-2", "A-1", "A-4"]);
    });

    it("orders To Do by creation for the created strategy", async () => {
      const { run } = setup(
        {
          issues: [
            issue({ key: "A-1", categoryChanged: "bad", created: day(9) }),
            issue({ key: "A-2", categoryChanged: "bad", created: "bad" }),
            issue({ key: "A-3", categoryChanged: "bad", created: day(3) }),
          ],
        },
        { todoStrategy: "created" }
      );
      expect((await run()).after).toEqual(["A-2", "A-3", "A-1"]);
    });

    it("leaves sub-tasks out and warns about them", async () => {
      const { run } = setup({
        issues: [
          issue({ key: "A-1" }),
          issue({ key: "A-2", subtask: true, links: [blocks("A-1")] }),
          issue({ key: "A-3", category: "done" }),
        ],
      });
      const model = await run();
      expect(model.before).toEqual(["A-1", "A-3"]);
      expect(model.after).toEqual(["A-3", "A-1"]);
      expect(Object.keys(model.issues)).toEqual(["A-1", "A-3"]);
      expect(model.stats.total).toBe(2);
      expect(model.warnings).toEqual([
        {
          kind: "skippedSubtask",
          keys: ["A-2"],
          text: "A-2 is a sub-task: Jira ranks it inside its parent",
        },
      ]);
    });

    it("passes truncation through, with a warning", async () => {
      const { run } = setup(
        { issues: [issue({ key: "A-1" })], truncated: true },
        { maxIssues: 1 }
      );
      const model = await run();
      expect(model.truncated).toBe(true);
      expect(model.warnings).toEqual([
        {
          kind: "truncated",
          keys: [],
          text: "Only the first 1 issues were ranked",
        },
      ]);
    });

    it("warns when browser storage isn't persistent", async () => {
      const { run } = setup(
        { issues: [issue({ key: "A-1" })] },
        {},
        memoryStorage(false)
      );
      const model = await run();
      expect(model.warnings.map((w) => w.kind)).toEqual([
        "storageNotPersistent",
      ]);
    });
  });

  describe("abort", () => {
    it("does nothing when already aborted", async () => {
      const { jira, options } = setup({ issues: [issue({ key: "A-1" })] });
      const controller = new AbortController();
      controller.abort();
      const onPhase = vi.fn();
      const error = await runRanker({
        ...options,
        signal: controller.signal,
        onPhase,
      }).catch((e: unknown) => e);
      expect(error).toMatchObject({ name: "AbortError" });
      expect(onPhase).not.toHaveBeenCalled();
      expect(jira.getStatuses).not.toHaveBeenCalled();
    });

    it("stops between phases with the signal's reason", async () => {
      const { jira, options } = setup({ issues: [issue({ key: "A-1" })] });
      const controller = new AbortController();
      const reason = new Error("stop");
      const onPhase = vi.fn((phase: string) => {
        if (phase === "metadata") controller.abort(reason);
      });
      await expect(
        runRanker({ ...options, signal: controller.signal, onPhase })
      ).rejects.toBe(reason);
      expect(onPhase).toHaveBeenCalledTimes(1);
      expect(jira.searchIssues).not.toHaveBeenCalled();
    });

    it("stops after the search when aborted during it", async () => {
      const { jira, options } = setup({
        issues: [issue({ key: "A-1", categoryChanged: null })],
      });
      const controller = new AbortController();
      jira.searchIssues.mockImplementationOnce(async () => {
        controller.abort();
        return { issues: [], truncated: false };
      });
      await expect(
        runRanker({ ...options, signal: controller.signal })
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(jira.bulkFetchStatusChangelogs).not.toHaveBeenCalled();
      expect(computeTargetOrder).not.toHaveBeenCalled();
    });

    it("throws an AbortError when the signal has no reason", async () => {
      const { options } = setup({ issues: [issue({ key: "A-1" })] });
      const signal = { aborted: true, reason: undefined } as AbortSignal;
      await expect(runRanker({ ...options, signal })).rejects.toMatchObject({
        name: "AbortError",
      });
    });
  });
});
