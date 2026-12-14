// The typed Jira REST client: search, statuses, priorities, link types,
// changelog bulkfetch and rank calls. It takes only RequestJira.
export { createJiraApi, DEFAULT_FIELDS } from "./client";
export { JiraApiError, toJiraApiError } from "./errors";
export { withRankOrder } from "./jql";
export { normaliseIssue } from "./normalise";
export type {
  ChangelogHistory,
  IssueLinkType,
  JiraApi,
  JiraApiOptions,
  JiraIssue,
  JiraIssueLink,
  RankFailure,
  RankRequest,
  RankResult,
  RawBulkChangelogPage,
  RawChangelogItem,
  RawIssue,
  RawIssueFields,
  RawIssueLink,
  RawIssueLinkType,
  RawLinkedIssue,
  RawPriority,
  RawPriorityPage,
  RawRankMultiStatus,
  RawSearchPage,
  RawStatus,
  SearchOptions,
  SearchResult,
  StatusCategoryKey,
  StatusInfo,
} from "./types";
