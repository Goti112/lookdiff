import { defineConfig } from 'vitest/config';

// Every test opens real pages in Chrome. On a small computer, too many at once make each other run out of time.
// The Macs of GitHub draw without a graphics card and take four times as long.
const ci = !!process.env.CI, mac = process.platform === 'darwin';
export default defineConfig({ test: { testTimeout: 20_000, hookTimeout: 60_000, maxWorkers: ci ? mac ? 1 : 2 : undefined, maxConcurrency: ci && mac ? 2 : 5 } });
