// Project marker files, detected while listing a directory. The coordinator
// uses a parent's markers to decide whether a child like `dist` or `target`
// is build output (rather than, say, a user folder that happens to be called
// "target").

export const Marker = {
  PackageJson: 1 << 0,
  PyVenvCfg: 1 << 1,
  CargoToml: 1 << 2,
  PomXml: 1 << 3,
  DotnetProject: 1 << 4,
  Gradle: 1 << 5,
  NextConfig: 1 << 6,
  CondaMeta: 1 << 7
} as const

export function markerForFile(name: string): number {
  const n = name.toLowerCase()
  switch (n) {
    case 'package.json':
      return Marker.PackageJson
    case 'pyvenv.cfg':
      return Marker.PyVenvCfg
    case 'cargo.toml':
      return Marker.CargoToml
    case 'pom.xml':
      return Marker.PomXml
    case 'build.gradle':
    case 'build.gradle.kts':
    case 'settings.gradle':
    case 'settings.gradle.kts':
      return Marker.Gradle
  }
  if (n.startsWith('next.config.')) return Marker.NextConfig
  if (n.endsWith('.csproj') || n.endsWith('.fsproj') || n.endsWith('.vbproj')) return Marker.DotnetProject
  return 0
}

export function markerForDir(name: string): number {
  return name.toLowerCase() === 'conda-meta' ? Marker.CondaMeta : 0
}
