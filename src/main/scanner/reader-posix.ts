// macOS / Linux directory reader: readdir + lstat. `blocks * 512` is the
// allocated size on every POSIX file system Node supports. Symlinks are never
// followed (lstat + Dirent types). Hardlinks are keyed on dev + ino.
//
// macOS iCloud "dataless" files report 0 blocks, so they count as 0 bytes on
// disk without being materialised: lstat never reads file data.

import { lstatSync, opendirSync } from 'node:fs'
import { ListingBuilder } from './listing'
import type { DirListing, ReadJob } from './protocol'

function errCode(e: unknown): string {
  return (e as NodeJS.ErrnoException)?.code ?? 'EUNKNOWN'
}

export function listDirPosix(job: ReadJob): DirListing {
  const b = new ListingBuilder(job.threshold)
  const base = job.path.endsWith('/') ? job.path : job.path + '/'
  let dir
  try {
    dir = opendirSync(job.path, { bufferSize: 256 })
  } catch (e) {
    const l = b.finish()
    l.error = errCode(e)
    return l
  }
  try {
    for (;;) {
      let ent
      try {
        ent = dir.readSync()
      } catch (e) {
        const l = b.finish()
        l.error = errCode(e)
        return l
      }
      if (!ent) break
      const name = ent.name
      if (ent.isSymbolicLink()) {
        b.addLink()
        continue
      }
      let st
      try {
        st = lstatSync(base + name, { bigint: true })
      } catch (e) {
        b.addError(name, errCode(e))
        continue
      }
      const mtime = Number(st.mtimeMs)
      if (st.isSymbolicLink()) b.addLink()
      else if (st.isDirectory()) b.addDir(name, mtime)
      else if (st.isFile()) {
        const logical = Number(st.size)
        let alloc: number
        if (typeof st.blocks === 'bigint') {
          alloc = Number(st.blocks) * 512
        } else {
          alloc = logical
          b.listing.logicalFallback++
        }
        const nlink = Number(st.nlink)
        b.addFile(
          { name, alloc, logical, mtime, cloud: false, ...(nlink > 1 ? { key: `${st.dev}:${st.ino}` } : {}) },
          nlink
        )
      }
      // FIFOs, sockets and device nodes take no data blocks: ignored.
    }
  } finally {
    dir.closeSync()
  }
  return b.finish()
}
