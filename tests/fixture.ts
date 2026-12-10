// Generates a fixture tree on the real file system (the OS temp folder, which
// is NTFS on Windows) so the scanner is tested against real hardlinks,
// junctions/symlinks, ACLs and compression rather than mocks.

import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const MiB = 1024 * 1024
const isWin = process.platform === 'win32'

export interface Fixture {
  base: string
  root: string
  outside: string
  locked: string
  fileSymlink: boolean
  /** Files that exist exactly once (hardlinks counted once). */
  distinctFiles: number
  cleanup(): void
}

function write(p: string, bytes: number, random = true): void {
  writeFileSync(p, random ? randomBytes(bytes) : Buffer.alloc(bytes, 'abcdefgh'))
}

function winUser(): string {
  return `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
}

export function makeFixture(): Fixture {
  const base = mkdtempSync(join(tmpdir(), 'afterparty-fixture-'))
  const root = join(base, 'root')
  const outside = join(base, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
  let files = 0

  // Plain files
  write(join(root, 'a.bin'), MiB)
  files++
  writeFileSync(join(root, 'tiny.txt'), 'x'.repeat(100)) // NTFS-resident
  files++
  mkdirSync(join(root, 'docs'))
  write(join(root, 'docs', 'report.txt'), 200 * 1024)
  files++

  // Hardlinks: one 2 MiB file reachable through three names in two folders.
  mkdirSync(join(root, 'hard'))
  mkdirSync(join(root, 'other'))
  write(join(root, 'hard', 'original.bin'), 2 * MiB)
  files++
  linkSync(join(root, 'hard', 'original.bin'), join(root, 'hard', 'link.bin'))
  linkSync(join(root, 'hard', 'original.bin'), join(root, 'other', 'link2.bin'))

  // A link to a big folder outside the tree: following it would add 3 MiB.
  write(join(outside, 'big.bin'), 3 * MiB)
  symlinkSync(outside, join(root, 'linked-dir'), 'junction')
  let fileSymlink = false
  try {
    symlinkSync(join(outside, 'big.bin'), join(root, 'linked-file.bin'), 'file')
    fileSymlink = true
  } catch {
    // Windows without Developer Mode or admin cannot create file symlinks.
  }

  // An unreadable folder.
  const locked = join(root, 'locked')
  mkdirSync(locked)
  write(join(locked, 'secret.bin'), 512 * 1024)
  // Not counted in distinctFiles: the scanner cannot see it.
  if (isWin) execFileSync('icacls', [locked, '/deny', `${winUser()}:(RD)`], { stdio: 'ignore' })
  else chmodSync(locked, 0o000)

  // A JS project with nested node_modules and build output.
  const proj = join(root, 'proj')
  mkdirSync(join(proj, 'src'), { recursive: true })
  writeFileSync(join(proj, 'package.json'), '{"name":"proj"}')
  files++
  write(join(proj, 'src', 'app.js'), 10 * 1024)
  files++
  mkdirSync(join(proj, 'node_modules', 'lib', 'node_modules', 'inner'), { recursive: true })
  write(join(proj, 'node_modules', 'lib', 'index.js'), 50 * 1024)
  files++
  write(join(proj, 'node_modules', 'lib', 'node_modules', 'inner', 'x.js'), 30 * 1024)
  files++
  mkdirSync(join(proj, 'dist'))
  write(join(proj, 'dist', 'bundle.js'), 40 * 1024)
  files++
  // A folder called "dist" outside any JS project is NOT build output.
  mkdirSync(join(root, 'docs', 'dist'))
  write(join(root, 'docs', 'dist', 'keep.txt'), 8 * 1024)
  files++

  // A Python virtualenv and a Rust target dir.
  mkdirSync(join(root, 'py', '.venv', 'lib'), { recursive: true })
  writeFileSync(join(root, 'py', '.venv', 'pyvenv.cfg'), 'home = /usr/bin')
  files++
  write(join(root, 'py', '.venv', 'lib', 'site.py'), 64 * 1024)
  files++
  mkdirSync(join(root, 'rust', 'target', 'debug'), { recursive: true })
  writeFileSync(join(root, 'rust', 'Cargo.toml'), '[package]')
  files++
  write(join(root, 'rust', 'target', 'debug', 'app.exe'), 300 * 1024)
  files++

  // Size-on-disk specials (Windows / NTFS).
  if (isWin) {
    mkdirSync(join(root, 'ntfs'))
    write(join(root, 'ntfs', 'compressed.txt'), 4 * MiB, false)
    execFileSync('compact', ['/c', join(root, 'ntfs', 'compressed.txt')], { stdio: 'ignore' })
    files++
    // Tiny + compressed: resident in the MFT. Exercises the Windows bug where
    // GetFileInformationByName reports garbage allocation for such files.
    writeFileSync(join(root, 'ntfs', 'tiny-compressed.txt'), 'y'.repeat(300))
    execFileSync('compact', ['/c', join(root, 'ntfs', 'tiny-compressed.txt')], { stdio: 'ignore' })
    files++
    write(join(root, 'ntfs', 'wof.txt'), 4 * MiB, false)
    execFileSync('compact', ['/c', '/exe:xpress8k', join(root, 'ntfs', 'wof.txt')], { stdio: 'ignore' })
    files++
    writeFileSync(join(root, 'ntfs', 'sparse.bin'), '')
    execFileSync('fsutil', ['sparse', 'setflag', join(root, 'ntfs', 'sparse.bin')], { stdio: 'ignore' })
    execFileSync('fsutil', ['file', 'seteof', join(root, 'ntfs', 'sparse.bin'), String(64 * MiB)], { stdio: 'ignore' })
    files++
  }

  return {
    base,
    root,
    outside,
    locked,
    fileSymlink,
    distinctFiles: files,
    cleanup() {
      try {
        if (isWin) execFileSync('icacls', [locked, '/remove:d', winUser()], { stdio: 'ignore' })
        else chmodSync(locked, 0o755)
      } catch {
        /* best effort */
      }
      rmSync(base, { recursive: true, force: true })
    }
  }
}
