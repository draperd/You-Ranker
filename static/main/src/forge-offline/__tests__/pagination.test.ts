import { pageAgile, pageSearch } from "../pagination";

const items = Array.from({ length: 120 }, (_, i) => i);
const q = (query: string) => new URLSearchParams(query);

describe("pageAgile", () => {
  it("defaults to the first page of 50", () => {
    const page = pageAgile(items, q(""));
    expect(page).toMatchObject({
      startAt: 0,
      maxResults: 50,
      total: 120,
      isLast: false,
    });
    expect(page.values).toEqual(items.slice(0, 50));
  });

  it("reads startAt and maxResults from the query", () => {
    const page = pageAgile(items, q("startAt=10&maxResults=5"));
    expect(page).toMatchObject({ startAt: 10, maxResults: 5, isLast: false });
    expect(page.values).toEqual([10, 11, 12, 13, 14]);
  });

  it("clamps maxResults to the cap", () => {
    expect(pageAgile(items, q("maxResults=500")).maxResults).toBe(50);
    const page = pageAgile(items, q("maxResults=500"), {
      defaultMaxResults: 10,
      maxResultsCap: 100,
    });
    expect(page.maxResults).toBe(100);
    expect(page.values).toHaveLength(100);
    expect(pageAgile(items, q(""), { defaultMaxResults: 10 }).maxResults).toBe(
      10
    );
  });

  it.each([
    "startAt=-1&maxResults=-5",
    "startAt=abc&maxResults=1.5",
    "maxResults=0",
  ])("falls back to the defaults for invalid input (%s)", (query) => {
    const page = pageAgile(items, q(query));
    expect(page.startAt).toBe(0);
    expect(page.maxResults).toBe(50);
  });

  it("gives an empty last page when startAt is beyond the end", () => {
    const page = pageAgile(items, q("startAt=500"));
    expect(page).toMatchObject({ startAt: 500, total: 120, isLast: true });
    expect(page.values).toEqual([]);
  });

  it("is last exactly at the boundary", () => {
    expect(pageAgile(items, q("startAt=50")).isLast).toBe(false);
    expect(pageAgile(items, q("startAt=100")).isLast).toBe(true);
    expect(pageAgile(items.slice(0, 50), q("")).isLast).toBe(true);
    expect(pageAgile(items.slice(0, 51), q("")).isLast).toBe(false);
  });

  it("handles no items", () => {
    expect(pageAgile([], q(""))).toEqual({
      maxResults: 50,
      startAt: 0,
      total: 0,
      isLast: true,
      values: [],
    });
  });
});

describe("pageSearch", () => {
  it("uses the search envelope (issues, no isLast)", () => {
    const page = pageSearch(items, q("startAt=100&maxResults=1000"), {
      maxResultsCap: 1000,
    });
    expect(page).toEqual({
      startAt: 100,
      maxResults: 1000,
      total: 120,
      issues: items.slice(100),
    });
    expect(page).not.toHaveProperty("values");
  });

  it("defaults to 50 and caps at the default", () => {
    const page = pageSearch(items, q("maxResults=1000"));
    expect(page.maxResults).toBe(50);
    expect(page.issues).toHaveLength(50);
  });
});
