import { create } from 'zustand'
import { t } from '../../i18n'
import { copyText } from '../../services/clipboard'
import { notify } from '../../services/notify'
import { useStageStore } from '../../stage/store'
import { announce } from '../../ui/a11y/live-region'
import { insertComposerReference } from '../../composer/references'
import { useExposeStore } from '../../expose/store'
import { enterSessionInWorkbench } from '../session-open'
import { refId } from '../../workbench/kinds'
import { CENTER_REGION } from '../../workbench/regions'
import { GIT_WORKTREE } from '../../data/git-source'
import type { GitRef, GitRefs } from '../../data/git-source'
import { gitChangesRef } from '../kinds/git-changes-ref'
import type { GitChangesPlace } from '../kinds/git-changes-ref'
import type { GitReference } from '../../references/kinds/git'

interface FileRequest {
  readonly path: string
  readonly at: number
}

interface FileRequests {
  readonly byTab: Readonly<Record<string, FileRequest>>
}

export const useFileRequests = create<FileRequests>(() => ({ byTab: {} }))

export function changesTitleOf(place: GitChangesPlace): string {
  if (place.target === GIT_WORKTREE) return t('git.uncommitted')
  return place.from === null ? place.name : t('git.compareTitle', { name: place.name })
}

export function openGitChanges(place: GitChangesPlace, path?: string): void {
  const ref = gitChangesRef(place)
  if (path !== undefined) {
    useFileRequests.setState((state) => ({ byTab: { ...state.byTab, [refId(ref)]: { path, at: Date.now() } } }))
  }
  useStageStore.getState().placeRef(ref, CENTER_REGION)
}

export function compareWithMain(workdir: string, refs: GitRefs, branch: GitRef): void {
  if (refs.main === null) return
  openGitChanges({ workdir, target: branch.ref, from: refs.main, name: branch.name })
}

const QUOTE_LABEL_MAX = 48

export function quoteInChat(rev: string, name: string): void {
  const label = name.length > QUOTE_LABEL_MAX ? `${name.slice(0, QUOTE_LABEL_MAX).trimEnd()}…` : name
  const ref: GitReference = { kind: 'gitRef', rev, label }
  if (insertComposerReference({ kindId: 'git', ref })) {
    enterSessionInWorkbench(useExposeStore.getState().currentSessionId)
    announce(t('git.quoted'))
    return
  }
  notify({ level: 'info', title: t('git.quoteNoChat'), source: 'git', dedupeMs: 3000 })
}

export async function copyWithNotice(text: string): Promise<void> {
  const copied = await copyText(text)
  announce(t(copied ? 'common.copied' : 'common.copyFailed'))
  if (!copied) notify({ level: 'warn', title: t('common.copyFailed'), source: 'git', dedupeMs: 3000 })
}
