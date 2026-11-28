import { isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { IPC } from '@shared/ipc'
import type { AppState, AppsState, ScanEvent, TrashRequest } from '@shared/types'
import { isSameOrUnder } from '@shared/paths'
import { ScanManager } from './scan-manager'
import { AppsManager } from './apps'
import { listDrives } from './drives'
import { trashWithConfirm } from './trash'

let win: BrowserWindow | null = null

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

// Not "cache": that is Chromium's HTTP cache folder on case-insensitive file systems.
const cacheDir = () => join(app.getPath('userData'), 'scan-cache')
let scans: ScanManager
let apps: AppsManager

function createWindow(): void {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'DiskLens',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16181d' : '#f6f7f9',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win?.show())
  // The renderer never opens windows or navigates away.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  win.on('closed', () => (win = null))
}

function str(v: unknown): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 32_767) throw new Error('Invalid path argument')
  return v
}

/** Scan targets must be absolute; a relative path would resolve against the app's working folder. */
function absPath(v: unknown): string {
  const p = str(v)
  if (!isAbsolute(p)) throw new Error(`Not an absolute path: ${p}`)
  return p
}

function insideScan(p: string): boolean {
  const r = scans.result
  return !!r && isSameOrUnder(p, r.root, r.sep, r.platform)
}

/** Reveal is only allowed for paths the app has shown: scan items and app folders. */
function knownPath(p: string): boolean {
  const sep = process.platform === 'win32' ? '\\' : '/'
  return insideScan(p) || apps.state.apps.some((a) => a.location !== null && isSameOrUnder(p, a.location, sep, process.platform))
}

function registerIpc(): void {
  ipcMain.handle(IPC.getState, (): AppState => ({
    platform: process.platform,
    home: homedir(),
    result: scans.result,
    cachedAt: scans.cachedAt,
    status: scans.status
  }))
  ipcMain.handle(IPC.listDrives, () => listDrives())
  ipcMain.handle(IPC.pickFolder, async () => {
    const opts = { title: 'Choose a folder or drive to scan', properties: ['openDirectory' as const, 'dontAddToRecent' as const] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.startScan, (_e, path: unknown) => scans.start(absPath(path)))
  ipcMain.handle(IPC.rescan, (_e, path: unknown) => {
    const p = str(path)
    if (!insideScan(p)) throw new Error('Not part of the current result')
    scans.start(p, true)
  })
  ipcMain.handle(IPC.cancelScan, () => scans.cancel())
  ipcMain.handle(IPC.reveal, (_e, path: unknown) => {
    const p = str(path)
    if (knownPath(p)) shell.showItemInFolder(p)
  })
  ipcMain.handle(IPC.copyPath, (_e, path: unknown) => clipboard.writeText(str(path)))
  ipcMain.handle(IPC.trash, async (_e, req: TrashRequest) => {
    const r = scans.result
    const outcome = await trashWithConfirm(win, r, { path: str(req?.path), kind: req?.kind === 'dir' ? 'dir' : 'file' }, homedir())
    if (outcome.ok) scans.applyRemoval(req.path)
    return outcome
  })
  ipcMain.handle(IPC.getApps, () => apps.get())
  ipcMain.handle(IPC.measureApps, () => {
    void apps.measure()
  })
}

app.whenReady().then(async () => {
  scans = new ScanManager(cacheDir(), (e: ScanEvent) => send(IPC.scanEvent, e))
  apps = new AppsManager(cacheDir(), (s: AppsState) => send(IPC.appsEvent, s))
  await scans.loadCache()
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  scans?.cancel(true)
  apps?.stop()
  if (process.platform !== 'darwin') app.quit()
})
