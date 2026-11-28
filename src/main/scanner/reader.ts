import type { DirListing, ReadJob } from './protocol'

type Lister = (job: ReadJob, forceHandleStat?: boolean) => DirListing

let lister: Lister | null = null

/** Lists one directory synchronously with the reader for this platform. */
export async function loadLister(): Promise<Lister> {
  if (lister) return lister
  if (process.platform === 'win32') {
    const m = await import('./reader-win32')
    lister = m.listDirWin32
  } else {
    const m = await import('./reader-posix')
    lister = (job) => m.listDirPosix(job)
  }
  return lister
}
