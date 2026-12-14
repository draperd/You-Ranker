// Shared test helpers for the ranking engine: a seeded PRNG, issue builders
// and an independent model of which links must be respected.

import {
  INVERSION_POLICIES,
  TODO_STRATEGIES,
  type DependencyLink,
  type InversionPolicy,
  type RankableIssue,
  type RankOptions,
  type RankResult,
  type Tier,
  type TodoStrategy,
} from "../types";

/** mulberry32: a small, fast, seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomInt(rand: () => number, maxExclusive: number): number {
  return Math.floor(rand() * maxExclusive);
}

export function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(rand, i + 1);
    const tmp = copy[i] as T;
    copy[i] = copy[j] as T;
    copy[j] = tmp;
  }
  return copy;
}

/** A To Do, medium-priority, non-subtask issue unless overridden. */
export function issue(
  key: string,
  overrides: Partial<Omit<RankableIssue, "key">> = {}
): RankableIssue {
  return {
    key,
    baselineIndex: 0,
    tier: 3,
    categoryEnteredAt: null,
    priorityOrder: 2,
    created: 0,
    isSubtask: false,
    ...overrides,
  };
}

/** Issues whose baselineIndex is their position in the list. */
export function inBaselineOrder(
  issues: readonly RankableIssue[]
): RankableIssue[] {
  return issues.map((item, baselineIndex) => ({ ...item, baselineIndex }));
}

export function link(blocker: string, blocked: string): DependencyLink {
  return { blocker, blocked };
}

export const ALL_OPTIONS: RankOptions[] = TODO_STRATEGIES.flatMap(
  (todoStrategy: TodoStrategy) =>
    INVERSION_POLICIES.map((inversionPolicy: InversionPolicy) => ({
      todoStrategy,
      inversionPolicy,
    }))
);

export function label(options: RankOptions): string {
  return `${options.todoStrategy}/${options.inversionPolicy}`;
}

/** Effective tier per ranked key: own tier, or the pulled-up tier. */
export function effectiveTiers(
  issues: readonly RankableIssue[],
  result: RankResult
): Map<string, Tier> {
  const tiers = new Map<string, Tier>();
  for (const item of issues)
    if (!item.isSubtask) tiers.set(item.key, item.tier);
  for (const pulled of result.pulledUp) tiers.set(pulled.key, pulled.toTier);
  return tiers;
}

/**
 * The links the order must respect, computed independently of the engine:
 * both ends ranked, not a self-link, equal effective tiers, not broken.
 */
export function respectedLinks(
  issues: readonly RankableIssue[],
  links: readonly DependencyLink[],
  result: RankResult
): DependencyLink[] {
  const tiers = effectiveTiers(issues, result);
  const broken = new Set(
    result.brokenLinks.map((b) => `${b.blocker}->${b.blocked}`)
  );
  return links.filter((l) => {
    const blockerTier = tiers.get(l.blocker);
    const blockedTier = tiers.get(l.blocked);
    return (
      l.blocker !== l.blocked &&
      blockerTier !== undefined &&
      blockerTier === blockedTier &&
      !broken.has(`${l.blocker}->${l.blocked}`)
    );
  });
}

export function positions(order: readonly string[]): Map<string, number> {
  return new Map(order.map((key, i) => [key, i]));
}

export interface RandomInstance {
  issues: RankableIssue[];
  links: DependencyLink[];
}

/** A random instance: random tiers, priorities, dates, subtasks and links (incl. cycles, external). */
export function randomInstance(
  rand: () => number,
  size: number,
  linkCount: number
): RandomInstance {
  const projects = ["ABC", "XY", "ABD"];
  const keys = new Set<string>();
  while (keys.size < size) {
    const project = projects[randomInt(rand, projects.length)] as string;
    keys.add(`${project}-${1 + randomInt(rand, size * 3)}`);
  }
  const priorities = [0, 1, 2, 3, 4, Number.POSITIVE_INFINITY];
  const maybeDate = (): number | null =>
    rand() < 0.3 ? null : 1_700_000_000_000 + randomInt(rand, 50) * 86_400_000;
  const issues = inBaselineOrder(
    shuffled([...keys], rand).map((key) =>
      issue(key, {
        tier: (1 + randomInt(rand, 3)) as Tier,
        categoryEnteredAt: maybeDate(),
        priorityOrder: priorities[randomInt(rand, priorities.length)] as number,
        created: 1_600_000_000_000 + randomInt(rand, 20) * 86_400_000,
        startDate: rand() < 0.5 ? maybeDate() : undefined,
        endDate: maybeDate(),
        isSubtask: rand() < 0.05,
      })
    )
  );
  const pool = [...keys];
  const links: DependencyLink[] = [];
  for (let i = 0; i < linkCount; i++) {
    const blocker =
      rand() < 0.03
        ? `EXT-${randomInt(rand, 5)}`
        : (pool[randomInt(rand, pool.length)] as string);
    links.push(link(blocker, pool[randomInt(rand, pool.length)] as string));
  }
  return { issues, links };
}
