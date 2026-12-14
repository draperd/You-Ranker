# Contributing

Install both npm projects with `npm ci && npm ci --prefix static/main` (Node 24; `nvm use` picks it up from `.nvmrc`). The root `npm ci` also installs a pre-commit hook (husky + lint-staged) that lints and formats the files you stage. Before you push, run the full gate, the same command as `.fozzie/test.json` and CI:

```bash
npm run lint && npm run format:check && npm run check:docs && npm run typecheck && npm test && npm run check:bundle && npm run test:e2e
```

The e2e tests need a headless Chromium once per machine (`bash scripts/install-e2e-browser.sh`); see [Running and writing e2e tests](docs/OFFLINE_MODE.md#running-and-writing-e2e-tests). Keep `static/main/src/forge-offline/` generic: it must never import app code (ESLint enforces this), and app-specific offline data belongs in `static/main/src/offline-fixtures/`. Keep `static/main/src/ranking/` pure: no React, Atlaskit or `@forge/*` imports and nothing from `forge/`, `forge-offline/` or `jira/`, so the engine is testable on plain data. `static/main/src/jira/` and `static/main/src/storage/` may import `@forge/bridge` types only and take `RequestJira` (or a `ForgeClient`) as a parameter. ESLint enforces both. Keep `src/userDocuments.ts`-style backend logic free of `@forge/*` imports (inject Forge services from `src/index.ts`), so offline mode can run it in the browser; ESLint enforces this too. If you change a script, a path or a heading the docs mention, update [README.md](README.md) and [docs/OFFLINE_MODE.md](docs/OFFLINE_MODE.md) in the same change; `npm run check:docs` catches broken links and renamed scripts.
