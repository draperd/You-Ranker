import type { OfflineAppConfig } from "../forge-offline";
import { context } from "./context";
import { resolvers } from "./resolvers";
import { routes } from "./routes";

// The app's offline data, fed to forge-offline's createOfflineHost(). Loaded
// only in offline mode (src/index.tsx), so none of it ships in production.
const app = { context, routes, resolvers } satisfies OfflineAppConfig;

export default app;
