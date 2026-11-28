// Helpers for Share values (the hardlinked part of a node's size, see
// ScanNode.shared and ScanNode.ext).

import type { Share } from './types'

export function emptyShare(): Share {
  return { alloc: 0, logical: 0, files: 0 }
}

export function isEmptyShare(s: Share | undefined | null): boolean {
  return !s || (s.alloc === 0 && s.logical === 0 && s.files === 0)
}

/** `s` itself when it holds anything, otherwise undefined (keeps results small). */
export function shareOrNone(s: Share | undefined | null): Share | undefined {
  return isEmptyShare(s) ? undefined : { alloc: s!.alloc, logical: s!.logical, files: s!.files }
}

/** a + b·sign, each field clamped at 0. */
export function addShare(a: Share | undefined | null, b: Share | undefined | null, sign = 1): Share {
  return {
    alloc: Math.max(0, (a?.alloc ?? 0) + sign * (b?.alloc ?? 0)),
    logical: Math.max(0, (a?.logical ?? 0) + sign * (b?.logical ?? 0)),
    files: Math.max(0, (a?.files ?? 0) + sign * (b?.files ?? 0))
  }
}

/** Bytes on disk that deleting this node or item would give back. */
export function freeable(x: { alloc: number; shared?: Share }): number {
  return Math.max(0, x.alloc - (x.shared?.alloc ?? 0))
}
