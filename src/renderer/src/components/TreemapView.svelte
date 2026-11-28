<script lang="ts">
  import { NodeFlag, type ScanNode } from '@shared/types'
  import { scan } from '../lib/scan.svelte'
  import { bytes, formatCount, formatDate, formatPercent } from '../lib/fmt'
  import { byNumber, byText, type Column } from '../lib/table'
  import { moveToTrash } from '../lib/actions'
  import Breadcrumbs from './Breadcrumbs.svelte'
  import DataTable from './DataTable.svelte'
  import ItemName from './ItemName.svelte'
  import SizeBar from './SizeBar.svelte'
  import Treemap from './Treemap.svelte'

  interface Row {
    id: number
    node: ScanNode
    label: string
  }

  // The list beside the treemap: children of the current folder.
  const rows = $derived.by((): Row[] => {
    const cur = scan.current
    if (!cur) return []
    return cur.children.map((id) => {
      const node = scan.nodes[id]!
      const label = node.kind === 'other' ? `${formatCount(node.files)} smaller files${node.dirs ? `, ${formatCount(node.dirs)} folders` : ''}` : node.name
      return { id, node, label }
    })
  })

  const parentAlloc = $derived(scan.current?.alloc ?? 0)

  const columns: Column<Row>[] = [
    { key: 'name', label: 'Name', width: 'minmax(120px, 1fr)', sort: byText((r) => r.label), firstDir: 'asc' },
    { key: 'size', label: 'Size on disk', width: '86px', align: 'right', sort: byNumber((r) => r.node.alloc) },
    { key: 'pct', label: '% of parent', width: '110px', align: 'right', sort: byNumber((r) => r.node.alloc) },
    { key: 'files', label: 'Files', width: '72px', align: 'right', sort: byNumber((r) => r.node.files) },
    { key: 'mtime', label: 'Modified', width: '82px', align: 'right', sort: byNumber((r) => r.node.mtime) }
  ]

  let sortKey = $state('size')
  let sortDir = $state<'asc' | 'desc'>('desc')

  function activate(r: Row): void {
    if (r.node.kind === 'dir') scan.navigate(r.id)
  }

  function remove(r: Row): void {
    if (r.node.kind === 'other') return
    void moveToTrash({ path: scan.pathOf(r.id), kind: r.node.kind })
  }

  function onkeydown(e: KeyboardEvent): void {
    const t = e.target as HTMLElement
    if (t.closest('input, select, textarea')) return
    if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowUp')) {
      e.preventDefault()
      scan.up()
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="view">
  <Breadcrumbs />
  <div class="split">
    <div class="map">
      <Treemap
        nodes={scan.nodes}
        rootId={scan.currentId}
        selectedId={scan.selection?.nodeId ?? null}
        onnavigate={(id) => scan.navigate(id)}
        onselect={(id) => scan.selectNode(id)}
      />
    </div>
    <div class="list">
      <DataTable
        label="Contents of the current folder"
        {rows}
        {columns}
        rowKey={(r) => r.id}
        bind:sortKey
        bind:sortDir
        selectedKey={scan.selection?.nodeId ?? null}
        onselect={(r) => scan.selectNode(r.id)}
        onactivate={activate}
        ondelete={remove}
        empty="Empty folder"
      >
        {#snippet cell(r: Row, col: Column<Row>)}
          {#if col.key === 'name'}
            <ItemName
              name={r.label}
              kind={r.node.kind}
              cloud={(r.node.flags & NodeFlag.Cloud) !== 0 && r.node.kind !== 'other'}
              warn={(r.node.flags & (NodeFlag.Unreadable | NodeFlag.HasErrors)) !== 0}
            />
          {:else if col.key === 'size'}
            {bytes(r.node.alloc)}
          {:else if col.key === 'pct'}
            <span class="pct">
              <SizeBar fraction={parentAlloc ? r.node.alloc / parentAlloc : 0} />
              <span class="pct-num">{formatPercent(r.node.alloc, parentAlloc)}</span>
            </span>
          {:else if col.key === 'files'}
            <span class="muted">{r.node.kind === 'file' ? '' : formatCount(r.node.files)}</span>
          {:else if col.key === 'mtime'}
            <span class="muted">{formatDate(r.node.mtime)}</span>
          {/if}
        {/snippet}
      </DataTable>
    </div>
  </div>
</div>

<style>
  .view {
    display: flex;
    flex-direction: column;
    gap: 6px;
    height: 100%;
    min-height: 0;
  }
  .split {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(420px, 34%);
    gap: 10px;
  }
  .map,
  .list {
    min-height: 0;
    min-width: 0;
  }
  .pct {
    display: inline-grid;
    grid-template-columns: 1fr 42px;
    align-items: center;
    gap: 6px;
    width: 100%;
  }
  .pct-num {
    text-align: right;
  }
</style>
