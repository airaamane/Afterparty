<script lang="ts">
  import { NodeFlag, type FileEntry } from '@shared/types'
  import { baseName, parentPath } from '@shared/paths'
  import { scan } from '../lib/scan.svelte'
  import { bytes, formatCount, formatDate } from '../lib/fmt'
  import { byNumber, byText, type Column } from '../lib/table'
  import { moveToTrash, reveal } from '../lib/actions'
  import DataTable from './DataTable.svelte'
  import ItemName from './ItemName.svelte'

  const LIMIT = 500

  interface FolderRow {
    id: number
    path: string
    name: string
    parent: string
    alloc: number
    logical: number
    files: number
    mtime: number
    flags: number
  }

  /** A folder holding at least this share of its parent is not listed on its own. */
  const CHAIN_SHARE = 0.99

  // Folders: every directory node kept in the result tree, largest first.
  // In a chain such as npm-cache > _cacache > content-v2 > sha512, where one
  // folder holds (nearly) all of its parent, only the outermost is listed:
  // the inner ones would repeat the same bytes.
  const folders = $derived.by((): FolderRow[] => {
    const r = scan.result
    if (!r) return []
    const ids: number[] = []
    r.nodes.forEach((n, i) => {
      if (i === 0 || n.kind !== 'dir') return
      const p = r.nodes[n.parent]
      if (n.parent > 0 && p && n.alloc > 0 && n.alloc >= CHAIN_SHARE * p.alloc) return
      ids.push(i)
    })
    ids.sort((a, b) => r.nodes[b]!.alloc - r.nodes[a]!.alloc)
    return ids.slice(0, LIMIT).map((id) => {
      const n = r.nodes[id]!
      const path = scan.pathOf(id)
      return { id, path, name: n.name, parent: parentPath(path, r.sep) ?? '', alloc: n.alloc, logical: n.logical, files: n.files, mtime: n.mtime, flags: n.flags }
    })
  })

  const files = $derived(scan.result?.topFiles ?? [])

  const folderCols: Column<FolderRow>[] = [
    { key: 'name', label: 'Folder', width: 'minmax(100px, 1fr)', sort: byText((r) => r.name), firstDir: 'asc' },
    { key: 'parent', label: 'Location', width: 'minmax(80px, 1.2fr)', sort: byText((r) => r.parent), firstDir: 'asc' },
    { key: 'alloc', label: 'On disk', width: '78px', align: 'right', sort: byNumber((r) => r.alloc) },
    { key: 'files', label: 'Files', width: '72px', align: 'right', sort: byNumber((r) => r.files) },
    { key: 'mtime', label: 'Newest file', width: '82px', align: 'right', sort: byNumber((r) => r.mtime) }
  ]
  const fileCols: Column<FileEntry>[] = [
    { key: 'name', label: 'File', width: 'minmax(100px, 1fr)', sort: byText((r) => baseName(r.path, scan.sep)), firstDir: 'asc' },
    { key: 'parent', label: 'Location', width: 'minmax(80px, 1.2fr)', sort: byText((r) => r.path), firstDir: 'asc' },
    { key: 'alloc', label: 'On disk', width: '78px', align: 'right', sort: byNumber((r) => r.alloc) },
    { key: 'logical', label: 'Size', width: '78px', align: 'right', sort: byNumber((r) => r.logical), title: 'Logical size' },
    { key: 'mtime', label: 'Modified', width: '82px', align: 'right', sort: byNumber((r) => r.mtime) }
  ]

  let folderSort = $state('alloc')
  let folderDir = $state<'asc' | 'desc'>('desc')
  let fileSort = $state('alloc')
  let fileDir = $state<'asc' | 'desc'>('desc')

  function selectFolder(r: FolderRow): void {
    scan.selectNode(r.id)
  }
  function selectFile(f: FileEntry): void {
    scan.select({ path: f.path, name: baseName(f.path, scan.sep), kind: 'file', alloc: f.alloc, logical: f.logical, files: 1, sharedAlloc: f.linked ? f.alloc : 0 })
  }
  function openFolder(r: FolderRow): void {
    scan.navigate(r.id)
    onopen?.()
  }

  interface Props {
    /** Called when the user opens a folder in the treemap. */
    onopen?: () => void
  }
  let { onopen }: Props = $props()
</script>

<div class="split">
  <section>
    <h2>Largest folders <span class="faint">{folders.length < LIMIT ? '' : `top ${LIMIT}`}</span></h2>
    <DataTable
      label="Largest folders"
      rows={folders}
      columns={folderCols}
      rowKey={(r) => r.id}
      bind:sortKey={folderSort}
      bind:sortDir={folderDir}
      selectedKey={scan.selection?.nodeId ?? null}
      onselect={selectFolder}
      onactivate={openFolder}
      ondelete={(r) => void moveToTrash({ path: r.path, kind: 'dir' })}
    >
      {#snippet cell(r: FolderRow, col: Column<FolderRow>)}
        {#if col.key === 'name'}
          <ItemName name={r.name} kind="dir" hint={r.path} cloud={(r.flags & NodeFlag.Cloud) !== 0} />
        {:else if col.key === 'parent'}
          <span class="muted" title={r.parent}>{r.parent}</span>
        {:else if col.key === 'alloc'}
          {bytes(r.alloc)}
        {:else if col.key === 'files'}
          <span class="muted">{formatCount(r.files)}</span>
        {:else if col.key === 'mtime'}
          <span class="muted">{formatDate(r.mtime)}</span>
        {/if}
      {/snippet}
    </DataTable>
  </section>
  <section>
    <h2>Largest files <span class="faint">top {files.length}</span></h2>
    <DataTable
      label="Largest files"
      rows={files}
      columns={fileCols}
      rowKey={(r) => r.path}
      bind:sortKey={fileSort}
      bind:sortDir={fileDir}
      selectedKey={scan.selection?.kind === 'file' ? scan.selection.path : null}
      onselect={selectFile}
      onactivate={(f) => reveal(f.path)}
      ondelete={(f) => void moveToTrash({ path: f.path, kind: 'file' })}
    >
      {#snippet cell(f: FileEntry, col: Column<FileEntry>)}
        {#if col.key === 'name'}
          <ItemName name={baseName(f.path, scan.sep)} kind="file" hint={f.path} cloud={f.cloud} />
        {:else if col.key === 'parent'}
          <span class="muted" title={f.path}>{parentPath(f.path, scan.sep)}</span>
        {:else if col.key === 'alloc'}
          {bytes(f.alloc)}
        {:else if col.key === 'logical'}
          <span class="muted">{bytes(f.logical)}</span>
        {:else if col.key === 'mtime'}
          <span class="muted">{formatDate(f.mtime)}</span>
        {/if}
      {/snippet}
    </DataTable>
  </section>
</div>

<style>
  .split {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    height: 100%;
    min-height: 0;
  }
  section {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  h2 {
    font-size: 12px;
    font-weight: 600;
    margin: 0 0 6px;
    height: 18px;
  }
  .faint {
    font-weight: 400;
  }
</style>
