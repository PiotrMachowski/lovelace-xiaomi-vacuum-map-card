import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        environment: "happy-dom",
        include: ["test/**/*.test.ts"],
        setupFiles: ["test/harness/setup.ts"],
        clearMocks: true,
        restoreMocks: true,
        // A mount helper that never settles is a harness bug, not a slow test. Fail fast and loud.
        testTimeout: 10000,
        hookTimeout: 10000,
        reporters: ["default"],
        // Files tests read at runtime rather than import are invisible to `vitest --changed`
        // (scripts/verify --changed); a change to one of them re-runs the whole suite.
        forceRerunTriggers: [
            "**/package.json",
            "**/{vitest,vite}.config.*",
            "**/test/fixtures/**",
            "**/test/e2e/support/*.cjs",
            "**/src/localize/languages/**",
            "**/src/model/generators/platform_templates/**",
            "**/.agents/skills/report-problem/**",
        ],
    },
});
