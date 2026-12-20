import type { ReactNode } from "react";
import Button from "@atlaskit/button/new";
import Heading from "@atlaskit/heading";
import Modal, {
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from "@atlaskit/modal-dialog";
import { Box, Stack, Text } from "@atlaskit/primitives";

export type HelpDialogProps = {
  isOpen: boolean;
  onClose: () => void;
};

function Section({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <Stack space="space.100">
      <Heading size="small">{heading}</Heading>
      {children}
    </Stack>
  );
}

// The in-app help: what the app does, the steps to use it, and a one-line
// reminder of what each setting means. Opened from the Help button, and
// closed by the footer button, the header's X or Escape.
export function HelpDialog({ isOpen, onClose }: HelpDialogProps) {
  if (!isOpen) return null;

  return (
    <Modal onClose={onClose} testId="help-dialog">
      <ModalHeader hasCloseButton closeButtonLabel="Close help">
        <ModalTitle>About You Ranker</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.150">
          <Section heading="What it does">
            <Text as="p">
              You Ranker puts a set of Jira issues into the order they should be
              in, in one click: Done first, then In Progress, then To Do. Inside
              Done and In Progress the issue that entered that status category
              earliest comes first, Blocks links are respected, and conflicts
              are reported rather than hidden.
            </Text>
            <Text as="p">
              It moves the fewest issues it can, shows you a Before and After
              preview first, and can undo the last apply of the session.
            </Text>
          </Section>

          <Section heading="How to use it">
            <Box as="ol" role="list">
              <Box as="li">
                <Text as="p">
                  Pick a preset or edit the JQL. The global page covers all
                  projects, the project page defaults to the project&apos;s open
                  sprints, and the backlog or sprint action starts from that
                  board or sprint.
                </Text>
              </Box>
              <Box as="li">
                <Text as="p">Press Run.</Text>
              </Box>
              <Box as="li">
                <Text as="p">
                  Review the Before and After lists, the move count and any
                  warnings: inversions, cycles, external blockers, skipped
                  sub-tasks and truncation.
                </Text>
              </Box>
              <Box as="li">
                <Text as="p">
                  Press Apply, which needs Jira&apos;s Schedule issues
                  permission.
                </Text>
              </Box>
              <Box as="li">
                <Text as="p">
                  After Apply the app re-reads the order and checks it: &ldquo;✓
                  Ranked N issues in M calls — already in order&rdquo; means it
                  worked; &ldquo;⚠ N issues still out of order&rdquo; means Jira
                  didn&apos;t hold the plan, and Run again replans from the new
                  reality. Use Undo last apply if the result isn&apos;t what you
                  wanted.
                </Text>
              </Box>
            </Box>
          </Section>

          <Section heading="What the settings mean">
            <Box as="ul" role="list">
              <Box as="li">
                <Text as="p">
                  Link types: which link types count as blockers. They only
                  apply when both issues are in the result set; Blocks is the
                  usual choice.
                </Text>
              </Box>
              <Box as="li">
                <Text as="p">
                  To Do order: how the To Do tier is ordered. Keep current rank
                  only moves what dependencies force, Priority uses Jira
                  priority, Dates uses the two date fields below, and Created
                  uses when the issue entered To Do.
                </Text>
              </Box>
              <Box as="li">
                <Text as="p">
                  Start and end date fields: the site&apos;s date or date-time
                  fields the Dates order reads. None on one of them orders by
                  the other date alone.
                </Text>
              </Box>
              <Box as="li">
                <Text as="p">
                  Inversions: Warn reports work that started before its blocker
                  without changing the order; Pull blockers up moves the blocker
                  just above the work it blocks.
                </Text>
              </Box>
              <Box as="li">
                <Text as="p">
                  Max issues: the cap on how many issues one run ranks. A larger
                  result set is truncated, with a warning.
                </Text>
              </Box>
            </Box>
          </Section>

          <Text as="p">
            Rank is one global order, so only the relative order of the issues
            in the set changes.
          </Text>
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="primary" onClick={onClose}>
          Close
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export default HelpDialog;
