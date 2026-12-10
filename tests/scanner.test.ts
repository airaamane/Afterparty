import { statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NodeFlag, type ScanNode, type ScanResult } from '@shared/types'
import { findNode, nodePath, removePath, spliceSubtree } from '@shared/tree'
import { InProcessPool } from '../src/main/scanner/pool'
import type { ScanOptions } from '../src/main/scanner/protocol'
import { Scanner } from '../src/main/scanner/scanner'
import { loadLister } from '../src/main/scanner/reader'
import { makeFixture, MiB, type Fixture } from './fixture'

const isWin = process.platform === 'win32'
// root ignores `chmod 000` on POSIX, so the "locked" folder is readable there.
const isRoot = process.getuid?.() === 0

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

async function scan(root: string, over: Partial<ScanOptions> = {}, forceHandleStat = false): Promise<ScanResult> {
  return new Scanner(options(root, over), new InProcessPool(4, forceHandleStat)).run()
}

function node(r: ScanResult, ...parts: string[]): ScanNode {
  const id = findNode(r, join(r.root, ...parts))
  expect(id, `node ${parts.join('/')}`).toBeGreaterThanOrEqual(0)
  return r.nodes[id]!
}

/** Every directory's alloc/logical/files equal the sum of its children. */
function expectConsistent(r: ScanResult): void {
  for (const n of r.nodes) {
    if (n.kind !== 'dir' || n.children.length === 0) continue
    let alloc = 0
    let logical = 0
    let files = 0
    for (const c of n.children) {
      const k = r.nodes[c]!
      alloc += k.alloc
      logical += k.logical
      files += k.files
      expect(k.parent).toBe(r.nodes.indexOf(n))
    }
    expect(alloc).toBe(n.alloc)
    expect(logical).toBe(n.logical)
    expect(files).toBe(n.files)
  }
}

let fx: Fixture
let result: ScanResult

beforeAll(async () => {
  fx = makeFixture()
  result = await scan(fx.root)
})

afterAll(() => fx?.cleanup())

describe('scanner on the fixture tree', () => {
  it.skipIf(isRoot)('counts every reachable file once', () => {
    expect(result.stats.files).toBe(fx.distinctFiles)
  })

  it('never follows junctions or symlinks', () => {
    // outside/big.bin is 3 MiB; it must not be anywhere in the totals.
    expect(result.stats.links).toBe(fx.fileSymlink ? 2 : 1)
    expect(findNode(result, join(fx.root, 'linked-dir'))).toBe(-1)
    expect(result.topFiles.some((f) => f.path.includes('big.bin'))).toBe(false)
    expect(result.stats.alloc).toBeLessThan(3 * MiB + 2 * MiB + MiB)
  })

  it('counts hardlinked files once (device + inode / volume + file id)', () => {
    expect(result.stats.hardlinkDupes).toBe(2)
    const linkedNames = result.topFiles.filter((f) => /original\.bin|link2?\.bin/.test(f.path))
    expect(linkedNames).toHaveLength(1)
    const hard = node(result, 'hard')
    const other = node(result, 'other')
    expect(hard.alloc + other.alloc).toBe(2 * MiB)
    expect(hard.files + other.files).toBe(1)
  })

  it.skipIf(isRoot)('skips unreadable folders and reports them', () => {
    expect(result.errorCount).toBeGreaterThanOrEqual(1)
    const err = result.errors.find((e) => e.path === fx.locked)
    expect(err?.code).toBe(isWin ? 'EACCES' : 'EACCES')
    const locked = node(result, 'locked')
    expect(locked.flags & NodeFlag.Unreadable).toBeTruthy()
    expect(result.nodes[0]!.flags & NodeFlag.HasErrors).toBeTruthy()
  })

  it('reports allocated size, not logical size', async () => {
    const a = result.topFiles.find((f) => f.path.endsWith(`${sep}a.bin`))!
    expect(a.logical).toBe(MiB)
    expect(a.alloc).toBe(MiB)
    if (isWin) {
      // A 100-byte file lives inside its MFT record: 0 bytes on disk.
      const listing = (await loadLister())({ path: fx.root, threshold: 0, clusterSize: result.clusterSize ?? 0 })
      expect(listing.big.find((f) => f.name === 'tiny.txt')).toMatchObject({ alloc: 0, logical: 100 })
      const ntfsListing = (await loadLister())({ path: join(fx.root, 'ntfs'), threshold: 0, clusterSize: result.clusterSize ?? 0 })
      expect(ntfsListing.big.find((f) => f.name === 'tiny-compressed.txt')).toMatchObject({ alloc: 0, logical: 300 })
      const ntfs = node(result, 'ntfs')
      // Both compression kinds shrink allocation far below 2 x 4 MiB, and the
      // 64 MiB sparse file allocates nothing.
      expect(ntfs.logical).toBe(8 * MiB + 64 * MiB + 300)
      expect(ntfs.alloc).toBeLessThan(2 * MiB)
      expect(ntfs.alloc).toBeGreaterThan(0)
    } else {
      expect(result.stats.alloc).toBeGreaterThan(0)
    }
  })

  it('keeps tree totals consistent at every level', () => {
    expectConsistent(result)
    const root = result.nodes[0]!
    expect(root.alloc).toBe(result.stats.alloc)
    expect(root.files).toBe(result.stats.files)
  })

  it('finds node_modules (outermost only), build output and envs', () => {
    const nm = result.junk.filter((j) => j.kind === 'node_modules')
    expect(nm).toHaveLength(1)
    expect(nm[0]!.path).toBe(join(fx.root, 'proj', 'node_modules'))
    expect(nm[0]!.projectPath).toBe(join(fx.root, 'proj'))
    expect(nm[0]!.files).toBe(2)
    expect(nm[0]!.logical).toBe(80 * 1024)
    // Project activity ignores the junk folders.
    expect(nm[0]!.mtime).toBeGreaterThan(0)

    const labels = result.junk.map((j) => `${j.kind}:${j.label}:${j.path.slice(fx.root.length)}`).sort()
    expect(labels).toContain(`build:dist:${sep}proj${sep}dist`)
    expect(labels).toContain(`venv:virtualenv:${sep}py${sep}.venv`)
    expect(labels).toContain(`build:target (Cargo):${sep}rust${sep}target`)
    // docs/dist has no package.json next to it.
    expect(labels.some((l) => l.includes(`docs${sep}dist`))).toBe(false)
  })

  it('detects package-manager caches by path', async () => {
    const r = await scan(fx.root, { caches: [{ path: join(fx.root, 'docs'), label: 'test cache' }] })
    const c = r.junk.find((j) => j.kind === 'cache')
    expect(c?.label).toBe('test cache')
    expect(c?.path).toBe(join(fx.root, 'docs'))
    // Junk inside junk is not reported separately (docs/dist).
    expect(r.junk.filter((j) => j.path.startsWith(join(fx.root, 'docs') + sep))).toHaveLength(0)
  })

  it('flags junk inside app/tool folders as managed (not reclaimable)', async () => {
    const r = await scan(fx.root, { managedRoots: [join(fx.root, 'rust')], home: join(fx.root, 'py') })
    const byPath = (p: string) => r.junk.find((j) => j.path === p)
    expect(byPath(join(fx.root, 'rust', 'target'))?.managed).toBe(true)
    // ~/.venv-like: dot folder directly inside "home".
    expect(byPath(join(fx.root, 'py', '.venv'))?.managed).toBe(true)
    expect(byPath(join(fx.root, 'proj', 'node_modules'))?.managed).toBeUndefined()
    expect(result.junk.every((j) => !j.managed)).toBe(true)
  })

  it('prunes to the node budget and rolls the rest into "other"', async () => {
    const r = await scan(fx.root, { nodeBudget: 5 })
    expect(r.nodes.filter((n) => n.kind !== 'other').length).toBeLessThanOrEqual(5)
    expect(r.nodes.some((n) => n.kind === 'other')).toBe(true)
    expect(r.stats.alloc).toBe(result.stats.alloc)
    expectConsistent(r)
    // Junk and top files are tracked independently of pruning.
    expect(r.junk.length).toBe(result.junk.length)
    expect(r.topFiles.length).toBe(result.topFiles.length)
  })

  it('cancels promptly', async () => {
    const s = new Scanner(options(fx.root), new InProcessPool(1))
    const p = s.run()
    s.cancel()
    await expect(p).rejects.toThrow('cancelled')
  })

  it.runIf(isWin)('gives identical sizes through the pre-24H2 handle-based fallback', async () => {
    const r = await scan(fx.root, {}, true)
    expect(r.stats.alloc).toBe(result.stats.alloc)
    expect(r.stats.logical).toBe(result.stats.logical)
    expect(r.stats.files).toBe(result.stats.files)
    expect(r.stats.hardlinkDupes).toBe(2)
  })

  it('measure-only mode returns totals without a tree', async () => {
    const r = await scan(fx.root, { measureOnly: true })
    expect(r.nodes).toHaveLength(0)
    expect(r.stats.alloc).toBe(result.stats.alloc)
  })
})

describe('result tree operations', () => {
  it('removePath subtracts a folder from all ancestors', () => {
    const proj = node(result, 'proj')
    const before = result.stats.alloc
    const next = removePath(result, join(fx.root, 'proj', 'node_modules'))!
    expect(next).not.toBeNull()
    const nm = result.junk.find((j) => j.kind === 'node_modules')!
    expect(next.stats.alloc).toBe(before - nm.alloc)
    expect(next.nodes[findNode(next, join(fx.root, 'proj'))]!.alloc).toBe(proj.alloc - nm.alloc)
    expect(next.junk.some((j) => j.kind === 'node_modules')).toBe(false)
    expect(findNode(next, join(fx.root, 'proj', 'node_modules'))).toBe(-1)
    expectConsistent(next)
  })

  it('removePath handles items that only live in an "other" bucket', async () => {
    const r = await scan(fx.root, { nodeBudget: 3 })
    const f = r.topFiles.find((x) => x.path.endsWith('report.txt'))!
    expect(findNode(r, f.path)).toBe(-1)
    const next = removePath(r, f.path)!
    expect(next.stats.alloc).toBe(r.stats.alloc - f.alloc)
    expect(next.topFiles.some((x) => x.path === f.path)).toBe(false)
    expectConsistent(next)
  })

  it('spliceSubtree merges a rescanned folder', async () => {
    const docs = join(fx.root, 'docs')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(docs, 'new.bin'), Buffer.alloc(MiB, 1))
    const sub = await scan(docs)
    const merged = spliceSubtree(result, sub)!
    const delta = sub.nodes[0]!.alloc - node(result, 'docs').alloc
    expect(delta).toBe(MiB)
    expect(merged.stats.alloc).toBe(result.stats.alloc + MiB)
    expect(merged.stats.files).toBe(result.stats.files + 1)
    expect(nodePath(merged, findNode(merged, join(docs, 'new.bin')))).toBe(join(docs, 'new.bin'))
    expectConsistent(merged)
    expect(statSync(join(docs, 'new.bin')).size).toBe(MiB)
  })

  describe('junk folders with no files', () => {
    // base/lib/index.js
    // base/ws/package.json + ws/node_modules/@scope/dep -> link to base/lib
    // base/gone/package.json + gone/node_modules/only.bin
    let base: string
    beforeAll(async () => {
      const { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } = await import('node:fs')
      const { tmpdir } = await import('node:os')
      const { randomBytes } = await import('node:crypto')
      base = mkdtempSync(join(tmpdir(), 'afterparty-empty-'))
      mkdirSync(join(base, 'lib'))
      writeFileSync(join(base, 'lib', 'index.js'), randomBytes(64 * 1024))
      mkdirSync(join(base, 'ws', 'node_modules', '@scope'), { recursive: true })
      writeFileSync(join(base, 'ws', 'package.json'), '{}')
      // A junction on Windows (no privilege needed), a symlink elsewhere.
      symlinkSync(join(base, 'lib'), join(base, 'ws', 'node_modules', '@scope', 'dep'), isWin ? 'junction' : 'dir')
      mkdirSync(join(base, 'gone', 'node_modules'), { recursive: true })
      writeFileSync(join(base, 'gone', 'package.json'), '{}')
      writeFileSync(join(base, 'gone', 'node_modules', 'only.bin'), randomBytes(MiB))
    })
    afterAll(async () => {
      const { rmSync } = await import('node:fs')
      rmSync(base, { recursive: true, force: true })
    })
    const junkAt = (r: ScanResult, ...parts: string[]) => r.junk.find((j) => j.path === join(base, ...parts))

    it('does not list a node_modules that only holds links', async () => {
      const r = await scan(base)
      expect(findNode(r, join(base, 'ws', 'node_modules'))).toBeGreaterThanOrEqual(0)
      expect(junkAt(r, 'ws', 'node_modules')).toBeUndefined()
      expect(junkAt(r, 'gone', 'node_modules')?.files).toBe(1)
    })

    it('drops a junk item once its last file is moved to the trash', async () => {
      const r = await scan(base)
      const next = removePath(r, join(base, 'gone', 'node_modules', 'only.bin'))!
      expect(next).not.toBeNull()
      expect(junkAt(next, 'gone', 'node_modules')).toBeUndefined()
    })

    it('drops a junk item that a rescan finds empty', async () => {
      const { rmSync } = await import('node:fs')
      const r = await scan(base)
      rmSync(join(base, 'gone', 'node_modules', 'only.bin'))
      const sub = await scan(join(base, 'gone', 'node_modules'), { withExt: true })
      const merged = spliceSubtree(r, sub)!
      expect(junkAt(merged, 'gone', 'node_modules')).toBeUndefined()
      expect(merged.stats.files).toBe(r.stats.files - 1)
    })
  })

  describe('junk items after a subtree rescan', () => {
    // base/solo/package.json + solo/node_modules/{x.bin, pkg/small.txt}
    // base/orphan/node_modules/z.bin (no package.json beside it: managed)
    let base: string
    beforeAll(async () => {
      const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs')
      const { tmpdir } = await import('node:os')
      const { randomBytes } = await import('node:crypto')
      base = mkdtempSync(join(tmpdir(), 'afterparty-junk-'))
      mkdirSync(join(base, 'solo', 'node_modules', 'pkg'), { recursive: true })
      writeFileSync(join(base, 'solo', 'package.json'), '{}')
      writeFileSync(join(base, 'solo', 'node_modules', 'x.bin'), randomBytes(MiB))
      writeFileSync(join(base, 'solo', 'node_modules', 'pkg', 'small.txt'), 'x')
      mkdirSync(join(base, 'orphan', 'node_modules'), { recursive: true })
      writeFileSync(join(base, 'orphan', 'node_modules', 'z.bin'), randomBytes(MiB))
    })
    afterAll(async () => {
      const { rmSync } = await import('node:fs')
      rmSync(base, { recursive: true, force: true })
    })
    const junkAt = (r: ScanResult, ...parts: string[]) => r.junk.find((j) => j.path === join(base, ...parts))

    it('updates a junk item that contains the rescanned folder', async () => {
      const { writeFileSync } = await import('node:fs')
      const { randomBytes } = await import('node:crypto')
      const full = await scan(base)
      const before = junkAt(full, 'solo', 'node_modules')!
      writeFileSync(join(base, 'solo', 'node_modules', 'pkg', 'big.bin'), randomBytes(2 * MiB))
      const sub = await scan(join(base, 'solo', 'node_modules', 'pkg'), { insideJunk: true, withExt: true })
      const merged = spliceSubtree(full, sub)!
      const nmNode = merged.nodes[findNode(merged, join(base, 'solo', 'node_modules'))]!
      const after = junkAt(merged, 'solo', 'node_modules')!
      expect(nmNode.alloc).toBe(before.alloc + 2 * MiB)
      expect(after.alloc).toBe(nmNode.alloc)
      expect(after.logical).toBe(nmNode.logical)
      expect(after.files).toBe(nmNode.files)
      expect(after.files).toBe(before.files + 1)
    })

    it('keeps project, last-modified and managed info when rescanning a node_modules itself', async () => {
      const full = await scan(base)
      for (const [dir, managed] of [['solo', false], ['orphan', true]] as const) {
        const before = junkAt(full, dir, 'node_modules')!
        expect(before.projectPath).toBe(join(base, dir))
        expect(!!before.managed, dir).toBe(managed)
        const sub = await scan(join(base, dir, 'node_modules'), { withExt: true })
        const merged = spliceSubtree(full, sub)!
        const after = junkAt(merged, dir, 'node_modules')!
        expect(after.projectPath, dir).toBe(before.projectPath)
        expect(after.mtime, dir).toBe(before.mtime)
        expect(!!after.managed, dir).toBe(managed)
        expect(after.alloc, dir).toBe(before.alloc)
      }
    })
  })
})
