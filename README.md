<div align="center">

<img src="build/icon.png" width="128" alt="Afterparty icon">

# Afterparty

**The cleanup crew for your abandoned projects.**

Every project you spin up leaves `node_modules`, virtualenvs, build output and
caches behind. Afterparty finds them and shows what is really filling your disk.

[![Latest release](https://img.shields.io/github/v/release/airaamane/Afterparty?label=release&color=7c3aed)](https://github.com/airaamane/Afterparty/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/airaamane/Afterparty/total?color=7c3aed)](https://github.com/airaamane/Afterparty/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)
[![Platform: Windows 10 | 11](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D6?logo=windows&logoColor=white)](https://github.com/airaamane/Afterparty/releases/latest)
[![Price: free](https://img.shields.io/badge/price-free-22c55e)](#license)
<br>
[![Electron](https://img.shields.io/badge/Electron-47848F?logo=electron&logoColor=white)](https://www.electronjs.org)
[![Svelte 5](https://img.shields.io/badge/Svelte%205-FF3E00?logo=svelte&logoColor=white)](https://svelte.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![GitHub stars](https://img.shields.io/github/stars/airaamane/Afterparty?style=flat&color=eab308)](https://github.com/airaamane/Afterparty/stargazers)

### [⬇ Download for Windows](https://github.com/airaamane/Afterparty/releases/latest)

[Code signing policy](#code-signing-policy)

</div>

https://github.com/user-attachments/assets/a1b0c329-36e8-4f7d-8e90-3012584c7af6

- **Treemap of your disk.** Every folder as a box sized by what it really uses on disk. Double-click to dive in.
- **Developer junk.** `node_modules`, `.venv`, `dist`/`.next`/`target`, package caches, and Docker and WSL disks, grouped by project, with what deleting each frees.
- **Apps.** Installed applications with their measured size.
- **This PC.** Your CPU, GPU, RAM, displays and disks, and one click to share them, dev-junk total included.
- **Safe by default.** Nothing is deleted without asking; everything goes to the Recycle Bin.

> The installer is not code-signed yet, so Windows SmartScreen may say
> "Windows protected your PC". Click **More info**, then **Run anyway**.

## About the code

A desktop app that shows exactly what is taking up storage on this machine:
a treemap you can drill into, the largest folders and files, developer junk
you can reclaim, and installed applications with their size.

Built with Electron, electron-vite, Svelte 5 (runes, no SvelteKit) and
TypeScript in strict mode. The only runtime dependencies are
[koffi](https://koffi.dev) (FFI to the Windows API) and `d3-hierarchy`
(treemap layout only).

Developed and verified on **Windows 11 Pro (build 26300), NTFS, 4 KB
clusters**. The macOS and Linux code paths compile but were never run, see
[Not verified](#not-verified).

## Running it

Requires Node 20+ (developed on Node 24.22, npm 11).

```sh
npm install
npm run dev          # app with hot reload
```

npm 11 skips package install scripts by default, so Electron's binary may not
have been downloaded. If `npm run dev` says "Electron failed to install
correctly", run `node node_modules/electron/install.js` once. koffi needs no
install script: its prebuilt binary comes from an optional dependency.

| Script | What it does |
| --- | --- |
| `npm run dev` | Start the app with Vite HMR for the renderer |
| `npm run build` | Build main, preload and renderer into `out/` |
| `npm start` | Run the built app (`electron-vite preview`) |
| `npm run dist` | Build and package an installer with electron-builder. On Windows: `dist/Afterparty-Setup-<version>.exe` (NSIS, per user, choice of folder) |
| `npm run dist:dir` | Package an unpacked app into `dist/win-unpacked/` without an installer |
| `npm test` | Scanner unit tests (vitest) against a generated fixture tree |
| `npm run typecheck` | `tsc` for main/preload/shared/tests plus `svelte-check --fail-on-warnings` |
| `npm run scan-cli -- <folder> [--json out.json]` | Run the scanner without the UI (needs `npm run build` first) |
| `npm run verify:accuracy -- -Path <folder>` | Windows: compare Afterparty with what the OS reports for a folder (see [Accuracy](#accuracy)) |

The installer is not code signed, so Windows SmartScreen will warn on first run.

## Using it

- **Scan target.** Defaults to your home folder. Use **Drive…** for any
  drive, **Folder…** for any folder, then **Scan**. The last result is cached
  and shown instantly the next time you open the app; the status line says
  "from cache" and when it was scanned.
- **Treemap.** Click a block to select it; double-click to open the folder
  it shows (for a file, the folder it is in), as in the tables. The
  breadcrumbs and the **Up** button go back. The list beside the treemap
  shows the current folder's children with size on disk and % of parent.
- **Largest.** The 500 largest folders and the 500 largest files, sortable by
  any column. A folder that holds 99% or more of its parent is not listed on
  its own, so a chain such as npm-cache > _cacache > content-v2 > sha512
  shows once, as its outermost folder.
- **Developer junk.** node_modules grouped by project with the project's last
  modified date, virtualenvs, build output, package-manager caches and
  Docker/WSL disk images, with a total reclaimable figure. A folder with no
  files counted in it is not listed: for example a workspace package's
  node_modules that only holds links, or one whose files are all hardlinks
  already counted at another link. Deleting it frees nothing.
- **Apps.** Installed applications. **Measure sizes** measures each install
  folder on disk; until then, vendor estimates are shown and marked `est.`
- **This PC.** The basic configuration Windows reports: Windows version,
  computer and motherboard, BIOS, CPU, each memory module, GPUs (with their
  real memory size), displays and disks. It is read once per session, the
  first time the tab opens, and needs no admin rights. **Copy specs** puts a
  short summary on the clipboard and **Save as image** saves it as a PNG
  card, both with the reclaimable dev junk from the last scan. The summary
  leaves out BIOS, drivers and part numbers; nothing in it names the PC or
  the user.
- **Could not read.** Every folder or file that was skipped (access denied,
  in use and so on) with the total count.
- **Actions** (bottom bar, for the selection): Show in Explorer/Finder, Copy
  path, Rescan folder (rescans only that subtree and patches the totals), and
  Move to Recycle Bin/Trash. Moving always asks first, in a dialog that states
  the path and size. **Nothing is ever deleted permanently.** After a move,
  totals update without a rescan.
- **Keyboard.** In every table: ↑/↓, PageUp/PageDown, Home/End to move,
  Enter to open a folder in the treemap (in the Largest files, Junk, Apps and
  Could not read lists, Enter shows the item in Explorer; on a junk project
  group it expands the group), Delete to move to the Recycle Bin (with the
  confirm dialog). Backspace or Alt+↑ goes up a level in the
  treemap. ←/→ switch tabs when the tab bar has focus.
- The theme (light or dark) follows the system.

## How sizes are measured

Afterparty reports **size on disk** (allocated bytes), which is what fills a
drive, rather than the logical file length.

On Windows the scanner talks to `kernel32` directly through koffi rather than
using `fs.stat`, because Node's stat cannot report allocation size,
compression, cloud placeholders or reparse tags:

- **Directory listing:** `GetFileInformationByHandleEx(FileIdExtdDirectoryInfo)`
  returns names, attributes, sizes and reparse tags for 64 KB of entries per
  call. It falls back to `FileFullDirectoryInfo` on file systems without file
  IDs.
- **Per-file size:** `GetFileInformationByName(FileStatBasicByNameInfo)`
  (Windows 11) returns allocation size, link count, volume serial and 128-bit
  file ID in one call without opening the file. Directory entries alone are
  wrong for WOF/CompactOS-compressed files, which report 0 there.
- **Fallback size query:** a handle-based query (`FileStandardInfo` +
  `FileIdInfo`) is used where the by-name call is unavailable or wrong, see
  [Known limitations](#known-limitations).
- **Links:** junctions, symlinks and every other name-surrogate reparse point
  (plus app-exec links and AF_UNIX sockets) are never followed. Directories
  are opened with `FILE_FLAG_OPEN_REPARSE_POINT`.
- **Hardlinks** are counted once, keyed on volume serial + file ID. The first
  link seen carries the size; the status line shows how many duplicates were
  skipped. Deleting one link frees nothing while another link exists, so
  every folder also records the part of its size that is **shared**: bytes
  of hardlinked files that have a link outside that folder (elsewhere in the
  scan, or outside the scanned folder altogether when the file's link count
  is higher than the links the scan saw). What deleting a folder frees is its
  size on disk minus its shared bytes. The Developer junk view ranks by that
  figure ("Frees"), the inspector shows it when it differs, and the trash
  dialog states both the size on disk and what the move frees.
- **Cloud-only placeholders** (OneDrive Files-On-Demand and any other Cloud
  Files provider) are recognised by `OFFLINE`, `RECALL_ON_OPEN` or
  `RECALL_ON_DATA_ACCESS` and are never opened, so nothing is downloaded. They
  count as 0 on disk; pinned or hydrated files count their real allocation.
  The status line shows how many there are and their logical size.
- **Small files** stored inside the NTFS MFT record are counted as 0 bytes,
  matching Explorer.

On macOS and Linux, size on disk is `lstat().blocks × 512`, hardlinks are
keyed on `dev:ino`, and symlinks are not followed.

If a file's allocation size cannot be obtained, its logical size is used and
counted in the status bar as "N files at logical size". On this machine that
count was 0 for a full home scan.

## Architecture

```
renderer (Svelte)  ──invoke──▶  main process  ──postMessage──▶  coordinator worker ──▶ N reader workers
   scan.svelte.ts  ◀──events──  ScanManager   ◀── progress ───  Scanner (aggregates)     (listDir + stat)
                                last-scan.json
```

- **Main process** (`src/main/`)
  - `index.ts`: window and IPC handlers. Arguments are validated, and reveal
    and trash only accept paths inside the current result.
  - `scan-manager.ts`: owns the authoritative result, writes it atomically to
    `userData/scan-cache/last-scan.json` and streams events.
  - `trash.ts`: the confirm dialog and Recycle Bin guards.
  - `apps.ts`: installed applications.
- **Scanner** (`src/main/scanner/`) runs in `worker_threads`:
  - **Coordinator** (`worker.ts`, `scanner.ts`): keeps a bounded number of
    directory jobs in flight (2 × readers, depth-first so memory stays flat).
    It does all aggregation in the worker and sends progress (files, bytes,
    current path) every 100 ms.
  - **Readers** (`reader-win32.ts`, `reader-posix.ts`): list and stat one
    directory each. The default is `min(8, max(2, CPU count))` readers.
  - **Result size:** the result sent to the UI is pruned to a node budget of
    60,000 (the largest directories and files). Each directory's small
    children are rolled into an "N smaller items" bucket. The 500 largest
    files are kept separately with a min-heap. Memory per directory is one
    compact record plus at most 32 file candidates, which is what lets a scan
    get through millions of files. A home folder with 2.9 million files
    produces a 17 MB result.
  - **Cancel** stops the readers and terminates the worker.
- **Preload** (`src/preload/index.ts`) exposes a small typed API
  (`AfterpartyApi` in `src/shared/ipc.ts`) with `contextIsolation` on,
  `nodeIntegration` off and the renderer sandboxed.
- **Shared** (`src/shared/`) holds types, formatting, path helpers and the
  pure tree operations used after a trash or subtree rescan (`removePath`,
  `spliceSubtree` in `tree.ts`).

## Svelte patterns used

| Pattern | Where | Why |
| --- | --- | --- |
| **Shared state module** (`.svelte.ts`) | `src/renderer/src/lib/scan.svelte.ts` | One `ScanStore` instance (`export const scan`) holds the scan state for every component. `init()` subscribes to the IPC event stream (`onScanEvent`) and fetches the initial state; components just read `scan.result`, `scan.progress` and so on. `apps.svelte.ts` and `toast.svelte.ts` follow the same shape. |
| `$state` | `scan.svelte.ts` (class fields such as `running`, `currentPath`), `JunkView.svelte` (`filter`, `expanded`), `Toolbar.svelte` (`drives`, `picked`) | Plain reactive state, including class fields. |
| `$state.raw` | `scan.svelte.ts` (`result`, `progress`, `selection`), `apps.svelte.ts` (`state`) | The scan result has ~100k nodes and is replaced wholesale, never mutated, so deep proxying would be pure overhead. |
| `$derived` / `$derived.by` | `scan.svelte.ts` (`current`, `trail` breadcrumbs), `LargestView.svelte` (`folders`), `JunkView.svelte` (`reclaimable`, `groups`, `rows`), `DataTable.svelte` (`sorted`, `windowRows`), `Treemap.svelte` (`layout`) | Every computed value is derived. Nothing copies state into other state, so there are no sync effects. |
| `$effect` | `Treemap.svelte` (canvas drawing; a second effect listens to the colour-scheme media query), `App.svelte` (connects the store and returns the unsubscribe as cleanup), `Toolbar.svelte` (loads drives), `AppsView.svelte` (loads the app list) | Only for side effects: drawing, subscriptions, I/O. |
| `$props` | Every component, for example `StatusStrip.svelte` (`onshowerrors` callback prop) and `LargestView.svelte` (`onopen`) | Typed props; callback props instead of event dispatchers. |
| `$bindable` | `DataTable.svelte` (`sortKey`, `sortDir`, `selectedKey`) used with `bind:` in `JunkView.svelte`, `AppsView.svelte` and others | The parent can own or observe sort and selection state. |
| Generic component + snippets | `DataTable.svelte` (`generics="T"`, `cell` snippet rendered with `{@render cell(row, col)}`) and the `{#snippet cell(...)}` blocks in each view | One virtualised, keyboard-navigable table for all five views. Each view decides how its cells render. |
| `bind:clientWidth` / `bind:clientHeight` | `Treemap.svelte`, `DataTable.svelte` | Reactive element size drives the layout and the virtual window. |
| Scoped styles + CSS variables | `src/renderer/src/styles/theme.css` (tokens for light and dark via `prefers-color-scheme`), `<style>` in each component | No UI kit; the canvas treemap reads the same variables for its colours. |

## Defaults chosen

- **Scan target:** the home folder (`os.homedir()`).
- **Concurrency:** `min(8, max(2, CPU count))` reader threads, at most twice
  that many directories in flight. App measurement uses up to 4.
- **Result size:** 60,000 nodes, top 500 files. A file gets its own treemap
  block only if it is at least 1/200,000 of the total and among the 32
  largest in its folder.
- **Units:** binary units (1 KB = 1024 bytes) on Windows and Linux, which is
  what Explorer shows; decimal on macOS, matching Finder.
- **Up to 10,000 unreadable items are listed.** The count is always exact.
- **Cache:** one result (the last full scan, kept up to date by subtree
  rescans and trashing) at `%APPDATA%\afterparty\scan-cache\last-scan.json`.
  The apps list is cached in `apps.json` next to it.
- **"Reclaimable"** counts node_modules, virtualenvs, build output and
  package caches, each at what deleting it frees: its size on disk minus the
  bytes of hardlinked files that also have a link outside it (a pnpm or uv
  store's files hardlinked into a project count 0 there). The size on disk
  is shown beside it when the two differ. It **excludes** Docker/WSL disk images (deleting one
  destroys the distro, so the UI says to compact or unregister it instead).
  It also excludes anything that lives inside installed software ("Inside
  apps & tools"): under Program Files, ProgramData, AppData or Windows; a
  dot-folder directly in your home such as `~/.vscode`; or a node_modules
  with no `package.json` beside it. Package caches under AppData are the
  exception and do count.
- **Junk rules:**
  - `node_modules` anywhere. Nested ones are part of the outer one, and
    projects are grouped by the outermost project folder.
  - Virtualenvs: a folder with `pyvenv.cfg` or `conda-meta`.
  - `dist` next to `package.json`, `.next` anywhere, and `target` next to
    `Cargo.toml` or `pom.xml`.
  - `bin`/`obj` next to a `.csproj`, `.fsproj` or `.vbproj`, and `.gradle`.
  - Caches for npm, pnpm, Yarn, pip, NuGet, Cargo and Gradle, at their
    standard per-OS locations.
  - WSL `ext4.vhdx` and Docker `docker_data.vhdx`, `Docker.raw` and
    `.qcow2` images.
- **Recycle Bin guard (Windows):** Afterparty refuses, and explains why, when
  the item is:
  - on a drive that is not a fixed disk;
  - affected by the `NoRecycleFiles` policy or the bin's "don't move files to
    the Recycle Bin" setting;
  - larger than the bin's maximum size (from the registry, or estimated at 5%
    of the volume when never customised).

  The reason: in these cases `shell.trashItem` silently deletes the item
  permanently instead of recycling it.
- **Trash refuses** the scanned root itself, your home folder, and any folder
  that contains either.

## Accuracy

`npm run verify:accuracy -- -Path <folder>` scans a folder with Afterparty.
It then walks the same folder in PowerShell, without following links, and
sums two things:
- each file's length;
- each file's `System.FileAllocationSize`, which is the "Size on disk" that
  Explorer's Properties dialog shows.

It compares file count, logical size and size on disk, and fails when the
difference is over 1%.

Result on `C:\Users\airaa\Desktop` (23,669 files, 7.3 GB):

| | Afterparty | Windows | Difference |
| --- | --- | --- | --- |
| Files | 23,669 | 23,669 | 0 |
| Logical bytes | 7,321,443,485 | 7,321,443,485 | 0 |
| Size on disk | 7,354,630,144 | 7,354,667,008 | −36,864 B (−0.0005%) |

The 36 KB gap is 9 downloaded files whose `Zone.Identifier` alternate data
stream is big enough to get its own 4 KB cluster. Explorer counts alternate
streams and Afterparty counts only the main stream.

Other checks:
- **Cloud placeholders:** 85 cloud-only OneDrive files totalling
  4,948,100,804 bytes, exactly what PowerShell reports for files with the
  `RECALL_ON_DATA_ACCESS` attribute. They are counted as 0 on disk and were
  confirmed to remain dehydrated after the scan. `tests/cloud.test.ts`
  creates real placeholders through the Cloud Files API to test this.
- **Speed:** a full home scan (2.92 million files, 426,000 folders, 467 GB)
  takes about 15 s with a warm file system cache and about 64 s cold, with 0
  read errors.

## Tests

`npm test` runs 19 tests:
- `tests/scanner.test.ts`: scanner behaviour against a fixture tree that
  `tests/fixture.ts` generates in the temp folder. The tree contains:
  - a junction and an attempted file symlink, both pointing outside the tree;
  - a file with three hardlinks;
  - a folder made unreadable with a deny ACE (`chmod 000` on POSIX);
  - nested node_modules, `dist` with and without `package.json`, a `.venv`
    and a Rust `target`;
  - NTFS-compressed, WOF-compressed, sparse and tiny MFT-resident files.

  The tests also cover cancel, the handle-based fallback path, measure-only
  mode and the pure tree operations.
- `tests/cloud.test.ts`: registers a temporary Cloud Files sync root and
  checks placeholders are counted as 0 and never hydrated (Windows only).

## Known limitations

- **Alternate data streams are not counted.** This is the source of the
  0.0005% gap in [Accuracy](#accuracy). It only matters for files with large
  ADS, which is rare.
- **Windows bug worked around:** `GetFileInformationByName` sometimes returns
  an uninitialised allocation size for small NTFS-compressed files that are
  not in the cache. One 256-byte file came back as 942 MB, which once
  inflated `Program Files` to 6 exabytes. Compressed files therefore always
  use the slower handle-based query. A by-name result that is not
  cluster-aligned but is at least one cluster is also rejected and
  re-queried.
- **Hardlink attribution** goes to whichever link the parallel scan reaches
  first, so with several links in different folders, which folder "owns" the
  size can vary between scans. Totals and what each folder frees ("Frees")
  are exact and do not depend on it. pnpm and uv stores make heavy use of
  hardlinks; this home folder has 785,000 duplicate links (14.5 GB counted
  once). Tracking where each of them lies costs about 30–80 MB of extra
  memory during a full home scan (peak about 1.0 GB, was 0.94 GB).
- **"Frees" is per item.** Two folders that share the same hardlinked files
  (two projects using one pnpm store) each free 0, but deleting both frees
  those files if no other link remains. The reclaimable total adds the
  per-item figures, so it can understate that case; it never overstates.
- **After trashing or a subtree rescan,** totals and the tree are exact, but
  the "Largest files" list can only drop entries. Files outside the previous
  top 500 that would now qualify appear after the next full scan. The status
  bar's hardlink and fallback counters are not adjusted by a subtree rescan.
- **Hardlinks across a rescanned folder's boundary:** a subtree rescan sees
  every file in the folder, including ones the full scan counted at another
  link outside it. The rescan keeps only as much of those as the full scan
  had counted inside the folder, so with no change on disk every total stays
  identical. If the folder changed and has such links, or a moved item held
  hardlinked files, which folder holds those files is no longer certain, and
  the status bar says "approximate until next full scan" until a full scan.
- **Folders that only an administrator can read** are skipped and listed
  under "Could not read". Afterparty does not ask for elevation.
- **Apps:** Microsoft Store (MSIX) apps are not listed. Apps are read from
  the three Uninstall registry keys (HKLM 64-bit, HKLM 32-bit, HKCU).
  - **No usable install location:** the folder is inferred from the
    DisplayIcon path and flagged `inferred`.
  - **Folders shared by several apps:** they are flagged `shared`, and each
    app shows the full folder size.
  - **Nothing to measure:** the vendor's `EstimatedSize` is shown, marked
    `est.`
- **Disk images** are recognised by file name only (WSL `ext4.vhdx`, Docker
  Desktop images). Other VM images, such as a Podman or Rancher
  `rootfs.vhdx`, show up in Largest files but not under Developer junk.
- **Junk detection is heuristic.** A folder named `dist` next to a
  `package.json` is assumed to be build output, for example. Always look
  before moving something; the confirm dialog shows exactly what will go.

## Not verified

- **macOS and Linux:** the POSIX reader, `/Applications` listing, Trash and
  installers (`dmg`, `AppImage` targets in `electron-builder.yml`) compile
  but were never run. On macOS, APFS clones and sparse files are measured
  from `st_blocks` and iCloud "optimised storage" placeholders were not
  tested.
- **Non-NTFS volumes on Windows** (FAT32/exFAT USB drives, ReFS, network
  shares): the code handles the missing file-ID info class, but nothing was
  scanned on such a volume. Moving to the Recycle Bin is refused on non-fixed
  drives by design.
- **Docker Desktop** is not installed on the development machine, so its
  disk-image detection is untested. WSL's `ext4.vhdx` was detected.
- **Symlinks to files** could not be created in the fixture because the
  machine has no Developer Mode or admin rights. Junctions were tested, and
  file symlinks go through the same reparse-tag check.
- **The NSIS installer** was built, and the packaged app from it
  (`dist/win-unpacked`) was run: it scanned, used koffi from
  `app.asar.unpacked` and reloaded its cache. The installer wizard itself was
  not clicked through.
- **The "Show in Explorer" action** was not tested.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io),
certificate by [SignPath Foundation](https://signpath.org).

- Committers and reviewers: [airaamane](https://github.com/airaamane)
- Approvers: [airaamane](https://github.com/airaamane)

Installers are built from this repository on GitHub-hosted runners by the
[Build and sign](.github/workflows/release.yml) workflow. SignPath signs
`Afterparty.exe` and the installer only after an approver approves each
release. The installer includes an uninstaller (Settings > Apps).

### Privacy policy

This program will not transfer any information to other networked systems
unless specifically requested by the user or the person installing or
operating it.

## License

[MIT](LICENSE). Free to use, change and share.
