// Types shared by the main process, the scan worker, the preload bridge and
// the renderer. Everything here must be structured-clone friendly (plain
// objects, arrays, numbers, strings) because it crosses worker and IPC
// boundaries.

export type NodeKind = 'dir' | 'file' | 'other'

/** Bit flags stored on ScanNode.flags. */
export const NodeFlag = {
  /** The directory itself could not be listed (permission denied, etc.). */
  Unreadable: 1,
  /** Something below this directory could not be read. */
  HasErrors: 2,
  /** File is a cloud-only placeholder (or a dir contains some). */
  Cloud: 4,
  /** The node is a detected developer-junk item (node_modules, dist, ...). */
  Junk: 8
} as const

/**
 * Part of a node's counted size that belongs to hardlinked files: bytes,
 * logical bytes and number of files.
 */
export interface Share {
  alloc: number
  logical: number
  files: number
}

/**
 * One node of the (pruned) result tree. Directories are kept when they are
 * among the largest `nodeBudget` items of the scan; everything smaller is
 * rolled into one `other` node per directory. Files appear as leaves only when
 * they are large enough to matter in the treemap.
 */
export interface ScanNode {
  name: string
  kind: NodeKind
  /** Index of the parent in ScanResult.nodes, -1 for the root. */
  parent: number
  /** Child indexes, sorted by `alloc` descending. */
  children: number[]
  /** Bytes allocated on disk ("size on disk"), aggregated for directories. */
  alloc: number
  /** Logical (apparent) bytes, aggregated for directories. */
  logical: number
  /** Number of files at or below this node (hardlinks counted once). */
  files: number
  /** Number of directories below this node (not counting itself). */
  dirs: number
  /** Last write time in ms since epoch (newest file for `other`). */
  mtime: number
  flags: number
  /** Cloud-only placeholder files at or below this node. */
  cloudFiles: number
  /**
   * The part of this node's counted size that belongs to hardlinked files
   * with at least one link outside this node. Deleting the node does not
   * free it: `alloc - shared.alloc` is what deleting it gives back.
   * Omitted when zero.
   */
  shared?: Share
  /**
   * Only in results of a subtree rescan, consumed by spliceSubtree: the part
   * counted here whose files have links outside the rescanned folder.
   */
  ext?: Share
}

export interface FileEntry {
  path: string
  alloc: number
  logical: number
  mtime: number
  cloud: boolean
  /** The file has other hardlinks: deleting this name frees nothing. */
  linked?: boolean
}

export type JunkKind = 'node_modules' | 'venv' | 'build' | 'cache' | 'image'

export interface JunkItem {
  kind: JunkKind
  /** Human label: "node_modules", "dist", "npm cache", "WSL disk image", ... */
  label: string
  path: string
  alloc: number
  logical: number
  files: number
  /**
   * For node_modules: newest file in the owning project, ignoring junk
   * folders. For everything else: newest file inside the item.
   */
  mtime: number
  /** node_modules only: the directory that owns it. */
  projectPath?: string
  /**
   * Lives inside an installed app or tool (Program Files, AppData, a dot
   * folder in home...). Shown, but not counted as reclaimable: deleting it
   * would break that app.
   */
  managed?: boolean
  /** As ScanNode.shared: counted here but still allocated after deleting it. */
  shared?: Share
  /** As ScanNode.ext (subtree rescans only). */
  ext?: Share
}

export interface ScanError {
  path: string
  /** Short code such as EACCES, EPERM, ENOENT, EBUSY or a Win32 number. */
  code: string
}

export interface ScanStats {
  alloc: number
  logical: number
  files: number
  dirs: number
  /** Cloud-only placeholders (count, and the logical bytes they represent). */
  cloudFiles: number
  cloudLogical: number
  /** Symlinks, junctions and mount points that were seen and not followed. */
  links: number
  /** Extra hardlinks to an already-counted file (skipped). */
  hardlinkDupes: number
  hardlinkDupeBytes: number
  hardlinkDupeLogical: number
  /** Files whose allocation was unknown and were counted at logical size. */
  logicalFallbackFiles: number
  /** Windows: per-file query failed, directory-entry sizes used instead. */
  statFallbackFiles: number
  durationMs: number
}

export interface ScanResult {
  version: 2
  /** Absolute path of the scanned folder, as the user sees it. */
  root: string
  sep: '/' | '\\'
  platform: string
  startedAt: number
  finishedAt: number
  /** Cluster/allocation unit of the volume, when known. */
  clusterSize: number | null
  nodes: ScanNode[]
  /** The largest files of the scan, at most 500, sorted by alloc. */
  topFiles: FileEntry[]
  junk: JunkItem[]
  /** First N "could not read" entries; errorCount has the true total. */
  errors: ScanError[]
  errorCount: number
  stats: ScanStats
  /**
   * Set when an in-place update (subtree rescan, trash) could not keep every
   * figure exact because of hardlinks; cleared by the next full scan.
   */
  approximate?: boolean
}

export interface ScanProgress {
  files: number
  dirs: number
  alloc: number
  logical: number
  errors: number
  /** Directories discovered but not read yet. */
  pending: number
  currentPath: string
  elapsedMs: number
}

export interface DriveInfo {
  path: string
  label: string
  total: number | null
  free: number | null
}

export interface ScanStatus {
  running: boolean
  target: string | null
  /** True when the running scan is a subtree rescan merged into the result. */
  subtree: boolean
  progress: ScanProgress | null
}

export interface AppState {
  platform: string
  home: string
  result: ScanResult | null
  /** Where the cached result came from, if it was loaded from disk. */
  cachedAt: number | null
  status: ScanStatus
}

export type ScanEvent =
  | { type: 'started'; target: string; subtree: boolean }
  | { type: 'progress'; progress: ScanProgress }
  | { type: 'done'; result: ScanResult }
  | { type: 'cancelled' }
  | { type: 'failed'; message: string }
  /** The result changed without a scan (trash, subtree merge). */
  | { type: 'updated'; result: ScanResult }

export interface TrashRequest {
  path: string
  kind: 'dir' | 'file'
}

export type TrashOutcome =
  | { ok: true }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; message: string }

export type AppSizeSource = 'measured' | 'estimate' | 'none'

export interface InstalledApp {
  id: string
  name: string
  version: string | null
  publisher: string | null
  installDate: string | null
  location: string | null
  /** True when the location was inferred (e.g. from the icon path). */
  locationInferred: boolean
  /** Registry EstimatedSize (bytes) or similar vendor-reported size. */
  estimate: number | null
  measuredAlloc: number | null
  measuredFiles: number | null
  /** Several apps report the same install location. */
  sharedLocation: boolean
  measureError: string | null
  source: string
}

export interface AppsState {
  apps: InstalledApp[]
  measuring: boolean
  measuredAt: number | null
  /** Index of the app being measured, for progress display. */
  progress: { done: number; total: number; current: string | null } | null
  note: string | null
}

/** What Windows (or, elsewhere, Node's os module) reports about this PC. */
export interface SystemInfo {
  os: { name: string; version?: string; arch?: string }
  computer?: { maker?: string; model?: string; board?: string; bios?: string; biosDate?: string }
  cpus: { name: string; cores?: number; threads?: number; maxMHz?: number; l2KB?: number; l3KB?: number }[]
  memory: { total: number; type?: string; sticks: { slot?: string; size: number; mts?: number; maker?: string; part?: string }[] }
  gpus: { name: string; memory?: number; driver?: string; driverDate?: string }[]
  /** Physical pixels (size × scale factor). */
  displays: { width: number; height: number; hz?: number; scale?: number; primary?: boolean }[]
  disks: { model: string; media?: string; bus?: string; size: number }[]
  /** Set when Windows could not be queried; the rest is the os fallback. */
  note?: string
}
