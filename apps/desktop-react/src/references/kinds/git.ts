import { GitCommitHorizontal } from '../../components/icons'
import { GIT_WORKTREE, gitRefsQuery } from '../../data/git-source'
import { compareWithMain, openGitChanges } from '../../content/git/git-open'
import { t } from '../../i18n'
import { registerReferenceKind } from '../registry'
import s from '../ReferenceChip.module.css'
import type { ReferenceKind } from '../kind'

export interface GitReference {
  readonly kind: 'gitRef'
  readonly rev: string
  readonly label: string
}

const SHORT_OID = 7
const isBranch = (rev: string): boolean => rev.startsWith('refs/')

function labelOf(ref: GitReference): string {
  if (ref.rev === GIT_WORKTREE) return t('git.uncommitted')
  return ref.label || (isBranch(ref.rev) ? ref.rev : ref.rev.slice(0, SHORT_OID))
}

async function openBranch(workdir: string, rev: string): Promise<boolean> {
  const query = gitRefsQuery(workdir)
  await query.ensure()
  const refs = query.get().data
  const branch = refs?.refs.find((one) => one.ref === rev)
  if (!refs || !branch || refs.main === null) return false
  compareWithMain(workdir, refs, branch)
  return true
}

export const gitReferenceKind: ReferenceKind<GitReference, GitReference> = {
  id: 'git',

  draft: {
    toRef: (hit) => hit,
    token: (ref) => ref.rev,
  },

  tag: {
    type: 'git',
    toRef: (tag) => {
      const rev = tag.attrs.rev?.trim()
      return rev ? { kind: 'gitRef', rev, label: tag.attrs.label?.trim() ?? '' } : null
    },
    toTag: (ref) => ({ type: 'git', attrs: { rev: ref.rev, ...(ref.label ? { label: ref.label } : {}) } }),
  },

  render: (ref) => ({
    className: s.ref,
    dataKind: 'gitRef',
    icon: GitCommitHorizontal,
    iconClassName: s.refIcon,
    label: labelOf(ref),
    labelClassName: s.refName,
    tooltipText: ref.rev === GIT_WORKTREE ? labelOf(ref) : ref.rev,
    clickable: true,
    failKey: 'git.openFailed',
    failSource: 'git',
  }),

  open: (ref, { cwd }) => {
    if (!cwd) return false
    if (isBranch(ref.rev)) return openBranch(cwd, ref.rev)
    openGitChanges({ workdir: cwd, target: ref.rev, from: null, name: labelOf(ref) })
    return true
  },
}

registerReferenceKind(gitReferenceKind, import.meta.hot)
