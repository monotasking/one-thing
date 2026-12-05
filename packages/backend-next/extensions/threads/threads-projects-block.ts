import type { SessionCard } from '@onething/contract/session'
import type { FoldedMessage } from '@onething/contract/session-fold'
import { clipChars, finalTextOf, formatLocalTime } from '@onething/contract/session-turns'
import type { ThreadRow, ThreadStatus } from '@onething/contract/threads'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { BOARD_REASON_CHARS, firstSentence, oneLine, shortName } from './threads-board.js'
import { projectLabel } from './threads-project-send.js'
import type { ThreadsTracker } from './threads-tracker.js'

export const PROJECTS_BLOCK = 'projects'
export const PROJECTS_SHOWN = 20

export interface ProjectFacts {
  readonly card: SessionCard
  readonly threads: readonly ThreadRow[]
  readonly lastReply: { readonly text: string; readonly time: number } | null
}

export async function projectsBlockText(api: ExtensionApi, tracker: ThreadsTracker, session: { readonly id: string; readonly spaceId: string }): Promise<string | null> {
  const projects = listedProjects(await api.sessions.list({ spaceId: session.spaceId }), session.id)
  const shown = projects.slice(0, PROJECTS_SHOWN)
  const facts = await Promise.all(shown.map(async (card): Promise<ProjectFacts> => ({
    card,
    threads: await tracker.rows(card.id),
    lastReply: lastReplyOf(await api.sessions.messagesOnBranch(card.id)),
  })))
  return renderProjects(facts, projects.length - shown.length)
}

export function listedProjects(cards: readonly SessionCard[], exceptId: string): SessionCard[] {
  return cards
    .filter((card) => card.kind === 'project' && !card.archived && !card.deleted && card.id !== exceptId)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function lastReplyOf(messages: readonly FoldedMessage[]): ProjectFacts['lastReply'] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role !== 'assistant' || message.deleted || message.status !== 'completed') continue
    const text = finalTextOf(message).trim()
    if (text.length > 0) return { text, time: message.time }
  }
  return null
}

export function renderProjects(projects: readonly ProjectFacts[], hidden: number): string | null {
  if (projects.length === 0) return null
  const lines = projects.flatMap(projectLines)
  if (hidden > 0) lines.push(`${hidden} more ${hidden === 1 ? 'project' : 'projects'} not listed (only the ${PROJECTS_SHOWN} most recently active are shown)`)
  return lines.join('\n')
}

function projectLines(project: ProjectFacts): string[] {
  const { card, lastReply } = project
  const activity = card.updatedAt === null ? '' : `, last active ${formatLocalTime(card.updatedAt)}`
  return [
    `${projectLabel(card)} (${card.workdir ?? 'no working directory'})${activity}`,
    `  threads: ${threadSummary(project.threads)}`,
    `  last reply: ${lastReply === null ? 'none yet' : `${formatLocalTime(lastReply.time)} ${firstSentence(lastReply.text)}`}`,
  ]
}

function threadSummary(rows: readonly ThreadRow[]): string {
  if (rows.length === 0) return 'none'
  const count = (status: ThreadStatus): number => rows.filter((row) => row.status === status).length
  const blocked = rows
    .filter((row) => row.status === 'blocked')
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((row) => `${shortName(row.ordinal)} blocked: ${clipChars(oneLine(row.reason ?? 'no reason given'), BOARD_REASON_CHARS)}`)
  return [`running ${count('running')}, waiting for approval ${count('waiting-approval')}, blocked ${count('blocked')}, completed ${count('completed')}`, ...blocked].join('; ')
}
