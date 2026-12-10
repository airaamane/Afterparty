# Afterparty review, round 1

Scope of this review: every file under `src/`, `tests/`, `scripts/`, the build
config and the README were read. The test suite was also run on Linux
(Node 22, non-root): 15 of 15 applicable tests pass, so the POSIX reader the
README lists as "never run" now has a first verification. Nothing was run on
Windows and the UI was not exercised; a UI pass follows separately.

The build meets the original prompt. The items below are defects found on top
of that, each reproduced with a probe test unless marked "by reading". Fix
them in order. Do not change behaviour outside these items.

Before starting: the repo has no commits. Commit the current state first
("Initial DiskLens build") so the fixes are a separate, reviewable diff.

## 1. Hardlinked files make "reclaimable" and the trash dialog wrong (high)

A hardlinked file is attributed to whichever link the scan reaches first.
Totals are right, but any per-folder figure that is presented as "what you
get back" is not, because deleting one link frees nothing while other links
exist. This machine has about 785,000 duplicate links (pnpm/uv), so it matters
here.

Reproduced: a store folder with four 1 MiB files, hardlinked into
`projA/node_modules` and `projB/node_modules`.

- Scanning only the projects folder (store outside the scan): `projB/node_modules`
  is reported as 4 MiB of junk, `projA/node_modules` as 0. Deleting
  `projB/node_modules` frees 0 bytes; the store files still have their blocks.
- Scanning the common parent: the store gets the 4 MiB and both node_modules
  show 0, or the reverse, depending on walk order.

So the Developer junk total, each junk row, and the "X on disk" line in the
trash confirm dialog can all overstate (or understate) what is recoverable.
The pnpm store itself is listed under package caches as reclaimable, with the
same problem in the other direction.

Required behaviour:

- For every node (not only junk) know how many of its counted bytes are
  shared with links outside that node's subtree. A file's bytes are freed by
  removing a folder only if all of the file's links (its link count) are
  inside that folder.
- Junk rows and the reclaimable total use the freeable figure. Show the
  on-disk figure too, so the two can be compared.
- The trash confirm dialog states both: size on disk, and how much of it
  stays allocated because of hardlinks elsewhere.
- Subtree pruning into "smaller items" buckets must keep these sums
  consistent, like the existing totals.

One workable approach: the reader already returns link count and file id for
multi-link files. In the coordinator keep, per file id, the owner directory,
the lowest common ancestor of all directories where a link was seen, and the
number of links seen. At finalize, add the file's bytes to a `sharedAlloc`
counter on every directory from the owner up to (not including) that common
ancestor, or up to the root when fewer links were seen than the link count.
`freeable = alloc - sharedAlloc`. Watch memory: the current `Set<string>`
becomes a map with about 400k+ entries on this machine.

Tests to add (hardlinks need no admin rights on NTFS): the two layouts above,
asserting freeable is 0 for a node_modules whose files all have links
outside it, equals alloc when all links are inside it, and that the confirm
dialog text carries both numbers.

## 2. Rescanning a folder inflates totals when it holds hardlinks (high)

Each scan starts with an empty set of seen links, so a subtree rescan counts
files that the full scan had deduplicated against links elsewhere.

Reproduced with the layout from item 1: full scan total 4.0 MiB; "Rescan
folder" on either `node_modules` and splicing the result gives 8.0 MiB, with
nothing changed on disk. The README claim that totals are exact after a
subtree rescan does not hold in this case.

Required behaviour: a full scan followed by a subtree rescan of any folder,
with no change on disk, leaves every total identical. Add that as a test,
using a tree with hardlinks that cross the rescanned folder's boundary.

If item 1 is implemented with per-node shared bytes, one option is: in a
subtree rescan, files with links outside the subtree contribute at most the
shared bytes the previous result attributed to that subtree. Choose another
design if it is cleaner, but keep the invariant. If the result can no longer
be exact (content changed and ownership is unknowable), mark it in the UI as
approximate until the next full scan instead of showing a silently wrong
number.

## 3. Junk list goes stale after a subtree rescan (medium)

In `spliceSubtree` (`src/shared/tree.ts`) junk items under the rescanned path
are replaced, but junk items that are ancestors of it are left untouched.

Reproduced: `solo/node_modules` is 1 MiB; add 2 MiB inside
`solo/node_modules/pkg`, rescan `pkg`. The tree node for `node_modules` is
3 MiB, the junk item still says 1 MiB, and so does the reclaimable total.
`removePath` already adjusts ancestor junk items; `spliceSubtree` needs the
same delta applied (alloc, logical, files).

Also reproduced: rescanning a `node_modules` folder itself returns a junk item
without `projectPath`, with `mtime` taken from the folder instead of the
project, and without the "no package.json beside it" managed flag, because the
root record of a subtree scan has no parent record. Carry these fields over
from the previous item for the same path, or derive them from the parent
listing that `run()` already reads.

Add both cases to the tree-operation tests.

## 4. Delete key bypasses the guard the button has (low, by reading)

`Inspector.svelte` disables "Move to Recycle Bin" while a scan is running, but
the Delete key paths (`TreemapView.remove`, `LargestView` `ondelete`,
`JunkView.remove`) call `moveToTrash` unconditionally, and the main-process
handler does not check either. Trashing during a scan updates the old result,
and the scan in flight can then report the trashed folder as still present.

Decide the rule in one place: enforce it in the `IPC.trash` handler in main
(refuse while a scan is running, with a message), and have the renderer use
the same condition for the button and the key.

## 5. Path checks accept ".." segments (low)

`isSameOrUnder` is a string prefix test, and the IPC handlers pass renderer
strings to it as they are. Confirmed:
`isSameOrUnder('C:\\Users\\me\\..\\..\\Windows\\System32', 'C:\\Users\\me', '\\', 'win32')`
is `true`. Trash is safe today because it also requires the path to be a known
item, but `IPC.reveal` will open any location and `IPC.rescan` will start a
scan there.

In main, normalise every path argument with `path.resolve` (and reject it if
the normalised form differs from what was sent) before any containment check.
Add a unit test for the three handlers' validation.

## 6. Unreadable-folder test fails when run as root (nit)

On POSIX, root ignores `chmod 000`, so "counts every reachable file once" and
"skips unreadable folders" fail under root (seen in a container). Skip those
two assertions when `process.getuid?.() === 0`.

## When done

- `npm run typecheck` and `npm test` pass; list the new tests.
- Re-run `npm run verify:accuracy` on the same Desktop folder and confirm the
  figures in the README still hold.
- Update the README sections "How sizes are measured", "Known limitations"
  and "Defaults chosen" so they describe the new hardlink behaviour.
- Commit the fixes separately from the baseline commit, and append a short
  "Round 1 response" section to this file saying what was changed per item
  and anything you chose not to do, with the reason.

## Round 1 response

All six items are fixed. `npm run typecheck` reports 0 errors and 0 warnings.
`npm test` passes 44 tests (19 before this round).

**Commits.** The session's permission check refused `git commit`. The
baseline is therefore staged but not committed (`git add -A` of the original
build, 66 files). The fixes sit as unstaged changes on top, so the two commits
can still be made separately:

```
git commit -m "Initial DiskLens build"
git add -A
git commit -m "Round 1 review fixes"
```

### 1. Hardlinks and "reclaimable" / the trash dialog

- The scanner records, for every hardlinked file, the directory that counted
  it, the deepest directory containing every link seen, and how many of its
  links were seen against its link count. At the end it adds the file's bytes
  to `shared` on each directory that counts it while a link lies outside that
  directory:
  - from the owner up to, but not including, the common ancestor;
  - all the way to the root when some link is outside the scan
    (`seen < nlink`).
- `ScanNode.shared`, `JunkItem.shared` and `FileEntry.linked` carry this.
  `freeable(x) = alloc − shared.alloc` (`src/shared/share.ts`).
- **Junk view:** a new "Frees" column is the default sort. "On disk" is shown
  muted beside it when the two differ. The reclaimable total (also in the
  sidebar) sums freeable.
- **Inspector:** shows "frees X" when it differs from the size on disk.
- **Trash dialog:** states the size on disk and logical size. When some of it
  stays allocated, it also says how much, why, and what the move frees. The
  text is built in `src/main/trash-text.ts` so it can be tested.
- **Pruned "N smaller items" buckets:** `ext` (item 2) is additive, so the
  bucket gets the exact rest. `shared` is not additive across siblings, so the
  bucket gets the rest clamped to [0, bucket size]. It never exceeds the
  bucket and the parent stays exact.
- The cache format is now version 2. A version-1 cache (no shares) is ignored
  and a fresh scan runs.
- Memory: the per-file link records are kept in typed arrays. A full scan of
  this home folder (785,000 extra links) peaks at about 1.0 GB, against
  0.94 GB before this round. Scan time is unchanged at about 15 s.
- Tests (`tests/hardlinks.test.ts`, "freeable size with hardlinks"):
  - store outside the scan: no node_modules frees anything;
  - common parent scanned: every single folder frees 0, the parent frees all;
  - all links inside one node_modules: it frees its whole size;
  - the trash confirm dialog states size on disk and what stays allocated;
  - keeps shares through pruning into "smaller items" buckets.

### 2. Subtree rescan with hardlinks crossing the boundary

- With `withExt`, a subtree scan also reports `ext` per node: bytes of files
  with a link the subtree scan did not see. `spliceSubtree` keeps
  `min(ext, old.shared)` of these per field (bytes, logical bytes, files) and
  removes the rest proportionally from every node and junk item that reports
  them. It then applies the deltas, including the change in `shared`, to the
  ancestors.
- With no change on disk this reproduces every total exactly. The review's
  4 MiB → 8 MiB case now stays at 4 MiB.
- The result is marked `approximate` in two cases:
  - the kept part is not the whole of both sides;
  - the folder changed on disk while it has links crossing its boundary.
- A move to the trash of an item holding hardlinked files also marks it
  approximate, because which folders now hold those files is unknown.
- The status bar shows "approximate until next full scan" (with a tooltip).
  A full scan clears it.
- `ScanManager` requests `withExt` for subtree rescans only.
- Tests ("subtree rescan with hardlinks crossing the folder boundary"):
  - leaves every total identical after rescanning, with no change, each of:
    - projA/node_modules;
    - projB/node_modules;
    - projB/node_modules/pkg (inside junk);
    - projects;
    - store;
    - projC/node_modules;
    - projC.

    Each check compares stats, every node outside the folder, the folder
    and the root `shared`, and the junk totals, and confirms no `ext` is left
    behind.
  - reproduces the review case: rescanning a node_modules does not double the
    total;
  - marks the result approximate when a folder with outside links changed;
  - stays exact when a folder without outside links changed.

  These ran 7 times in a row, so they covered both walk orders (the store or
  a project reached first).

### 3. Ancestor junk items after spliceSubtree

- Junk items that contain the rescanned path get the same alloc, logical,
  files and shared delta as the ancestor nodes.
- When the rescanned folder is itself a junk item, `projectPath` is carried
  over from the previous item of the same path and kind. So are the project
  `mtime` (node_modules) and `managed`.
- Tests (`tests/scanner.test.ts`, "junk items after a subtree rescan"):
  - updates a junk item that contains the rescanned folder;
  - keeps project, last-modified and managed info when rescanning a
    node_modules itself. This covers a normal project and an orphan
    node_modules with no package.json (managed).

### 4. Delete key bypassed the scan-running guard

- The `IPC.trash` handler returns `{ ok: false, message }` while a scan runs.
- The renderer uses one condition, `scan.canTrash`, for the inspector button
  and in `moveToTrash`, which every table's Delete key calls. Pressing Delete
  during a scan shows the same message as a toast.

### 5. ".." segments in path arguments

- New `src/main/ipc-validate.ts`, with no Electron imports. `cleanPath`
  requires a string that is absolute and equal to its own `path.resolve`
  form (win32 or posix rules by platform). It rejects:
  - `..` and `.` segments;
  - trailing, doubled or mixed separators;
  - relative paths;
  - NUL characters.
- The startScan, rescan (`validateRescan`), reveal (`validateReveal`) and
  trash (`trashRefusal`, via `trashWithConfirm`) handlers all run it before
  any containment check.
- Tests (`tests/ipc-validate.test.ts`, 8 tests): `cleanPath` itself, then
  the rescan, reveal and trash validation with an allowed and a refused case
  each. The refused cases include `C:\Users\me\..\..\Windows\System32` and
  `/home/me/../../etc`.

### 6. Unreadable-folder tests under root

"Counts every reachable file once" and "skips unreadable folders" use
`it.skipIf(process.getuid?.() === 0)`. They still run on Windows and as a
normal POSIX user.

### Accuracy and README

- `npm run verify:accuracy -- -Path C:\Users\airaa\Desktop` gives the same
  figures as the README:
  - 23,669 files and 7,321,443,485 logical bytes, both 0 difference;
  - 7,354,630,144 vs 7,354,667,008 bytes on disk (−0.0005%).
- README updates:
  - "How sizes are measured": shared bytes and "Frees";
  - "Defaults chosen": reclaimable counts freeable;
  - "Known limitations": attribution, the extra memory, per-item "Frees", and
    rescans across hardlink boundaries.

### Not done, with reasons

- The README "Tests" section still says 19 tests and does not list the new
  files. The review limited README changes to the three named sections.
- The app was not re-driven through the UI this round. Typecheck,
  svelte-check, the build and the tests cover the renderer changes:
  - the Frees column;
  - the badge;
  - the trash guard.
- "Frees" is per item. Two projects sharing one store each show 0, although
  deleting both could free the files. Computing the freed size of an
  arbitrary set of items would need the per-file link table in the result,
  which is too large to ship. This is stated in Known limitations.

---

# Review round 2: UI pass on the installed build

Tested on Windows through the installed app (installer built 28 Nov, after the
round 1 fixes), scanning `C:\Users\airaa`: 2,924,089 files, 468 GB.

Worked as intended: scan with streaming progress, cancel (previous result
kept, "Scan cancelled" shown), cache load on restart, subtree rescan (LocalLow
went 414 MB to 415 MB and the view stayed put), the Frees column and
reclaimable total, the inspector's "frees X", the trash confirm dialog text
with the hardlink line (dialog was cancelled, nothing was deleted), app size
measurement (69 of 79 measured), sortable tables, breadcrumbs and Backspace.

Not tested: dark theme, an actual move to the Recycle Bin, the drive picker,
Show in Explorer, and the Delete key during a scan.

The round 1 fixes were also re-run on Linux: 39 of 40 applicable tests pass
(item 7 below is the one failure).

Fix these in order. Each was seen on screen unless marked otherwise.

## 1. Treemap keeps a stale hover outline and tooltip after drilling in (medium)

Reproduced twice. At the scan root, click the `npm-cache` tile. The view
drills into `AppData`, but a black outline rectangle and the tooltip
"AppData / Local / npm-cache, 17.9 GB" stay where the pointer was, now drawn
over unrelated tiles (Programs / Ollama). They only go away when the mouse
moves. `hover` in `Treemap.svelte` holds a rect from the previous layout.

Clear the hover whenever the layout changes (root, size or data), then
recompute it from the last known pointer position so the outline matches the
tile actually under the cursor.

## 2. Treemap single click both navigates and selects something else (medium, UX)

A single click drills one level (into the top-level child) and at the same
time selects the deepest tile under the pointer. After one click on
`npm-cache` the breadcrumb says `AppData` while the inspector shows
`npm-cache`, three levels down. In every table, click selects and
double-click or Enter opens.

Make the treemap match the tables: single click selects the tile under the
pointer and does not navigate; double-click, or Enter on the selection, drills
into it (into the folder itself for a folder tile, its parent for a file).
Update the footer hint and the README's description of the treemap.

## 3. Apps: install dates are shown without validation (low)

Seen: Discord "2025-15-28" and Riot Vanguard "1753735731". Registry
`InstallDate` is free-form. Accept `YYYYMMDD` only when month and day are in
range, treat a 10-digit number as Unix seconds, and show nothing otherwise.
Sorting by the column must use the parsed date. Add a unit test with these two
values.

## 4. Developer junk: empty node_modules rows (low)

Expanding `Documents\work\anzen-platform` (20 node_modules) lists 19 rows of
"0 B, 0 files": workspace package folders that hold only links. They also
inflate the "node_modules 104" chip count. Drop junk items with 0 files from
the list and the counts, and adjust the group label ("20 node_modules") to
count only what is listed.

## 5. Largest folders repeats single-child chains (low, UX)

The top of the list is the same bytes several times: `npm-cache` 17.9 GB,
`_cacache` 15.8 GB, `content-v2` 15.8 GB, `sha512` 15.8 GB; likewise
`Clipchamp...` / `LocalState` / `EBWebView` / `Default`, and `.ollama` /
`models` / `blobs`. Add a toggle, on by default, that hides a folder when a
single child folder holds at least 95% of its size, so each large area appears
once at its deepest meaningful level. The top-level folders of the scan stay.

## 6. Small polish

- The window does not remember its size or maximised state between launches.
  Persist bounds and maximised state in userData and restore them, ignoring
  bounds that are off-screen.
- The inspector keeps the previous selection when switching to the Apps or
  "Could not read" tabs, so a junk folder's "Move to Recycle Bin" button is
  offered under the apps list. Clear the selection when entering those two
  tabs.
- README performance figures: the first scan after install took 53.3 s here;
  a rescan minutes later covered 824,000 files in 3 s. State cold and warm
  times separately.

## 7. Test portability (nit)

`tests/hardlinks.test.ts`, "common parent scanned": on Linux
`freeable(projects)` is 1,060,864, not 1,048,576, because the three `{}`
`package.json` files take one 4 KB block each there (0 bytes on NTFS, where
they are MFT-resident). Compute the expectation from the scanned sizes of those
files instead of assuming 0.

## When done

- `npm run typecheck` and `npm test` pass; list new tests.
- Rebuild the installer (`npm run dist`) so the installed app can be
  re-tested.
- Append a "Round 2 response" section here, as before.
- Do not attempt `git commit`; the commits are being made by hand.
