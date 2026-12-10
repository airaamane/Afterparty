// Hardlinks across folders: what deleting a folder frees (ScanNode.shared),
// and subtree rescans that cross hardlink boundaries (spliceSubtree).
//
// Layout (all files 1 MiB of random data, so never MFT-resident):
//   base/store/f0..f3.bin                       4 files, 3 links each
//   base/projects/projA/node_modules/pkg/f*.bin  links to the store
//   base/projects/projB/node_modules/pkg/f*.bin  links to the store
//   base/projects/projC/node_modules/a.bin       2 links, both inside
//   base/projects/projC/node_modules/sub/a2.bin  projC/node_modules

import { randomBytes } from 'node:crypto'
import { linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ScanNode, ScanResult } from '@shared/types'
import { freeable } from '@shared/share'
import { findNode, nodePath, spliceSubtree } from '@shared/tree'
import { InProcessPool } from '../src/main/scanner/pool'
import type { ScanOptions } from '../src/main/scanner/protocol'
import { Scanner } from '../src/main/scanner/scanner'
import { confirmDetail, knownSize } from '../src/main/trash-text'
import { formatBytes } from '@shared/format'

const MiB = 1024 * 1024
const STORE_FILES = 4

function options(root: string, over: Partial<ScanOptions> = {}): ScanOptions {
  return {
    root,
    platform: process.platform,
    sep: sep as '/' | '\\',
    caches: [],
    managedRoots: [],
    home: '',
    insideJunk: false,
    nodeBudget: 60_000,
    topFiles: 500,
    maxErrors: 1000,
    concurrency: 4,
    measureOnly: false,
    ...over
  }
}

function scan(root: string, over: Partial<ScanOptions> = {}): Promise<ScanResult> {
  return new Scanner(options(root, over), new InProcessPool(4)).run()
}

function node(r: ScanResult, ...parts: string[]): ScanNode {
  const id = findNode(r, join(r.root, ...parts))
  expect(id, `node ${parts.join('/')}`).toBeGreaterThanOrEqual(0)
  return r.nodes[id]!
}

// 1 MiB is a multiple of every common cluster size, so it is its own alloc.
const fileAlloc = MiB

/** Builds the layout described at the top of this file in a new temp folder. */
function makeLayout(): string {
  const base = mkdtempSync(join(tmpdir(), 'afterparty-links-'))
  const store = join(base, 'store')
  mkdirSync(store)
  for (const p of ['projA', 'projB']) {
    mkdirSync(join(base, 'projects', p, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(join(base, 'projects', p, 'package.json'), '{}')
  }
  for (let i = 0; i < STORE_FILES; i++) {
    const f = join(store, `f${i}.bin`)
    writeFileSync(f, randomBytes(MiB))
    linkSync(f, join(base, 'projects', 'projA', 'node_modules', 'pkg', `f${i}.bin`))
    linkSync(f, join(base, 'projects', 'projB', 'node_modules', 'pkg', `f${i}.bin`))
  }
  const c = join(base, 'projects', 'projC')
  mkdirSync(join(c, 'node_modules', 'sub'), { recursive: true })
  writeFileSync(join(c, 'package.json'), '{}')
  writeFileSync(join(c, 'node_modules', 'a.bin'), randomBytes(MiB))
  linkSync(join(c, 'node_modules', 'a.bin'), join(c, 'node_modules', 'sub', 'a2.bin'))
  return base
}

const made: string[] = []
function layout(): string {
  const b = makeLayout()
  made.push(b)
  return b
}
afterAll(() => {
  for (const b of made) rmSync(b, { recursive: true, force: true })
})

let base: string
beforeAll(() => {
  base = layout()
})

describe('freeable size with hardlinks (ScanNode.shared)', () => {
  it('store outside the scan: no node_modules frees anything', async () => {
    const r = await scan(join(base, 'projects'))
    const a = node(r, 'projA', 'node_modules')
    const b = node(r, 'projB', 'node_modules')
    // Exactly one of the two carries the 4 MiB (first link seen); both free 0.
    expect(a.alloc + b.alloc).toBe(STORE_FILES * fileAlloc)
    expect(freeable(a)).toBe(0)
    expect(freeable(b)).toBe(0)
    // Even the whole scan root frees nothing of them: the store keeps them.
    expect(r.nodes[0]!.shared?.alloc).toBe(STORE_FILES * fileAlloc)
    expect(r.nodes[0]!.shared?.files).toBe(STORE_FILES)
    // Junk items carry the same figures. The node_modules whose links were
    // all counted at the other one holds 0 files and is not listed.
    for (const p of ['projA', 'projB']) {
      const n = node(r, p, 'node_modules')
      const j = r.junk.find((x) => x.path === join(r.root, p, 'node_modules'))
      if (n.files === 0) {
        expect(j, p).toBeUndefined()
        continue
      }
      expect(j, p).toBeDefined()
      expect(j!.alloc).toBe(STORE_FILES * fileAlloc)
      expect(freeable(j!)).toBe(0)
    }
  })

  it('common parent scanned: every single folder frees 0, the parent frees all', async () => {
    const r = await scan(base)
    for (const parts of [['store'], ['projects', 'projA', 'node_modules'], ['projects', 'projB', 'node_modules']]) {
      expect(freeable(node(r, ...parts)), parts.join('/')).toBe(0)
    }
    // Each project's package.json: 0 on NTFS (stored in the MFT record), one
    // block on POSIX file systems. It is never shared.
    const pkgJson = ['projA', 'projB', 'projC']
      .map((p) => node(r, 'projects', p).alloc - node(r, 'projects', p, 'node_modules').alloc)
      .reduce((a, b) => a + b, 0)
    // projects frees only projC's file: the store keeps the other four.
    expect(freeable(node(r, 'projects'))).toBe(fileAlloc + pkgJson)
    const counted =
      node(r, 'store').alloc +
      node(r, 'projects', 'projA', 'node_modules').alloc +
      node(r, 'projects', 'projB', 'node_modules').alloc
    expect(counted).toBe(STORE_FILES * fileAlloc)
    expect(freeable(r.nodes[0]!)).toBe((STORE_FILES + 1) * fileAlloc + pkgJson)
    // The root holds every link, so nothing of it is shared.
    expect(r.nodes[0]!.shared).toBeUndefined()
    // A file leaf with other links frees nothing either.
    const leaf = r.topFiles.find((f) => f.path.endsWith('f0.bin'))!
    expect(leaf.linked).toBe(true)
  })

  it('all links inside one node_modules: it frees its whole size', async () => {
    const r = await scan(join(base, 'projects'))
    const c = node(r, 'projC', 'node_modules')
    expect(c.alloc).toBe(fileAlloc)
    expect(c.shared).toBeUndefined()
    expect(freeable(c)).toBe(fileAlloc)
    const j = r.junk.find((x) => x.path === join(r.root, 'projC', 'node_modules'))!
    expect(freeable(j)).toBe(fileAlloc)
    // Reclaimable over the three projects is only projC's file.
    expect(r.junk.reduce((s, x) => s + freeable(x), 0)).toBe(fileAlloc)
  })

  it('the trash confirm dialog states size on disk and what stays allocated', async () => {
    const r = await scan(join(base, 'projects'))
    const owner = ['projA', 'projB'].map((p) => join(r.root, p, 'node_modules')).find((p) => r.nodes[findNode(r, p)]!.alloc > 0)!
    const size = knownSize(r, owner)!
    expect(size.alloc).toBe(STORE_FILES * fileAlloc)
    expect(size.sharedAlloc).toBe(STORE_FILES * fileAlloc)
    const text = confirmDetail(owner, 'dir', size, process.platform)
    expect(text).toContain(`${formatBytes(STORE_FILES * fileAlloc, process.platform)} on disk`)
    expect(text).toContain(`${formatBytes(STORE_FILES * fileAlloc, process.platform)} of that stays allocated`)
    expect(text).toContain(`frees ${formatBytes(0, process.platform)}`)

    const free = join(r.root, 'projC', 'node_modules')
    const plain = confirmDetail(free, 'dir', knownSize(r, free)!, process.platform)
    expect(plain).not.toContain('stays allocated')
  })

  it('keeps shares through pruning into "smaller items" buckets', async () => {
    // A tiny budget forces almost everything into buckets.
    const r = await scan(base, { nodeBudget: 3 })
    for (const n of r.nodes) {
      if (!n.shared) continue
      expect(n.shared.alloc).toBeLessThanOrEqual(n.alloc)
      expect(n.shared.files).toBeLessThanOrEqual(n.files)
    }
    const full = await scan(base)
    expect(r.nodes[0]!.alloc).toBe(full.nodes[0]!.alloc)
    expect(r.nodes[0]!.shared).toEqual(full.nodes[0]!.shared)
  })
})

/** Every node's figures by path, for comparing two results. */
function byPath(r: ScanResult): Map<string, { alloc: number; logical: number; files: number; dirs: number }> {
  const m = new Map<string, { alloc: number; logical: number; files: number; dirs: number }>()
  r.nodes.forEach((n, i) => {
    if (n.kind !== 'other') m.set(nodePath(r, i).toLowerCase(), { alloc: n.alloc, logical: n.logical, files: n.files, dirs: n.dirs })
  })
  return m
}

/** Rescans `parts` below `full.root` the way ScanManager does and merges it. */
async function rescan(full: ScanResult, insideJunk: boolean, ...parts: string[]): Promise<ScanResult> {
  const sub = await scan(join(full.root, ...parts), { withExt: true, insideJunk })
  const merged = spliceSubtree(full, sub)
  expect(merged, parts.join('/')).not.toBeNull()
  return merged!
}

describe('subtree rescan with hardlinks crossing the folder boundary', () => {
  const cases: [string[], boolean][] = [
    [['projects', 'projA', 'node_modules'], false],
    [['projects', 'projB', 'node_modules'], false],
    [['projects', 'projB', 'node_modules', 'pkg'], true],
    [['projects'], false],
    [['store'], false],
    [['projects', 'projC', 'node_modules'], false],
    [['projects', 'projC'], false]
  ]
  for (const [parts, insideJunk] of cases) {
    it(`leaves every total identical after rescanning ${parts.join('/')} with no change`, async () => {
      const full = await scan(base)
      const merged = await rescan(full, insideJunk, ...parts)
      expect(merged.stats.alloc).toBe(full.stats.alloc)
      expect(merged.stats.logical).toBe(full.stats.logical)
      expect(merged.stats.files).toBe(full.stats.files)
      expect(merged.stats.dirs).toBe(full.stats.dirs)
      expect(merged.approximate).toBeFalsy()
      // Every node outside the rescanned folder, and the folder itself, is
      // unchanged. (Inside it, which subfolder carries a shared file can
      // differ between any two scans; their sum cannot.)
      const target = join(full.root, ...parts).toLowerCase()
      const before = byPath(full)
      const after = byPath(merged)
      for (const [p, v] of before) {
        if (p.startsWith(target + sep)) continue
        expect(after.get(p), p).toEqual(v)
      }
      // Shared figures of the folder and its ancestors are unchanged too.
      const id0 = findNode(full, join(full.root, ...parts))
      const id1 = findNode(merged, join(full.root, ...parts))
      expect(merged.nodes[id1]!.shared).toEqual(full.nodes[id0]!.shared)
      expect(merged.nodes[0]!.shared).toEqual(full.nodes[0]!.shared)
      // Junk totals are unchanged as well.
      const junkSum = (r: ScanResult) => r.junk.reduce((s, j) => s + j.alloc, 0)
      const freeSum = (r: ScanResult) => r.junk.reduce((s, j) => s + freeable(j), 0)
      expect(junkSum(merged)).toBe(junkSum(full))
      expect(freeSum(merged)).toBe(freeSum(full))
      // No transient ext fields leak into the merged result.
      expect(merged.nodes.some((n) => n.ext)).toBe(false)
      expect(merged.junk.some((j) => j.ext)).toBe(false)
    })
  }

  it('reproduces the review case: rescanning a node_modules does not double the total', async () => {
    const full = await scan(join(base, 'projects'))
    for (const p of ['projA', 'projB']) {
      const merged = await rescan(full, false, p, 'node_modules')
      expect(merged.stats.alloc, p).toBe(full.stats.alloc)
    }
  })

  it('marks the result approximate when a folder with outside links changed', async () => {
    const b = layout()
    const full = await scan(b)
    writeFileSync(join(b, 'projects', 'projB', 'node_modules', 'new.bin'), randomBytes(MiB))
    const merged = await rescan(full, false, 'projects', 'projB', 'node_modules')
    expect(merged.approximate).toBe(true)
    // The new private file is counted however the links are attributed.
    expect(freeable(merged.nodes[0]!)).toBe(freeable(full.nodes[0]!) + fileAlloc)
  })

  it('stays exact when a folder without outside links changed', async () => {
    const b = layout()
    const full = await scan(b)
    writeFileSync(join(b, 'projects', 'projC', 'node_modules', 'new.bin'), randomBytes(MiB))
    const merged = await rescan(full, false, 'projects', 'projC', 'node_modules')
    expect(merged.approximate).toBeFalsy()
    expect(merged.stats.alloc).toBe(full.stats.alloc + fileAlloc)
    expect(merged.stats.files).toBe(full.stats.files + 1)
  })
})
