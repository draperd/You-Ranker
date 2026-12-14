import { useMemo } from "react";
import { useForgeClient, type FullContext } from "../forge";
import {
  createForgeAppStorage,
  type AppStorage,
  type StorageProblem,
} from "../storage";
import { DEFAULT_SETTINGS } from "./settings";

/**
 * The app's storage for this site, user and page: caches in the browser,
 * presets and settings in Forge KVS. Memoised on the client and context (and
 * `onProblem`, so pass a stable callback).
 */
export function useAppStorage(
  context: FullContext,
  onProblem?: (problem: StorageProblem) => void
): AppStorage {
  const client = useForgeClient();
  return useMemo(
    () =>
      createForgeAppStorage({
        client,
        context,
        settingsDefaults: DEFAULT_SETTINGS,
        onProblem,
      }),
    [client, context, onProblem]
  );
}
