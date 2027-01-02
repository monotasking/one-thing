import { describe, expect, it } from 'vitest'
import type { ProjectedMessage } from '../data/chat-view-types'
import { runFaultOf } from '../data/run-fault'
import type { SidebarThreadRow } from '../data/sessions-sidebar'
import { bookingOf, lastFailedRun, lastSaidAt, runNoticeActs, runNotice, type RunNoticeInput } from './run-notices'

const AT = 1_200_000
const quota = (at = AT, wait = '1h') => runFaultOf({ message: `opencode 返回 429:usage limit reached (5-hour, resets in ${wait})`, providerId: 'opencode', at })
const network = runFaultOf({ message: 'fetch failed', providerId: 'claude', at: AT })

const thread = (id: string, fault: ReturnType<typeof quota>): SidebarThreadRow =>
  ({ id, ordinal: 1, title: `方案 ${id}`, status: 'failed', doing: null, wants: null, reason: null, summary: null, since: null, ending: { outcome: 'failed', runId: `run-${id}`, fault } })

const input = (over: Partial<RunNoticeInput> = {}, ...rows: SidebarThreadRow[]): RunNoticeInput =>
  ({ sessionId: 'p', own: null, since: 0, rows: new Map(rows.map((row) => [row.id, row])), bookings: [], closed: [], ...over })

describe('输入框上方的报错:只说这个会话自己的', () => {
  const own = { runId: 'r1', fault: quota() }

  it('线程停下不在这里出现,几个都一样', () => {
    expect(runNotice(input({}, thread('B', quota()), thread('C', network)))).toBeNull()
  })

  it('自己停下:继续时带上因为同一个原因停下的线程,恢复时间取晚的;别的原因的不带', () => {
    const notice = runNotice(input({ own }, thread('B', quota(AT, '2h')), thread('C', network)))
    expect(notice).toMatchObject({ runId: 'r1', sessionIds: ['p', 'B'], runIds: ['r1', 'run-B'] })
    expect(notice?.fault.resetsAt).toBe(quota(AT, '2h').resetsAt)
  })

  it('上一次说话之前就停下的线程不带', () => {
    expect(runNotice(input({ own, since: AT + 1 }, thread('B', quota())))?.sessionIds).toEqual(['p'])
  })

  it('关掉的、约好的不再出现', () => {
    expect(runNotice(input({ own, closed: ['r1'] }))).toBeNull()
    expect(runNotice(input({ own, bookings: [{ sessionId: 'p', runId: 'r1', at: 9 }] }))).toBeNull()
  })
})

describe('谁算停下了', () => {
  const failed = { id: 'r1', role: 'assistant', content: '', timestamp: 5, failedRun: { runId: 'r1', fault: network } } as ProjectedMessage
  it('只看最后一条;正在写的、后面又有话的不算', () => {
    expect(lastFailedRun([failed])?.runId).toBe('r1')
    expect(lastFailedRun([{ ...failed, isStreaming: true }])).toBeNull()
    expect(lastFailedRun([failed, { id: 'u', role: 'user', content: '再来', timestamp: 6 }])).toBeNull()
  })

  it('线程的回话不算你说过话', () => {
    expect(lastSaidAt([{ id: 'u', role: 'user', content: '开始', timestamp: 3 }, { id: 's', role: 'user', content: '好', timestamp: 8, writtenBy: { kind: 'session', id: 'B' } }])).toBe(3)
  })
})

describe('按钮', () => {
  it('额度:没到恢复时间是恢复后继续,到了就是继续,没有时间也是继续', () => {
    const fault = quota()
    expect(runNoticeActs(fault, AT).main).toBe('book')
    expect(runNoticeActs(fault, fault.resetsAt! + 1).main).toBe('resume')
    expect(runNoticeActs({ ...fault, resetsAt: null }, AT).main).toBe('resume')
  })

  it('输入框下面那行:只说自己约的,取消时连同一起约的线程', () => {
    const rows = new Map(['B', 'C'].map((id) => [id, thread(id, quota())]))
    const bookings = [{ sessionId: 'p', runId: 'a', at: 20 }, { sessionId: 'B', runId: 'b', at: 20 }, { sessionId: 'C', runId: 'c', at: 10 }]
    expect(bookingOf('p', rows, bookings)).toEqual({ at: 20, sessionIds: ['p', 'B'] })
    expect(bookingOf('p', rows, bookings.slice(1))).toBeNull()
  })
})
