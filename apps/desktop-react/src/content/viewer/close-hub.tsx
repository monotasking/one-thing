import { create } from 'zustand'
import { useT } from '../../i18n'
import { baseNameOf } from '../../data/files-source'
import { isDirty, useViewerSource, viewerSaveKey } from '../../data/viewer-source'
import { ViewerCloseConfirm } from './ViewerCloseConfirm'


interface CloseAsk {
  path: string
  resolve: (answer: 'close' | 'cancel') => void
}

interface CloseHub {
  ask: CloseAsk | null
  push: (ask: CloseAsk) => void
  settle: (answer: 'close' | 'cancel') => void
}

const useCloseHub = create<CloseHub>()((set, get) => ({
  ask: null,
  push: (ask) => {
    get().ask?.resolve('cancel')
    set({ ask })
  },
  settle: (answer) => {
    const now = get().ask
    if (!now) return
    set({ ask: null })
    now.resolve(answer)
  },
}))

export function askViewerClose(path: string): Promise<'close' | 'cancel'> {
  const live = useViewerSource.getState().instances[path]
  if (!live || !isDirty(live.file, live.edit)) return Promise.resolve('close')
  return new Promise((resolve) => useCloseHub.getState().push({ path, resolve }))
}

export function ViewerCloseHost() {
  const t = useT()
  const ask = useCloseHub((st) => st.ask)
  const settle = useCloseHub((st) => st.settle)
  const save = useViewerSource((st) => st.save)
  const path = ask?.path ?? ''
  const name = ask ? (useViewerSource.getState().instances[path]?.file?.name ?? baseNameOf(path)) : ''
  return (
    <ViewerCloseConfirm
      t={t}
      open={ask !== null}
      name={name}
      saveKey={ask ? viewerSaveKey(path) : undefined}
      onCancel={() => settle('cancel')}
      onDiscard={() => settle('close')}
      onSave={() => save(path)}
      onSaved={() => settle('close')}
    />
  )
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useCloseHub.getState().settle('cancel')
  })
}
