import { describe, expect, it } from 'vitest'
import type { ProjectedMessage } from '../data/chat-view-types'
import { runFaultOf } from '../data/run-fault'
import type { SidebarThreadRow } from '../data/sessions-sidebar'
import { bookingOf, lastFailedRun, lastSaidAt, runNoticeActs, runNotices, type RunNoticeInput } from './run-notices'

const AT = 1_200_000
const quota = (at = AT, wait = '1h') => runFaultOf({ message: `opencode 返回 429:usage limit reached (5-hour, resets in ${wait})`, providerId: 'opencode', at })
const network = runFaultOf({ message: 'fetch failed', providerId: 'claude', at: AT })

const thread = (id: string, fault: ReturnType<typeof quota>): SidebarThreadRow =>
  ({ id, ordinal: 1, title: `方案 ${id}`, status: 'failed', doing: null, wants: null, reason: null, summary: null, since: null, ending: { outcome: 'failed', runId: `run-${id}`, fault } })

const input = (over: Partial<RunNoticeInput> = {}, ...rows: SidebarThreadRow[]): RunNoticeInput =>
  ({ sessionId: 'p', own: null, since: 0, rows: new Map(rows.map((row) => [row.id, row])), bookings: [], closed: [], ...over })

describe('输入框上方的报错:一个原因一行', () => {
  it('主会话和线程因为同一个原因停下:合成一行,恢复时间取晚的', () => {
    const [notice, ...rest] = runNotices(input({ own: { runId: 'r1', fault: quota() } }, thread('B', quota(AT, '2h'))))
    expect(rest).toEqual([])
    expect(notice).toMatchObject({ here: true, threads: ['方案 B'], sessionIds: ['p', 'B'], runIds: ['r1', 'run-B'] })
    expect(notice.fault.resetsAt).toBe(quota(AT, '2h').resetsAt)
  })

  it('两个原因两行', () => {
    expect(runNotices(input({}, thread('B', quota()), thread('C', network))).map((notice) => notice.key)).toEqual(['quota:opencode', 'network:claude'])
  })

  it('关掉的、约好的、之后又说过话的都不再出现', () => {
    const own = { runId: 'r1', fault: quota() }
    expect(runNotices(input({ own, closed: ['r1'] }))).toEqual([])
    expect(runNotices(input({ own, bookings: [{ sessionId: 'p', runId: 'r1', at: 9 }] }))).toEqual([])
    expect(runNotices(input({ since: AT + 1 }, thread('B', quota())))).toEqual([])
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
    expect(lastSaidAt([{ id: 'u', role: 'user', content: '开始', timestamp: 3 }, { id: 's', role: 'user', content: '好', timestamp: 8, sentBy: 'B' }])).toBe(3)
  })
})

describe('按钮', () => {
  it('额度:没到恢复时间是恢复后继续,到了就是继续,没有时间也是继续', () => {
    const fault = quota()
    expect(runNoticeActs(fault, AT).main).toBe('book')
    expect(runNoticeActs(fault, fault.resetsAt! + 1).main).toBe('resume')
    expect(runNoticeActs({ ...fault, resetsAt: null }, AT).main).toBe('resume')
  })

  it('输入框下面那行:取最早的一个,取消时一起取消', () => {
    const rows = new Map([['B', thread('B', quota())]])
    const bookings = [{ sessionId: 'p', runId: 'a', at: 20 }, { sessionId: 'B', runId: 'b', at: 10 }, { sessionId: '别处', runId: 'c', at: 1 }]
    expect(bookingOf('p', rows, bookings)).toEqual({ at: 10, sessionIds: ['p', 'B'] })
    expect(bookingOf('p', rows, [])).toBeNull()
  })
})
