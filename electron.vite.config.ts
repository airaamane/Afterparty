import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: {
      rolldownOptions: {
        // The scan worker is a separate entry so it can be loaded with
        // `new Worker(path)` from the main process (and from itself, for the
        // reader pool). It lands next to index.js as out/main/scan-worker.js.
        input: {
          index: resolve('src/main/index.ts'),
          'scan-worker': resolve('src/main/scanner/worker.ts')
        }
      }
    }
  },
  preload: {
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  renderer: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [svelte()]
  }
})
