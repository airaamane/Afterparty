// The scan coordinator: walks the tree through a ReaderPool with bounded
// concurrency, aggregates everything in memory as compact per-directory
// records (never per-file), and finally emits a pruned ScanResult.
//
// Memory: one DirRec per directory plus at most KEEP_PER_DIR file records for
// directories that have large files, a TopN heap of files, and a Set of
// file ids for files with more than one hardlink. Millions of small files
// cost nothing beyond their directory's counters.

import { NodeFlag, type FileEntry, type JunkItem, type JunkKind, type ScanError, type ScanNode, type ScanProgress, type ScanResult } from '@shared/types'
import { joinPath, parentPath, pathKey, baseName, isSameOrUnder } from '@shared/paths'
import { TopN } from './heap'
import { KEEP_PER_DIR } from './listing'
import { Marker } from './markers'
import type { DirListing, FileRec, ScanOptions } from './protocol'
import type { ReaderPool } from './pool'

interface JunkTag {
  kind: JunkKind
  label: string
}

interface DirRec {
  name: string
  parent: DirRec | null
  idx: number
  ownAlloc: number
  ownLogical: number
  ownFiles: number
  ownCloud: number
  alloc: number
  logical: number
  files: number
  dirs: number
  cloudFiles: number
  /** Last write time of the directory entry itself. */
  mtime: number
  /** Newest file directly inside, then aggregated over the subtree. */
  newest: number
  /** Like newest, but ignoring junk subtrees (project activity). */
  projNewest: number
  children: DirRec[]
  big: FileRec[] | null
  markers: number
  flags: number
  junk: JunkTag | null
  inJunk: boolean
}

type TopFile = FileEntry

export class CancelledError extends Error {
  constructor() {
    super('cancelled')
  }
}

/** Files smaller than total/FILE_LEAF_DIVISOR are never kept as tree leaves. */
const FILE_LEAF_DIVISOR = 200_000

const CONDA_ENVS_DIR = 'envs'

export class Scanner {
  private recs: DirRec[] = []
  private stack: DirRec[] = []
  private top: TopN<TopFile>
  private seenLinks = new Set<string>()
  private errors: ScanError[] = []
  private errorCount = 0
  private cancelled = false
  private inflight = 0
  private currentPath = ''
  private startedAt = Date.now()
  private clusterSize = 0
  private cacheByKey = new Map<string, string>()
  private cacheBaseNames = new Set<string>()
  private managedKeys: string[]
  private specials: JunkItem[] = []
  private totals = { files: 0, alloc: 0, logical: 0, cloudFiles: 0, cloudLogical: 0, links: 0, hardDupes: 0, hardDupeBytes: 0, hardDupeLogical: 0, logicalFallback: 0, statFallback: 0 }

  constructor(
    private readonly opts: ScanOptions,
    private readonly pool: ReaderPool
  ) {
    this.top = new TopN<TopFile>(opts.topFiles)
    this.managedKeys = opts.managedRoots
    for (const c of opts.caches) {
      this.cacheByKey.set(pathKey(c.path, opts.platform), c.label)
      this.cacheBaseNames.add(baseName(c.path, opts.sep).toLowerCase())
    }
  }

  cancel(): void {
    this.cancelled = true
  }

  progress(): ScanProgress {
    return {
      files: this.totals.files,
      dirs: Math.max(0, this.recs.length - 1),
      alloc: this.totals.alloc,
      logical: this.totals.logical,
      errors: this.errorCount,
      pending: this.stack.length + this.inflight,
      currentPath: this.currentPath,
      elapsedMs: Date.now() - this.startedAt
    }
  }

  async run(): Promise<ScanResult> {
    this.startedAt = Date.now()
    const { root, platform } = this.opts
    if (platform === 'win32') {
      const k = await import('../win32/kernel32')
      const vol = k.volumeRoot(root)
      this.clusterSize = vol ? k.clusterSize(vol) : 0
    }

    const rootRec = this.newRec(root, null, 0)
    rootRec.inJunk = this.opts.insideJunk
    // The root's own junk status depends on its parent's markers (rescanning
    // a node_modules or dist folder directly).
    const parent = parentPath(root, this.opts.sep)
    if (!this.opts.measureOnly && parent && parent !== root && !rootRec.inJunk) {
      const pl = await this.pool.read({ path: parent, threshold: 0, clusterSize: this.clusterSize })
      rootRec.junk = this.classify(baseName(root, this.opts.sep), pl.error ? 0 : pl.markers, root)
    }
    this.stack.push(rootRec)
    await this.walk()
    if (this.cancelled) throw new CancelledError()
    return this.finalize()
  }

  // ---------------------------------------------------------------- walking

  private newRec(name: string, parent: DirRec | null, mtime: number): DirRec {
    const r: DirRec = {
      name,
      parent,
      idx: this.recs.length,
      ownAlloc: 0,
      ownLogical: 0,
      ownFiles: 0,
      ownCloud: 0,
      alloc: 0,
      logical: 0,
      files: 0,
      dirs: 0,
      cloudFiles: 0,
      mtime,
      newest: 0,
      projNewest: 0,
      children: [],
      big: null,
      markers: 0,
      flags: 0,
      junk: null,
      inJunk: false
    }
    this.recs.push(r)
    if (parent) parent.children.push(r)
    return r
  }

  private pathOf(rec: DirRec): string {
    if (!rec.parent) return rec.name
    const names: string[] = []
    let cur: DirRec | null = rec
    while (cur && cur.parent) {
      names.push(cur.name)
      cur = cur.parent
    }
    let p = cur!.name
    for (let i = names.length - 1; i >= 0; i--) p = joinPath(p, names[i]!, this.opts.sep)
    return p
  }

  private walk(): Promise<void> {
    const limit = Math.max(1, this.pool.size * 2)
    return new Promise((resolve, reject) => {
      const pump = (): void => {
        while (!this.cancelled && this.inflight < limit && this.stack.length > 0) {
          const rec = this.stack.pop()!
          const path = this.pathOf(rec)
          this.currentPath = path
          this.inflight++
          this.pool.read({ path, threshold: this.top.floor, clusterSize: this.clusterSize }).then(
            (listing) => {
              this.inflight--
              try {
                if (!this.cancelled) this.ingest(rec, path, listing)
              } catch (e) {
                reject(e)
                return
              }
              pump()
            },
            (e: unknown) => {
              this.inflight--
              this.addError(path, `EREADER: ${String(e)}`)
              rec.flags |= NodeFlag.Unreadable
              pump()
            }
          )
        }
        if (this.inflight === 0 && (this.stack.length === 0 || this.cancelled)) resolve()
      }
      pump()
    })
  }

  private addError(path: string, code: string): void {
    this.errorCount++
    if (this.errors.length < this.opts.maxErrors) this.errors.push({ path, code })
  }

  private classify(name: string, parentMarkers: number, path: string | null): JunkTag | null {
    const lower = name.toLowerCase()
    if (this.cacheBaseNames.has(lower)) {
      if (path) {
        const label = this.cacheByKey.get(pathKey(path, this.opts.platform))
        if (label) return { kind: 'cache', label }
      }
    }
    switch (lower) {
      case 'node_modules':
        return { kind: 'node_modules', label: 'node_modules' }
      case 'dist':
        return parentMarkers & Marker.PackageJson ? { kind: 'build', label: 'dist' } : null
      case '.next':
        return parentMarkers & (Marker.PackageJson | Marker.NextConfig) ? { kind: 'build', label: '.next' } : null
      case 'target':
        return parentMarkers & (Marker.CargoToml | Marker.PomXml)
          ? { kind: 'build', label: parentMarkers & Marker.CargoToml ? 'target (Cargo)' : 'target (Maven)' }
          : null
      case 'bin':
      case 'obj':
        return parentMarkers & Marker.DotnetProject ? { kind: 'build', label: `${lower} (.NET)` } : null
      case '.gradle':
        return parentMarkers & Marker.Gradle ? { kind: 'build', label: '.gradle' } : null
    }
    return null
  }

  private ingest(rec: DirRec, path: string, l: DirListing): void {
    if (l.error) {
      rec.flags |= NodeFlag.Unreadable
      this.addError(path, l.error)
      return
    }
    const t = this.totals
    if (l.entryErrors.length) {
      rec.flags |= NodeFlag.HasErrors
      for (const e of l.entryErrors) this.addError(joinPath(path, e.name, this.opts.sep), e.code)
    }

    // Hardlinks: the first link seen anywhere in the scan is counted, later
    // links to the same file id are subtracted again.
    let dupes: Set<string> | null = null
    for (const h of l.hard) {
      if (this.seenLinks.has(h.key)) {
        l.files--
        l.alloc -= h.alloc
        l.logical -= h.logical
        if (h.cloud) {
          l.cloudFiles--
          l.cloudLogical -= h.logical
        }
        t.hardDupes++
        t.hardDupeBytes += h.alloc
        t.hardDupeLogical += h.logical
        ;(dupes ??= new Set()).add(h.name)
      } else {
        this.seenLinks.add(h.key)
      }
    }

    rec.ownFiles = l.files
    rec.ownAlloc = l.alloc
    rec.ownLogical = l.logical
    rec.ownCloud = l.cloudFiles
    rec.newest = l.maxMtime
    rec.markers = l.markers
    t.files += l.files
    t.alloc += l.alloc
    t.logical += l.logical
    t.cloudFiles += l.cloudFiles
    t.cloudLogical += l.cloudLogical
    t.links += l.links
    t.logicalFallback += l.logicalFallback
    t.statFallback += l.statFallback

    const inJunk = rec.inJunk || rec.junk !== null
    if (!inJunk && !this.opts.measureOnly) {
      if (l.markers & Marker.PyVenvCfg) rec.junk = { kind: 'venv', label: 'virtualenv' }
      else if (l.markers & Marker.CondaMeta && rec.parent && rec.parent.name.toLowerCase() === CONDA_ENVS_DIR) {
        rec.junk = { kind: 'venv', label: 'conda env' }
      }
    }

    if (!this.opts.measureOnly) {
      const leafMin = t.alloc / FILE_LEAF_DIVISOR
      for (const f of l.big) {
        if (dupes?.has(f.name)) continue
        if (this.top.admits(f.alloc)) {
          this.top.push({ path: joinPath(path, f.name, this.opts.sep), alloc: f.alloc, logical: f.logical, mtime: f.mtime, cloud: f.cloud })
        }
        if (f.alloc > 0 && f.alloc >= leafMin) {
          const big = (rec.big ??= [])
          if (big.length < KEEP_PER_DIR) big.push({ name: f.name, alloc: f.alloc, logical: f.logical, mtime: f.mtime, cloud: f.cloud })
        }
      }
      for (const s of l.special) {
        if (dupes?.has(s.name)) continue
        const p = joinPath(path, s.name, this.opts.sep)
        this.specials.push({
          kind: 'image',
          label: /docker/i.test(p) ? 'Docker disk image' : 'WSL disk image',
          path: p,
          alloc: s.alloc,
          logical: s.logical,
          files: 1,
          mtime: s.mtime
        })
      }
    }

    const childInJunk = rec.inJunk || rec.junk !== null
    for (const d of l.dirs) {
      const child = this.newRec(d.name, rec, d.mtime)
      if (childInJunk) child.inJunk = true
      else if (!this.opts.measureOnly) {
        const lower = d.name.toLowerCase()
        const needPath = this.cacheBaseNames.has(lower)
        child.junk = this.classify(d.name, l.markers, needPath ? joinPath(path, d.name, this.opts.sep) : null)
      }
      this.stack.push(child)
    }
  }

  // ------------------------------------------------------------- finalizing

  private isManaged(path: string): boolean {
    const { sep, platform, home } = this.opts
    if (this.managedKeys.some((m) => isSameOrUnder(path, m, sep, platform))) return true
    if (home && isSameOrUnder(path, home, sep, platform)) {
      const rest = path.slice(home.length).replace(/^[\\/]+/, '')
      if (rest.startsWith('.')) return true
    }
    return false
  }

  private finalize(): ScanResult {
    const recs = this.recs
    for (const r of recs) {
      r.alloc = r.ownAlloc
      r.logical = r.ownLogical
      r.files = r.ownFiles
      r.cloudFiles = r.ownCloud
      r.dirs = 0
      r.projNewest = r.newest
    }
    // Children are always created after their parent, so a reverse pass
    // aggregates bottom-up.
    for (let i = recs.length - 1; i > 0; i--) {
      const r = recs[i]!
      const p = r.parent!
      p.alloc += r.alloc
      p.logical += r.logical
      p.files += r.files
      p.cloudFiles += r.cloudFiles
      p.dirs += r.dirs + 1
      if (r.newest > p.newest) p.newest = r.newest
      if (!r.junk && r.projNewest > p.projNewest) p.projNewest = r.projNewest
      if (r.flags & (NodeFlag.Unreadable | NodeFlag.HasErrors)) p.flags |= NodeFlag.HasErrors
    }
    const root = recs[0]!
    const stats = {
      alloc: root.alloc,
      logical: root.logical,
      files: root.files,
      dirs: root.dirs,
      cloudFiles: root.cloudFiles,
      cloudLogical: this.totals.cloudLogical,
      links: this.totals.links,
      hardlinkDupes: this.totals.hardDupes,
      hardlinkDupeBytes: this.totals.hardDupeBytes,
      hardlinkDupeLogical: this.totals.hardDupeLogical,
      logicalFallbackFiles: this.totals.logicalFallback,
      statFallbackFiles: this.totals.statFallback,
      durationMs: Date.now() - this.startedAt
    }
    const base: ScanResult = {
      version: 1,
      root: this.opts.root,
      sep: this.opts.sep,
      platform: this.opts.platform,
      startedAt: this.startedAt,
      finishedAt: Date.now(),
      clusterSize: this.clusterSize || null,
      nodes: [],
      topFiles: [],
      junk: [],
      errors: this.errors,
      errorCount: this.errorCount,
      stats
    }
    if (this.opts.measureOnly) return base

    base.nodes = this.buildNodes(root)
    base.topFiles = this.top.sortedDesc()
    const junk: JunkItem[] = []
    for (const r of recs) {
      if (!r.junk) continue
      const item: JunkItem = {
        kind: r.junk.kind,
        label: r.junk.label,
        path: this.pathOf(r),
        alloc: r.alloc,
        logical: r.logical,
        files: r.files,
        mtime: r.newest || r.mtime
      }
      if (r.junk.kind === 'node_modules' && r.parent) {
        item.projectPath = this.pathOf(r.parent)
        item.mtime = r.parent.projNewest || r.parent.mtime
        // A node_modules without package.json next to it is not a project's.
        if (!(r.parent.markers & Marker.PackageJson)) item.managed = true
      }
      if (r.junk.kind !== 'cache' && this.isManaged(item.path)) item.managed = true
      junk.push(item)
    }
    base.junk = junk.concat(this.specials).sort((a, b) => b.alloc - a.alloc)
    return base
  }

  /**
   * Keeps the `nodeBudget` largest directories and file leaves. Because a
   * directory is never smaller than its children, a size threshold keeps the
   * tree connected; ties at the threshold are admitted first-come.
   */
  private buildNodes(root: DirRec): ScanNode[] {
    const recs = this.recs
    const budget = this.opts.nodeBudget
    const leafMin = root.alloc / FILE_LEAF_DIVISOR
    let count = recs.length
    for (const r of recs) if (r.big) for (const f of r.big) if (f.alloc >= leafMin) count++

    let threshold = -1
    let ties = Infinity
    if (count > budget) {
      const sizes = new Float64Array(count)
      let i = 0
      for (const r of recs) {
        sizes[i++] = r.alloc
        if (r.big) for (const f of r.big) if (f.alloc >= leafMin) sizes[i++] = f.alloc
      }
      sizes.sort()
      threshold = sizes[count - budget]!
      let above = 0
      for (let j = count - 1; j >= 0 && sizes[j]! > threshold; j--) above++
      ties = budget - above
    }
    const admit = (alloc: number): boolean => {
      if (alloc > threshold) return true
      if (alloc === threshold && ties > 0) {
        ties--
        return true
      }
      return false
    }

    const kept = new Uint8Array(recs.length)
    kept[0] = 1
    for (let i = 1; i < recs.length; i++) {
      const r = recs[i]!
      if (kept[r.parent!.idx] && admit(r.alloc)) kept[i] = 1
    }

    const nodes: ScanNode[] = []
    const dirNode = (r: DirRec, parent: number): number => {
      let flags = r.flags
      if (r.junk) flags |= NodeFlag.Junk
      if (r.cloudFiles > 0) flags |= NodeFlag.Cloud
      nodes.push({
        name: r.name,
        kind: 'dir',
        parent,
        children: [],
        alloc: r.alloc,
        logical: r.logical,
        files: r.files,
        dirs: r.dirs,
        mtime: r.newest || r.mtime,
        flags,
        cloudFiles: r.cloudFiles
      })
      return nodes.length - 1
    }

    const queue: [DirRec, number][] = [[root, dirNode(root, -1)]]
    for (let q = 0; q < queue.length; q++) {
      const [r, id] = queue[q]!
      type Child = { alloc: number; make: () => number }
      const kids: Child[] = []
      let restAlloc = r.alloc
      let restLogical = r.logical
      let restFiles = r.files
      let restDirs = r.dirs
      let restCloud = r.cloudFiles
      for (const c of r.children) {
        if (!kept[c.idx]) continue
        restAlloc -= c.alloc
        restLogical -= c.logical
        restFiles -= c.files
        restDirs -= c.dirs + 1
        restCloud -= c.cloudFiles
        kids.push({
          alloc: c.alloc,
          make: () => {
            const cid = dirNode(c, id)
            queue.push([c, cid])
            return cid
          }
        })
      }
      if (r.big) {
        for (const f of r.big) {
          if (f.alloc < leafMin || !admit(f.alloc)) continue
          restAlloc -= f.alloc
          restLogical -= f.logical
          restFiles -= 1
          if (f.cloud) restCloud -= 1
          kids.push({
            alloc: f.alloc,
            make: () => {
              nodes.push({
                name: f.name,
                kind: 'file',
                parent: id,
                children: [],
                alloc: f.alloc,
                logical: f.logical,
                files: 1,
                dirs: 0,
                mtime: f.mtime,
                flags: f.cloud ? NodeFlag.Cloud : 0,
                cloudFiles: f.cloud ? 1 : 0
              })
              return nodes.length - 1
            }
          })
        }
      }
      if (restFiles > 0 || restDirs > 0 || restAlloc > 0) {
        kids.push({
          alloc: restAlloc,
          make: () => {
            nodes.push({
              name: '',
              kind: 'other',
              parent: id,
              children: [],
              alloc: Math.max(0, restAlloc),
              logical: Math.max(0, restLogical),
              files: Math.max(0, restFiles),
              dirs: Math.max(0, restDirs),
              mtime: 0,
              flags: restCloud > 0 ? NodeFlag.Cloud : 0,
              cloudFiles: Math.max(0, restCloud)
            })
            return nodes.length - 1
          }
        })
      }
      kids.sort((a, b) => b.alloc - a.alloc)
      const node = nodes[id]!
      for (const k of kids) node.children.push(k.make())
    }
    return nodes
  }
}
