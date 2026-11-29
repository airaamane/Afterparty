// "This PC": the basic configuration Windows reports, read once with one
// PowerShell/CIM script. No admin rights or drivers. Live readings (load,
// temperatures, clocks) are deliberately out of scope.
//
// Elsewhere (macOS, Linux builds) only what Node's os module knows is shown.

import { execFile } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'
import type { SystemInfo } from '@shared/types'

const run = promisify(execFile)

/** SystemInfo without displays, which main adds from Electron's screen API. */
export type HardwareInfo = Omit<SystemInfo, 'displays'>

// Dates are formatted in PowerShell: ConvertTo-Json would emit "\/Date(...)\/".
// GPU memory is read from the display class registry keys because
// Win32_VideoController.AdapterRAM is a 32-bit value capped at 4 GB.
const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
function D($d) { if ($d) { $d.ToString('yyyy-MM-dd') } }
$bios = Get-CimInstance Win32_BIOS
$vramKey = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'
[pscustomobject]@{
  os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, OSArchitecture
  cs = Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer, Model, TotalPhysicalMemory
  board = Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer, Product
  bios = [pscustomobject]@{ SMBIOSBIOSVersion = $bios.SMBIOSBIOSVersion; ReleaseDate = D $bios.ReleaseDate }
  cpu = @(Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed, L2CacheSize, L3CacheSize)
  mem = @(Get-CimInstance Win32_PhysicalMemory | Select-Object DeviceLocator, Capacity, ConfiguredClockSpeed, Speed, Manufacturer, PartNumber, SMBIOSMemoryType)
  gpu = @(Get-CimInstance Win32_VideoController | ForEach-Object {
    [pscustomobject]@{ Name = $_.Name; PNPDeviceID = $_.PNPDeviceID; AdapterRAM = $_.AdapterRAM; DriverVersion = $_.DriverVersion; DriverDate = D $_.DriverDate }
  })
  vram = @(Get-ItemProperty $vramKey | ForEach-Object {
    $m = $_.'HardwareInformation.qwMemorySize'
    if (-not $m) { $m = $_.'HardwareInformation.MemorySize'; if ($m -is [byte[]]) { $m = [BitConverter]::ToUInt32($m, 0) } }
    [pscustomobject]@{ DriverDesc = $_.DriverDesc; Memory = $m }
  })
  disk = @(Get-PhysicalDisk | ForEach-Object {
    [pscustomobject]@{ FriendlyName = $_.FriendlyName; MediaType = $_.MediaType; BusType = $_.BusType; Size = $_.Size }
  })
} | ConvertTo-Json -Compress -Depth 4
`

type Rec = Record<string, unknown>

const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)

/** PowerShell turns one-item arrays into a bare object; accept both. */
function list(v: unknown): Rec[] {
  return (Array.isArray(v) ? v : [v]).filter(isRec)
}

/** Filler text firmware and drivers use when they have no real value. */
const PLACEHOLDER =
  /^(unknown|undefined|not specified|none|n\/a|default string|to be filled by o\.?e\.?m\.?|system manufacturer|system product name|o\.?e\.?m\.?)$/i

function text(v: unknown): string | undefined {
  if (typeof v !== 'string' && typeof v !== 'number') return undefined
  const s = String(v).replace(/\s+/g, ' ').trim()
  return s && !PLACEHOLDER.test(s) ? s : undefined
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/** Drops undefined fields, so missing values are absent rather than empty. */
function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]
  return o
}

// SMBIOS memory types (DSP0134, table "Memory Device: Type").
const MEMORY_TYPES: Record<number, string> = {
  20: 'DDR',
  21: 'DDR2',
  24: 'DDR3',
  26: 'DDR4',
  27: 'LPDDR',
  28: 'LPDDR2',
  29: 'LPDDR3',
  30: 'LPDDR4',
  34: 'DDR5',
  35: 'LPDDR5'
}
// MSFT_PhysicalDisk MediaType and BusType codes. Get-PhysicalDisk usually
// returns them as names ("SSD", "NVMe"); the codes cover the raw form.
const MEDIA: Record<number, string> = { 3: 'HDD', 4: 'SSD', 5: 'SCM' }
const BUS: Record<number, string> = {
  1: 'SCSI',
  3: 'ATA',
  6: 'Fibre Channel',
  7: 'USB',
  8: 'RAID',
  9: 'iSCSI',
  10: 'SAS',
  11: 'SATA',
  12: 'SD',
  13: 'MMC',
  14: 'Virtual',
  15: 'Virtual (file)',
  16: 'Storage Spaces',
  17: 'NVMe'
}

function code(v: unknown, names: Record<number, string>): string | undefined {
  if (typeof v === 'number') return names[v]
  const s = text(v)
  return s && s !== 'Unspecified' ? s : undefined
}

/** Raw script output -> what the tab shows. Pure, for tests. */
export function normalizeWindows(raw: unknown, fallbackTotal: number): HardwareInfo {
  const r = isRec(raw) ? raw : {}
  const osr = isRec(r.os) ? r.os : {}
  const cs = isRec(r.cs) ? r.cs : {}
  const board = isRec(r.board) ? r.board : {}
  const bios = isRec(r.bios) ? r.bios : {}

  const computer = compact({
    maker: text(cs.Manufacturer),
    model: text(cs.Model),
    board: text(board.Product),
    bios: text(bios.SMBIOSBIOSVersion),
    biosDate: text(bios.ReleaseDate)
  })

  const cpus = list(r.cpu).flatMap((c) => {
    const name = text(c.Name)
    if (!name) return []
    return [
      compact({
        name,
        cores: num(c.NumberOfCores),
        threads: num(c.NumberOfLogicalProcessors),
        maxMHz: num(c.MaxClockSpeed),
        l2KB: num(c.L2CacheSize),
        l3KB: num(c.L3CacheSize)
      })
    ]
  })

  const memRows = list(r.mem)
  const sticks = memRows.flatMap((m) => {
    const size = num(m.Capacity)
    if (!size) return []
    return [compact({ slot: text(m.DeviceLocator), size, mts: num(m.ConfiguredClockSpeed) ?? num(m.Speed), maker: text(m.Manufacturer), part: text(m.PartNumber) })]
  })
  const types = new Set(memRows.map((m) => MEMORY_TYPES[num(m.SMBIOSMemoryType) ?? 0]))
  const type = types.size === 1 ? [...types][0] : undefined
  const stickTotal = sticks.reduce((s, m) => s + m.size, 0)
  const memory = compact({ total: stickTotal || num(cs.TotalPhysicalMemory) || fallbackTotal, type, sticks })

  const vram = new Map(list(r.vram).map((v) => [text(v.DriverDesc), num(v.Memory)]))
  const gpus = list(r.gpu).flatMap((g) => {
    const name = text(g.Name)
    // Virtual adapters (remote desktop, Parsec, mirror drivers) are not PCI devices.
    if (!name || !String(g.PNPDeviceID ?? '').toUpperCase().startsWith('PCI\\')) return []
    return [compact({ name, memory: vram.get(name) ?? num(g.AdapterRAM), driver: text(g.DriverVersion), driverDate: text(g.DriverDate) })]
  })

  const disks = list(r.disk).flatMap((d) => {
    const model = text(d.FriendlyName)
    const size = num(d.Size)
    if (!model || !size) return []
    return [compact({ model, media: code(d.MediaType, MEDIA), bus: code(d.BusType, BUS), size })]
  })

  return compact({
    os: compact({ name: text(osr.Caption) ?? 'Windows', version: text(osr.Version), arch: text(osr.OSArchitecture) }),
    computer: Object.keys(computer).length ? computer : undefined,
    cpus,
    memory,
    gpus,
    disks
  })
}

/** What Node's os module reports: the fallback on every platform. */
export function basicInfo(): HardwareInfo {
  const names: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }
  const cpus = os.cpus()
  const model = text(cpus[0]?.model)
  return {
    os: { name: names[process.platform] ?? os.type(), version: os.release(), arch: os.arch() },
    cpus: model ? [compact({ name: model, threads: cpus.length, maxMHz: num(cpus[0]?.speed) })] : [],
    memory: { total: os.totalmem(), sticks: [] },
    gpus: [],
    disks: []
  }
}

/** Reads the configuration; never throws. */
export async function readSystemInfo(): Promise<HardwareInfo> {
  if (process.platform !== 'win32') return basicInfo()
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], {
      windowsHide: true,
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8'
    })
    const info = normalizeWindows(JSON.parse(stdout.replace(/^﻿/, '').trim() || '{}'), os.totalmem())
    if (info.cpus.length === 0) info.cpus = basicInfo().cpus
    return info
  } catch (e) {
    return { ...basicInfo(), note: `Could not read hardware details from Windows: ${(e as Error).message.split('\n')[0]}` }
  }
}
