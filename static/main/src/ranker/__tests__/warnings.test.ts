import type { RankResult } from "../../ranking";
import {
  NO_LINK_TYPES_TEXT,
  STORAGE_NOT_PERSISTENT_TEXT,
  brokenLinkText,
  buildWarnings,
  externalBlockerText,
  inversionText,
  pulledUpText,
  skippedSubtaskText,
  truncatedText,
  type WarningInput,
} from "../warnings";

const emptyResult: RankResult = {
  order: [],
  skipped: [],
  inversions: [],
  brokenLinks: [],
  externalBlockers: [],
  pulledUp: [],
};

const input = (overrides: Partial<WarningInput> = {}): WarningInput => ({
  result: emptyResult,
  issues: {
    "YR-6": { statusName: "Selected" },
    "YR-8": { statusName: "In Review" },
  },
  truncated: false,
  maxIssues: 5000,
  isPersistent: true,
  hasLinkTypes: true,
  ...overrides,
});

describe("warning texts", () => {
  it("reads like the epic's examples", () => {
    expect(inversionText("YR-8", "In Progress", "YR-6", "To Do")).toBe(
      "YR-8 is In Progress but blocked by YR-6 (To Do)"
    );
    expect(pulledUpText("YR-6", "To Do", "YR-8", "In Progress", true)).toBe(
      "YR-6 (To Do) was pulled up above YR-8 (In Progress), which it blocks — fix the link or the status"
    );
    expect(pulledUpText("YR-1", "To Do", "YR-8", "In Progress", false)).toBe(
      "YR-1 (To Do) was pulled up above YR-8 (In Progress), which depends on it — fix the link or the status"
    );
    expect(
      brokenLinkText({
        blocker: "YR-5",
        blocked: "YR-4",
        cycle: ["YR-4", "YR-5"],
      })
    ).toBe("Cycle YR-4 ⇄ YR-5: ignored the link YR-5 blocks YR-4");
    expect(
      brokenLinkText({
        blocker: "YR-3",
        blocked: "YR-1",
        cycle: ["YR-1", "YR-2", "YR-3"],
      })
    ).toBe("Cycle among YR-1, YR-2, YR-3: ignored the link YR-3 blocks YR-1");
    expect(externalBlockerText({ blocker: "OPS-1", blocked: "YR-12" })).toBe(
      "YR-12 is blocked by OPS-1, which isn't in this set"
    );
    expect(skippedSubtaskText("YR-14")).toBe(
      "YR-14 is a sub-task: Jira ranks it inside its parent"
    );
    expect(truncatedText(100)).toBe("Only the first 100 issues were ranked");
  });
});

describe("buildWarnings", () => {
  it("has nothing to say about a clean run", () => {
    expect(buildWarnings(input())).toEqual([]);
  });

  it("puts the run-level warnings first", () => {
    const warnings = buildWarnings(
      input({
        truncated: true,
        maxIssues: 10,
        isPersistent: false,
        hasLinkTypes: false,
        result: {
          ...emptyResult,
          skipped: [{ key: "YR-14", reason: "subtask" }],
        },
      })
    );
    expect(warnings).toEqual([
      { kind: "truncated", keys: [], text: truncatedText(10) },
      {
        kind: "storageNotPersistent",
        keys: [],
        text: STORAGE_NOT_PERSISTENT_TEXT,
      },
      { kind: "noLinkTypes", keys: [], text: NO_LINK_TYPES_TEXT },
      {
        kind: "skippedSubtask",
        keys: ["YR-14"],
        text: skippedSubtaskText("YR-14"),
      },
    ]);
  });

  it("reports unresolved inversions with the issues' status names", () => {
    const warnings = buildWarnings(
      input({
        result: {
          ...emptyResult,
          inversions: [
            {
              blocker: "YR-6",
              blocked: "YR-8",
              blockerTier: 3,
              blockedTier: 2,
              resolvedBy: "warn",
            },
            // Not in the issue map: falls back to the tier names.
            {
              blocker: "YR-11",
              blocked: "YR-10",
              blockerTier: 2,
              blockedTier: 1,
              resolvedBy: "warn",
            },
          ],
        },
      })
    );
    expect(warnings).toEqual([
      {
        kind: "inversion",
        keys: ["YR-8", "YR-6"],
        text: "YR-8 is In Review but blocked by YR-6 (Selected)",
      },
      {
        kind: "inversion",
        keys: ["YR-10", "YR-11"],
        text: "YR-10 is Done but blocked by YR-11 (In Progress)",
      },
    ]);
  });

  it("reports a pulled-up blocker once, not also as an inversion", () => {
    const warnings = buildWarnings(
      input({
        result: {
          ...emptyResult,
          inversions: [
            {
              blocker: "YR-6",
              blocked: "YR-8",
              blockerTier: 3,
              blockedTier: 2,
              resolvedBy: "pullBlockerUp",
            },
          ],
          pulledUp: [
            { key: "YR-6", fromTier: 3, toTier: 2, anchor: "YR-8" },
            { key: "YR-1", fromTier: 3, toTier: 2, anchor: "YR-8" },
          ],
        },
      })
    );
    expect(warnings).toEqual([
      {
        kind: "pulledUp",
        keys: ["YR-6", "YR-8"],
        text: pulledUpText("YR-6", "Selected", "YR-8", "In Review", true),
      },
      {
        kind: "pulledUp",
        keys: ["YR-1", "YR-8"],
        text: pulledUpText("YR-1", "To Do", "YR-8", "In Review", false),
      },
    ]);
  });

  it("reports broken cycle links and external blockers", () => {
    const warnings = buildWarnings(
      input({
        result: {
          ...emptyResult,
          brokenLinks: [
            { blocker: "YR-5", blocked: "YR-4", cycle: ["YR-4", "YR-5"] },
          ],
          externalBlockers: [{ blocker: "OPS-1", blocked: "YR-12" }],
        },
      })
    );
    expect(warnings).toEqual([
      {
        kind: "brokenLink",
        keys: ["YR-4", "YR-5"],
        text: "Cycle YR-4 ⇄ YR-5: ignored the link YR-5 blocks YR-4",
      },
      {
        kind: "externalBlocker",
        keys: ["YR-12", "OPS-1"],
        text: "YR-12 is blocked by OPS-1, which isn't in this set",
      },
    ]);
  });
});
