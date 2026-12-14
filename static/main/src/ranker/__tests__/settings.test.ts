import * as ranking from "../../ranking";
import { DEFAULT_RANK_OPTIONS } from "../../ranking";
import * as storage from "../../storage";
import { MAX_ISSUES_CAP, normalizeSettings } from "../../storage";
import {
  DEFAULT_SETTINGS,
  INVERSION_POLICIES_MATCH,
  TODO_STRATEGIES_MATCH,
  toRankOptions,
} from "../settings";

describe("DEFAULT_SETTINGS", () => {
  it("counts Blocks links and follows Dave's D1/D2", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      linkTypeNames: ["Blocks"],
      todoStrategy: "dates",
      inversionPolicy: "pullBlockerUp",
      todoStartDateField: null,
      todoEndDateField: "duedate",
      maxIssues: MAX_ISSUES_CAP,
    });
    expect(toRankOptions(DEFAULT_SETTINGS)).toEqual(DEFAULT_RANK_OPTIONS);
  });

  it("is already normalised", () => {
    expect(normalizeSettings(DEFAULT_SETTINGS, DEFAULT_SETTINGS)).toEqual(
      DEFAULT_SETTINGS
    );
  });
});

describe("toRankOptions", () => {
  it("keeps only the engine's options", () => {
    expect(
      toRankOptions({
        ...DEFAULT_SETTINGS,
        todoStrategy: "priority",
        inversionPolicy: "warn",
      })
    ).toEqual({ todoStrategy: "priority", inversionPolicy: "warn" });
  });
});

describe("storage and ranking names", () => {
  it("match at compile time and at run time", () => {
    expect(TODO_STRATEGIES_MATCH).toBe(true);
    expect(INVERSION_POLICIES_MATCH).toBe(true);
    expect([...storage.TODO_STRATEGIES]).toEqual([...ranking.TODO_STRATEGIES]);
    expect([...storage.INVERSION_POLICIES]).toEqual([
      ...ranking.INVERSION_POLICIES,
    ]);
  });
});
