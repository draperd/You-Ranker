import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForgeClient } from "../forge";
import { createJiraApi, type JiraApi } from "../jira";
import type { RankerSettings } from "../storage";
import { describeRunError, type DescribedError } from "./errors";
import {
  runRanker,
  type PreviewModel,
  type RunPhase,
  type RunRankerStorage,
} from "./runRanker";

export type RankerState =
  | { status: "idle" }
  | { status: "running"; phase: RunPhase }
  | {
      status: "preview";
      model: PreviewModel;
      /** The JQL the preview was run with, so Apply/Verify/Undo can re-search. */
      jql: string;
      /** The settings the preview was run with. */
      settings: RankerSettings;
    }
  | { status: "error"; error: DescribedError };

export interface UseRankerOptions {
  jira: JiraApi;
  storage: RunRankerStorage;
}

export interface UseRanker {
  state: RankerState;
  /** Starts a run, aborting any run still going. */
  run(jql: string, settings: RankerSettings): Promise<void>;
  /** Aborts the current run, if any, and goes back to idle. */
  cancel(): void;
  /**
   * Adopts a model re-run by the apply flow (a stale re-plan, a verify or an
   * undo's fresh order) as the current preview, keeping its JQL and settings.
   */
  adopt(model: PreviewModel, jql: string, settings: RankerSettings): void;
}

/** The typed Jira client over the Forge client's requestJira, memoised. */
export function useJiraApi(): JiraApi {
  const client = useForgeClient();
  return useMemo(() => createJiraApi(client.requestJira), [client]);
}

/**
 * The ranker's state machine: idle → running(phase) → preview | error. Each
 * run has its own AbortController; a run that was aborted (by a new run, by
 * cancel() or by unmounting) never touches the state again.
 */
export function useRanker({ jira, storage }: UseRankerOptions): UseRanker {
  const [state, setState] = useState<RankerState>({ status: "idle" });
  const current = useRef<AbortController | null>(null);

  // Per run, not a once-set flag, so StrictMode's mount → cleanup → mount
  // doesn't disable the hook.
  useEffect(
    () => () => {
      current.current?.abort();
      current.current = null;
    },
    []
  );

  const run = useCallback(
    async (jql: string, settings: RankerSettings) => {
      current.current?.abort();
      const controller = new AbortController();
      current.current = controller;
      const { signal } = controller;
      setState({ status: "running", phase: "metadata" });
      try {
        const model = await runRanker({
          jira,
          storage,
          jql,
          settings,
          signal,
          onPhase: (phase) => {
            if (!signal.aborted) setState({ status: "running", phase });
          },
        });
        if (!signal.aborted) {
          setState({ status: "preview", model, jql, settings });
        }
      } catch (e) {
        if (signal.aborted) return;
        const error = describeRunError(e);
        setState(
          error === null ? { status: "idle" } : { status: "error", error }
        );
      } finally {
        if (current.current === controller) current.current = null;
      }
    },
    [jira, storage]
  );

  const cancel = useCallback(() => {
    const controller = current.current;
    if (controller === null) return;
    controller.abort();
    current.current = null;
    setState({ status: "idle" });
  }, []);

  const adopt = useCallback(
    (model: PreviewModel, jql: string, settings: RankerSettings) => {
      setState({ status: "preview", model, jql, settings });
    },
    []
  );

  return { state, run, cancel, adopt };
}
