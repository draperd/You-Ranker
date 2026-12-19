// The apply flow's UI (Y07): the confirmation dialog (a large apply, or a
// preview that went stale), the progress line with its Cancel button, and the
// result message — success, the per-issue failures of a 207, a stop, or an
// error such as the missing Schedule issues permission. Undo results say
// they're undo results: a restore that didn't get all the way back, or an
// undo stopped by an error or a cancel, never reads as an apply.
import Button from "@atlaskit/button/new";
import Modal, {
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from "@atlaskit/modal-dialog";
import { Box, Inline, Stack, Text } from "@atlaskit/primitives";
import SectionMessage, {
  SectionMessageAction,
} from "@atlaskit/section-message";
import type { RankFailure } from "../jira";
import { stoppedCallsText, type ApplyResult, type ApplyState } from "../ranker";

export type ApplyControlsProps = {
  /** The apply flow's state (useApply). */
  state: ApplyState;
  /** Answers a pending confirmation with yes. */
  onConfirm: () => void;
  /** Aborts the flow in flight, or declines a confirmation. */
  onCancel: () => void;
  /** Runs the (freshly adopted) preview again, e.g. after a 207. */
  onRunAgain: () => void;
};

/** One failure as the result list shows it: `KEY — Jira's message`. */
export function failureText(failure: RankFailure): string {
  const message =
    failure.errors.length > 0
      ? failure.errors.join("; ")
      : `HTTP ${failure.status}`;
  return `${failure.issueKey} — ${message}`;
}

export const UNDO_UNAVAILABLE_TEXT =
  "The issues changed since the apply, so the saved order can't be restored safely.";

function ConfirmDialog({
  state,
  onConfirm,
  onCancel,
}: {
  state: Extract<ApplyState, { status: "confirming" }>;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const title =
    state.kind === "stale"
      ? "The order changed since the preview"
      : "Apply a large change?";
  const body =
    state.kind === "stale"
      ? `The order changed since the preview — ${state.moved} moves now, in ${state.calls} rank calls.`
      : `This will move ${state.moved} issues, in ${state.calls} rank calls.`;
  return (
    <Modal testId="apply-confirm" onClose={onCancel}>
      <ModalHeader>
        <ModalTitle>{title}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Text as="p">{body}</Text>
      </ModalBody>
      <ModalFooter>
        <Inline space="space.100">
          <Button
            appearance="primary"
            testId="apply-confirm-yes"
            onClick={onConfirm}
          >
            Apply
          </Button>
          <Button testId="apply-confirm-no" onClick={onCancel}>
            Cancel
          </Button>
        </Inline>
      </ModalFooter>
    </Modal>
  );
}

function FailureList({ failures }: { failures: RankFailure[] }) {
  if (failures.length === 0) return null;
  return (
    <Stack as="ul" space="space.050" testId="apply-failures">
      {failures.map((failure, index) => (
        <Box as="li" key={`${failure.issueKey}-${index}`}>
          <Text size="small">{failureText(failure)}</Text>
        </Box>
      ))}
    </Stack>
  );
}

/** The done state's message, whatever the outcome. */
export function ApplyResultMessage({
  result,
  onRunAgain,
}: {
  result: ApplyResult;
  onRunAgain: () => void;
}) {
  switch (result.kind) {
    case "applied":
      if (result.stillMoved === 0) {
        return (
          <SectionMessage
            appearance="success"
            title={`✓ Ranked ${result.total} issues in ${result.calls} calls — already in order`}
            testId="apply-result"
          >
            <FailureList failures={result.failures} />
          </SectionMessage>
        );
      }
      return (
        <SectionMessage
          appearance="warning"
          title={`⚠ ${result.stillMoved} issues still out of order`}
          testId="apply-result"
          actions={
            <SectionMessageAction onClick={onRunAgain}>
              Run again
            </SectionMessageAction>
          }
        >
          <FailureList failures={result.failures} />
        </SectionMessage>
      );
    case "cancelled":
      return (
        <SectionMessage
          appearance="information"
          title={`Stopped after ${result.completedCalls} of ${result.calls} rank calls`}
          testId="apply-result"
        >
          <p>
            {result.isUndo
              ? "The undo calls that completed are already in Jira. Try Undo again to finish restoring the original order."
              : "The calls that completed are already in Jira. Run the ranker again to plan the rest."}
          </p>
        </SectionMessage>
      );
    case "error":
      return (
        <SectionMessage
          appearance="error"
          title={
            result.isUndo
              ? `Undo failed: ${result.error.title}`
              : result.error.title
          }
          testId="apply-result"
        >
          {result.error.messages.map((message, index) => (
            <p key={index}>{message}</p>
          ))}
          {result.completedCalls > 0 ? (
            <p>
              {stoppedCallsText(
                result.completedCalls,
                result.calls,
                result.isUndo === true
              )}
            </p>
          ) : null}
        </SectionMessage>
      );
    case "restored":
      return (
        <SectionMessage
          appearance="success"
          title={`✓ Restored ${result.total} issues to the order before the apply`}
          testId="apply-result"
        >
          <FailureList failures={result.failures} />
        </SectionMessage>
      );
    case "restoreFailed":
      return (
        <SectionMessage
          appearance="warning"
          title="⚠ Undo didn't fully restore the original order"
          testId="apply-result"
        >
          <p>
            {result.stillMoved} issue{result.stillMoved === 1 ? "" : "s"} still
            differ from the order before the apply. The undo calls that
            completed are in Jira — try Undo again to finish restoring it.
          </p>
          <FailureList failures={result.failures} />
        </SectionMessage>
      );
    case "setChanged":
      return (
        <SectionMessage
          appearance="warning"
          title="The issues changed since the preview"
          testId="apply-result"
        >
          <p>
            The preview now shows the current issues. Check it and apply again.
          </p>
        </SectionMessage>
      );
    case "undoUnavailable":
      return (
        <SectionMessage
          appearance="warning"
          title="Undo isn't available"
          testId="apply-result"
        >
          <p>{UNDO_UNAVAILABLE_TEXT}</p>
        </SectionMessage>
      );
  }
}

/**
 * Renders whatever the apply flow is doing: the confirm dialog while
 * confirming, the progress line with Cancel while applying, and the result
 * message once done. Nothing while idle.
 */
export function ApplyControls({
  state,
  onConfirm,
  onCancel,
  onRunAgain,
}: ApplyControlsProps) {
  switch (state.status) {
    case "idle":
      return null;
    case "checking":
      return (
        <Box testId="apply-progress" role="status">
          <Text as="p" color="color.text.subtle">
            Checking the current order…
          </Text>
        </Box>
      );
    case "confirming":
      return (
        <ConfirmDialog
          state={state}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      );
    case "applying":
      return (
        <Box testId="apply-progress" role="status">
          <Inline space="space.100" alignBlock="center">
            <Text as="p">
              {state.callIndex === 0
                ? `Ranking… ${state.calls} rank calls`
                : `Ranking… call ${state.callIndex} of ${state.calls}`}
            </Text>
            <Button
              appearance="warning"
              testId="apply-cancel"
              onClick={onCancel}
            >
              Cancel
            </Button>
          </Inline>
        </Box>
      );
    case "verifying":
      return (
        <Box testId="apply-progress" role="status">
          <Text as="p" color="color.text.subtle">
            Verifying the new order…
          </Text>
        </Box>
      );
    case "done":
      return (
        <Box testId="apply-done" role="status">
          <ApplyResultMessage result={state.result} onRunAgain={onRunAgain} />
        </Box>
      );
  }
}
