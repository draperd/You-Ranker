import {
  resolveCategoryEnteredAt,
  type CategoryEntryInput,
  type StatusChangeHistory,
} from "../category";

// Status ids: 1 To Do (new), 3 In Progress, 4 In Review (both
// indeterminate), 5 Done.
const statusCategories = new Map([
  ["1", { categoryKey: "new" }],
  ["3", { categoryKey: "indeterminate" }],
  ["4", { categoryKey: "indeterminate" }],
  ["5", { categoryKey: "done" }],
]);

const CREATED = "2026-01-01T00:00:00.000Z";
const T1 = "2026-02-01T00:00:00.000Z";
const T2 = "2026-03-01T00:00:00.000Z";
const T3 = "2026-04-01T00:00:00.000Z";

function input(overrides: Partial<CategoryEntryInput>): CategoryEntryInput {
  return {
    statusCategoryChangeDate: null,
    created: CREATED,
    currentStatusId: "3",
    statusCategories,
    ...overrides,
  };
}

function change(
  created: string,
  ...items: [string | null, string | null][]
): StatusChangeHistory {
  return { created, items: items.map(([from, to]) => ({ from, to })) };
}

describe("resolveCategoryEnteredAt", () => {
  it("uses statuscategorychangedate when present", () => {
    expect(
      resolveCategoryEnteredAt(
        input({
          statusCategoryChangeDate: "2026-05-05T10:00:00.000+0000",
          statusChangelog: [change(T1, ["1", "3"])],
        })
      )
    ).toEqual({
      enteredAt: Date.parse("2026-05-05T10:00:00.000+0000"),
      source: "field",
    });
  });

  it("treats an unparseable field as missing", () => {
    expect(
      resolveCategoryEnteredAt(
        input({ statusCategoryChangeDate: "not a date" })
      )
    ).toEqual({ enteredAt: Date.parse(CREATED), source: "created" });
  });

  it("walks back over In Review ↔ In Progress to the move out of To Do", () => {
    expect(
      resolveCategoryEnteredAt(
        input({
          statusChangelog: [
            change(T1, ["1", "3"]),
            change(T2, ["3", "4"]),
            change(T3, ["4", "3"]),
          ],
        })
      )
    ).toEqual({ enteredAt: Date.parse(T1), source: "changelog" });
  });

  it("handles histories given out of order", () => {
    expect(
      resolveCategoryEnteredAt(
        input({
          statusChangelog: [
            change(T3, ["4", "3"]),
            change(T1, ["1", "3"]),
            change(T2, ["3", "4"]),
          ],
        })
      )
    ).toEqual({ enteredAt: Date.parse(T1), source: "changelog" });
  });

  it("walks several items in one history from last to first", () => {
    // In one history: Done → In Progress, then In Progress → In Review.
    // The last item stays in the category; the earlier one entered it.
    expect(
      resolveCategoryEnteredAt(
        input({
          currentStatusId: "4",
          statusChangelog: [
            change(T1, ["1", "3"]),
            change(T2, ["5", "3"], ["3", "4"]),
          ],
        })
      )
    ).toEqual({ enteredAt: Date.parse(T2), source: "changelog" });
  });

  it("keeps the given order for histories with the same timestamp", () => {
    // Both at T2: the first given is walked first, steps back (In Progress
    // is the current category), and the second one entered it.
    expect(
      resolveCategoryEnteredAt(
        input({
          currentStatusId: "4",
          statusChangelog: [
            change(T1, ["5", "1"]),
            change(T2, ["3", "4"]),
            change(T2, ["1", "3"]),
          ],
        })
      )
    ).toEqual({ enteredAt: Date.parse(T2), source: "changelog" });
  });

  it("treats an unknown status id as a different category", () => {
    expect(
      resolveCategoryEnteredAt(
        input({
          statusChangelog: [change(T1, ["1", "3"]), change(T2, ["99", "3"])],
        })
      )
    ).toEqual({ enteredAt: Date.parse(T2), source: "changelog" });
  });

  it("treats a null from as a different category", () => {
    expect(
      resolveCategoryEnteredAt(
        input({ statusChangelog: [change(T2, [null, "3"])] })
      )
    ).toEqual({ enteredAt: Date.parse(T2), source: "changelog" });
  });

  it("falls back to created when the changelog never left the category", () => {
    expect(
      resolveCategoryEnteredAt(
        input({
          statusChangelog: [change(T1, ["4", "3"]), change(T2, ["3", "4"])],
          currentStatusId: "4",
        })
      )
    ).toEqual({ enteredAt: Date.parse(CREATED), source: "changelog" });
  });

  it("answers created (definitely) for an empty changelog", () => {
    expect(resolveCategoryEnteredAt(input({ statusChangelog: [] }))).toEqual({
      enteredAt: Date.parse(CREATED),
      source: "changelog",
    });
  });

  it("uses created when there is no changelog", () => {
    expect(resolveCategoryEnteredAt(input({}))).toEqual({
      enteredAt: Date.parse(CREATED),
      source: "created",
    });
  });

  it("uses created when the current status is unknown", () => {
    expect(
      resolveCategoryEnteredAt(
        input({
          currentStatusId: "42",
          statusChangelog: [change(T1, ["1", "42"])],
        })
      )
    ).toEqual({ enteredAt: Date.parse(CREATED), source: "created" });
  });
});
