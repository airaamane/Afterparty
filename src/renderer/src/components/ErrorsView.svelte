<script lang="ts">
  import type { ScanError } from '@shared/types'
  import { scan } from '../lib/scan.svelte'
  import { formatCount } from '../lib/fmt'
  import { byText, type Column } from '../lib/table'
  import { copyPath, reveal } from '../lib/actions'
  import DataTable from './DataTable.svelte'

  const errors = $derived(scan.result?.errors ?? [])
  const count = $derived(scan.result?.errorCount ?? 0)

  const REASONS: Record<string, string> = {
    EACCES: 'Access denied',
    EPERM: 'Not permitted',
    ENOENT: 'Disappeared during the scan',
    EBUSY: 'In use by another process',
    ECANTACCESS: 'Cannot be accessed by the system',
    ENOTREADY: 'Device not ready',
    ECORRUPT: 'File system reports corruption'
  }

  const columns: Column<ScanError>[] = [
    { key: 'path', label: 'Path', width: 'minmax(200px, 1fr)', sort: byText((e) => e.path), firstDir: 'asc' },
    { key: 'code', label: 'Reason', width: '260px', sort: byText((e) => e.code), firstDir: 'asc' }
  ]
  let sortKey = $state('path')
  let sortDir = $state<'asc' | 'desc'>('asc')
  let selected = $state<string | number | null>(null)
</script>

<div class="view">
  <p class="summary">
    <strong>{formatCount(count)}</strong> items could not be read and were skipped. Their size is not included in any total.
    {#if count > errors.length}<span class="muted">Showing the first {formatCount(errors.length)}.</span>{/if}
    {#if scan.platform === 'win32'}<span class="muted">Running Afterparty as administrator can read most protected folders.</span>{/if}
  </p>
  <div class="table">
    <DataTable
      label="Items that could not be read"
      rows={errors}
      {columns}
      rowKey={(e) => e.path}
      bind:sortKey
      bind:sortDir
      bind:selectedKey={selected}
      onactivate={(e) => reveal(e.path)}
      empty="Everything was readable."
    >
      {#snippet cell(e: ScanError, col: Column<ScanError>)}
        {#if col.key === 'path'}
          <button type="button" class="path" title="Copy path" onclick={() => copyPath(e.path)}>{e.path}</button>
        {:else}
          <span class="muted">{REASONS[e.code] ?? e.code} <span class="faint">({e.code})</span></span>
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
  .summary {
    margin: 0;
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: baseline;
  }
  .table {
    flex: 1;
    min-height: 0;
  }
  .path {
    all: unset;
    cursor: copy;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
    display: inline-block;
  }
</style>
