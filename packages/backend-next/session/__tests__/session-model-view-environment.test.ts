import { describe, expect, it } from 'vitest'
import { foldAll } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { TurnBlock } from '@onething/contract/stages'
import { changedBlocks } from '../session-context-update.js'
import { lastShownEnvironment, modelHistoryOf } from '../session-model-view.js'
import { sessionCoreTexts } from './session-core-texts.js'

const texts = await sessionCoreTexts()

const head = [
  { seq: 1, time: 1, type: 'ledger/opened', data: { ledger: 'session', version: 1, id: 's' } },
  { seq: 2, time: 2, type: 'session/created', data: { kind: 'coding', workdir: '/w', providerId: 'p', modelId: 'm' } },
]
const user = (seq: number, id: string) => ({ seq, time: seq, type: 'message/user', data: { id, branchId: 'main', content: id, attachments: [], source: 'user' } })
const run = (seq: number, runId: string, userMessageId: string, environment: { turn?: readonly TurnBlock[]; blocks: readonly TurnBlock[] }) =>
  ({ seq, time: seq, type: 'run/start', data: { runId, branchId: 'main', userMessageId, providerId: 'p', modelId: 'm', environmentHash: 'e', environment } })
const foldOf = (records: readonly unknown[]) => foldAll('s', [...head, ...records] as readonly SealedSessionRecord[])
const reminders = (records: readonly unknown[]) =>
  modelHistoryOf(foldOf(records), 'main', texts).filter((message) => message.role === 'system').map((message) => ({ id: message.id, text: (message.content[0] as { text: string }).text }))

const workdir = { key: 'workdir', text: '/w' }
const date = { key: 'date', text: '2026-12-04' }

describe('环境块的差分', () => {
  it('没有上一次时全发;和上一次逐格比,变了的与新出现的按这一次的次序,消失的按上一次的次序写 (removed);引用按哈希比', () => {
    expect(changedBlocks(null, [workdir, date])).toEqual([workdir, date])
    expect(changedBlocks([workdir, date], [workdir, date])).toEqual([])
    expect(changedBlocks([workdir, date, { key: 'mcp', text: 'a' }], [{ key: 'date', text: '2026-12-05' }, { key: 'theme', text: 'dark' }, workdir])).toEqual([
      { key: 'date', text: '2026-12-05' }, { key: 'theme', text: 'dark' }, { key: 'mcp', text: '(removed)' },
    ])
    const blob = (hash: string) => ({ key: 'big', text: { ref: { hash, bytes: 70_000 } } })
    expect(changedBlocks([blob('h1')], [blob('h1')])).toEqual([])
    expect(changedBlocks([blob('h1')], [blob('h2')])).toEqual([blob('h2')])
  })
})

describe('上一次发给模型的环境', () => {
  it('是这条分支上视图真会插进历史的最后一份的 turn;块是空的那一轮视图不插,也不算', () => {
    const records = [
      user(3, 'u1'), run(4, 'r1', 'u1', { turn: [workdir, date], blocks: [workdir, date, { key: 'attached', text: 'a.png' }] }),
      user(5, 'u2'), run(6, 'r2', 'u2', { turn: [workdir, date], blocks: [] }),
    ]
    expect(lastShownEnvironment(foldOf(records), 'main')).toEqual([workdir, date])
    expect(reminders(records).map((reminder) => reminder.id)).toEqual(['r1#environment'])
  })

  it('同一条用户消息有几次 run 时,视图插第一份非空的,「上一次」也按它', () => {
    const records = [
      user(3, 'u1'),
      run(4, 'r1', 'u1', { turn: [workdir], blocks: [workdir] }),
      run(5, 'r2', 'u1', { turn: [{ key: 'workdir', text: '/x' }], blocks: [{ key: 'workdir', text: '/x' }] }),
    ]
    expect(lastShownEnvironment(foldOf(records), 'main')).toEqual([workdir])
    expect(reminders(records)).toEqual([{ id: 'r1#environment', text: '<system-reminder>\nworkdir: /w\n</system-reminder>' }])
  })

  it('没有 turn 的旧记录算「不知道上一次」;压缩切掉了发过的那一段也一样', () => {
    expect(lastShownEnvironment(foldOf([user(3, 'u1'), run(4, 'r1', 'u1', { blocks: [workdir, date] })]), 'main')).toBeNull()
    const compacted = [
      user(3, 'u1'), run(4, 'r1', 'u1', { turn: [workdir], blocks: [workdir] }),
      { seq: 5, time: 5, type: 'session/compacted', data: { throughMessageId: 'r1', summary: '摘要', by: 'ext:history-compact' } },
    ]
    expect(lastShownEnvironment(foldOf(compacted), 'main')).toBeNull()
    expect(lastShownEnvironment(foldOf([...compacted, user(6, 'u2'), run(7, 'r2', 'u2', { turn: [date], blocks: [date] })]), 'main')).toEqual([date])
  })
})
