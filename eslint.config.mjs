import js from "@eslint/js";
import tseslint from "typescript-eslint";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import prettier from "eslint-config-prettier";
import globals from "globals";

const frontendFiles = ["static/main/src/**/*.{ts,tsx}"];

// The offline harness must stay extractable: only @forge/bridge types,
// @atlaskit/tokens/set-global-theme, history and its own files (docs/OFFLINE_MODE.md §3.3).
const forgeOfflineBridgeTypesOnly = {
  name: "@forge/bridge",
  message:
    "forge-offline may only import @forge/bridge types; the real bridge runs on top of it.",
  allowTypeImports: true,
};
const forgeOfflineEscapeMessage =
  "forge-offline must not import app code (see static/main/src/forge-offline/README.md).";

// ranking/ is the pure engine; see the fence below.
const rankingPureMessage =
  "ranking/ is the pure ranking engine: no React, Atlaskit, Forge or Jira imports; ranker/ passes the data in.";
// jira/ and storage/ get the bridge through a ForgeClient parameter.
const bridgeTypesOnlyMessage =
  "jira/ and storage/ may only import @forge/bridge types; take RequestJira (or a ForgeClient) as a parameter instead.";

export default tseslint.config(
  {
    ignores: [
      "**/build/**",
      "**/build-offline/**",
      "**/node_modules/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  // Not the type-checked variants: they are slow and need the project service.
  ...tseslint.configs.recommended,
  {
    // Forge backend (src/), root tooling configs (vitest.config.ts etc.),
    // scripts and the Playwright specs (e2e/), which run in Node.
    files: [
      "src/**/*.ts",
      "*.{js,ts,mjs}",
      "static/main/scripts/**/*.mjs",
      "scripts/**/*.mjs",
      "e2e/**/*.ts",
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: frontendFiles,
    ...react.configs.flat.recommended,
    languageOptions: {
      ...react.configs.flat.recommended.languageOptions,
      globals: { ...globals.browser, ...globals.vitest },
    },
    // Explicit: "detect" resolves from the repo root, which has no react;
    // static/main runs react 18.
    settings: { react: { version: "18.3" } },
  },
  { files: frontendFiles, ...react.configs.flat["jsx-runtime"] },
  {
    files: frontendFiles,
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  { files: frontendFiles, ...jsxA11y.flatConfigs.recommended },
  {
    // The Forge bridge is reached only through the injectable ForgeClient
    // (static/main/src/forge). Importing it elsewhere bypasses offline mode
    // and test fakes, and a static value import throws outside a Forge host.
    files: frontendFiles,
    ignores: ["static/main/src/forge/**", "static/main/src/forge-offline/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@forge/bridge",
              message:
                "Use useForgeClient() (or take a ForgeClient parameter) from src/forge instead.",
            },
          ],
          patterns: [
            {
              group: ["@forge/bridge/*"],
              message:
                "Use useForgeClient() (or take a ForgeClient parameter) from src/forge instead.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["static/main/src/forge-offline/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [forgeOfflineBridgeTypesOnly],
          patterns: [
            {
              group: ["@forge/bridge/*"],
              message: forgeOfflineBridgeTypesOnly.message,
            },
            { group: ["../*", ".."], message: forgeOfflineEscapeMessage },
          ],
        },
      ],
    },
  },
  {
    files: ["static/main/src/forge-offline/*/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [forgeOfflineBridgeTypesOnly],
          patterns: [
            {
              group: ["@forge/bridge/*"],
              message: forgeOfflineBridgeTypesOnly.message,
            },
            { group: ["../../*", "../.."], message: forgeOfflineEscapeMessage },
          ],
        },
      ],
    },
  },
  {
    // ranking/ is the pure ranking engine (epic §1): no React, no Atlaskit, no
    // Forge and no Jira access, so it can be unit-tested in plain Node.
    files: ["static/main/src/ranking/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "react", message: rankingPureMessage },
            { name: "react-dom", message: rankingPureMessage },
            { name: "@forge/bridge", message: rankingPureMessage },
          ],
          patterns: [
            {
              group: ["@forge/*", "@atlaskit/*", "react/*", "react-dom/*"],
              message: rankingPureMessage,
            },
            {
              regex: "^(\\.\\./)+(forge|forge-offline|jira)(/|$)",
              message: rankingPureMessage,
            },
          ],
        },
      ],
    },
  },
  {
    // jira/ and storage/ take a ForgeClient (or its requestJira) as a
    // parameter, so they may name @forge/bridge types but never import it.
    files: ["static/main/src/{jira,storage}/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@forge/bridge",
              allowTypeImports: true,
              message: bridgeTypesOnlyMessage,
            },
          ],
          patterns: [
            { group: ["@forge/bridge/*"], message: bridgeTypesOnlyMessage },
          ],
        },
      ],
    },
  },
  {
    // Offline mode bundles src/userDocuments.ts into the browser, and Vite
    // would resolve @forge/* from the root node_modules, so keep it Forge-free.
    files: ["src/userDocuments.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@forge/*"],
              message:
                "src/userDocuments.ts is imported by the offline browser bundle; inject Forge services from src/index.ts instead.",
            },
          ],
        },
      ],
    },
  },
  {
    rules: {
      // Options mirror the old eslint-config-react-app behaviour.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { args: "none", ignoreRestSiblings: true, caughtErrors: "none" },
      ],
      "@typescript-eslint/no-unused-expressions": [
        "error",
        {
          allowShortCircuit: true,
          allowTernary: true,
          allowTaggedTemplates: true,
        },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": "error",
    },
  },
  {
    // App code doesn't log. The offline harness writes through its logger
    // (forge-offline/log.ts, the one place allowed to call console), and its
    // tests spy on console directly. e2e/ isn't a frontend file, so Playwright
    // specs are unaffected.
    files: frontendFiles,
    ignores: [
      "static/main/src/forge-offline/log.ts",
      "static/main/src/forge-offline/__tests__/**",
    ],
    rules: { "no-console": "error" },
  },
  prettier
);
