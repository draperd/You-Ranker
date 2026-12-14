import type { OfflineResolver } from "../forge-offline";

// You Ranker has no Forge backend, so there are no resolvers to emulate:
// invoke() rejects with "Resolver has no definition for '<key>'." offline,
// just as it would in a real Jira.
export const resolvers: Record<string, OfflineResolver> = {};
