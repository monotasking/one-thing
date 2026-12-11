import { registerContentKind, refId } from '../../workbench/kinds'
import { baseNameOf } from '../../data/files-source'
import { fileGlyphOf, tabIconOf } from '../../data/file-icons'
import { ChangeFileView } from '../changes/ChangeFileView'
import { FileGlyphMark } from '../FileGlyph'
import { fileTabLabelOf } from '../file-tab-title'
import { CHANGE_KIND, changePartsOf } from './change-ref'
import type { ContentRef } from '../../workbench/kinds'


function pathOfChange(ref: ContentRef): string {
  const at = changePartsOf(ref)
  return at ? `${at.root}/${at.path}` : ref.key
}

registerContentKind(
  {
    id: CHANGE_KIND,
    singleton: false,
    level: 'space',
    title: (ref: ContentRef) => {
      const at = changePartsOf(ref)
      const path = at?.path ?? ref.key
      return {
        text: baseNameOf(path) || path,
        tip: { path: at ? `${at.root}/${at.path}` : path },
      }
    },
    icon: (ref: ContentRef) => tabIconOf(baseNameOf(changePartsOf(ref)?.path ?? ref.key)),
    tabTitle: (ref: ContentRef, open: readonly ContentRef[]) =>
      fileTabLabelOf(pathOfChange(ref), open.filter((one) => one.kind === CHANGE_KIND).map(pathOfChange)),
    tabIcon: (ref: ContentRef) => {
      const path = pathOfChange(ref)
      return <FileGlyphMark glyph={fileGlyphOf(baseNameOf(path))} size="inline" />
    },
    tabFull: true,
    render: (ref: ContentRef) => {
      const at = changePartsOf(ref)
      if (!at) return null
      return <ChangeFileView root={at.root} path={at.path} owner={refId(ref)} />
    },
    focusInto: 'diff',
    exists: (ref: ContentRef) => changePartsOf(ref) !== null,
  },
  import.meta.hot,
)
