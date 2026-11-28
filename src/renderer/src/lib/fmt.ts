// Formatting bound to the host platform (binary units on Windows like
// Explorer, decimal on macOS like Finder).

import { formatBytes } from '@shared/format'
import { scan } from './scan.svelte'

export { formatAge, formatCount, formatDate, formatDuration, formatPercent } from '@shared/format'

export function bytes(n: number): string {
  return formatBytes(n, scan.platform)
}
