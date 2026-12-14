import { Box } from "@atlaskit/primitives";
import SectionMessage, {
  SectionMessageAction,
} from "@atlaskit/section-message";

type LoadErrorProps = {
  /** The headline, e.g. "Couldn't load your to dos". */
  message: string;
  /** Optional detail, e.g. the underlying error message. */
  detail?: string;
  /** Starts the failed load again. */
  onRetry: () => void;
};

// Shown instead of a spinner when loading data fails. SectionMessage doesn't
// set a role itself, so the wrapper announces it as an alert.
export const LoadError = ({ message, detail, onRetry }: LoadErrorProps) => (
  <Box role="alert" testId="load-error">
    <SectionMessage
      appearance="error"
      title={message}
      actions={
        <SectionMessageAction onClick={onRetry}>Try again</SectionMessageAction>
      }
    >
      {detail ? <p>{detail}</p> : null}
    </SectionMessage>
  </Box>
);
