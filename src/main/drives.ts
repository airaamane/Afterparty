import { readdirSync, statfsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DriveInfo } from '@shared/types'

function posixSpace(p: string): { total: number | null; free: number | null } {
  try {
    const s = statfsSync(p)
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize }
  } catch {
    return { total: null, free: null }
  }
}

export async function listDrives(): Promise<DriveInfo[]> {
  if (process.platform === 'win32') {
    const k = await import('./win32/kernel32')
    const out: DriveInfo[] = []
    for (const d of k.logicalDrives()) {
      const type = k.driveType(d)
      const space = k.diskSpace(d)
      if (!space) continue // empty card reader / optical drive
      const info = k.volumeInfo(d)
      const kind = type === k.DRIVE_REMOVABLE ? 'Removable' : type === k.DRIVE_REMOTE ? 'Network' : 'Local Disk'
      out.push({ path: d, label: `${info?.label || kind} (${d.slice(0, 2)})`, total: space.total, free: space.free })
    }
    return out
  }
  const out: DriveInfo[] = [{ path: '/', label: 'System (/)', ...posixSpace('/') }]
  if (process.platform === 'darwin') {
    try {
      for (const v of readdirSync('/Volumes')) out.push({ path: join('/Volumes', v), label: v, ...posixSpace(join('/Volumes', v)) })
    } catch {
      /* none */
    }
  }
  out.push({ path: homedir(), label: 'Home', ...posixSpace(homedir()) })
  return out
}
