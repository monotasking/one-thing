import { registerContentKind } from '../../workbench/kinds'
import { baseNameOf } from '../../data/files-source'
import { ChangesPanel } from '../changes/ChangesPanel'
import { disambiguatedDirName } from '../files/dir-names'
import { DIFF_KIND } from './diff-ref'
import type { ContentRef } from '../../workbench/kinds'


registerContentKind(
  {
    id: DIFF_KIND,
    singleton: false,
    title: (ref: ContentRef) => ({
      text: disambiguatedDirName(ref.key) || baseNameOf(ref.key) || ref.key,
      tip: ref.key,
    }),
    icon: () => 'GitCompare',
    render: (ref) => <ChangesPanel root={ref.key} />,
    focusInto: 'diff',
    companion: {},
  },
  import.meta.hot,
)
