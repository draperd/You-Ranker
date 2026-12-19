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

/** The app's rank call, whose refusals have their own explanation. */
const RANK_PATH_SUFFIX = "/issue/rank";

/** The two agile GETs the backlog and sprint actions make. */
const BOARD_PATH_PREFIX = "/rest/agile/1.0/board/";

/**
 * Jira platform endpoints that need Administer Jira, which is what the app's
 * `manage:jira-configuration` scope asks for. A user without it gets a 403
 * here however much they can see in Jira otherwise.
 */
const ADMIN_PATH_PREFIXES = ["/rest/api/3/status", "/rest/api/3/issueLinkType"];

const isRankPath = (path: string): boolean => path.endsWith(RANK_PATH_SUFFIX);

/** Jira's own explanation of a refusal, if the body carried one. */
function saidMessages(e: JiraApiError): string[] {
  return [...e.errorMessages, ...Object.values(e.errors)];
}

/** Jira's own explanation, or — with none — the error's own message. */
function messagesOf(e: JiraApiError): string[] {
  const said = saidMessages(e);
  return said.length > 0 ? said : [e.message];
}

/**
 * What the refused call needs, in the user's terms. The app calls a handful
 * of endpoints, and each one's 401/403 means something different: a rank call
 * needs the rank permission, a search needs Browse projects, the metadata
 * calls need Administer Jira, so one shared "check your permissions" line
 * would send people to the wrong setting.
 */
function accessNeed(path: string): string {
  if (isRankPath(path)) {
    return "You need the Schedule issues permission (Jira's rank permission) in the projects of the issues being ranked.";
  }
  if (path.startsWith(BOARD_PATH_PREFIX)) {
    return path.includes("/sprint")
      ? "You need to be able to see this board and its sprints."
      : "You need to be able to see this board.";
  }
  if (ADMIN_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return "Reading statuses and link types needs the Administer Jira permission (the app's manage:jira-configuration scope).";
  }
  return "You need the Browse projects permission on the issues these calls cover.";
}

/**
 * A 401 is not a user's Jira permission: Jira answers 401 when the app's own
 * authorization is refused — most often because the installed app's scopes
 * are older than the app, so a Forge app can be deployed with a permission
 * its installed copy was never granted. This leads the message, so the reader
 * goes to the fix (a redeploy and upgrade) rather than back to project
 * permissions.
 */
const APP_ACCESS_LEAD =
  "Jira refused the app's own access to this call, not your Jira permissions.";

/** The step that grants a missing scope to the installed copy of the app. */
const APP_ACCESS_FIX =
  "The installed app may lack the scope it needs; an admin fixes that by running forge deploy and then forge install --upgrade.";

/**
 * A 401 can still be a user-permission problem on some endpoints, so the
 * endpoint's need is kept as a fallback after the app-access explanation —
 * never as the headline that hides it.
 */
const appAccessFallback = (path: string): string =>
  `If the app's scope is already granted, check the user's own Jira permission: ${accessNeed(path)}`;

/** A 401 or 403: what the call needed, what Jira said, how to fix it. */
function describeAccessError(e: JiraApiError): DescribedError {
  // A 401 is about the app's own access, so it leads with that; a 403 is the
  // signed-in user's permission, so it leads with what the call needed.
  const isAppAccess = e.status === 401;
  const messages = [
    isAppAccess ? APP_ACCESS_LEAD : accessNeed(e.path),
    `Jira answered HTTP ${e.status} for ${e.path}.`,
  ];
  const said = saidMessages(e);
  if (said.length > 0) messages.push(`Jira said: ${said.join(" ")}`);
  if (isAppAccess) {
    messages.push(APP_ACCESS_FIX, appAccessFallback(e.path));
  }
  return {
    title: isRankPath(e.path)
      ? "Jira refused to rank the issues"
      : "Jira refused access",
    messages,
  };
}

/** A 400: Jira rejected the request itself, so show what it said. */
function describeBadRequest(e: JiraApiError): DescribedError {
  return {
    title: isRankPath(e.path)
      ? "Jira couldn't rank the issues"
      : "Jira couldn't run the query",
    messages: messagesOf(e),
  };
}

function describeJiraError(e: JiraApiError): DescribedError {
  if (e.status === 401 || e.status === 403) return describeAccessError(e);
  if (e.status === 400) return describeBadRequest(e);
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

/** True when Jira's own wording blames the rank permission. */
function namesRankPermission(e: JiraApiError): boolean {
  return saidMessages(e).some((message) => /schedule issues/i.test(message));
}

/**
 * The title and lines to show for a failed apply/undo. A rank call that Jira
 * blames on the rank permission is explained as that even when it arrives as
 * a 400; everything else — the rank 401s and 403s, and the searches the flow
 * also makes (stale check, verify) — is explained by the endpoint that
 * answered, so a search 403 stays a Browse-projects problem and a rank 401
 * doesn't read as one.
 */
export function describeApplyError(e: unknown): DescribedError | null {
  if (isAbortError(e)) return null;
  if (
    e instanceof JiraApiError &&
    isRankPath(e.path) &&
    namesRankPermission(e)
  ) {
    return describeAccessError(e);
  }
  return describeRunError(e);
}
