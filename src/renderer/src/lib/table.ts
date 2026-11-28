export interface Column<T> {
  key: string
  label: string
  /** CSS grid track, e.g. "1fr" or "96px". */
  width: string
  align?: 'left' | 'right'
  /** Ascending comparator; omit for an unsortable column. */
  sort?: (a: T, b: T) => number
  /** Direction used when the column is first clicked. */
  firstDir?: 'asc' | 'desc'
  title?: string
}

export type SortDir = 'asc' | 'desc'

export const byNumber =
  <T>(f: (r: T) => number) =>
  (a: T, b: T): number =>
    f(a) - f(b)

export const byText =
  <T>(f: (r: T) => string) =>
  (a: T, b: T): number =>
    f(a).localeCompare(f(b), undefined, { sensitivity: 'base', numeric: true })
