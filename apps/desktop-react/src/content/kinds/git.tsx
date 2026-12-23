import { registerContentKind } from '../../workbench/kinds'
import { baseNameOf } from '../../data/files-source'
import { GitPanel } from '../git/GitPanel'
import { disambiguatedDirName } from '../files/dir-names'
import { GIT_KIND } from './git-ref'

registerContentKind(
  {
    id: GIT_KIND,
    singleton: false,
    title: (ref) => ({ text: disambiguatedDirName(ref.key) || baseNameOf(ref.key) || ref.key, tip: ref.key }),
    icon: () => 'GitBranch',
    render: (ref) => <GitPanel key={ref.key} workdir={ref.key} />,
    focusInto: 'git',
    companion: {},
  },
  import.meta.hot,
)
