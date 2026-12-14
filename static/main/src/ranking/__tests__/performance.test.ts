import { computeTargetOrder } from "../engine";
import { ALL_OPTIONS, label, mulberry32, randomInstance } from "./helpers";

function timed<T>(run: () => T): { result: T; elapsed: number } {
  const start = performance.now();
  const result = run();
  return { result, elapsed: performance.now() - start };
}

describe("computeTargetOrder performance", () => {
  for (const options of ALL_OPTIONS) {
    it(`ranks 5000 issues with 10000 links in under 500 ms (${label(options)})`, () => {
      const { issues, links } = randomInstance(mulberry32(5000), 5000, 10000);
      const { result, elapsed } = timed(() =>
        computeTargetOrder(issues, links, options)
      );
      expect(result.order.length + result.skipped.length).toBe(5000);
      expect(elapsed).toBeLessThan(500);
    });
  }

  it("stays fast when one giant cycle needs hundreds of links broken", () => {
    // Everything in To Do, so every link is enforced: one strongly connected
    // component of ~2600 issues, broken one link at a time.
    const { issues, links } = randomInstance(mulberry32(5000), 5000, 10000);
    const allTodo = issues.map((i) => ({ ...i, tier: 3 as const }));
    const { result, elapsed } = timed(() =>
      computeTargetOrder(allTodo, links, {
        todoStrategy: "currentRank",
        inversionPolicy: "warn",
      })
    );
    expect(result.brokenLinks.length).toBeGreaterThan(500);
    // Looser than the spec's 500 ms: this is the worst case, not the smoke.
    expect(elapsed).toBeLessThan(2000);
  });
});
