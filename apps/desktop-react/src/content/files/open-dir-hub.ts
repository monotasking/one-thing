import { create } from 'zustand'
import { pickDirectoryNative } from '../../data/dialog-port'
import { openDirectoryPanel } from '../dir-open'


export type OpenDirPick = (path: string) => void

interface OpenDirDialogState {
  open: boolean
  onPick?: OpenDirPick
  setOpen: (open: boolean, onPick?: OpenDirPick) => void
}

export const useOpenDirDialog = create<OpenDirDialogState>()((set) => ({
  open: false,
  onPick: undefined,
  setOpen: (open, onPick) => set({ open, onPick: open ? onPick : undefined }),
}))

export async function requestDirectory(
  onPick?: OpenDirPick,
  options: { title?: string; defaultPath?: string } = {},
): Promise<void> {
  const outcome = await pickDirectoryNative(options)
  if (outcome.kind === 'picked') {
    const run = onPick ?? openDirectoryPanel
    run(outcome.path)
    return
  }
  if (outcome.kind === 'unavailable') useOpenDirDialog.getState().setOpen(true, onPick)
}
