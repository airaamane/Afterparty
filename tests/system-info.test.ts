// Turning the raw PowerShell/CIM output into what the "This PC" tab shows.

import { describe, expect, it } from 'vitest'
import { normalizeWindows } from '../src/main/system-info'

const GiB = 1024 ** 3

/** Raw output shaped like this machine's (see the spec's probe). */
function raw(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    os: { Caption: 'Microsoft Windows 11 Pro', Version: '10.0.26300', OSArchitecture: '64-bit' },
    cs: { Manufacturer: 'Micro-Star International Co., Ltd.', Model: 'MS-7E62', TotalPhysicalMemory: 67705950208 },
    board: { Manufacturer: 'Micro-Star International Co., Ltd.', Product: 'MAG B850 TOMAHAWK MAX WIFI (MS-7E62)' },
    bios: { SMBIOSBIOSVersion: '2.A20', ReleaseDate: '2025-03-12' },
    cpu: [
      {
        Name: 'AMD Ryzen 9 7900X 12-Core Processor   ',
        NumberOfCores: 12,
        NumberOfLogicalProcessors: 24,
        MaxClockSpeed: 4701,
        L2CacheSize: 12288,
        L3CacheSize: 65536
      }
    ],
    mem: [
      { DeviceLocator: 'DIMMA2', Capacity: 32 * GiB, ConfiguredClockSpeed: 6000, Speed: 6000, Manufacturer: 'Unknown', PartNumber: 'CMH64GX5M2B6000Z40  ', SMBIOSMemoryType: 34 },
      { DeviceLocator: 'DIMMB2', Capacity: 32 * GiB, ConfiguredClockSpeed: 6000, Speed: 6000, Manufacturer: 'Unknown', PartNumber: 'CMH64GX5M2B6000Z40', SMBIOSMemoryType: 34 }
    ],
    gpu: [
      { Name: 'Parsec Virtual Display Adapter', PNPDeviceID: 'ROOT\\DISPLAY\\0000', AdapterRAM: null, DriverVersion: '0.45.0.0', DriverDate: '2024-01-25' },
      { Name: 'NVIDIA GeForce RTX 5070 Ti', PNPDeviceID: 'PCI\\VEN_10DE&DEV_2C05\\4&1', AdapterRAM: 4293918720, DriverVersion: '32.0.16.1088', DriverDate: '2026-07-22' },
      { Name: 'AMD Radeon(TM) Graphics', PNPDeviceID: 'PCI\\VEN_1002&DEV_13C0\\3&2', AdapterRAM: 536870912, DriverVersion: '32.0.21030.2001', DriverDate: '2025-09-25' }
    ],
    vram: [
      { DriverDesc: 'NVIDIA GeForce RTX 5070 Ti', Memory: 17094934528 },
      { DriverDesc: 'AMD Radeon(TM) Graphics', Memory: 536870912 },
      { DriverDesc: 'Parsec Virtual Display Adapter', Memory: null }
    ],
    disk: [{ FriendlyName: 'Samsung SSD 990 EVO Plus 2TB', MediaType: 4, BusType: 17, Size: 2000398934016 }],
    ...over
  }
}

describe('normalizeWindows', () => {
  it('reads the basic configuration', () => {
    const s = normalizeWindows(raw(), 0)
    expect(s.os).toEqual({ name: 'Microsoft Windows 11 Pro', version: '10.0.26300', arch: '64-bit' })
    expect(s.computer).toEqual({
      maker: 'Micro-Star International Co., Ltd.',
      model: 'MS-7E62',
      board: 'MAG B850 TOMAHAWK MAX WIFI (MS-7E62)',
      bios: '2.A20',
      biosDate: '2025-03-12'
    })
    expect(s.cpus).toEqual([{ name: 'AMD Ryzen 9 7900X 12-Core Processor', cores: 12, threads: 24, maxMHz: 4701, l2KB: 12288, l3KB: 65536 }])
    expect(s.memory.sticks[0]).toEqual({ slot: 'DIMMA2', size: 32 * GiB, mts: 6000, part: 'CMH64GX5M2B6000Z40' })
    expect(s.disks).toEqual([{ model: 'Samsung SSD 990 EVO Plus 2TB', media: 'SSD', bus: 'NVMe', size: 2000398934016 }])
    expect(s.note).toBeUndefined()
  })

  it('uses registry GPU memory over the capped AdapterRAM', () => {
    const nv = normalizeWindows(raw(), 0).gpus.find((g) => g.name.includes('5070'))!
    expect(nv.memory).toBe(17094934528)
    expect(nv.driver).toBe('32.0.16.1088')
    expect(nv.driverDate).toBe('2026-07-22')
  })

  it('falls back to AdapterRAM when the registry has no size', () => {
    const s = normalizeWindows(raw({ vram: [] }), 0)
    expect(s.gpus.find((g) => g.name.includes('Radeon'))!.memory).toBe(536870912)
  })

  it('hides adapters that are not PCI devices', () => {
    const names = normalizeWindows(raw(), 0).gpus.map((g) => g.name)
    expect(names).toEqual(['NVIDIA GeForce RTX 5070 Ti', 'AMD Radeon(TM) Graphics'])
  })

  it('accepts a single object where a list is expected', () => {
    const one = raw()
    const first = (k: string, i = 0) => (one[k] as unknown[])[i]
    const s = normalizeWindows({ ...one, mem: first('mem'), cpu: first('cpu'), gpu: first('gpu', 1), disk: first('disk'), vram: first('vram') }, 0)
    expect(s.memory.sticks).toHaveLength(1)
    expect(s.cpus).toHaveLength(1)
    expect(s.gpus).toEqual([{ name: 'NVIDIA GeForce RTX 5070 Ti', memory: 17094934528, driver: '32.0.16.1088', driverDate: '2026-07-22' }])
    expect(s.disks).toHaveLength(1)
  })

  it('drops placeholder and Unknown text', () => {
    const s = normalizeWindows(
      raw({
        cs: { Manufacturer: 'System manufacturer', Model: 'System Product Name' },
        board: { Manufacturer: 'ASUS', Product: 'Default string' },
        bios: { SMBIOSBIOSVersion: 'To Be Filled By O.E.M.' }
      }),
      0
    )
    expect(s.memory.sticks[0]!.maker).toBeUndefined()
    expect(s.computer).toBeUndefined()
  })

  it('maps disk media and bus codes, and passes names through', () => {
    const s = normalizeWindows(
      raw({
        disk: [
          { FriendlyName: 'Old disk', MediaType: 3, BusType: 11, Size: 1e12 },
          { FriendlyName: 'Stick', MediaType: 0, BusType: 7, Size: 6.4e10 },
          { FriendlyName: 'Named', MediaType: 'SSD', BusType: 'NVMe', Size: 5e11 }
        ]
      }),
      0
    )
    expect(s.disks.map((d) => [d.media, d.bus])).toEqual([
      ['HDD', 'SATA'],
      [undefined, 'USB'],
      ['SSD', 'NVMe']
    ])
  })

  it('totals memory from the sticks, else the computer total, else the fallback', () => {
    expect(normalizeWindows(raw(), 0).memory.total).toBe(64 * GiB)
    expect(normalizeWindows(raw({ mem: [] }), 0).memory.total).toBe(67705950208)
    expect(normalizeWindows(raw({ mem: [], cs: {} }), 123).memory.total).toBe(123)
  })

  it('names DDR generations', () => {
    expect(normalizeWindows(raw(), 0).memory.type).toBe('DDR5')
    const ddr4 = raw({ mem: [{ DeviceLocator: 'A1', Capacity: 8 * GiB, SMBIOSMemoryType: 26 }] })
    expect(normalizeWindows(ddr4, 0).memory.type).toBe('DDR4')
    const unknown = raw({ mem: [{ DeviceLocator: 'A1', Capacity: 8 * GiB, SMBIOSMemoryType: 0 }] })
    expect(normalizeWindows(unknown, 0).memory.type).toBeUndefined()
  })

  it('copes with an empty or broken result', () => {
    const s = normalizeWindows({}, 42)
    expect(s.cpus).toEqual([])
    expect(s.gpus).toEqual([])
    expect(s.disks).toEqual([])
    expect(s.memory).toEqual({ total: 42, sticks: [] })
    expect(s.os.name).toBe('Windows')
    expect(s.computer).toBeUndefined()
    expect(normalizeWindows(null, 1).memory.total).toBe(1)
  })
})
