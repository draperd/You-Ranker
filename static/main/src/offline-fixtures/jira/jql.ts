import { buildDataset } from "./dataset";
import type { MockDataset, MockIssue } from "./dataset";

// The JQL subset the offline mock Jira understands (docs/OFFLINE_MODE.md
// "Offline mock Jira"): a tokenizer and a recursive-descent parser with
// OR < AND < NOT < parentheses, over project, sprint, filter, statusCategory,
// issuetype and key clauses, and an optional trailing ORDER BY Rank ASC.
// Anything else throws a JqlError with a Jira-like message, which the search
// route answers as 400.

export class JqlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JqlError";
  }
}

export interface JqlContext {
  /** Ids of the sprints `openSprints()` matches. */
  activeSprintIds: readonly number[];
}

export type JqlPredicate = (issue: MockIssue, ctx: JqlContext) => boolean;

type Token =
  | { kind: "word"; text: string; quoted: boolean; pos: number }
  | { kind: "op"; text: string; pos: number }
  | { kind: "punct"; text: "(" | ")" | ","; pos: number };

const OPERATORS = ["!=", "!~", "<=", ">=", "=", "~", "<", ">"];
const BARE_STOP = /[\s()=,!<>~"']/;

function syntaxError(detail: string): JqlError {
  return new JqlError(`Error in the JQL Query: ${detail}`);
}

const at = (token: Token) => `(line 1, character ${token.pos + 1})`;

export function tokenize(jql: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < jql.length) {
    const ch = jql[i] ?? "";
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === "(" || ch === ")" || ch === ",") {
      tokens.push({ kind: "punct", text: ch, pos: i });
      i++;
    } else if (ch === '"' || ch === "'") {
      const start = i;
      let text = "";
      i++;
      for (;;) {
        const c = jql[i];
        if (c === undefined) {
          throw syntaxError(
            `The quoted string '${text}' has not been completed. (line 1, character ${start + 1})`
          );
        }
        if (c === "\\") {
          const next = jql[i + 1];
          if (next === undefined) {
            throw syntaxError(
              `The quoted string '${text}' has not been completed. (line 1, character ${start + 1})`
            );
          }
          text += next === "n" ? "\n" : next === "t" ? "\t" : next;
          i += 2;
        } else if (c === ch) {
          i++;
          break;
        } else {
          text += c;
          i++;
        }
      }
      tokens.push({ kind: "word", text, quoted: true, pos: start });
    } else {
      const op = OPERATORS.find((o) => jql.startsWith(o, i));
      if (op) {
        tokens.push({ kind: "op", text: op, pos: i });
        i += op.length;
        continue;
      }
      if (ch === "!") {
        throw syntaxError(
          `Expecting an operator but got '!'. (line 1, character ${i + 1})`
        );
      }
      const start = i;
      while (i < jql.length && !BARE_STOP.test(jql[i] ?? "")) i++;
      tokens.push({
        kind: "word",
        text: jql.slice(start, i),
        quoted: false,
        pos: start,
      });
    }
  }
  return tokens;
}

type Value =
  | { kind: "value"; text: string; token: Token }
  | { kind: "empty" }
  | { kind: "list"; items: { text: string; token: Token }[] }
  | { kind: "function"; name: string; token: Token };

/** "=", "!=", "in", "not in", "is", "is not" or an unsupported operator. */
type Operator = string;

/** Parses JQL into a predicate over the mock's issues. */
export function parseJql(
  jql: string,
  dataset: MockDataset = buildDataset()
): JqlPredicate {
  const tokens = tokenize(jql);
  let i = 0;

  const peek = (): Token | undefined => tokens[i];
  const isKeyword = (token: Token | undefined, word: string) =>
    token?.kind === "word" &&
    !token.quoted &&
    token.text.toLowerCase() === word;
  const isPunct = (token: Token | undefined, text: string) =>
    token?.kind === "punct" && token.text === text;
  const expected = (what: string): JqlError => {
    const token = peek();
    return token
      ? syntaxError(`Expecting ${what} but got '${token.text}'. ${at(token)}`)
      : syntaxError(`Expecting ${what} but reached the end of the query.`);
  };

  function parseOr(): JqlPredicate {
    const parts = [parseAnd()];
    while (isKeyword(peek(), "or")) {
      i++;
      parts.push(parseAnd());
    }
    return parts.length === 1
      ? (parts[0] as JqlPredicate)
      : (issue, ctx) => parts.some((p) => p(issue, ctx));
  }

  function parseAnd(): JqlPredicate {
    const parts = [parseUnary()];
    while (isKeyword(peek(), "and")) {
      i++;
      parts.push(parseUnary());
    }
    return parts.length === 1
      ? (parts[0] as JqlPredicate)
      : (issue, ctx) => parts.every((p) => p(issue, ctx));
  }

  function parseUnary(): JqlPredicate {
    const token = peek();
    if (isKeyword(token, "not")) {
      i++;
      const inner = parseUnary();
      return (issue, ctx) => !inner(issue, ctx);
    }
    if (isPunct(token, "(")) {
      i++;
      const inner = parseOr();
      if (!isPunct(peek(), ")")) throw expected("')'");
      i++;
      return inner;
    }
    return parseClause();
  }

  function parseOperator(): Operator {
    const token = peek();
    if (token?.kind === "op") {
      i++;
      return token.text;
    }
    if (isKeyword(token, "in")) {
      i++;
      return "in";
    }
    if (isKeyword(token, "not")) {
      i++;
      if (!isKeyword(peek(), "in")) throw expected("'in'");
      i++;
      return "not in";
    }
    if (isKeyword(token, "is")) {
      i++;
      if (isKeyword(peek(), "not")) {
        i++;
        return "is not";
      }
      return "is";
    }
    throw expected("an operator");
  }

  function parseScalar(): { text: string; token: Token } {
    const token = peek();
    if (token?.kind !== "word" || isReserved(token)) {
      throw expected("a value");
    }
    i++;
    return { text: token.text, token };
  }

  function parseValue(): Value {
    const token = peek();
    if (isPunct(token, "(")) {
      i++;
      const items = [parseScalar()];
      while (isPunct(peek(), ",")) {
        i++;
        items.push(parseScalar());
      }
      if (!isPunct(peek(), ")")) throw expected("',' or ')'");
      i++;
      return { kind: "list", items };
    }
    if (token?.kind !== "word") {
      throw expected("either a value, list or function");
    }
    if (!token.quoted && /^(empty|null)$/i.test(token.text)) {
      i++;
      return { kind: "empty" };
    }
    if (isReserved(token)) throw expected("either a value, list or function");
    i++;
    if (!token.quoted && isPunct(peek(), "(")) {
      i++;
      if (!isPunct(peek(), ")")) throw expected("')'");
      i++;
      return { kind: "function", name: token.text, token };
    }
    return { kind: "value", text: token.text, token };
  }

  function parseClause(): JqlPredicate {
    const fieldToken = peek();
    if (fieldToken?.kind !== "word" || isReserved(fieldToken)) {
      throw expected("a field name");
    }
    i++;
    const operator = parseOperator();
    const value = parseValue();
    return compileClause(dataset, fieldToken.text, operator, value);
  }

  function isReserved(token: Token): boolean {
    return (
      token.kind === "word" &&
      !token.quoted &&
      /^(and|or|not|in|is|empty|null|order)$/i.test(token.text)
    );
  }

  function parseOrderBy(): void {
    i++; // ORDER
    if (!isKeyword(peek(), "by")) throw expected("'by'");
    i++;
    const field = peek();
    if (field?.kind !== "word") throw expected("a field name");
    i++;
    let direction = "asc";
    const dir = peek();
    if (isKeyword(dir, "asc") || isKeyword(dir, "desc")) {
      direction = (dir?.text ?? "").toLowerCase();
      i++;
    }
    const name = field.text.toLowerCase();
    if (name !== "rank") {
      if (!KNOWN_FIELDS.has(name) && !SORTABLE_ONLY.has(name)) {
        throw new JqlError(`Not able to sort using field '${field.text}'.`);
      }
      throw new JqlError(
        `The offline mock Jira only supports ORDER BY Rank ASC, not ORDER BY ${field.text}.`
      );
    }
    if (direction !== "asc" || peek()) {
      throw new JqlError(
        "The offline mock Jira only supports ORDER BY Rank ASC."
      );
    }
  }

  let predicate: JqlPredicate = () => true;
  if (peek() && !isKeyword(peek(), "order")) predicate = parseOr();
  if (isKeyword(peek(), "order")) parseOrderBy();
  if (peek()) throw expected("either 'OR' or 'AND'");
  return predicate;
}

const KNOWN_FIELDS = new Set([
  "project",
  "sprint",
  "filter",
  "statuscategory",
  "issuetype",
  "type",
  "key",
  "issuekey",
]);
// Real fields the mock can't sort by, so ORDER BY on them gets the
// "only Rank" message rather than "not able to sort".
const SORTABLE_ONLY = new Set([
  "created",
  "updated",
  "priority",
  "status",
  "summary",
  "duedate",
  "resolutiondate",
]);

function valueError(text: string, field: string): JqlError {
  return new JqlError(
    `The value '${text}' does not exist for the field '${field}'.`
  );
}

function unsupportedOperator(operator: string, field: string): JqlError {
  return new JqlError(
    `The operator '${operator}' is not supported by the '${field}' field.`
  );
}

/**
 * A clause over a field with a single string value per issue (project,
 * statusCategory, issuetype, key): =, !=, in, not in.
 */
function compileSetClause(
  field: string,
  operator: Operator,
  value: Value,
  resolve: (text: string) => string | undefined,
  get: (issue: MockIssue) => string
): JqlPredicate {
  const resolveAll = (items: { text: string }[]) =>
    new Set(
      items.map(({ text }) => {
        const resolved = resolve(text);
        if (resolved === undefined) throw valueError(text, field);
        return resolved;
      })
    );
  if (value.kind === "function") {
    throw new JqlError(
      `Unable to find JQL function '${value.name}()' for the field '${field}'.`
    );
  }
  if ((operator === "=" || operator === "!=") && value.kind === "value") {
    const wanted = resolveAll([value]);
    return operator === "="
      ? (issue) => wanted.has(get(issue))
      : (issue) => !wanted.has(get(issue));
  }
  if ((operator === "in" || operator === "not in") && value.kind === "list") {
    const wanted = resolveAll(value.items);
    return operator === "in"
      ? (issue) => wanted.has(get(issue))
      : (issue) => !wanted.has(get(issue));
  }
  throw unsupportedOperator(operator, field);
}

function compileClause(
  dataset: MockDataset,
  fieldText: string,
  operator: Operator,
  value: Value
): JqlPredicate {
  const field = fieldText.toLowerCase();
  switch (field) {
    case "project":
      return compileSetClause(
        "project",
        operator,
        value,
        (text) =>
          dataset.projects.find(
            (p) =>
              p.key.toLowerCase() === text.toLowerCase() ||
              p.id === text ||
              p.name.toLowerCase() === text.toLowerCase()
          )?.key,
        (issue) => issue.projectKey
      );
    case "statuscategory":
      return compileSetClause(
        "statusCategory",
        operator,
        value,
        (text) => {
          const t = text.toLowerCase();
          const category = dataset.statuses
            .map((s) => s.statusCategory)
            .find(
              (c) =>
                c.name.toLowerCase() === t || c.key === t || String(c.id) === t
            );
          return category?.key;
        },
        (issue) => issue.fields.status.statusCategory.key
      );
    case "issuetype":
    case "type":
      if (value.kind === "function") {
        return compileIssueTypeFunction(dataset, operator, value.name);
      }
      return compileSetClause(
        "issuetype",
        operator,
        value,
        (text) => {
          const t = text.toLowerCase();
          const name = t === "subtask" ? "sub-task" : t;
          return dataset.issueTypes.find(
            (type) => type.name.toLowerCase() === name || type.id === text
          )?.id;
        },
        (issue) => issue.fields.issuetype.id
      );
    case "key":
    case "issuekey":
      return compileSetClause(
        "key",
        operator,
        value,
        (text) =>
          dataset.issues.find(
            (issue) =>
              issue.key.toLowerCase() === text.toLowerCase() ||
              issue.id === text
          )?.key,
        (issue) => issue.key
      );
    case "sprint":
      return compileSprintClause(dataset, operator, value);
    case "filter":
      return compileFilterClause(dataset, operator, value);
    default:
      throw new JqlError(
        `Field '${fieldText}' does not exist or you do not have permission to view it.`
      );
  }
}

/**
 * `issuetype in subTaskIssueTypes()` / `standardIssueTypes()`, and `not in`.
 * Other functions, or another operator, fail with Jira's messages.
 */
function compileIssueTypeFunction(
  dataset: MockDataset,
  operator: Operator,
  name: string
): JqlPredicate {
  const fn = name.toLowerCase();
  if (fn !== "subtaskissuetypes" && fn !== "standardissuetypes") {
    throw new JqlError(
      `Unable to find JQL function '${name}()' for the field 'issuetype'.`
    );
  }
  if (operator !== "in" && operator !== "not in") {
    throw new JqlError(
      `The operator '${operator}' is not supported by the function '${name}()' for the field 'issuetype'.`
    );
  }
  const subtask = fn === "subtaskissuetypes";
  const ids = new Set(
    dataset.issueTypes
      .filter((type) => type.subtask === subtask)
      .map((type) => type.id)
  );
  return operator === "in"
    ? (issue) => ids.has(issue.fields.issuetype.id)
    : (issue) => !ids.has(issue.fields.issuetype.id);
}

/**
 * `filter = <id>` (and `!=`, `in`, `not in`): the saved filter's project set,
 * matched against each issue's project. As in Jira, the value is the filter's
 * id, not its name.
 */
function compileFilterClause(
  dataset: MockDataset,
  operator: Operator,
  value: Value
): JqlPredicate {
  if (value.kind === "function") {
    throw new JqlError(
      `Unable to find JQL function '${value.name}()' for the field 'filter'.`
    );
  }
  const items =
    value.kind === "list"
      ? value.items
      : value.kind === "value"
        ? [value]
        : null;
  if (items === null) throw unsupportedOperator(operator, "filter");
  const projects = new Set<string>();
  for (const { text } of items) {
    const filter = dataset.filters.find((f) => String(f.id) === text);
    if (!filter) throw valueError(text, "filter");
    for (const key of filter.projectKeys) projects.add(key);
  }
  if (operator === "=" || operator === "in") {
    return (issue) => projects.has(issue.projectKey);
  }
  if (operator === "!=" || operator === "not in") {
    return (issue) => !projects.has(issue.projectKey);
  }
  throw unsupportedOperator(operator, "filter");
}

function compileSprintClause(
  dataset: MockDataset,
  operator: Operator,
  value: Value
): JqlPredicate {
  if (operator === "is" || operator === "is not") {
    if (value.kind !== "empty") {
      throw syntaxError(
        `Expecting 'EMPTY' after '${operator.toUpperCase()}' for the field 'sprint'.`
      );
    }
    return operator === "is"
      ? (issue) => issue.sprintId === null
      : (issue) => issue.sprintId !== null;
  }
  const resolve = (text: string): number => {
    const sprint = dataset.sprints.find(
      (s) =>
        String(s.id) === text || s.name.toLowerCase() === text.toLowerCase()
    );
    if (!sprint) throw valueError(text, "sprint");
    return sprint.id;
  };
  // Like Jira, != and not in never match an issue in no sprint.
  const member =
    (
      negate: boolean,
      ids: (ctx: JqlContext) => readonly number[]
    ): JqlPredicate =>
    (issue, ctx) => {
      if (issue.sprintId === null) return false;
      const has = ids(ctx).includes(issue.sprintId);
      return negate ? !has : has;
    };
  if (operator === "in" || operator === "not in") {
    const negate = operator === "not in";
    if (value.kind === "function") {
      const fn = value.name.toLowerCase();
      if (fn === "opensprints") {
        return member(negate, (ctx) => ctx.activeSprintIds);
      }
      if (fn === "futuresprints" || fn === "closedsprints") {
        const state = fn === "futuresprints" ? "future" : "closed";
        const ids = dataset.sprints
          .filter((s) => s.state === state)
          .map((s) => s.id);
        return member(negate, () => ids);
      }
      throw new JqlError(`Unable to find JQL function '${value.name}()'.`);
    }
    if (value.kind === "list") {
      const ids = value.items.map(({ text }) => resolve(text));
      return member(negate, () => ids);
    }
  }
  if ((operator === "=" || operator === "!=") && value.kind === "value") {
    const ids = [resolve(value.text)];
    return member(operator === "!=", () => ids);
  }
  throw unsupportedOperator(operator, "sprint");
}
