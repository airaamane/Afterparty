<!-- The selected item and what you can do with it. Fixed height. -->
<script lang="ts">
  import { scan } from '../lib/scan.svelte'
  import { bytes, formatCount } from '../lib/fmt'
  import { copyPath, moveToTrash, reveal } from '../lib/actions'
  import ItemName from './ItemName.svelte'

  const sel = $derived(scan.selection)
  const bin = $derived(scan.platform === 'win32' ? 'Recycle Bin' : 'Trash')
  const revealLabel = $derived(scan.platform === 'win32' ? 'Show in Explorer' : scan.platform === 'darwin' ? 'Reveal in Finder' : 'Show in folder')
  const isRoot = $derived(sel?.nodeId === 0)
  const canRescan = $derived(!!sel && sel.kind === 'dir' && sel.nodeId !== null && !scan.running)
</script>

<footer class="inspector">
  {#if sel}
    <div class="what">
      <ItemName name={sel.name} kind={sel.kind} hint={sel.path} />
      <span class="path" title={sel.path}>{sel.path}</span>
    </div>
    <div class="size">
      <strong>{bytes(sel.alloc)}</strong>
      <span class="muted">on disk · {bytes(sel.logical)} logical{sel.kind === 'dir' ? ` · ${formatCount(sel.files)} files` : ''}</span>
      {#if sel.sharedAlloc > 0}
        <span class="badge" title="Hardlinked from elsewhere: this part stays allocated if the item is deleted">
          frees {bytes(Math.max(0, sel.alloc - sel.sharedAlloc))}
        </span>
      {/if}
    </div>
    <div class="actions">
      <button class="btn small" type="button" onclick={() => reveal(sel.path)}>{revealLabel}</button>
      <button class="btn small" type="button" onclick={() => copyPath(sel.path)}>Copy path</button>
      {#if sel.kind === 'dir'}
        <button class="btn small" type="button" disabled={!canRescan} onclick={() => scan.rescan(sel.path)} title="Scan only this folder again and update the totals">
          Rescan folder
        </button>
      {/if}
      <button
        class="btn small danger"
        type="button"
        disabled={isRoot || !scan.canTrash}
        onclick={() => moveToTrash({ path: sel.path, kind: sel.kind })}
        title="Asks for confirmation first (Delete key)"
      >
        Move to {bin}…
      </button>
    </div>
  {:else}
    <span class="faint">Select a folder or file to see actions. Enter opens a folder, Backspace goes up, Delete moves to the {bin}.</span>
  {/if}
</footer>

<style>
  .inspector {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 16px;
    height: 42px;
    padding: 0 12px;
    border-top: 1px solid var(--border);
    background: var(--bg-elev);
    white-space: nowrap;
  }
  .what {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .what :global(.item) {
    flex: none;
    max-width: 40%;
  }
  .path {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--fg-muted);
    font-family: var(--mono);
    font-size: 11.5px;
    direction: rtl;
    text-align: left;
  }
  .actions {
    display: flex;
    gap: 6px;
  }
</style>
