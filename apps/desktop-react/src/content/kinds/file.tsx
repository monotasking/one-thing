import { registerContentKind } from '../../workbench/kinds'
import { baseNameOf, revealMutation } from '../../data/files-source'
import { fileGlyphOf, tabIconOf } from '../../data/file-icons'
import { isDirty, useViewerSource } from '../../data/viewer-source'
import { FileViewer } from '../viewer/FileViewer'
import { FileGlyphMark } from '../FileGlyph'
import { fileTabLabelOf } from '../file-tab-title'
import { askViewerClose } from '../viewer/close-hub'
import type { ContentRef } from '../../workbench/kinds'


function titleOf(ref: ContentRef) {
  const live = useViewerSource.getState().instances[ref.key]
  const name = live?.file?.name ?? baseNameOf(ref.key)
  return {
    text: name,
    dirty: live ? isDirty(live.file, live.edit) : false,
    tip: { path: ref.key },
  }
}

function iconOf(ref: ContentRef): string {
  return tabIconOf(baseNameOf(ref.key))
}

function tabTitleOf(ref: ContentRef, open: readonly ContentRef[]): string {
  return fileTabLabelOf(
    ref.key,
    open.filter((one) => one.kind === 'file').map((one) => one.key),
  )
}

function tabIconOfFile(ref: ContentRef) {
  return <FileGlyphMark glyph={fileGlyphOf(baseNameOf(ref.key))} size="inline" />
}

registerContentKind(
  {
    id: 'file',
    singleton: false,
    title: titleOf,
    tabTitle: tabTitleOf,
    tabIcon: tabIconOfFile,
    tabFull: true,
    icon: iconOf,
    render: (ref) => (
      <FileViewer
        path={ref.key}
        onReveal={(path) => void revealMutation.run(path)}
      />
    ),
    beforeClose: (ref) => askViewerClose(ref.key),
    dispose: (ref) => useViewerSource.getState().dispose(ref.key),
    companion: {},
    focusInto: 'viewer',
  },
  import.meta.hot,
)
