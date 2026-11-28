<!--
  Generic, virtualised, sortable table with keyboard navigation.

  Svelte patterns shown here:
  - `generics="T"` makes the component generic over the row type.
  - `$props()` with a typed Props interface; `$bindable()` props let the
    parent use `bind:sortKey` / `bind:selectedKey` when it wants to own them.
  - Snippets (`cell: Snippet<[T, Column<T>]>`) let the parent decide how each
    cell renders while the table owns layout, sorting and focus.
  - `$derived.by` for the sorted rows and the visible window: only the rows
    on screen (plus a small overscan) exist in the DOM, so thousands of rows
    stay cheap, and every row has a fixed height so nothing jumps.

  Keys: Up/Down, PageUp/PageDown, Home/End move the selection; Enter
  activates (open / drill down); Delete asks to move the item to the trash.
-->
<script lang="ts" generics="T">
  import type { Snippet } from 'svelte'
  import type { Column, SortDir } from '../lib/table'


  let {
    rows,
    columns,
    rowKey,
    cell,
    label,
    sortKey = $bindable(''),
    sortDir = $bindable('desc'),
    selectedKey = $bindable(null),
    onselect,
    onactivate,
    ondelete,
    rowClass,
    empty = 'Nothing to show.',
    presorted = false
  }: {
    rows: T[]
    columns: Column<T>[]
    rowKey: (row: T) => string | number
    cell: Snippet<[T, Column<T>]>
    label: string
    sortKey?: string
    sortDir?: SortDir
    selectedKey?: string | number | null
    onselect?: (row: T) => void
    onactivate?: (row: T) => void
    ondelete?: (row: T) => void
    rowClass?: (row: T) => string
    empty?: string
    /** Rows are already in display order (the parent sorts, e.g. grouped rows). */
    presorted?: boolean

  } = $props()

  const ROW_H = 26
  const OVERSCAN = 8

  let scroller: HTMLDivElement | undefined = $state()
  let scrollTop = $state(0)
  let viewportH = $state(0)

  const template = $derived(columns.map((c) => c.width).join(' '))

  const sorted = $derived.by(() => {
    const col = columns.find((c) => c.key === sortKey)
    if (presorted || !col?.sort) return rows
    const cmp = col.sort
    const dir = sortDir === 'asc' ? 1 : -1
    return rows.slice().sort((a, b) => dir * cmp(a, b))
  })

  const activeIndex = $derived(selectedKey === null ? -1 : sorted.findIndex((r) => rowKey(r) === selectedKey))

  const windowRows = $derived.by(() => {
    const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN)
    const last = Math.min(sorted.length, Math.ceil((scrollTop + viewportH) / ROW_H) + OVERSCAN)
    const out: { row: T; index: number }[] = []
    for (let i = first; i < last; i++) out.push({ row: sorted[i]!, index: i })
    return out
  })

  function headerClick(col: Column<T>): void {
    if (!col.sort) return
    if (sortKey === col.key) sortDir = sortDir === 'asc' ? 'desc' : 'asc'
    else {
      sortKey = col.key
      sortDir = col.firstDir ?? 'desc'
    }
  }

  function selectIndex(i: number): void {
    const row = sorted[i]
    if (row === undefined) return
    selectedKey = rowKey(row)
    onselect?.(row)
    // Keep the active row in view.
    if (scroller) {
      const top = i * ROW_H
      if (top < scroller.scrollTop) scroller.scrollTop = top
      else if (top + ROW_H > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + ROW_H - scroller.clientHeight
    }
  }

  function onkeydown(e: KeyboardEvent): void {
    const page = Math.max(1, Math.floor(viewportH / ROW_H) - 1)
    const i = activeIndex
    let next: number | null = null
    switch (e.key) {
      case 'ArrowDown':
        next = Math.min(sorted.length - 1, i + 1)
        break
      case 'ArrowUp':
        next = Math.max(0, i - 1)
        break
      case 'PageDown':
        next = Math.min(sorted.length - 1, i + page)
        break
      case 'PageUp':
        next = Math.max(0, i - page)
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = sorted.length - 1
        break
      case 'Enter':
        if (sorted[i] !== undefined) onactivate?.(sorted[i]!)
        e.preventDefault()
        return
      case 'Delete':
        if (sorted[i] !== undefined) ondelete?.(sorted[i]!)
        e.preventDefault()
        return
      default:
        return
    }
    e.preventDefault()
    if (next !== null && next >= 0) selectIndex(next)
  }
</script>

<div class="table" role="grid" aria-label={label} aria-rowcount={sorted.length} style:--cols={template}>
  <div class="head" role="row">
    {#each columns as col (col.key)}
      <div
        class="th"
        class:right={col.align === 'right'}
        class:sortable={!!col.sort}
        role="columnheader"
        aria-sort={sortKey === col.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
        title={col.title}
      >
        {#if col.sort}
          <button type="button" tabindex="-1" onclick={() => headerClick(col)}>
            {col.label}<span class="arrow">{sortKey === col.key ? (sortDir === 'asc' ? '▲' : '▼') : ''}</span>
          </button>
        {:else}
          {col.label}
        {/if}
      </div>
    {/each}
  </div>
  <!-- The scroll body is the focus target for keyboard navigation of the grid. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="body"
    tabindex="0"
    role="rowgroup"
    bind:this={scroller}
    bind:clientHeight={viewportH}
    onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
    {onkeydown}
  >
    {#if sorted.length === 0}
      <div class="empty">{empty}</div>
    {:else}
      <div class="spacer" style:height="{sorted.length * ROW_H}px">
        {#each windowRows as { row, index } (rowKey(row))}
          <!-- Keyboard handling lives on the grid body (arrow keys, Enter, Delete). -->
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
          <div
            class="tr {rowClass?.(row) ?? ''}"
            class:selected={index === activeIndex}
            role="row"
            tabindex="-1"
            aria-rowindex={index + 1}
            aria-selected={index === activeIndex}
            style:transform="translateY({index * ROW_H}px)"
            onclick={() => selectIndex(index)}
            ondblclick={() => onactivate?.(row)}
          >
            {#each columns as col (col.key)}
              <div class="td" class:right={col.align === 'right'} role="gridcell">
                {@render cell(row, col)}
              </div>
            {/each}
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .table {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
    overflow: hidden;
  }
  .head,
  .tr {
    display: grid;
    grid-template-columns: var(--cols);
    column-gap: 10px;
    padding: 0 10px;
    align-items: center;
  }
  .head {
    height: 28px;
    flex: none;
    border-bottom: 1px solid var(--border);
    background: var(--bg-sunken);
    color: var(--fg-muted);
    font-size: var(--fs-small);
    font-weight: 600;
  }
  .th {
    white-space: nowrap;
    overflow: hidden;
  }
  .th button {
    all: unset;
    cursor: pointer;
  }
  .th.right {
    text-align: right;
  }
  .arrow {
    display: inline-block;
    width: 12px;
    font-size: 8px;
    text-align: center;
    color: var(--accent);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    position: relative;
    outline: none;
  }
  .body:focus-visible {
    box-shadow: inset 0 0 0 2px var(--focus);
  }
  .spacer {
    position: relative;
  }
  .tr {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 26px;
    cursor: default;
  }
  .tr:hover {
    background: var(--row-hover);
  }
  .tr.selected {
    background: var(--row-selected);
  }
  .body:focus .tr.selected {
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .td {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .td.right {
    text-align: right;
  }
  .empty {
    padding: 24px;
    color: var(--fg-faint);
    text-align: center;
  }
</style>
