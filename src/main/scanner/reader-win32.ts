// Windows directory reader.
//
// 1. One handle per directory, enumerated in 64 KB batches with
//    GetFileInformationByHandleEx(FileIdExtdDirectoryInfo): names, attributes,
//    reparse tags, last-write times and directory-entry sizes. No file is
//    opened, so cloud placeholders are never hydrated.
// 2. Every regular, local file is then queried by name for its real
//    allocation and link count. Directory entries are not enough: they report
//    0 bytes for WOF-compressed (CompactOS) files and can be stale for
//    hardlinks. GetFileInformationByName (Win11 24H2+) needs no handle; older
//    systems fall back to CreateFile + FileStandardInfo.
//
// The directory handle is opened with FILE_FLAG_OPEN_REPARSE_POINT and link
// reparse points are skipped by tag, so junctions and symlinks are never
// traversed.

import { ListingBuilder } from './listing'
import type { DirListing, FileRec, ReadJob } from './protocol'
import {
  CLOUD_ATTRIBUTES,
  ERROR_FILE_NOT_FOUND,
  ERROR_INVALID_PARAMETER,
  ERROR_NO_MORE_FILES,
  ERROR_NOT_SUPPORTED,
  FILE_ATTRIBUTE_DIRECTORY,
  FILE_ATTRIBUTE_REPARSE_POINT,
  filetimeToMs,
  isInvalidHandle,
  isLinkTag,
  k32,
  toExtendedPath,
  win32ErrorCode
} from '../win32/kernel32'

const FILE_LIST_DIRECTORY = 0x1
const FILE_READ_ATTRIBUTES = 0x80
const SYNCHRONIZE = 0x100000
const FILE_SHARE_ALL = 0x7
const OPEN_EXISTING = 3
const FILE_FLAG_BACKUP_SEMANTICS = 0x02000000
const FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000
const FILE_ATTRIBUTE_COMPRESSED = 0x800

// FILE_INFO_BY_HANDLE_CLASS / FILE_INFO_BY_NAME_CLASS values
const FileStandardInfo = 1
const FileFullDirectoryInfo = 14
const FileFullDirectoryRestartInfo = 15
const FileIdInfo = 18
const FileIdExtdDirectoryInfo = 19
const FileIdExtdDirectoryRestartInfo = 20
const FileStatBasicByNameInfo = 3

const ERROR_INVALID_FUNCTION = 1
const ERROR_INVALID_LEVEL = 124

const DIR_BUF = Buffer.alloc(64 * 1024)
const STAT_BUF = Buffer.alloc(128) // FILE_STAT_BASIC_INFORMATION is 104 bytes
const STD_BUF = Buffer.alloc(32) // FILE_STANDARD_INFO is 24 bytes
const ID_BUF = Buffer.alloc(32) // FILE_ID_INFO is 24 bytes

/** File systems without FileIdExtdDirectoryInfo (FAT, some SMB servers). */
let useFullDirInfo = false
/** File systems that reject GetFileInformationByName. */
let byNameUnsupported = false

function unsupported(err: number): boolean {
  return (
    err === ERROR_INVALID_PARAMETER ||
    err === ERROR_NOT_SUPPORTED ||
    err === ERROR_INVALID_FUNCTION ||
    err === ERROR_INVALID_LEVEL
  )
}

interface StatOut {
  alloc: number
  logical: number
  nlink: number
  key: string | undefined
}
const statOut: StatOut = { alloc: 0, logical: 0, nlink: 1, key: undefined }

function idKey(buf: Buffer, volOff: number, idOff: number): string {
  return (
    buf.readBigUInt64LE(volOff).toString(16) +
    ':' +
    buf.readBigUInt64LE(idOff + 8).toString(16) +
    buf.readBigUInt64LE(idOff).toString(16).padStart(16, '0')
  )
}

function statByName(path: string, cluster: number): boolean {
  const api = k32()
  const fn = api.GetFileInformationByName
  if (!fn) return false
  if (!fn(path, FileStatBasicByNameInfo, STAT_BUF, 104)) {
    if (unsupported(api.GetLastError() as number)) byNameUnsupported = true
    return false
  }
  const alloc = Number(STAT_BUF.readBigInt64LE(40))
  // Allocation of a non-resident file is always whole clusters. Anything else
  // that is at least one cluster is garbage (see the COMPRESSED note below):
  // let the caller retry through a handle.
  if (cluster > 0 && alloc >= cluster && alloc % cluster !== 0) return false
  statOut.alloc = alloc
  statOut.logical = Number(STAT_BUF.readBigInt64LE(48))
  statOut.nlink = STAT_BUF.readUInt32LE(64)
  // VolumeSerialNumber @80, FileId128 @88
  statOut.key = statOut.nlink > 1 ? idKey(STAT_BUF, 80, 88) : undefined
  return true
}

function statByHandle(path: string): boolean {
  const api = k32()
  // Not FILE_FLAG_OPEN_REPARSE_POINT: links and cloud files never get here, and
  // WOF-compressed files must be opened through the WOF filter to report their
  // compressed allocation.
  const h = api.CreateFileW(path, FILE_READ_ATTRIBUTES, FILE_SHARE_ALL, null, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, null)
  if (isInvalidHandle(h)) return false
  try {
    if (!api.GetFileInformationByHandleEx(h, FileStandardInfo, STD_BUF, 24)) return false
    statOut.alloc = Number(STD_BUF.readBigInt64LE(0))
    statOut.logical = Number(STD_BUF.readBigInt64LE(8))
    statOut.nlink = STD_BUF.readUInt32LE(16)
    statOut.key = undefined
    if (statOut.nlink > 1 && api.GetFileInformationByHandleEx(h, FileIdInfo, ID_BUF, 24)) {
      statOut.key = idKey(ID_BUF, 0, 8)
    }
    return true
  } finally {
    api.CloseHandle(h)
  }
}

export function listDirWin32(job: ReadJob, forceHandleStat = false): DirListing {
  const api = k32()
  const b = new ListingBuilder(job.threshold)
  const dirExt = toExtendedPath(job.path)
  const prefix = dirExt.endsWith('\\') ? dirExt : dirExt + '\\'
  const cluster = job.clusterSize

  const h = api.CreateFileW(
    dirExt,
    FILE_LIST_DIRECTORY | SYNCHRONIZE,
    FILE_SHARE_ALL,
    null,
    OPEN_EXISTING,
    FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
    null
  )
  if (isInvalidHandle(h)) {
    const l = b.finish()
    l.error = win32ErrorCode(api.GetLastError() as number)
    return l
  }

  try {
    let first = true
    for (;;) {
      const full = useFullDirInfo
      const cls = first
        ? full
          ? FileFullDirectoryRestartInfo
          : FileIdExtdDirectoryRestartInfo
        : full
          ? FileFullDirectoryInfo
          : FileIdExtdDirectoryInfo
      if (!api.GetFileInformationByHandleEx(h, cls, DIR_BUF, DIR_BUF.length)) {
        const err = api.GetLastError() as number
        if (err === ERROR_NO_MORE_FILES) break
        if (first && err === ERROR_FILE_NOT_FOUND) break // empty directory on some file systems
        if (first && !full && unsupported(err)) {
          useFullDirInfo = true
          continue
        }
        const l = b.finish()
        l.error = win32ErrorCode(err)
        return l
      }
      first = false

      const nameOff = full ? 68 : 88
      let off = 0
      for (;;) {
        const next = DIR_BUF.readUInt32LE(off)
        const attr = DIR_BUF.readUInt32LE(off + 56)
        const nameLen = DIR_BUF.readUInt32LE(off + 60)
        const name = DIR_BUF.toString('utf16le', off + nameOff, off + nameOff + nameLen)
        if (name !== '.' && name !== '..') {
          // Reparse tag: explicit field in the Extd class, EaSize slot otherwise.
          const tag = attr & FILE_ATTRIBUTE_REPARSE_POINT ? DIR_BUF.readUInt32LE(off + (full ? 64 : 68)) : 0
          const mtime = filetimeToMs(DIR_BUF.readBigInt64LE(off + 24))
          if (tag !== 0 && isLinkTag(tag)) {
            b.addLink()
          } else if (attr & FILE_ATTRIBUTE_DIRECTORY) {
            b.addDir(name, mtime)
          } else {
            const entryLogical = Number(DIR_BUF.readBigInt64LE(off + 40))
            const entryAlloc = Number(DIR_BUF.readBigInt64LE(off + 48))
            if (attr & CLOUD_ATTRIBUTES) {
              // Cloud placeholder: never query or open it. The directory entry
              // already says how much of it is actually on this disk (0 when it
              // is cloud-only, more if partially hydrated).
              b.addFile({ name, alloc: entryAlloc, logical: entryLogical, mtime, cloud: true }, 1)
            } else {
              const path = prefix + name
              // Windows bug (seen on 26300): for NTFS-compressed files that are
              // resident and not currently open, GetFileInformationByName
              // returns an uninitialised AllocationSize (e.g. 942 MB for a
              // 256-byte file). The handle-based query is correct, so
              // compressed files always use it.
              const useByName =
                !forceHandleStat &&
                !byNameUnsupported &&
                api.GetFileInformationByName !== null &&
                (attr & FILE_ATTRIBUTE_COMPRESSED) === 0
              let ok = useByName && statByName(path, cluster)
              if (!ok) ok = statByHandle(path)
              let alloc: number
              let logical: number
              let nlink = 1
              let key: string | undefined
              if (ok) {
                alloc = statOut.alloc
                logical = statOut.logical
                nlink = statOut.nlink
                key = statOut.key
              } else {
                // Locked or protected file (pagefile.sys, ...): the directory
                // entry still has its size, which NTFS keeps up to date.
                alloc = entryAlloc
                logical = entryLogical
                b.listing.statFallback++
              }
              // NTFS keeps tiny files inside their MFT record ("resident"): the
              // reported allocation is the 8-byte-aligned data size, but no
              // cluster is used. Explorer shows 0 bytes on disk for these.
              if (cluster > 0 && alloc > 0 && alloc < cluster && alloc % cluster !== 0) alloc = 0
              const rec: FileRec = { name, alloc, logical, mtime, cloud: false }
              if (key) rec.key = key
              b.addFile(rec, nlink)
            }
          }
        }
        if (next === 0) break
        off += next
      }
    }
  } finally {
    api.CloseHandle(h)
  }
  return b.finish()
}
