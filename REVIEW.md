# DiskLens review, round 1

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
