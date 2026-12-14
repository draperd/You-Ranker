import type { OfflineRoute } from "../forge-offline";

// The app's mock Jira REST API, served by forge-offline's router. See
// docs/OFFLINE_MODE.md "How to add a mock route". Empty for now: the shell
// makes no REST calls; Y02 adds the issue search and ranking endpoints.
export const routes: OfflineRoute[] = [];
