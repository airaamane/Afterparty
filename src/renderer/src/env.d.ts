/// <reference types="svelte" />
/// <reference types="vite/client" />

import type { DiskLensApi } from '@shared/ipc'

declare global {
  interface Window {
    /** Exposed by src/preload/index.ts via contextBridge. */
    disklens: DiskLensApi
  }
}
