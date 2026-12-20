# How You Ranker orders issues

You Ranker takes the issues a JQL query returns and computes the order they
*should* be in: Done first, then In Progress, then To Do, with the oldest work
first inside each tier and every "blocks" link pointing downhill. Press
**Apply** and it moves as few issues as possible to get there.

This page is the specification: it says exactly what "should" means, so you
can predict the result before you press Run. It describes what the code does.
If this page and the code ever disagree, the code is right.

For the user-facing explanation — what the app does, how to use it and what
each setting means — see the app's own **Help** dialog.

The ordering engine is pure and has no Jira, React or Forge imports, so all of
it can be read on its own: [`static/main/src/ranking/`](../static/main/src/ranking/).
The orchestrator that feeds it real Jira data is
[`static/main/src/ranker/`](../static/main/src/ranker/).

## Tiers

Every issue belongs to exactly one tier, from Jira's status **category**
(`statusCategory.key`), not its status name:

| Tier | Category key    | Meaning                                    |
| ---- | --------------- | ------------------------------------------ |
| 1    | `done`          | Done — the work is finished                |
| 2    | `indeterminate` | In Progress — someone is on it             |
| 3    | `new`           | To Do — not started                        |

A lower tier always sorts before a higher one. That is the whole point of the
app: finished work at the top of the board's rank, the work in flight next,
the backlog last. See `TIERS` in
[`ranker/runRanker.ts`](../static/main/src/ranker/runRanker.ts) and the `Tier`
type in [`ranking/types.ts`](../static/main/src/ranking/types.ts).

**Sub-tasks are not ranked.** Jira ranks a sub-task inside its parent, so a
sub-task in the JQL result is dropped from the plan and reported as a warning
(`YR-14 is a sub-task: Jira ranks it inside its parent`). Links that touch a
sub-task are ignored too. See `buildGraph` in
[`ranking/graph.ts`](../static/main/src/ranking/graph.ts).

## When an issue entered its status category

For Done and In Progress issues the ordering needs one thing: when the issue
entered its *current* category. `resolveCategoryEnteredAt` in
[`ranking/category.ts`](../static/main/src/ranking/category.ts) resolves it in
three steps, and reports which one answered:

1. **`field`** — Jira's `statuscategorychangedate`, when the issue has one.
2. **`changelog`** — otherwise the issue's status history is walked newest
   first, and the first transition whose *from* status sits in a different
   category than the current one gives the timestamp. If the issue never left
   its category, the answer is its creation time (still source `changelog`:
   the history was consulted).
3. **`created`** — with no history available at all, the creation time.

Only answers of the second kind are cached. The cache is keyed on the issue
key, the issue's exact `updated` timestamp and its category, so any edit to the
issue invalidates it; a field answer is cheaper to re-read than to store.
Missing history is resolved with **one**
`POST /rest/api/3/changelog/bulkfetch` for the whole run (1000 issue ids per
chunk), not one call per issue. The browser side is
[`storage/categoryEntryCache.ts`](../static/main/src/storage/categoryEntryCache.ts);
the orchestration is `resolveCategoryDates` in
[`ranker/runRanker.ts`](../static/main/src/ranker/runRanker.ts).

## The comparator

Sorting happens in `kahnOrder` in
[`ranking/sort.ts`](../static/main/src/ranking/sort.ts). Tiers come first;
inside a tier:

### Done and In Progress

Both tiers use the same comparator, `byCategoryEntry`: the **oldest category
entry first** (an issue with no entry timestamp sorts last), then priority
(highest first), then the issue's position in the current rank,
then its key. In practice: "what has been sitting in this state longest?".

### To Do: the four strategies

The To Do tier is where boards differ, so it has four strategies (the
**To Do order** setting). `currentRank` is the odd one out: it does not
reorder To Do work at all.

| Strategy      | Compared, in order                                                                  | Good for                                    |
| ------------- | ----------------------------------------------------------------------------------- | ------------------------------------------- |
| `currentRank` | current rank position, then key                                                     | moving finished/in-flight work only         |
| `priority`    | priority (highest first), then current rank, then key                               | priority-led backlogs                       |
| `dates`       | `startDate ?? endDate` (earliest first, missing last), then `endDate`, then rank     | dated roadmaps — **the default**            |
| `created`     | when it entered To Do (else creation time), then priority, then rank                 | fresh-work-first queues                     |

`dates` reads whatever fields the **To Do start / end date** settings name;
the default end date is Jira's due date and no start date is set, so out of
the box the order is "earliest due date first, undated issues last". The two
fields are chosen in Settings from the site's date and date-time fields (they
are stored as plain field ids). Empty dates never win: a null sorts after
every real date.

`created` uses the category-entry machinery above, so "entered To Do" means
the move *out of* Done or In Progress — not the issue's creation — whenever
Jira has the history.

### The defaults

Out of the box the app ranks with:

- link types: **Blocks**
- To Do order: **Dates**
- inversions: **Pull blockers up**
- max issues: **5000**

These are code defaults, not guesses: `DEFAULT_SETTINGS` in
[`ranker/settings.ts`](../static/main/src/ranker/settings.ts) (with
`MAX_ISSUES_CAP` in
[`storage/settings.ts`](../static/main/src/storage/settings.ts)) and
`DEFAULT_RANK_OPTIONS` in
[`ranking/types.ts`](../static/main/src/ranking/types.ts). The settings panel
shows them as the initial values and stores your changes in the user document,
so a change applies to your account on this site only.

## Dependencies

The engine reads Jira issue links of the configured type(s) (Blocks by
default) and treats `A blocks B` as "A must come before B". `collectLinks` in
[`ranker/runRanker.ts`](../static/main/src/ranker/runRanker.ts) normalises both
directions of a link into one `{ blocker, blocked }` pair.

### Which links are used

- Only issues in the JQL result take part. A link with either end outside the
  set is ignored for ordering, and a link whose blocker is outside the set is
  reported as an **external blocker** (`YR-12 is blocked by OPS-1, which isn't
  in this set`).
- An outside blocker that is already Done blocks nothing, so that link is
  dropped silently.
- Sub-task links and self-links are dropped; duplicate links are counted once.

### Enforced links and links the tiers already satisfy

Once the tiers and any pull-up (below) are applied, every in-set link is
classified:

- **Enforced** — the blocker and the blocked issue are in the same effective
  tier, so the blocker must sort before the blocked issue *inside* that tier.
  This is what the Kahn ordering respects.
- **Satisfied by the tiers** — the blocker's tier is already lower (Done
  before In Progress, In Progress before To Do), so the link adds nothing.
- **An inversion** — the blocker's tier is *higher* than the blocked issue's
  (a To Do issue blocking In Progress work). That is a data problem, so it is
  reported: `YR-10 is Done but blocked by YR-11 (In Progress)`.

### Inversions: warn or pull blockers up

The **Inversions** setting picks what to do with an inversion:

- **Warn** — report it and rank by tier and comparator alone.
- **Pull blockers up** (default) — the blocker is pulled up to just above the
  work it blocks. Specifically, `pullBlockersUp` takes the **In Progress**
  issues as sources, in category-entry / priority / key order, and walks their
  To Do blockers transitively (a chain of To Do blockers comes up together).
  A pulled node becomes In Progress for sorting purposes and **inherits its
  anchor's sort fields**, so it sorts directly above the work it blocks rather
  than by its own due date. Each node is visited once, so the first (best)
  anchor wins.

Two limits, both deliberate:

- **Done pulls nothing.** A Done issue with an open blocker stays an
  inversion: work that is finished cannot move, and pulling a blocker into
  Done would claim it is done.
- A To Do issue blocked by Done or In Progress work is not an inversion at
  all — the blocker is already above it.

Under `pullBlockerUp` the engine still records the inversion it resolved, but
the preview reports it once, as the more useful
`YR-6 (To Do) was pulled up above YR-8 (In Progress), which it blocks — fix the
link or the status`; only unresolved inversions appear as inversions.

See `buildGraph` in [`ranking/graph.ts`](../static/main/src/ranking/graph.ts).

### Cycles

A link cycle (A blocks B, B blocks A — directly or through a longer loop)
cannot be ordered, so `breakCycles` in
[`ranking/graph.ts`](../static/main/src/ranking/graph.ts) breaks it: a
strongly connected component is found (iterative Tarjan), and inside it the
edge whose *blocked* issue has the worst priority is dropped (ties: the higher
key), then the blocker's — repeatedly, until the component is acyclic. The
dropped link is reported:

- two issues: `Cycle YR-4 ⇄ YR-5: ignored the link YR-4 blocks YR-5`
- longer: `Cycle among A, B, C: ignored the link A blocks B`

The choice never looks at current rank, so the *same* link is broken after an
apply. That is what makes the next run agree with the previous one instead of
flip-flopping between two cycle members.

### What the Kahn ordering does with all this

`kahnOrder` in [`ranking/sort.ts`](../static/main/src/ranking/sort.ts) is a
topological sort over the enforced edges, always taking the best available
node by the comparator. An issue whose blocker is unplaced waits; everything
else is ordered normally. That is the entire interaction between dependencies
and the tiers: links never move work across tiers, they only order it within
one.

## Determinism and idempotence

The engine is deterministic and independent of the order of its inputs
(`computeTargetOrder` in
[`ranking/engine.ts`](../static/main/src/ranking/engine.ts)):

- nodes are sorted by **natural key** first — project prefix, then issue
  number numerically (`YR-2` before `YR-10`), see `compareNaturalKey` in
  [`ranking/graph.ts`](../static/main/src/ranking/graph.ts) — and the graph
  iterates indices in that order;
- ties inside a comparator fall back to current rank and then to the key, so
  there is always exactly one answer;
- cycle breaking never consults current rank;
- pull-up order is anchor-key order, never rank.

So the same JQL result and links always produce the same order, whichever
order Jira lists the issues in.

**A second run straight after an Apply plans zero moves.** Applying the plan
puts the issues in the target order; the next run computes the same target
(the only input that changes is the baseline, and it has become the target),
and `planMoves(target, target)` returns no calls. In the app this shows as
`✓ Already in order`. The doc-guard unit test
[`ranking/__tests__/docExample.test.ts`](../static/main/src/ranking/__tests__/docExample.test.ts)
asserts both halves: the plan reproduces the target, and planning the target
against itself is empty.

## The minimal-move planner

`planMoves` in [`ranking/moves.ts`](../static/main/src/ranking/moves.ts) turns
"current order → target order" into rank calls.

1. Write down the **baseline position** of each issue, listed in target order.
2. Find a **longest strictly increasing subsequence** (LIS) of those numbers
   (`longestIncreasingSubsequence`, patience sorting, O(n log n)). Those
   issues are already in the right relative order and stay put: they are the
   `stableKeys`. For example `[3, 1, 2, 5, 4]` has LIS indices `[1, 2, 4]`
   (values 1, 2, 4).
3. Every other issue moves — and that count, `n − |LIS|`, is the **minimum**
   number of issues any sequence of moves must touch.
4. Group the moved issues into maximal **runs** of consecutive keys in target
   order and emit them top-down:
   - a run at the very top is placed with `rankBeforeIssue` the first stable
     issue after it;
   - any other run is placed with `rankAfterIssue` the issue immediately
     above it, which is already final (stable, or placed by an earlier call);
   - a run longer than 50 issues (Jira's per-call maximum) is chunked, each
     later chunk anchored after the last key of the previous one.

   Emitting top-down is what makes every anchor final when it is used.

`planMoves` returns `{ moves, movedKeys, stableKeys }`; both key lists are in
target order and `movedKeys.length` is the proven minimum.

`applyMoves(order, moves)` simulates Jira precisely — remove the listed
issues, reinsert them as one block immediately after (or before) the anchor —
so the plan can be *proved* rather than assumed. The tests use it to prove the
plan: `applyMoves(baseline, plan.moves)` must equal the target. The app itself
never calls it; its pre-apply stale check and its post-apply verification
search again and recompute the order instead (see
[`ranker/useApply.ts`](../static/main/src/ranker/useApply.ts)).

Undo needs no separate algorithm: the app snapshots the order before applying
and undoes with `planMoves(orderAfterApply, snapshot)`.

## The global-rank caveat

Jira's Rank field is **one global ordering**, shared with every issue in the
instance — including issues your JQL did not select. You Ranker cannot make
the whole board's rank match the target; it can only fix the **relative**
order of the issues in the set.

That is exactly what the plan guarantees, and why it is safe: every anchor is
a set member whose position is final, so issues outside the set that sit
between set members are left where they are and never break the result. The
corollary is that a Done issue from another project can still appear between
two of yours on a board that shows both — You Ranker has not touched it.

The rank calls must run in the order the plan emits them. The executor does
one call at a time (`PUT /rest/agile/1.0/issue/rank`, at most 50 issues per
call), reports `Ranking… call i of N`, and lets you cancel between calls.

## A worked example

Eight issues in their current rank order, with the defaults (Blocks, Dates,
Pull blockers up). `YR-6` blocks `YR-5` (an inversion, so it is pulled up) and
`YR-8` blocks `YR-4` (same tier, so it is enforced). This block is generated
from the real engine and planner by the doc-guard test — it cannot drift.

<!-- worked-example:start -->

```text
Baseline (the current rank order)
   1  YR-1  To Do        no dates (last)
   2  YR-2  In Progress  entered 2026-01-10, High
   3  YR-3  Done         entered 2026-01-05, Low
   4  YR-4  To Do        due 2026-02-01, Highest
   5  YR-5  In Progress  entered 2026-01-20, Low
   6  YR-6  To Do        due 2026-01-15, High
   7  YR-7  Done         entered 2026-01-01, High
   8  YR-8  To Do        due 2026-03-01, no priority

Target order (Dates, Pull blockers up, Blocks) — 5 moves in 3 rank calls
   1  YR-7  Done           entered 2026-01-01, High           moved, from 7
   2  YR-3  Done           entered 2026-01-05, Low            moved, from 3
   3  YR-2  In Progress    entered 2026-01-10, High           stable
   4  YR-6  In Progress ↑  entered 2026-01-20, Low            moved, from 6; pulled up above YR-5, which it blocks, so it takes YR-5's sort position
   5  YR-5  In Progress    entered 2026-01-20, Low            stable; after YR-6, which blocks it
   6  YR-8  To Do          due 2026-03-01, no priority        stable
   7  YR-4  To Do          due 2026-02-01, Highest            moved, from 4; after YR-8, which blocks it
   8  YR-1  To Do          no dates (last)                    moved, from 1

Stable — a longest increasing subsequence of baseline positions: YR-2 (position 2), YR-5 (position 5), YR-8 (position 8)
Moved (5): YR-7, YR-3, YR-6, YR-4, YR-1

Rank calls, in this order
  call 1: rankBeforeIssue=YR-2, issues=[YR-7, YR-3]
  call 2: rankAfterIssue=YR-2, issues=[YR-6]
  call 3: rankAfterIssue=YR-8, issues=[YR-4, YR-1]

Order after the calls
  YR-7, YR-3, YR-2, YR-6, YR-5, YR-8, YR-4, YR-1
```

<!-- worked-example:end -->

Read it in four passes:

- **Tiers.** Done (`YR-7`, `YR-3`) first, then In Progress (`YR-2`, `YR-5`),
  then To Do (`YR-8`, `YR-4`, `YR-1`). Within Done the earlier category entry
  wins (`YR-7` on 2026-01-01 before `YR-3` on 2026-01-05), even though `YR-7`
  was ranked last.
- **Pull-up.** `YR-6` is a To Do issue blocking `YR-5`, so it is pulled into
  In Progress and takes `YR-5`'s sort fields, landing directly above it.
- **Enforced link.** `YR-4` is due before `YR-8`, but `YR-8` blocks it, so
  `YR-8` comes first. The dates strategy never overrules an enforced link.
- **Planner.** `YR-2`, `YR-5` and `YR-8` are already in a valid relative
  order (positions 2, 5, 8), so they stay; the other five move in three
  calls, and the calls reproduce the target exactly.

## What a run calls, and what it caches

A Run is **read-only** — no rank call happens until you press Apply. One run
makes these Jira calls, in this order:

1. `GET /rest/api/3/status` — status categories (skipped when the 24-hour
   browser cache has them), `GET /rest/api/3/priority/search` (falling back
   to `GET /rest/api/3/priority` if search is unavailable) and
   `GET /rest/api/3/issueLinkType` — the last one fails the run with
   `Jira has no issue link type named "Blocks". Available link types: …` when a
   configured name does not exist on the site.
2. `POST /rest/api/3/search/jql` — your JQL with any `ORDER BY` replaced by
   `ORDER BY Rank ASC` (`withRankOrder` in
   [`jira/jql.ts`](../static/main/src/jira/jql.ts)), 100 issues per page via
   `nextPageToken`, stopping at the Max issues cap (5000 by default, and the
   **truncated** warning says so when it bites).
3. `POST /rest/api/3/changelog/bulkfetch` — only when some issue has no
   `statuscategorychangedate` and no valid cache entry; one call per 1000
   issues covers all of them.
4. The engine and the planner — no I/O.

Then Apply makes one `PUT /rest/agile/1.0/issue/rank` per planned call, each
with 1–50 issues and exactly one anchor. A 207 multi-status response is
handled per issue; 409/429/503 are retried, since Jira answers those while
rank operations are contended. See
[`jira/client.ts`](../static/main/src/jira/client.ts).

What is cached, and where:

| Cache                | Where                     | Lifetime / key                                            |
| -------------------- | ------------------------- | --------------------------------------------------------- |
| status → category    | browser `localStorage`    | 24 hours (`STATUS_CATEGORY_TTL_MS`), per site and user     |
| category-entry dates | browser `localStorage`    | until the issue's `updated` or category changes (only `changelog` answers, max 5000 entries) |
| presets and settings | Forge KVS, per `accountId`| until edited; the user document `you-ranker:v1:user:<accountId>`, ~200 KB cap |

The browser caches are disposable: losing them costs one extra metadata and
changelog call, never correctness. When browser storage is unavailable the app
keeps them in memory for the session and says so
(`Browser storage isn't available: caches last only for this session`). See
[`storage/namespacedStorage.ts`](../static/main/src/storage/namespacedStorage.ts),
[`storage/statusCategoryCache.ts`](../static/main/src/storage/statusCategoryCache.ts)
and [`storage/forgeUserDocuments.ts`](../static/main/src/storage/forgeUserDocuments.ts).
