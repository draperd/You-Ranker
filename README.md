# You Ranker

You Ranker is an [Atlassian Forge](https://developer.atlassian.com/platform/forge/) **Custom UI** app for Jira that re-ranks the issues of a sprint, a backlog or a Plan in one click: Done first, then In Progress, then To Do. It respects Blocks links, so a blocker always ranks above what it blocks, and after a preview it applies the change with the fewest rank moves.

Built from forge-app-scaffold: offline harness, ForgeClient seam, Vitest + Playwright gate. It runs and is tested offline, with no Atlassian site and no credentials:

- **A fast inner loop.** `npm run dev:offline` runs the real app, with the real `@forge/bridge`, in a plain browser with hot reload.
- **Regression tests without secrets.** Unit tests (Vitest) and end-to-end tests (Playwright, against the offline build) run anywhere, including CI.

## Contents

- [Status](#status)
- [How it works](#how-it-works)
- [Repo layout](#repo-layout)
- [Prerequisites](#prerequisites)
- [Quick start (offline)](#quick-start-offline)
- [Testing offline](#testing-offline)
- [Make it yours: deploy to your own site](#make-it-yours-deploy-to-your-own-site)
- [Extending it](#extending-it)
- [Limitations](#limitations)
- [Further reading](#further-reading)
- [Licence](#licence)

## Status

An empty shell: a `jira:globalPage` (key `you-ranker-global-page`) and a `jira:projectPage` (key `you-ranker-project-page`), both titled "You Ranker" and both served by the same UI resource. The page shows the heading, which issues it would cover ("All projects" on the global page, "Project &lt;key&gt;" on a project page) and the placeholder "Pick a preset and press Run". The app also provides the two action modals `jira:backlogAction` (key `you-ranker-backlog-action`, the backlog's ••• menu) and `jira:sprintAction` (key `you-ranker-sprint-action`, a sprint card's ••• menu), which open on the board or sprint they were invoked on. The scopes are `read:jira-work`, `write:jira-work`, `storage:app`, `read:board-scope.admin:jira-software` (board configuration) and `read:sprint:jira-software` (board sprints). The UI calls Jira's REST API directly with `requestJira`; the only backend is **one tiny resolver** (decision D4): `getUserDocument` and `putUserDocument` in `src/userDocuments.ts` keep each user's JQL presets and settings (one JSON document, `version: 1`, at most 200 000 bytes) in Forge storage (`@forge/kvs`) under `you-ranker:v1:user:<accountId>`, with the `accountId` taken from the resolver's context, never from the payload. Offline, the same code runs in the browser on a `localStorage` fake of `@forge/kvs` (keys under `forge-offline:kvs:`). Caches stay in the browser's `localStorage`.

## How it works

**Fake the host, not the API.** `@forge/bridge` talks to the page that hosts it through one function, `globalThis.__bridge.callBridge(op, payload)`. In Jira, Atlassian's host provides it. Offline, the `forge-offline` harness installs a fake one, and the **real** `@forge/bridge` runs on top of it, unchanged:

```
 App (React components)
   │  useForgeClient()
   ▼
 ForgeClient  (static/main/src/forge/: the app's one seam onto Forge)
   │
   ▼
 real @forge/bridge  (requestJira, invoke, view, Modal, showFlag, ...)
   │
   ▼
 globalThis.__bridge.callBridge(op, payload)
   │
   ├── online:  the Atlassian host (Jira) ──► Jira REST
   │
   └── offline: the forge-offline fake host (static/main/src/forge-offline/)
                 ├── requestJira ──► REST router ──► mock routes (offline-fixtures/routes.ts)
                 ├── invoke ──────► the real src/userDocuments.ts resolvers ──► localStorage KVS
                 └── getContext, theme, modals, flags, events, dev toolbar
```

- `static/main/src/index.tsx` installs the fake host **only** when the app is built or served with `--mode offline`, before the bridge is first loaded. In a production build that branch is removed, and `npm run check:bundle` proves that no offline code or fixture data ships.
- Because the real bridge runs in both modes, offline mode behaves like Jira: real `Response` objects, real `Modal` validation, the real error when a top-level page calls `view.close()`.

The design, the guardrails and the how-tos are in [docs/OFFLINE_MODE.md](docs/OFFLINE_MODE.md).

## Repo layout

| Path | What it is |
| --- | --- |
| `manifest.yml` | The Forge app: the `jira:globalPage` and `jira:projectPage` modules, the `main` resource (`static/main/build`, tunnel port 3000), the `resolver` function (`index.handler`) both modules use, scopes, the placeholder `app.id` and the `nodejs24.x` runtime. |
| `src/` | The backend (one Forge function). `userDocuments.ts` is the pure resolver logic (`getUserDocument`, `putUserDocument`), with the store injected and no `@forge/*` imports (ESLint enforces this); `index.ts` wires it to `@forge/kvs` and `@forge/resolver`. Tests in `src/__tests__/`. |
| `static/main/` | The Custom UI: Vite + React 18 + Atlaskit, its own npm project. `build/` is the production build the manifest serves. |
| `static/main/src/jira/` | The typed Jira REST client. It takes only `RequestJira` and may import `@forge/bridge` types only (ESLint enforces this). `createJiraApi`: search (JQL forced to `ORDER BY Rank ASC`), statuses, priorities, link types, changelog bulkfetch and agile rank with retries. |
| `static/main/src/ranking/` | The pure ranking engine and move planner: no React, Atlaskit, Forge or Jira imports (ESLint enforces this). Empty for now. |
| `static/main/src/storage/` | `localStorage` caches, presets and settings; `@forge/bridge` types only. Presets and settings live in a per-user document: `createForgeAppStorage` keeps it in Forge KVS through `invoke` (`forgeUserDocuments.ts`, the `getUserDocument`/`putUserDocument` resolver), `createAppStorage` in `localStorage` by default. |
| `static/main/src/ranker/` | The orchestrator: preset → search → rank → preview → apply. Empty for now. |
| `static/main/src/forge/` | The `ForgeClient` seam and `useForgeClient()`: the only place the UI reaches `@forge/bridge`. |
| `static/main/src/forge-offline/` | The generic fake Forge host behind offline mode. **Don't edit it per app**: it never imports app code, so it can be updated or extracted as a whole. It has its own [README](static/main/src/forge-offline/README.md). |
| `static/main/src/offline-fixtures/` | This app's offline configuration: the context (`context.ts`), mock REST routes (`routes.ts`: the stateful mock Jira in `jira/`, see [Offline mock Jira](docs/OFFLINE_MODE.md#offline-mock-jira)) and resolvers (`resolvers.ts`: the real `src/userDocuments.ts` resolvers on the `localStorage` KVS). |
| `e2e/` | Playwright specs and shared fixtures (`fixtures.ts`), run against the offline build. |
| `scripts/` | `install-e2e-browser.sh` (installs the headless Chromium, without root if need be) and `check-docs.mjs` (checks the docs' links and commands). |
| `docs/` | [`OFFLINE_MODE.md`](docs/OFFLINE_MODE.md): how offline mode works, how to add a mock route, how to run and write e2e tests. |
| `.fozzie/` | The quality gate for agents: `test.json` (the full check command) and `setup.sh`. |
| `.github/` | CI (`workflows/node.js.yml`) and Dependabot (`dependabot.yml`). |

## Prerequisites

- **Node.js 24**, the same major as the Forge `nodejs24.x` runtime. `.nvmrc` pins it, so with nvm run `nvm use`.
- **npm 10** or later (it comes with Node 24).
- The **Forge CLI** only when you deploy (see [Make it yours](#make-it-yours-deploy-to-your-own-site)). Offline development and all the tests don't need it.

## Quick start (offline)

The repo has two npm projects, each with its own lockfile: the root (tooling) and `static/main` (the UI). Install both, then start the offline dev server:

```bash
npm ci && npm ci --prefix static/main
npm run dev:offline
```

Open <http://localhost:3000>. You get the You Ranker global page. To see the project page instead, open <http://localhost:3000/?ctx.moduleKey=you-ranker-project-page&ctx.extension.type=jira:projectPage&ctx.extension.project.key=YR&ctx.extension.project.id=10000>.

**Dev toolbar:** the "Offline" button in the bottom-right corner opens a small panel with a light / dark / auto theme switch, a context editor (account id, locale and so on, applied with a reload), "Reset storage", and the most recent bridge calls with their status (failures marked ✕).

**URL knobs** change the fake host's behaviour for one page load:

| Knob | Effect |
| --- | --- |
| `?theme=dark` | Colour mode: `light`, `dark` or `auto`. |
| `?accountId=someone-else` | Another user. |
| `?offlineFail=503:POST /rest/api/3/search/jql` | Answers matching REST calls with an error (`[<status>:][<METHOD> ]<path>`). Repeatable. |
| `?offlineLatency=500` | Delays every REST answer by 500 ms (or set `VITE_OFFLINE_LATENCY_MS`). |
| `?offlineToolbar=0` | Hides the dev toolbar. |

The rest (`?locale=`, `?timezone=`, `?ctx.<path>=`, `?offlineQuiet=1` and the `window.__forgeOffline` test hooks) are in the [harness README](static/main/src/forge-offline/README.md#url-knobs).

To run the built app instead of the dev server (this is what the e2e tests use):

```bash
npm run build:offline --prefix static/main && npm run preview:offline --prefix static/main
```

That serves it on <http://localhost:4173>.

## Testing offline

**Unit tests** (Vitest): the backend (`src/**/*.test.ts`, Node) and the UI (`static/main/src/**/*.test.{ts,tsx}`, jsdom), with coverage thresholds set in `vitest.config.ts`:

```bash
npm test                 # with coverage; fails below the thresholds
npm run test:coverage    # the same, named for what it does
npm run test:watch       # watch mode
```

**End-to-end tests** (Playwright, headless Chromium) drive the real app built in offline mode:

```bash
bash scripts/install-e2e-browser.sh        # once per machine (works without root)
npm run test:e2e                           # builds the offline app, serves it on :4173, runs every spec
npm run test:e2e:ui                        # Playwright's UI mode, for writing and debugging specs
npx playwright test e2e/shell.spec.ts     # one file
```

On a failure, open the report with `npx playwright show-report`, and a failed test's trace with `npx playwright show-trace test-results/<test>/trace.zip`.

**The full gate** is the same command as `.fozzie/test.json` and CI:

```bash
npm run lint && npm run format:check && npm run check:docs && npm run typecheck && npm test && npm run check:bundle && npm run test:e2e
```

- `npm run lint`: ESLint, including the import rules that keep the harness free of app imports, the backend logic (`src/userDocuments.ts`) free of `@forge/*` imports, `ranking/` pure and `jira/` / `storage/` to `@forge/bridge` types only.
- `npm run format:check`: Prettier (`npm run format` fixes it).
- `npm run check:docs`: relative links in the docs resolve, and the npm scripts this README names exist.
- `npm run typecheck`: TypeScript for the UI, the backend (`src/`) with the root tooling config, and `e2e/`.
- `npm run check:bundle`: the production build, then a check that it contains no offline code.

A pre-commit hook (husky + lint-staged, installed by `npm ci`) lints and formats the files you stage. GitHub Actions (`.github/workflows/node.js.yml`) runs the gate on every push and pull request to `main`, with no secrets.

## Make it yours: deploy to your own site

Everything above runs offline. To run the app in a real Jira site, it needs to be registered as **your** Forge app. Each step is a command you can paste.

1. **Fork or clone, and install.**

   ```bash
   git clone <your-fork-url> my-forge-app && cd my-forge-app
   nvm use
   npm ci && npm ci --prefix static/main
   ```

2. **Rename it.** Change:
   - `name` in `package.json` and in `static/main/package.json`, then run `npm install && npm install --prefix static/main` to refresh the lockfiles;
   - in `manifest.yml`, the modules' `title` and `key` (`you-ranker-global-page`, `you-ranker-project-page`);
   - **and keep the offline mirror in step:** `moduleKey` and the end of `localId` in `static/main/src/offline-fixtures/context.ts`. The `moduleKey` is asserted in `static/main/src/offline-fixtures/__tests__/offline-fixtures.test.ts`.

   If you change the "You Ranker" heading, also update `static/main/src/App.tsx`, the `<title>` in `static/main/index.html`, `static/main/src/__tests__/App.test.tsx` and `gotoApp` / `waitForApp` in `e2e/fixtures.ts`.

3. **Install the Forge CLI and log in** with an Atlassian API token (create one at <https://id.atlassian.com/manage-profile/security/api-tokens>):

   ```bash
   npm install -g @forge/cli
   forge login
   ```

4. **Register the app as yours.** This creates a new Forge app and writes its id into `manifest.yml`, replacing the placeholder `app.id`. It may ask you to choose a Developer Space (`forge developer-spaces list`).

   ```bash
   forge register
   git add manifest.yml && git commit -m "Register the app"
   ```

5. **Build the UI** (the manifest serves `static/main/build`):

   ```bash
   npm run build --prefix static/main
   ```

6. **Deploy** (to the development environment by default; see `forge settings list`):

   ```bash
   forge deploy
   ```

7. **Install it on your site:**

   ```bash
   forge install --site <your-site>.atlassian.net --product jira
   ```

   After the first install, `forge deploy` is enough for code changes. If you change scopes or permissions in `manifest.yml`, run `forge install --upgrade` as well. **Existing installs need this once for the user-document resolver**: it added the `storage:app` scope and the `resolver` function, so run `forge deploy` and then `forge install --upgrade` (an admin consents to the new scope).

8. **Open it:** in Jira, **Apps** → **You Ranker**, or **You Ranker** in a project's sidebar.

9. **Develop against the site with live reload** (optional). Run the **online** dev server (port 3000, the manifest's `tunnel.port`) and the tunnel in two terminals:

   ```bash
   npm start --prefix static/main
   ```

   ```bash
   forge tunnel
   ```

   Don't use `dev:offline` here: under the tunnel the app must talk to the real host. In dev mode, Vite's React Refresh preamble is an inline script, which the Custom UI content security policy may block under the tunnel; production builds have no inline scripts.

10. **Read the logs** (the app has no functions yet, so these are mostly install and tunnel events):

    ```bash
    forge logs --since 15m
    ```

> **Not covered by CI.** CI and the gate have no Forge credentials, so steps 3 to 10 aren't checked automatically. Do at least one real-site check (deploy, install, open both pages) before you release.

## Extending it

### Add a mocked REST route

When the UI calls a new Jira endpoint, add a route to `static/main/src/offline-fixtures/routes.ts`, or the offline router answers 404 and warns `[forge-offline] No mock for ...` (which fails the e2e tests):

```ts
{
  method: "GET",
  path: "/rest/api/3/serverInfo",
  handler: () => ({ baseUrl: "https://offline.atlassian.net", deploymentType: "Cloud" }),
},
```

If the endpoint needs a new scope, add it to `permissions.scopes` in `manifest.yml` **and** in `static/main/src/offline-fixtures/context.ts`. Path parameters, errors, pagination and the failure knobs are in [How to add a mock route](docs/OFFLINE_MODE.md#how-to-add-a-mock-route).

### Add an e2e spec

Create `e2e/<feature>.spec.ts`, import `test` and `expect` from `./fixtures` (not from `@playwright/test`, so unexpected console errors fail the test), and start with `gotoApp(page)`:

```ts
import { expect, gotoApp, test } from "./fixtures";

test("shows the empty state", async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByText("Pick a preset and press Run")).toBeVisible();
});
```

The helpers, error handling and isolation rules are in [Running and writing e2e tests](docs/OFFLINE_MODE.md#running-and-writing-e2e-tests).

### Emulate the project page

The offline context is the global page's (`static/main/src/offline-fixtures/context.ts`). Override it with `?ctx.` knobs to get the project page: `?ctx.moduleKey=you-ranker-project-page&ctx.extension.type=jira:projectPage&ctx.extension.project.key=YR&ctx.extension.project.id=10000` (see `e2e/shell.spec.ts`).

## Limitations

- **Not every bridge op is faked.** Most are, some are stubs that resolve a fixed default (Rovo, feature flags, realtime, Teamwork Graph, ...), and a few reject offline as unsupported (panels, `requestRemote`, object store, `permissions.egress`). See the harness's [Supported ops](static/main/src/forge-offline/README.md#supported-ops) table.
- **The offline context is canned.** It's a hand-written `FullContext` for the module (`offline-fixtures/context.ts`), not what a real site sends; licence, installation and site details are made up.
- **Mock routes are only as right as you write them.** Copy real responses where you can.
- **Offline isn't a substitute for a real site.** The Custom UI content security policy, scopes and permissions, Forge storage limits and the real Jira data are only exercised when deployed. Do one real-site check before each release.

## Further reading

- [docs/OFFLINE_MODE.md](docs/OFFLINE_MODE.md): how offline mode works, adding mock routes, running and writing e2e tests.
- [static/main/src/forge-offline/README.md](static/main/src/forge-offline/README.md): the harness API, knobs, test hooks and supported ops.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to make and check a change.
- [Forge documentation](https://developer.atlassian.com/platform/forge/) and the [Forge CLI reference](https://developer.atlassian.com/platform/forge/cli-reference/).

## Licence

MIT. See [LICENSE](LICENSE).
