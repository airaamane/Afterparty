<script lang="ts">
  import type { InstalledApp } from '@shared/types'
  import { apps } from '../lib/apps.svelte'
  import { scan } from '../lib/scan.svelte'
  import { bytes, formatCount, formatDate } from '../lib/fmt'
  import { byNumber, byText, type Column } from '../lib/table'
  import { reveal } from '../lib/actions'
  import DataTable from './DataTable.svelte'

  // Load once when the view first appears. The store survives unmounting, so
  // switching tabs does not reload.
  $effect(() => {
    void apps.load()
  })

  const info = $derived(apps.state)
  const list = $derived(info?.apps ?? [])

  function size(a: InstalledApp): number {
    return a.measuredAlloc ?? a.estimate ?? 0
  }

  const total = $derived(list.reduce((s, a) => s + (a.measuredAlloc ?? 0), 0))
  const measuredCount = $derived(list.filter((a) => a.measuredAlloc !== null).length)

  const columns: Column<InstalledApp>[] = [
    { key: 'name', label: 'Application', width: 'minmax(180px, 1.4fr)', sort: byText((a) => a.name), firstDir: 'asc' },
    { key: 'size', label: 'Size', width: '120px', align: 'right', sort: byNumber(size) },
    { key: 'files', label: 'Files', width: '72px', align: 'right', sort: byNumber((a) => a.measuredFiles ?? -1) },
    { key: 'publisher', label: 'Publisher', width: 'minmax(100px, 0.8fr)', sort: byText((a) => a.publisher ?? ''), firstDir: 'asc' },
    { key: 'version', label: 'Version', width: '100px', sort: byText((a) => a.version ?? ''), firstDir: 'asc' },
    { key: 'date', label: 'Installed', width: '84px', align: 'right', sort: byText((a) => a.installDate ?? '') },
    { key: 'location', label: 'Install location', width: 'minmax(140px, 1.2fr)', sort: byText((a) => a.location ?? ''), firstDir: 'asc' }
  ]

  let sortKey = $state('size')
  let sortDir = $state<'asc' | 'desc'>('desc')
  let selected = $state<string | number | null>(null)
</script>

<div class="view">
  <header>
    <div class="summary">
      {#if !info}
        <span class="muted">{apps.loading ? 'Reading the list of installed apps…' : (apps.error ?? '')}</span>
      {:else}
        <span><strong>{formatCount(list.length)}</strong> apps</span>
        <span class="muted">
          {#if info.measuredAt}
            {formatCount(measuredCount)} measured: {bytes(total)} on disk · measured {formatDate(info.measuredAt)}
          {:else}
            Sizes below are vendor estimates until you measure.
          {/if}
        </span>
      {/if}
    </div>
    <div class="actions">
      {#if info?.measuring && info.progress}
        <span class="progress muted" title={info.progress.current ?? ''}>
          Measuring {info.progress.done}/{info.progress.total}
          <span class="cur">{info.progress.current ?? ''}</span>
        </span>
      {/if}
      <button class="btn" type="button" disabled={!info || info.measuring} onclick={() => apps.measure()}>
        {info?.measuredAt ? 'Re-measure sizes' : 'Measure sizes'}
      </button>
    </div>
  </header>
  {#if info?.note}<p class="note">{info.note}</p>{/if}
  <p class="note">
    {#if scan.platform === 'win32'}
      From the Windows uninstall registry (HKLM, HKLM 32-bit, HKCU). “Measured” sizes are the size on disk of the install folder;
      <span class="badge">est.</span> values are the vendor's own EstimatedSize, used when there is no install folder to measure.
      Microsoft Store apps are not listed.
    {:else}
      Application bundles in /Applications and ~/Applications, measured on disk.
    {/if}
  </p>
  <div class="table">
    <DataTable
      label="Installed applications"
      rows={list}
      {columns}
      rowKey={(a) => a.id}
      bind:sortKey
      bind:sortDir
      bind:selectedKey={selected}
      onactivate={(a) => a.location && reveal(a.location)}
      empty={apps.loading ? 'Loading…' : 'No applications found.'}
    >
      {#snippet cell(a: InstalledApp, col: Column<InstalledApp>)}
        {#if col.key === 'name'}
          <span title={a.name}>{a.name}</span>
        {:else if col.key === 'size'}
          {#if a.measuredAlloc !== null}
            <span title="Measured size on disk of the install folder">{bytes(a.measuredAlloc)}</span>
          {:else if a.estimate !== null}
            <span class="muted" title="Vendor estimate from the registry (EstimatedSize), not measured">
              <span class="badge">est.</span> {bytes(a.estimate)}
            </span>
          {:else}
            <span class="faint">–</span>
          {/if}
        {:else if col.key === 'files'}
          <span class="muted">{a.measuredFiles !== null ? formatCount(a.measuredFiles) : ''}</span>
        {:else if col.key === 'publisher'}
          <span class="muted" title={a.publisher ?? ''}>{a.publisher ?? ''}</span>
        {:else if col.key === 'version'}
          <span class="muted">{a.version ?? ''}</span>
        {:else if col.key === 'date'}
          <span class="muted">{a.installDate ?? ''}</span>
        {:else if col.key === 'location'}
          <span class="loc" title={a.measureError ?? a.location ?? ''}>
            {#if a.sharedLocation}<span class="badge warn" title="Several apps report this folder; each shows its full size">shared</span>{/if}
            {#if a.locationInferred}<span class="badge" title="No InstallLocation in the registry; inferred from the app's icon path">inferred</span>{/if}
            {#if a.measureError}<span class="badge warn">!</span>{/if}
            <span class="muted">{a.location ?? ''}</span>
          </span>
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
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    height: 30px;
  }
  .summary {
    display: flex;
    gap: 12px;
    align-items: baseline;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .progress {
    display: flex;
    gap: 6px;
    max-width: 420px;
    white-space: nowrap;
    overflow: hidden;
  }
  .cur {
    overflow: hidden;
    text-overflow: ellipsis;
    direction: rtl;
    text-align: left;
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
  .loc {
    display: inline-flex;
    gap: 4px;
    align-items: center;
    min-width: 0;
  }
  .loc .muted {
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
