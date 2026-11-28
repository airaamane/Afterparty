#!/usr/bin/env node
// Runs the built scan worker (out/main/scan-worker.js, the exact code the app
// uses, including its reader thread pool) from the command line.
//
//   npm run build
//   npm run scan-cli -- <folder> [--concurrency N] [--json out.json] [--quiet]

import { Worker } from 'node:worker_threads'
import { writeFileSync, existsSync } from 'node:fs'
import { resolve, sep, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const script = join(here, '..', 'out', 'main', 'scan-worker.js')
if (!existsSync(script)) {
  console.error('Build first: npm run build')
  process.exit(1)
}

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
const concurrency = Number(flag('--concurrency') ?? 8)
const jsonOut = flag('--json')
const quiet = args.includes('--quiet')
const target = resolve(args.filter((a) => !a.startsWith('--'))[0] ?? '.')

const worker = new Worker(script, {
  workerData: { role: 'coordinator', script },
  resourceLimits: { maxOldGenerationSizeMb: 4096 }
})
const t0 = Date.now()
worker.on('message', (msg) => {
  if (msg.type === 'progress' && !quiet) {
    const p = msg.progress
    process.stderr.write(`\r${p.files.toLocaleString()} files  ${(p.alloc / 2 ** 30).toFixed(2)} GiB  ${p.errors} errors  `)
  } else if (msg.type === 'done') {
    const r = msg.result
    if (!quiet) process.stderr.write('\n')
    const s = r.stats
    console.log(JSON.stringify({
      root: r.root,
      seconds: (Date.now() - t0) / 1000,
      concurrency,
      alloc: s.alloc,
      logical: s.logical,
      files: s.files,
      dirs: s.dirs,
      cloudFiles: s.cloudFiles,
      cloudLogical: s.cloudLogical,
      links: s.links,
      hardlinkDupes: s.hardlinkDupes,
      hardlinkDupeBytes: s.hardlinkDupeBytes,
      hardlinkDupeLogical: s.hardlinkDupeLogical,
      statFallbackFiles: s.statFallbackFiles,
      errors: r.errorCount,
      nodes: r.nodes.length,
      junk: r.junk.length,
      heapUsedMb: Math.round(process.memoryUsage().heapUsed / 2 ** 20)
    }, null, 2))
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify(r))
    void worker.terminate()
  } else if (msg.type === 'failed') {
    console.error('Scan failed:', msg.message)
    process.exitCode = 1
    void worker.terminate()
  }
})
worker.postMessage({
  type: 'scan',
  options: {
    root: target,
    platform: process.platform,
    sep,
    caches: [],
    managedRoots: [],
    home: '',
    insideJunk: false,
    nodeBudget: 60000,
    topFiles: 500,
    maxErrors: 10000,
    concurrency,
    measureOnly: false
  }
})
