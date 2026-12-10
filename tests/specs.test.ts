// The "Copy specs" / "Save as image" summary of the This PC tab.

import { describe, expect, it } from 'vitest'
import type { SystemInfo } from '@shared/types'
import { formatBytes } from '@shared/format'
import { specLines, specsText } from '@shared/specs'

const GiB = 1024 ** 3
const bytes = (n: number) => formatBytes(n, 'win32')

function info(over: Partial<SystemInfo> = {}): SystemInfo {
  return {
    os: { name: 'Microsoft Windows 11 Pro', version: '10.0.26300', arch: '64-bit' },
    computer: { maker: 'Micro-Star International Co., Ltd.', model: 'MS-7E62', board: 'MAG B850 TOMAHAWK MAX WIFI (MS-7E62)', bios: '2.A20', biosDate: '2025-03-12' },
    cpus: [{ name: 'AMD Ryzen 9 7900X 12-Core Processor', cores: 12, threads: 24, maxMHz: 4701, l2KB: 12288, l3KB: 65536 }],
    memory: {
      total: 64 * GiB,
      type: 'DDR5',
      sticks: [
        { slot: 'DIMMA2', size: 32 * GiB, mts: 6000, maker: 'Unknown', part: 'CMH64GX5M2B6000Z40' },
        { slot: 'DIMMB2', size: 32 * GiB, mts: 6000, maker: 'Unknown', part: 'CMH64GX5M2B6000Z40' }
      ]
    },
    gpus: [{ name: 'NVIDIA GeForce RTX 5070 Ti', memory: 16 * GiB, driver: '32.0.16.1088', driverDate: '2026-07-22' }],
    displays: [
      { width: 2560, height: 1440, hz: 165, scale: 1, primary: true },
      { width: 1920, height: 1080, hz: 60, scale: 1.25 }
    ],
    disks: [{ model: 'Samsung SSD 990 EVO Plus 2TB', media: 'SSD', bus: 'NVMe', size: 2000398934016 }],
    ...over
  }
}

describe('specLines', () => {
  it('summarises the PC in one line per part', () => {
    expect(specLines(info(), bytes)).toEqual([
      { label: 'OS', value: 'Windows 11 Pro (build 26300, 64-bit)' },
      { label: 'Motherboard', value: 'MAG B850 TOMAHAWK MAX WIFI (MS-7E62)' },
      { label: 'CPU', value: 'AMD Ryzen 9 7900X 12-Core Processor, 12 cores / 24 threads' },
      { label: 'RAM', value: '64 GB DDR5 (2 × 32 GB, 6000 MT/s)' },
      { label: 'GPU', value: 'NVIDIA GeForce RTX 5070 Ti, 16 GB' },
      { label: 'Displays', value: '2560 × 1440 @ 165 Hz + 1920 × 1080 @ 60 Hz' },
      { label: 'Disk', value: 'Samsung SSD 990 EVO Plus 2TB (1.82 TB)' }
    ])
  })

  it('names a laptop or prebuilt by its model, without the company suffix', () => {
    const lines = specLines(info({ computer: { maker: 'Dell Inc.', model: 'XPS 15 9530', board: '0RJ1X4' } }), bytes)
    expect(lines[1]).toEqual({ label: 'Computer', value: 'Dell XPS 15 9530' })
  })

  it('falls back to the motherboard when the model is a placeholder', () => {
    const lines = specLines(info({ computer: { maker: 'ASUS', model: 'System Product Name', board: 'ROG STRIX B650E-F' } }), bytes)
    expect(lines[1]).toEqual({ label: 'Motherboard', value: 'ROG STRIX B650E-F' })
  })

  it('lists mixed RAM sticks by size', () => {
    const memory = { total: 24 * GiB, sticks: [{ size: 16 * GiB }, { size: 8 * GiB }] }
    expect(specLines(info({ memory }), bytes).find((l) => l.label === 'RAM')!.value).toBe('24 GB (16 GB + 8 GB)')
  })

  it('leaves out troubleshooting detail', () => {
    const text = specsText(specLines(info(), bytes), null)
    for (const detail of ['2.A20', '2025-03-12', '32.0.16.1088', '2026-07-22', 'CMH64GX5M2B6000Z40', 'DIMMA2', 'L3']) expect(text).not.toContain(detail)
  })
})

describe('specsText', () => {
  it('adds the junk brag and the footer', () => {
    const text = specsText([{ label: 'CPU', value: 'X' }], '60.4 GB')
    expect(text).toBe('CPU: X\n\nReclaimable dev junk: 60.4 GB 🧹\n\n— Afterparty · github.com/airaamane/Afterparty')
  })

  it('has no junk line without a scan', () => {
    expect(specsText([{ label: 'CPU', value: 'X' }], null)).toBe('CPU: X\n\n— Afterparty · github.com/airaamane/Afterparty')
  })
})
