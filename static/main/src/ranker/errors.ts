// Errors of a ranking run, and how to explain them to the user.
import { JiraApiError } from "../jira";

export type RankerErrorCode = "linkTypeMissing";

/** A problem with the ranker's own setup (not a Jira failure). */
export class RankerError extends Error {
  readonly code: RankerErrorCode;

  constructor(code: RankerErrorCode, message: string) {
    super(message);
    this.name = "RankerError";
    this.code = code;
  }
}

/** What the error message box shows. */
export interface DescribedError {
  title: string;
  messages: string[];
}

/** True for an aborted run (an AbortError DOMException, or anything named so). */
export function isAbortError(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { name?: unknown }).name === "AbortError"
  );
}

function describeJiraError(e: JiraApiError): DescribedError {
  if (e.status === 400) {
    const messages = [...e.errorMessages, ...Object.values(e.errors)];
    return {
      title: "Jira couldn't run the query",
      messages: messages.length > 0 ? messages : [e.message],
    };
  }
  if (e.status === 401 || e.status === 403) {
    return {
      title: "Jira refused access",
      messages: [
        "You need the Browse projects permission to see these issues, and Schedule issues to rank them.",
      ],
    };
  }
  if (e.status === 404 || e.status >= 500) {
    return {
      title: "Jira is unavailable",
      messages: [
        `Jira answered HTTP ${e.status} for ${e.path}. Try again in a moment.`,
      ],
    };
  }
  return { title: "Jira returned an error", messages: [e.message] };
}

/** The title and lines to show for a failed run; null for an aborted one. */
export function describeRunError(e: unknown): DescribedError | null {
  if (isAbortError(e)) return null;
  if (e instanceof JiraApiError) return describeJiraError(e);
  if (e instanceof RankerError) {
    return { title: "Check the ranker settings", messages: [e.message] };
  }
  if (e instanceof TypeError) {
    return {
      title: "Couldn't reach Jira",
      messages: ["Check your network connection, then try again."],
    };
  }
  return {
    title: "Something went wrong",
    messages: [e instanceof Error ? e.message : String(e)],
  };
}
