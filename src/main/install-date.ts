// The Uninstall registry key's InstallDate is free text written by each
// installer. The documented form is YYYYMMDD, but some installers write a
// Unix timestamp (Riot Vanguard) or a malformed date (Discord's Squirrel
// installer has written "20251528", with minutes where the month belongs).

const pad = (n: number) => String(n).padStart(2, '0')

function ymd(y: number, m: number, d: number): string | null {
  // Round-trip through Date to reject month 15, 31 April and the like.
  const t = new Date(Date.UTC(y, m - 1, d))
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null
  return `${y}-${pad(m)}-${pad(d)}`
}

/** "YYYY-MM-DD", or null when the value is not a date. */
export function parseInstallDate(raw: string | null): string | null {
  const s = raw?.trim()
  if (!s) return null
  // YYYYMMDD, YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD
  const m = /^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})$/.exec(s)
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]))
  // Unix time in seconds, 2000-01-01 .. 2100-01-01. Shown in local time.
  if (/^\d{9,10}$/.test(s)) {
    const sec = Number(s)
    if (sec < 946_684_800 || sec >= 4_102_444_800) return null
    const t = new Date(sec * 1000)
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`
  }
  return null
}
