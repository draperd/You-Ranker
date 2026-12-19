import { useState } from "react";
import Button from "@atlaskit/button/new";
import Checkbox from "@atlaskit/checkbox";
import Heading from "@atlaskit/heading";
import { Box, Stack, Text, xcss } from "@atlaskit/primitives";
import type { PreviewIssue } from "../ranker";
import { IssueKeyLink } from "./IssueKeyLink";
import { TierLozenge } from "./TierLozenge";

/** Rows per column per page; the pager stays hidden until a second page exists. */
export const ORDER_DIFF_PAGE_SIZE = 100;

export type OrderDiffProps = {
  /** The run's issues, by key. */
  issues: Record<string, PreviewIssue>;
  /** Ranked keys in the current rank order. */
  before: string[];
  /** Ranked keys in the target order. */
  after: string[];
  /** The site to link issue keys into (see IssueKeyLink). */
  siteUrl?: string;
  /**
   * Whether the "Show moved only" filter starts checked. The backlog and
   * sprint action modals start it checked (Y08): their viewport is small and
   * the moves are the point there.
   */
  defaultMovedOnly?: boolean;
};

/** One row of a column: position, tier, key, summary, status, priority. */
const rowStyles = xcss({
  alignItems: "center",
  borderRadius: "radius.small",
  display: "flex",
  flexWrap: "wrap",
  gap: "space.050",
  paddingBlock: "space.050",
  paddingInline: "space.100",
});

/** A moved row in the After column: the same row, highlighted. */
const movedRowStyles = xcss({
  alignItems: "center",
  backgroundColor: "color.background.accent.yellow.subtlest",
  borderRadius: "radius.small",
  display: "flex",
  flexWrap: "wrap",
  gap: "space.050",
  paddingBlock: "space.050",
  paddingInline: "space.100",
});

const pagerStyles = xcss({
  alignItems: "center",
  display: "flex",
  gap: "space.100",
});

/** The moved row's badge: ↑n when it moved up (delta > 0), ↓n when down. */
export function moveBadge(delta: number): string {
  return delta > 0 ? `↑${delta}` : `↓${-delta}`;
}

function DiffRow({
  issue,
  position,
  siteUrl,
  showMove,
}: {
  issue: PreviewIssue;
  /** 1-based position in the column's full list. */
  position: number;
  siteUrl?: string;
  /** Only the After column highlights moves. */
  showMove: boolean;
}) {
  const moved = showMove && issue.moved;
  return (
    <Box
      as="li"
      role="listitem"
      xcss={moved ? movedRowStyles : rowStyles}
      testId={`row-${issue.key}`}
    >
      <Text as="p" color="color.text.subtlest">
        {position}
      </Text>
      <TierLozenge tier={issue.tier} />
      <IssueKeyLink issueKey={issue.key} siteUrl={siteUrl} />
      <Text as="p">{issue.summary}</Text>
      <Text as="p" color="color.text.subtle">
        {issue.statusName}
      </Text>
      <Text as="p" color="color.text.subtle">
        {issue.priorityName ?? "—"}
      </Text>
      {moved ? (
        <Text as="p" testId="move-badge" weight="semibold">
          {moveBadge(issue.delta)}
        </Text>
      ) : null}
    </Box>
  );
}

function DiffColumn({
  label,
  entries,
  siteUrl,
  showMove,
}: {
  label: string;
  entries: { issue: PreviewIssue; position: number }[];
  siteUrl?: string;
  showMove: boolean;
}) {
  const [page, setPage] = useState(0);
  const pageCount = Math.max(
    1,
    Math.ceil(entries.length / ORDER_DIFF_PAGE_SIZE)
  );
  // Clamped, so shrinking the list (the "moved only" filter) can't leave the
  // pager on a page that no longer exists.
  const current = Math.min(page, pageCount - 1);
  const visible = entries.slice(
    current * ORDER_DIFF_PAGE_SIZE,
    (current + 1) * ORDER_DIFF_PAGE_SIZE
  );
  return (
    <div className="order-diff-column">
      <Stack space="space.100">
        <Heading size="xsmall">{label}</Heading>
        <Box
          as="ol"
          role="list"
          aria-label={label}
          testId={`order-diff-${label.toLowerCase()}`}
        >
          {visible.map(({ issue, position }) => (
            <DiffRow
              key={issue.key}
              issue={issue}
              position={position}
              siteUrl={siteUrl}
              showMove={showMove}
            />
          ))}
        </Box>
        {pageCount > 1 ? (
          <Box xcss={pagerStyles}>
            <Button
              testId={`${label.toLowerCase()}-previous`}
              isDisabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              Previous
            </Button>
            <Text as="p" color="color.text.subtle">
              Page {current + 1} of {pageCount}
            </Text>
            <Button
              testId={`${label.toLowerCase()}-next`}
              isDisabled={current === pageCount - 1}
              onClick={() => setPage(current + 1)}
            >
              Next
            </Button>
          </Box>
        ) : null}
      </Stack>
    </div>
  );
}

/**
 * The Before | After preview of one run: the current rank order next to the
 * target order, moved rows highlighted (After only) with their ↑n/↓n badge,
 * with a "Show moved only" filter and, per column, pagination. Stacked on
 * narrow screens via styles.css (xcss can't express media queries).
 */
export function OrderDiff({
  issues,
  before,
  after,
  siteUrl,
  defaultMovedOnly = false,
}: OrderDiffProps) {
  const [movedOnly, setMovedOnly] = useState(defaultMovedOnly);
  const entriesOf = (keys: string[]) =>
    keys
      .map((key, index) => ({ issue: issues[key], position: index + 1 }))
      .filter(
        (entry): entry is { issue: PreviewIssue; position: number } =>
          entry.issue !== undefined
      )
      .filter((entry) => !movedOnly || entry.issue.moved);
  return (
    <Box testId="order-diff">
      <Stack space="space.150">
        <Checkbox
          label="Show moved only"
          isChecked={movedOnly}
          onChange={(event) => setMovedOnly(event.currentTarget.checked)}
          testId="moved-only"
        />
        <div className="order-diff-columns">
          <DiffColumn
            label="Before"
            entries={entriesOf(before)}
            siteUrl={siteUrl}
            showMove={false}
          />
          <DiffColumn
            label="After"
            entries={entriesOf(after)}
            siteUrl={siteUrl}
            showMove={true}
          />
        </div>
      </Stack>
    </Box>
  );
}
