import type { SessionMeta } from '@shared/ipc/chat'
import { buildProjects, toSessionSummary } from '../../expose/projection'
import { configureSessionsPort } from '../sessions-port'
import {
  chaptersQuery,
  markersQuery,
  messagesQuery,
  sessionsQuery,
  useSessionsSource,
} from '../sessions-source'
import type { ListFacts } from '../../expose/transitions'
import type {
  SessionChapter,
  SessionMarker,
  SessionPreviewMessage,
  SessionSummary,
} from '../../expose/types'


export const NOW = new Date('2026-08-29T14:30:00').getTime()

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const ONETHING_DIR = '/Users/dev/code/start-electron'
export const TRANSREADER_DIR = '/Users/dev/code/transreader'

function meta(partial: Partial<SessionMeta> & Pick<SessionMeta, 'id' | 'name' | 'updatedAt'>): SessionMeta {
  return { createdAt: partial.updatedAt, ...partial }
}

export const SESSION_META: SessionMeta[] = [
  meta({
    id: 'os-provider',
    name: '重构 provider 抽象',
    updatedAt: NOW - 8 * MINUTE,
    workingDirectory: ONETHING_DIR,
    previewText: '把 provider 的能力判定收敛到一处',
    lastModel: 'claude-opus-5',
    agentId: 'reviewer',
    lastMessagePreview: '那就把三处读取点合成同一个判定函数',
    messageCount: 42,
  }),
  meta({
    id: 'os-compact',
    name: '上下文压缩早触发排查',
    updatedAt: NOW - 3 * HOUR,
    workingDirectory: ONETHING_DIR,
    previewText: '为什么开了 goal 之后压缩会提前触发',
    lastModel: 'deepseek-chat',
    agentId: 'default',
    messageCount: 1,
  }),
  meta({
    id: 'os-expose',
    name: '会话总览 Exposé 设计',
    updatedAt: NOW - DAY - HOUR,
    workingDirectory: `${ONETHING_DIR}/`,
    previewText: '会话总览要做成 Exposé 那样',
  }),
  meta({
    id: 'os-toolkit',
    name: 'toolkit 重建',
    updatedAt: NOW - 3 * DAY,
    workingDirectory: ONETHING_DIR,
    previewText: '工具系统要推翻重来',
    isPinned: true,
  }),
  meta({
    id: 'tr-menubar',
    name: '菜单栏翻译窗',
    updatedAt: NOW - 2 * DAY,
    workingDirectory: TRANSREADER_DIR,
    previewText: '菜单栏那个窗口太小了',
  }),
  meta({
    id: 'tr-flask',
    name: 'Flask 端口冲突',
    updatedAt: NOW - 20 * DAY,
    workingDirectory: TRANSREADER_DIR,
    previewText: '15487 被别的进程占了',
  }),
  meta({
    id: 'rm-release',
    name: '发版房',
    kind: 'room',
    room: { memberAgentIds: ['a', 'b'] },
    updatedAt: NOW - 40 * MINUTE,
    workingDirectory: ONETHING_DIR,
    previewText: '这一批什么时候发',
  }),
  meta({
    id: 'dm-ying',
    name: '和 Ying 的私聊',
    kind: 'room',
    room: { memberAgentIds: ['ying'], dm: true },
    updatedAt: NOW - 5 * HOUR,
    previewText: '帮我看一眼这段',
  }),
  meta({
    id: 'lo-notes',
    name: '随手记',
    updatedAt: NOW - 9 * DAY,
    previewText: '记一下今天的三件事',
  }),
  meta({
    id: 'sw-pair',
    name: 'reviewer ⇄ writer',
    kind: 'room',
    room: { memberAgentIds: ['reviewer', 'writer'], dm: true },
    updatedAt: NOW - 50 * MINUTE,
    previewText: '这段改完你再看一眼',
  }),
  meta({
    id: 'wk-verify',
    name: 'V2-3:全链路验收',
    kind: 'work',
    collab: { roomSessionId: 'rm-release', taskId: 'task-3' },
    updatedAt: NOW - 45 * MINUTE,
    workingDirectory: ONETHING_DIR,
    previewText: '按验收单跑一遍',
  }),
  meta({
    id: 'ag-xiaoli',
    name: '小李',
    kind: 'agent',
    collab: { roomSessionId: 'rm-release' },
    updatedAt: NOW - 55 * MINUTE,
    previewText: '房里的分工我先跑一遍',
  }),
  meta({
    id: 'wk-orphan',
    name: '孤儿派工',
    kind: 'work',
    collab: { roomSessionId: 'rm-gone' },
    updatedAt: NOW - 2 * HOUR,
    previewText: '房间已经没了,活还在',
  }),
]

export const AGENT_SESSION_META: SessionMeta = meta({
  id: 'agent-exec-1',
  name: '发版房 · reviewer',
  kind: 'agent',
  updatedAt: NOW - 30 * MINUTE,
  workingDirectory: ONETHING_DIR,
  previewText: '按房里的分工先跑一遍',
})

export const SESSIONS: SessionSummary[] = SESSION_META.map(toSessionSummary)
export const PROJECTS = buildProjects(SESSIONS)

export const FACTS: ListFacts = { sessions: SESSIONS, now: NOW }

export const CHAPTERS: Record<string, SessionChapter[]> = {
  'os-provider': [
    {
      id: 'seg-1',
      title: '摸清三处读取点',
      detail: '请求装配读 capabilities.output,徽标读 modalities。',
      kind: 'task',
      startMessageId: 'm1',
    },
    {
      id: 'seg-2',
      title: '抽成一个判定函数',
      detail: '三处都改成调同一个纯函数。',
      kind: 'question',
      startMessageId: 'm3',
    },
  ],
}

export function seedSessionsSource(
  overrides: Partial<{
    sessions: SessionSummary[]
    chapters: Record<string, SessionChapter[]>
    messages: Record<string, SessionPreviewMessage[]>
    markers: Record<string, SessionMarker[]>
    phase: 'initial' | 'ready'
  }> = {},
): void {
  const sessions = overrides.sessions ?? SESSIONS
  const projects = buildProjects(sessions)
  sessionsQuery.reset()
  if ((overrides.phase ?? 'ready') === 'ready') sessionsQuery.patch(sessions)
  useSessionsSource.setState({ sessions, projects })
  chaptersQuery.reset()
  messagesQuery.reset()
  markersQuery.reset()
  seedSessionCaches(overrides)
}

export function seedSessionCaches(
  caches: Partial<{
    chapters: Record<string, SessionChapter[]>
    messages: Record<string, SessionPreviewMessage[]>
    markers: Record<string, SessionMarker[]>
  }> = {},
): void {
  for (const [id, value] of Object.entries(caches.chapters ?? {})) chaptersQuery.get(id).patch(value)
  for (const [id, value] of Object.entries(caches.messages ?? {})) messagesQuery.get(id).patch(value)
  for (const [id, value] of Object.entries(caches.markers ?? {})) markersQuery.get(id).patch(value)
}

export async function seedSessionsFailure(
  error: string,
  sessions: SessionSummary[] = [],
): Promise<void> {
  seedSessionsSource({ sessions, phase: sessions.length > 0 ? 'ready' : 'initial' })
  configureSessionsPort({
    ready: async () => undefined,
    listMeta: async () => ({ success: false, error }),
    getSegments: async () => ({ success: true, segments: [] }),
    getMessagesPage: async () => ({ success: true, messages: [] }),
    getUserMarkers: async () => ({ success: true, markers: [] }),
    create: async () => ({ success: false, error: 'not stubbed' }),
    updateWorkingDirectory: async () => ({ success: true }),
    updatePin: async () => ({ success: true }),
    rename: async () => ({ success: true }),
    delete: async () => ({ success: true }),
    onSessionEvent: () => () => undefined,
    onSessionLifecycle: () => () => undefined,
  })
  await sessionsQuery.refetch()
}
