// Pure parts of the trash flow: what the result knows about an item's size,
// and the confirm dialog's wording. No Electron imports, so they can be
// unit tested.

import { formatBytes, formatCount } from '@shared/format'
import { findNode } from '@shared/tree'
import type { ScanResult } from '@shared/types'

export interface KnownSize {
  alloc: number
  logical: number
  files: number
  /** Part of `alloc` that stays allocated because of hardlinks elsewhere. */
  sharedAlloc: number
}

export function knownSize(result: ScanResult, path: string): KnownSize | null {
  const id = findNode(result, path)
  if (id > 0) {
    const n = result.nodes[id]!
    if (n.kind !== 'other') {
      return { alloc: n.alloc, logical: n.logical, files: n.kind === 'file' ? 1 : n.files, sharedAlloc: n.shared?.alloc ?? 0 }
    }
  }
  const f = result.topFiles.find((x) => x.path === path)
  if (f) return { alloc: f.alloc, logical: f.logical, files: 1, sharedAlloc: f.linked ? f.alloc : 0 }
  const j = result.junk.find((x) => x.path === path)
  if (j) return { alloc: j.alloc, logical: j.logical, files: j.files, sharedAlloc: j.shared?.alloc ?? 0 }
  return null
}

/** The detail text of the "Move to Recycle Bin/Trash?" dialog. */
export function confirmDetail(path: string, kind: 'dir' | 'file', size: KnownSize, platform: string): string {
  const bin = platform === 'win32' ? 'Recycle Bin' : 'Trash'
  const b = (n: number) => formatBytes(n, platform)
  const fileInfo = kind === 'dir' ? `${formatCount(size.files)} files, ` : ''
  const lines = [path, '', `${fileInfo}${b(size.alloc)} on disk (${b(size.logical)} logical).`]
  const shared = Math.min(size.sharedAlloc, size.alloc)
  if (shared > 0) {
    const what = kind === 'dir' ? 'some of these files are' : 'this file is'
    lines.push(`${b(shared)} of that stays allocated after the move: ${what} also hardlinked from elsewhere. Moving it frees ${b(size.alloc - shared)}.`)
  }
  lines.push('', `You can restore it from the ${bin}.`)
  return lines.join('\n')
}
