import { registerContentKind } from '../../workbench/kinds'
import { baseNameOf, isHomeRelativePath } from '../../data/files-source'
import { FilesPanel } from '../FilesPanel'
import { disambiguatedDirName } from '../files/dir-names'
import { HomeRootResolver } from '../files/HomeRootResolver'
import { DIR_KIND } from './dir-ref'
import type { ContentRef } from '../../workbench/kinds'


registerContentKind(
  {
    id: DIR_KIND,
    singleton: false,
    title: (ref: ContentRef) => ({
      text: disambiguatedDirName(ref.key) || baseNameOf(ref.key) || ref.key,
      tip: { path: ref.key, dir: true },
    }),
    icon: () => 'FolderTree',
    render: (ref) =>
      isHomeRelativePath(ref.key) ? <HomeRootResolver root={ref.key} /> : <FilesPanel root={ref.key} />,
    referenceRoot: (ref: ContentRef) => (isHomeRelativePath(ref.key) ? null : ref.key),
    presents: (ref: ContentRef) => (isHomeRelativePath(ref.key) ? null : `dir:${ref.key}`),
    focusInto: 'files',
    companion: {},
  },
  import.meta.hot,
)
