import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    clearMocks: true,
    coverage: {
      provider: "v8",
      include: ["static/main/src/**/*.{ts,tsx}", "src/**/*.ts"],
      exclude: [
        "**/offline-fixtures/**",
        "**/test-support/**",
        "**/fixtures.ts",
        "**/*.d.ts",
        "**/__tests__/**",
        "**/e2e/**",
      ],
      reporter: ["text-summary", "lcov"],
      // Measured floors (rounded down); `npm test` runs with coverage, so the
      // gate fails if coverage drops below these. Raise them as tests land.
      thresholds: {
        lines: 95,
        branches: 88,
        functions: 93,
        statements: 95,
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: "resolver",
          environment: "node",
          include: ["src/**/*.test.ts"],
        },
      },
      {
        // Reuses the app's Vite config (react plugin etc.); its imports resolve
        // from static/main/node_modules. Extending a file (not `true`) doesn't
        // inherit the root `test` options, hence globals/clearMocks repeated.
        extends: "./static/main/vite.config.ts",
        root: "./static/main",
        test: {
          globals: true,
          clearMocks: true,
          name: "ui",
          environment: "jsdom",
          include: ["src/**/*.test.{ts,tsx}"],
          setupFiles: ["./src/setupTests.ts"],
        },
      },
    ],
  },
});
