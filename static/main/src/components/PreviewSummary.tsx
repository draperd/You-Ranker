import Button from "@atlaskit/button/new";
import { Box, Inline, Text } from "@atlaskit/primitives";
import type { PreviewStats, RunPhase } from "../ranker";

/** What each phase of a run shows while it is going. */
export const PHASE_TEXT: Record<RunPhase, string> = {
  metadata: "Loading Jira metadata…",
  search: "Searching issues…",
  changelog: "Reading status history…",
  rank: "Ranking…",
  plan: "Planning moves…",
};

export const ALREADY_IN_ORDER = "✓ Already in order";

/** The state of the Undo last apply button. */
export type UndoButtonProps = {
  /** Whether the current issue set still matches the snapshot's set. */
  sameSet: boolean;
  onUndo: () => void;
};

export type PreviewSummaryProps = {
  /** The run's phase; shown instead of the summary while running. */
  phase?: RunPhase;
  /** The preview's stats; shown with the action buttons. */
  stats?: PreviewStats;
  /** Applies the previewed plan; undefined hides the Apply button. */
  onApply?: () => void;
  /** The Undo button; undefined hides it. */
  undo?: UndoButtonProps;
  /** True while an apply/undo flow is in flight: the actions are disabled. */
  applyBusy?: boolean;
};

/** The one-line summary of a preview, or the phase of the run in progress. */
export function summaryText(stats: PreviewStats): string {
  if (stats.moved === 0) return ALREADY_IN_ORDER;
  return `${stats.total} issues · ${stats.moved} to move · ${stats.calls} rank calls`;
}

export const UNDO_SET_CHANGED_EXPLANATION =
  "Undo isn't available: the issues changed since the apply.";

/**
 * The one-line summary of a preview, or the phase of the run in progress —
 * with the preview's actions: Apply (disabled when nothing needs to move)
 * and, once an apply left a snapshot, Undo last apply (disabled, with an
 * explanation, when the current issue set no longer matches it). While an
 * apply or undo flow is in flight both are disabled too, matching the Run
 * and settings controls.
 */
export function PreviewSummary({
  phase,
  stats,
  onApply,
  undo,
  applyBusy,
}: PreviewSummaryProps) {
  if (stats === undefined) {
    return (
      <Box testId="preview-summary" role="status">
        <Text as="p" color="color.text.subtle">
          {PHASE_TEXT[phase ?? "metadata"]}
        </Text>
      </Box>
    );
  }
  return (
    <>
      <Inline shouldWrap space="space.100" alignBlock="center">
        <Box testId="preview-summary" role="status">
          <Text as="p" weight="semibold">
            {summaryText(stats)}
          </Text>
        </Box>
        {onApply ? (
          <Button
            appearance="primary"
            testId="apply-button"
            isDisabled={stats.moved === 0 || applyBusy === true}
            onClick={onApply}
          >
            Apply
          </Button>
        ) : null}
        {undo ? (
          <Button
            testId="undo-button"
            isDisabled={!undo.sameSet || applyBusy === true}
            title={
              undo.sameSet
                ? "Restore the order from before the last apply"
                : UNDO_SET_CHANGED_EXPLANATION
            }
            onClick={undo.onUndo}
          >
            Undo last apply
          </Button>
        ) : null}
      </Inline>
      {undo && !undo.sameSet ? (
        <Text
          as="p"
          size="small"
          color="color.text.subtle"
          testId="undo-explanation"
        >
          {UNDO_SET_CHANGED_EXPLANATION}
        </Text>
      ) : null}
    </>
  );
}
