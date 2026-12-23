import os from 'node:os';
import { defineConfig } from 'vitest/config';

const jobs = Number(process.env.QC_JOBS) || Math.max(1, Math.min(os.cpus().length, 8));

export default defineConfig({
  test: {
    include: ['tests/**/*.test.mjs'],
    testTimeout: 30 * 60 * 1000,
    hookTimeout: 10 * 60 * 1000,
    maxConcurrency: jobs,
    // one vitest worker per file; concurrency comes from test.concurrent inside the regression files
    fileParallelism: false,
    reporters: process.env.CI ? ['default', 'junit'] : ['default'],
    outputFile: { junit: 'tests/.runs/junit.xml' },
  },
});
