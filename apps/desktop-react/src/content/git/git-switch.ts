import { switchBranchMutation } from '../../data/git-source'
import type { GitRef, GitRefs } from '../../data/git-source'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { announce } from '../../ui/a11y/live-region'
import { openDirectoryPanel } from '../dir-open'
import { checkedOutElsewhere } from './git-branch-tree'

export async function switchTo(workdir: string, refs: GitRefs, branch: GitRef): Promise<void> {
  if (branch.ref === refs.head.branch) return
  if (branch.worktree !== null && checkedOutElsewhere(refs, branch)) {
    await openDirectoryPanel(branch.worktree)
    return
  }
  if (switchBranchMutation.isPending(workdir)) return
  const switched = await switchBranchMutation.run({ workdir, ref: branch.ref })
  if (switched !== undefined) {
    announce(t('git.switched', { name: branch.name }))
    return
  }
  notify({ level: 'error', title: t('git.switchFailed', { name: branch.name }), body: switchBranchMutation.get().error, source: 'git' })
}
