import { useRef, useState } from 'react'
import { Cloud, Folder, GitBranch, Plus } from '../../components/icons'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { gitRefsQuery, switchBranchMutation, useGitLive } from '../../data/git-source'
import type { GitRef, GitRefs } from '../../data/git-source'
import { useSessionDir } from '../files/bind-workdir'
import { useT } from '../../i18n'
import { useBackendHas } from '../../platform/backend-capabilities'
import { ButtonBase } from '../../ui/ButtonBase'
import { Input } from '../../ui/Input'
import { Menu, MenuItem, MenuNote, MenuSeparator } from '../../ui/Menu'
import { Tooltip } from '../../ui/Tooltip'
import { checkedOutElsewhere } from './git-branch-tree'
import { headStart } from './GitPanel'
import { switchTo } from './git-switch'
import { NewBranchDialog } from './NewBranchDialog'
import type { BranchStart } from './NewBranchDialog'
import s from './BranchSwitcher.module.css'

const LISTED_MAX = 80
const SHORT_LIST_MAX = 6

export function switchableBranches(refs: GitRefs, query: string): GitRef[] {
  const wanted = query.trim().toLowerCase()
  const local = new Set(refs.refs.filter((ref) => ref.kind === 'branch').map((ref) => ref.name))
  const newOnRemote = (ref: GitRef) => ref.kind === 'remote' && !local.has(ref.name.slice(ref.name.indexOf('/') + 1))
  return refs.refs
    .filter((ref) => (ref.kind === 'branch' || newOnRemote(ref)) && ref.name.toLowerCase().includes(wanted))
    .sort((a, b) => Number(b.ref === refs.head.branch) - Number(a.ref === refs.head.branch) || a.kind.localeCompare(b.kind) || (b.committedAt ?? 0) - (a.committedAt ?? 0))
}

function SwitcherButton({ workdir }: { workdir: string }) {
  const t = useT()
  useGitLive(workdir)
  const refs = useQuery(gitRefsQuery(workdir)).data
  const switching = useAsyncPending(switchBranchMutation, workdir)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [start, setStart] = useState<BranchStart | null>(null)
  if (!refs || refs.head.oid === null) return null

  const now = headStart(refs)
  const branches = switchableBranches(refs, query)
  const long = switchableBranches(refs, '').length > SHORT_LIST_MAX
  const close = () => {
    setOpen(false)
    setQuery('')
  }

  return (
    <div className={s.place} data-testid="branch-switcher">
      <Tooltip content={t('git.switchBranchNow', { name: now.name })}>
        <ButtonBase
          ref={buttonRef}
          className={s.button}
          aria-label={t('git.switchBranchNow', { name: now.name })}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-busy={switching || undefined}
          disabled={switching}
          data-testid="branch-button"
          onClick={() => setOpen((shown) => !shown)}
        >
          <GitBranch className={s.icon} aria-hidden="true" />
          <span className={s.name}>{now.name}</span>
        </ButtonBase>
      </Tooltip>
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={() => buttonRef.current?.getBoundingClientRect() ?? null}
          anchorPlace="above-start"
          owner={buttonRef}
          label={t('git.switchBranch')}
          minWidth="var(--git-switch-w)"
          className={long ? `${s.menu} ${s.long}` : s.menu}
          header={<Input size="sm" className={s.find} value={query} onValueChange={setQuery} placeholder={t('git.findBranch')} aria-label={t('git.findBranch')} />}
          onEscape={() => {
            if (query === '') return false
            setQuery('')
            return true
          }}
          onClose={close}
        >
          {branches.slice(0, LISTED_MAX).map((branch) => {
            const elsewhere = checkedOutElsewhere(refs, branch)
            return (
              <MenuItem
                key={branch.ref}
                icon={elsewhere ? Folder : branch.kind === 'remote' ? Cloud : GitBranch}
                checked={branch.ref === refs.head.branch}
                shortcut={elsewhere ? t('git.elsewhere') : undefined}
                onClick={() => {
                  close()
                  void switchTo(workdir, refs, branch)
                }}
              >
                {branch.name}
              </MenuItem>
            )
          })}
          {branches.length === 0 && <MenuNote>{t('git.noBranch')}</MenuNote>}
          <MenuSeparator />
          <MenuItem
            icon={Plus}
            onClick={() => {
              close()
              setStart(now)
            }}
          >
            {t('git.newBranchMore')}
          </MenuItem>
        </Menu>
      )}
      {start && <NewBranchDialog workdir={workdir} refs={refs} start={start} onClose={() => setStart(null)} />}
    </div>
  )
}

export function BranchSwitcher({ sessionId }: { sessionId: string }) {
  const { cwd: workdir } = useSessionDir(sessionId)
  const has = useBackendHas()
  return workdir && has('git', true) ? <SwitcherButton key={workdir} workdir={workdir} /> : null
}
