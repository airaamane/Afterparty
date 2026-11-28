// Owns the current ScanResult (the single source of truth), the scan worker,
// and the on-disk cache. Every change is broadcast to the renderer as a
// ScanEvent.

import { availableParallelism, homedir } from 'node:os'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { ScanEvent, ScanProgress, ScanResult, ScanStatus } from '@shared/types'
import { isSameOrUnder } from '@shared/paths'
import { removePath, spliceSubtree } from '@shared/tree'
import { cachePathRules, managedRoots } from './cache-paths'
import type { MainToWorker, MeasureOutcome, ScanOptions, WorkerToMain } from './scanner/protocol'

export const WORKER_SCRIPT = join(__dirname, 'scan-worker.js')

/** Reader threads per scan. More helps on SSDs; the walk is I/O-latency bound. */
export function defaultConcurrency(): number {
  return Math.min(8, Math.max(2, availableParallelism()))
}

export function scanOptions(root: string, over: Partial<ScanOptions> = {}): ScanOptions {
  return {
    root,
    platform: process.platform,
    sep: sep as '/' | '\\',
    caches: cachePathRules(),
    managedRoots: managedRoots(),
    home: homedir(),
    insideJunk: false,
    nodeBudget: 60_000,
    topFiles: 500,
    maxErrors: 10_000,
    concurrency: defaultConcurrency(),
    measureOnly: false,
    ...over
  }
}

export function spawnScanWorker(): Worker {
  return new Worker(WORKER_SCRIPT, {
    workerData: { role: 'coordinator', script: WORKER_SCRIPT },
    // The coordinator holds one record per directory; give it room for drives
    // with millions of files.
    resourceLimits: { maxOldGenerationSizeMb: 4096 }
  })
}

export class ScanManager {
  result: ScanResult | null = null
  cachedAt: number | null = null
  status: ScanStatus = { running: false, target: null, subtree: false, progress: null }
  private worker: Worker | null = null
  private saving: Promise<void> = Promise.resolve()

  constructor(
    private readonly cacheDir: string,
    private readonly emit: (e: ScanEvent) => void
  ) {}

  private get cacheFile(): string {
    return join(this.cacheDir, 'last-scan.json')
  }

  async loadCache(): Promise<void> {
    try {
      const raw = await readFile(this.cacheFile, 'utf8')
      const parsed = JSON.parse(raw) as ScanResult
      // Older cache versions lack hardlink shares: ignore them and rescan.
      if (parsed?.version === 2 && Array.isArray(parsed.nodes) && parsed.nodes.length > 0) {
        this.result = parsed
        this.cachedAt = parsed.finishedAt
      }
    } catch {
      // No cache yet, or unreadable: start empty.
    }
  }

  /** Serialised writes, atomically replacing the previous cache file. */
  private save(): void {
    const result = this.result
    this.saving = this.saving.then(async () => {
      if (!result) return
      try {
        await mkdir(this.cacheDir, { recursive: true })
        const tmp = this.cacheFile + '.tmp'
        await writeFile(tmp, JSON.stringify(result))
        await rename(tmp, this.cacheFile)
      } catch (e) {
        console.error('Could not write scan cache:', e)
      }
    })
  }

  private setResult(next: ScanResult, event: 'done' | 'updated'): void {
    this.result = next
    this.cachedAt = null
    this.emit({ type: event, result: next })
    this.save()
  }

  start(target: string, subtree = false): void {
    this.cancel(true)
    const insideJunk =
      subtree && this.result
        ? this.result.junk.some((j) => j.path !== target && isSameOrUnder(target, j.path, this.result!.sep, this.result!.platform))
        : false
    console.log(`${new Date().toISOString().slice(11, 23)} [scan] start ${subtree ? 'subtree ' : ''}${target}`)
    const worker = spawnScanWorker()
    this.worker = worker
    this.status = { running: true, target, subtree, progress: null }
    this.emit({ type: 'started', target, subtree })

    const finish = () => {
      if (this.worker === worker) {
        this.worker = null
        this.status = { running: false, target: null, subtree: false, progress: null }
      }
      void worker.terminate()
    }
    worker.on('message', (msg: WorkerToMain) => {
      if (this.worker !== worker) return
      switch (msg.type) {
        case 'progress':
          this.status.progress = msg.progress as ScanProgress
          this.emit({ type: 'progress', progress: msg.progress })
          break
        case 'done': {
          finish()
          console.log(`${new Date().toISOString().slice(11, 23)} [scan] done ${msg.result.root}: ${msg.result.stats.files} files in ${msg.result.stats.durationMs} ms`)
          if (subtree && this.result) {
            const merged = spliceSubtree(this.result, msg.result)
            if (merged) this.setResult(merged, 'done')
            else this.emit({ type: 'failed', message: `${target} is no longer part of the current result.` })
          } else {
            this.setResult(msg.result, 'done')
          }
          break
        }
        case 'cancelled':
          finish()
          this.emit({ type: 'cancelled' })
          break
        case 'failed':
          finish()
          this.emit({ type: 'failed', message: msg.message })
          break
      }
    })
    worker.on('error', (e) => {
      if (this.worker !== worker) return
      finish()
      this.emit({ type: 'failed', message: e.message })
    })
    const msg: MainToWorker = { type: 'scan', options: scanOptions(target, { insideJunk, withExt: subtree }) }
    worker.postMessage(msg)
  }

  cancel(silent = false): void {
    const w = this.worker
    if (!w) return
    this.worker = null
    this.status = { running: false, target: null, subtree: false, progress: null }
    // Ask nicely (stops readers), then make sure the thread is gone.
    w.postMessage({ type: 'cancel' } satisfies MainToWorker)
    setTimeout(() => void w.terminate(), 2000)
    if (!silent) this.emit({ type: 'cancelled' })
  }

  /** The item at `path` was moved to the trash: update totals in place. */
  applyRemoval(path: string): boolean {
    if (!this.result) return false
    const next = removePath(this.result, path)
    if (!next) return false
    this.setResult(next, 'updated')
    return true
  }
}

/** Measures many folders in one worker (used for installed apps). */
export function measureFolders(
  paths: string[],
  onOutcome: (index: number, o: MeasureOutcome) => void
): { done: Promise<void>; cancel: () => void } {
  const worker = spawnScanWorker()
  let settle: () => void = () => {}
  const done = new Promise<void>((resolve) => (settle = resolve))
  const end = () => {
    void worker.terminate()
    settle()
  }
  worker.on('message', (msg: WorkerToMain) => {
    if (msg.type === 'measured') onOutcome(msg.index, msg.outcome)
    else if (msg.type === 'measure-done' || msg.type === 'cancelled' || msg.type === 'failed') end()
  })
  worker.on('error', end)
  worker.on('exit', () => settle())
  const msg: MainToWorker = {
    type: 'measure',
    paths,
    options: scanOptions(paths[0] ?? '', { measureOnly: true, concurrency: Math.min(4, defaultConcurrency()) })
  }
  worker.postMessage(msg)
  return {
    done,
    cancel: () => {
      worker.postMessage({ type: 'cancel' } satisfies MainToWorker)
      setTimeout(end, 2000)
    }
  }
}
