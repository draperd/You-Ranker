const RANK_ORDER = "ORDER BY Rank ASC";

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

/**
 * Finds the start index of the last top-level `ORDER BY` (case-insensitive,
 * any whitespace between the words, on word boundaries) that is not inside a
 * quoted string, or -1. A plain regex can't do this: `summary ~ "order by"`
 * must not count.
 */
function lastOrderByIndex(jql: string): number {
  let found = -1;
  let quote: string | null = null;
  const orderBy = /^order\s+by(?![A-Za-z0-9_])/i;
  for (let i = 0; i < jql.length; i++) {
    const ch = jql[i];
    if (quote) {
      if (ch === "\\") {
        i++; // skip the escaped character, whatever it is
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (
      (ch === "o" || ch === "O") &&
      !isWordChar(jql[i - 1]) &&
      orderBy.test(jql.slice(i))
    ) {
      found = i;
    }
  }
  return found;
}

/**
 * Replaces any ORDER BY in the JQL with `ORDER BY Rank ASC`: ranking only
 * makes sense over issues in their board rank order.
 */
export function withRankOrder(jql: string): string {
  const cut = lastOrderByIndex(jql);
  const rest = (cut === -1 ? jql : jql.slice(0, cut)).trim();
  return rest === "" ? RANK_ORDER : `${rest} ${RANK_ORDER}`;
}
