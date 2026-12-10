// Validation of path arguments that arrive from the renderer. Pure (no
// Electron imports) so it can be unit tested.
//
// Containment checks (isSameOrUnder) are string prefix tests, so a path must
// be absolute and already in normal form before it is compared: otherwise
// "C:\Users\me\..\..\Windows" would pass as being under "C:\Users\me".

import { posix, win32 } from 'node:path'
import { isSameOrUnder } from '@shared/paths'
import type { ScanResult } from '@shared/types'

/** An absolute path equal to its own `path.resolve` form, or throws. */
export function cleanPath(v: unknown, platform: string = process.platform): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 32_767 || v.includes('\0')) throw new Error('Invalid path argument')
  const p = platform === 'win32' ? win32 : posix
  // A relative path would resolve against the app's working folder.
  if (!p.isAbsolute(v)) throw new Error(`Not an absolute path: ${v}`)
  // Rejects ".." and "." segments, doubled or mixed separators and the like.
  if (p.resolve(v) !== v) throw new Error(`Not a normalised path: ${v}`)
  return v
}

/** "Rescan folder": only folders inside the current result. */
export function validateRescan(v: unknown, result: ScanResult | null): string {
  const p = cleanPath(v, result?.platform)
  if (!result || !isSameOrUnder(p, result.root, result.sep, result.platform)) throw new Error('Not part of the current result')
  return p
}

/** "Show in Explorer": only paths the app has shown (scan items, app folders). */
export function validateReveal(v: unknown, result: ScanResult | null, appLocations: string[], platform: string = process.platform): string {
  const p = cleanPath(v, platform)
  const sep = platform === 'win32' ? '\\' : '/'
  const inScan = !!result && isSameOrUnder(p, result.root, result.sep, result.platform)
  if (!inScan && !appLocations.some((a) => isSameOrUnder(p, a, sep, platform))) throw new Error('Not a path Afterparty has shown')
  return p
}

/**
 * Move to trash: inside the scanned folder, and neither the scanned folder,
 * the home folder, nor anything containing them. Returns a message for the
 * user when refused, null when allowed.
 */
export function trashRefusal(path: string, result: ScanResult, home: string): string | null {
  const { sep, platform } = result
  try {
    cleanPath(path, platform)
  } catch (e) {
    return (e as Error).message
  }
  if (!isSameOrUnder(path, result.root, sep, platform)) return 'Only items inside the scanned folder can be moved to the trash.'
  if (isSameOrUnder(result.root, path, sep, platform) || (home && isSameOrUnder(home, path, sep, platform))) {
    return 'Refusing to trash the scanned folder, your home folder, or a folder containing them.'
  }
  return null
}
