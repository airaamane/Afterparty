// Shared scan state. One instance, created at module load, subscribes to the
// IPC progress stream; every component imports `scan` and reads from it
// instead of wiring up its own listeners.
//
// Svelte patterns used here (see README "Svelte patterns"):
//  - `$state` class fields: reactive properties on a plain class instance.
//  - `$state.raw` for the large, immutable ScanResult: Svelte does not wrap
//    it in a deep proxy, so 100k nodes cost nothing to track. We only ever
//    replace it wholesale, which is what triggers updates.
//  - `$derived` class fields: values computed from other state, recomputed
//    lazily and only when what they read changes.

import type { AppState, ScanEvent, ScanNode, ScanProgress, ScanResult } from '@shared/types'
import { findNode, nodePath } from '@shared/tree'

export interface Selection {
  path: string
  name: string
  kind: 'dir' | 'file'
  alloc: number
  logical: number
  files: number
  /** Part of alloc that stays allocated after deleting (hardlinks elsewhere). */
  sharedAlloc: number
  /** Node id when the item is part of the result tree. */
  nodeId: number | null
}

class ScanStore {
  // Environment, filled once by init().
  platform = $state('win32')
  home = $state('')
  ready = $state(false)

  // The result and scan status.
  result = $state.raw<ScanResult | null>(null)
  /** finishedAt of a result loaded from the on-disk cache, else null. */
  cachedAt = $state<number | null>(null)
  running = $state(false)
  subtree = $state(false)
  target = $state<string | null>(null)
  progress = $state.raw<ScanProgress | null>(null)
  message = $state<string | null>(null)

  // Navigation (by path, so it survives result replacement).
  currentPath = $state<string | null>(null)
  selection = $state.raw<Selection | null>(null)

  nodes: ScanNode[] = $derived(this.result?.nodes ?? [])
  currentId: number = $derived.by(() => {
    const r = this.result
    if (!r || !this.currentPath) return 0
    return Math.max(0, findNode(r, this.currentPath, true))
  })
  current: ScanNode | null = $derived(this.nodes[this.currentId] ?? null)
  /** Root first, current last. */
  trail: { id: number; name: string }[] = $derived.by(() => {
    const out: { id: number; name: string }[] = []
    let id = this.currentId
    while (id >= 0 && this.nodes[id]) {
      out.unshift({ id, name: this.nodes[id]!.name })
      id = this.nodes[id]!.parent
    }
    return out
  })
  /** Same rule as the main process's trash handler (see TRASH_DURING_SCAN_MESSAGE). */
  canTrash: boolean = $derived(!this.running)
  sep: string = $derived(this.result?.sep ?? (this.platform === 'win32' ? '\\' : '/'))

  /** Subscribes to main-process events. Returns the unsubscribe function. */
  async init(): Promise<() => void> {
    const off = window.afterparty.onScanEvent((e) => this.handle(e))
    const s: AppState = await window.afterparty.getState()
    this.platform = s.platform
    this.home = s.home
    this.result = s.result
    this.cachedAt = s.cachedAt
    this.running = s.status.running
    this.subtree = s.status.subtree
    this.target = s.status.target
    this.progress = s.status.progress
    this.ready = true
    return off
  }

  private handle(e: ScanEvent): void {
    switch (e.type) {
      case 'started':
        this.running = true
        this.subtree = e.subtree
        this.target = e.target
        this.progress = null
        this.message = null
        break
      case 'progress':
        this.progress = e.progress
        break
      case 'done': {
        const wasSubtree = this.subtree
        this.running = false
        this.cachedAt = null
        // A fresh full scan of another folder resets navigation.
        if (!wasSubtree && this.result?.root !== e.result.root) {
          this.currentPath = null
          this.selection = null
        }
        this.result = e.result
        this.refreshSelection()
        break
      }
      case 'updated':
        this.result = e.result
        this.refreshSelection()
        break
      case 'cancelled':
        this.running = false
        this.message = 'Scan cancelled.'
        break
      case 'failed':
        this.running = false
        this.message = e.message
        break
    }
  }

  /** Re-resolve the selection against a new result (sizes may have changed). */
  private refreshSelection(): void {
    const sel = this.selection
    const r = this.result
    if (!sel || !r) return
    const id = findNode(r, sel.path)
    if (id >= 0) this.selectNode(id)
    else if (!r.topFiles.some((f) => f.path === sel.path) && !r.junk.some((j) => j.path === sel.path)) this.selection = null
  }

  pathOf(id: number): string {
    return this.result ? nodePath(this.result, id) : ''
  }

  start(path: string): void {
    void window.afterparty.startScan(path)
  }

  cancel(): void {
    void window.afterparty.cancelScan()
  }

  rescan(path: string): void {
    void window.afterparty.rescan(path)
  }

  navigate(id: number): void {
    const n = this.nodes[id]
    if (!n || n.kind !== 'dir') return
    this.currentPath = id === 0 ? null : this.pathOf(id)
  }

  up(): void {
    const cur = this.current
    if (cur && cur.parent >= 0) this.navigate(cur.parent)
  }

  selectNode(id: number): void {
    const n = this.nodes[id]
    if (!n || n.kind === 'other') {
      this.selection = null
      return
    }
    this.selection = {
      path: this.pathOf(id),
      name: n.name,
      kind: n.kind,
      alloc: n.alloc,
      logical: n.logical,
      files: n.files,
      sharedAlloc: n.shared?.alloc ?? 0,
      nodeId: id
    }
  }

  select(sel: Omit<Selection, 'nodeId'>): void {
    const id = this.result ? findNode(this.result, sel.path) : -1
    this.selection = { ...sel, nodeId: id >= 0 ? id : null }
  }
}

export const scan = new ScanStore()
