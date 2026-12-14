import { normaliseIssue, toCategoryKey } from "../normalise";
import type { RawIssue } from "../types";

const status = (id: string, key: string) => ({
  id,
  name: `Status ${id}`,
  statusCategory: { key },
});

const fullIssue: RawIssue = {
  id: "10001",
  key: "ABC-1",
  fields: {
    summary: "Do the thing",
    status: status("3", "indeterminate"),
    priority: { id: "2", name: "High" },
    issuetype: { name: "Story", subtask: false },
    created: "2026-01-01T10:00:00.000+0000",
    updated: "2026-01-02T10:00:00.000+0000",
    resolutiondate: "2026-01-03T10:00:00.000+0000",
    statuscategorychangedate: "2026-01-02T09:00:00.000+0000",
    duedate: "2026-02-01",
    parent: { id: "10000", key: "ABC-0" },
    issuelinks: [
      {
        id: "1",
        type: {
          id: "10",
          name: "Blocks",
          inward: "is blocked by",
          outward: "blocks",
        },
        outwardIssue: { key: "ABC-2", fields: { status: status("1", "new") } },
      },
      {
        id: "2",
        type: {
          id: "10",
          name: "Blocks",
          inward: "is blocked by",
          outward: "blocks",
        },
        inwardIssue: { key: "ABC-3", fields: { status: status("5", "done") } },
      },
    ],
    customfield_100: 5,
  },
};

describe("normaliseIssue", () => {
  it("normalises a full raw issue", () => {
    expect(normaliseIssue(fullIssue)).toEqual({
      id: "10001",
      key: "ABC-1",
      summary: "Do the thing",
      issueType: { name: "Story", subtask: false },
      status: { id: "3", name: "Status 3", categoryKey: "indeterminate" },
      priority: { id: "2", name: "High" },
      created: "2026-01-01T10:00:00.000+0000",
      updated: "2026-01-02T10:00:00.000+0000",
      resolutionDate: "2026-01-03T10:00:00.000+0000",
      statusCategoryChangeDate: "2026-01-02T09:00:00.000+0000",
      dueDate: "2026-02-01",
      parentKey: "ABC-0",
      links: [
        {
          typeName: "Blocks",
          direction: "outward",
          otherKey: "ABC-2",
          otherCategoryKey: "new",
        },
        {
          typeName: "Blocks",
          direction: "inward",
          otherKey: "ABC-3",
          otherCategoryKey: "done",
        },
      ],
    });
  });

  it("copies requested extra fields, null when missing", () => {
    const issue = normaliseIssue(fullIssue, ["customfield_100", "cf_missing"]);
    expect(issue.extraFields).toEqual({
      customfield_100: 5,
      cf_missing: null,
    });
  });

  it("turns missing optional fields into null or []", () => {
    const issue = normaliseIssue({
      id: "1",
      key: "X-1",
      fields: { priority: null },
    });
    expect(issue).toEqual({
      id: "1",
      key: "X-1",
      summary: "",
      issueType: { name: "", subtask: false },
      status: { id: "", name: "", categoryKey: "new" },
      priority: null,
      created: "",
      updated: "",
      resolutionDate: null,
      statusCategoryChangeDate: null,
      dueDate: null,
      parentKey: null,
      links: [],
    });
    expect(issue.extraFields).toBeUndefined();
  });

  it("defaults subtask to false and keeps a subtask flag", () => {
    expect(
      normaliseIssue({
        id: "1",
        key: "X-1",
        fields: { issuetype: { name: "Task" } },
      }).issueType
    ).toEqual({ name: "Task", subtask: false });
    expect(
      normaliseIssue({
        id: "2",
        key: "X-2",
        fields: {
          issuetype: { name: "Sub-task", subtask: true },
          parent: { key: "X-1" },
        },
      })
    ).toMatchObject({
      issueType: { name: "Sub-task", subtask: true },
      parentKey: "X-1",
    });
  });

  it("skips links with neither side and defaults a missing other status", () => {
    const issue = normaliseIssue({
      id: "1",
      key: "X-1",
      fields: {
        issuelinks: [
          {
            type: {
              id: "1",
              name: "Relates",
              inward: "relates",
              outward: "relates",
            },
          },
          {
            type: {
              id: "1",
              name: "Relates",
              inward: "relates",
              outward: "relates",
            },
            inwardIssue: { key: "X-9" },
          },
        ],
      },
    });
    expect(issue.links).toEqual([
      {
        typeName: "Relates",
        direction: "inward",
        otherKey: "X-9",
        otherCategoryKey: "new",
      },
    ]);
  });
});

describe("toCategoryKey", () => {
  it("maps known keys and defaults the rest to new", () => {
    expect(toCategoryKey("done")).toBe("done");
    expect(toCategoryKey("indeterminate")).toBe("indeterminate");
    expect(toCategoryKey("new")).toBe("new");
    expect(toCategoryKey("undefined")).toBe("new");
    expect(toCategoryKey(undefined)).toBe("new");
  });
});
