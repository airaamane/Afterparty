<!--
  One fixed-height line of status. While a scan streams in, the numbers update
  ten times a second; fixed widths and tabular digits keep everything still.
-->
<script lang="ts">
  import { scan } from '../lib/scan.svelte'
  import { bytes, formatAge, formatCount, formatDuration } from '../lib/fmt'

  interface Props {
    onshowerrors: () => void
  }
  let { onshowerrors }: Props = $props()

  const p = $derived(scan.progress)
  const r = $derived(scan.result)
</script>

<div class="strip" role="status" aria-live="polite">
  {#if scan.running}
    <span class="spinner" aria-hidden="true"></span>
    <span class="label">{scan.subtree ? 'Rescanning' : 'Scanning'}</span>
    <span class="stat w-files"><strong>{formatCount(p?.files ?? 0)}</strong> files</span>
    <span class="stat w-bytes"><strong>{bytes(p?.alloc ?? 0)}</strong> on disk</span>
    <span class="stat w-time">{formatDuration(p?.elapsedMs ?? 0)}</span>
    {#if (p?.errors ?? 0) > 0}<span class="stat warn">{formatCount(p!.errors)} unreadable</span>{/if}
    <span class="current" title={p?.currentPath}>{p?.currentPath ?? scan.target}</span>
  {:else if r}
    <span class="stat">
      <strong>{bytes(r.stats.alloc)}</strong> on disk · {bytes(r.stats.logical)} logical · {formatCount(r.stats.files)} files · {formatCount(r.stats.dirs)} folders
    </span>
    <span class="sepdot">·</span>
    <span class="muted">
      {scan.cachedAt ? 'from cache, ' : ''}scanned {formatAge(r.finishedAt)} in {formatDuration(r.stats.durationMs)}
    </span>
    {#if r.stats.cloudFiles > 0}
      <span class="badge accent" title="Cloud-only placeholders (OneDrive, iCloud...) are counted as 0 bytes on disk and were never downloaded.">
        {formatCount(r.stats.cloudFiles)} cloud-only ({bytes(r.stats.cloudLogical)}) = 0 on disk
      </span>
    {/if}
    {#if r.stats.hardlinkDupes > 0}
      <span class="badge" title="Extra hardlinks to files already counted were not counted again.">
        {formatCount(r.stats.hardlinkDupes)} hardlinks counted once
      </span>
    {/if}
    {#if r.approximate}
      <span
        class="badge warn"
        title="A folder rescan or a move to the Recycle Bin involved files hardlinked across folders. Totals stay close, but which folder holds those files is only known after a full scan."
      >
        approximate until next full scan
      </span>
    {/if}
    {#if r.stats.logicalFallbackFiles > 0}
      <span class="badge warn" title="Allocation size was not available for these files; their logical size was used.">
        {formatCount(r.stats.logicalFallbackFiles)} files at logical size
      </span>
    {/if}
    {#if r.errorCount > 0}
      <button type="button" class="badge warn link" onclick={onshowerrors}>{formatCount(r.errorCount)} could not be read</button>
    {/if}
    {#if scan.message}<span class="msg">{scan.message}</span>{/if}
  {:else if scan.message}
    <span class="msg">{scan.message}</span>
  {:else}
    <span class="muted">No scan yet.</span>
  {/if}
</div>

<style>
  .strip {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 30px;
    padding: 0 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    white-space: nowrap;
    overflow: hidden;
    font-size: 12px;
  }
  .label {
    font-weight: 600;
  }
  .stat {
    flex: none;
  }
  .w-files {
    min-width: 130px;
  }
  .w-bytes {
    min-width: 130px;
  }
  .w-time {
    min-width: 60px;
    color: var(--fg-muted);
  }
  .warn {
    color: var(--warn);
  }
  .current {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--fg-muted);
    font-family: var(--mono);
    font-size: 11.5px;
    /* Keep the end of long paths visible. */
    direction: rtl;
    text-align: left;
  }
  .sepdot {
    color: var(--fg-faint);
  }
  .link {
    cursor: pointer;
    font: inherit;
    font-size: 10.5px;
  }
  .msg {
    color: var(--warn);
  }
  .spinner {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2px solid var(--accent-soft);
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
    flex: none;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
