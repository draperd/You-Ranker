// Context-driven JQL presets for the backlog and sprint action modules
// (Y08): when You Ranker is opened from the backlog's ••• menu
// (jira:backlogAction) or a sprint card's ••• menu (jira:sprintAction), the
// board and sprint the user was looking at decide what to rank, ahead of any
// saved preset. Pure logic, no React: the Jira calls come in as parameters,
// exactly like runRanker's.
//
// The presets are transient: they live only in the preset picker for this
// modal, never in the store, and their ids carry the reserved `context:`
// prefix so PresetBar can tell them apart from saved presets. Saving happens
// only through the explicit Save/Save-as flow, which persists whatever JQL
// is in the editor.
import type { FullContext } from "../forge";
import type { JiraApi } from "../jira";
import type { Preset } from "../storage";

/** Reserved id prefix marking a transient, context-driven preset. */
export const CONTEXT_PRESET_PREFIX = "context:";

export const SPRINT_ACTION_PRESET_ID = `${CONTEXT_PRESET_PREFIX}sprint`;
export const BACKLOG_ACTION_PRESET_ID = `${CONTEXT_PRESET_PREFIX}backlog`;

/** The extension types of the two action modules this file serves. */
export const BACKLOG_ACTION_TYPE = "jira:backlogAction";
export const SPRINT_ACTION_TYPE = "jira:sprintAction";

/** Notices shown next to the preset picker when a preset had to fall back. */
export const BOARD_FILTER_FALLBACK_NOTICE =
  "Board filter unavailable — ranking by project instead";
export const ACTIVE_SPRINTS_FALLBACK_NOTICE =
  "Active sprints unavailable — ranking by this project's open sprints instead";

/** Transient presets carry no timestamps: they are never stored. */
function transientPreset(id: string, name: string, jql: string): Preset {
  return { id, name, jql, createdAt: "", updatedAt: "" };
}

/**
 * The `id` of an extension payload object, read defensively: the bridge's
 * ExtensionData is `{ [k: string]: any }`, and URL context overrides deliver
 * ids as strings (which matches the documented context types — board.id and
 * sprint.id are strings).
 */
function contextId(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const { id } = value as { id?: unknown };
  if (typeof id === "string" && id !== "") return id;
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

function projectKeyOf(context: FullContext): string | null {
  const { project } = context.extension as { project?: unknown };
  if (typeof project === "object" && project !== null) {
    const { key } = project as { key?: unknown };
    if (typeof key === "string" && key !== "") return key;
  }
  return null;
}

/**
 * The sprint action's preset: the sprint the menu was opened on, as
 * `sprint = <id>`. Null when the context carries no sprint id (which
 * shouldn't happen for jira:sprintAction, but the context is untyped).
 */
export function sprintActionPreset(context: FullContext): Preset | null {
  const sprintId = contextId(
    (context.extension as { sprint?: unknown }).sprint
  );
  if (sprintId === null) return null;
  return transientPreset(
    SPRINT_ACTION_PRESET_ID,
    "This sprint",
    `sprint = ${sprintId} AND issuetype not in subTaskIssueTypes()`
  );
}

export type BacklogActionPresets = {
  /** Transient presets, "Whole backlog" (the default) first. May be empty. */
  presets: Preset[];
  /** A user-visible notice set when a preset had to fall back. */
  notice: string | null;
};

/** The Jira calls backlogActionPresets needs; injected for testing. */
export type BoardApi = Pick<
  JiraApi,
  "getBoardConfiguration" | "getActiveBoardSprints"
>;

/**
 * The backlog action's presets, from the board the menu was opened on:
 *
 * - "Whole backlog" (the default selection): the board's filter, so the
 *   ranking matches what the backlog view shows — open or unsprinted, not
 *   done, no sub-tasks. Falls back to the project (with a notice) when the
 *   board configuration can't be read (403 to a non-admin, a missing scope)
 *   or the board has no filter.
 * - "This sprint": the board's active sprint, if it has one. Falls back to
 *   the project's open sprints (with a notice) when the sprints call fails;
 *   omitted when the board has no active sprint.
 */
export async function backlogActionPresets(
  context: FullContext,
  jira: BoardApi
): Promise<BacklogActionPresets> {
  const boardId = contextId((context.extension as { board?: unknown }).board);
  const projectKey = projectKeyOf(context);
  const notices: string[] = [];

  // "Whole backlog": the board's filter when it can be read, else the project.
  let backlog: Preset | null = null;
  try {
    if (boardId === null) throw new Error("no board in the context");
    const { filterId } = await jira.getBoardConfiguration(boardId);
    backlog = transientPreset(
      BACKLOG_ACTION_PRESET_ID,
      "Whole backlog",
      `filter = ${filterId} AND (sprint in openSprints() OR sprint is EMPTY) AND statusCategory != Done AND issuetype not in subTaskIssueTypes()`
    );
  } catch {
    if (projectKey !== null) {
      backlog = transientPreset(
        BACKLOG_ACTION_PRESET_ID,
        "Whole backlog",
        `project = ${projectKey} AND (sprint in openSprints() OR sprint is EMPTY) AND statusCategory != Done AND issuetype not in subTaskIssueTypes()`
      );
      notices.push(BOARD_FILTER_FALLBACK_NOTICE);
    }
  }

  // "This sprint": the board's active sprint, if there is one.
  let thisSprint: Preset | null = null;
  if (boardId !== null) {
    try {
      const sprints = await jira.getActiveBoardSprints(boardId);
      const active = sprints[0];
      if (active !== undefined) {
        thisSprint = transientPreset(
          SPRINT_ACTION_PRESET_ID,
          "This sprint",
          `sprint = ${active.id} AND issuetype not in subTaskIssueTypes()`
        );
      }
    } catch {
      if (projectKey !== null) {
        thisSprint = transientPreset(
          SPRINT_ACTION_PRESET_ID,
          "This sprint",
          `project = ${projectKey} AND sprint in openSprints() AND issuetype not in subTaskIssueTypes()`
        );
        notices.push(ACTIVE_SPRINTS_FALLBACK_NOTICE);
      }
    }
  }

  const presets: Preset[] = backlog === null ? [] : [backlog];
  if (thisSprint !== null) presets.push(thisSprint);
  return { presets, notice: notices.length > 0 ? notices.join(" ") : null };
}
