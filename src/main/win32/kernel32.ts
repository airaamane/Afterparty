// Minimal Win32 bindings through koffi (a prebuilt N-API FFI, no compiler
// needed). Loaded lazily so non-Windows builds never touch kernel32.
//
// Why not node:fs? On Windows, libuv reports *every* reparse point as a
// symlink in readdir (OneDrive files, WOF-compressed system files...), its
// lstat falls back to following non-symlink reparse points, and it never
// exposes file attributes, so cloud placeholders cannot be recognised. The
// directory-enumeration APIs below give attributes, reparse tags and sizes for
// a whole directory in one call without opening any file.

import koffi from 'koffi'

export const ERROR_FILE_NOT_FOUND = 2
export const ERROR_PATH_NOT_FOUND = 3
export const ERROR_ACCESS_DENIED = 5
export const ERROR_NO_MORE_FILES = 18
export const ERROR_SHARING_VIOLATION = 32
export const ERROR_NOT_SUPPORTED = 50
export const ERROR_INVALID_PARAMETER = 87

export const FILE_ATTRIBUTE_DIRECTORY = 0x10
export const FILE_ATTRIBUTE_REPARSE_POINT = 0x400
export const FILE_ATTRIBUTE_OFFLINE = 0x1000
export const FILE_ATTRIBUTE_RECALL_ON_OPEN = 0x40000
export const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS = 0x400000

/** Attributes that mean "the data is not (fully) on this disk". */
export const CLOUD_ATTRIBUTES =
  FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS

export const IO_REPARSE_TAG_APPEXECLINK = 0x8000001b
export const IO_REPARSE_TAG_AF_UNIX = 0x80000023

/**
 * Reparse points we never follow: anything flagged as a name surrogate
 * (symlinks, junctions, volume mount points, WSL symlinks...) plus app
 * execution aliases and AF_UNIX sockets. Data-carrying tags such as cloud
 * files, WOF compression or dedup are treated as ordinary files/dirs.
 */
export function isLinkTag(tag: number): boolean {
  return (tag & 0x20000000) !== 0 || tag === IO_REPARSE_TAG_APPEXECLINK || tag === IO_REPARSE_TAG_AF_UNIX
}

export function win32ErrorCode(err: number): string {
  switch (err) {
    case ERROR_ACCESS_DENIED:
      return 'EACCES'
    case ERROR_FILE_NOT_FOUND:
    case ERROR_PATH_NOT_FOUND:
      return 'ENOENT'
    case ERROR_SHARING_VIOLATION:
      return 'EBUSY'
    case 1920: // ERROR_CANT_ACCESS_FILE
      return 'ECANTACCESS'
    case 21: // ERROR_NOT_READY
      return 'ENOTREADY'
    case 1392: // ERROR_FILE_CORRUPT
      return 'ECORRUPT'
    default:
      return `WIN32_${err}`
  }
}

/** `C:\x` -> `\\?\C:\x`, `\\srv\share` -> `\\?\UNC\srv\share` (long-path safe). */
export function toExtendedPath(p: string): string {
  if (p.startsWith('\\\\?\\')) return p
  if (p.startsWith('\\\\')) return '\\\\?\\UNC\\' + p.slice(2)
  return '\\\\?\\' + p
}

/** FILETIME (100 ns since 1601) as a signed 64-bit read -> ms since 1970. */
export function filetimeToMs(ft: bigint): number {
  if (ft <= 0n) return 0
  return Number(ft / 10000n) - 11644473600000
}

type Spec = Parameters<typeof koffi.out>[0]
type Fn = ReturnType<ReturnType<typeof koffi.load>['func']>

const HandleType = koffi.pointer(koffi.opaque())

function bind() {
  const k32 = koffi.load('kernel32.dll')
  const f = (name: string, ret: Spec, args: Spec[]): Fn => k32.func('__stdcall', name, ret, args)
  let getFileInformationByName: Fn | null = null
  try {
    // Windows 11 24H2+: stat by name without opening a handle.
    getFileInformationByName = f('GetFileInformationByName', 'bool', ['str16', 'int', koffi.out(koffi.pointer('uint8_t')), 'uint32'])
  } catch {
    getFileInformationByName = null
  }
  return {
    CreateFileW: f('CreateFileW', HandleType, ['str16', 'uint32', 'uint32', 'void *', 'uint32', 'uint32', 'void *']),
    CloseHandle: f('CloseHandle', 'bool', [HandleType]),
    GetFileInformationByHandleEx: f('GetFileInformationByHandleEx', 'bool', [HandleType, 'int', koffi.out(koffi.pointer('uint8_t')), 'uint32']),
    GetLastError: f('GetLastError', 'uint32', []),
    GetFileInformationByName: getFileInformationByName,
    GetDiskFreeSpaceW: f('GetDiskFreeSpaceW', 'bool', ['str16', koffi.out(koffi.pointer('uint32')), koffi.out(koffi.pointer('uint32')), koffi.out(koffi.pointer('uint32')), koffi.out(koffi.pointer('uint32'))]),
    GetDiskFreeSpaceExW: f('GetDiskFreeSpaceExW', 'bool', ['str16', koffi.out(koffi.pointer('uint64')), koffi.out(koffi.pointer('uint64')), koffi.out(koffi.pointer('uint64'))]),
    GetVolumePathNameW: f('GetVolumePathNameW', 'bool', ['str16', koffi.out(koffi.pointer('uint8_t')), 'uint32']),
    GetVolumeNameForVolumeMountPointW: f('GetVolumeNameForVolumeMountPointW', 'bool', ['str16', koffi.out(koffi.pointer('uint8_t')), 'uint32']),
    GetVolumeInformationW: f('GetVolumeInformationW', 'bool', ['str16', koffi.out(koffi.pointer('uint8_t')), 'uint32', 'void *', 'void *', 'void *', koffi.out(koffi.pointer('uint8_t')), 'uint32']),
    GetLogicalDriveStringsW: f('GetLogicalDriveStringsW', 'uint32', ['uint32', koffi.out(koffi.pointer('uint8_t'))]),
    GetDriveTypeW: f('GetDriveTypeW', 'uint32', ['str16'])
  }
}

let bound: ReturnType<typeof bind> | null = null
export function k32(): ReturnType<typeof bind> {
  if (!bound) bound = bind()
  return bound
}

export function isInvalidHandle(h: unknown): boolean {
  if (h === null || h === undefined) return true
  const a = BigInt.asUintN(64, koffi.address(h))
  return a === 0n || a === 0xffffffffffffffffn
}

function readWide(buf: Buffer): string {
  const s = buf.toString('utf16le')
  const z = s.indexOf('\0')
  return z >= 0 ? s.slice(0, z) : s
}

/** Volume root ("C:\") that contains `p`, or null. */
export function volumeRoot(p: string): string | null {
  const buf = Buffer.alloc(2048)
  if (!k32().GetVolumePathNameW(p, buf, 1024)) return null
  return readWide(buf)
}

export function clusterSize(volume: string): number {
  const spc = [0]
  const bps = [0]
  const free = [0]
  const total = [0]
  if (!k32().GetDiskFreeSpaceW(volume, spc, bps, free, total)) return 0
  return (spc[0] ?? 0) * (bps[0] ?? 0)
}

export function diskSpace(volume: string): { total: number; free: number } | null {
  const avail = [0]
  const total = [0]
  const free = [0]
  if (!k32().GetDiskFreeSpaceExW(volume, avail, total, free)) return null
  return { total: Number(total[0]), free: Number(avail[0]) }
}

export function volumeGuidPath(volume: string): string | null {
  const buf = Buffer.alloc(200)
  if (!k32().GetVolumeNameForVolumeMountPointW(volume, buf, 100)) return null
  return readWide(buf)
}

export function volumeInfo(volume: string): { label: string; fs: string } | null {
  const label = Buffer.alloc(522)
  const fs = Buffer.alloc(522)
  if (!k32().GetVolumeInformationW(volume, label, 261, null, null, null, fs, 261)) return null
  return { label: readWide(label), fs: readWide(fs) }
}

export const DRIVE_REMOVABLE = 2
export const DRIVE_FIXED = 3
export const DRIVE_REMOTE = 4

export function driveType(volume: string): number {
  return k32().GetDriveTypeW(volume) as number
}

export function logicalDrives(): string[] {
  const buf = Buffer.alloc(2048)
  const n = k32().GetLogicalDriveStringsW(1024, buf) as number
  if (!n) return []
  return buf.toString('utf16le', 0, n * 2).split('\0').filter(Boolean)
}
