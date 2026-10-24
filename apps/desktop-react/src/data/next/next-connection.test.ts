import { afterEach, describe, expect, it } from 'vitest'
import {
  connectNext,
  hostAddressFeed,
  onNextConnectionChange,
  probeNextBackend,
  resetNextConnection,
  whenNextConnected,
  type NextAddress,
  type NextAddressFeed,
} from './next-connection'

/**
 * 这台壳与新后端之间那一条线跟着后端换地址(S4-b 笔 4):崩溃重拉之后端口与 token 都换了,主进程把此刻的地址放在
 * 后端状态的 `connection` 一格里推过来;地址或 token 变了才换一只 `Transport`、告诉订阅者,之后的调用打到新地址。
 */

type HostWindow = { onethingHost?: Record<string, unknown> }

afterEach(() => {
  resetNextConnection()
  delete (window as unknown as HostWindow).onethingHost
})

function recordingFetch() {
  const hits: string[] = []
  const fetch: typeof globalThis.fetch = async (url, init) => {
    hits.push(`${String(url)} ${new Headers(init?.headers).get('authorization')}`)
    return new Response(JSON.stringify({ contracts: ['session'] }), { status: 200 })
  }
  return { fetch, hits }
}

describe('next-connection:跟着后端换地址', () => {
  it('同一份地址再来不动;地址或 token 变了才换传输、告诉订阅者;之后的调用打到新地址、带新 token', async () => {
    const { fetch, hits } = recordingFetch()
    let push!: (address: NextAddress) => void
    const feed: NextAddressFeed = (listener) => {
      push = listener
      return () => undefined
    }
    const first = connectNext({ baseUrl: 'http://127.0.0.1:1001', token: 'a', fetch, follow: feed })
    const moves: string[] = []
    onNextConnectionChange((connection) => moves.push(`${connection.baseUrl} ${connection.token}`))

    push({ baseUrl: 'http://127.0.0.1:1001', token: 'a' })
    expect(moves).toEqual([])
    expect(await whenNextConnected()).toBe(first)

    push({ baseUrl: 'http://127.0.0.1:2002', token: 'b' })
    expect(moves).toEqual(['http://127.0.0.1:2002 b'])
    const moved = await whenNextConnected()
    expect(moved).not.toBe(first)
    expect(moved.transport).not.toBe(first.transport)
    await probeNextBackend()
    expect(hits.at(-1)).toBe('http://127.0.0.1:2002/api/backend/status Bearer b')

    push({ baseUrl: 'http://127.0.0.1:2002', token: 'c' })
    expect(moves).toEqual(['http://127.0.0.1:2002 b', 'http://127.0.0.1:2002 c'])
  })

  it('再连一次换掉上一次的订阅;follow: null 不订', () => {
    let subscribed = 0
    let unsubscribed = 0
    const feed: NextAddressFeed = () => {
      subscribed += 1
      return () => void (unsubscribed += 1)
    }
    connectNext({ baseUrl: 'http://127.0.0.1:1', token: 'a', follow: feed })
    connectNext({ baseUrl: 'http://127.0.0.1:1', token: 'a', follow: feed })
    expect([subscribed, unsubscribed]).toEqual([2, 1])
    connectNext({ baseUrl: 'http://127.0.0.1:1', token: 'a', follow: null })
    expect([subscribed, unsubscribed]).toEqual([2, 2])
  })

  it('缺省来源:订主进程推的后端状态里 connection 那一格,外加问一次此刻的(推送可能早于订上);没有 connection 的推送不算', async () => {
    const pushes: Array<(state: unknown) => void> = []
    ;(window as unknown as HostWindow).onethingHost = {
      clientAction: async (action: { kind: string }) =>
        action.kind === 'backendStatus' ? { phase: 'running', connection: { baseUrl: 'http://127.0.0.1:3003', token: 'asked' } } : { ok: false },
      onBackendState: (handler: (state: unknown) => void) => {
        pushes.push(handler)
        return () => undefined
      },
    }
    const got: NextAddress[] = []
    const stop = hostAddressFeed((address) => got.push(address))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(got).toEqual([{ baseUrl: 'http://127.0.0.1:3003', token: 'asked' }])
    pushes[0]!({ phase: 'restarting' })
    pushes[0]!({ phase: 'running', connection: { baseUrl: 'http://127.0.0.1:4004', token: 'pushed' } })
    expect(got.at(-1)).toEqual({ baseUrl: 'http://127.0.0.1:4004', token: 'pushed' })
    expect(got).toHaveLength(2)
    stop()
  })
})
