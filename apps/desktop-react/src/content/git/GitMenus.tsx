import { GIT_WORKTREE } from '../../data/git-source'
import type { GitChangedFile, GitCommitRow, GitRef, GitRefs } from '../../data/git-source'
import { revealMutation } from '../../data/files-source'
import { useT } from '../../i18n'
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu'
import { openFileInCurrentTarget } from '../viewer/open-target'
import { checkedOutElsewhere } from './git-branch-tree'
import { compareWithMain, copyWithNotice, openGitChanges, quoteFileInChat, quoteInChat } from './git-open'
import { switchTo } from './git-switch'
import type { BranchStart } from './NewBranchDialog'

export interface MenuAt {
  readonly x: number
  readonly y: number
}

interface MenuProps {
  readonly workdir: string
  readonly at: MenuAt
  readonly onClose: () => void
}

function closing(onClose: () => void, run: () => unknown): () => void {
  return () => {
    onClose()
    void run()
  }
}

export function CommitMenu({ workdir, at, commit, onClose, onNewBranch }: MenuProps & { commit: GitCommitRow | null; onNewBranch: (start: BranchStart) => void }) {
  const t = useT()
  const target = commit?.oid ?? GIT_WORKTREE
  const name = commit?.subject ?? ''
  return (
    <Menu x={at.x} y={at.y} onClose={onClose} label={t('git.commitMenu')} minWidth="var(--files-menu-w)">
      <MenuItem onClick={closing(onClose, () => openGitChanges({ workdir, target, from: null, name }))}>{t('git.showAll')}</MenuItem>
      <MenuItem onClick={closing(onClose, () => quoteInChat(target, name))}>{t('git.quote')}</MenuItem>
      {commit && (
        <>
          <MenuSeparator />
          <MenuItem onClick={closing(onClose, () => onNewBranch({ rev: commit.oid, name: `${commit.oid.slice(0, 7)} ${commit.subject}` }))}>{t('git.newBranchHere')}</MenuItem>
          <MenuItem onClick={closing(onClose, () => copyWithNotice(commit.oid))}>{t('git.copyOid')}</MenuItem>
        </>
      )}
    </Menu>
  )
}

export function BranchMenu({ workdir, at, refs, branch, onClose, onNewBranch }: MenuProps & { refs: GitRefs; branch: GitRef; onNewBranch: (start: BranchStart) => void }) {
  const t = useT()
  const elsewhere = checkedOutElsewhere(refs, branch)
  return (
    <Menu x={at.x} y={at.y} onClose={onClose} label={t('git.branchMenu')} minWidth="var(--files-menu-w)">
      {branch.kind !== 'tag' && (
        <MenuItem disabled={branch.ref === refs.head.branch} onClick={closing(onClose, () => switchTo(workdir, refs, branch))}>
          {t(elsewhere ? 'git.openItsDir' : 'git.switchHere')}
        </MenuItem>
      )}
      <MenuItem onClick={closing(onClose, () => onNewBranch({ rev: branch.ref, name: branch.name }))}>{t('git.newBranchHere')}</MenuItem>
      <MenuSeparator />
      {refs.main !== null && branch.ref !== refs.main && (
        <MenuItem onClick={closing(onClose, () => compareWithMain(workdir, refs, branch))}>{t('git.compare')}</MenuItem>
      )}
      <MenuItem onClick={closing(onClose, () => quoteInChat(branch.ref, branch.name))}>{t('git.quote')}</MenuItem>
      <MenuItem onClick={closing(onClose, () => copyWithNotice(branch.name))}>{t('git.copyName')}</MenuItem>
    </Menu>
  )
}

export function FileMenu({ at, root, file, onClose, onOpen, onOpenInNewTab, onHistory }: Omit<MenuProps, 'workdir'> & { root: string; file: GitChangedFile; onOpen: () => void; onOpenInNewTab: () => void; onHistory: () => void }) {
  const t = useT()
  return (
    <Menu x={at.x} y={at.y} onClose={onClose} label={t('diff.rowMenu')} minWidth="var(--files-menu-w)">
      <MenuItem onClick={closing(onClose, onOpen)}>{t('diff.menuOpenChange')}</MenuItem>
      <MenuItem onClick={closing(onClose, onOpenInNewTab)}>{t('compare.openInNewTab')}</MenuItem>
      <MenuItem disabled={file.change === 'deleted'} onClick={closing(onClose, () => openFileInCurrentTarget(`${root}/${file.path}`))}>
        {t('diff.menuOpenFile')}
      </MenuItem>
      <MenuItem onClick={closing(onClose, onHistory)}>{t('git.fileHistory')}</MenuItem>
      <MenuSeparator />
      <MenuItem disabled={file.change === 'deleted'} onClick={closing(onClose, () => quoteFileInChat(`${root}/${file.path}`))}>
        {t('git.quote')}
      </MenuItem>
      <MenuItem onClick={closing(onClose, () => copyWithNotice(file.path))}>{t('git.copyPath')}</MenuItem>
      <MenuItem disabled={file.change === 'deleted'} onClick={closing(onClose, () => revealMutation.run(`${root}/${file.path}`))}>
        {t('files.reveal')}
      </MenuItem>
    </Menu>
  )
}
