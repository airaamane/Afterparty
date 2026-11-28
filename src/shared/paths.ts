// Path helpers that work on display paths in both processes without pulling
// in node:path (the renderer has no Node access).

export function joinPath(parent: string, name: string, sep: string): string {
  return parent.endsWith(sep) ? parent + name : parent + sep + name
}

/** Case-folding key: Windows and macOS file systems are case-insensitive. */
export function pathKey(p: string, platform: string): string {
  return platform === 'linux' ? p : p.toLowerCase()
}

/** True when `child` equals `parent` or lies below it. */
export function isSameOrUnder(child: string, parent: string, sep: string, platform: string): boolean {
  const c = pathKey(child, platform)
  const p = pathKey(parent, platform)
  if (c === p) return true
  const prefix = p.endsWith(sep) ? p : p + sep
  return c.startsWith(prefix)
}

export function baseName(p: string, sep: string): string {
  const trimmed = p.length > 1 && p.endsWith(sep) ? p.slice(0, -1) : p
  const i = trimmed.lastIndexOf(sep)
  return i >= 0 ? trimmed.slice(i + 1) || trimmed : trimmed
}

export function parentPath(p: string, sep: string): string | null {
  const trimmed = p.length > 1 && p.endsWith(sep) ? p.slice(0, -1) : p
  const i = trimmed.lastIndexOf(sep)
  if (i < 0) return null
  const head = trimmed.slice(0, i)
  // "C:" -> "C:\", "" -> "/"
  if (head === '' ) return sep
  if (/^[A-Za-z]:$/.test(head)) return head + sep
  return head
}
