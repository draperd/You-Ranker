import { useEffect, useState } from "react";
import Heading from "@atlaskit/heading";
import { Box, Stack, Text } from "@atlaskit/primitives";
import SectionMessage from "@atlaskit/section-message";
import { LoadError } from "./components/LoadError";
import { OrderDiff } from "./components/OrderDiff";
import { PresetBar } from "./components/PresetBar";
import { PreviewSummary } from "./components/PreviewSummary";
import { SettingsPanel } from "./components/SettingsPanel";
import { WarningsPanel } from "./components/WarningsPanel";
import type { FullContext } from "./forge";
import {
  useAppStorage,
  useJiraApi,
  useRanker,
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
}: {
  state: RankerState;
  siteUrl?: string;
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
          <PreviewSummary stats={state.model.stats} />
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

// The You Ranker page: run the selected preset and preview the new order:
// the summary, the warnings and the Before/After diff. Run uses the settings
// as last saved in the panel.
function App({ context }: AppProps) {
  const storage = useAppStorage(context);
  const jira = useJiraApi();
  const { state, run } = useRanker({ jira, storage });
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
  const running = state.status === "running";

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
            onRun={(jql) => void run(jql, ready.settings)}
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
            onClearCaches={() => {
              storage.statusCategories.clear();
              storage.categoryEntries.clear();
            }}
          />
        )}
        <RunResult state={state} siteUrl={context.siteUrl} />
      </Stack>
    </Box>
  );
}

export default App;
