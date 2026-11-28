// Installed applications and their size.
//
// Windows: the Uninstall registry keys (HKLM 64-bit, HKLM WOW6432Node, HKCU).
// Each entry's InstallLocation (or, when missing, the folder of its
// DisplayIcon) is measured with the same scanner as the main view. Entries
// without a usable folder fall back to the vendor's EstimatedSize, shown as
// an estimate.
// macOS: every *.app bundle in /Applications and ~/Applications, measured.

import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, normalize } from 'node:path'
import { promisify } from 'node:util'
import { pathKey } from '@shared/paths'
import type { AppsState, InstalledApp } from '@shared/types'
import { measureFolders } from './scan-manager'
import { parseInstallDate } from './install-date'

const run = promisify(execFile)

const REG_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$roots = @(
  @{ hive = 'HKLM'; path = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' },
  @{ hive = 'HKLM (32-bit)'; path = 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' },
  @{ hive = 'HKCU'; path = 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' }
)
$out = foreach ($r in $roots) {
  Get-ItemProperty $r.path | Where-Object {
    $_.DisplayName -and $_.SystemComponent -ne 1 -and -not $_.ParentKeyName -and
    ($_.ReleaseType -notmatch 'Update|Hotfix|Security Update')
  } | ForEach-Object {
    [pscustomobject]@{
      key = $_.PSChildName; hive = $r.hive
      name = [string]$_.DisplayName; version = [string]$_.DisplayVersion
      publisher = [string]$_.Publisher; location = [string]$_.InstallLocation
      icon = [string]$_.DisplayIcon; size = $_.EstimatedSize; date = [string]$_.InstallDate
    }
  }
}
ConvertTo-Json -InputObject @($out) -Compress -Depth 2
`

interface RegApp {
  key: string
  hive: string
  name: string
  version: string
  publisher: string
  location: string
  icon: string
  size: number | null
  date: string
}

function clean(s: string | null | undefined): string | null {
  const t = (s ?? '').trim().replace(/^"+|"+$/g, '').trim()
  return t.length ? t : null
}

/** Registry values sometimes use forward slashes or a trailing separator. */
function normDir(p: string): string {
  const n = normalize(p)
  return n.length > 3 && /[\\/]$/.test(n) ? n.slice(0, -1) : n
}

/** Folders that are shared by many programs: measuring them would be wrong. */
function sharedRoots(): Set<string> {
  const env = process.env
  const home = homedir()
  const list = [
    env.SystemRoot,
    env.SystemRoot && join(env.SystemRoot, 'System32'),
    env.SystemRoot && join(env.SystemRoot, 'SysWOW64'),
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
    env.ProgramW6432,
    env.ProgramData,
    env.CommonProgramFiles,
    env['CommonProgramFiles(x86)'],
    env.APPDATA,
    env.LOCALAPPDATA,
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Microsoft'),
    home,
    dirname(home)
  ]
  return new Set(list.filter((x): x is string => !!x).map((x) => pathKey(normDir(x), 'win32')))
}

function isUsableDir(p: string, shared: Set<string>): boolean {
  if (/^[a-z]:\\?$/i.test(p)) return false
  const key = pathKey(normDir(p), 'win32')
  if (shared.has(key)) return false
  const sys = process.env.SystemRoot
  if (sys && key.startsWith(pathKey(sys, 'win32') + '\\')) return false
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

async function windowsApps(): Promise<InstalledApp[]> {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', REG_SCRIPT], {
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    encoding: 'utf8'
  })
  const raw = JSON.parse(stdout.trim() || '[]') as RegApp[] | RegApp
  const entries = Array.isArray(raw) ? raw : [raw]
  const shared = sharedRoots()
  const seen = new Set<string>()
  const apps: InstalledApp[] = []
  for (const e of entries) {
    const name = clean(e.name)
    if (!name) continue
    const dedupe = `${name}|${e.version}|${e.hive.startsWith('HKLM')}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    let location = clean(e.location)
    if (location) location = normDir(location)
    let inferred = false
    if (location && !isUsableDir(location, shared)) location = null
    if (!location) {
      // DisplayIcon is often "C:\Program Files\App\app.exe,0".
      const icon = clean(clean(e.icon)?.replace(/,\s*-?\d+$/, ''))
      if (icon && /\.(exe|ico|dll)$/i.test(icon) && existsSync(icon)) {
        const dir = dirname(icon)
        if (isUsableDir(dir, shared)) {
          location = dir
          inferred = true
        }
      }
    }
    const est = typeof e.size === 'number' && e.size > 0 ? e.size * 1024 : null
    apps.push({
      id: `${e.hive}:${e.key}`,
      name,
      version: clean(e.version),
      publisher: clean(e.publisher),
      installDate: parseInstallDate(clean(e.date)),
      location: location ? normDir(location) : null,
      locationInferred: inferred,
      estimate: est,
      measuredAlloc: null,
      measuredFiles: null,
      sharedLocation: false,
      measureError: null,
      source: e.hive
    })
  }
  return apps
}

async function macApps(): Promise<InstalledApp[]> {
  const dirs = ['/Applications', join(homedir(), 'Applications')]
  const apps: InstalledApp[] = []
  for (const d of dirs) {
    let names: string[] = []
    try {
      names = await readdir(d)
    } catch {
      continue
    }
    for (const n of names) {
      if (!n.endsWith('.app')) continue
      const p = join(d, n)
      apps.push({
        id: p,
        name: basename(n, '.app'),
        version: null,
        publisher: null,
        installDate: null,
        location: p,
        locationInferred: false,
        estimate: null,
        measuredAlloc: null,
        measuredFiles: null,
        sharedLocation: false,
        measureError: null,
        source: d
      })
    }
  }
  return apps
}

export class AppsManager {
  state: AppsState = { apps: [], measuring: false, measuredAt: null, progress: null, note: null }
  private loaded = false
  private cancelMeasure: (() => void) | null = null

  constructor(
    private readonly cacheDir: string,
    private readonly emit: (s: AppsState) => void
  ) {}

  private get cacheFile(): string {
    return join(this.cacheDir, 'apps.json')
  }

  async get(): Promise<AppsState> {
    if (this.loaded) return this.state
    this.loaded = true
    try {
      const cached = JSON.parse(await readFile(this.cacheFile, 'utf8')) as AppsState
      if (Array.isArray(cached.apps)) {
        // Older caches kept InstallDate values that are not dates.
        for (const a of cached.apps) a.installDate = parseInstallDate(a.installDate)
        this.state = { ...cached, measuring: false, progress: null }
      }
    } catch {
      /* no cache */
    }
    if (this.state.apps.length === 0) await this.refreshList()
    return this.state
  }

  private async refreshList(): Promise<void> {
    let apps: InstalledApp[] = []
    let note: string | null = null
    try {
      if (process.platform === 'win32') apps = await windowsApps()
      else if (process.platform === 'darwin') apps = await macApps()
      else note = 'Installed-app listing is only implemented for Windows and macOS.'
    } catch (e) {
      note = `Could not list installed apps: ${(e as Error).message}`
    }
    // Keep earlier measurements for apps that are still installed.
    const prev = new Map(this.state.apps.map((a) => [a.id, a]))
    for (const a of apps) {
      const p = prev.get(a.id)
      if (p && p.location === a.location) {
        a.measuredAlloc = p.measuredAlloc
        a.measuredFiles = p.measuredFiles
        a.measureError = p.measureError
      }
    }
    const counts = new Map<string, number>()
    for (const a of apps) if (a.location) counts.set(pathKey(a.location, process.platform), (counts.get(pathKey(a.location, process.platform)) ?? 0) + 1)
    for (const a of apps) a.sharedLocation = !!a.location && (counts.get(pathKey(a.location, process.platform)) ?? 0) > 1
    apps.sort((x, y) => (y.measuredAlloc ?? y.estimate ?? 0) - (x.measuredAlloc ?? x.estimate ?? 0))
    this.state = { ...this.state, apps, note }
  }

  private async persist(): Promise<void> {
    try {
      await mkdir(this.cacheDir, { recursive: true })
      await writeFile(this.cacheFile, JSON.stringify({ ...this.state, measuring: false, progress: null }))
    } catch (e) {
      console.error('Could not write apps cache:', e)
    }
  }

  /** Re-reads the app list, then measures every install folder. */
  async measure(): Promise<void> {
    if (this.state.measuring) return
    await this.refreshList()
    const targets = new Map<string, number[]>()
    this.state.apps.forEach((a, i) => {
      if (!a.location) return
      const k = pathKey(a.location, process.platform)
      if (!targets.has(k)) targets.set(k, [])
      targets.get(k)!.push(i)
    })
    const keys = [...targets.keys()]
    const paths = keys.map((k) => this.state.apps[targets.get(k)![0]!]!.location!)
    this.state = { ...this.state, measuring: true, progress: { done: 0, total: paths.length, current: paths[0] ?? null } }
    this.emit(this.state)
    if (paths.length === 0) {
      this.state = { ...this.state, measuring: false, progress: null, measuredAt: Date.now() }
      this.emit(this.state)
      return
    }
    const job = measureFolders(paths, (index, o) => {
      const apps = this.state.apps.slice()
      for (const i of targets.get(keys[index]!)!) {
        apps[i] = { ...apps[i]!, measuredAlloc: o.error ? null : o.alloc, measuredFiles: o.error ? null : o.files, measureError: o.error ?? (o.errors ? `${o.errors} items could not be read` : null) }
      }
      this.state = { ...this.state, apps, progress: { done: index + 1, total: paths.length, current: paths[index + 1] ?? null } }
      this.emit(this.state)
    })
    this.cancelMeasure = job.cancel
    await job.done
    this.cancelMeasure = null
    const apps = this.state.apps.slice().sort((x, y) => (y.measuredAlloc ?? y.estimate ?? 0) - (x.measuredAlloc ?? x.estimate ?? 0))
    this.state = { ...this.state, apps, measuring: false, progress: null, measuredAt: Date.now() }
    this.emit(this.state)
    await this.persist()
  }

  stop(): void {
    this.cancelMeasure?.()
  }
}
