import { Box, Text } from "@atlaskit/primitives";
import type { PreviewStats, RunPhase } from "../ranker";

/** What each phase of a run shows while it is going. */
export const PHASE_TEXT: Record<RunPhase, string> = {
  metadata: "Loading Jira metadata…",
  search: "Searching issues…",
  changelog: "Reading status history…",
  rank: "Ranking…",
  plan: "Planning moves…",
};

export type PreviewSummaryProps =
  | { phase: RunPhase; stats?: undefined }
  | { stats: PreviewStats; phase?: undefined };

/** The one-line summary of a preview, or the phase of the run in progress. */
export function summaryText(stats: PreviewStats): string {
  if (stats.moved === 0) return "✓ Already in order";
  return `${stats.total} issues · ${stats.moved} to move · ${stats.calls} rank calls`;
}

export const PreviewSummary = ({ phase, stats }: PreviewSummaryProps) => (
  <Box testId="preview-summary" role="status">
    {stats === undefined ? (
      <Text as="p" color="color.text.subtle">
        {PHASE_TEXT[phase]}
      </Text>
    ) : (
      <Text as="p" weight="semibold">
        {summaryText(stats)}
      </Text>
    )}
  </Box>
);
