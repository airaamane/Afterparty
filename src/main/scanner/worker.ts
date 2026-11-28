// Worker entry. The same file runs in two roles:
//   - coordinator (spawned by the main process): owns one scan, aggregates,
//     streams progress, and spawns the readers;
//   - reader (spawned by the coordinator): lists directories on request.
// Nothing here runs on the main process thread, so the UI never stalls.

import { realpathSync, statSync } from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import type { CoordinatorToReader, MainToWorker, ReaderToCoordinator, ScanOptions, WorkerToMain } from './protocol'
import { loadLister } from './reader'
import { WorkerPool, errorListing } from './pool'
import { CancelledError, Scanner } from './scanner'

interface WorkerData {
  role: 'coordinator' | 'reader'
  /** Absolute path of this script, so the coordinator can spawn readers. */
  script?: string
}

const data = workerData as WorkerData
const port = parentPort!

if (data.role === 'reader') {
  void loadLister().then((list) => {
    port.on('message', (msg: CoordinatorToReader) => {
      let reply: ReaderToCoordinator
      try {
        reply = { id: msg.id, listing: list(msg.job, msg.forceHandleStat) }
      } catch (e) {
        reply = { id: msg.id, listing: errorListing(`EREADER: ${(e as Error).message}`) }
      }
      port.postMessage(reply)
    })
  })
} else {
  runCoordinator()
}

function send(msg: WorkerToMain): void {
  port.postMessage(msg)
}

/** Resolve the root so a junction or symlink picked as root is scanned once. */
function canonicalRoot(p: string): string {
  const real = realpathSync.native(p)
  if (!statSync(real).isDirectory()) throw new Error(`Not a folder: ${p}`)
  return real
}

function runCoordinator(): void {
  let current: Scanner | null = null
  let cancelled = false
  let pool: WorkerPool | null = null

  port.on('message', async (msg: MainToWorker) => {
    if (msg.type === 'cancel') {
      cancelled = true
      current?.cancel()
      await pool?.close()
      send({ type: 'cancelled' })
      return
    }
    try {
      pool = new WorkerPool(data.script!, msg.options.concurrency, msg.options.forceHandleStat)
      if (msg.type === 'scan') {
        const options: ScanOptions = { ...msg.options, root: canonicalRoot(msg.options.root) }
        const scanner = new Scanner(options, pool)
        current = scanner
        const timer = setInterval(() => send({ type: 'progress', progress: scanner.progress() }), 100)
        try {
          const result = await scanner.run()
          send({ type: 'progress', progress: scanner.progress() })
          send({ type: 'done', result })
        } finally {
          clearInterval(timer)
        }
      } else if (msg.type === 'measure') {
        for (let i = 0; i < msg.paths.length && !cancelled; i++) {
          const path = msg.paths[i]!
          try {
            const scanner = new Scanner({ ...msg.options, root: canonicalRoot(path), measureOnly: true }, pool)
            current = scanner
            const r = await scanner.run()
            send({
              type: 'measured',
              index: i,
              outcome: { path, alloc: r.stats.alloc, logical: r.stats.logical, files: r.stats.files, errors: r.errorCount }
            })
          } catch (e) {
            if (e instanceof CancelledError) break
            send({ type: 'measured', index: i, outcome: { path, alloc: 0, logical: 0, files: 0, errors: 0, error: (e as Error).message } })
          }
        }
        if (!cancelled) send({ type: 'measure-done' })
      }
    } catch (e) {
      if (!(e instanceof CancelledError)) send({ type: 'failed', message: (e as Error).message })
    } finally {
      await pool?.close()
    }
  })
}
