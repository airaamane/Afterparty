// The only bridge between the sandboxed renderer and Electron. It exposes a
// small, typed API (no raw ipcRenderer) on window.afterparty.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type AfterpartyApi } from '@shared/ipc'
import type { AppsState, ScanEvent } from '@shared/types'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: AfterpartyApi = {
  getState: () => ipcRenderer.invoke(IPC.getState),
  listDrives: () => ipcRenderer.invoke(IPC.listDrives),
  pickFolder: () => ipcRenderer.invoke(IPC.pickFolder),
  startScan: (path) => ipcRenderer.invoke(IPC.startScan, path),
  rescan: (path) => ipcRenderer.invoke(IPC.rescan, path),
  cancelScan: () => ipcRenderer.invoke(IPC.cancelScan),
  reveal: (path) => ipcRenderer.invoke(IPC.reveal, path),
  copyPath: (path) => ipcRenderer.invoke(IPC.copyPath, path),
  trash: (req) => ipcRenderer.invoke(IPC.trash, req),
  getApps: () => ipcRenderer.invoke(IPC.getApps),
  measureApps: () => ipcRenderer.invoke(IPC.measureApps),
  getSystemInfo: () => ipcRenderer.invoke(IPC.getSystemInfo),
  copyText: (text) => ipcRenderer.invoke(IPC.copyText, text),
  saveImage: (png, name) => ipcRenderer.invoke(IPC.saveImage, png, name),
  onScanEvent: (cb) => subscribe<ScanEvent>(IPC.scanEvent, cb),
  onAppsEvent: (cb) => subscribe<AppsState>(IPC.appsEvent, cb)
}

contextBridge.exposeInMainWorld('afterparty', api)
