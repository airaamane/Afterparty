// Pure operations on a ScanResult. The main process uses these to apply a
// trash action or merge a rescanned subtree, then persists and broadcasts the
// new result. They are plain functions so they can be unit tested.

import { NodeFlag, type FileEntry, type JunkItem, type ScanNode, type ScanResult, type Share } from './types'
import { isSameOrUnder, joinPath, pathKey } from './paths'
import { addShare, emptyShare, isEmptyShare, shareOrNone } from './share'

export const TOP_FILES_LIMIT = 500

export function nodePath(result: ScanResult, id: number): string {
  const names: string[] = []
  let cur = id
  while (cur > 0) {
    const n = result.nodes[cur]
    if (!n) break
    names.push(n.name)
    cur = n.parent
  }
  let p = result.root
  for (let i = names.length - 1; i >= 0; i--) p = joinPath(p, names[i]!, result.sep)
  return p
}

/** Finds the node for `path`, or the deepest existing ancestor when `deepest`. */
export function findNode(result: ScanResult, path: string, deepest = false): number {
  const { sep, platform } = result
  if (!isSameOrUnder(path, result.root, sep, platform)) return -1
  const rest = path.slice(result.root.length).split(sep).filter(Boolean)
  let cur = 0
  for (const part of rest) {
    const key = pathKey(part, platform)
    const node = result.nodes[cur]!
    let next = -1
    for (const c of node.children) {
      const child = result.nodes[c]!
      if (child.kind !== 'other' && pathKey(child.name, platform) === key) {
        next = c
        break
      }
    }
    if (next < 0) return deepest ? cur : -1
    cur = next
  }
  return cur
}

export function ancestors(result: ScanResult, id: number): number[] {
  const out: number[] = []
  let cur = result.nodes[id]?.parent ?? -1
  while (cur >= 0) {
    out.push(cur)
    cur = result.nodes[cur]!.parent
  }
  return out
}

/** Rebuilds `nodes` from the root so indexes are dense and children sorted. */
export function compactNodes(result: ScanResult, replace?: Map<number, { nodes: ScanNode[] }>): ScanNode[] {
  const out: ScanNode[] = []
  const visit = (srcNodes: ScanNode[], id: number, parent: number, nameOverride?: string): number => {
    const src = srcNodes[id]!
    const idx = out.length
    const copy: ScanNode = { ...src, name: nameOverride ?? src.name, parent, children: [] }
    out.push(copy)
    const kids = src.children
      .map((c) => srcNodes[c]!)
      .map((n, i) => ({ n, c: src.children[i]! }))
      .sort((a, b) => b.n.alloc - a.n.alloc)
    for (const { c } of kids) {
      const sub = srcNodes === result.nodes ? replace?.get(c) : undefined
      if (sub) copy.children.push(visit(sub.nodes, 0, idx, srcNodes[c]!.name))
      else copy.children.push(visit(srcNodes, c, idx))
    }
    return idx
  }
  if (result.nodes.length) visit(result.nodes, 0, -1)
  return out
}

function mergeTopFiles(a: FileEntry[], b: FileEntry[]): FileEntry[] {
  return [...a, ...b].sort((x, y) => y.alloc - x.alloc).slice(0, TOP_FILES_LIMIT)
}

interface Removed {
  alloc: number
  logical: number
  files: number
  dirs: number
  cloudFiles: number
  /** Hardlinked part: still allocated through links elsewhere. */
  shared: Share | undefined
}

/** `shared` plus `delta`*sign, clamped to [0, the node's own totals]. */
function adjustShared(n: { alloc: number; logical: number; files: number; shared?: Share }, delta: Share | undefined, sign: number): void {
  if (isEmptyShare(delta) && !n.shared) return
  const s = addShare(n.shared, delta, sign)
  s.alloc = Math.min(s.alloc, n.alloc)
  s.logical = Math.min(s.logical, n.logical)
  s.files = Math.min(s.files, n.files)
  const kept = shareOrNone(s)
  if (kept) n.shared = kept
  else delete n.shared
}

/**
 * Applies "this path is gone" to the result without rescanning. Returns the
 * new result, or null when the path is unknown to the result.
 */
export function removePath(result: ScanResult, path: string): ScanResult | null {
  const { sep, platform } = result
  const key = pathKey(path, platform)
  const id = findNode(result, path)
  let removed: Removed | null = null
  let anchor: number // node whose subtree shrinks (exclusive of a removed node)
  let fromOther = false

  if (id > 0) {
    const n = result.nodes[id]!
    if (n.kind === 'other') return null
    removed =
      n.kind === 'file'
        ? { alloc: n.alloc, logical: n.logical, files: 1, dirs: 0, cloudFiles: n.cloudFiles, shared: n.shared }
        : { alloc: n.alloc, logical: n.logical, files: n.files, dirs: n.dirs + 1, cloudFiles: n.cloudFiles, shared: n.shared }
    anchor = n.parent
  } else if (id === 0) {
    return null // never remove the scan root itself
  } else {
    // Not a tree node: it lives in some directory's "other" bucket. Its size
    // has to come from the lists that mention it.
    const f = result.topFiles.find((x) => pathKey(x.path, platform) === key)
    const j = result.junk.find((x) => pathKey(x.path, platform) === key)
    if (f) {
      const shared = f.linked ? { alloc: f.alloc, logical: f.logical, files: 1 } : undefined
      removed = { alloc: f.alloc, logical: f.logical, files: 1, dirs: 0, cloudFiles: f.cloud ? 1 : 0, shared }
    } else if (j) removed = { alloc: j.alloc, logical: j.logical, files: j.files, dirs: 1, cloudFiles: 0, shared: j.shared }
    if (!removed) return null
    anchor = findNode(result, path, true)
    if (anchor < 0) return null
    fromOther = true
  }

  const nodes = result.nodes.map((n) => ({ ...n, children: n.children.slice() }))
  const sub = (n: ScanNode) => {
    n.alloc = Math.max(0, n.alloc - removed!.alloc)
    n.logical = Math.max(0, n.logical - removed!.logical)
    n.files = Math.max(0, n.files - removed!.files)
    n.dirs = Math.max(0, n.dirs - removed!.dirs)
    n.cloudFiles = Math.max(0, n.cloudFiles - removed!.cloudFiles)
    adjustShared(n, removed!.shared, -1)
  }
  if (id > 0) {
    const parent = nodes[anchor]!
    parent.children = parent.children.filter((c) => c !== id)
  } else if (fromOther) {
    const parent = nodes[anchor]!
    const otherId = parent.children.find((c) => nodes[c]!.kind === 'other')
    if (otherId !== undefined) {
      const other = nodes[otherId]!
      sub(other)
      if (other.alloc === 0 && other.files === 0 && other.dirs === 0) {
        parent.children = parent.children.filter((c) => c !== otherId)
      }
    }
  }
  for (let cur = anchor; cur >= 0; cur = nodes[cur]!.parent) sub(nodes[cur]!)

  // The removed item's hardlinked files are still allocated through their
  // other links, but which folders now hold them is unknown until the next
  // full scan, so the figures become approximate.
  const next: ScanResult = { ...result, nodes, ...(isEmptyShare(removed.shared) ? {} : { approximate: true }) }
  next.nodes = compactNodes(next)

  const under = (p: string) => isSameOrUnder(p, path, sep, platform)
  next.topFiles = result.topFiles.filter((f) => !under(f.path))
  next.junk = result.junk
    .filter((j) => !under(j.path))
    .map((j) => {
      if (!isSameOrUnder(path, j.path, sep, platform)) return j
      const c: JunkItem = {
        ...j,
        alloc: Math.max(0, j.alloc - removed!.alloc),
        logical: Math.max(0, j.logical - removed!.logical),
        files: Math.max(0, j.files - removed!.files)
      }
      adjustShared(c, removed!.shared, -1)
      return c
    })
    // Emptied junk folders free nothing and are no longer listed (as in the scanner).
    .filter((j) => j.files > 0)
  const keptErrors = result.errors.filter((e) => !under(e.path))
  next.errors = keptErrors
  next.errorCount = Math.max(keptErrors.length, result.errorCount - (result.errors.length - keptErrors.length))
  const root = next.nodes[0]!
  next.stats = {
    ...result.stats,
    alloc: root.alloc,
    logical: root.logical,
    files: root.files,
    dirs: root.dirs,
    cloudFiles: root.cloudFiles
  }
  return next
}

/** Removes the transient `ext` field of a subtree scan. */
function withoutExt<T extends { ext?: Share }>(x: T): T {
  if (!x.ext) return x
  const copy = { ...x }
  delete copy.ext
  return copy
}

/** Per-field factor keep/ext (1 when ext is 0). */
function ratio(keep: Share, ext: Share): Share {
  return {
    alloc: ext.alloc > 0 ? keep.alloc / ext.alloc : 1,
    logical: ext.logical > 0 ? keep.logical / ext.logical : 1,
    files: ext.files > 0 ? keep.files / ext.files : 1
  }
}

/**
 * Scales down the part of a subtree-scan node or junk item that belongs to
 * files with links outside the rescanned folder, keeping the fraction `k`.
 */
function reconcile<T extends { alloc: number; logical: number; files: number; shared?: Share; ext?: Share }>(x: T, k: Share): T {
  const out = withoutExt({ ...x })
  const e = x.ext
  if (!e) return out
  const drop: Share = {
    alloc: Math.round((1 - k.alloc) * e.alloc),
    logical: Math.round((1 - k.logical) * e.logical),
    files: Math.round((1 - k.files) * e.files)
  }
  if (isEmptyShare(drop)) return out
  out.alloc = Math.max(0, out.alloc - drop.alloc)
  out.logical = Math.max(0, out.logical - drop.logical)
  out.files = Math.max(0, out.files - drop.files)
  adjustShared(out, drop, -1)
  return out
}

/**
 * Replaces the subtree at `sub.root` with a fresh scan of it. The path must
 * be a directory node of `result`.
 *
 * Hardlinks: the subtree scan counts every file it sees once, including
 * files whose other links lie outside the folder. The full scan counted each
 * of those either inside the folder or outside it, depending on walk order,
 * and recorded how much it counted inside as the old node's `shared`. The
 * subtree scan reports the same kind of files as `ext`. Only as much as the
 * old result counted inside is kept (per field: bytes, logical bytes, files);
 * the rest is removed proportionally from the nodes that report it. With no
 * change on disk this reproduces every total exactly. When it cannot be exact
 * (only part of the old count is kept, or the folder changed while hardlinks
 * cross its boundary), the result is marked `approximate`.
 */
export function spliceSubtree(result: ScanResult, sub: ScanResult): ScanResult | null {
  const { sep, platform } = result
  const id = findNode(result, sub.root)
  if (id < 0) return null
  if (id === 0) {
    // A rescan of the root is a full scan.
    const full: ScanResult = { ...sub, root: result.root, nodes: sub.nodes.map(withoutExt), junk: sub.junk.map(withoutExt) }
    delete full.approximate
    return full
  }

  const old = result.nodes[id]!
  const ext = sub.nodes[0]!.ext ?? emptyShare()
  const oldShared = old.shared ?? emptyShare()
  const keep: Share = {
    alloc: Math.min(ext.alloc, oldShared.alloc),
    logical: Math.min(ext.logical, oldShared.logical),
    files: Math.min(ext.files, oldShared.files)
  }
  const k = ratio(keep, ext)
  // What deleting the folder frees does not depend on which link was counted
  // first, so a difference means the folder changed on disk. With hardlinks
  // crossing its boundary, the old attribution then no longer applies.
  const subRoot = sub.nodes[0]!
  const changed =
    subRoot.alloc - ext.alloc !== old.alloc - oldShared.alloc ||
    subRoot.logical - ext.logical !== old.logical - oldShared.logical ||
    subRoot.files - ext.files !== old.files - oldShared.files
  const fields = ['alloc', 'logical', 'files'] as const
  const unsure = !isEmptyShare(ext) && (changed || fields.some((f) => ext[f] > 0 && oldShared[f] > 0 && ext[f] !== oldShared[f]))
  const subNodes = sub.nodes.map((n) => reconcile(n, k))
  const subJunk = sub.junk.map((j) => reconcile(j, k))

  const fresh = subNodes[0]!
  const d = {
    alloc: fresh.alloc - old.alloc,
    logical: fresh.logical - old.logical,
    files: fresh.files - old.files,
    dirs: fresh.dirs - old.dirs,
    cloudFiles: fresh.cloudFiles - old.cloudFiles
  }
  // What changed in the folder's hardlinked part changes its ancestors' too.
  const dShared: Share = {
    alloc: (fresh.shared?.alloc ?? 0) - oldShared.alloc,
    logical: (fresh.shared?.logical ?? 0) - oldShared.logical,
    files: (fresh.shared?.files ?? 0) - oldShared.files
  }
  const applyDelta = (n: { alloc: number; logical: number; files: number; shared?: Share }): void => {
    n.alloc += d.alloc
    n.logical += d.logical
    n.files += d.files
    adjustShared(n, dShared, 1)
  }
  const nodes = result.nodes.map((n) => ({ ...n }))
  for (const a of ancestors(result, id)) {
    const n = nodes[a]!
    applyDelta(n)
    n.dirs += d.dirs
    n.cloudFiles += d.cloudFiles
    if (fresh.flags & (NodeFlag.HasErrors | NodeFlag.Unreadable)) n.flags |= NodeFlag.HasErrors
  }
  // Keep the junk flag the original scan derived from the parent's context.
  subNodes[0]!.flags = (subNodes[0]!.flags & ~NodeFlag.Junk) | (old.flags & NodeFlag.Junk)

  const next: ScanResult = { ...result, nodes }
  if (unsure) next.approximate = true
  next.nodes = compactNodes(next, new Map([[id, { nodes: subNodes }]]))

  const under = (p: string) => isSameOrUnder(p, sub.root, sep, platform)
  next.topFiles = mergeTopFiles(result.topFiles.filter((f) => !under(f.path)), sub.topFiles)
  // Junk items that contain the rescanned folder grow or shrink with it.
  const kept = result.junk
    .filter((j) => !under(j.path))
    .map((j) => {
      if (!isSameOrUnder(sub.root, j.path, sep, platform)) return j
      const c = { ...j }
      applyDelta(c)
      return c
    })
  // A rescanned junk folder itself: the subtree scan has no record of its
  // parent, so keep what the full scan derived from the project around it.
  const keyOf = (p: string) => pathKey(p, platform)
  const before = new Map(result.junk.filter((j) => under(j.path)).map((j) => [keyOf(j.path), j]))
  const merged = subJunk.map((j) => {
    const prev = before.get(keyOf(j.path))
    if (!prev || prev.kind !== j.kind || keyOf(j.path) !== keyOf(sub.root)) return j
    const c: JunkItem = { ...j }
    if (prev.projectPath !== undefined) c.projectPath = prev.projectPath
    if (j.kind === 'node_modules') c.mtime = prev.mtime
    if (prev.managed) c.managed = true
    return c
  })
  next.junk = [...kept, ...merged].filter((j) => j.files > 0).sort((a, b) => b.alloc - a.alloc)
  const keptErrors = result.errors.filter((e) => !under(e.path))
  next.errors = [...keptErrors, ...sub.errors]
  next.errorCount = Math.max(
    next.errors.length,
    result.errorCount - (result.errors.length - keptErrors.length) + sub.errorCount
  )
  const root = next.nodes[0]!
  next.stats = {
    ...result.stats,
    alloc: root.alloc,
    logical: root.logical,
    files: root.files,
    dirs: root.dirs,
    cloudFiles: root.cloudFiles
  }
  return next
}
