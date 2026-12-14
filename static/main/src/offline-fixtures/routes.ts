import type { OfflineRoute } from "../forge-offline";
import { createMockJiraRoutes } from "./jira/routes";

// The app's mock Jira REST API, served by forge-offline's router: a stateful
// mock Jira (issue search with a JQL subset, statuses, priorities, link
// types, changelog bulkfetch and agile rank) over a fixed dataset. See
// docs/OFFLINE_MODE.md "Offline mock Jira", and "How to add a mock route".
export const routes: OfflineRoute[] = createMockJiraRoutes();
