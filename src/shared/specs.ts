// The short, shareable summary of "This PC": what "Copy specs" puts on the
// clipboard and what "Save as image" draws. It leaves out what only matters
// for troubleshooting (BIOS, driver versions, RAM part numbers, cache sizes).
// Nothing here identifies the person: SystemInfo has no computer name, user
// name or serial numbers, and the junk total is a number without a path.

import type { SystemInfo } from '@shared/types'

export interface SpecLine {
  label: string
  value: string
}

export const SHARE_FOOTER = 'Afterparty · github.com/airaamane/Afterparty'

/** Model strings board makers leave in when a PC is self-built. */
const PLACEHOLDER = /system product name|to be filled|default string|not applicable|^system$|^none$|o\.e\.m/i
/** "Micro-Star International Co., Ltd." -> "Micro-Star International". */
const stripCompany = (s: string) => s.replace(/[,\s]+(inc\.?|ltd\.?|co\.?,?\s*ltd\.?|corporation|corp\.?|gmbh|llc)$/i, '').trim()

function osLine(os: SystemInfo['os']): string {
  const name = os.name.replace(/^Microsoft\s+/, '')
  const build = os.version?.match(/^10\.0\.(\d+)/)?.[1]
  const extra = [build ? `build ${build}` : os.version, os.arch].filter(Boolean).join(', ')
  return extra ? `${name} (${extra})` : name
}

/** A laptop or prebuilt names itself; a self-built PC is best described by its motherboard. */
function computerLine(c: SystemInfo['computer']): SpecLine | null {
  if (!c) return null
  const model = c.model && !PLACEHOLDER.test(c.model) ? c.model : undefined
  if (c.board && (!model || c.board.includes(model))) return { label: 'Motherboard', value: c.board }
  if (model) return { label: 'Computer', value: [c.maker && stripCompany(c.maker), model].filter(Boolean).join(' ') }
  return null
}

function memoryLine(m: SystemInfo['memory'], bytes: (n: number) => string): string {
  const head = [bytes(m.total), m.type].filter(Boolean).join(' ')
  if (!m.sticks.length) return head
  const sizes = m.sticks.map((s) => s.size)
  const layout = sizes.every((s) => s === sizes[0]) ? `${sizes.length} × ${bytes(sizes[0]!)}` : sizes.map(bytes).join(' + ')
  const speeds = m.sticks.map((s) => s.mts).filter((x): x is number => !!x)
  const speed = speeds.length ? `${Math.min(...speeds)} MT/s` : ''
  return `${head} (${[layout, speed].filter(Boolean).join(', ')})`
}

export function specLines(s: SystemInfo, formatBytes: (n: number) => string): SpecLine[] {
  // "64 GB" rather than "64.0 GB": round sizes read better in a post.
  const bytes = (n: number) => formatBytes(n).replace(/\.0+ /, ' ')
  const out: SpecLine[] = [{ label: 'OS', value: osLine(s.os) }]
  const pc = computerLine(s.computer)
  if (pc) out.push(pc)
  for (const cpu of s.cpus) {
    const cores = [cpu.cores && `${cpu.cores} cores`, cpu.threads && `${cpu.threads} threads`].filter(Boolean).join(' / ')
    out.push({ label: 'CPU', value: [cpu.name, cores].filter(Boolean).join(', ') })
  }
  out.push({ label: 'RAM', value: memoryLine(s.memory, bytes) })
  for (const g of s.gpus) out.push({ label: 'GPU', value: [g.name, g.memory && bytes(g.memory)].filter(Boolean).join(', ') })
  if (s.displays.length) {
    const list = s.displays.map((d) => `${d.width} × ${d.height}${d.hz ? ` @ ${d.hz} Hz` : ''}`)
    out.push({ label: s.displays.length > 1 ? 'Displays' : 'Display', value: list.join(' + ') })
  }
  if (s.disks.length) {
    const list = s.disks.map((d) => `${d.model} (${bytes(d.size)})`)
    out.push({ label: s.disks.length > 1 ? 'Disks' : 'Disk', value: list.join(' + ') })
  }
  return out
}

/** Plain text for "Copy specs": pastes cleanly into chats, forums and issues. */
export function specsText(lines: SpecLine[], junk: string | null): string {
  const body = lines.map((l) => `${l.label}: ${l.value}`)
  if (junk) body.push('', `Reclaimable dev junk: ${junk} 🧹`)
  return [...body, '', `— ${SHARE_FOOTER}`].join('\n')
}
