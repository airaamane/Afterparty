// Move-to-trash, behind a native confirm dialog. There is no permanent delete
// anywhere in DiskLens.
//
// Windows caveat: shell.trashItem uses IFileOperation with "no UI" flags.
// When an item cannot be recycled (drive without a Recycle Bin, Recycle Bin
// disabled, item larger than the bin's maximum size), Windows then deletes it
// *permanently* without asking. We check those conditions first and refuse.

import { execFile } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { dialog, shell, type BrowserWindow } from 'electron'
import { formatBytes, formatCount } from '@shared/format'
import { isSameOrUnder } from '@shared/paths'
import { findNode } from '@shared/tree'
import type { ScanResult, TrashOutcome, TrashRequest } from '@shared/types'

const run = promisify(execFile)

interface KnownSize {
  alloc: number
  logical: number
  files: number
}

function knownSize(result: ScanResult, path: string): KnownSize | null {
  const id = findNode(result, path)
  if (id > 0) {
    const n = result.nodes[id]!
    if (n.kind !== 'other') return { alloc: n.alloc, logical: n.logical, files: n.kind === 'file' ? 1 : n.files }
  }
  const f = result.topFiles.find((x) => x.path === path)
  if (f) return { alloc: f.alloc, logical: f.logical, files: 1 }
  const j = result.junk.find((x) => x.path === path)
  if (j) return { alloc: j.alloc, logical: j.logical, files: j.files }
  return null
}

async function regDword(key: string, name: string): Promise<number | null> {
  try {
    const { stdout } = await run('reg.exe', ['query', key, '/v', name], { windowsHide: true })
    const m = /REG_DWORD\s+0x([0-9a-f]+)/i.exec(stdout)
    return m ? parseInt(m[1]!, 16) : null
  } catch {
    return null
  }
}

/** Returns a reason the item cannot be recycled safely, or null when it can. */
async function windowsRecycleBlocker(path: string, size: KnownSize): Promise<string | null> {
  const k = await import('./win32/kernel32')
  const vol = k.volumeRoot(path)
  if (!vol) return 'Could not determine the drive of this item.'
  if (k.driveType(vol) !== k.DRIVE_FIXED) {
    return `${vol} is a removable or network drive. Windows has no Recycle Bin there and would delete the item permanently.`
  }
  const policy = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer'
  if ((await regDword(policy, 'NoRecycleFiles')) === 1) {
    return 'The Recycle Bin is disabled by policy on this machine, so Windows would delete the item permanently.'
  }
  const guidPath = k.volumeGuidPath(vol)
  const guid = guidPath ? /\{[0-9a-f-]+\}/i.exec(guidPath)?.[0] : undefined
  const bitBucket = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket'
  const volKey = guid ? `${bitBucket}\\Volume\\${guid}` : null
  const nuke = (volKey ? await regDword(volKey, 'NukeOnDelete') : null) ?? (await regDword(bitBucket, 'NukeOnDelete'))
  if (nuke === 1) {
    return `The Recycle Bin is turned off for ${vol} ("Don't move files to the Recycle Bin"), so Windows would delete the item permanently.`
  }
  let capacityMb = volKey ? await regDword(volKey, 'MaxCapacity') : null
  let estimated = false
  if (capacityMb === null) {
    // Not customised: Windows' default is about 5% of the volume (more on
    // small volumes). Use 5% as a conservative estimate.
    const space = k.diskSpace(vol)
    if (space) {
      capacityMb = Math.floor((space.total * 0.05) / (1024 * 1024))
      estimated = true
    }
  }
  const bytes = Math.max(size.alloc, size.logical)
  if (capacityMb !== null && bytes > capacityMb * 1024 * 1024) {
    return (
      `This item (${formatBytes(bytes)}) is larger than the Recycle Bin on ${vol} ` +
      `(${estimated ? 'about ' : ''}${formatBytes(capacityMb * 1024 * 1024)}). Windows would delete it permanently. ` +
      `Increase the Recycle Bin size in its Properties, or remove the item yourself.`
    )
  }
  return null
}

export async function trashWithConfirm(
  win: BrowserWindow | null,
  result: ScanResult | null,
  req: TrashRequest,
  home: string
): Promise<TrashOutcome> {
  if (!result) return { ok: false, cancelled: false, message: 'No scan result.' }
  const { path } = req
  const { sep, platform } = result
  if (typeof path !== 'string' || !isSameOrUnder(path, result.root, sep, platform)) {
    return { ok: false, cancelled: false, message: 'Only items inside the scanned folder can be moved to the trash.' }
  }
  if (isSameOrUnder(result.root, path, sep, platform) || isSameOrUnder(home, path, sep, platform)) {
    return { ok: false, cancelled: false, message: 'Refusing to trash the scanned folder, your home folder, or a folder containing them.' }
  }
  try {
    await lstat(path)
  } catch {
    return { ok: false, cancelled: false, message: `${path} no longer exists.` }
  }
  const size = knownSize(result, path)
  if (!size) return { ok: false, cancelled: false, message: 'This item is not part of the current result. Rescan first.' }

  const binName = platform === 'win32' ? 'Recycle Bin' : 'Trash'
  if (platform === 'win32') {
    const blocker = await windowsRecycleBlocker(path, size)
    if (blocker) {
      const opts = { type: 'warning' as const, title: 'Cannot move to Recycle Bin', message: 'DiskLens will not move this item.', detail: blocker, buttons: ['OK'] }
      if (win) await dialog.showMessageBox(win, opts)
      else await dialog.showMessageBox(opts)
      return { ok: false, cancelled: false, message: blocker }
    }
  }

  const fileInfo = req.kind === 'dir' ? `${formatCount(size.files)} files, ` : ''
  const opts = {
    type: 'warning' as const,
    title: `Move to ${binName}`,
    message: `Move this ${req.kind === 'dir' ? 'folder' : 'file'} to the ${binName}?`,
    detail: `${path}\n\n${fileInfo}${formatBytes(size.alloc, platform)} on disk (${formatBytes(size.logical, platform)} logical).\n\nYou can restore it from the ${binName}.`,
    buttons: [`Move to ${binName}`, 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  }
  const answer = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  if (answer.response !== 0) return { ok: false, cancelled: true }

  try {
    await shell.trashItem(path)
  } catch (e) {
    return { ok: false, cancelled: false, message: `Could not move to ${binName}: ${(e as Error).message}` }
  }
  return { ok: true }
}
