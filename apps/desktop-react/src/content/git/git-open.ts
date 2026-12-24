import { t } from '../../i18n'
import { copyText } from '../../services/clipboard'
import { notify } from '../../services/notify'
import { useStageStore } from '../../stage/store'
import { announce } from '../../ui/a11y/live-region'
import { insertComposerReference } from '../../composer/references'
import type { ComposerReference } from '../../composer/references'
import { useExposeStore } from '../../expose/store'
import { enterSessionInWorkbench } from '../session-open'
import { refId } from '../../workbench/kinds'
import { CENTER_REGION } from '../../workbench/regions'
import { GIT_WORKTREE } from '../../data/git-source'
import type { GitRef, GitRefs } from '../../data/git-source'
import { gitChangesRef, worktreePlace } from '../kinds/git-changes-ref'
import type { GitChangesPlace } from '../kinds/git-changes-ref'
import type { FileRef } from '../../references/kinds/file'
import type { GitReference } from '../../references/kinds/git'
import { showInTab } from '../compare/compare-tabs'
import type { Landing } from '../compare/compare-tabs'
import { openRefByFileMode } from '../viewer/open-target'

export function changesTitleOf(place: GitChangesPlace): string {
  if (place.target === GIT_WORKTREE) return t('git.uncommitted')
  return place.from === null ? place.name : t('git.compareTitle', { name: place.name })
}

export function openGitChanges(place: GitChangesPlace, path?: string): void {
  const ref = gitChangesRef(place)
  if (path !== undefined) showInTab(refId(ref), path)
  useStageStore.getState().placeRef(ref, CENTER_REGION)
}

export function openWorktreeChange(workdir: string, path: string, landing: Landing, pinned = false): void {
  const place = worktreePlace(workdir)
  const ref = gitChangesRef(pinned ? { ...place, pin: path } : place)
  showInTab(refId(ref), path, landing)
  if (openRefByFileMode(ref) === 'panel') useStageStore.getState().placeRef(ref, CENTER_REGION)
}

export function compareWithMain(workdir: string, refs: GitRefs, branch: GitRef): void {
  if (refs.main === null) return
  openGitChanges({ workdir, target: branch.ref, from: refs.main, name: branch.name })
}

const QUOTE_LABEL_MAX = 48

function quote(picked: ComposerReference): void {
  if (insertComposerReference(picked)) {
    enterSessionInWorkbench(useExposeStore.getState().currentSessionId)
    announce(t('git.quoted'))
    return
  }
  notify({ level: 'info', title: t('git.quoteNoChat'), source: 'git', dedupeMs: 3000 })
}

export function quoteInChat(rev: string, name: string): void {
  const label = name.length > QUOTE_LABEL_MAX ? `${name.slice(0, QUOTE_LABEL_MAX).trimEnd()}…` : name
  const ref: GitReference = { kind: 'gitRef', rev, label }
  quote({ kindId: 'git', ref })
}

export function quoteFileInChat(path: string, lines?: { readonly line: number; readonly endLine: number }): void {
  const ref: FileRef = { kind: 'fileRef', path, ...(lines && { line: lines.line }), ...(lines && lines.endLine > lines.line && { endLine: lines.endLine }) }
  quote({ kindId: 'file', ref })
}

export async function copyWithNotice(text: string): Promise<void> {
  const copied = await copyText(text)
  announce(t(copied ? 'common.copied' : 'common.copyFailed'))
  if (!copied) notify({ level: 'warn', title: t('common.copyFailed'), source: 'git', dedupeMs: 3000 })
}
