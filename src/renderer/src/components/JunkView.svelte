<script lang="ts">
  import type { JunkItem, JunkKind } from '@shared/types'
  import { isSameOrUnder, parentPath } from '@shared/paths'
  import { freeable } from '@shared/share'
  import { scan } from '../lib/scan.svelte'
  import { bytes, formatAge, formatCount, formatDate } from '../lib/fmt'
  import { byNumber, byText, type Column } from '../lib/table'
  import { moveToTrash, reveal } from '../lib/actions'
  import DataTable from './DataTable.svelte'
  import ItemName from './ItemName.svelte'

  type Filter = 'all' | JunkKind | 'managed'

  /**
   * A table row: either a project group (node_modules only) or one item.
   * Groups bundle every node_modules of a project, including those of nested
   * packages in a monorepo.
   */
  interface Row {
    key: string
    group: boolean
    depth: 0 | 1
    label: string
    detail: string
    path: string
    kind: JunkKind
    alloc: number
    /** What deleting it gives back: alloc minus bytes hardlinked from elsewhere. */
    free: number
    files: number
    mtime: number
    count: number
    managed: boolean
    item: JunkItem | null
  }

  const LABELS: Record<JunkKind, string> = {
    node_modules: 'node_modules',
    venv: 'Virtualenvs',
    build: 'Build output',
    cache: 'Package caches',
    image: 'Docker / WSL disks'
  }

  let filter = $state<Filter>('all')
  let expanded = $state(new Set<string>())
  let sortKey = $state('free')
  let sortDir = $state<'asc' | 'desc'>('desc')
  let selected = $state<string | number | null>(null)

  const junk = $derived(scan.result?.junk ?? [])
  const sep = $derived(scan.sep)
  const platform = $derived(scan.platform)

  /**
   * Disk images are never "reclaimable": deleting them destroys a distro.
   * Each item counts what deleting it alone frees (hardlinked bytes excluded).
   */
  const reclaimable = $derived.by(() => {
    const t = { total: 0, byKind: {} as Record<JunkKind, number> }
    for (const k of Object.keys(LABELS) as JunkKind[]) t.byKind[k] = 0
    for (const j of junk) {
      if (j.managed || j.kind === 'image') continue
      const f = freeable(j)
      t.total += f
      t.byKind[j.kind] += f
    }
    return t
  })

  const counts = $derived.by(() => {
    const c: Record<Filter, number> = { all: 0, node_modules: 0, venv: 0, build: 0, cache: 0, image: 0, managed: 0 }
    for (const j of junk) {
      if (j.managed) c.managed++
      else {
        c.all++
        c[j.kind]++
      }
    }
    return c
  })

  const visible = $derived(
    junk.filter((j) => (filter === 'managed' ? !!j.managed : !j.managed && (filter === 'all' || j.kind === filter)))
  )

  /** node_modules grouped by project (outermost project owning them). */
  const groups = $derived.by(() => {
    const nm = visible.filter((j) => j.kind === 'node_modules')
    const owners = [...new Set(nm.map((j) => j.projectPath ?? parentPath(j.path, sep) ?? j.path))].sort((a, b) => a.length - b.length)
    const rootOf = new Map<string, string>()
    const roots: string[] = []
    for (const o of owners) {
      const r = roots.find((x) => isSameOrUnder(o, x, sep, platform))
      if (r) rootOf.set(o, r)
      else {
        roots.push(o)
        rootOf.set(o, o)
      }
    }
    const map = new Map<string, JunkItem[]>()
    for (const j of nm) {
      const root = rootOf.get(j.projectPath ?? parentPath(j.path, sep) ?? j.path)!
      if (!map.has(root)) map.set(root, [])
      map.get(root)!.push(j)
    }
    return map
  })

  const rows = $derived.by((): Row[] => {
    const out: Row[] = []
    for (const [project, items] of groups) {
      const g: Row = {
        key: `g:${project}`,
        group: true,
        depth: 0,
        label: project,
        detail: items.length === 1 ? 'node_modules' : `${items.length} node_modules`,
        path: project,
        kind: 'node_modules',
        alloc: items.reduce((s, j) => s + j.alloc, 0),
        free: items.reduce((s, j) => s + freeable(j), 0),
        files: items.reduce((s, j) => s + j.files, 0),
        mtime: Math.max(...items.map((j) => j.mtime)),
        count: items.length,
        managed: items.some((j) => j.managed),
        item: items.length === 1 ? items[0]! : null
      }
      out.push(g)
    }
    for (const j of visible) {
      if (j.kind === 'node_modules') continue
      out.push({
        key: j.path,
        group: false,
        depth: 0,
        label: j.path,
        detail: j.label,
        path: j.path,
        kind: j.kind,
        alloc: j.alloc,
        free: freeable(j),
        files: j.files,
        mtime: j.mtime,
        count: 1,
        managed: !!j.managed,
        item: j
      })
    }
    return out
  })

  const columns: Column<Row>[] = [
    { key: 'path', label: 'Item / project', width: 'minmax(200px, 1fr)', sort: byText((r) => r.label), firstDir: 'asc' },
    { key: 'kind', label: 'Kind', width: '150px', sort: byText((r) => r.detail), firstDir: 'asc' },
    {
      key: 'free',
      label: 'Frees',
      width: '86px',
      align: 'right',
      sort: byNumber((r) => r.free),
      title: 'What moving it to the trash gives back. Less than "On disk" when files are hardlinked from elsewhere (pnpm, uv...).'
    },
    { key: 'alloc', label: 'On disk', width: '86px', align: 'right', sort: byNumber((r) => r.alloc) },
    { key: 'files', label: 'Files', width: '80px', align: 'right', sort: byNumber((r) => r.files) },
    { key: 'mtime', label: 'Last modified', width: '150px', align: 'right', sort: byNumber((r) => r.mtime), title: 'For node_modules: newest file in the project itself' }
  ]

  // Sorting applies to top-level rows; expanded children follow their group.
  const flat = $derived.by((): Row[] => {
    const col = columns.find((c) => c.key === sortKey)
    const dir = sortDir === 'asc' ? 1 : -1
    const top = col?.sort ? rows.slice().sort((a, b) => dir * col.sort!(a, b)) : rows
    const out: Row[] = []
    for (const r of top) {
      out.push(r)
      if (r.group && r.count > 1 && expanded.has(r.key)) {
        const items = (groups.get(r.path) ?? []).slice().sort((a, b) => freeable(b) - freeable(a))
        for (const j of items) {
          out.push({
            key: j.path,
            group: false,
            depth: 1,
            label: j.path.slice(r.path.length).replace(/^[\\/]/, '') || j.path,
            detail: 'node_modules',
            path: j.path,
            kind: j.kind,
            alloc: j.alloc,
            free: freeable(j),
            files: j.files,
            mtime: j.mtime,
            count: 1,
            managed: !!j.managed,
            item: j
          })
        }
      }
    }
    return out
  })


  function toggle(r: Row): void {
    const next = new Set(expanded)
    if (next.has(r.key)) next.delete(r.key)
    else next.add(r.key)
    expanded = next
  }

  function select(r: Row): void {
    const target = r.item
    if (target) scan.select({ path: target.path, name: target.label, kind: 'dir', alloc: target.alloc, logical: target.logical, files: target.files, sharedAlloc: target.shared?.alloc ?? 0 })
    else scan.selection = null
  }

  function activate(r: Row): void {
    if (r.group && r.count > 1) toggle(r)
    else reveal(r.path)
  }

  function remove(r: Row): void {
    if (r.item) void moveToTrash({ path: r.item.path, kind: r.item.kind === 'image' ? 'file' : 'dir' })
  }

  const FILTERS: Filter[] = ['all', 'node_modules', 'venv', 'build', 'cache', 'image', 'managed']
</script>

<div class="view">
  <header>
    <div class="total">
      <span class="label">Reclaimable</span>
      <strong>{bytes(reclaimable.total)}</strong>
      <span class="muted">
        {#each (Object.keys(LABELS) as JunkKind[]).filter((k) => k !== 'image' && reclaimable.byKind[k] > 0) as k (k)}
          <span class="part">{LABELS[k]} {bytes(reclaimable.byKind[k])}</span>
        {/each}
      </span>
    </div>
    <div class="filters" role="tablist" aria-label="Filter developer junk">
      {#each FILTERS as f (f)}
        <button type="button" role="tab" class="chip" class:on={filter === f} aria-selected={filter === f} onclick={() => (filter = f)}>
          {f === 'all' ? 'All' : f === 'managed' ? 'Inside apps & tools' : LABELS[f]}
          <span class="n">{counts[f]}</span>
        </button>
      {/each}
    </div>
  </header>
  <p class="note">
    “Frees” is what moving that item alone to the Recycle Bin gives back. Files hardlinked from elsewhere (pnpm and uv stores
    link the same files into many projects) stay allocated until every link is gone, so they count on disk but not as freed.
  </p>
  {#if filter === 'managed'}
    <p class="note">
      These live inside installed applications or tool folders (Program Files, AppData, dot-folders in your home). Removing them
      will likely break that app, so they are not counted as reclaimable.
    </p>
  {:else if filter === 'image'}
    <p class="note">Virtual disks of WSL distributions or Docker. Deleting one destroys everything inside it; compact or unregister it with wsl/Docker instead. Not counted as reclaimable.</p>
  {/if}
  <div class="table">
    <DataTable
      label="Developer junk"
      rows={flat}
      {columns}
      rowKey={(r) => r.key}
      presorted
      bind:sortKey
      bind:sortDir
      bind:selectedKey={selected}
      onselect={select}
      onactivate={activate}
      ondelete={remove}
      empty={scan.result ? 'Nothing found in this scan.' : 'Run a scan first.'}
    >
      {#snippet cell(r: Row, col: Column<Row>)}
        {#if col.key === 'path'}
          <span class="pathcell" style:padding-left="{r.depth * 22}px">
            {#if r.group && r.count > 1}
              <button type="button" class="twisty" aria-label={expanded.has(r.key) ? 'Collapse' : 'Expand'} onclick={(e) => (e.stopPropagation(), toggle(r))}>
                {expanded.has(r.key) ? '▾' : '▸'}
              </button>
            {:else}
              <span class="twisty-space"></span>
            {/if}
            <ItemName name={r.label} kind={r.kind === 'image' ? 'file' : 'dir'} hint={r.path} />
          </span>
        {:else if col.key === 'kind'}
          <span class="muted">{r.detail}</span>
        {:else if col.key === 'free'}
          {bytes(r.free)}
        {:else if col.key === 'alloc'}
          <span class:muted={r.free !== r.alloc}>{bytes(r.alloc)}</span>
        {:else if col.key === 'files'}
          <span class="muted">{formatCount(r.files)}</span>
        {:else if col.key === 'mtime'}
          <span class="muted">{formatDate(r.mtime)} · {formatAge(r.mtime)}</span>
        {/if}
      {/snippet}
    </DataTable>
  </div>
</div>

<style>
  .view {
    display: flex;
    flex-direction: column;
    gap: 8px;
    height: 100%;
    min-height: 0;
  }
  header {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .total {
    display: flex;
    align-items: baseline;
    gap: 10px;
    height: 26px;
    overflow: hidden;
    white-space: nowrap;
  }
  .total .label {
    color: var(--fg-muted);
  }
  .total strong {
    font-size: 20px;
    font-weight: 650;
  }
  .part + .part::before {
    content: '·';
    padding: 0 6px;
    color: var(--fg-faint);
  }
  .filters {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .chip {
    height: 26px;
    padding: 0 10px;
    border-radius: 13px;
    border: 1px solid var(--border-strong);
    background: var(--bg-elev);
    cursor: pointer;
  }
  .chip.on {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }
  .chip .n {
    margin-left: 4px;
    color: var(--fg-faint);
  }
  .note {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-small);
  }
  .table {
    flex: 1;
    min-height: 0;
  }
  .pathcell {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    max-width: 100%;
  }
  .twisty {
    all: unset;
    width: 16px;
    text-align: center;
    cursor: pointer;
    color: var(--fg-muted);
    flex: none;
  }
  .twisty-space {
    width: 16px;
    flex: none;
  }
</style>
