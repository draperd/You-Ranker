// When did an issue enter its current status category? (epic §3A)
// The shapes below are structurally compatible with jira/types.ts
// (ChangelogHistory, StatusInfo), so the orchestrator passes the client's
// results straight through.

export interface StatusChangeItem {
  from: string | null;
  to: string | null;
}

export interface StatusChangeHistory {
  /** ISO timestamp of the change. */
  created: string;
  items: readonly StatusChangeItem[];
}

export interface CategoryEntryInput {
  /** Jira's `statuscategorychangedate` (ISO), when present. */
  statusCategoryChangeDate: string | null;
  /** The issue's creation time (ISO). */
  created: string;
  currentStatusId: string;
  /** Status-field histories; undefined when the changelog wasn't fetched. */
  statusChangelog?: readonly StatusChangeHistory[];
  /** Status id → its category, as returned by the statuses call. */
  statusCategories: ReadonlyMap<string, { categoryKey: string }>;
}

export interface CategoryEntry {
  enteredAt: number;
  source: "field" | "changelog" | "created";
}

export function resolveCategoryEnteredAt(
  input: CategoryEntryInput
): CategoryEntry {
  if (input.statusCategoryChangeDate !== null) {
    const fromField = Date.parse(input.statusCategoryChangeDate);
    if (!Number.isNaN(fromField)) {
      return { enteredAt: fromField, source: "field" };
    }
  }

  const created = Date.parse(input.created);
  const current = input.statusCategories.get(input.currentStatusId);
  if (input.statusChangelog === undefined || current === undefined) {
    return { enteredAt: created, source: "created" };
  }

  // Newest first; Array.prototype.sort is stable, so equal timestamps keep
  // their given order.
  const histories = input.statusChangelog
    .map((history) => ({ history, at: Date.parse(history.created) }))
    .sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0));

  for (const { history, at } of histories) {
    for (let i = history.items.length - 1; i >= 0; i--) {
      const item = history.items[i] as StatusChangeItem;
      const fromCategory =
        item.from === null
          ? undefined
          : input.statusCategories.get(item.from)?.categoryKey;
      if (fromCategory !== current.categoryKey) {
        return { enteredAt: at, source: "changelog" };
      }
    }
  }
  // Never left the category (or no status changes at all): it has been in
  // this category since it was created.
  return { enteredAt: created, source: "changelog" };
}
