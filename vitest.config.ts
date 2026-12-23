import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Default unit/logic suite. Fast, no Docker required.
// Docker-dependent end-to-end checks live in vitest.integration.config.ts.
export default defineConfig({
  plugins: [react()],
  test: {
    include: ['apps/api/src/**/*.test.ts', 'apps/web/src/**/*.test.{ts,tsx}', 'test/**/*.test.ts'],
    // [TIMING-POOL] The timing- and load-sensitive tests run in a SEPARATE, sequential pass
    // (vitest.timing.config.ts), NOT here — under this parallel run the machine is saturated, so a
    // wall-clock measurement inflates (password, share-referral) or a CPU-heavy scrypt signup request
    // fails outright and returns a non-JSON body (inventory-share). Both are false reds from load, not
    // code — and a timing test contending with the whole suite isn't measuring what it thinks it is.
    // `npm test` runs that pass right after this one, alone, so they still gate. Assertions unchanged.
    exclude: [
      '**/node_modules/**',
      'test/integration/**',
      'apps/api/src/services/auth/password.test.ts',
      'apps/api/src/http/share-referral.test.ts',
      'apps/api/src/http/inventory-share.test.ts',
      'apps/api/src/http/auth-reset.test.ts',
      // [TIMING-POOL] brief.test.ts boots fresh servers and does several real scrypt SIGNUPS per test;
      // same scrypt-starvation class as auth-reset — under the saturated parallel run a starved signup
      // intermittently times out (seen: 20s+). Same assertions, run serialized in the timing pool.
      'apps/api/src/http/brief.test.ts',
      // [TIMING-POOL] concurrent-leak-detection.test.ts boots a fresh server and runs TWO accounts'
      // scrypt signups + CONCURRENT extractions against it — the same load-starvation class. Passes in
      // ~0.1–0.2s solo and in a normal full run, but under a heavily-contended parallel pass it was
      // starved to the 20s timeout. Same assertions + timeout, run serialized in the timing pool.
      'apps/api/src/http/concurrent-leak-detection.test.ts',
    ],
    // Node by default (API + web logic); web COMPONENT tests (.test.tsx) and the
    // marketing DOM tests (referral pass-through, RTL, a11y — now inside the PWA
    // at src/marketing) run in jsdom.
    environment: 'node',
    environmentMatchGlobs: [
      ['apps/web/src/**/*.test.tsx', 'jsdom'],
      ['apps/web/src/marketing/**/*.test.ts', 'jsdom'],
    ],
    setupFiles: ['apps/web/src/test-setup.ts'],
    // scrypt password hashing across many parallel signup tests is CPU-heavy;
    // give a generous ceiling so a cold, contended run doesn't flake.
    testTimeout: 20_000,
    // [P105 · owner, Prompt 98] At most 5 test files at once. The suite (800 files, most booting a server and hashing
    // passwords) overloads a 10-core laptop at the default of one worker per core: tests that pass alone then hit their
    // time limits. Five keeps the full run reliable; no test and no time limit is changed. VITEST_MAX_WORKERS overrides.
    maxWorkers: Number(process.env.VITEST_MAX_WORKERS) || 5,
    minWorkers: 1,
  },
});
