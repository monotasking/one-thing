import { registerContentKind, refId } from '../../workbench/kinds'
import { GitChangesView } from '../git/GitChangesView'
import { changesTitleOf } from '../git/git-open'
import { GIT_CHANGES_KIND, gitChangesPlaceOf } from './git-changes-ref'

registerContentKind(
  {
    id: GIT_CHANGES_KIND,
    singleton: false,
    level: 'space',
    title: (ref) => {
      const place = gitChangesPlaceOf(ref)
      return { text: place ? changesTitleOf(place) : ref.key }
    },
    icon: () => 'GitCompare',
    render: (ref) => {
      const place = gitChangesPlaceOf(ref)
      return place ? <GitChangesView key={ref.key} place={place} owner={refId(ref)} /> : null
    },
    focusInto: 'git',
    exists: (ref) => gitChangesPlaceOf(ref) !== null,
  },
  import.meta.hot,
)
