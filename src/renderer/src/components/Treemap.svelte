<!--
  Treemap of one directory, three levels deep, drawn on a <canvas>.

  d3-hierarchy only computes rectangles; this component draws them. Canvas
  instead of SVG because a deep tree easily yields thousands of rectangles and
  re-layouts on every resize.

  Svelte patterns shown here:
  - `bind:clientWidth` / `bind:clientHeight` give reactive element size
    without a ResizeObserver of our own.
  - `$derived.by` computes the layout from props and size; it reruns only when
    those change.
  - `$effect` draws: it reads the layout, hover and selection, so Svelte
    re-runs it whenever any of them change. Side effects (canvas drawing,
    media-query listeners) belong in effects, never in derived values.
-->
<script lang="ts">
  import { hierarchy, treemap, treemapSquarify, type HierarchyRectangularNode } from 'd3-hierarchy'
  import type { ScanNode } from '@shared/types'
  import { bytes, formatPercent } from '../lib/fmt'

  interface Props {
    nodes: ScanNode[]
    rootId: number
    selectedId: number | null
    /** Double-click: open the folder under the pointer. */
    onnavigate: (id: number) => void
    /** Click (either button): select the item under the pointer. */
    onselect: (id: number) => void
  }

  let { nodes, rootId, selectedId, onnavigate, onselect }: Props = $props()

  const MAX_DEPTH = 3
  const HEADER = 16

  interface Datum {
    id: number
    depth: number
  }
  type Rect = HierarchyRectangularNode<Datum>

  let wrap: HTMLDivElement | undefined = $state()
  let canvas: HTMLCanvasElement | undefined = $state()
  let width = $state(0)
  let height = $state(0)
  let mouse = $state({ x: 0, y: 0 })
  let pointerInside = $state(false)
  let themeTick = $state(0)

  const layout = $derived.by((): Rect[] => {
    const root = nodes[rootId]
    if (!root || width < 10 || height < 10 || root.alloc <= 0) return []
    // Children far below one pixel are skipped; their area stays empty.
    const minAlloc = (root.alloc / (width * height)) * 4
    const h = hierarchy<Datum>({ id: rootId, depth: 0 }, (d) => {
      if (d.depth >= MAX_DEPTH) return undefined
      const n = nodes[d.id]!
      if (n.kind !== 'dir' || n.children.length === 0) return undefined
      const kids = n.children.filter((c) => nodes[c]!.alloc >= minAlloc).map((c) => ({ id: c, depth: d.depth + 1 }))
      return kids.length ? kids : undefined
    })
    // Directory sizes already equal the sum of their children, so every node
    // can carry its own alloc as value.
    h.each((n) => ((n as { value?: number }).value = nodes[n.data.id]!.alloc))
    h.sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    const total = root.alloc
    const laid = treemap<Datum>()
      .tile(treemapSquarify)
      .size([width, height])
      .paddingInner(1)
      .paddingOuter((n) => (n.depth === 0 ? 0 : 2))
      .paddingTop((n) => (n.depth === 0 ? 0 : (n.value ?? 0) / total > 0.004 ? HEADER : 2))
      .round(true)(h)
    return laid.descendants().slice(1)
  })

  // The tile under the pointer, from the current layout: when the layout
  // changes under a still pointer (opening a folder, a resize, a rescan),
  // the outline and tooltip follow the new tiles instead of the old ones.
  const hover = $derived(pointerInside ? hit(mouse.x, mouse.y) : null)

  /** Index of the top-level child each rect belongs to, for its hue. */
  function branch(r: Rect): number {
    let n: Rect = r
    while (n.parent && n.parent.depth > 0) n = n.parent
    return n.parent ? n.parent.children!.indexOf(n) : 0
  }

  type RGB = [number, number, number]
  function parse(c: string): RGB {
    const s = c.trim()
    if (s.startsWith('#')) {
      const v = parseInt(s.slice(1), 16)
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
    }
    const m = s.match(/[\d.]+/g)
    return m ? [Number(m[0]), Number(m[1]), Number(m[2])] : [128, 128, 128]
  }
  function mix(a: RGB, b: RGB, t: number): string {
    return `rgb(${a.map((x, i) => Math.round(x + (b[i]! - x) * t)).join(',')})`
  }

  // Redraw when the system theme flips.
  $effect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = () => themeTick++
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  })

  $effect(() => {
    void themeTick
    const rects = layout
    const hov = hover
    const sel = selectedId
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(width * dpr))
    canvas.height = Math.max(1, Math.round(height * dpr))
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    const css = getComputedStyle(canvas)
    const v = (name: string) => css.getPropertyValue(name)
    const hues = Array.from({ length: 8 }, (_, i) => parse(v(`--tm-${i}`)))
    const other = parse(v('--tm-other'))
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    const toward: RGB = dark ? [16, 18, 22] : [255, 255, 255]
    const label = v('--tm-label').trim()
    const stroke = v('--tm-stroke').trim()
    const accent = v('--accent').trim()
    const total = nodes[rootId]?.alloc ?? 1

    ctx.font = `11px ${v('--font')}`
    ctx.textBaseline = 'middle'
    for (const r of rects) {
      const w = r.x1 - r.x0
      const h = r.y1 - r.y0
      if (w < 1 || h < 1) continue
      const n = nodes[r.data.id]!
      const base = n.kind === 'other' ? other : hues[branch(r) % 8]!
      const depthTint = (r.depth - 1) * 0.16 + (n.kind === 'file' ? 0.22 : 0)
      ctx.fillStyle = mix(base, toward, Math.min(0.7, depthTint))
      ctx.fillRect(r.x0, r.y0, w, h)
      ctx.strokeStyle = stroke
      ctx.lineWidth = 1
      ctx.strokeRect(r.x0 + 0.5, r.y0 + 0.5, w - 1, h - 1)

      const isGroup = !!r.children
      const name = n.kind === 'other' ? `${n.files.toLocaleString()} smaller items` : n.name
      if (isGroup ? w > 46 && r.y0 + HEADER <= r.y1 : w > 54 && h > 20) {
        const text = `${name}  ${bytes(n.alloc)}`
        ctx.fillStyle = label
        ctx.save()
        ctx.beginPath()
        ctx.rect(r.x0 + 3, r.y0, w - 6, isGroup ? HEADER : h)
        ctx.clip()
        ctx.fillText(text, r.x0 + 5, r.y0 + (isGroup ? HEADER / 2 + 1 : Math.min(h / 2, 12)))
        if (!isGroup && h > 34 && w > 54) {
          ctx.globalAlpha = 0.75
          ctx.fillText(formatPercent(n.alloc, total), r.x0 + 5, r.y0 + 26)
        }
        ctx.restore()
      }
    }
    const outline = (r: Rect, color: string, lw: number) => {
      ctx.strokeStyle = color
      ctx.lineWidth = lw
      ctx.strokeRect(r.x0 + lw / 2, r.y0 + lw / 2, r.x1 - r.x0 - lw, r.y1 - r.y0 - lw)
    }
    if (sel !== null) {
      const s = rects.find((r) => r.data.id === sel)
      if (s) outline(s, accent, 2)
    }
    if (hov) outline(hov, label, 1.5)
  })

  function hit(x: number, y: number): Rect | null {
    // Descendants are breadth-first, so the last match is the deepest.
    for (let i = layout.length - 1; i >= 0; i--) {
      const r = layout[i]!
      if (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1) return r
    }
    return null
  }

  function local(e: MouseEvent): { x: number; y: number } {
    const b = canvas!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }

  function onmousemove(e: MouseEvent): void {
    mouse = local(e)
    pointerInside = true
  }

  // Click selects, double-click opens, as in the tables.
  function onclick(e: MouseEvent): void {
    const { x, y } = local(e)
    const r = hit(x, y)
    if (r) onselect(r.data.id)
  }

  function ondblclick(e: MouseEvent): void {
    const { x, y } = local(e)
    let r = hit(x, y)
    // A file or "smaller items" tile opens the folder it is drawn in.
    while (r && r.depth > 0 && nodes[r.data.id]!.kind !== 'dir') r = r.parent
    if (r && r.depth > 0) onnavigate(r.data.id)
  }

  function oncontextmenu(e: MouseEvent): void {
    e.preventDefault()
    const { x, y } = local(e)
    const r = hit(x, y)
    if (r) onselect(r.data.id)
  }

  const tip = $derived.by(() => {
    if (!hover) return null
    const n = nodes[hover.data.id]
    if (!n) return null
    const parts: string[] = []
    let p: Rect | null = hover
    while (p && p.depth > 0) {
      const pn = nodes[p.data.id]!
      parts.unshift(pn.kind === 'other' ? '(smaller items)' : pn.name)
      p = p.parent
    }
    return {
      path: parts.join(' / '),
      size: bytes(n.alloc),
      pct: formatPercent(n.alloc, nodes[rootId]?.alloc ?? 0),
      files: n.kind === 'file' ? null : n.files
    }
  })

  const tipStyle = $derived.by(() => {
    const left = Math.min(mouse.x + 14, Math.max(0, width - 280))
    const top = mouse.y + 18 > height - 60 ? mouse.y - 64 : mouse.y + 18
    return `left:${left}px;top:${top}px`
  })
</script>

<div class="treemap" bind:this={wrap} bind:clientWidth={width} bind:clientHeight={height}>
  <canvas
    bind:this={canvas}
    style:width="{width}px"
    style:height="{height}px"
    {onmousemove}
    onmouseleave={() => (pointerInside = false)}
    {onclick}
    {ondblclick}
    {oncontextmenu}
    aria-label="Treemap of the current folder. Use the list beside it for keyboard navigation."
  ></canvas>
  {#if tip}
    <div class="tip" style={tipStyle}>
      <div class="tip-path">{tip.path}</div>
      <div class="tip-size">
        <strong>{tip.size}</strong> · {tip.pct} of this folder{#if tip.files !== null} · {tip.files.toLocaleString()} files{/if}
      </div>
    </div>
  {/if}
  {#if layout.length === 0}
    <div class="empty">This folder is empty.</div>
  {/if}
</div>

<style>
  .treemap {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--bg-sunken);
  }
  canvas {
    display: block;
    cursor: pointer;
  }
  .tip {
    position: absolute;
    pointer-events: none;
    max-width: 280px;
    padding: 6px 8px;
    border-radius: var(--radius);
    background: var(--bg-elev);
    border: 1px solid var(--border-strong);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
    font-size: var(--fs-small);
  }
  .tip-path {
    word-break: break-all;
    color: var(--fg-muted);
    margin-bottom: 2px;
  }
  .empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--fg-faint);
  }
</style>
