// Installed-apps state, shared like scan.svelte.ts. Loaded lazily the first
// time the Apps view asks for it.

import type { AppsState } from '@shared/types'

class AppsStore {
  state = $state.raw<AppsState | null>(null)
  loading = $state(false)
  error = $state<string | null>(null)
  private subscribed = false

  async load(): Promise<void> {
    if (!this.subscribed) {
      this.subscribed = true
      window.afterparty.onAppsEvent((s) => (this.state = s))
    }
    if (this.state || this.loading) return
    this.loading = true
    try {
      this.state = await window.afterparty.getApps()
    } catch (e) {
      this.error = (e as Error).message
    } finally {
      this.loading = false
    }
  }

  measure(): void {
    void window.afterparty.measureApps()
  }
}

export const apps = new AppsStore()
