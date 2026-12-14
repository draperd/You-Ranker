import type {
  JiraIssue,
  JiraIssueLink,
  RawIssue,
  RawLinkedIssue,
  StatusCategoryKey,
} from "./types";

// Jira's status categories are new / indeterminate / done; anything else
// (e.g. the legacy "undefined" category) is treated as not started.
export function toCategoryKey(key: string | undefined): StatusCategoryKey {
  return key === "done" || key === "indeterminate" ? key : "new";
}

function linkTo(
  typeName: string,
  direction: JiraIssueLink["direction"],
  other: RawLinkedIssue
): JiraIssueLink {
  return {
    typeName,
    direction,
    otherKey: other.key,
    otherCategoryKey: toCategoryKey(other.fields?.status?.statusCategory.key),
  };
}

/**
 * Turns a raw search hit into a JiraIssue. Missing optional fields become
 * null; `extraFieldIds` copies those raw field values into `extraFields`.
 */
export function normaliseIssue(
  raw: RawIssue,
  extraFieldIds: readonly string[] = []
): JiraIssue {
  const f = raw.fields;
  const links: JiraIssueLink[] = [];
  for (const link of f.issuelinks ?? []) {
    // Jira semantics: `outwardIssue` present means THIS --type.outward
    // ("blocks")--> other, so the link is outward from us. `inwardIssue`
    // present means other --blocks--> THIS ("is blocked by"): inward.
    if (link.outwardIssue) {
      links.push(linkTo(link.type.name, "outward", link.outwardIssue));
    } else if (link.inwardIssue) {
      links.push(linkTo(link.type.name, "inward", link.inwardIssue));
    }
  }

  const issue: JiraIssue = {
    id: raw.id,
    key: raw.key,
    summary: f.summary ?? "",
    issueType: {
      name: f.issuetype?.name ?? "",
      subtask: f.issuetype?.subtask ?? false,
    },
    status: {
      id: f.status?.id ?? "",
      name: f.status?.name ?? "",
      categoryKey: toCategoryKey(f.status?.statusCategory.key),
    },
    priority: f.priority ? { id: f.priority.id, name: f.priority.name } : null,
    created: f.created ?? "",
    updated: f.updated ?? "",
    resolutionDate: f.resolutiondate ?? null,
    statusCategoryChangeDate: f.statuscategorychangedate ?? null,
    dueDate: f.duedate ?? null,
    parentKey: f.parent?.key ?? null,
    links,
  };

  if (extraFieldIds.length > 0) {
    const extraFields: Record<string, unknown> = {};
    for (const id of extraFieldIds) {
      extraFields[id] = f[id] ?? null;
    }
    issue.extraFields = extraFields;
  }
  return issue;
}
