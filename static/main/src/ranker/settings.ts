// The ranker's default settings and their translation into engine options.
// storage/ keeps its own copy of the strategy and policy names (it must not
// depend on ranking/); the assertions below fail the typecheck if the two
// copies ever drift apart.
import {
  DEFAULT_RANK_OPTIONS,
  type InversionPolicy as RankingInversionPolicy,
  type RankOptions,
  type TodoStrategy as RankingTodoStrategy,
} from "../ranking";
import {
  MAX_ISSUES_CAP,
  type InversionPolicy as StorageInversionPolicy,
  type RankerSettings,
  type TodoStrategy as StorageTodoStrategy,
} from "../storage";

/** `true` only when A and B are mutually assignable (the same union). */
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** Compile-time check: storage's and ranking's To Do strategies match. */
export const TODO_STRATEGIES_MATCH: Equal<
  StorageTodoStrategy,
  RankingTodoStrategy
> = true;
/** Compile-time check: storage's and ranking's inversion policies match. */
export const INVERSION_POLICIES_MATCH: Equal<
  StorageInversionPolicy,
  RankingInversionPolicy
> = true;

/**
 * The defaults: Blocks links count (D3), Dave's D1/D2 engine options, and the
 * due date as the end date. No Target start field id is the same on every
 * site, so the start field stays unset until the user picks one.
 */
export const DEFAULT_SETTINGS: RankerSettings = {
  linkTypeNames: ["Blocks"],
  todoStrategy: DEFAULT_RANK_OPTIONS.todoStrategy,
  inversionPolicy: DEFAULT_RANK_OPTIONS.inversionPolicy,
  todoStartDateField: null,
  todoEndDateField: "duedate",
  maxIssues: MAX_ISSUES_CAP,
};

/** The engine options the settings ask for. */
export function toRankOptions(settings: RankerSettings): RankOptions {
  return {
    todoStrategy: settings.todoStrategy,
    inversionPolicy: settings.inversionPolicy,
  };
}
