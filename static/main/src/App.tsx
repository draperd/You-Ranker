import { useCallback, useEffect, useMemo, useState } from "react";
import Button, { IconButton } from "@atlaskit/button/new";
import QuestionCircleIcon from "@atlaskit/icon/core/question-circle";
import { Box, Inline, Stack, Text } from "@atlaskit/primitives";
import SectionMessage from "@atlaskit/section-message";
import { ApplyControls } from "./components/ApplyControls";
import HelpDialog from "./components/HelpDialog";
import { LoadError } from "./components/LoadError";
import { OrderDiff } from "./components/OrderDiff";
import { PresetBar } from "./components/PresetBar";
import { PreviewSummary } from "./components/PreviewSummary";
import { SettingsPanel } from "./components/SettingsPanel";
import { WarningsPanel } from "./components/WarningsPanel";
import { useForgeClient, type FullContext } from "./forge";
import {
  BACKLOG_ACTION_TYPE,
  SPRINT_ACTION_TYPE,
  backlogActionPresets,
  createUndoSnapshotStore,
  sameIssueSet,
  sessionBackend,
  sprintActionPreset,
  useApply,
  useAppStorage,
  useJiraApi,
  useRanker,
  type BoardApi,
  type PreviewRef,
  type RankerState,
} from "./ranker";
import type { Preset, RankerSettings } from "./storage";

/** Whether this module is one of the backlog/sprint action modals (Y08). */
export function isActionContext(context: FullContext): boolean {
  const type = context.extension.type;
  return type === BACKLOG_ACTION_TYPE || type === SPRINT_ACTION_TYPE;
}

/**
 * The transient presets this page starts with: the sprint action ranks the
 * sprint it was opened on, the backlog action the board's backlog. Both read
 * the extension context; only the backlog one calls Jira (its board filter
 * and active sprint), and it falls back with a notice rather than failing.
 */
async function loadContextPresets(
  context: FullContext,
  jira: BoardApi
): Promise<{ presets: Preset[]; notice: string | null }> {
  const type = context.extension.type;
  if (type === SPRINT_ACTION_TYPE) {
    const preset = sprintActionPreset(context);
    return { presets: preset === null ? [] : [preset], notice: null };
  }
  if (type === BACKLOG_ACTION_TYPE) return backlogActionPresets(context, jira);
  return { presets: [], notice: null };
}

/**
 * Which issues the ranker works on, for the page it was opened from: the
 * project page names its project, the global page covers every project, and
 * the backlog/sprint actions name their entry point.
 */
export function scopeLabel(context: FullContext): string {
  const { extension } = context;
  if (extension.type === BACKLOG_ACTION_TYPE) return "Board backlog";
  if (extension.type === SPRINT_ACTION_TYPE) return "Sprint";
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
      /** The transient, context-driven presets (empty outside the actions). */
      contextPresets: Preset[];
      /** Set when a context preset had to fall back. */
      contextNotice: string | null;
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
  defaultMovedOnly = false,
}: {
  state: RankerState;
  siteUrl?: string;
  onApply: (preview: PreviewRef) => void;
  undo: { sameSet: boolean; onUndo: (preview: PreviewRef) => void } | null;
  /** True while an apply/undo flow is in flight: the actions are disabled. */
  applyBusy: boolean;
  /** The action modals start with the diff filtered to the moved issues. */
  defaultMovedOnly?: boolean;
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
            defaultMovedOnly={defaultMovedOnly}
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
  const actionContext = isActionContext(context);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  // StrictMode runs effects twice in dev, so ignore stale results.
  useEffect(() => {
    let ignore = false;
    setSetup({ status: "loading" });
    (async () => {
      const presets = await storage.presets.list();
      const lastUsedId = await storage.presets.getLastUsedId();
      const settings = await storage.settings.get();
      // In the action modals the context's preset wins over the last-used
      // one; outside them this is empty and costs no Jira call.
      const contextDriven = await loadContextPresets(context, jira);
      const selected =
        contextDriven.presets[0] ??
        presets.find((p) => p.id === lastUsedId) ??
        presets[0] ??
        null;
      const selectedId = selected?.id ?? null;
      return {
        status: "ready",
        presets,
        contextPresets: contextDriven.presets,
        contextNotice: contextDriven.notice,
        selectedId,
        settings,
      } as const;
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
  }, [storage, attempt, context, jira]);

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

  // The action modals are their own dialog, outside the Jira page's own
  // Close affordances, so they carry one. view.close() takes no payload and
  // rejects where the view isn't closable (a top-level page, e.g. the offline
  // harness's top frame), so a failure is shown rather than swallowed.
  // Docs: https://developer.atlassian.com/platform/forge/custom-ui-bridge/view/
  const loadDateFields = useCallback(() => jira.getFields(), [jira]);

  const closeModal = useCallback(() => {
    void (async () => {
      try {
        await forgeClient.view.close();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setCloseError(detail);
        forgeClient.showFlag({
          id: "you-ranker-close-failed",
          title: "Couldn't close the dialog",
          description: `${detail} Close it from Jira instead.`,
          type: "error",
        });
      }
    })();
  }, [forgeClient]);

  return (
    <Box testId="you-ranker-app" padding="space.250">
      <Stack space="space.250">
        <Inline alignInline="end">
          <IconButton
            appearance="subtle"
            spacing="compact"
            icon={QuestionCircleIcon}
            label="Help"
            onClick={() => setHelpOpen(true)}
          />
        </Inline>
        <Text as="p">
          Re-rank Jira issues in one click: Done, then In Progress, then To Do,
          respecting Blocks links.
        </Text>
        <Text as="p" weight="semibold">
          {scopeLabel(context)}
        </Text>
        {actionContext ? (
          <Inline space="space.100" alignBlock="center">
            <Button testId="close-button" onClick={closeModal}>
              Close
            </Button>
            {closeError === null ? null : (
              <Text as="p" color="color.text.danger" testId="close-error">
                Couldn&apos;t close the dialog: {closeError}
              </Text>
            )}
          </Inline>
        ) : null}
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
            contextPresets={ready.contextPresets}
            contextNotice={ready.contextNotice}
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
            loadDateFields={loadDateFields}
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
          defaultMovedOnly={actionContext}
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
        {/*
          A backlog/sprint action can't refresh the page it was opened from:
          view.refresh() is documented for the issue action, issue activity,
          issue glance, issue context and issue panel only, not for these
          modules. So the user is asked to close the dialog and refresh.
          https://developer.atlassian.com/platform/forge/custom-ui-bridge/view/
        */}
        {actionContext &&
        applyState.status === "done" &&
        applyState.result.kind === "applied" ? (
          <Box role="status" testId="refresh-note">
            <SectionMessage
              appearance="information"
              title="Close and refresh your backlog to see the new order."
            >
              <p>
                Backlog and sprint actions can&apos;t refresh the page they were
                opened from.
              </p>
            </SectionMessage>
          </Box>
        ) : null}
      </Stack>
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} />
    </Box>
  );
}

export default App;
