import { defineConfig } from 'vitest/config';

// Every test opens real pages in Chrome. On a small computer, as in CI, too many at once make each other run out of time.
export default defineConfig({ test: { testTimeout: 20_000, maxWorkers: process.env.CI ? 2 : undefined } });
