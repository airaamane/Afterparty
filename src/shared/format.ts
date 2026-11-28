// Human-readable formatting helpers, shared by renderer and main (the confirm
// dialog in main shows sizes too).

/**
 * Windows Explorer shows binary sizes with "KB/MB/GB" labels, macOS Finder
 * shows decimal sizes. We follow the host so numbers match what users see in
 * the system UI.
 */
export function formatBytes(bytes: number, platform: string = 'win32'): string {
  const base = platform === 'darwin' ? 1000 : 1024
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  let i = 0
  let v = bytes
  while (v >= base && i < units.length - 1) {
    v /= base
    i++
  }
  const digits = i === 0 ? 0 : v >= 100 ? 0 : v >= 10 ? 1 : 2
  return `${v.toFixed(digits)} ${units[i]}`
}

export function formatCount(n: number): string {
  return n.toLocaleString('en-US')
}

export function formatPercent(part: number, whole: number): string {
  if (whole <= 0) return '–'
  const p = (part / whole) * 100
  if (p > 0 && p < 0.1) return '<0.1%'
  return `${p.toFixed(p >= 10 ? 0 : 1)}%`
}

export function formatDate(ms: number): string {
  if (!ms || ms <= 0) return '–'
  const d = new Date(ms)
  const pad = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatAge(ms: number, now: number = Date.now()): string {
  if (!ms || ms <= 0) return '–'
  const days = Math.floor((now - ms) / 86_400_000)
  if (days < 1) return 'today'
  if (days < 31) return `${days}d ago`
  if (days < 365) return `${Math.floor(days / 30)}mo ago`
  return `${(days / 365).toFixed(1)}y ago`
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)} s`
  const m = Math.floor(s / 60)
  return `${m}m ${Math.round(s - m * 60)}s`
}
