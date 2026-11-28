// InstallDate values from the Windows Uninstall registry keys.

import { describe, expect, it } from 'vitest'
import { parseInstallDate } from '../src/main/install-date'

describe('parseInstallDate', () => {
  it('formats YYYYMMDD and dashed or slashed dates', () => {
    expect(parseInstallDate('20240131')).toBe('2024-01-31')
    expect(parseInstallDate('2024-01-31')).toBe('2024-01-31')
    expect(parseInstallDate('2024/01/31')).toBe('2024-01-31')
    expect(parseInstallDate(' 20240229 ')).toBe('2024-02-29')
  })

  it('rejects impossible dates instead of showing them', () => {
    // Discord (Squirrel) has written the minutes where the month belongs.
    expect(parseInstallDate('20251528')).toBeNull()
    expect(parseInstallDate('2025-15-28')).toBeNull()
    expect(parseInstallDate('20230229')).toBeNull()
    expect(parseInstallDate('20240431')).toBeNull()
    expect(parseInstallDate('20240100')).toBeNull()
  })

  it('reads Unix timestamps in seconds (Riot Vanguard)', () => {
    const expected = new Date(1753735731 * 1000)
    const pad = (n: number) => String(n).padStart(2, '0')
    expect(parseInstallDate('1753735731')).toBe(`${expected.getFullYear()}-${pad(expected.getMonth() + 1)}-${pad(expected.getDate())}`)
    // Out of range: before 2000 or after 2100.
    expect(parseInstallDate('123456789')).toBeNull()
    expect(parseInstallDate('9999999999')).toBeNull()
  })

  it('returns null for anything else', () => {
    expect(parseInstallDate(null)).toBeNull()
    expect(parseInstallDate('')).toBeNull()
    expect(parseInstallDate('yesterday')).toBeNull()
    expect(parseInstallDate('5/1/2023')).toBeNull()
  })
})
