// Default locations of package-manager caches, per OS. These are matched by
// exact path while scanning, so they only show up when they lie inside the
// scanned folder (they all live under the home folder, the default target).

import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CachePathRule } from './scanner/protocol'

export function cachePathRules(): CachePathRule[] {
  const home = homedir()
  const rules: [string, string][] = []
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')
    const roaming = process.env.APPDATA ?? join(home, 'AppData', 'Roaming')
    rules.push(
      ['npm cache', join(local, 'npm-cache')],
      ['npm cache', join(roaming, 'npm-cache')],
      ['pnpm store', join(local, 'pnpm', 'store')],
      ['pnpm cache', join(local, 'pnpm-cache')],
      ['pnpm store', join(home, '.pnpm-store')],
      ['Yarn cache', join(local, 'Yarn', 'Cache')],
      ['Yarn Berry cache', join(local, 'Yarn', 'Berry', 'cache')],
      ['Yarn Berry cache', join(home, '.yarn', 'berry', 'cache')],
      ['pip cache', join(local, 'pip', 'cache')],
      ['NuGet packages', join(home, '.nuget', 'packages')],
      ['NuGet HTTP cache', join(local, 'NuGet', 'v3-cache')],
      ['NuGet cache', join(local, 'NuGet', 'Cache')],
      ['NuGet plugins cache', join(local, 'NuGet', 'plugins-cache')],
      ['Cargo registry', join(home, '.cargo', 'registry')],
      ['Cargo git cache', join(home, '.cargo', 'git')],
      ['Gradle caches', join(home, '.gradle', 'caches')]
    )
  } else {
    const mac = process.platform === 'darwin'
    const caches = mac ? join(home, 'Library', 'Caches') : (process.env.XDG_CACHE_HOME ?? join(home, '.cache'))
    rules.push(
      ['npm cache', join(home, '.npm')],
      ['pnpm cache', join(caches, 'pnpm')],
      ['pnpm store', mac ? join(home, 'Library', 'pnpm', 'store') : join(home, '.local', 'share', 'pnpm', 'store')],
      ['pnpm store', join(home, '.pnpm-store')],
      ['Yarn cache', join(caches, mac ? 'Yarn' : 'yarn')],
      ['Yarn Berry cache', join(home, '.yarn', 'berry', 'cache')],
      ['pip cache', join(caches, 'pip')],
      ['NuGet packages', join(home, '.nuget', 'packages')],
      ['NuGet HTTP cache', join(home, '.local', 'share', 'NuGet', 'v3-cache')],
      ['Cargo registry', join(home, '.cargo', 'registry')],
      ['Cargo git cache', join(home, '.cargo', 'git')],
      ['Gradle caches', join(home, '.gradle', 'caches')]
    )
  }
  return rules.map(([label, path]) => ({ label, path }))
}

/** Locations whose node_modules / build folders belong to installed software. */
export function managedRoots(): string[] {
  const home = homedir()
  const env = process.env
  if (process.platform === 'win32') {
    return [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ProgramData, env.LOCALAPPDATA, env.APPDATA, env.SystemRoot].filter(
      (x): x is string => !!x
    )
  }
  if (process.platform === 'darwin') {
    return ['/Applications', '/Library', '/System', '/usr', '/opt', join(home, 'Library'), join(home, 'Applications')]
  }
  return ['/usr', '/opt', '/snap', '/var/lib']
}
