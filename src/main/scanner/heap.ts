/** Fixed-capacity min-heap keyed on `alloc`: keeps the N largest items. */
export class TopN<T extends { alloc: number }> {
  private heap: T[] = []
  constructor(private readonly capacity: number) {}

  get size(): number {
    return this.heap.length
  }

  /** Smallest alloc that would still be admitted (0 while not full). */
  get floor(): number {
    return this.heap.length < this.capacity ? 0 : this.heap[0]!.alloc
  }

  /** Cheap pre-check so callers can skip building an item. */
  admits(alloc: number): boolean {
    return this.heap.length < this.capacity || alloc > this.heap[0]!.alloc
  }

  push(item: T): void {
    const h = this.heap
    if (h.length < this.capacity) {
      h.push(item)
      let i = h.length - 1
      while (i > 0) {
        const p = (i - 1) >> 1
        if (h[p]!.alloc <= h[i]!.alloc) break
        ;[h[p], h[i]] = [h[i]!, h[p]!]
        i = p
      }
    } else if (item.alloc > h[0]!.alloc) {
      h[0] = item
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < h.length && h[l]!.alloc < h[m]!.alloc) m = l
        if (r < h.length && h[r]!.alloc < h[m]!.alloc) m = r
        if (m === i) break
        ;[h[m], h[i]] = [h[i]!, h[m]!]
        i = m
      }
    }
  }

  sortedDesc(): T[] {
    return this.heap.slice().sort((a, b) => b.alloc - a.alloc)
  }
}
