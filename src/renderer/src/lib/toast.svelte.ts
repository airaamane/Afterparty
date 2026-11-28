// A single transient notice. Module-level $state works outside components
// too: anything that reads `toast.current` re-renders when it changes.

class Toast {
  current = $state<{ text: string; kind: 'info' | 'error'; id: number } | null>(null)
  private timer: ReturnType<typeof setTimeout> | undefined

  show(text: string, kind: 'info' | 'error' = 'info'): void {
    clearTimeout(this.timer)
    this.current = { text, kind, id: Date.now() }
    this.timer = setTimeout(() => (this.current = null), kind === 'error' ? 8000 : 2500)
  }

  dismiss(): void {
    this.current = null
  }
}

export const toast = new Toast()
