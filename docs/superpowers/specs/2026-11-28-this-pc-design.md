# "This PC" tab: design

## Intent

People who install Afterparty can see their PC's basic configuration: what
Windows reports, on one read-only page. Not a monitoring tool and not a
CPU-Z clone.

- **Goals:** CPU, GPU, RAM, OS version, plus whatever else Windows readily
  reports (motherboard, BIOS, disks, display). Minimal.
- **Non-goals:**
  - live readings (load, clocks, temperatures, voltages);
  - memory timings;
  - refresh while open;
  - export or copy.
- **Anti-goals:**
  - anything that needs admin rights or a driver;
  - slowing down app start;
  - wrong numbers (such as the 4 GB GPU memory cap below).

## Approaches

1. **PowerShell/CIM query from main (picked by the user).** Same pattern as
   the Apps tab. No new dependencies.
2. **Direct Win32 calls via koffi.** Faster, but per-stick RAM and board info
   mean parsing SMBIOS by hand. Too much code for the gain.
3. **`systeminformation` npm package.** Least code and cross-platform, but a
   new dependency that runs the same queries underneath.

## Design

- **Tab:** a new "This PC" tab after Apps. Read-only cards, one per group, as
  plain label/value rows. The details bar is hidden on this tab, as on Apps.
- **What it shows:**
  - **Windows:** edition, version and build, architecture.
  - **Computer:** maker and model; motherboard; BIOS version and date.
  - **CPU:** name, cores and threads, max clock, L2 and L3 cache.
  - **Memory:** total, then one row per stick: slot, size, speed, part number
    (maker when it is not "Unknown").
  - **GPU:** one row per physical adapter: name, memory, driver version and
    date. Virtual adapters such as Parsec are hidden (only `PCI\` devices are
    listed). Memory is read from the registry's
    `HardwareInformation.qwMemorySize`, because `Win32_VideoController.AdapterRAM`
    caps at 4 GB.
  - **Display:** current resolution and refresh rate.
  - **Disks:** model, SSD/HDD, bus (NVMe/SATA/USB), size.
- **Data:**
  - **Where:** `src/main/system-info.ts` runs one PowerShell script that
    returns JSON. It goes through a new IPC call, `getSystemInfo`.
  - **When:** the first time the tab opens. The tab shows "Reading your PC's
    configuration…" (about 2–4 s); the result is kept in memory for the
    session.
  - **On failure:** a short error line shows, and the app is otherwise
    unaffected. Missing fields are left out, not shown as blank or
    "Unknown".
- **Mac/Linux builds:** the tab shows only what Node's `os` module reports:
  CPU model, core count, total RAM, OS name and version.
- **Tests:** a unit test for turning raw query output into what the tab shows:
  - the GPU memory choice;
  - hiding virtual adapters;
  - dropping "Unknown" makers.

## Left to the builder

Card layout and styling (follow the existing theme tokens and table look),
and the exact PowerShell script.
