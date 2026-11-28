// Validation of renderer-supplied paths for the reveal, rescan and trash
// handlers (src/main/ipc-validate.ts). Pure string logic, so both Windows and
// POSIX rules are tested on any OS.

import { describe, expect, it } from 'vitest'
import type { ScanResult } from '@shared/types'
import { cleanPath, trashRefusal, validateRescan, validateReveal } from '../src/main/ipc-validate'

function fakeResult(root: string, platform: 'win32' | 'linux'): ScanResult {
  return { root, platform, sep: platform === 'win32' ? '\\' : '/' } as unknown as ScanResult
}

const win = fakeResult('C:\\Users\\me', 'win32')
const nix = fakeResult('/home/me', 'linux')

describe('cleanPath', () => {
  it('accepts absolute, normalised paths', () => {
    expect(cleanPath('C:\\Users\\me\\Documents', 'win32')).toBe('C:\\Users\\me\\Documents')
    expect(cleanPath('C:\\', 'win32')).toBe('C:\\')
    expect(cleanPath('/home/me/docs', 'linux')).toBe('/home/me/docs')
  })
  it('rejects ".." and "." segments, relative paths and odd forms', () => {
    for (const bad of [
      'C:\\Users\\me\\..\\..\\Windows\\System32',
      'C:\\Users\\me\\.\\x',
      'Users\\me',
      'C:\\Users\\me\\',
      'C:/Users/me',
      'C:\\Users\\\\me'
    ]) {
      expect(() => cleanPath(bad, 'win32'), bad).toThrow()
    }
    for (const bad of ['/home/me/../../etc', 'home/me', '/home/me/', '/home//me']) {
      expect(() => cleanPath(bad, 'linux'), bad).toThrow()
    }
    expect(() => cleanPath(42, 'linux')).toThrow()
    expect(() => cleanPath('', 'linux')).toThrow()
    expect(() => cleanPath('/home/me\0/x', 'linux')).toThrow()
  })
})

describe('rescan handler validation', () => {
  it('allows folders inside the current result', () => {
    expect(validateRescan('C:\\Users\\me\\Documents', win)).toBe('C:\\Users\\me\\Documents')
    expect(validateRescan('/home/me/docs', nix)).toBe('/home/me/docs')
  })
  it('refuses ".." escapes, outside paths and missing results', () => {
    expect(() => validateRescan('C:\\Users\\me\\..\\..\\Windows\\System32', win)).toThrow()
    expect(() => validateRescan('C:\\Windows', win)).toThrow()
    expect(() => validateRescan('/home/me/../../etc', nix)).toThrow()
    expect(() => validateRescan('C:\\Users\\me\\Documents', null)).toThrow()
  })
})

describe('reveal handler validation', () => {
  const apps = ['C:\\Program Files\\App']
  it('allows scan items and app folders', () => {
    expect(validateReveal('C:\\Users\\me\\a.txt', win, apps, 'win32')).toBe('C:\\Users\\me\\a.txt')
    expect(validateReveal('C:\\Program Files\\App\\app.exe', win, apps, 'win32')).toBe('C:\\Program Files\\App\\app.exe')
  })
  it('refuses ".." escapes and unknown locations', () => {
    expect(() => validateReveal('C:\\Users\\me\\..\\..\\Windows\\System32', win, apps, 'win32')).toThrow()
    expect(() => validateReveal('C:\\Program Files\\App\\..\\Other\\x.exe', win, apps, 'win32')).toThrow()
    expect(() => validateReveal('C:\\Windows\\System32', win, apps, 'win32')).toThrow()
    expect(() => validateReveal('/etc/passwd', nix, [], 'linux')).toThrow()
  })
})

describe('trash handler validation', () => {
  it('allows items inside the scanned folder', () => {
    expect(trashRefusal('C:\\Users\\me\\proj\\node_modules', win, 'C:\\Users\\me')).toBeNull()
    expect(trashRefusal('/home/me/proj/dist', nix, '/home/me')).toBeNull()
  })
  it('refuses ".." escapes, the root, home and anything containing them', () => {
    expect(trashRefusal('C:\\Users\\me\\..\\..\\Windows\\System32', win, 'C:\\Users\\me')).toMatch(/normalised/)
    expect(trashRefusal('C:\\Windows', win, 'C:\\Users\\me')).toMatch(/inside the scanned folder/)
    expect(trashRefusal('C:\\Users\\me', win, 'C:\\Users\\me')).toMatch(/Refusing/)
    expect(trashRefusal('C:\\Users\\me\\Documents', fakeResult('C:\\Users', 'win32'), 'C:\\Users\\me\\Documents')).toMatch(/Refusing/)
    expect(trashRefusal('/home/me/../../etc', nix, '/home/me')).toMatch(/normalised/)
  })
})
