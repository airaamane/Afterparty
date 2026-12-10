import { join } from 'node:path'
import { homedir } from 'node:os'
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, screen, shell } from 'electron'
import { IPC, TRASH_DURING_SCAN_MESSAGE } from '@shared/ipc'
import type { AppState, AppsState, ScanEvent, SystemInfo, TrashOutcome, TrashRequest } from '@shared/types'
import { cleanPath, validateRescan, validateReveal } from './ipc-validate'
import { loadWindowState, trackWindowState } from './window-state'
import { readSystemInfo, type HardwareInfo } from './system-info'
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
// Hardware does not change while the app runs: query Windows once, on first use.
let hardware: Promise<HardwareInfo> | null = null

function createWindow(): void {
  const min = { width: 960, height: 600 }
  const saved = loadWindowState(min)
  win = new BrowserWindow({
    ...(saved ? saved.bounds : { width: 1360, height: 860 }),
    minWidth: min.width,
    minHeight: min.height,
    show: false,
    title: 'Afterparty',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16181d' : '#f6f7f9',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  trackWindowState(win)
  win.once('ready-to-show', () => {
    if (saved?.maximized) win?.maximize()
    win?.show()
  })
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
  // Path arguments are checked to be absolute and normalised before any
  // containment test (ipc-validate.ts). Trash does it in trashWithConfirm.
  ipcMain.handle(IPC.startScan, (_e, path: unknown) => scans.start(cleanPath(path)))
  ipcMain.handle(IPC.rescan, (_e, path: unknown) => {
    scans.start(validateRescan(path, scans.result), true)
  })
  ipcMain.handle(IPC.cancelScan, () => scans.cancel())
  ipcMain.handle(IPC.reveal, (_e, path: unknown) => {
    let p: string
    try {
      p = validateReveal(path, scans.result, apps.state.apps.flatMap((a) => (a.location ? [a.location] : [])))
    } catch {
      return // paths the app has not shown are ignored
    }
    shell.showItemInFolder(p)
  })
  ipcMain.handle(IPC.copyPath, (_e, path: unknown) => clipboard.writeText(str(path)))
  ipcMain.handle(IPC.trash, async (_e, req: TrashRequest): Promise<TrashOutcome> => {
    if (scans.status.running) return { ok: false, cancelled: false, message: TRASH_DURING_SCAN_MESSAGE }
    const r = scans.result
    const outcome = await trashWithConfirm(win, r, { path: str(req?.path), kind: req?.kind === 'dir' ? 'dir' : 'file' }, homedir())
    if (outcome.ok) scans.applyRemoval(req.path)
    return outcome
  })
  ipcMain.handle(IPC.getApps, () => apps.get())
  ipcMain.handle(IPC.measureApps, () => {
    void apps.measure()
  })
  ipcMain.handle(IPC.getSystemInfo, async (): Promise<SystemInfo> => {
    const hw = await (hardware ??= readSystemInfo())
    // Monitors can change (plugged in, resolution), so these are read each time.
    const primary = screen.getPrimaryDisplay().id
    const displays = screen.getAllDisplays().map((d) => ({
      width: Math.round(d.size.width * d.scaleFactor),
      height: Math.round(d.size.height * d.scaleFactor),
      hz: d.displayFrequency > 0 ? Math.round(d.displayFrequency) : undefined,
      scale: d.scaleFactor,
      primary: d.id === primary
    }))
    return { ...hw, displays }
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
