import { useState } from "react";
import Button from "@atlaskit/button/new";
import Heading from "@atlaskit/heading";
import { Box, Inline, Stack, Text, xcss } from "@atlaskit/primitives";
import {
  PREVIEW_WARNING_KINDS,
  type PreviewWarning,
  type PreviewWarningKind,
} from "../ranker";
import { IssueKeyLink } from "./IssueKeyLink";

/** What each warning kind is called in the header's per-kind counts. */
export const WARNING_KIND_LABELS: Record<PreviewWarningKind, string> = {
  inversion: "Inversions",
  pulledUp: "Pulled up",
  brokenLink: "Broken links",
  externalBlocker: "External blockers",
  skippedSubtask: "Skipped sub-tasks",
  truncated: "Truncated",
  storageNotPersistent: "Storage not persistent",
  noLinkTypes: "No link types",
};

export type WarningsPanelProps = {
  warnings: PreviewWarning[];
  /** The site to link issue keys into (see IssueKeyLink). */
  siteUrl?: string;
};

const itemStyles = xcss({
  display: "flex",
  flexWrap: "wrap",
  gap: "space.050",
  paddingInlineStart: "space.100",
});

/** The warnings grouped per kind, in PREVIEW_WARNING_KINDS order. */
export function warningsByKind(
  warnings: readonly PreviewWarning[]
): { kind: PreviewWarningKind; items: PreviewWarning[] }[] {
  return PREVIEW_WARNING_KINDS.map((kind) => ({
    kind,
    items: warnings.filter((warning) => warning.kind === kind),
  })).filter((group) => group.items.length > 0);
}

/**
 * The run's warnings: a collapsible header with the total and per-kind
 * counts, and the items grouped per kind, each with its issue keys linked.
 * Renders nothing when there's nothing to warn about.
 */
export function WarningsPanel({ warnings, siteUrl }: WarningsPanelProps) {
  const [expanded, setExpanded] = useState(true);
  if (warnings.length === 0) return null;
  const groups = warningsByKind(warnings);
  return (
    <Box testId="warnings-panel">
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" spread="space-between">
          <Button
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            testId="warnings-toggle"
          >
            Warnings ({warnings.length})
          </Button>
          <Text as="p" color="color.text.subtle" testId="warnings-counts">
            {groups
              .map(
                (group) =>
                  `${WARNING_KIND_LABELS[group.kind]} ${group.items.length}`
              )
              .join(" · ")}
          </Text>
        </Inline>
        {expanded
          ? groups.map((group) => (
              <Box as="section" key={group.kind}>
                <Stack space="space.050">
                  <Heading size="xsmall">
                    {WARNING_KIND_LABELS[group.kind]} ({group.items.length})
                  </Heading>
                  <Box
                    as="ul"
                    role="list"
                    aria-label={WARNING_KIND_LABELS[group.kind]}
                  >
                    {group.items.map((warning, index) => (
                      <Box
                        as="li"
                        role="listitem"
                        key={index}
                        xcss={itemStyles}
                      >
                        <Text as="p">{warning.text}</Text>
                        {warning.keys.length > 0 ? (
                          <Inline space="space.050">
                            {warning.keys.map((key) => (
                              <IssueKeyLink
                                key={key}
                                issueKey={key}
                                siteUrl={siteUrl}
                              />
                            ))}
                          </Inline>
                        ) : null}
                      </Box>
                    ))}
                  </Box>
                </Stack>
              </Box>
            ))
          : null}
      </Stack>
    </Box>
  );
}
