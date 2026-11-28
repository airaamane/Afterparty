// Item actions shared by every view. The confirm dialog for trashing is shown
// by the main process (native, and not bypassable from the renderer).

import { scan, type Selection } from './scan.svelte'
import { toast } from './toast.svelte'

export function reveal(path: string): void {
  void window.disklens.reveal(path)
}

export async function copyPath(path: string): Promise<void> {
  await window.disklens.copyPath(path)
  toast.show('Path copied')
}

export async function moveToTrash(item: Pick<Selection, 'path' | 'kind'>): Promise<void> {
  const out = await window.disklens.trash({ path: item.path, kind: item.kind })
  if (out.ok) toast.show(`Moved to ${scan.platform === 'win32' ? 'Recycle Bin' : 'Trash'}`)
  else if (!out.cancelled) toast.show(out.message, 'error')
}
