import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { PermissionCard } from '@onething/contract/session'
import { foldAll, type FoldedPermission } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { describe, expect, it } from 'vitest'
import { orphanAsksOf } from '../../content/permission/PermissionSlot'
import { t } from '../../i18n'
import { NO_PERMISSION_ASKS, type PermissionAsk } from '../permission-ask'
import { foldedView } from './folded-view'
import { effectTypeOf, nextDecisionOf, permissionLane, respondFailureText, type PermissionFacts } from './permission-lane'

/**
 * 新后端的审批车道(S4-b 笔 10,纯函数):哪几张上车道、长什么样、身份稳不稳、卡上那颗键换成新契约的哪个词、
 * 答不出去时说哪句话。机器那一侧(问 `pendingPermissions`、答卡、收尾)在 `chat-machine-next.test.ts`。
 */

const FIXTURES = path.resolve(__dirname, '../../../../../packages/contract/__fixtures__/ledger-v1')

function records(name: string): SealedSessionRecord[] {
  return readFileSync(path.join(FIXTURES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SealedSessionRecord)
}

function waiting(over: Partial<FoldedPermission> = {}): FoldedPermission {
  return { requestId: 'p1', runId: 'r1', toolCallId: 't1', title: 'echo hi', effects: ['shell_exec'], decision: null, by: null, ...over }
}

function card(over: Partial<PermissionCard> = {}): PermissionCard {
  return { sessionId: 's', runId: 'r1', requestId: 'p1', toolCallId: 't1', title: 'echo hi', effects: ['shell_exec'], alwaysLabel: '`echo` 这类以后不问(本项目)', ...over }
}

function facts(over: Partial<{ cards: Map<string, PermissionCard>; checked: Set<string>; answering: PermissionFacts['answering'] }> = {}): PermissionFacts {
  return { cards: over.cards ?? new Map(), checked: over.checked ?? new Set(), answering: over.answering ?? new Map() }
}

const R1: ReadonlySet<string> = new Set(['r1'])

describe('permission-lane:哪几张上车道', () => {
  it('卡出现:问过之前不上(第三颗不许事后插进来挤开「拒绝」);问回来是那张卡的说法与「以后不问」那一颗的字,键是调用 id', () => {
    expect(permissionLane([waiting()], R1, facts(), NO_PERMISSION_ASKS)).toBe(NO_PERMISSION_ASKS)
    const lane = permissionLane([waiting({ title: '账本里的标题' })], R1, facts({ cards: new Map([['p1', card()]]) }), NO_PERMISSION_ASKS)
    expect(lane).toEqual({
      t1: {
        toolCallId: 't1',
        permissionId: 'p1',
        title: 'echo hi',
        type: 'bash',
        permissionQueued: false,
        canRespond: true,
        toolAlways: { label: '`echo` 这类以后不问(本项目)' },
      },
    })
  })

  it('问不到(或问的时候它已不在等)也照画:说法用账本里的标题,没有「以后不问」那一颗', () => {
    const lane = permissionLane([waiting({ title: '账本里的标题' })], R1, facts({ checked: new Set(['p1']) }), NO_PERMISSION_ASKS)
    expect(lane.t1).toMatchObject({ title: '账本里的标题', toolAlways: { label: null }, canRespond: true })
  })

  it('答掉 / 别处答掉:折账里 decision 有了值(人点的、渠道回的、超时收的都一样)就不在车道上', () => {
    const known = facts({ cards: new Map([['p1', card()]]) })
    for (const by of ['user', 'ext:wechat', 'timeout', 'aborted']) {
      expect(permissionLane([waiting({ decision: 'allow', by })], R1, known, NO_PERMISSION_ASKS)).toBe(NO_PERMISSION_ASKS)
    }
  })

  it('答出去了、等收尾:卡上是「已答」那一档(答了哪一下),键不再能点', () => {
    const lane = permissionLane([waiting()], R1, facts({ cards: new Map([['p1', card()]]), answering: new Map([['p1', 'always']]) }), NO_PERMISSION_ASKS)
    expect(lane.t1).toMatchObject({ answered: 'always', canRespond: false })
  })

  it('只画在屏上那几轮的卡:别的分支上那一轮的卡不上车道', () => {
    const known = facts({ cards: new Map([['p1', card()]]) })
    expect(permissionLane([waiting()], new Set(['r9']), known, NO_PERMISSION_ASKS)).toBe(NO_PERMISSION_ASKS)
  })

  it('同一次调用同时两张在等:只上先问的那张', () => {
    const lane = permissionLane(
      [waiting(), waiting({ requestId: 'p2', title: '第二问' })],
      R1,
      facts({ checked: new Set(['p1', 'p2']) }),
      NO_PERMISSION_ASKS,
    )
    expect(Object.values(lane).map((ask) => ask.permissionId)).toEqual(['p1'])
  })
})

describe('permission-lane:没有 toolCallId 的卡', () => {
  it('键是 requestId,在消息里找不到调用 → 由 OrphanPermissions 画在消息列末尾;有调用 id 的那张留在工具卡里', () => {
    const base = records('tool-and-permission').slice(0, 6)
    const extra = record(7, 'permission/asked', { runId: 'r1', requestId: 'p-ext', title: '扩展要动一下', effects: ['session_write'] })
    const fold = foldAll('tool', [...base, extra])
    const view = foldedView(fold)
    const lane = permissionLane(fold.permissions, view.shownRuns, facts({ checked: new Set(['p1', 'p-ext']) }), NO_PERMISSION_ASKS)
    expect(Object.keys(lane)).toEqual(['t1', 'p-ext'])
    expect(lane['p-ext']).toMatchObject({ toolCallId: 'p-ext', permissionId: 'p-ext', type: 'session_message' })
    expect(orphanAsksOf(lane, view.messages).map((ask) => ask.permissionId)).toEqual(['p-ext'])
    // 它在等,它那一轮就在跑 —— 屏上最后一条就是这一轮,所以「消息列末尾」就是「这一轮末尾」。
    expect(view.activeMessageId).toBe('r1')
    expect(view.messages.at(-1)?.id).toBe('r1')
  })
})

describe('permission-lane:身份稳定', () => {
  it('什么都没变就交回上一条车道;只变一张时另一张还是原来那个对象;空了是那张恒等的空表', () => {
    const known = facts({ cards: new Map([['p1', card()], ['p2', card({ requestId: 'p2', toolCallId: 't2' })]]) })
    const list = [waiting(), waiting({ requestId: 'p2', toolCallId: 't2' })]
    const first = permissionLane(list, R1, known, NO_PERMISSION_ASKS)
    expect(permissionLane(list, R1, known, first)).toBe(first)
    const answeringOne = facts({ cards: known.cards as Map<string, PermissionCard>, answering: new Map([['p2', 'once']]) })
    const second = permissionLane(list, R1, answeringOne, first)
    expect(second).not.toBe(first)
    expect(second.t1).toBe(first.t1)
    expect(second.t2).toMatchObject({ answered: 'once' })
    expect(permissionLane([], R1, known, second)).toBe(NO_PERMISSION_ASKS)
  })
})

describe('permission-lane:卡上的字与键', () => {
  it('效果名换成卡上那一格的旧效果类;认不出的原样交,没有就是空串', () => {
    expect(effectTypeOf(['shell_exec'])).toBe('bash')
    expect(effectTypeOf(['fs_write'])).toBe('file_write')
    expect(effectTypeOf(['fs_read'])).toBe('read')
    expect(effectTypeOf(['mcp_call'])).toBe('mcp')
    expect(effectTypeOf(['something_new'])).toBe('something_new')
    expect(effectTypeOf([])).toBe('')
  })

  it('三颗键换成新契约的词:允许一次 → allow、拒绝 → deny、「以后不问」→ always(只在工具给了说法时);别的几档不发', () => {
    const offered: PermissionAsk = { toolCallId: 't1', permissionId: 'p1', title: 'x', type: 'bash', permissionQueued: false, canRespond: true, toolAlways: { label: '以后不问' } }
    const bare: PermissionAsk = { ...offered, toolAlways: { label: null } }
    expect(nextDecisionOf('once', offered)).toBe('allow')
    expect(nextDecisionOf('reject', offered)).toBe('deny')
    expect(nextDecisionOf('always', offered)).toBe('always')
    expect(nextDecisionOf('always', bare)).toBeUndefined()
    expect(nextDecisionOf('session', offered)).toBeUndefined()
    expect(nextDecisionOf('workdir', offered)).toBeUndefined()
    expect(nextDecisionOf('reject-always', offered)).toBeUndefined()
  })

  it('答不出去时那句人话:认得出的具名错误换成一句话,别的照抄原话', () => {
    expect(respondFailureText({ code: 'NO_PENDING_PERMISSION', message: '没有这张待答的卡:p1' })).toBe(t('chat.nextPermissionGone'))
    expect(respondFailureText({ code: 'ALWAYS_NOT_OFFERED', message: '…allow 或 deny' })).toBe(t('chat.nextPermissionNoAlways'))
    expect(respondFailureText({ code: 'SESSION_NOT_FOUND', message: '没有这个会话' })).toBe(t('chat.nextPermissionSessionGone'))
    expect(respondFailureText(new Error('连不上后端:http://127.0.0.1:1'))).toBe('连不上后端:http://127.0.0.1:1')
  })
})

function record(seq: number, type: string, data: Record<string, unknown>): SealedSessionRecord {
  return { seq, time: 2000 + seq, type, data } as SealedSessionRecord
}
