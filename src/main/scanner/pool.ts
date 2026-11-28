// Reader pools. The coordinator never lists directories itself; it hands
// jobs to a pool whose size is the scan's concurrency bound.

import { Worker } from 'node:worker_threads'
import { loadLister } from './reader'
import type { CoordinatorToReader, DirListing, ReadJob, ReaderToCoordinator } from './protocol'
import { ListingBuilder } from './listing'

export interface ReaderPool {
  readonly size: number
  read(job: ReadJob): Promise<DirListing>
  close(): Promise<void>
}

export function errorListing(code: string): DirListing {
  const l = new ListingBuilder(0).finish()
  l.error = code
  return l
}

/**
 * Runs the platform lister on the current thread. Used by unit tests and as a
 * fallback; each call yields to the event loop first so the coordinator's
 * concurrency logic is still exercised.
 */
export class InProcessPool implements ReaderPool {
  constructor(
    readonly size = 4,
    private readonly forceHandleStat = false
  ) {}

  async read(job: ReadJob): Promise<DirListing> {
    const list = await loadLister()
    await new Promise<void>((r) => setImmediate(r))
    return list(job, this.forceHandleStat)
  }

  async close(): Promise<void> {}
}

interface Pending {
  resolve: (l: DirListing) => void
  worker: number
}

/** A fixed set of reader threads; each job goes to the least-busy one. */
export class WorkerPool implements ReaderPool {
  private workers: Worker[] = []
  private load: number[] = []
  private pending = new Map<number, Pending>()
  private nextId = 1
  private closed = false

  constructor(
    private readonly script: string,
    readonly size: number,
    private readonly forceHandleStat = false
  ) {
    for (let i = 0; i < size; i++) this.spawn(i)
  }

  private spawn(i: number): void {
    const w = new Worker(this.script, { workerData: { role: 'reader' } })
    w.on('message', (msg: ReaderToCoordinator) => {
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      this.load[p.worker]!--
      p.resolve(msg.listing)
    })
    const fail = (why: string) => {
      // A reader died: fail its jobs as unreadable and replace it.
      for (const [id, p] of this.pending) {
        if (p.worker !== i) continue
        this.pending.delete(id)
        p.resolve(errorListing(why))
      }
      this.load[i] = 0
      if (!this.closed) this.spawn(i)
    }
    w.on('error', (e) => fail(`EREADER: ${e.message}`))
    w.on('exit', (code) => {
      if (!this.closed && code !== 0) fail(`EREADER_EXIT_${code}`)
    })
    this.workers[i] = w
    this.load[i] = 0
  }

  read(job: ReadJob): Promise<DirListing> {
    if (this.closed) return Promise.resolve(errorListing('ECANCELED'))
    let best = 0
    for (let i = 1; i < this.load.length; i++) if (this.load[i]! < this.load[best]!) best = i
    const id = this.nextId++
    this.load[best]!++
    return new Promise((resolve) => {
      this.pending.set(id, { resolve, worker: best })
      const msg: CoordinatorToReader = { id, job, forceHandleStat: this.forceHandleStat }
      this.workers[best]!.postMessage(msg)
    })
  }

  async close(): Promise<void> {
    this.closed = true
    for (const [, p] of this.pending) p.resolve(errorListing('ECANCELED'))
    this.pending.clear()
    await Promise.all(this.workers.map((w) => w.terminate()))
  }
}
