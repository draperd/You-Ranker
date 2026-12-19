import type { FullContext } from "../forge";

// What view.getContext() returns offline: a complete FullContext for the
// jira:globalPage module in manifest.yml (docs/OFFLINE_MODE.md §3.7); the
// project page is emulated with ?ctx.extension.type=jira:projectPage. The
// host adds `theme` and URL overrides (?ctx.<path>=, ?locale=, ?timezone=,
// ?accountId=). `satisfies`, not an annotation: FullContext is an interface,
// which isn't assignable to OfflineAppConfig's Record<string, unknown>.
export const context = {
  accountId: "offline-user-1",
  cloudId: "00000000-0000-4000-8000-000000000000",
  localId:
    "ari:cloud:ecosystem::extension/offline-app/offline-env/static/you-ranker-global-page",
  moduleKey: "you-ranker-global-page",
  siteUrl: "https://offline.atlassian.net",
  locale: "en-US",
  timezone: "Europe/London",
  environmentId: "offline-env",
  environmentType: "DEVELOPMENT",
  extension: { type: "jira:globalPage" },
  // Mirrors manifest.yml permissions.scopes.
  permissions: {
    scopes: [
      "read:jira-work",
      "write:jira-work",
      "write:issue:jira-software",
      "storage:app",
      "read:board-scope.admin:jira-software",
      "read:sprint:jira-software",
      "manage:jira-configuration",
    ],
  },
} satisfies FullContext;
