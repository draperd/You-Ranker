# You Ranker

You Ranker is an [Atlassian Forge](https://developer.atlassian.com/platform/forge/) app for Jira that re-ranks a sprint, a backlog or a Plan in one click: **Done first, then In Progress, then To Do**, the oldest work first inside each tier, with every **Blocks** link pointing downhill. It previews the change as a Before/After diff, then needs the fewest possible rank moves to apply it — and it can undo.

It solves two recurring chores:

- **The daily sprint re-rank.** Finished work belongs at the top of the board, the work in flight next, the untouched backlog last. Doing that by hand is a drag-and-drop quiz every morning.
- **The Plans waterfall.** A Plan's timeline draws dependency lines, so a blocker in To Do under work that's already In Progress makes the whole plan lie. You Ranker fixes the order, and tells you about the links that are wrong.

![You Ranker's preview: 18 issues, 11 to move, 4 rank calls](docs/images/preview.png)

## Screenshots

| | |
| --- | --- |
| **Preview** — the order, the moves and the rank calls, before anything changes. | **Warnings** — inversions, pulled-up blockers, broken cycles and blockers outside the set, with the issue that caused each one. |
| ![Preview](docs/images/preview.png) | ![Warnings](docs/images/warnings.png) |
| **Applying** — one rank call at a time, cancellable between calls. | **Backlog and sprint actions** — the same app from a board's or sprint's ••• menu. |
| ![Apply in progress](docs/images/apply-progress.png) | ![The backlog action in its modal](docs/images/backlog-action.png) |

These images are generated from the offline app against its stateful mock Jira, so they show real output. Regenerate and commit them with `npm run screenshots` after a UI change; the spec is kept out of `npm run test:e2e` because the images are reviewed by eye.

## Using it

**Help** sits at the top right of every page and opens a dialog explaining
what the app does, how to use it step by step and what each setting means;
close it with the **Close** button, its **X** or Escape. Every setting also
carries an inline description, so the same explanation is there while you
change it.

### Where it opens

| Entry point | Module | Header says | Covers |
| --- | --- | --- | --- |
| **Apps** → **You Ranker** | `jira:globalPage` | *All projects* | whatever JQL you pick, site-wide |
| A project's sidebar | `jira:projectPage` | *Project `<key>`* | that project (seeded with its open sprint) |
| A board's ••• menu | `jira:backlogAction` | *Board backlog* | the board's filter, pre-filled |
| A sprint card's ••• menu | `jira:sprintAction` | *Sprint* | that sprint, pre-filled |

The two actions open in Jira's own modal, sized for the diff, and have a **Close** button. On the pages the modal isn't needed, so no Close button is shown.

### Presets

A preset is a name plus a JQL query. The app seeds them per module:

- global page: **My open sprints**
  (`sprint in openSprints() AND issuetype not in subTaskIssueTypes()`) and
  **Plan roadmap (edit me)**, which you are expected to edit;
- project page: **Current sprint (`<key>`)**, scoped to that project's open sprints;
- backlog action: **Whole backlog**, built from the board's filter (falling back to the project when the board configuration is not readable);
- sprint action: **This sprint**, scoped to the sprint it was invoked on.

Edit the JQL, then **Save as** a new preset, **Rename** or **Delete** the current one. Presets can be **exported** as JSON (a file, or copied text when the browser can't download) and **imported** with a merge-or-replace choice — that's how you move a set of queries between sites or users, and how you keep them when a browser partitions its storage.

Your JQL's own `ORDER BY` is replaced by `ORDER BY Rank ASC`: ranking only makes sense over issues in their current board order.

### Settings

| Setting | Default | What it does |
| --- | --- | --- |
| **Link types** | `Blocks` | Which Jira link types are treated as "A must come before B". Every other type is ignored. |
| **To Do order** | **Dates** | How the To Do tier is ordered: *Keep current rank*, *Priority*, *Dates* (start date, else due date, earliest first, undated last) or *Created* (when it entered To Do). |
| **Start date field** | *(none)* | For the *Dates* order: the start date, picked from the site's own date and date-time fields and shown as `Name (customfield_10015)`. *(none)* means "no start date". Field ids differ per site, so it starts unset. Only shown when To Do order is *Dates*. |
| **End date field** | `Due date (duedate)` | For the *Dates* order: the end date, picked from the same list. Pick *(none)* for either one to order by the other date only. Only shown when To Do order is *Dates*. |
| **Inversions** | **Pull blockers up** | What to do when a blocker sits in a later tier than the work it blocks: *Warn*, or pull the blocker up directly above its blocked issue. |
| **Max issues** | `5000` | Hard cap on one run, with a warning when it bites. |

Each setting shows a short description of what it does underneath it, and the
same explanation is in the in-app **Help** dialog.

Done and In Progress are always ordered the same way: the issue that entered the status category earliest comes first, then priority, then current rank. The full rules — including the fallback when Jira has no `statuscategorychangedate`, and how cycles are broken — are in [docs/RANKING.md](docs/RANKING.md).

### The preview

**Run** is read-only. It searches, reads the issues' categories and links, and shows:

- a one-line summary like `18 issues · 11 to move · 4 rank calls` (or `✓ Already in order`);
- a **Before** and an **After** list, with moved issues highlighted and badged `↑n` / `↓n`: where they came from and went to. **Show moved only** filters to those rows;
- **Warnings**, grouped by kind, each naming the issues involved.

The warnings are the useful part. In plain English:

- **Inversions** — `YR-10 is Done but blocked by YR-11 (In Progress)`: finished work cannot move, so the link or the status is wrong.
- **Pulled up** — `YR-6 (To Do) was pulled up above YR-8 (In Progress), which it blocks — fix the link or the status`.
- **Broken links** — `Cycle YR-4 ⇄ YR-5: ignored the link YR-4 blocks YR-5` (or `Cycle among …` for a longer loop).
- **External blockers** — `YR-12 is blocked by OPS-1, which isn't in this set`.
- **Skipped sub-tasks** — `YR-14 is a sub-task: Jira ranks it inside its parent`.
- **Truncated** — `Only the first 5000 issues were ranked`.
- **Storage not persistent** — `Browser storage isn't available: caches last only for this session`.
- **No link types** — `No link types are set to count as blockers, so links were ignored`.

### Apply, verify and undo

**Apply** writes the planned rank calls in order, one call at a time (`Ranking… call i of N`), and **Cancel** stops cleanly between calls. Before writing, it re-checks that the order hasn't changed since the preview; if it has, you get the current move count and a confirmation. A change of more than 100 moves also asks first.

After writing, it re-reads the order and verifies it:

- `✓ Ranked N issues in M calls — already in order` — done;
- `⚠ N issues still out of order` — the plan did not survive Jira (a concurrent edit, usually); **Run again** replans from the new reality;
- `Stopped after X of K rank calls` — cancelling is reported honestly, not as a success.

**Undo** replans the order that existed before the apply, so it obeys the same rules as any other run: `✓ Restored N issues to the order before the apply`, `⚠ Undo didn't fully restore the original order` if Jira refused part of it, or `Undo isn't available` when the issues changed too much for the saved order to be restored safely. The snapshot is per tab, so a reload keeps it; a new apply replaces it.

On the backlog and sprint action modals there's no refresh hook, so the result also says **Close and refresh your backlog to see the new order**.

## Permissions and privacy

### Scopes

| Scope | Why |
| --- | --- |
| `read:jira-work` | Search issues, read statuses, priorities, link types and changelogs. |
| `write:jira-work` | Issue writes on Jira's platform API. The app's only write is the rank call below, so this is not what allows ranking. |
| `write:issue:jira-software` | Apply the plan: `PUT /rest/agile/1.0/issue/rank`. Jira Software doesn't support classic scopes, so `write:jira-work` alone doesn't allow ranking — without this scope Forge answers the rank call with a 401 while search keeps working. |
| `storage:app` | Store each user's presets and settings in this app's own Forge storage. |
| `read:board-scope.admin:jira-software` | Read a board's configuration, for the backlog action's filter. |
| `read:sprint:jira-software` | Read a board's sprints, for the sprint action. |
| `manage:jira-configuration` | Read statuses (`GET /rest/api/3/status`) and link types (`GET /rest/api/3/issueLinkType`), which need Administer Jira. It is a broad admin-level scope, added in "Fix permission" (`8a55a1e`), so whether to keep it is still a decision — dropping it needs another admin consent cycle and can't be proven offline. |

### It runs as the signed-in user

Every Jira call is made as the person using the app, so Jira's own permissions decide what happens. To use it, a user needs **Browse projects** on the issues, and **Schedule issues** (the rank permission) on the project to apply anything.

Two different things can refuse a call, and the app tells them apart in the message:

- **The app's own scopes** (the table above). They're granted at install time, so a scope added to `manifest.yml` does nothing until the app is deployed and upgraded (`forge deploy`, then `forge install --upgrade`). Forge refuses a call the installed app has no scope for with a **401** whose message is `Unauthorized; scope does not match`; search keeps working while Apply fails if only the rank scope is missing.
- **The user's Jira permissions.** Jira answers **403** when the signed-in user may not do the thing — Browse projects to read the issues, Schedule issues to rank them, Administer Jira for statuses and link types.

A refusal during Apply names the permission the call needed, the HTTP status and endpoint Jira refused (`Jira answered HTTP 401 for /rest/agile/1.0/issue/rank.`) and Jira's own wording, so it never reads as one generic "check your permissions".

### What is stored, and where

- **Presets and settings** live in a single user document, `you-ranker:v1:user:<accountId>`, in this Forge app's Key-Value Store (`@forge/kvs`), capped at about 200 KB. The `accountId` comes from the resolver's context, never from the page, so nobody can read or write another user's document. Only one tiny resolver function exists on the backend: `getUserDocument` / `putUserDocument`.
- **Caches** live in the browser's `localStorage`, namespaced per site and user (`you-ranker:v1:<cloudId>:<accountId>:`): the status → category map for 24 hours, and category-entry dates for issues whose date came from their changelog. They are disposable; losing them costs one extra metadata and changelog call, never correctness.

### Nothing leaves your site

The app talks only to your own Jira/Forge site. There is no analytics, no telemetry, no crash reporting and no third-party egress. No issue data is copied out: the preview and the plan are computed in the browser from what Jira returns.

To clear things: delete the presets in the app (or reset them with an import), clear the site's local storage to drop the caches, and uninstall the app to remove its Forge storage.

## Install and deploy

You need Node.js 24 (`.nvmrc` pins it) and npm 10+, and the Forge CLI for the online steps. Offline development and every test need neither a site nor credentials.

```bash
npm ci && npm ci --prefix static/main   # two projects, two lockfiles
npm install -g @forge/cli && forge login
forge register                          # replaces the placeholder app.id in manifest.yml
npm run build --prefix static/main      # the manifest serves static/main/build
forge deploy
forge install --site <your-site>.atlassian.net --product jira
```

`forge register` writes your app's id into `manifest.yml` — commit that. `forge deploy` is enough for code changes after the first install; after changing scopes or permissions, run `forge install --upgrade` so an admin can consent to the new scope. Check the manifest with `forge lint` before you deploy.

To iterate against a real site, run the **online** dev server on port 3000 (the manifest's tunnel port) and the tunnel in two terminals:

```bash
npm start --prefix static/main
forge tunnel
```

Use `npm run dev:offline` only for offline work: under the tunnel the app must talk to the real host.

> CI and the gate have no Forge credentials, so `forge register` onwards isn't checked automatically. Do one real-site check (deploy, install, open all four entry points) before you release.

## Develop offline

Offline mode runs the real app — the real `@forge/bridge`, the real components, the real ranking code — in a plain browser, against a fake Forge host with a **stateful mock Jira**:

```bash
npm ci && npm ci --prefix static/main
npm run dev:offline        # http://localhost:3000, hot reload
```

The mock covers search, statuses, priorities, link types, changelog bulkfetch, board configuration, sprints and rank, so a Run → preview → Apply → Undo cycle behaves like the real thing. URL knobs (and the test hooks) let you drive it: `?theme=dark`, `?offlineLatency=500`, `?offlineFail=503:POST%20/rest/api/3/search/jql`, `?offlineToolbar=0`, and `window.__youRankerOffline.openSelfModal()` to see an action modal without Jira. The full list, the dataset, the JQL subset and how to add a mock route are in [docs/OFFLINE_MODE.md](docs/OFFLINE_MODE.md).

**Tests** (all offline, no credentials):

```bash
npm test                  # Vitest with coverage: backend (Node) + UI (jsdom)
npm run test:coverage     # the same, named for what it does
npm run test:watch        # watch mode
bash scripts/install-e2e-browser.sh   # once per machine; works without root
npm run test:e2e          # build + serve the offline app on :4173, run every Playwright spec
npm run test:e2e:ui       # Playwright's UI mode, for writing specs
```

**The full gate**, the same command as `.fozzie/test.json` and CI:

```bash
npm run lint && npm run format:check && npm run check:docs && npm run typecheck && npm test && npm run check:bundle && npm run test:e2e
```

- `npm run lint` — ESLint, including the import fences: `ranking/` stays pure, `jira/` and `storage/` may import `@forge/bridge` types only, the backend logic has no `@forge/*` imports, and the offline harness imports no app code.
- `npm run format:check` — Prettier (`npm run format` fixes it).
- `npm run check:docs` — every relative link in the docs resolves and every npm command they name exists.
- `npm run typecheck` — TypeScript for the UI, the backend and `e2e/`.
- `npm run check:bundle` — builds the production UI and proves no offline code or fixture data ships.
- `npm run test:e2e` — the Playwright suite. The screenshot spec is excluded on purpose; run `npm run screenshots` to regenerate the images above.

A pre-commit hook (husky + lint-staged) lints and formats staged files, and GitHub Actions runs the gate on every push and pull request to `main`. See [CONTRIBUTING.md](CONTRIBUTING.md) for the day-to-day flow.

## Limitations

- **Only the set is ranked.** Jira's Rank is one global ordering shared with issues your JQL didn't select, so You Ranker fixes the *relative* order inside the set and leaves everything else where it is. See [the global-rank caveat](docs/RANKING.md#the-global-rank-caveat).
- **Sub-tasks are skipped.** Jira ranks a sub-task inside its parent; the app says so instead of fighting it.
- **5000 issues per run.** Above that, the first 5000 are ranked and a **Truncated** warning says so. Narrow the JQL instead.
- **Category-entry dates can be approximate.** If Jira has no `statuscategorychangedate` the app walks the changelog, and if there's no history at all it falls back to the creation time. A very old issue that has never moved categories therefore sorts by when it was created.
- **Concurrent edits during Apply are detected, not prevented.** The pre-apply re-check and the post-apply verification catch most of it; if someone else reranks at the same time, the result says how many issues are still out of order and offers to run again.
- **Plans.** A Plan shows children under their parents, and rank applies per hierarchy level, so a Plan's hierarchy (epics, stories, sub-tasks) is preserved while the issues inside each level are reordered.
- **Browser storage can be partitioned.** Safari and Firefox may isolate a third-party frame's `localStorage`; the caches then restart each session (the app stays correct), and the preset export/import is the way to move presets.
- **No offline substitute for a real site.** The content security policy, real scopes, Forge storage limits and real Jira data are only exercised when deployed.

## Marketplace readiness checklist

Not submitted yet — this is the list of what a Marketplace listing still needs:

- [ ] **Privacy policy** — state that the app stores the user's presets and settings in the app's Forge storage, keeps disposable caches in the browser, and transmits nothing off the Atlassian site.
- [ ] **Data residency** — none declared: all data stays in the customer's Atlassian cloud and the app's Forge storage.
- [ ] **Support contact** — a support URL and email. Neither is defined anywhere in the repo yet (`manifest.yml` has no support or vendor entry and `package.json` has no `repository`/`bugs`), so both are set in the Marketplace listing.
- [ ] **App icon and listing assets** — icon, banner and screenshots (the images above are a start).
- [ ] **Scope justification** — the seven scopes above, in Marketplace wording (including the broad, admin-level `manage:jira-configuration`, whose justification matters for install/Marketplace review).
- [ ] **Security questionnaire** — backend is one resolver and two operations; no egress.
- [ ] **Version and changelog** — tag the release and write the first entry.

## Credit

Built from [forge-app-scaffold](https://github.com/agentic-ai-foundation/forge-app-scaffold): the offline Forge host, the `ForgeClient` seam, and the Vitest + Playwright gate. The ranking rules and the engine's design are documented in [docs/RANKING.md](docs/RANKING.md); the harness's in [docs/OFFLINE_MODE.md](docs/OFFLINE_MODE.md) and its own [README](static/main/src/forge-offline/README.md).

## Licence

MIT. See [LICENSE](LICENSE).
