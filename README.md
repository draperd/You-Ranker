# forge-app-scaffold

A starting point for [Atlassian Forge](https://developer.atlassian.com/platform/forge/) **Custom UI** apps that **run and are tested offline out of the box**: no Atlassian site, no `forge login`, no credentials.

Why that matters:

- **A fast inner loop.** `npm run dev:offline` runs the real app, with the real `@forge/bridge`, in a plain browser with hot reload. You don't deploy, install or tunnel to see a change.
- **Regression tests without secrets.** Unit tests (Vitest) and end-to-end tests (Playwright, against the offline build) run anywhere, including CI, because nothing talks to a real Atlassian site.

Fork it, rename it, register it as your own Forge app, and replace the example with your app.

## Contents

- [The example app](#the-example-app)
- [How it works](#how-it-works)
- [Repo layout](#repo-layout)
- [Prerequisites](#prerequisites)
- [Quick start (offline)](#quick-start-offline)
- [Testing offline](#testing-offline)
- [Make it yours: deploy to your own site](#make-it-yours-deploy-to-your-own-site)
- [Building your own app from it](#building-your-own-app-from-it)
- [Limitations](#limitations)
- [Further reading](#further-reading)
- [Licence](#licence)

## The example app

A **To Do list on a Jira global page** (`manifest.yml`: module `jira:globalPage`, key `todo-global-page`, title "To Do"). You can add, edit, complete and delete to dos, filter them (all, active, completed) and clear the completed ones.

- **Storage:** deployed, the list is kept in Forge storage (`@forge/kvs`). Offline, it's kept in the browser's `localStorage` under `forge-offline:kvs:`, by a fake of `@forge/kvs` that runs the same backend code. Either way there's **one list per user**, under the key `todos:<accountId>`, with the `accountId` taken from the resolver's context.
- **Backend:** five resolver functions (`getTodos`, `addTodo`, `updateTodo`, `deleteTodo`, `clearCompleted`) in `src/todos.ts`, called from the UI with `invoke`.
- **Jira REST:** the "Hello, &lt;name&gt;" greeting (`static/main/src/components/Greeting.tsx`) calls `requestJira('/rest/api/3/myself')`. It's the example of a REST call that offline mode answers from a mock route ("Offline Olive").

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
   ├── online:  the Atlassian host (Jira) ──► Jira REST, your Forge functions, Forge storage
   │
   └── offline: the forge-offline fake host (static/main/src/forge-offline/)
                 ├── requestJira ──► REST router ──► mock routes (offline-fixtures/routes.ts)
                 ├── invoke ──────► the real src/todos.ts resolvers ──► localStorage KVS
                 └── getContext, theme, modals, flags, events, dev toolbar
```

- `static/main/src/index.tsx` installs the fake host **only** when the app is built or served with `--mode offline`, before the bridge is first loaded. In a production build that branch is removed, and `npm run check:bundle` proves that no offline code or fixture data ships.
- Because the real bridge runs in both modes, offline mode behaves like Jira: real `Response` objects, real `Modal` validation, the real error when a top-level page calls `view.close()`.

The design, the guardrails and the how-tos are in [docs/OFFLINE_MODE.md](docs/OFFLINE_MODE.md).

## Repo layout

| Path | What it is |
| --- | --- |
| `manifest.yml` | The Forge app: the `jira:globalPage` module, the `resolver` function, the `main` resource (`static/main/build`, tunnel port 3000), scopes, the placeholder `app.id` and the `nodejs24.x` runtime. |
| `src/` | The backend (Forge functions). `todos.ts` is the pure resolver logic, with the store injected and no `@forge/*` imports; `index.ts` wires it to `@forge/kvs` and `@forge/resolver`. Tests in `src/__tests__/`. |
| `static/main/` | The Custom UI: Vite + React 18 + Atlaskit, its own npm project. `build/` is the production build the manifest serves. |
| `static/main/src/forge/` | The `ForgeClient` seam and `useForgeClient()`: the only place the UI reaches `@forge/bridge`. |
| `static/main/src/forge-offline/` | The generic fake Forge host behind offline mode. **Don't edit it per app**: it never imports app code, so it can be updated or extracted as a whole. It has its own [README](static/main/src/forge-offline/README.md). |
| `static/main/src/offline-fixtures/` | This app's offline configuration: the context (`context.ts`), mock REST routes (`routes.ts`) and resolvers (`resolvers.ts`). |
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

The repo has two npm projects, each with its own lockfile: the root (backend and tooling) and `static/main` (the UI). Install both, then start the offline dev server:

```bash
npm ci && npm ci --prefix static/main
npm run dev:offline
```

Open <http://localhost:3000>. You get the To Do page with "Hello, Offline Olive", and your to dos persist across reloads (in `localStorage`). The dev server hot-reloads both the UI and the backend code in `src/todos.ts`.

**Dev toolbar:** the "Offline" button in the bottom-right corner opens a small panel with a light / dark / auto theme switch, a context editor (account id, locale and so on, applied with a reload), "Reset storage", and the most recent bridge calls with their status (failures marked ✕).

**URL knobs** change the fake host's behaviour for one page load:

| Knob | Effect |
| --- | --- |
| `?theme=dark` | Colour mode: `light`, `dark` or `auto`. |
| `?accountId=someone-else` | Another user. Each user has their own list, so this shows an empty one. |
| `?offlineFailInvoke=addTodo` | Makes `invoke("addTodo")` reject, to see the app's error handling. Repeatable. |
| `?offlineFail=500:GET /rest/api/3/myself` | Answers matching REST calls with an error (`[<status>:][<METHOD> ]<path>`). Repeatable. |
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
npm test                 # both projects, with coverage; fails below the thresholds
npm run test:coverage    # the same, named for what it does
npm run test:watch       # watch mode
```

**End-to-end tests** (Playwright, headless Chromium) drive the real app built in offline mode:

```bash
bash scripts/install-e2e-browser.sh        # once per machine (works without root)
npm run test:e2e                           # builds the offline app, serves it on :4173, runs every spec
npm run test:e2e:ui                        # Playwright's UI mode, for writing and debugging specs
npx playwright test e2e/todo-crud.spec.ts  # one file
```

On a failure, open the report with `npx playwright show-report`, and a failed test's trace with `npx playwright show-trace test-results/<test>/trace.zip`.

**The full gate** is the same command as `.fozzie/test.json` and CI:

```bash
npm run lint && npm run format:check && npm run check:docs && npm run typecheck && npm test && npm run check:bundle && npm run test:e2e
```

- `npm run lint`: ESLint, including the import rules that keep the harness and the backend logic free of app and Forge imports.
- `npm run format:check`: Prettier (`npm run format` fixes it).
- `npm run check:docs`: relative links in the docs resolve, and the npm scripts this README names exist.
- `npm run typecheck`: TypeScript for the UI, the backend and `e2e/`.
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
   - in `manifest.yml`, the module's `title` and `key` (`todo-global-page`);
   - **and keep the offline mirror in step:** `moduleKey` and the end of `localId` in `static/main/src/offline-fixtures/context.ts`. The `moduleKey` is asserted in `static/main/src/offline-fixtures/__tests__/offline-fixtures.test.ts`.

   If you change the "To Do" heading, also update `static/main/src/App.tsx`, the `<title>` in `static/main/index.html`, `static/main/src/__tests__/App.test.tsx` and `gotoApp` / `waitForApp` in `e2e/fixtures.ts`.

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

   After the first install, `forge deploy` is enough for code changes. If you change scopes or permissions in `manifest.yml`, run `forge install --upgrade` as well.

8. **Open it:** in Jira, **Apps** → **To Do** (or your new title).

9. **Develop against the site with live reload** (optional). Run the **online** dev server (port 3000, the manifest's `tunnel.port`) and the tunnel in two terminals:

   ```bash
   npm start --prefix static/main
   ```

   ```bash
   forge tunnel
   ```

   Don't use `dev:offline` here: under the tunnel the app must talk to the real host. In dev mode, Vite's React Refresh preamble is an inline script, which the Custom UI content security policy may block under the tunnel; production builds have no inline scripts. `forge tunnel --local-storage` routes Forge storage to a local Docker-backed store instead of the site's (it needs Docker).

10. **Read the logs** of your functions:

    ```bash
    forge logs --since 15m
    ```

> **Not covered by CI.** CI and the gate have no Forge credentials, so steps 3 to 10 aren't checked automatically. Do at least one real-site check (deploy, install, add a to do, reload) before you release.

## Building your own app from it

### Add a resolver

1. Write it as a pure function in `createTodoResolvers` in `src/todos.ts`, or in a new module that takes its `KeyValueStore` by injection the same way. Don't import `@forge/*` there (ESLint enforces this for `todos.ts`): offline mode bundles that code into the browser.
2. Register it for production with `.define("myResolver", myResolver)` in `src/index.ts`.
3. Test it in `src/__tests__/`, against an in-memory store.
4. Offline needs nothing more: `static/main/src/offline-fixtures/resolvers.ts` registers every function `createTodoResolvers` returns. A resolver in a new module needs adding there too.
5. Call it from the UI with `useForgeClient().invoke("myResolver", payload)`.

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
import { addTodo, expect, gotoApp, test, todoItems } from "./fixtures";

test("adds a to do", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "Write the release notes");
  await expect(todoItems(page)).toHaveCount(1);
});
```

The helpers, error handling and isolation rules are in [Running and writing e2e tests](docs/OFFLINE_MODE.md#running-and-writing-e2e-tests).

### Switch the module type

To make it, say, a `jira:projectPage`, `jira:issuePanel` or `confluence:globalPage`:

1. Change the module in `manifest.yml` (check the module's name and required fields in the [Forge module reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/)).
2. Change `extension` in `static/main/src/offline-fixtures/context.ts` to what that module's context has, e.g. `{ type: "jira:projectPage", project: { id: "10000", key: "TODO", type: "software" } }`, and update `moduleKey` and `localId` (and the test that asserts them).
3. Install with the matching product, e.g. `forge install --site <your-site>.atlassian.net --product confluence`.

### Strip out the To Do example

The example is:

- `src/todos.ts`, `src/__tests__/todos.test.ts` and the `.define(...)` calls in `src/index.ts`;
- `static/main/src/App.tsx`, `static/main/src/components/*`, and their tests (`static/main/src/__tests__/App.test.tsx`, `static/main/src/components/__tests__/`);
- the routes in `static/main/src/offline-fixtures/routes.ts` and the `createTodoResolvers` import in `offline-fixtures/resolvers.ts` (and the tests in `offline-fixtures/__tests__/`);
- every `e2e/*.spec.ts` (keep `e2e/fixtures.ts`, but update `gotoApp` / `waitForApp` for your heading);
- the app-specific markers in `static/main/scripts/check-bundle.mjs` ("Offline Olive", "Invalid todo title"): replace them with strings only your offline fixtures and backend contain;
- the coverage thresholds in `vitest.config.ts`, which were measured for the example.

Keep the harness (`static/main/src/forge-offline/`), the seam (`static/main/src/forge/`), `static/main/src/index.tsx`, `RenderView.tsx`, the offline-fixtures structure (`index.ts`, `context.ts`) and the configs (Vite, Vitest, Playwright, ESLint, Prettier, TypeScript, CI, `.fozzie/`).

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
