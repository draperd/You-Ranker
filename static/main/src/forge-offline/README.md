# forge-offline

A fake Forge host, so a Custom UI app can run in a plain browser
(`npm run start:offline`) with canned Jira data and local resolvers.

Host protocol verified against `@forge/bridge` 7.4.0.

## Why fake the host

`@forge/bridge` talks to its host through one function,
`globalThis.__bridge.callBridge(op, payload)`. Rather than re-implementing the
bridge's API (which drifts from the real one), this harness installs a fake
`__bridge` and lets the **real** `@forge/bridge` run on top of it. The app uses
the same client online and offline; only the host differs. See
[docs/OFFLINE_MODE.md](../../../../docs/OFFLINE_MODE.md) §3.2.

## API

```ts
import {
  createOfflineHost,
  installOfflineHost,
  readOfflineKnobs,
} from "./forge-offline";

installOfflineHost(
  createOfflineHost({
    // view.getContext(): a FullContext for the module (see below)
    context: {
      moduleKey: "my-global-page",
      siteUrl: "https://offline.atlassian.net",
      locale: "en-US",
      accountId: "offline-user-1",
      extension: { type: "jira:globalPage" },
    },
    routes: [
      // requestJira; see "REST routes" below.
      {
        path: "/rest/api/3/myself",
        handler: () => ({ accountId: "offline-user-1", displayName: "Olive" }),
      },
    ],
    // invoke(functionKey, payload): like @forge/resolver, { payload, context }
    resolvers: { getTodos: ({ payload, context }) => [] },
    resolverContext: { accountId: "abc" }, // optional extra/override context
    knobs: readOfflineKnobs(location.search), // ?offlineLatency, ?offlineFail
    colorMode: "light", // optional default theme: light | dark | auto
    stubs: { isRovoEnabled: false }, // optional stub-op defaults
  })
);
// Only now import("@forge/bridge"): it captures callBridge when it's evaluated.
```

- `createOfflineHost(config: OfflineAppConfig, env?: OfflineEnv): OfflineHost`
  builds a host. `env` is the browser it runs in (query string, hash,
  navigation, `document`, sessionStorage, `matchMedia`); it defaults to
  `createBrowserEnv()`, and tests pass their own instead of touching
  `window.location`. Each host has its own theme, event bus and stub state.
- `installOfflineHost(host, env?, { toolbar? })` makes it
  `globalThis.__bridge`. The installed `callBridge` is a stable function that
  delegates to the most recently installed host, so re-installing (e.g. in
  tests) works even after the bridge has captured it. In the top frame it also
  mounts the dev toolbar (below); pass `{ toolbar: false }` (or open the page
  with `?offlineToolbar=0`) to leave it out. A re-install replaces the previous
  toolbar, so there is never more than one.
- `setTheme(mode)`, `getTheme()` and `onThemeChange(cb)` act on the installed
  host's theme (also `window.__forgeOffline.setTheme/getTheme`).

### URL knobs

| Param                    | Effect                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `?theme=light\|dark\|auto` | Colour mode (wins over sessionStorage `forge-offline:theme`, then `config.colorMode`, then light). |
| `?ctx.<dot.path>=<value>` | Overrides a context field with a string, e.g. `?ctx.extension.project.id=10001`.          |
| `?locale=` `?timezone=` `?accountId=` | Shorthands for the top-level context fields.                                 |
| `?offlineToolbar=0`      | Don't mount the dev toolbar.                                                              |
| `?offlineQuiet=1`        | Mute the harness's `log`/`warn` output (also localStorage `forge-offline:quiet=1`); errors still print. |

Overrides are read at every `getContext` call and reach resolvers' `context`
too. `view.createHistory()` keeps its route in the page hash (`#/path`).

### Test and console hooks (`window.__forgeOffline`)

`installOfflineHost` publishes one object, merged into any existing
`window.__forgeOffline` (the harness republishes each field when it changes,
so read it fresh rather than holding on to an array):

| Field | Shape |
| --- | --- |
| `ready` | `boolean`; `true` once the app called `view.emitReadyEvent()`. |
| `ops` | The last 50 bridge ops, oldest first: `{ op, summary, at, modalId?, ok, status?, error? }`. `summary` is e.g. `GET /rest/agile/1.0/board` or the `invoke` function key; `ok` is `false` for a rejected op or a `fetchProduct` answered with status >= 400. |
| `flags` | Every flag shown, oldest first: `{ id, title, type, shownAt, closedAt? }` (`id` as a string; `type` is `appearance ?? type ?? "info"`). |
| `modals` | The open modals: `{ id, size, title }`. |
| `navigations` | Every `router.navigate` / `router.open` payload. |
| `metrics` | `Map` of `emitFrontendCustomMetric` totals by name. |
| `setTheme(mode)` / `getTheme()` | The installed host's theme (`light`, `dark`, `auto`). |
| `setFailures(rules)` | Replaces the REST failure rules (`offlineFail` syntax, see "Knobs"); malformed rules are dropped with a warning. Returns the parsed rules. |
| `setInvokeFailures(keys)` | Replaces the function keys whose `invoke` rejects with `[forge-offline] Injected failure for invoke <key>`. |
| `clearFailures()` | Empties both failure lists; latency is kept. |
| `reset()` | Clears `flags` (and the toasts), `ops` and `navigations`, and calls `resetOfflineStorage()`. Doesn't reload, and leaves `ready`, `modals`, the theme and injected failures alone. |
| `resetOfflineStorage()` | Removes the offline KVS keys (`forge-offline:kvs:*`) from localStorage. |

In a modal frame, `reset()`, `ops`, `flags` and the failure hooks act on the
parent page's host. The router and `invoke` read the host's knobs on every
call, so the failure hooks take effect without a reload (which would lose
unsaved app state). Failures are configuration, like the theme, so `reset()`
keeps them; `clearFailures()` drops them.

### Supported ops

| Op | Behaviour |
| --- | --- |
| `fetchProduct` (`requestJira`) | The router (`router.ts`): first route matching product, method and path answers. No match: 404 with a Jira-style error body, and one `console.warn` per method + path. |
| `invoke` | Calls `resolvers[functionKey]({ payload, context })` like `@forge/resolver`. Unknown key: rejects `Resolver has no definition for '<key>'.` |
| `getContext` | A fresh copy of `config.context` with the URL overrides and `theme: { colorMode }` (`auto` resolved via `matchMedia`). |
| `enableTheming` | `setGlobalTheme({ colorMode })` from `@atlaskit/tokens/set-global-theme`; `setTheme()` re-applies at runtime. |
| `close` / `submit` / `onClose` | Top frame: resolve `false`, so the bridge throws "not closable/submittable" like production. Modal frame: `close`/`submit` run the modal's `onClose` hooks, remove the overlay, call the opener's `onClose` with a JSON copy of the payload and resolve `true` (a second close is a no-op); `onClose(fn)` registers such a hook. |
| `refresh` / `reload` | `location.reload()`. |
| `createHistory` | A `history@5` memory history synced to `location.hash` (a wrapper whose `location` the bridge may assign). |
| `changeWindowTitle` | Sets `document.title` (in a modal frame: the modal's title bar, if it has one). |
| `emitReadyEvent` | Sets `window.__forgeOffline.ready = true`. |
| `open` | Logs, resolves `true`. |
| `getFrameDispatch` | Resolves `undefined`. |
| `navigate` (`router.navigate/open`) | `navigation.ts`: records on `window.__forgeOffline.navigations` and logs. New-tab string URL: `window.open(url, "_blank", "noopener")`; same-tab absolute http(s) URL: `location.assign(url)`; relative URLs and `NavigationLocation`s: record only, plus an auto-dismissing info toast "[forge-offline] would navigate to &lt;url or location JSON&gt;". |
| `getUrl` | An absolute URL from `siteUrl` (else the page origin): `issue` → `/browse/<issueKey>`, `projectSettingsDetails` → `/plugins/servlet/project-config/<projectKey>`, others → `siteUrl`. |
| `on` / `emit`, `onPublic` / `emitPublic` | In-memory bus per host (public events in their own namespace); `on` resolves `{ unsubscribe() }`. |
| `isRovoEnabled` / `openRovo` | `false` (or `stubs.isRovoEnabled`) / logs, `true`. |
| `getCookieConsentPreferences` | `null` (or `stubs.cookieConsentPreferences`). |
| `initFeatureFlags` | `{}` (or `stubs.featureFlags`). |
| `emitFrontendCustomMetric` | Counts into `host.metrics` / `window.__forgeOffline.metrics`. |
| `requestTeamworkGraph` | `{ errors: [{ message: "[forge-offline] No offline mock" }] }`. |
| `publishRealtimeChannel` / `subscribeRealtimeChannel` | `{ eventId, eventTimestamp }` / a no-op `{ unsubscribe() }`. |
| `fetchUserRecommendations` | `[]`. |
| `getFrameId` | `"forge-offline-main"` (in a modal frame: `"forge-offline-<modalId>"`). |
| `openModal` (`new Modal(...).open()`) | `modal.ts`: renders an in-page overlay (backdrop + `role="dialog"` box sized from `size`, `title` bar) with an iframe of this page in a modal frame (below); Escape / backdrop click close it per `closeOnEscape` / `closeOnOverlayClick`. Resolves `true`. |
| `showFlag` | `flags.ts`: renders a toast in the top document (from a modal frame too) and resolves `true`; never rejects (the bridge doesn't await it). A second flag with the same `id` replaces the first. |
| `closeFlag` (`flag.close()`) | Removes the toast with that `id`; resolves `true`, or `false` if no such toast is open. |
| anything else | Rejects with `[forge-offline] Unsupported bridge op "<op>"` (incl. `openPanel`/`closePanel`, not built: the bridge marks `panel` "not yet available"; `fetchRemote`, `trackObjectStoreAction`, `__permission__*`). |

Stub ops log once per op per host.

### Modal frames (`modal.ts`, `frame.ts`)

Like production, a modal is a second iframe of the same app. Its URL is the
current page's (query kept, so `?theme=` and `?ctx.*` carry over; hash
dropped) plus `forgeOfflineFrame=modal&forgeOfflineModalId=<id>`. In that
frame, `installOfflineHost(host, env?)` finds the same-origin parent's
`window.__forgeOfflineHost` and installs a **proxy host** instead of `host`:

- forwarded to the parent's host as `callBridge(op, payload, { modalId })`:
  everything else, so `getContext` gets `extension.modal` (a JSON copy of the
  `Modal`'s `context`), `close`/`submit`/`onClose` act on this modal, `invoke`
  and `requestJira` use the parent's resolvers and routes, and `on`/`emit`
  share the parent's event bus (a closed modal's subscriptions are dropped);
- local to the frame: `enableTheming` (`setGlobalTheme` with the parent's
  mode, re-applied when the parent's theme changes), `createHistory` (memory
  history in the frame's hash) and `refresh` (reloads the frame).

An unconsumed Escape inside the frame asks the parent to close the topmost
modal. If the params are present but no parent host is reachable, it warns
and installs `host` as a top frame. Modals render into the shared overlay root
(`overlay.ts`, `#forge-offline-overlay-root`), and the open ones are listed on
`window.__forgeOffline.modals` as `{ id, size, title }`.

### Flags (`flags.ts`)

`showFlag(options)` toasts stack in the top document's bottom-left corner, in
the overlay root above any open modal. Each shows an icon for its kind
(`appearance ?? type ?? "info"`: info, success, warning, error), the `title`
in bold, the `description` as plain text (never HTML), one button per
`actions` entry (calling its `onClick`; a throw is logged, e.g. from a closed
modal's dead frame) and a Dismiss (×) button. `appearance` gives the bold
variant, a filled background like Atlaskit's bold flags. Info and success
toasts are `role="status"`, warning and error `role="alert"`.

- The same `id` (compared as a string, so `1` and `"1"` match) replaces the
  toast in place.
- `isAutoDismiss: true` removes it after `FLAG_AUTO_DISMISS_MS` (8 s).
- `closeFlag` (`flag.close()`), the Dismiss button or the timer remove it.
- Flags raised in a modal frame are forwarded to the parent's host (like any
  op) and render in the top document.

The real bridge throws `"id" must be defined in flag options` before calling
the host when `id` is missing. Every flag shown is listed on
`window.__forgeOffline.flags`. `createFlagHost({ document })` builds the flag
host on its own (`show`, `close`, `list`, `clear`).

### Dev toolbar (`toolbar.ts`)

In the top frame, `installOfflineHost` mounts a small "Offline" button in the
bottom-right corner (flags own the bottom-left). It's collapsed by default so
it doesn't cover the app; the open/closed state is kept in sessionStorage
(`forge-offline:toolbar-open`). Expanded, it has:

- **Theme**: light / dark / auto, through the host's `setTheme` (re-themes
  the page and any open modal frames, no reload);
- **Context**: project id (`?ctx.extension.project.id`), locale (`?locale`)
  and account id (`?accountId`); "Apply & reload" writes the non-empty values
  into the URL, removes the empty ones and loads it;
- **Reset storage**: `resetOfflineStorage()`, then reload;
- **Recent bridge ops**: the last 50 ops (newest first) from the host's op
  log (`oplog.ts`), with each `fetchProduct`'s status; failures (rejections
  and statuses >= 400, e.g. injected with `?offlineFail=`) are marked ✕.
  "Clear" empties the log.

It isn't mounted in modal frames, with `?offlineToolbar=0`, or with
`installOfflineHost(host, env, { toolbar: false })`.
`mountOfflineToolbar(host, env, { resetStorage? })` mounts one directly and
returns `{ unmount() }`.

## REST routes (`router.ts`)

A route is `{ product?: "jira", method?: "GET", path, handler }`. `path` is
matched segment by segment; `:name` captures one (URI-decoded) segment. The
first route matching product, method and path wins.

The handler gets an `OfflineRequest`: `{ method, path, params, query
(URLSearchParams), rawQuery, body (parsed JSON for a JSON content-type),
headers (lower-cased names), context }`. It answers with:

- plain data: 200 JSON;
- `offlineResponse({ status, body?, headers? })`: any status (204 sends no body);
- `throw offlineError(status, body?)`: an error, by default Jira-style
  `{ errorMessages: [...], errors: {} }`. Any other thrown error is a 500.

`pageAgile(items, query, { defaultMaxResults, maxResultsCap })` and
`pageSearch(...)` page a list like Jira does (`values` vs `issues` envelopes).
Pick the default and cap the real endpoint uses.

## Knobs (`knobs.ts`)

`readOfflineKnobs(location.search, defaults)` reads:

- `?offlineLatency=300`: delay every `fetchProduct` answer by 300 ms (the app
  passes `VITE_OFFLINE_LATENCY_MS` as the default);
- `?offlineFail=<rule>`, repeatable, where a rule is
  `[<status>:][<METHOD> ]<path>`: `path` is a route pattern if it has `:param`
  segments, else a substring of the pathname; the status defaults to 500.
  E.g. `?offlineFail=503:GET%20/rest/agile/1.0/board/:boardId/sprint`;
- `?offlineFailInvoke=<functionKey>`, repeatable: `invoke(<functionKey>)`
  rejects with `[forge-offline] Injected failure for invoke <functionKey>`
  before the resolver runs (it shows as a failed `invoke` op).

URL values are appended to the defaults' lists. `createOfflineHost` seeds a
`createKnobController(config.knobs)` from them and exposes it as `host.knobs`
(`get()`, `setFailures(rules)`, `setInvokeFailures(keys)`, `clearFailures()`);
the router (`createRouter(routes, { getKnobs })`) and `invoke`
(`createOfflineInvoke({ isFailing })`) read it on every call, and
`window.__forgeOffline` forwards the setters.

See [docs/OFFLINE_MODE.md](../../../../docs/OFFLINE_MODE.md), "How to add a
mock route".

## Resolvers and KVS (`resolvers/`)

`resolvers/` emulates `@forge/resolver@2.0.2` and `@forge/kvs`:

- `createOfflineInvoke({ resolvers, getContext, resolverContext })` backs the
  `invoke` op. The handler gets `{ payload: payload || {}, context }` (payload
  JSON-copied; context = a copy of `config.context` plus `accountId`,
  `installContext`, `license`, `jobId`, `installation`, then
  `resolverContext`). Object and `null` results are JSON round-tripped, other
  results (including `undefined`) are returned as-is, and handler errors reject.
- `createLocalStorageKvs({ namespace?, storage? })` is a `get`/`set`/`delete`
  store persisted in localStorage under `forge-offline:kvs:`; `get` of a missing
  key is `undefined`. `createMemoryKvs()` is the same in memory (for tests).
- `resetOfflineStorage({ namespace?, storage? })` removes only the namespaced
  keys. `installOfflineHost` also exposes it as
  `window.__forgeOffline.resetOfflineStorage()`.

An app can therefore run its real resolver code offline, e.g.
`resolvers: { ...createResolvers(createLocalStorageKvs()) }` when the backend
logic takes its store by injection (see `src/offline-fixtures/resolvers.ts`).

## Rules

- **No imports from app code.** Only `@forge/bridge` _types_,
  `@atlaskit/tokens/set-global-theme`, `history` and this directory's own files (files in
  `resolvers/` import only `../types` and their siblings; never app code or
  `@backend/*`). ESLint enforces
  this, so the harness can later be extracted into its own package.
- **Log through `log.ts`.** Harness code writes to the console only via
  `logger.log/warn/error` (prefixed `[forge-offline]`, muted by
  `?offlineQuiet=1`); ESLint's `no-console` enforces it outside tests.
- App-specific data (routes, resolvers, context) lives in
  `src/offline-fixtures/`, and both directories load only in offline mode
  (`import.meta.env.MODE === "offline"` in `src/index.tsx`), so none of it
  ships in the production bundle (`npm run check:bundle`).
