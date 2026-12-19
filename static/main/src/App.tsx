import { useCallback, useEffect, useMemo, useState } from "react";
import Heading from "@atlaskit/heading";
import { Box, Stack, Text } from "@atlaskit/primitives";
import SectionMessage from "@atlaskit/section-message";
import { ApplyControls } from "./components/ApplyControls";
import { LoadError } from "./components/LoadError";
import { OrderDiff } from "./components/OrderDiff";
import { PresetBar } from "./components/PresetBar";
import { PreviewSummary } from "./components/PreviewSummary";
import { SettingsPanel } from "./components/SettingsPanel";
import { WarningsPanel } from "./components/WarningsPanel";
import { useForgeClient, type FullContext } from "./forge";
import {
  createUndoSnapshotStore,
  sameIssueSet,
  sessionBackend,
  useApply,
  useAppStorage,
  useJiraApi,
  useRanker,
  type PreviewRef,
  type RankerState,
} from "./ranker";
import type { Preset, RankerSettings } from "./storage";

/**
 * Which issues the ranker works on, for the page it was opened from: the
 * project page names its project, the global page covers every project.
 */
export function scopeLabel(context: FullContext): string {
  const { extension } = context;
  if (extension.type === "jira:projectPage") {
    const project: unknown = extension.project;
    if (typeof project === "object" && project !== null && "key" in project) {
      const { key } = project;
      if (typeof key === "string" && key !== "") return `Project ${key}`;
    }
  }
  return "All projects";
}

type AppProps = {
  /** The module context, read once by RenderView through view.getContext(). */
  context: FullContext;
};

/** The preset to run and the settings to run it with, once loaded. */
type Setup =
  | { status: "loading" }
  | {
      status: "ready";
      presets: Preset[];
      selectedId: string | null;
      settings: RankerSettings;
    }
  | { status: "failed"; detail: string };

function RunResult({
  state,
  siteUrl,
  onApply,
  undo,
  applyBusy,
}: {
  state: RankerState;
  siteUrl?: string;
  onApply: (preview: PreviewRef) => void;
  undo: { sameSet: boolean; onUndo: (preview: PreviewRef) => void } | null;
  /** True while an apply/undo flow is in flight: the actions are disabled. */
  applyBusy: boolean;
}) {
  switch (state.status) {
    case "idle":
      return (
        <Text as="p" color="color.text.subtlest">
          Pick a preset and press Run
        </Text>
      );
    case "running":
      return <PreviewSummary phase={state.phase} />;
    case "preview":
      return (
        <>
          <PreviewSummary
            stats={state.model.stats}
            onApply={() => onApply(state)}
            applyBusy={applyBusy}
            undo={
              undo
                ? {
                    sameSet: undo.sameSet,
                    onUndo: () => undo.onUndo(state),
                  }
                : undefined
            }
          />
          <WarningsPanel warnings={state.model.warnings} siteUrl={siteUrl} />
          <OrderDiff
            issues={state.model.issues}
            before={state.model.before}
            after={state.model.after}
            siteUrl={siteUrl}
          />
        </>
      );
    case "error":
      return (
        <Box role="alert" testId="run-error">
          <SectionMessage appearance="error" title={state.error.title}>
            {state.error.messages.map((message, index) => (
              <p key={index}>{message}</p>
            ))}
          </SectionMessage>
        </Box>
      );
  }
}

// The You Ranker page: run the selected preset, preview the new order, then
// apply it (with a verify re-run) and undo it. Run uses the settings as last
// saved in the panel; Apply works on the preview as it was run.
function App({ context }: AppProps) {
  const storage = useAppStorage(context);
  const jira = useJiraApi();
  const forgeClient = useForgeClient();
  const { state, run, adopt } = useRanker({ jira, storage });
  const snapshotStore = useMemo(
    () =>
      createUndoSnapshotStore({
        cloudId: context.cloudId ?? "unknown-site",
        accountId: context.accountId ?? "anonymous",
        backend: sessionBackend(),
      }),
    [context.cloudId, context.accountId]
  );

  const {
    state: applyState,
    snapshot,
    apply,
    undo,
    confirm,
    cancel,
    reset: resetApply,
  } = useApply({
    jira,
    storage,
    showFlag: forgeClient.showFlag,
    onPreview: adopt,
    snapshotStore,
  });

  const [setup, setSetup] = useState<Setup>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // StrictMode runs effects twice in dev, so ignore stale results.
  useEffect(() => {
    let ignore = false;
    setSetup({ status: "loading" });
    (async () => {
      const presets = await storage.presets.list();
      const lastUsedId = await storage.presets.getLastUsedId();
      const settings = await storage.settings.get();
      const selected =
        presets.find((p) => p.id === lastUsedId) ?? presets[0] ?? null;
      const selectedId = selected?.id ?? null;
      return { status: "ready", presets, selectedId, settings } as const;
    })().then(
      (ready) => {
        if (!ignore) setSetup(ready);
      },
      (error: unknown) => {
        if (!ignore) {
          setSetup({
            status: "failed",
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
    );
    return () => {
      ignore = true;
    };
  }, [storage, attempt]);

  const ready = setup.status === "ready" ? setup : null;
  const preview = state.status === "preview" ? state : null;
  const applyBusy =
    applyState.status !== "idle" && applyState.status !== "done";
  // An apply/verify/undo in flight locks the run controls and the settings,
  // exactly like a run.
  const running = state.status === "running" || applyBusy;
  const undoAvailable =
    preview !== null &&
    snapshot !== null &&
    sameIssueSet(snapshot.before, preview.model.before);

  const runAgain = useCallback(() => {
    if (preview !== null) void apply(preview);
  }, [apply, preview]);

  return (
    <Box padding="space.250">
      <Stack space="space.250">
        <Heading size="large">You Ranker</Heading>
        <Text as="p">
          Re-rank Jira issues in one click: Done, then In Progress, then To Do,
          respecting Blocks links.
        </Text>
        <Text as="p" weight="semibold">
          {scopeLabel(context)}
        </Text>
        {setup.status === "failed" ? (
          <LoadError
            message="Couldn't load your presets"
            detail={setup.detail}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        ) : ready === null ? (
          <Text as="p" color="color.text.subtle">
            Loading presets…
          </Text>
        ) : (
          <PresetBar
            key={attempt}
            store={storage.presets}
            initialPresets={ready.presets}
            initialSelectedId={ready.selectedId}
            running={running}
            onRun={(jql) => {
              // A new Run replaces the preview the last result was about,
              // so the finished apply result goes with it.
              resetApply();
              void run(jql, ready.settings);
            }}
          />
        )}
        {ready === null ? null : (
          <SettingsPanel
            store={storage.settings}
            settings={ready.settings}
            onChange={(settings) =>
              setSetup((s) => (s.status === "ready" ? { ...s, settings } : s))
            }
            loadLinkTypes={() => jira.getIssueLinkTypes()}
            disabled={applyBusy}
            onClearCaches={() => {
              storage.statusCategories.clear();
              storage.categoryEntries.clear();
            }}
          />
        )}
        <RunResult
          state={state}
          siteUrl={context.siteUrl}
          onApply={(ref) => void apply(ref)}
          applyBusy={applyBusy}
          undo={
            snapshot === null
              ? null
              : {
                  sameSet: undoAvailable,
                  onUndo: (ref) => void undo(ref),
                }
          }
        />
        <ApplyControls
          state={applyState}
          onConfirm={confirm}
          onCancel={cancel}
          onRunAgain={runAgain}
        />
      </Stack>
    </Box>
  );
}

export default App;
