// Platform-independent accumulation of one directory's entries. The platform
// readers enumerate and size entries, then feed them in here.

import type { DirListing, FileRec } from './protocol'
import { markerForDir, markerForFile } from './markers'

/** How many of a directory's largest files are always returned. */
export const KEEP_PER_DIR = 32

const SPECIAL_IMAGES = new Set(['ext4.vhdx', 'docker_data.vhdx', 'docker.raw', 'docker.qcow2'])

export class ListingBuilder {
  readonly listing: DirListing = {
    dirs: [],
    files: 0,
    alloc: 0,
    logical: 0,
    maxMtime: 0,
    cloudFiles: 0,
    cloudLogical: 0,
    links: 0,
    big: [],
    hard: [],
    special: [],
    markers: 0,
    entryErrors: [],
    logicalFallback: 0,
    statFallback: 0
  }
  /** Sorted by alloc descending, at most KEEP_PER_DIR long. */
  private top: FileRec[] = []
  private extra: FileRec[] = []

  constructor(private readonly threshold: number) {}

  addDir(name: string, mtime: number): void {
    this.listing.dirs.push({ name, mtime })
    this.listing.markers |= markerForDir(name)
  }

  addLink(): void {
    this.listing.links++
  }

  addError(name: string, code: string): void {
    this.listing.entryErrors.push({ name, code })
  }

  addFile(rec: FileRec, nlink: number): void {
    const l = this.listing
    l.files++
    l.alloc += rec.alloc
    l.logical += rec.logical
    if (rec.mtime > l.maxMtime) l.maxMtime = rec.mtime
    if (rec.cloud) {
      l.cloudFiles++
      l.cloudLogical += rec.logical
    }
    l.markers |= markerForFile(rec.name)
    if (nlink > 1 && rec.key) {
      l.hard.push({ key: rec.key, name: rec.name, nlink, alloc: rec.alloc, logical: rec.logical, cloud: rec.cloud })
    }
    if (SPECIAL_IMAGES.has(rec.name.toLowerCase())) l.special.push(rec)
    this.offerBig(rec)
  }

  private offerBig(rec: FileRec): void {
    const top = this.top
    const t = this.threshold
    if (top.length < KEEP_PER_DIR || rec.alloc > top[top.length - 1]!.alloc) {
      // Binary insertion keeps `top` sorted descending.
      let lo = 0
      let hi = top.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (top[mid]!.alloc >= rec.alloc) lo = mid + 1
        else hi = mid
      }
      top.splice(lo, 0, rec)
      if (top.length > KEEP_PER_DIR) {
        const evicted = top.pop()!
        if (t > 0 && evicted.alloc >= t) this.extra.push(evicted)
      }
    } else if (t > 0 && rec.alloc >= t) {
      this.extra.push(rec)
    }
  }

  finish(): DirListing {
    this.listing.big = this.extra.length ? this.top.concat(this.extra) : this.top
    return this.listing
  }
}
