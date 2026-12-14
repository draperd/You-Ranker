import { withRankOrder } from "../jql";

describe("withRankOrder", () => {
  it("appends the rank order when there is none", () => {
    expect(withRankOrder("project = ABC")).toBe(
      "project = ABC ORDER BY Rank ASC"
    );
  });

  it("strips a trailing ORDER BY", () => {
    expect(withRankOrder("project = ABC ORDER BY created DESC")).toBe(
      "project = ABC ORDER BY Rank ASC"
    );
  });

  it("matches mixed case and several spaces", () => {
    expect(withRankOrder("project = ABC order   By key")).toBe(
      "project = ABC ORDER BY Rank ASC"
    );
  });

  it("matches newlines and tabs between the words", () => {
    expect(withRankOrder("project = ABC\nORDER\n\t BY created\n")).toBe(
      "project = ABC ORDER BY Rank ASC"
    );
  });

  it("leaves an ORDER BY inside double quotes alone", () => {
    expect(withRankOrder('summary ~ "order by"')).toBe(
      'summary ~ "order by" ORDER BY Rank ASC'
    );
    expect(withRankOrder('summary ~ "order by" ORDER BY updated')).toBe(
      'summary ~ "order by" ORDER BY Rank ASC'
    );
  });

  it("leaves an ORDER BY inside single quotes alone", () => {
    expect(withRankOrder("summary ~ 'ORDER BY x' order by key")).toBe(
      "summary ~ 'ORDER BY x' ORDER BY Rank ASC"
    );
  });

  it("handles escaped quotes inside strings", () => {
    expect(
      withRankOrder('summary ~ "say \\" order by \\" it" ORDER BY key')
    ).toBe('summary ~ "say \\" order by \\" it" ORDER BY Rank ASC');
    expect(withRankOrder("summary ~ 'it\\'s order by'")).toBe(
      "summary ~ 'it\\'s order by' ORDER BY Rank ASC"
    );
  });

  it("returns only the rank order for empty or blank JQL", () => {
    expect(withRankOrder("")).toBe("ORDER BY Rank ASC");
    expect(withRankOrder("   \n ")).toBe("ORDER BY Rank ASC");
  });

  it("returns only the rank order for a JQL that is only ORDER BY", () => {
    expect(withRankOrder("ORDER BY x")).toBe("ORDER BY Rank ASC");
    expect(withRankOrder("  order by created DESC ")).toBe("ORDER BY Rank ASC");
  });

  it("does not match words that merely contain order by", () => {
    expect(withRankOrder("orderby = 1")).toBe("orderby = 1 ORDER BY Rank ASC");
    expect(withRankOrder("reorder by = 1")).toBe(
      "reorder by = 1 ORDER BY Rank ASC"
    );
    expect(withRankOrder("cf = order bypass")).toBe(
      "cf = order bypass ORDER BY Rank ASC"
    );
  });

  it("cuts at the last top-level ORDER BY", () => {
    expect(withRankOrder("a = 1 ORDER BY b ORDER BY c")).toBe(
      "a = 1 ORDER BY b ORDER BY Rank ASC"
    );
  });
});
