// Internal protocol between the scan coordinator and its reader threads, and
// between the main process and the coordinator.

import type { ScanProgress, ScanResult } from '@shared/types'

/** A request to list one directory. Paths are display paths (no \\?\ prefix). */
export interface ReadJob {
  path: string
  /** Files at least this large (alloc) are returned individually. 0 = none. */
  threshold: number
  /** Volume allocation unit in bytes, 0 when unknown. */
  clusterSize: number
}

export interface FileRec {
  name: string
  alloc: number
  logical: number
  mtime: number
  cloud: boolean
  /** Set when the file has more than one hardlink: volume + file id. */
  key?: string
}

export interface SubDirRec {
  name: string
  mtime: number
}

export interface HardlinkRec {
  key: string
  name: string
  /** Total number of links the file system reports for the file. */
  nlink: number
  alloc: number
  logical: number
  cloud: boolean
}

export interface DirListing {
  /** Set when the directory itself could not be listed. */
  error?: string
  dirs: SubDirRec[]
  files: number
  alloc: number
  logical: number
  /** Newest last-write time among direct files (0 when none). */
  maxMtime: number
  cloudFiles: number
  cloudLogical: number
  /** Symlinks / junctions / mount points that were not followed. */
  links: number
  /** Largest files of this directory plus every file >= threshold. */
  big: FileRec[]
  /** Direct files with nlink > 1 (already included in the totals above). */
  hard: HardlinkRec[]
  /** WSL / Docker disk images. */
  special: FileRec[]
  /** Bitmask of project marker files seen (see markers.ts). */
  markers: number
  /** Entries that exist but whose size could not be determined. */
  entryErrors: { name: string; code: string }[]
  logicalFallback: number
  statFallback: number
}

export interface CachePathRule {
  path: string
  label: string
}

export interface ScanOptions {
  root: string
  platform: string
  sep: '/' | '\\'
  /** Known package-manager cache folders (absolute display paths). */
  caches: CachePathRule[]
  /**
   * Folders whose contents belong to installed apps/tools. Junk found below
   * them (except caches) is flagged `managed`. Also: any dot-folder directly
   * in `home`.
   */
  managedRoots: string[]
  home: string
  /** The scan root lies inside an already detected junk item. */
  insideJunk: boolean
  /** Max nodes (dirs + file leaves) kept in the result tree. */
  nodeBudget: number
  topFiles: number
  maxErrors: number
  /** Number of reader threads (bounded concurrency). */
  concurrency: number
  /** Only totals are needed (app size measurement). */
  measureOnly: boolean
  /**
   * Subtree rescan: also report, per node and junk item, the part whose
   * files have hardlinks outside the scan root (ScanNode.ext).
   */
  withExt?: boolean
  /** Testing: force the handle-based stat fallback on Windows. */
  forceHandleStat?: boolean
}

export type MainToWorker =
  | { type: 'scan'; options: ScanOptions }
  | { type: 'measure'; options: ScanOptions; paths: string[] }
  | { type: 'cancel' }

export interface MeasureOutcome {
  path: string
  alloc: number
  logical: number
  files: number
  errors: number
  error?: string
}

export type WorkerToMain =
  | { type: 'progress'; progress: ScanProgress }
  | { type: 'done'; result: ScanResult }
  | { type: 'measured'; outcome: MeasureOutcome; index: number }
  | { type: 'measure-done' }
  | { type: 'cancelled' }
  | { type: 'failed'; message: string }

export type CoordinatorToReader = { id: number; job: ReadJob; forceHandleStat?: boolean }
export type ReaderToCoordinator = { id: number; listing: DirListing }
