import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    // Fixture trees touch the real filesystem (ACLs, hardlinks, junctions);
    // run files one at a time so they never contend.
    fileParallelism: false
  }
})
