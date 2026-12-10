// The typed contract between the renderer and the main process. The preload
// script implements AfterpartyApi with ipcRenderer; main registers a handler for
// every channel. Keeping both sides on these names and types means a renamed
// channel or changed payload is a compile error, not a silent no-op.

import type { AppState, AppsState, DriveInfo, ScanEvent, SystemInfo, TrashOutcome, TrashRequest } from './types'

export const IPC = {
  getState: 'state:get',
  listDrives: 'drives:list',
  pickFolder: 'dialog:pick-folder',
  startScan: 'scan:start',
  rescan: 'scan:rescan',
  cancelScan: 'scan:cancel',
  reveal: 'item:reveal',
  copyPath: 'item:copy-path',
  trash: 'item:trash',
  getApps: 'apps:get',
  measureApps: 'apps:measure',
  getSystemInfo: 'system:get',
  copyText: 'share:copy-text',
  saveImage: 'share:save-image',
  scanEvent: 'scan:event',
  appsEvent: 'apps:event'
} as const

export interface AfterpartyApi {
  getState(): Promise<AppState>
  listDrives(): Promise<DriveInfo[]>
  pickFolder(): Promise<string | null>
  startScan(path: string): Promise<void>
  /** Rescan one folder of the current result and merge it in. */
  rescan(path: string): Promise<void>
  cancelScan(): Promise<void>
  reveal(path: string): Promise<void>
  copyPath(path: string): Promise<void>
  /** Shows a native confirm dialog, then moves the item to the Recycle Bin / Trash. */
  trash(req: TrashRequest): Promise<TrashOutcome>
  getApps(): Promise<AppsState>
  measureApps(): Promise<void>
  /** The PC's configuration, read on the first call and kept for the session. */
  getSystemInfo(): Promise<SystemInfo>
  /** Puts text on the clipboard ("Copy specs"). */
  copyText(text: string): Promise<void>
  /** Asks where to save a PNG, then writes it. Resolves to the file path, or null when cancelled. */
  saveImage(png: Uint8Array, name: string): Promise<string | null>
  onScanEvent(cb: (e: ScanEvent) => void): () => void
  onAppsEvent(cb: (s: AppsState) => void): () => void
}

/**
 * Moving to the trash is refused while a scan runs: the scan in flight would
 * overwrite the update with a result that still contains the item. Main
 * enforces this in the trash handler; the renderer applies the same rule to
 * the button and the Delete key.
 */
export const TRASH_DURING_SCAN_MESSAGE = 'Wait for the scan to finish before moving items to the trash.'
