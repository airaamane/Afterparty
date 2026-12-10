<script lang="ts">
  import type { DriveInfo } from '@shared/types'
  import { scan } from '../lib/scan.svelte'
  import { bytes } from '../lib/fmt'

  let drives = $state<DriveInfo[]>([])
  /** What the user picked; until then we offer the last scanned folder or home. */
  let picked = $state<string | null>(null)
  const target = $derived(picked ?? scan.result?.root ?? scan.home)

  $effect(() => {
    void window.afterparty.listDrives().then((d) => (drives = d))
  })

  async function chooseFolder(): Promise<void> {
    const p = await window.afterparty.pickFolder()
    if (p) picked = p
  }

  function onDrive(e: Event & { currentTarget: HTMLSelectElement }): void {
    const v = e.currentTarget.value
    if (v) picked = v
    e.currentTarget.value = ''
  }
</script>

<header class="toolbar">
  <div class="brand">Afterparty</div>
  <div class="target">
    <button class="btn" type="button" onclick={() => (picked = scan.home)} disabled={scan.running}>Home</button>
    <select class="btn" aria-label="Scan a drive" onchange={onDrive} disabled={scan.running}>
      <option value="">Drive…</option>
      {#each drives as d (d.path)}
        <option value={d.path}>{d.label}{d.total ? ` · ${bytes(d.total - (d.free ?? 0))} used of ${bytes(d.total)}` : ''}</option>
      {/each}
    </select>
    <button class="btn" type="button" onclick={chooseFolder} disabled={scan.running}>Folder…</button>
    <div class="path" title={target}>{target}</div>
  </div>
  <div class="go">
    {#if scan.running}
      <button class="btn danger" type="button" onclick={() => scan.cancel()}>Cancel</button>
    {:else}
      <button class="btn primary" type="button" onclick={() => scan.start(target)} disabled={!target}>
        {scan.result && scan.result.root === target ? 'Rescan' : 'Scan'}
      </button>
    {/if}
  </div>
</header>

<style>
  .toolbar {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 14px;
    height: 46px;
    padding: 0 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elev);
  }
  .brand {
    font-weight: 700;
    letter-spacing: 0.2px;
  }
  .target {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  select.btn {
    padding-right: 6px;
    max-width: 150px;
  }
  .path {
    flex: 1;
    min-width: 0;
    height: 28px;
    line-height: 26px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-sunken);
    font-family: var(--mono);
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .go .btn {
    min-width: 84px;
    justify-content: center;
  }
</style>
