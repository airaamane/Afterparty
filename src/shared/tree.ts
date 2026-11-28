// Pure operations on a ScanResult. The main process uses these to apply a
// trash action or merge a rescanned subtree, then persists and broadcasts the
// new result. They are plain functions so they can be unit tested.

import { NodeFlag, type FileEntry, type ScanNode, type ScanResult } from './types'
import { isSameOrUnder, joinPath, pathKey } from './paths'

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
        ? { alloc: n.alloc, logical: n.logical, files: 1, dirs: 0, cloudFiles: n.cloudFiles }
        : { alloc: n.alloc, logical: n.logical, files: n.files, dirs: n.dirs + 1, cloudFiles: n.cloudFiles }
    anchor = n.parent
  } else if (id === 0) {
    return null // never remove the scan root itself
  } else {
    // Not a tree node: it lives in some directory's "other" bucket. Its size
    // has to come from the lists that mention it.
    const f = result.topFiles.find((x) => pathKey(x.path, platform) === key)
    const j = result.junk.find((x) => pathKey(x.path, platform) === key)
    if (f) removed = { alloc: f.alloc, logical: f.logical, files: 1, dirs: 0, cloudFiles: f.cloud ? 1 : 0 }
    else if (j) removed = { alloc: j.alloc, logical: j.logical, files: j.files, dirs: 1, cloudFiles: 0 }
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

  const next: ScanResult = { ...result, nodes }
  next.nodes = compactNodes(next)

  const under = (p: string) => isSameOrUnder(p, path, sep, platform)
  next.topFiles = result.topFiles.filter((f) => !under(f.path))
  next.junk = result.junk
    .filter((j) => !under(j.path))
    .map((j) =>
      isSameOrUnder(path, j.path, sep, platform)
        ? {
            ...j,
            alloc: Math.max(0, j.alloc - removed!.alloc),
            logical: Math.max(0, j.logical - removed!.logical),
            files: Math.max(0, j.files - removed!.files)
          }
        : j
    )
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

/**
 * Replaces the subtree at `sub.root` with a fresh scan of it. The path must
 * be a directory node of `result`.
 */
export function spliceSubtree(result: ScanResult, sub: ScanResult): ScanResult | null {
  const { sep, platform } = result
  const id = findNode(result, sub.root)
  if (id < 0) return null
  if (id === 0) return { ...sub, root: result.root }

  const old = result.nodes[id]!
  const fresh = sub.nodes[0]!
  const d = {
    alloc: fresh.alloc - old.alloc,
    logical: fresh.logical - old.logical,
    files: fresh.files - old.files,
    dirs: fresh.dirs - old.dirs,
    cloudFiles: fresh.cloudFiles - old.cloudFiles
  }
  const nodes = result.nodes.map((n) => ({ ...n }))
  for (const a of ancestors(result, id)) {
    const n = nodes[a]!
    n.alloc += d.alloc
    n.logical += d.logical
    n.files += d.files
    n.dirs += d.dirs
    n.cloudFiles += d.cloudFiles
    if (fresh.flags & (NodeFlag.HasErrors | NodeFlag.Unreadable)) n.flags |= NodeFlag.HasErrors
  }
  const subNodes = sub.nodes.map((n) => ({ ...n }))
  // Keep the junk flag the original scan derived from the parent's context.
  subNodes[0]!.flags = (subNodes[0]!.flags & ~NodeFlag.Junk) | (old.flags & NodeFlag.Junk)

  const next: ScanResult = { ...result, nodes }
  next.nodes = compactNodes(next, new Map([[id, { nodes: subNodes }]]))

  const under = (p: string) => isSameOrUnder(p, sub.root, sep, platform)
  next.topFiles = mergeTopFiles(result.topFiles.filter((f) => !under(f.path)), sub.topFiles)
  next.junk = [...result.junk.filter((j) => !under(j.path)), ...sub.junk]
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
