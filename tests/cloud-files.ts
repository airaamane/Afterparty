// Creates genuine Windows cloud-file placeholders (the same kind OneDrive and
// iCloud for Windows create) with the Cloud Files API, under a temporary sync
// root that has no provider connected. Any attempt to read their data fails,
// and their attributes reveal whether anything hydrated them.

import koffi from 'koffi'
import { randomBytes } from 'node:crypto'

type Lib = ReturnType<typeof koffi.load>

let api: {
  CfRegisterSyncRoot: ReturnType<Lib['func']>
  CfUnregisterSyncRoot: ReturnType<Lib['func']>
  CfCreatePlaceholders: ReturnType<Lib['func']>
  CREG: ReturnType<typeof koffi.struct>
  CPOL: ReturnType<typeof koffi.struct>
} | null = null

function bind() {
  if (api) return api
  const cld = koffi.load('cldapi.dll')
  const GUID = koffi.struct({ Data1: 'uint32', Data2: 'uint16', Data3: 'uint16', Data4: koffi.array('uint8', 8) })
  const CREG = koffi.struct({
    StructSize: 'uint32',
    ProviderName: 'str16',
    ProviderVersion: 'str16',
    SyncRootIdentity: 'void *',
    SyncRootIdentityLength: 'uint32',
    FileIdentity: 'void *',
    FileIdentityLength: 'uint32',
    ProviderId: GUID
  })
  const CPOL = koffi.struct({
    StructSize: 'uint32',
    HydrationPrimary: 'uint16',
    HydrationModifier: 'uint16',
    PopulationPrimary: 'uint16',
    PopulationModifier: 'uint16',
    InSync: 'uint32',
    HardLink: 'uint32',
    PlaceholderManagement: 'uint32'
  })
  const BASIC = koffi.struct({
    CreationTime: 'int64',
    LastAccessTime: 'int64',
    LastWriteTime: 'int64',
    ChangeTime: 'int64',
    FileAttributes: 'uint32'
  })
  const CREATE = koffi.struct({
    RelativeFileName: 'str16',
    BasicInfo: BASIC,
    FileSize: 'int64',
    FileIdentity: 'void *',
    FileIdentityLength: 'uint32',
    Flags: 'uint32',
    Result: 'int32',
    CreateUsn: 'int64'
  })
  api = {
    CfRegisterSyncRoot: cld.func('__stdcall', 'CfRegisterSyncRoot', 'int32', ['str16', koffi.pointer(CREG), koffi.pointer(CPOL), 'uint32']),
    CfUnregisterSyncRoot: cld.func('__stdcall', 'CfUnregisterSyncRoot', 'int32', ['str16']),
    CfCreatePlaceholders: cld.func('__stdcall', 'CfCreatePlaceholders', 'int32', [
      'str16',
      koffi.inout(koffi.pointer(CREATE)),
      'uint32',
      'uint32',
      koffi.out(koffi.pointer('uint32'))
    ]),
    CREG,
    CPOL
  }
  return api
}

const hex = (n: number) => '0x' + (n >>> 0).toString(16)

export function registerSyncRoot(dir: string): void {
  const a = bind()
  const g = randomBytes(16)
  const identity = Buffer.from('afterparty-test')
  const hr = a.CfRegisterSyncRoot(
    dir,
    {
      StructSize: koffi.sizeof(a.CREG),
      ProviderName: 'AfterpartyTest',
      ProviderVersion: '1.0',
      SyncRootIdentity: identity,
      SyncRootIdentityLength: identity.length,
      FileIdentity: null,
      FileIdentityLength: 0,
      ProviderId: { Data1: g.readUInt32LE(0), Data2: g.readUInt16LE(4), Data3: g.readUInt16LE(6), Data4: Array.from(g.subarray(8)) }
    },
    {
      StructSize: koffi.sizeof(a.CPOL),
      HydrationPrimary: 2, // CF_HYDRATION_POLICY_FULL
      HydrationModifier: 0,
      PopulationPrimary: 3, // CF_POPULATION_POLICY_ALWAYS_FULL
      PopulationModifier: 0,
      InSync: 0,
      HardLink: 0,
      PlaceholderManagement: 0
    },
    0
  ) as number
  if (hr !== 0) throw new Error(`CfRegisterSyncRoot failed: ${hex(hr)}`)
}

export function unregisterSyncRoot(dir: string): void {
  bind().CfUnregisterSyncRoot(dir)
}

/** Creates a dehydrated placeholder that claims `size` bytes. */
export function createPlaceholder(dir: string, name: string, size: number): void {
  const a = bind()
  const identity = Buffer.from(name)
  const now = BigInt(Date.now()) * 10000n + 116444736000000000n
  const info = [
    {
      RelativeFileName: name,
      BasicInfo: { CreationTime: now, LastAccessTime: now, LastWriteTime: now, ChangeTime: now, FileAttributes: 0x80 },
      FileSize: BigInt(size),
      FileIdentity: identity,
      FileIdentityLength: identity.length,
      Flags: 2, // CF_PLACEHOLDER_CREATE_FLAG_MARK_IN_SYNC
      Result: 0,
      CreateUsn: 0n
    }
  ]
  const processed = [0]
  const hr = a.CfCreatePlaceholders(dir, info, 1, 0, processed) as number
  if (hr !== 0) throw new Error(`CfCreatePlaceholders failed: ${hex(hr)}`)
}
