import type { ContractClient } from '@onething/client-next/client-next-client'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import type { SessionEnvironment } from '@onething/contract/stages'
import { createQueryFamily, type QueryFamily } from '../kernel'
import { nextApi } from './next-connection'
import type { NextStream } from './next-stream'

/**
 * **新后端下「这条会话的环境」那一格**(S4-b 笔 8;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 8)。
 *
 * `session.environment` 答的是下一轮开跑时会用的那一份:模型(会话没指定时就是后端的缺省那一对)、空间、思考档……
 * 药丸上写「此刻跑的是谁」、读数环要哪一家的窗口,读的都是它 —— 会话卡片上的 `providerId` / `modelId` 只记用户
 * 换过的那一对,没换过是空的,写不出缺省模型的名字。
 *
 * 一族 query,键 = 会话 id;谁在看谁 `ensure()`(`next/models-next.ts` 的读法挂上就确保问过)。三种推送标脏
 * (有人在看就后台补拉、不清屏;没人看只留脏标记):
 *  · 信号 `session.environment-changed`(契约说它只带 sessionId,收到要自己再问一次);
 *  · 账本记录 `session/model-changed`:后端的环境是**用到时才重算**的,没人问它就不发上面那个信号 ——
 *    别处(CLI、另一扇窗)换了模型,这里得自己知道该再问;
 *  · 流断过又接上(`ready` 且不是第一次):断线那一段的信号不补,整族标脏。
 *
 * 新后端的数据层只在 `data/backends.ts` 挑中新实现时才造它(用到才造,import 不做事)。
 */

/** 这一格要的流的那几口(测试换成假的)。 */
export type NextStreamFeed = Pick<NextStream, 'onRecord' | 'onSignal' | 'onReady'>

/** 信号载荷里的会话 id(载荷形状不对就是空串,不认)。 */
function sessionIdOf(payload: unknown): string {
  const id = (payload as { sessionId?: unknown } | null)?.sessionId
  return typeof id === 'string' ? id : ''
}

export class NextEnvironments {
  readonly query: QueryFamily<SessionEnvironment>
  /** 订着的那几条推送的退订;没订 = 空。 */
  #offs: Array<() => void> = []

  constructor(api: () => Promise<ContractClient<SessionContract>> = () => nextApi(sessionContract)) {
    this.query = createQueryFamily<SessionEnvironment>('next.environment', async (ctx) =>
      (await api()).queries.environment({ sessionId: ctx.key }),
    )
  }

  /** 订上三种推送(幂等:订过就不再订)。 */
  listen(stream: NextStreamFeed): void {
    if (this.#offs.length > 0) return
    this.#offs = [
      stream.onSignal('session.environment-changed', (payload) => {
        const sessionId = sessionIdOf(payload)
        if (sessionId) this.query.invalidate(sessionId)
      }),
      stream.onRecord((sessionId, record) => {
        if (record.type === 'session/model-changed') this.query.invalidate(sessionId)
      }),
      stream.onReady(({ first }) => {
        if (!first) this.query.invalidate()
      }),
    ]
  }

  /** 退订、整族归零。 */
  reset(): void {
    for (const off of this.#offs) off()
    this.#offs = []
    this.query.reset()
  }
}
