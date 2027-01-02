import type { ProjectedToolCall } from '../content/model/segments'
import { resolveToolPresenter } from '../content/tools/presenter'
import type { SidebarThreadDoing } from '../data/sessions-sidebar'
import type { MessageKey, TFn } from '../i18n'
import type { BuddyMood } from '../ui/buddy-pose'
import { firstSentence } from './project-board-model'
import { runFaultTitle } from './run-fault-text'
import { statusWord } from './components/ProjectView'
import { threadTitleOf } from './components/session-title'
import { doingAct, wantedAct, type ThreadAct, type ThreadActKind } from './thread-phrase'
import type { ThreadRefCounts, ThreadRefItem, ThreadRefStatus } from './thread-refs-model'

const DOING: Readonly<Record<ThreadActKind, MessageKey>> = {
  web: 'threadRefs.doing.web',
  search: 'threadRefs.doing.search',
  read: 'threadRefs.doing.read',
  edit: 'threadRefs.doing.edit',
  list: 'threadRefs.doing.list',
  find: 'threadRefs.doing.find',
  test: 'threadRefs.doing.test',
  install: 'threadRefs.doing.install',
  remove: 'threadRefs.doing.remove',
}

const WANTS: Readonly<Record<ThreadActKind, MessageKey>> = {
  web: 'threadRefs.wants.web',
  search: 'threadRefs.wants.search',
  read: 'threadRefs.wants.read',
  edit: 'threadRefs.wants.edit',
  list: 'threadRefs.wants.list',
  find: 'threadRefs.wants.find',
  test: 'threadRefs.wants.test',
  install: 'threadRefs.wants.install',
  remove: 'threadRefs.wants.remove',
}

const UNNAMED: Partial<Record<ThreadActKind, { readonly doing: MessageKey; readonly wants: MessageKey }>> = {
  read: { doing: 'threadRefs.doing.readAny', wants: 'threadRefs.wants.readAny' },
  list: { doing: 'threadRefs.doing.listAny', wants: 'threadRefs.wants.listAny' },
  install: { doing: 'threadRefs.doing.installAny', wants: 'threadRefs.wants.installAny' },
}

const MOOD: Readonly<Record<ThreadRefStatus, BuddyMood>> = {
  'waiting-approval': 'call',
  blocked: 'call',
  failed: 'fail',
  opening: 'look',
  unopened: 'fail',
  running: 'work',
  idle: 'rest',
  unknown: 'rest',
  completed: 'done',
}

export const threadMood = (status: ThreadRefStatus): BuddyMood => MOOD[status]

function actText(act: ThreadAct, form: 'doing' | 'wants', t: TFn): string {
  const named = (form === 'doing' ? DOING : WANTS)[act.kind]
  return act.what === null ? t(UNNAMED[act.kind]?.[form] ?? named) : t(named, { what: act.what })
}

function doingText(doing: SidebarThreadDoing | null, t: TFn): string | null {
  if (doing === null) return null
  if (doing.kind === 'answering') return t('threadRefs.answering')
  const act = doingAct(doing.tool, doing.detail)
  if (act !== null) return actText(act, 'doing', t)
  const call = { id: '', toolId: doing.tool, toolName: doing.tool, arguments: {}, status: 'executing', timestamp: 0 } as unknown as ProjectedToolCall
  const label = resolveToolPresenter(call).row(call).workingLabel
  const word = label ? t(label.key, label.vars) : t('chat.tool.working.generic', { tool: doing.tool })
  return doing.detail === null ? word : `${word} ${doing.detail}`
}

export function threadTitle({ title, ordinal }: ThreadRefItem, t: TFn): string {
  return threadTitleOf(title, ordinal, t)
}

export function threadWord(status: ThreadRefStatus, t: TFn): string | null {
  if (status === 'unknown') return null
  if (status === 'unopened') return t('threadRefs.unopened')
  return status === 'opening' ? t('threadRefs.opening') : statusWord(status, t)
}

function stoppedText({ row }: ThreadRefItem, t: TFn): string {
  const fault = row?.ending?.fault
  if (fault == null) return row?.reason?.trim() || t('threadRefs.stopped')
  return fault.kind === 'other' ? t('threadRefs.stoppedBy', { why: fault.message }) : t('threadRefs.stoppedBy', { why: runFaultTitle(fault.kind, t) })
}

function unopenedText({ unopened }: ThreadRefItem, t: TFn): string {
  if (unopened?.why === 'refused') return t('threadRefs.unopenedRefused')
  if (unopened?.why === 'cancelled' || unopened?.reason == null) return t('threadRefs.unopened')
  return t('threadRefs.unopenedBy', { why: unopened.reason })
}

export function threadLine(item: ThreadRefItem, t: TFn): string | null {
  const { row, status } = item
  switch (status) {
    case 'unopened':
      return unopenedText(item, t)
    case 'opening':
      return t(item.reopening ? 'threadRefs.reopening' : 'threadRefs.opening')
    case 'running':
      return doingText(row?.doing ?? null, t) ?? threadWord(status, t)
    case 'waiting-approval': {
      const act = row?.wants == null ? null : wantedAct(row.wants)
      return act === null ? row?.wants ?? threadWord(status, t) : actText(act, 'wants', t)
    }
    case 'blocked':
      return row?.reason?.trim() || threadWord(status, t)
    case 'failed':
      return stoppedText(item, t)
    case 'completed':
      return firstSentence(row?.summary ?? null) || threadWord(status, t)
    default:
      return threadWord(status, t)
  }
}

export function squadText(counts: ThreadRefCounts, t: TFn): string {
  if (counts.completed === counts.total) return t('threadRefs.allDone')
  const parts = [
    counts.moving > 0 ? t('threadRefs.moving', { n: counts.moving }) : null,
    counts.idle > 0 ? t('threadRefs.idle', { n: counts.idle }) : null,
    counts.completed > 0 ? t('threadRefs.done', { n: counts.completed }) : null,
  ].filter((part) => part !== null)
  return parts.length === 0 ? t('threadRefs.needs', { n: counts.needs }) : parts.join(' · ')
}
