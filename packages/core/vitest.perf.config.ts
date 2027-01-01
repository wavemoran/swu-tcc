import { defineConfig } from 'vitest/config';

/** Timing tests run alone and without coverage, which alone makes the engine about 3x slower. */
export default defineConfig({
  test: { include: ['test/perf.test.ts'] },
});
