<!--
  "This PC": the basic configuration the OS reports, read-only. Main reads it
  once per session (src/main/system-info.ts); monitors are re-read each time.
-->
<script module lang="ts">
  import type { SystemInfo } from '@shared/types'

  // Kept across tab switches so returning to the tab shows it at once.
  let cached: SystemInfo | null = null
</script>

<script lang="ts">
  import { bytes } from '../lib/fmt'

  let info = $state<SystemInfo | null>(cached)
  let error = $state<string | null>(null)

  $effect(() => {
    let live = true
    window.afterparty
      .getSystemInfo()
      .then((s) => {
        cached = s
        if (live) info = s
      })
      .catch((e: Error) => {
        if (live) error = e.message
      })
    return () => {
      live = false
    }
  })

  const ghz = (mhz: number) => `${(mhz / 1000).toFixed(2)} GHz`
  /** Joins the parts that have a value; `x && 'text'` parts drop out when x is 0 or missing. */
  const join = (...parts: (string | number | false | undefined | null)[]) => parts.filter(Boolean).join(' · ')

  interface Row {
    label: string
    value: string
  }
  interface Card {
    title: string
    aside?: string
    rows: Row[]
  }

  const cards = $derived.by((): Card[] => {
    const s = info
    if (!s) return []
    const out: Card[] = []
    const row = (label: string, value: string | undefined): Row[] => (value ? [{ label, value }] : [])

    out.push({ title: 'Windows', rows: [...row('Edition', s.os.name), ...row('Version', join(s.os.version, s.os.arch))] })
    if (s.os.name !== 'Windows' && !s.os.name.startsWith('Microsoft')) out[0]!.title = 'Operating system'

    const c = s.computer
    if (c) {
      out.push({
        title: 'Computer',
        rows: [
          ...row('Maker', c.maker),
          ...row('Model', c.model),
          ...row('Motherboard', c.board),
          ...row('BIOS', c.bios || c.biosDate ? join(c.bios, c.biosDate) : undefined)
        ]
      })
    }

    for (const cpu of s.cpus) {
      out.push({
        title: 'CPU',
        rows: [
          { label: 'Model', value: cpu.name },
          ...row('Cores', cpu.cores || cpu.threads ? join(cpu.cores && `${cpu.cores} cores`, cpu.threads && `${cpu.threads} threads`) : undefined),
          ...row('Clock', cpu.maxMHz ? `${ghz(cpu.maxMHz)} max` : undefined),
          ...row('Cache', cpu.l2KB || cpu.l3KB ? join(cpu.l2KB && `L2 ${bytes(cpu.l2KB * 1024)}`, cpu.l3KB && `L3 ${bytes(cpu.l3KB * 1024)}`) : undefined)
        ]
      })
    }

    out.push({
      title: 'Memory',
      aside: join(bytes(s.memory.total), s.memory.type),
      rows: s.memory.sticks.length
        ? s.memory.sticks.map((m, i) => ({
            label: m.slot ?? `Module ${i + 1}`,
            value: join(bytes(m.size), m.mts && `${m.mts} MT/s`, m.maker, m.part)
          }))
        : [{ label: 'Installed', value: bytes(s.memory.total) }]
    })

    if (s.gpus.length) {
      out.push({
        title: s.gpus.length > 1 ? 'GPUs' : 'GPU',
        rows: s.gpus.map((g) => ({
          label: g.name,
          value: join(g.memory && bytes(g.memory), g.driver && `driver ${g.driver}`, g.driverDate)
        }))
      })
    }

    if (s.displays.length) {
      out.push({
        title: s.displays.length > 1 ? 'Displays' : 'Display',
        rows: s.displays.map((d, i) => ({
          label: d.primary ? 'Primary' : `Display ${i + 1}`,
          value: join(`${d.width} × ${d.height}`, d.hz && `${d.hz} Hz`, d.scale && d.scale !== 1 && `${Math.round(d.scale * 100)}% scaling`)
        }))
      })
    }

    if (s.disks.length) {
      out.push({
        title: s.disks.length > 1 ? 'Disks' : 'Disk',
        rows: s.disks.map((d) => ({ label: d.model, value: join(d.media, d.bus, bytes(d.size)) }))
      })
    }
    return out.filter((c) => c.rows.length > 0)
  })
</script>

<div class="view">
  {#if error}
    <p class="muted">Could not read this PC's configuration: {error}</p>
  {:else if !info}
    <p class="muted">Reading your PC's configuration…</p>
  {:else}
    {#if info.note}<p class="muted note">{info.note}</p>{/if}
    <div class="cards">
      {#each cards as card, i (i)}
        <section class="card">
          <h2>
            {card.title}
            {#if card.aside}<span class="aside">{card.aside}</span>{/if}
          </h2>
          <dl>
            {#each card.rows as r, j (j)}
              <dt title={r.label}>{r.label}</dt>
              <!-- Lines wrap between parts only, never inside a date or version. -->
              <dd>
                {#each r.value.split(' · ') as part, k (k)}{#if k}{' · '}{/if}<span class="part">{part}</span>{/each}
              </dd>
            {/each}
          </dl>
        </section>
      {/each}
    </div>
  {/if}
</div>

<style>
  .view {
    height: 100%;
    min-height: 0;
    overflow: auto;
  }
  .note {
    margin: 0 0 8px;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
    gap: 12px;
    align-items: start;
  }
  .card {
    padding: 10px 12px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
  }
  h2 {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 0 8px;
    font-size: var(--fs);
    font-weight: 600;
  }
  .aside {
    color: var(--fg-muted);
    font-weight: 400;
  }
  dl {
    display: grid;
    grid-template-columns: minmax(80px, max-content) minmax(0, 1fr);
    gap: 4px 14px;
    margin: 0;
  }
  dt {
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--fg-muted);
  }
  dd {
    margin: 0;
    overflow-wrap: break-word;
  }
  .part {
    white-space: nowrap;
  }
</style>
