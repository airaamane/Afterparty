<#
.SYNOPSIS
  Compares a Afterparty scan of a folder with what Windows itself reports.

.DESCRIPTION
  * Logical size: the sum of FileInfo.Length, i.e. what PowerShell's
    Get-ChildItem / "Size" in Explorer report.
  * Size on disk: the sum of the Windows Shell property System.FileAllocationSize
    per file, which is the value Explorer shows as "Size on disk".
  Both walk the tree like Afterparty does: junctions and symlinks are not
  followed, cloud placeholders are not opened. Windows tools count every
  hardlink separately, so Afterparty's deduplicated hardlink bytes are added back
  before comparing.

.EXAMPLE
  npm run build
  npm run verify:accuracy -- -Path "C:\Users\me\Desktop"
#>
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [double]$TolerancePercent = 1.0
)

$ErrorActionPreference = 'Stop'
$Path = (Resolve-Path -LiteralPath $Path).ProviderPath.TrimEnd('\')
$repo = Split-Path -Parent $PSScriptRoot
$json = Join-Path ([IO.Path]::GetTempPath()) ("afterparty-verify-{0}.json" -f [guid]::NewGuid())

Write-Host "Afterparty scan of $Path ..."
$summary = node (Join-Path $repo 'scripts\scan-cli.mjs') $Path --quiet --json $json | Out-String | ConvertFrom-Json
Remove-Item $json -ErrorAction SilentlyContinue

Write-Host "Windows Shell / .NET walk of $Path ..."
$shell = New-Object -ComObject Shell.Application
$logical = [int64]0
$onDisk = [int64]0
$files = 0
$unreadable = 0
$stack = New-Object System.Collections.Generic.Stack[string]
$stack.Push($Path)
while ($stack.Count -gt 0) {
  $dir = $stack.Pop()
  try {
    $entries = [System.IO.DirectoryInfo]::new($dir).GetFileSystemInfos()
  } catch {
    $unreadable++
    continue
  }
  $ns = $null
  foreach ($e in $entries) {
    $isReparse = ($e.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0
    if ($e -is [System.IO.DirectoryInfo]) {
      # Junctions / symlinks have a LinkType; cloud-file folders do not.
      if ($isReparse -and $e.LinkType) { continue }
      $stack.Push($e.FullName)
      continue
    }
    if ($isReparse -and $e.LinkType -eq 'SymbolicLink') { continue }
    $files++
    $logical += $e.Length
    if (-not $ns) { $ns = $shell.Namespace($dir) }
    $item = $ns.ParseName($e.Name)
    if ($item) {
      $a = $item.ExtendedProperty('System.FileAllocationSize')
      if ($a) { $onDisk += [int64]$a }
    }
  }
}

function Compare-Size($label, [double]$ours, [double]$theirs) {
  $diff = if ($theirs -eq 0) { 0 } else { ($ours - $theirs) / $theirs * 100 }
  $ok = [math]::Abs($diff) -le $TolerancePercent
  Write-Host ('{0,-14} Afterparty {1,18:N0}   Windows {2,18:N0}   diff {3,8:N4}%  {4}' -f $label, $ours, $theirs, $diff, $(if ($ok) { 'OK' } else { 'MISMATCH' }))
  return $ok
}

$dupes = [int64]$summary.hardlinkDupes
$ours_files = [int64]$summary.files + $dupes
$ours_logical = [int64]$summary.logical + [int64]$summary.hardlinkDupeLogical
$ours_disk = [int64]$summary.alloc + [int64]$summary.hardlinkDupeBytes

Write-Host ''
Write-Host ("Folder: {0}" -f $Path)
Write-Host ("Afterparty: {0:N0} files ({1:N0} extra hardlinks deduplicated), {2} unreadable, {3:N1}s" -f $summary.files, $dupes, $summary.errors, $summary.seconds)
Write-Host ("Windows : {0:N0} files, {1} unreadable folders" -f $files, $unreadable)
Write-Host ''
$r1 = Compare-Size 'Files' $ours_files $files
$r2 = Compare-Size 'Logical bytes' $ours_logical $logical
$r3 = Compare-Size 'Size on disk' $ours_disk $onDisk
Write-Host ''
Write-Host ("Afterparty size on disk with hardlinks counted once: {0:N0} bytes" -f [int64]$summary.alloc)
if (-not ($r1 -and $r2 -and $r3)) { exit 1 }
