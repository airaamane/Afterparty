// Item actions shared by every view. The confirm dialog for trashing is shown
// by the main process (native, and not bypassable from the renderer).

import { TRASH_DURING_SCAN_MESSAGE } from '@shared/ipc'
import { scan, type Selection } from './scan.svelte'
import { toast } from './toast.svelte'

export function reveal(path: string): void {
  void window.afterparty.reveal(path)
}

export async function copyPath(path: string): Promise<void> {
  await window.afterparty.copyPath(path)
  toast.show('Path copied')
}

/** Used by the inspector button and by the Delete key in every table. */
export async function moveToTrash(item: Pick<Selection, 'path' | 'kind'>): Promise<void> {
  if (!scan.canTrash) {
    toast.show(TRASH_DURING_SCAN_MESSAGE, 'error')
    return
  }
  const out = await window.afterparty.trash({ path: item.path, kind: item.kind })
  if (out.ok) toast.show(`Moved to ${scan.platform === 'win32' ? 'Recycle Bin' : 'Trash'}`)
  else if (!out.cancelled) toast.show(out.message, 'error')
}
