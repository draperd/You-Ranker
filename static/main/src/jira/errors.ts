/** A non-2xx answer from Jira, with its error body kept verbatim. */
export class JiraApiError extends Error {
  readonly status: number;
  readonly errorMessages: string[];
  readonly errors: Record<string, string>;
  readonly path: string;

  constructor(
    message: string,
    status: number,
    path: string,
    errorMessages: string[] = [],
    errors: Record<string, string> = {}
  ) {
    super(message);
    this.name = "JiraApiError";
    this.status = status;
    this.path = path;
    this.errorMessages = errorMessages;
    this.errors = errors;
  }
}

/**
 * A board whose configuration has no saved filter: Jira returns no
 * `filter.id` for it (a simple board, or a board scoped by projects rather
 * than a filter). The backlog action falls back to the project in that case.
 */
export class NoBoardFilterError extends Error {
  readonly boardId: string;

  constructor(boardId: number | string) {
    super(`The board ${boardId} has no saved filter.`);
    this.name = "NoBoardFilterError";
    this.boardId = String(boardId);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Builds a JiraApiError from a failed response. The body is parsed
 * tolerantly: proxies and gateways may answer with HTML or nothing at all.
 */
export async function toJiraApiError(
  response: Response,
  path: string
): Promise<JiraApiError> {
  let body: unknown = null;
  try {
    body = JSON.parse(await response.text());
  } catch {
    body = null;
  }

  const errorMessages: string[] = [];
  const errors: Record<string, string> = {};
  if (isRecord(body)) {
    if (Array.isArray(body.errorMessages)) {
      for (const m of body.errorMessages) {
        if (typeof m === "string") errorMessages.push(m);
      }
    }
    // Forge's own refusals (an app whose token lacks the scope an endpoint
    // needs, say) come as `{ code, message }`, not Jira's `errorMessages`.
    // Keeping that message is what makes such a failure explainable.
    if (
      typeof body.message === "string" &&
      body.message.trim() !== "" &&
      !errorMessages.includes(body.message)
    ) {
      errorMessages.push(body.message);
    }
    if (isRecord(body.errors)) {
      for (const [k, v] of Object.entries(body.errors)) {
        if (typeof v === "string") errors[k] = v;
      }
    }
  }

  const parts = [...errorMessages, ...Object.values(errors)];
  const message =
    parts.length > 0
      ? parts.join("; ")
      : `Jira returned HTTP ${response.status} for ${path}`;
  return new JiraApiError(
    message,
    response.status,
    path,
    errorMessages,
    errors
  );
}
