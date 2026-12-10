<script lang="ts">
  import { scan } from './lib/scan.svelte'
  import { freeable } from '@shared/share'
  import { bytes, formatCount } from './lib/fmt'
  import AppsView from './components/AppsView.svelte'
  import ErrorsView from './components/ErrorsView.svelte'
  import Inspector from './components/Inspector.svelte'
  import JunkView from './components/JunkView.svelte'
  import LargestView from './components/LargestView.svelte'
  import StatusStrip from './components/StatusStrip.svelte'
  import SystemView from './components/SystemView.svelte'
  import Toast from './components/Toast.svelte'
  import Toolbar from './components/Toolbar.svelte'
  import TreemapView from './components/TreemapView.svelte'

  type Tab = 'treemap' | 'largest' | 'junk' | 'apps' | 'pc' | 'errors'
  let tab = $state<Tab>('treemap')

  // Connect the shared store to the main process once, for the app's lifetime.
  // The effect's cleanup unsubscribes (relevant during hot reload).
  $effect(() => {
    let off: (() => void) | undefined
    let disposed = false
    void scan.init().then((unsubscribe) => {
      if (disposed) unsubscribe()
      else off = unsubscribe
    })
    return () => {
      disposed = true
      off?.()
    }
  })

  const junkTotal = $derived(
    (scan.result?.junk ?? []).reduce((s, j) => (j.managed || j.kind === 'image' ? s : s + freeable(j)), 0)
  )

  const tabs = $derived([
    { id: 'treemap' as const, label: 'Treemap' },
    { id: 'largest' as const, label: 'Largest' },
    { id: 'junk' as const, label: 'Developer junk', extra: scan.result ? bytes(junkTotal) : '' },
    { id: 'apps' as const, label: 'Apps' },
    { id: 'pc' as const, label: 'This PC' },
    { id: 'errors' as const, label: 'Could not read', extra: scan.result ? formatCount(scan.result.errorCount) : '' }
  ])

  function onTabKey(e: KeyboardEvent): void {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const i = tabs.findIndex((t) => t.id === tab)
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]!
    tab = next.id
    document.getElementById(`tab-${next.id}`)?.focus()
  }
</script>

<div class="app">
  <Toolbar />
  <StatusStrip onshowerrors={() => (tab = 'errors')} />
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div class="tabs" role="tablist" aria-label="Views" tabindex="-1" onkeydown={onTabKey}>
    {#each tabs as t (t.id)}
      <button
        id="tab-{t.id}"
        type="button"
        role="tab"
        class="tab"
        class:active={tab === t.id}
        aria-selected={tab === t.id}
        tabindex={tab === t.id ? 0 : -1}
        onclick={() => (tab = t.id)}
      >
        {t.label}
        {#if t.extra}<span class="extra">{t.extra}</span>{/if}
      </button>
    {/each}
  </div>

  <main class="content">
    {#if !scan.ready}
      <div class="center faint">Loading…</div>
    {:else if tab === 'apps'}
      <AppsView />
    {:else if tab === 'pc'}
      <SystemView />
    {:else if !scan.result}
      <div class="center">
        {#if scan.running}
          <div class="live">
            <div class="big">{formatCount(scan.progress?.files ?? 0)} <span class="unit">files</span></div>
            <div class="big">{bytes(scan.progress?.alloc ?? 0)} <span class="unit">on disk</span></div>
            <div class="faint">The first scan of a large drive can take a few minutes. Results are cached for next time.</div>
          </div>
        {:else}
          <div class="welcome">
            <h1>What is using your disk?</h1>
            <p class="muted">Afterparty measures size on disk, counts hardlinks once, never follows links and never downloads cloud files.</p>
            <button class="btn primary" type="button" onclick={() => scan.start(scan.home)}>Scan my home folder</button>
            <p class="faint">{scan.home}</p>
          </div>
        {/if}
      </div>
    {:else if tab === 'treemap'}
      <TreemapView />
    {:else if tab === 'largest'}
      <LargestView onopen={() => (tab = 'treemap')} />
    {:else if tab === 'junk'}
      <JunkView />
    {:else if tab === 'errors'}
      <ErrorsView />
    {/if}
  </main>

  <!-- The details bar acts on scan items; Apps and This PC are not scan items. -->
  {#if tab !== 'apps' && tab !== 'pc'}
    <Inspector />
  {/if}
  <Toast />
</div>

<style>
  .app {
    display: grid;
    grid-template-rows: auto auto auto minmax(0, 1fr) auto;
    height: 100%;
  }
  .tabs {
    display: flex;
    gap: 2px;
    height: 36px;
    padding: 0 10px;
    align-items: flex-end;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
  }
  .tab {
    all: unset;
    display: inline-flex;
    gap: 6px;
    align-items: center;
    height: 30px;
    padding: 0 12px;
    border-radius: var(--radius) var(--radius) 0 0;
    cursor: pointer;
    color: var(--fg-muted);
    border: 1px solid transparent;
    border-bottom: none;
    margin-bottom: -1px;
  }
  .tab:hover {
    color: var(--fg);
  }
  .tab.active {
    color: var(--fg);
    background: var(--bg-elev);
    border-color: var(--border);
    font-weight: 600;
  }
  .tab:focus-visible {
    outline: 2px solid var(--focus);
  }
  .extra {
    font-weight: 400;
    font-size: var(--fs-small);
    color: var(--fg-faint);
  }
  .content {
    min-height: 0;
    padding: 10px 12px;
    background: var(--bg-elev);
    overflow: hidden;
  }
  .center {
    height: 100%;
    display: grid;
    place-items: center;
    text-align: center;
  }
  .welcome h1 {
    font-size: 22px;
    margin: 0 0 8px;
  }
  .welcome .btn {
    height: 34px;
    padding: 0 18px;
    margin-top: 10px;
  }
  .live {
    display: grid;
    gap: 10px;
  }
  .big {
    font-size: 28px;
    font-weight: 650;
    min-width: 360px;
  }
  .unit {
    font-size: 14px;
    font-weight: 400;
    color: var(--fg-muted);
  }
</style>
