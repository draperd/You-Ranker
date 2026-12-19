# Offline mode

Offline mode runs this Forge Custom UI app in a plain browser, with no Atlassian site, no `forge login` and no credentials. A fake Forge host answers the app's bridge calls: Jira REST calls from mock routes, `invoke` from the app's offline resolvers (You Ranker's one backend, the `src/userDocuments.ts` resolvers, runs in the browser on a `localStorage` fake of Forge KVS). The unit and Playwright tests use the same harness, so they run anywhere, CI included.

This document explains how it works and why it's built that way, then has two how-tos: [How to add a mock route](#how-to-add-a-mock-route) and [Running and writing e2e tests](#running-and-writing-e2e-tests). The harness's API reference is its own [README](../static/main/src/forge-offline/README.md). The harness was first built for the Sprint Capacity Analysis app and copied here unchanged.

Section numbers are cited from source comments (e.g. "docs/OFFLINE_MODE.md §3.2"), so keep them stable when you edit this file.

## Contents

- [1. Overview](#1-overview)
- [2. Bridge coverage](#2-bridge-coverage)
- [3. Design](#3-design)
- [How to add a mock route](#how-to-add-a-mock-route)
- [Offline mock Jira](#offline-mock-jira)
- [Running and writing e2e tests](#running-and-writing-e2e-tests)
- [Backlog and sprint actions (Y08)](#backlog-and-sprint-actions-y08)

---

## 1. Overview

### 1.1 What it is

Three pieces under `static/main/src/`:

- `forge/`: the `ForgeClient` seam. The app reaches Forge only through `useForgeClient()`, which is the real `@forge/bridge` in both modes (§3.4).
- `forge-offline/`: the generic fake Forge host. It knows nothing about this app (§3.3).
- `offline-fixtures/`: this app's offline configuration: the context `view.getContext()` returns, the mock REST routes and the resolvers.

`src/index.tsx` installs the fake host only in offline mode, before the bridge is first loaded (§3.5). Everything else in the app is the same code that runs in Jira.

### 1.2 Starting it

```bash
npm ci && npm ci --prefix static/main
npm run dev:offline        # Vite dev server with --mode offline, on http://localhost:3000
```

Or the built app, as the e2e tests use it:

```bash
npm run build:offline --prefix static/main && npm run preview:offline --prefix static/main   # http://localhost:4173
```

`--mode offline` loads `static/main/.env.offline`. The URL knobs (`?theme=`, `?accountId=`, `?offlineFailInvoke=` …) are listed in [Knobs](#knobs) and in the harness README.

---

## 2. Bridge coverage

### 2.1 The host protocol

Every `@forge/bridge` export ends up calling `globalThis.__bridge.callBridge(op, payload)`, an op name plus a payload, and the host's answer is the result. `requestJira` (and `requestConfluence` / `requestBitbucket`) becomes the `fetchProduct` op with `{ product, restPath, fetchRequestInit, ... }`, answered with `{ status, statusText, headers, body }`, from which the bridge builds a real `Response`. `invoke(functionKey, payload)` becomes the `invoke` op with `{ functionKey, payload, metadata }`, answered with the resolver's result. The other ops cover the context (`getContext`), theming, `view.*`, modals, flags, events, the router and platform features. This protocol is private and undocumented, which is why §3.2's guardrails exist.

### 2.2 What's supported and what's stubbed

- **Faked fully:** `fetchProduct` (the REST router, §3.6), `invoke` (the app's resolvers, §3.10), `getContext` and theming (§3.7), `view.close/submit/onClose/refresh/createHistory/changeWindowTitle/emitReadyEvent`, modals (§3.8), flags, events and `router.*` (§3.9).
- **Stubbed** (resolve a fixed or configurable default, and log once): Rovo, cookie consent, feature flags, custom metrics, realtime, Teamwork Graph, user recommendations, `getFrameId`, `getFrameDispatch`, `view.open`.
- **Unsupported** (reject with `[forge-offline] Unsupported bridge op "<op>"`): panels (the bridge itself marks them "not yet available"), `requestRemote` (`fetchRemote`), the object store and `permissions.*`.
- **Not yet:** `invoke` with a third `metadata` argument returns the plain result, not `{ body, metadata }`.

The op-by-op behaviour is the [Supported ops](../static/main/src/forge-offline/README.md#supported-ops) table in the harness README. The protocol was verified against the `@forge/bridge` version that README names.

---

## 3. Design

### 3.1 Why a harness

There's no official or community emulator for the Forge host. `forge tunnel` serves the UI from a local dev server, but only for an app that's deployed and installed on a real site, so it needs credentials. Mocking `@forge/bridge` module by module in unit tests is possible, but it doesn't let you run the app, and it drifts from the real bridge. So this repo carries its own fake host, small enough to read, generic enough to reuse.

### 3.2 Key decision: fake the host, not the API

| | **A. Re-implement the public API** (a hand-written `@forge/bridge` lookalike) | **B. Fake the host: install `globalThis.__bridge.callBridge` and run the real `@forge/bridge`** (chosen) |
|---|---|---|
| Coverage | Only what's hand-written; every new bridge export is a gap. | Every export works as soon as its op has a handler. Unknown ops fail loudly with the op name. |
| Fidelity | Our `Response`, `Modal` and validation drift from the real ones. | The real bridge builds the `Response`, validates `Modal` sizes, normalises `locale` … |
| App code | The app must import the lookalike, never `@forge/bridge`. | The app uses the real bridge (through `ForgeClient`), so the same code runs online and offline. |
| Risk | Low coupling to bridge internals. | Relies on a **private** protocol (§2.1) that can change between bridge versions. |

**B, with guardrails:**

1. **Contract tests** (`forge-offline/__tests__/contract.test.ts`, Vitest + jsdom) import the *real* `@forge/bridge` against the fake host and check each supported export end to end, e.g. `requestJira` → router → `Response.status`, `new Modal().open()` → `openModal`, `view.close(x)` → the opener's `onClose(x)`. A bridge upgrade (Dependabot groups the `@forge/*` updates) that changes the protocol fails these tests instead of surprising someone at runtime.
2. `@forge/bridge` is kept within one major version (`^7`), and `forge-offline/README.md` records the version the protocol was verified against.
3. **Escape hatch:** the `ForgeClient` seam (§3.4) means an export whose protocol turns out impractical to fake can get an API-level fake without touching app code.

### 3.3 Directory layout

```
static/main/src/
  index.tsx                   # boot: installs the offline host in offline mode only (§3.5)
  forge/                      # the app's seam onto Forge (§3.4)
    ForgeClient.ts            # the interface, typed from @forge/bridge's public types
    onlineClient.ts           # createOnlineClient(): the real bridge, via a dynamic import
    ForgeClientProvider.tsx   # React context + useForgeClient()
    index.ts
  forge-offline/              # the generic fake host; NO imports from app code
    index.ts                  # public API: createOfflineHost, installOfflineHost, readOfflineKnobs, ...
    host.ts                   # createOfflineHost(config): callBridge(op, payload) dispatch; installOfflineHost
    types.ts                  # OfflineAppConfig, OfflineRoute, OfflineRequest, ...
    router.ts  pagination.ts  # REST router for fetchProduct, Jira-style paging (§3.6)
    context.ts  theme.ts      # getContext with URL overrides; colour mode (§3.7)
    modal.ts  frame.ts  overlay.ts   # in-page modals as iframes (§3.8)
    flags.ts  events.ts  navigation.ts  view.ts  stubs.ts   # §3.9
    knobs.ts                  # latency and failure injection
    oplog.ts  toolbar.ts      # recent-ops log, dev toolbar (§3.11)
    env.ts  log.ts            # injectable browser environment; [forge-offline] logger
    resolvers/                # invoke emulation + @forge/kvs fakes (§3.10)
      index.ts  invoke.ts  kvs.ts
    __tests__/                # unit and contract tests
    README.md
  offline-fixtures/           # this app's offline configuration
    index.ts                  # { context, routes, resolvers } satisfies OfflineAppConfig
    context.ts                # the FullContext getContext returns
    routes.ts                 # mock Jira REST routes: createMockJiraRoutes()
    jira/                     # the stateful mock Jira ("Offline mock Jira")
      dataset.ts  state.ts  jql.ts  routes.ts
    resolvers.ts              # offline resolvers: the real src/userDocuments.ts on createLocalStorageKvs()
    __tests__/
```

The app's own code sits alongside the harness directories above, and is not part of it: `components/` (the UI), `ranking/` (the pure ordering engine), `ranker/` (the run pipeline, warnings and settings), `jira/` (REST calls and the JQL it builds), `storage/` (settings, presets and caches), `test-support/` and `__tests__/`.

Import rules, enforced by ESLint (`eslint.config.mjs`):

- `forge-offline/**` may import only `@forge/bridge` *types*, `@atlaskit/tokens/set-global-theme`, `history` and its own files. That keeps it extractable into its own package, and it's why you shouldn't edit it per app.
- `offline-fixtures/**` may import `forge-offline` and app types, but no React components.
- The rest of the app must not import `@forge/bridge`: it goes through `forge/` (`useForgeClient()`, or a `ForgeClient` parameter in non-React code).
- `ranking/**` is the pure ranking engine: no `react`, `react-dom`, `@atlaskit/*` or `@forge/*` imports, and nothing from `forge/`, `forge-offline/` or `jira/`.
- `jira/**` and `storage/**` may import `@forge/bridge` *types* only; they take `RequestJira` (or a `ForgeClient`) as a parameter.

### 3.4 `ForgeClient`

`static/main/src/forge/ForgeClient.ts` declares everything the app may ask of Forge: `requestJira`, `invoke`, a subset of `view`, `createModal` (a factory instead of `new Modal`), `showFlag`, `events` and `router`, each typed from the bridge's public exports, so upgrades flow through. It imports only types: importing a bridge *value* outside a Forge host (or before the offline host is installed) throws at module evaluation, because the bridge looks up `callBridge` as it loads. The one value import is in `onlineClient.ts`, behind a dynamic `import("@forge/bridge")`.

React code gets the client from `useForgeClient()`. Unit tests pass a hand-written fake (`static/main/src/test-support/fakeForgeClient.ts`) to `ForgeClientProvider`, so they need neither a host nor the harness.

### 3.5 Bootstrap and keeping mocks out of production

`static/main/src/index.tsx`:

1. If `import.meta.env.MODE === "offline"`, dynamically import `./forge-offline` and `./offline-fixtures`, read the URL knobs and `installOfflineHost(createOfflineHost({ ...app, knobs }))`.
2. Then `createOnlineClient()` (the dynamic bridge import) and render.

In `vite build` the mode check is the literal `false`, so the whole branch, the harness and the fixtures are dropped. `npm run check:bundle` builds for production and greps `static/main/build/` for markers only offline code contains (the harness's messages, the KVS namespace, the offline context's `siteUrl` host and `accountId`, and the backend's `Invalid user document` error, which only the offline build bundles); it's part of the gate and CI. The offline build goes to its own `build-offline/` directory, so the two never mix.

One build setting matters in both modes: `legacy.inconsistentCjsInterop` in `static/main/vite.config.ts`. Vite 8 (rolldown) otherwise turns a default import of a CommonJS module that sets `exports.default` + `__esModule` into the module object instead of the component. `@atlaskit/icon` ships its `core/*` icons only as CommonJS, so without the setting React throws error #130 and the page renders blank, in production too. The e2e tests catch this; jsdom unit tests don't.

### 3.6 REST router

`forge-offline/router.ts` answers the `fetchProduct` op from the app's route table (`offline-fixtures/routes.ts`):

- A route is `{ product?: "jira", method?: "GET", path, handler }`. Paths match segment by segment, `:name` captures a segment, and the first match wins.
- The handler gets `{ method, path, params, query, rawQuery, body, headers, context }` and returns plain data (200 JSON), `offlineResponse({ status, body?, headers? })`, or throws `offlineError(status, body?)`.
- The answer goes back to the bridge as `{ status, statusText, headers, body }`, and the real bridge turns it into a real `Response`.
- `pageAgile` / `pageSearch` (`pagination.ts`) page a list the way Jira does.
- An unmatched request gets a Jira-style 404 and one `console.warn` ("[forge-offline] No mock for …").
- Latency and failures come from the knobs (`knobs.ts`), read on every call.

The details are in [How to add a mock route](#how-to-add-a-mock-route).

### 3.7 Context and theme

`offline-fixtures/context.ts` is a complete `FullContext` for the manifest's `jira:globalPage` module: `accountId` `offline-user-1`, `moduleKey` `you-ranker-global-page`, a `localId` ending in the module key, a fake `cloudId` and `siteUrl`, `locale`, `timezone`, `environmentType: "DEVELOPMENT"`, `extension: { type: "jira:globalPage" }` and `permissions.scopes` mirroring `manifest.yml`. Keep it in step with the manifest when you rename the module or change scopes.

`forge-offline/context.ts` builds each `getContext` answer (and each resolver's context) from a copy of it, with URL overrides: `?ctx.<dot.path>=<value>`, `?accountId=`, `?locale=`, `?timezone=`. A different `?accountId=` is a different user.

**Emulating the project page.** The fixture is the global page's context; the URL knobs turn it into the `jira:projectPage` module's, project included (the override creates the missing `extension.project` object):

```
?ctx.moduleKey=you-ranker-project-page&ctx.extension.type=jira:projectPage&ctx.extension.project.key=YR&ctx.extension.project.id=10000
```

The page then shows "Project YR" instead of "All projects" (`e2e/shell.spec.ts`).

`forge-offline/theme.ts`: `enableTheming` calls `setGlobalTheme({ colorMode })` with `light`, `dark` or `auto` from `?theme=`, then sessionStorage, then `config.colorMode`, then light, and mirrors it into `context.theme`. `setTheme()` (the toolbar's switch, or `window.__forgeOffline.setTheme`) re-themes the page and any open modal without a reload.

### 3.8 Modals

As in production, a modal is a separate iframe of the same app. `forge-offline/modal.ts` handles `openModal` in the top frame: it renders an overlay (backdrop, a `role="dialog"` box sized from `size`, an optional title bar; Escape and backdrop click per `closeOnEscape` / `closeOnOverlayClick`) containing an iframe of the current URL plus `forgeOfflineFrame=modal&forgeOfflineModalId=<id>`. In that iframe, `forge-offline/frame.ts` installs a proxy host that forwards every op to the parent's host, so `getContext` gets `extension.modal`, events share one bus, and `view.close(payload)` / `view.submit(payload)` run the modal's `onClose` hooks, remove the overlay and call the opener's `onClose(payload)`. In the top frame `close` resolves `false`, so the bridge throws "not closable" like production. `overlay.ts` is the shared overlay root that modals, flags and the toolbar render into. Tests: `forge-offline/__tests__/modal.test.ts`.

You Ranker does open modals: the `jira:backlogAction` and `jira:sprintAction` entry points open the app itself in a modal, so the harness's modal frame is the real path those two modules take (see "Backlog and sprint actions (Y08)" below). Offline you normally get the app as the top frame instead, with the toolbar and a Close button that can't close; the dev-only `window.__youRankerOffline.openSelfModal()` boot hook opens the current URL in a modal frame so that path can be exercised without visiting a backlog.

### 3.9 Flags, events, router and the rest

- **Flags** (`flags.ts`): `showFlag` renders a toast in a bottom-left stack (from modal frames too) with the type's colours, actions, Dismiss and auto-dismiss; a flag with the same `id` replaces the old one; `flag.close()` removes it. Every flag is recorded on `window.__forgeOffline.flags`.
- **Events** (`events.ts`): one in-memory bus per host, with public events in their own namespace; modal frames share the parent's bus.
- **Router** (`navigation.ts`, the bridge's `router.*`; `router.ts` is the REST router): `navigate` / `open` are recorded on `window.__forgeOffline.navigations`, absolute URLs open, and the rest show a "would navigate to …" toast; `getUrl` builds a URL from `siteUrl`; `reload` reloads.
- **View** (`view.ts`): `createHistory` is a memory history synced to `location.hash`; `refresh` reloads; `changeWindowTitle` sets `document.title`; `emitReadyEvent` sets `window.__forgeOffline.ready`.
- **Stubs** (`stubs.ts`): the platform features listed in §2.2 resolve defaults (some configurable through `config.stubs`) and log once. Anything else rejects as unsupported.

### 3.10 Resolvers and the KVS fake

You Ranker's only backend is one resolver: `getUserDocument` and `putUserDocument` (`src/userDocuments.ts`), which keep each user's presets and settings document in Forge KVS. Every Jira call still goes through `requestJira` from the browser. `src/userDocuments.ts` has no `@forge/*` imports (ESLint enforces this) and takes its store as a parameter, so `offline-fixtures/resolvers.ts` imports it through the `@backend` alias (`static/main/vite.config.ts`, `static/main/tsconfig.json`) and runs the **real** functions over `createLocalStorageKvs()`, a `localStorage` store under `forge-offline:kvs:`. A user's document is at `forge-offline:kvs:you-ranker:v1:user:<accountId>`, so `?accountId=` gives each offline user their own.

`forge-offline/resolvers/invoke.ts` mirrors `@forge/resolver`: the handler gets `{ payload: payload || {}, context }` with the payload JSON-copied and the context built from `config.context` plus `accountId`, `installContext`, `license`, `jobId` and `installation`; results are JSON round-tripped; an unknown function key rejects with `Resolver has no definition for '<key>'.`. `?offlineFailInvoke=<key>` and `setInvokeFailures([...])` make a key reject before the resolver runs.

Any other function key rejects with that "no definition" error, as it would in a real Jira. `resetOfflineStorage()` (the toolbar's "Reset storage", or `window.__forgeOffline.resetOfflineStorage()`) clears the namespace.

### 3.11 Dev toolbar and test hooks

`toolbar.ts` mounts a small panel in the bottom-right corner of the top frame (not in modal frames, not with `?offlineToolbar=0`), collapsed to an "Offline" button. Expanded, it has the theme switch, a context editor (project id, locale, account id, applied as URL overrides with a reload), "Reset storage", and the last 50 bridge ops, newest first, with failures marked ✕.

The host records every op once it settles (`oplog.ts`, from `host.ts`): op name, a summary such as `POST /rest/api/3/search/jql` or the `invoke` function key, `ok`, the status and any error. `window.__forgeOffline` exposes `ready`, `ops`, `flags`, `modals`, `navigations`, `metrics`, `setTheme` / `getTheme`, `setFailures`, `setInvokeFailures`, `clearFailures`, `reset` and `resetOfflineStorage`; the harness README describes each. Playwright uses them through the helpers in `e2e/fixtures.ts`. Tests: `forge-offline/__tests__/flags.test.ts`, `toolbar.test.ts`.

### 3.12 Playwright strategy

- `@playwright/test` at the repo root: `playwright.config.ts`, specs in `e2e/`, Chromium only, trace `retain-on-failure`, an HTML report that doesn't open itself, and on CI one retry and `forbidOnly`.
- **Server:** the `webServer` runs `npm run build:offline --prefix static/main && npm run preview:offline --prefix static/main`, a production-like offline build served on port 4173. It has its own port because 3000 is the dev and `forge tunnel` port, and locally Playwright reuses a server already on 4173.
- **Isolation:** every test gets a fresh browser context, so the offline KVS and the theme start empty. Storage is never cleared in `page.addInitScript`, which would run on every navigation and wipe state a test keeps across a reload.
- **Readiness:** the app doesn't call `view.emitReadyEvent()`, so tests wait for the app's readiness anchor `data-testid="you-ranker-app"` (on the page's outermost `Box`, in `static/main/src/App.tsx`). A heading is not a readiness signal: a Forge page's title is supplied by the module in `manifest.yml` (`You Ranker` for the pages, `Re-rank with You Ranker` for the actions), so the app renders no title of its own.
- **Errors fail tests:** an auto fixture fails a test on any `pageerror`, `console.error` or `[forge-offline] No mock` warning.
- **Browser install:** `scripts/install-e2e-browser.sh` installs Playwright's Chromium, and without root also its system libraries and fonts into `~/.cache/forge-offline-e2e` (`FORGE_OFFLINE_E2E_DIR` overrides it), which `playwright.config.ts` picks up.
- **Doc screenshots:** `e2e/screenshots.spec.ts` writes the images in `docs/images/` at 1280×900. `playwright.config.ts` ignores that one file unless `SCREENSHOTS` is set, and `npm run screenshots` (with `SCREENSHOTS=1`) is the only thing that sets it — so the screenshot spec never runs in `npm run test:e2e` or the gate, and the images are regenerated deliberately and reviewed by eye.

How to run and write the tests is in [Running and writing e2e tests](#running-and-writing-e2e-tests).

### 3.13 Guardrails

- ESLint import boundaries (§3.3).
- Contract tests of the real bridge against the fake host (§3.2).
- `npm run check:bundle`: no offline code in the production build (§3.5).
- Playwright failing on console errors and unmocked routes (§3.12).
- The "verified against `@forge/bridge` x.y.z" line in `forge-offline/README.md`.
- All of these run in the gate (`.fozzie/test.json`) and in CI.

---

## How to add a mock route

Offline mode answers `requestJira` (and `requestConfluence` / `requestBitbucket`) from a route table: the app's is `static/main/src/offline-fixtures/routes.ts`, served by the generic router in `static/main/src/forge-offline/router.ts` (§3.6). The real `@forge/bridge` turns the router's answer into a real `Response`.

If the app calls an endpoint no route matches, you'll see `[forge-offline] No mock for GET /rest/...` in the console, and the e2e tests fail. That's the cue to add a route.

### Route shape

```ts
type OfflineRoute = {
  product?: "jira" | "confluence" | "bitbucket"; // default "jira"
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; // default "GET"
  path: string; // e.g. "/rest/api/3/user" or "/rest/api/3/issue/:issueIdOrKey"
  handler: (req: OfflineRequest) => unknown | Promise<unknown>;
};
```

- `path` is matched **segment by segment** against the request's pathname (the query is ignored). A literal segment must be equal; `:name` captures one segment, URI-decoded. The segment counts must be equal, so `/rest/api/3/user` doesn't match `/rest/api/3/user/search`.
- **First match wins**, so put a literal route (`/rest/api/3/field/search`) before a pattern that would also match it (`/rest/api/3/field/:fieldId`).
- A path that matches with the wrong method or product is **no match**.

### Handler input

`OfflineRequest` is `{ method, path, params, query, rawQuery, body, headers, context }`:

- `params`: the `:name` captures, e.g. `params.issueIdOrKey === "YR-1"` (always strings).
- `query`: a `URLSearchParams`; use `query.getAll("accountId")` for repeated keys.
- `rawQuery`: the decoded query string without `?`, for an app that sends a malformed query.
- `body`: parsed JSON when the content-type contains `json` (malformed JSON answers 400), otherwise the raw string; `null` when there's none.
- `headers`: lower-cased names. `context`: the host config's `context` (`offline-fixtures/context.ts`).

### Answering

- **Plain data** → 200 with a JSON body and `content-type: application/json`.
- **`offlineResponse({ status, body?, headers? })`** → that status and those headers. 204/205/304 (or an `undefined` body) send no body. It's a branded object, so plain data with a `status` key is still plain data.
- **`throw offlineError(status, body?)`** → an error response. The body defaults to Jira's `{ errorMessages: ["Not Found"], errors: {} }`; a string becomes the message.
- Any other thrown error → 500 `{ errorMessages: [String(err)], errors: {} }`, logged with `console.error` (which fails an e2e test).

`offlineResponse` and `offlineError` are exported from `../forge-offline`.

### Pagination: match Jira

`pageAgile(items, query, { defaultMaxResults, maxResultsCap })` → `{ maxResults, startAt, total, isLast, values }`, and `pageSearch(...)` → `{ startAt, maxResults, total, issues }` (search endpoints use `issues`, not `values`). Both read `startAt` and `maxResults` from the query, fall back to `0` / the default for invalid values, and clamp `maxResults` to the cap.

Use the default and cap **the real endpoint uses** (see the Jira REST API reference), so the app's paging bugs show up offline instead of in production. If the app pages with a fixed step, give the fixture more items than one page.

### Unknown routes

A request no route matches answers **404** with `{ errorMessages: ["[forge-offline] No mock for GET /rest/..."], errors: {} }` and logs one `console.warn` per method + pathname (per host). The e2e fixture treats that warning as a failure.

### Knobs

- `?offlineLatency=300` delays every REST answer by 300 ms. `VITE_OFFLINE_LATENCY_MS=300 npm run dev:offline` sets the default.
- `?offlineFail=<rule>`, repeatable, answers matching requests with an error before routing. A rule is `[<status>:][<METHOD> ]<path>`: the status defaults to 500 and the method to any; a `path` with `:param` segments is matched like a route, otherwise it's a substring of the pathname. E.g. `?offlineFail=/search/jql` or `?offlineFail=503:POST%20/rest/api/3/search/jql`.
- `?offlineFailInvoke=<functionKey>`, repeatable, makes `invoke(<functionKey>)` reject with `[forge-offline] Injected failure for invoke <functionKey>` before the resolver runs. E.g. `?offlineFailInvoke=<functionKey>`.
- At runtime, without a reload: `window.__forgeOffline.setFailures(["503:/search/jql"])` replaces the REST rules, `setInvokeFailures(["<functionKey>"])` replaces the failing function keys, and `clearFailures()` empties both. `reset()` keeps failures. In code, the host's `knobs` (`createKnobController()`) does the same.

### Worked example

Say the UI starts showing other users by account id, with Jira's "Get user" (`GET /rest/api/3/user?accountId=...`). Add a route that answers from a small table and 404s like Jira for an unknown id:

```ts
// static/main/src/offline-fixtures/routes.ts
import { offlineError, type OfflineRoute } from "../forge-offline";

const users = [
  { accountId: "offline-user-1", accountType: "atlassian", displayName: "Offline Olive", active: true },
  { accountId: "offline-user-2", accountType: "atlassian", displayName: "Offline Oscar", active: true },
];

export const routes: OfflineRoute[] = [
  {
    method: "GET",
    path: "/rest/api/3/user",
    handler: ({ query }) => {
      const user = users.find((u) => u.accountId === query.get("accountId"));
      if (!user) {
        throw offlineError(404, {
          errorMessages: ["The user with the specified accountId does not exist."],
          errors: {},
        });
      }
      return user;
    },
  },
];
```

Then:

1. Cover it in `static/main/src/offline-fixtures/__tests__/offline-fixtures.test.ts`, which drives the host's `fetchProduct` the way the bridge does.
2. If the endpoint needs a scope the app doesn't have yet, add it to `permissions.scopes` in `manifest.yml` and in `offline-fixtures/context.ts`.
3. Keep fixture strings that would give away offline code out of the production build: if you add a distinctive one, consider adding it to the markers in `static/main/scripts/check-bundle.mjs`.

---

## Offline mock Jira

`static/main/src/offline-fixtures/routes.ts` serves a small, stateful Jira: `createMockJiraRoutes()` from `offline-fixtures/jira/`. It's what the app's Jira client (`static/main/src/jira/`) talks to offline, in `npm run dev:offline`, in the e2e tests and in `offline-fixtures/__tests__/mock-jira.test.ts`, which drives it through the real bridge with `createJiraApi`.

| File | What it is |
| --- | --- |
| `dataset.ts` | The fixed data: `buildDataset()`, `INITIAL_RANK`, `SCENARIOS`. Deterministic, with fixed dates. |
| `state.ts` | The rank order, persisted in `localStorage`: `createMockJiraState()`, `MOCK_JIRA_STORAGE_KEY`. |
| `jql.ts` | The JQL subset: `parseJql()` returns a predicate or throws a `JqlError`. |
| `routes.ts` | The endpoints and the knobs: `createMockJiraRoutes({ storage?, search?, pageSize? })`. |

### Dataset

- Projects **YR** (id 10000) and **OPS** (10001). Sprint 1 "YR Sprint 1" is active, sprint 2 is future. Boards: **1** is a scrum board ranking by saved filter **10001** (project YR); **2** is a simple board with **no filter**, for the "board has no filter" fallback (`/rest/agile/1.0/board/{id}/configuration`, see the [backlog and sprint actions](#backlog-and-sprint-actions-y08)).
- Statuses: To Do and Selected (category `new`), In Progress and In Review (`indeterminate`), Done and Closed (`done`). Priorities Highest, High, Medium, Low, Lowest (ids 1-5, in that order). Link types Blocks (`blocks` / `is blocked by`) and Relates.
- Fields (`GET /rest/api/3/field`): the date fields Target start (`customfield_10015`), Target end (`customfield_10016`), Due date (`duedate`) and Created (`created`, a date-time), plus non-date Story Points (`customfield_10002`, `number`) and Labels (`labels`, `array`) which prove the client keeps only date/date-time fields.
- 40 issues (YR-1..YR-28, OPS-1..OPS-12; ids are numeric strings: YR-n is 10100+n, OPS-n is 10200+n): 19 in sprint 1, 9 in sprint 2, 12 in no sprint. Every issue has every field the client asks for; each link appears on both issues (`outwardIssue` on the blocker, `inwardIssue` on the blocked one).
- The initial rank order, `INITIAL_RANK`, is deliberately jumbled (blocked issues often rank above their blockers).

`SCENARIOS` names the issues for each shape the ranker must handle:

| Key | Issues | What it is |
| --- | --- | --- |
| `todoChain` | YR-1 → YR-2 → YR-3 | A Blocks chain inside To Do. |
| `cycle` | YR-4 ⇄ YR-5 | A 2-issue Blocks cycle. |
| `inversion` | YR-6 blocks YR-8 | An In Progress issue blocked by a To Do one. |
| `doneWithOpenBlocker` | YR-11 blocks YR-10 | A Done issue whose blocker is still In Progress. |
| `externalBlocker` | OPS-1 blocks YR-12 | A blocker in no sprint, blocking a sprint-1 issue. |
| `subtask` | YR-14, parent YR-13 | A sub-task and its parent. |
| `relates` | YR-7 relates to YR-9 | A Relates link, which constrains nothing. |
| `changelogFallback` | YR-15, YR-16, YR-17 | `statuscategorychangedate` is null; their status changelogs include moves within a category (In Progress ↔ In Review, To Do → Selected, Done → Closed). |
| `activeSprintKeys` | 19 issues | `sprint in openSprints()`, in `INITIAL_RANK` order. |

### JQL subset

Keywords and field names are case-insensitive; values are bare or quoted (`'...'` or `"..."`, with backslash escapes). `OR` binds looser than `AND`, which binds looser than `NOT` and parentheses.

- `project = YR`, `!=`, `in (YR, OPS)`, `not in (...)`: by key, id or name.
- `sprint in openSprints()` (also `futureSprints()`, `closedSprints()`, `not in`), `sprint = 2` (id or name), `!=`, `in (...)`, `sprint is EMPTY`, `sprint is not EMPTY`. As in Jira, `!=` and `not in` never match an issue in no sprint.
- `filter = 10001` (a saved filter's id), `!=`, `in (...)`, `not in (...)`: matched by the filter's project set (dataset `filters`), as the backlog action's "Whole backlog" preset uses. A sprint function (`filter in openSprints()`) answers `Unable to find JQL function ...`.
- `statusCategory = "In Progress"` / `!=` / `in` / `not in`: by name (To Do, In Progress, Done) or key (`new`, `indeterminate`, `done`).
- `issuetype = Sub-task` (or `Subtask`, or `type`) / `!=` / `in` / `not in`.
- `issuetype in subTaskIssueTypes()` / `not in` (the sub-task types), and `standardIssueTypes()` (every other type), as the default presets use. Other functions answer `Unable to find JQL function 'name()' for the field 'issuetype'.`
- `key in (YR-7, YR-9)`, `key = ...`: keys or ids.
- An optional trailing `ORDER BY Rank ASC` (or `ORDER BY rank`). An empty query matches every issue.

Anything else answers **400** `{ errorMessages: [message], errors: {} }`, with Jira's wording where there is one: `Field 'foo' does not exist or you do not have permission to view it.`, `The value 'X' does not exist for the field 'project'.`, `The operator '~' is not supported by the 'project' field.`, `Error in the JQL Query: Expecting ... (line 1, character N)` for syntax errors, and `The offline mock Jira only supports ORDER BY Rank ASC...` for any other ORDER BY. The client always replaces the user's ORDER BY with `ORDER BY Rank ASC`, so that last one only shows up in raw calls.

### Endpoints

| Endpoint | Behaviour |
| --- | --- |
| `POST /rest/api/3/search/jql` | Body `{ jql, fields?, maxResults?, nextPageToken? }`. The matches in rank order, `{ issues: [{ id, key, fields }], nextPageToken?, isLast }`. Page size `min(maxResults ?? 50, 100)`, unless the `pageSize` option or `?offlineSearchPageSize=` overrides it. `fields` picks the fields returned: none gives id and key only, `*all` / `*navigable` give every field, unknown ids are left out. A missing `jql` or an invalid `nextPageToken` is a 400. |
| `GET /rest/api/3/status` | The six statuses. |
| `GET /rest/api/3/priority/search` | The priorities, agile-paged (default and cap 50). |
| `GET /rest/api/3/priority` | The priorities, as a plain array. |
| `GET /rest/api/3/issueLinkType` | `{ issueLinkTypes }`. |
| `GET /rest/api/3/field` | The site's fields (see the [dataset](#dataset)); the client keeps the `date` and `datetime` ones, sorted by name. |
| `POST /rest/api/3/changelog/bulkfetch` | Body `{ issueIdsOrKeys (1-1000), fieldIds?, maxResults?, nextPageToken? }`. `{ issueChangeLogs: [{ issueId, changeHistories }], nextPageToken? }`, keyed by numeric issue id; items are filtered by `fieldIds`, and issues with no (matching) history or unknown ids/keys are left out. |
| `PUT /rest/agile/1.0/issue/rank` | Body `{ issues (1-50 keys or ids), rankAfterIssue \| rankBeforeIssue }`. Jira's semantics: the issues are taken out and put back as one block, in the given order (repeats dropped), right after `rankAfterIssue` or right before `rankBeforeIssue`. Answers 204. Both anchors or neither, an unknown issue or anchor, or the anchor among the issues is a 400. |
| `GET /rest/agile/1.0/board/{boardId}/configuration` | The board's configuration, reduced to what the app reads: `{ id, name, type, filter }`, with `filter: null` for a board that has none (board 2). An unknown board answers **404**, like Jira. |
| `GET /rest/agile/1.0/board/{boardId}/sprint` | The board's sprints, agile-paged (`values`, `maxResults`, `total`, `isLast`; default and cap 50). `?state=active` (repeatable or comma-separated) filters by state. An unknown board answers **404**. |

Any other request gets the harness's 404 and `No mock for ...` warning (see [Unknown routes](#unknown-routes)).

### Mock Jira knobs

Read from the page URL on every request, so you can change them in the address bar:

- `?offlineSearchPageSize=7`: search pages of 7 issues, to exercise the client's paging.
- `?offlineRankConflictOnce=1`: the first rank call (per page load) answers **409** `Rank conflict, please retry` and changes nothing; the client retries.
- `?offlineRankFail=YR-7,YR-9`: a rank call that includes any listed key answers **207** with one entry per issue, `status: 400` and `errors: ["Injected rank failure"]` for the listed ones; only the others move (as one block, at the anchor).
- `?offlineRankErrorAfter=1`: once that many rank calls have completed (204 or 207), the next one answers **403** `You do not have permission to manage issues` (once per page load), so an apply stops mid-plan with some calls already applied.
- The harness's own knobs work too (see [Knobs](#knobs)), e.g. `?offlineFail=503:PUT%20/rest/agile/1.0/issue/rank` or `?offlineLatency=300`.

### Persistence and reset

The rank order is stored in `localStorage` as `{ version: 1, order }` under `forge-offline:kvs:you-ranker:mock-jira` (`MOCK_JIRA_STORAGE_KEY`), so it survives a reload. It's read on every request; anything missing, unparsable or not matching the dataset falls back to `INITIAL_RANK`. The toolbar's **Reset storage**, `window.__forgeOffline.reset()` and `resetOfflineStorage()` clear it, back to `INITIAL_RANK`, without a reload. Where `localStorage` is unavailable (a sandboxed frame), the order lives in memory.

### Trying it from the console

Run `npm run dev:offline`, open the page, and in the browser console:

```js
// Statuses (shows up in the toolbar's op log as GET /rest/api/3/status).
await window.__bridge.callBridge("fetchProduct", {
  product: "jira",
  restPath: "/rest/api/3/status",
  fetchRequestInit: { headers: [] },
});

// The active sprint, in rank order.
await window.__bridge.callBridge("fetchProduct", {
  product: "jira",
  restPath: "/rest/api/3/search/jql",
  fetchRequestInit: {
    method: "POST",
    headers: [["Content-Type", "application/json"]],
    body: JSON.stringify({ jql: "sprint in openSprints()", fields: ["summary"] }),
  },
});

// Move YR-7 to the very top, before YR-9 (answers status 204); search again to see it.
await window.__bridge.callBridge("fetchProduct", {
  product: "jira",
  restPath: "/rest/agile/1.0/issue/rank",
  fetchRequestInit: {
    method: "PUT",
    headers: [["Content-Type", "application/json"]],
    body: JSON.stringify({ issues: ["YR-7"], rankBeforeIssue: "YR-9" }),
  },
});
```

Each call returns the host's raw answer (`{ status, headers, body }`, with `body` a JSON string). `window.__forgeOffline.reset()` puts the order back.

---

## Running and writing e2e tests

The Playwright suite in `e2e/` (design in §3.12) drives the real app, built in offline mode, in headless Chromium. Run it before you push anything that touches the UI.

### Running

```bash
npm ci && npm ci --prefix static/main      # once
bash scripts/install-e2e-browser.sh        # once per machine; idempotent
npm run test:e2e                           # headless: builds the offline app, serves it on :4173, runs every spec
npm run test:e2e:ui                        # Playwright's UI mode, for writing and debugging specs
npx playwright test e2e/shell.spec.ts     # one file (add --headed or --debug if you have a display)
```

- `npm run test:e2e` builds with `vite build --mode offline --outDir build-offline` and serves it with `vite preview` on port 4173 itself. Locally it reuses a server that's already on 4173, so you can keep `npm run build:offline --prefix static/main && npm run preview:offline --prefix static/main` running in another terminal. **Rebuild after changing app code**, because the preview serves the built files.
- On a failure, open the HTML report with `npx playwright show-report`, and the trace (kept for failed tests) with `npx playwright show-trace test-results/<test>/trace.zip`. On CI both are uploaded as the `playwright-report` artifact.
- `scripts/install-e2e-browser.sh` runs `npx playwright install chromium`. As root it also runs `playwright install-deps`. Without root, if the headless shell is missing shared libraries, it fetches them (and fonts) into `~/.cache/forge-offline-e2e` with a user-local apt, and `playwright.config.ts` picks that directory up. It needs `apt-get`/`dpkg` (Debian/Ubuntu) and network access to the distribution mirror. On other systems, use `npx playwright install --with-deps chromium` as root, or install the libraries your distribution's way. `FORGE_OFFLINE_E2E_DIR` overrides the cache directory.

### Where it runs

- **`.fozzie/test.json`**, the gate agents' changes must pass: its setup ends with `bash scripts/install-e2e-browser.sh`, and its command ends with `npm run test:e2e`. If the gate fails because of the environment rather than the app (no `apt-get`, no network to the mirror), the setup step fails in `install-e2e-browser.sh` with a clear message; fix the environment or extend the script rather than dropping `test:e2e`.
- **`.fozzie/setup.sh`** runs the same installs at the start of every agent attempt, so agents can run `npm run test:e2e` straight away.
- **GitHub Actions:** the `e2e` job in `.github/workflows/node.js.yml` runs `npx playwright install --with-deps chromium` (the runner has root) and `npm run test:e2e` with `CI=true` (one retry, `forbidOnly`, no server reuse). On failure it uploads the report. It needs no secrets.

### Writing a test

- **Import `test` and `expect` from `./fixtures`, not from `@playwright/test`.** The shared auto fixture fails the test on any `pageerror`, any `console.error` (every frame) and any `[forge-offline] No mock` warning. For a test that provokes an error on purpose, allow just that error: `test.use({ allowedErrors: [/Expected failure for this test/] })`. The patterns match the collected `pageerror: …` / `console.error: …` / `unmocked route: …` strings. A "No mock" failure means the app calls an endpoint the router doesn't know: add a route (see [How to add a mock route](#how-to-add-a-mock-route)) instead of allowing the warning.
- **Start with `gotoApp(page, query?)`.** It opens `/` plus the query and waits for the readiness anchor `data-testid="you-ranker-app"`. After a `page.reload()`, call `waitForApp(page)`. Don't wait on `window.__forgeOffline.ready`, which stays `false`.
- **Helpers** in `e2e/fixtures.ts`:
  - `offlineOps(page)`: a copy of the last 50 bridge ops (`{ op, summary, ok, status, error, … }`, e.g. `fetchProduct` `POST /rest/api/3/search/jql`).
  - `offlineFlags(page)`: every flag shown.
  - `clearFailures(page)`: drop every injected REST and invoke failure at runtime.
  - `resetOfflineStorage(page)`: wipe the offline KVS; reload afterwards.
- **Selectors:** prefer roles and accessible names (`getByRole("button", { name: "Try again" })`, `getByRole("button", { name: "Run" })`). Add a `data-testid` only when there's no accessible handle. Readiness is the deliberate exception: `getByTestId("you-ranker-app")`, because the page title comes from `manifest.yml` rather than the app.
- **Isolation:** every test has a fresh browser context, so storage starts empty. Don't clear storage in `page.addInitScript`, because it would also run on reloads. To reset mid-test, use `resetOfflineStorage(page)` and reload. The offline KVS lives in the context's localStorage, so it survives `page.reload()`.
- **URL knobs** (read when the host starts, so put them on the URL you pass to `gotoApp`):
  - `?theme=dark|light|auto`
  - `?accountId=<id>` (another user), `?locale=`, `?timezone=`, `?ctx.<path>=`
  - `?offlineFailInvoke=<functionKey>` (repeatable)
  - `?offlineFail=[<status>:][<METHOD> ]<path>` (repeatable; e.g. `?offlineFail=503:POST%20/rest/api/3/search/jql`, which `e2e/error-path.spec.ts` uses)
  - `?offlineLatency=<ms>`
  - `?offlineToolbar=0`

  The toolbar itself is `[data-forge-offline="toolbar-toggle"]`, with a "Theme" select inside.
- **Runtime failures:** `window.__forgeOffline.setFailures(["503:POST /rest/api/3/search/jql"])` in `page.evaluate` makes matching REST calls fail without a reload, so app state survives; `await clearFailures(page)` drops them again.
- **Known defects are documented with `test.fail()`, not skipped.** Playwright counts such a test as passing while it fails, and reports "unexpectedly passed" once the fix lands, which is the cue to remove the `test.fail()`.
- Before pushing, run `npm run test:e2e` at least twice. Also run `npm run lint && npm run typecheck`: `e2e/` has its own `tsconfig.json`, and the root `typecheck` script includes it.

## Backlog and sprint actions (Y08)

You Ranker is also a `jira:backlogAction` (the backlog's more-actions ••• menu) and a `jira:sprintAction` (a sprint card's ••• menu), each opening the app as a modal.

**Emulating the context.** The ctx URL overrides in §3.7 deliver the action extension contexts, ids as strings exactly as Jira documents them:

```
?ctx.extension.type=jira:sprintAction&ctx.extension.project.id=10000&ctx.extension.project.key=YR&ctx.extension.board.id=1&ctx.extension.board.type=scrum&ctx.extension.sprint.id=1&ctx.extension.sprint.state=active
?ctx.extension.type=jira:backlogAction&ctx.extension.project.id=10000&ctx.extension.project.key=YR&ctx.extension.board.id=1&ctx.extension.board.type=scrum
```

In those contexts the app preselects a transient `context:` preset (the sprint, or the board's backlog), shows a Close button, and preselects the moved-only diff. `view.close()` is not closable in the top frame (the same behaviour as a Jira page), so the button reports the failure inline and as a flag — open a modal to see it actually close.

**Self-modal dev hook.** On the backlog/sprint pages there is no Jira menu, so the offline boot exposes a dev-only hook (it lives in the `import.meta.env.MODE === "offline"` branch, so it never ships):

```js
await page.evaluate(() => window.__youRankerOffline.openSelfModal());
```

The app's own modal reuses the current URL, so the ctx overrides (and `extension.modal`) propagate into the frame — a closable frame in which the Close button works. See `e2e/backlog-action.spec.ts`.

**Board endpoints.** The backlog action reads the board, so the mock serves both agile GETs (`src/offline-fixtures/jira/routes.ts`):

| Endpoint | Answer |
| --- | --- |
| `GET /rest/agile/1.0/board/{boardId}/configuration` | the board and its `filter` (`null` for board 2, which has none, to exercise the fallback) |
| `GET /rest/agile/1.0/board/{boardId}/sprint` | the board's sprints, agile-paged; `?state=active` filters them |

An unknown board answers 404 like Jira. Use the generic failure knob for the fallback paths, e.g. `?offlineFail=403:GET%20/rest/agile/1.0/board/1/configuration`, which turns the board's filter into the project fallback plus a notice.

**`filter` in the JQL subset.** See §"JQL subset": `filter = <id>` (also `!=`, `in`, `not in`) maps a saved filter's id (dataset `filters`, e.g. 10001 → project `YR`) to that filter's project set.
