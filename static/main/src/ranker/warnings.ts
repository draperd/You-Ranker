// The preview's warnings: what the engine reported (inversions, pulled-up
// blockers, broken cycles, external blockers, skipped sub-tasks) and what the
// run noticed (truncation, memory-only storage, no link types), as text a
// person can act on.
import type { BrokenLink, ExternalBlocker, RankResult, Tier } from "../ranking";

export const PREVIEW_WARNING_KINDS = [
  "inversion",
  "pulledUp",
  "brokenLink",
  "externalBlocker",
  "skippedSubtask",
  "truncated",
  "storageNotPersistent",
  "noLinkTypes",
] as const;
export type PreviewWarningKind = (typeof PREVIEW_WARNING_KINDS)[number];

export interface PreviewWarning {
  kind: PreviewWarningKind;
  /** The issues it is about (may be empty, e.g. for `truncated`). */
  keys: string[];
  text: string;
}

const TIER_NAMES: Record<Tier, string> = {
  1: "Done",
  2: "In Progress",
  3: "To Do",
};

export const STORAGE_NOT_PERSISTENT_TEXT =
  "Browser storage isn't available: caches last only for this session";

export const NO_LINK_TYPES_TEXT =
  "No link types are set to count as blockers, so links were ignored";

export function truncatedText(maxIssues: number): string {
  return `Only the first ${maxIssues} issues were ranked`;
}

export function inversionText(
  blocked: string,
  blockedStatus: string,
  blocker: string,
  blockerStatus: string
): string {
  return `${blocked} is ${blockedStatus} but blocked by ${blocker} (${blockerStatus})`;
}

/** `direct`: the pulled issue itself blocks the anchor (not via a chain). */
export function pulledUpText(
  key: string,
  keyStatus: string,
  anchor: string,
  anchorStatus: string,
  direct: boolean
): string {
  const relation = direct ? "which it blocks" : "which depends on it";
  return `${key} (${keyStatus}) was pulled up above ${anchor} (${anchorStatus}), ${relation} — fix the link or the status`;
}

export function brokenLinkText({
  blocker,
  blocked,
  cycle,
}: BrokenLink): string {
  const where =
    cycle.length === 2
      ? `Cycle ${cycle[0]} ⇄ ${cycle[1]}`
      : `Cycle among ${cycle.join(", ")}`;
  return `${where}: ignored the link ${blocker} blocks ${blocked}`;
}

export function externalBlockerText({
  blocker,
  blocked,
}: ExternalBlocker): string {
  return `${blocked} is blocked by ${blocker}, which isn't in this set`;
}

export function skippedSubtaskText(key: string): string {
  return `${key} is a sub-task: Jira ranks it inside its parent`;
}

export interface WarningInput {
  result: RankResult;
  /** The ranked issues' status names, by key. */
  issues: Readonly<Record<string, { statusName: string }>>;
  truncated: boolean;
  maxIssues: number;
  isPersistent: boolean;
  /** False when no link type counts as a blocker. */
  hasLinkTypes: boolean;
}

/**
 * Every warning for one run, run-level ones first. Under `pullBlockerUp`
 * the engine still lists the inversions it resolved; those are reported once,
 * as `pulledUp`, and only the unresolved ones (`resolvedBy: 'warn'`) as
 * `inversion`.
 */
export function buildWarnings({
  result,
  issues,
  truncated,
  maxIssues,
  isPersistent,
  hasLinkTypes,
}: WarningInput): PreviewWarning[] {
  const statusOf = (key: string, tier: Tier) =>
    issues[key]?.statusName ?? TIER_NAMES[tier];
  const warnings: PreviewWarning[] = [];

  if (truncated) {
    warnings.push({
      kind: "truncated",
      keys: [],
      text: truncatedText(maxIssues),
    });
  }
  if (!isPersistent) {
    warnings.push({
      kind: "storageNotPersistent",
      keys: [],
      text: STORAGE_NOT_PERSISTENT_TEXT,
    });
  }
  if (!hasLinkTypes) {
    warnings.push({ kind: "noLinkTypes", keys: [], text: NO_LINK_TYPES_TEXT });
  }

  const unresolved = result.inversions.filter(
    (inversion) => inversion.resolvedBy === "warn"
  );
  for (const { blocker, blocked, blockerTier, blockedTier } of unresolved) {
    warnings.push({
      kind: "inversion",
      keys: [blocked, blocker],
      text: inversionText(
        blocked,
        statusOf(blocked, blockedTier),
        blocker,
        statusOf(blocker, blockerTier)
      ),
    });
  }

  const directPairs = new Set(
    result.inversions.map((i) => `${i.blocker}\u0000${i.blocked}`)
  );
  for (const { key, fromTier, toTier, anchor } of result.pulledUp) {
    warnings.push({
      kind: "pulledUp",
      keys: [key, anchor],
      text: pulledUpText(
        key,
        statusOf(key, fromTier),
        anchor,
        statusOf(anchor, toTier),
        directPairs.has(`${key}\u0000${anchor}`)
      ),
    });
  }

  for (const link of result.brokenLinks) {
    warnings.push({
      kind: "brokenLink",
      keys: [...link.cycle],
      text: brokenLinkText(link),
    });
  }
  for (const link of result.externalBlockers) {
    warnings.push({
      kind: "externalBlocker",
      keys: [link.blocked, link.blocker],
      text: externalBlockerText(link),
    });
  }
  for (const { key } of result.skipped) {
    warnings.push({
      kind: "skippedSubtask",
      keys: [key],
      text: skippedSubtaskText(key),
    });
  }
  return warnings;
}
