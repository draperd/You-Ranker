import type { OfflineRoute } from "../forge-offline";

// The app's mock Jira REST API, served by forge-offline's router. See
// docs/OFFLINE_MODE.md "How to add a mock route".

/** The offline user; its accountId matches context.ts. */
export const myself = {
  accountId: "offline-user-1",
  accountType: "atlassian",
  displayName: "Offline Olive",
  emailAddress: "olive@offline.example",
  active: true,
  timeZone: "Europe/London",
  locale: "en_US",
};

export const routes: OfflineRoute[] = [
  {
    method: "GET",
    path: "/rest/api/3/myself",
    handler: () => myself,
  },
];
