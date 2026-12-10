import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { InProcessPool } from '../src/main/scanner/pool'
import { loadLister } from '../src/main/scanner/reader'
import { Scanner } from '../src/main/scanner/scanner'
import { createPlaceholder, registerSyncRoot, unregisterSyncRoot } from './cloud-files'

const MiB = 1024 * 1024

describe.runIf(process.platform === 'win32')('cloud-only placeholders (Windows Cloud Files API)', () => {
  let base = ''
  let root = ''

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'afterparty-cloud-'))
    root = join(base, 'sync')
    mkdirSync(root)
    registerSyncRoot(root)
    createPlaceholder(root, 'cloud-only.bin', 50 * MiB)
    createPlaceholder(root, 'cloud-only-2.mp4', 120 * MiB)
    writeFileSync(join(root, 'local.txt'), Buffer.alloc(64 * 1024, 7))
  })

  afterAll(() => {
    if (root) unregisterSyncRoot(root)
    if (base) rmSync(base, { recursive: true, force: true })
  })

  it('reading a placeholder fails while no provider is connected (so hydration attempts would show)', () => {
    expect(() => readFileSync(join(root, 'cloud-only.bin'))).toThrow()
  })

  for (const forceHandleStat of [false, true]) {
    it(`counts placeholders as 0 bytes on disk and never hydrates them${forceHandleStat ? ' (handle fallback)' : ''}`, async () => {
      const r = await new Scanner(
        {
          root,
          platform: process.platform,
          sep: sep as '\\',
          caches: [],
          managedRoots: [],
          home: '',
          insideJunk: false,
          nodeBudget: 1000,
          topFiles: 500,
          maxErrors: 100,
          concurrency: 2,
          measureOnly: false,
          forceHandleStat
        },
        new InProcessPool(2, forceHandleStat)
      ).run()

      expect(r.errorCount).toBe(0)
      expect(r.stats.files).toBe(3)
      expect(r.stats.cloudFiles).toBe(2)
      expect(r.stats.cloudLogical).toBe(170 * MiB)
      expect(r.stats.logical).toBe(170 * MiB + 64 * 1024)
      expect(r.stats.alloc).toBe(64 * 1024)
      // Placeholders are never queried individually.
      expect(r.stats.statFallbackFiles).toBe(0)

      // Still dehydrated afterwards.
      const l = (await loadLister())({ path: root, threshold: 0, clusterSize: 4096 })
      const cloud = l.big.filter((f) => f.cloud)
      expect(cloud.map((f) => [f.name, f.alloc]).sort()).toEqual([
        ['cloud-only-2.mp4', 0],
        ['cloud-only.bin', 0]
      ])
    })
  }
})
