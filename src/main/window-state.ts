// Remembers the main window's size, position and maximized state between
// runs, in userData/window-state.json.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, screen, type BrowserWindow, type Rectangle } from 'electron'

interface Saved {
  bounds: Rectangle
  maximized: boolean
}

const file = () => join(app.getPath('userData'), 'window-state.json')

function isRect(b: unknown): b is Rectangle {
  const r = b as Rectangle
  return !!r && [r.x, r.y, r.width, r.height].every((v) => Number.isFinite(v))
}

/**
 * The saved bounds, if they are still usable: big enough, and mostly on a
 * connected display (a monitor may have been unplugged since).
 */
export function loadWindowState(min: { width: number; height: number }): Saved | null {
  try {
    const s = JSON.parse(readFileSync(file(), 'utf8')) as Saved
    if (!isRect(s.bounds) || s.bounds.width < min.width || s.bounds.height < min.height) return null
    const area = screen.getDisplayMatching(s.bounds).workArea
    const w = Math.min(s.bounds.x + s.bounds.width, area.x + area.width) - Math.max(s.bounds.x, area.x)
    const h = Math.min(s.bounds.y + s.bounds.height, area.y + area.height) - Math.max(s.bounds.y, area.y)
    if (w < s.bounds.width / 2 || h < s.bounds.height / 2) return null
    return { bounds: s.bounds, maximized: !!s.maximized }
  } catch {
    return null
  }
}

/** Saves the window's normal (un-maximized) bounds when it closes. */
export function trackWindowState(win: BrowserWindow): void {
  win.on('close', () => {
    try {
      const saved: Saved = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
      writeFileSync(file(), JSON.stringify(saved))
    } catch (e) {
      console.error('Could not save window state:', e)
    }
  })
}
