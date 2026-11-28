<script lang="ts">
  import { scan } from '../lib/scan.svelte'
</script>

<nav class="crumbs" aria-label="Current folder">
  <button class="btn small" type="button" disabled={scan.currentId === 0} onclick={() => scan.up()} title="Up one level (Backspace)">
    ↑ Up
  </button>
  <ol>
    {#each scan.trail as crumb, i (crumb.id)}
      <li>
        {#if i > 0}<span class="sep" aria-hidden="true">›</span>{/if}
        <button
          type="button"
          class="crumb"
          class:current={i === scan.trail.length - 1}
          aria-current={i === scan.trail.length - 1 ? 'location' : undefined}
          onclick={() => scan.navigate(crumb.id)}
        >
          {crumb.name}
        </button>
      </li>
    {/each}
  </ol>
</nav>

<style>
  .crumbs {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 30px;
  }
  ol {
    display: flex;
    align-items: center;
    list-style: none;
    margin: 0;
    padding: 0;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  li {
    display: flex;
    align-items: center;
    min-width: 0;
    flex-shrink: 1;
  }
  li:last-child {
    flex-shrink: 0;
  }
  .sep {
    color: var(--fg-faint);
    padding: 0 4px;
  }
  .crumb {
    all: unset;
    cursor: pointer;
    padding: 2px 4px;
    border-radius: 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--fg-muted);
  }
  .crumb:hover {
    background: var(--row-hover);
    color: var(--fg);
  }
  .crumb:focus-visible {
    outline: 2px solid var(--focus);
  }
  .crumb.current {
    color: var(--fg);
    font-weight: 600;
  }
</style>
