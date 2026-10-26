import { useEffect } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { backgroundContract, type BackgroundCommand, type BackgroundContract } from '@onething/contract/background'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import type { BackgroundCommandRow, BackgroundCommandsBackend, BackgroundCommandsSlot, BackgroundCommandTarget } from '../background-commands'
import { createMutation, createQueryFamily, useQuery, type Mutation, type QueryFamily } from '../kernel'
import type { NextStreamFeed } from './environment-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'

/**
 * **新后端那一套后台命令**(10-26;接缝 `../background-commands.ts`,由 `data/backends.ts` 挑)。契约 `background`:
 * `list({sessionId})` 读、`stop({sessionId, number})` 停一条、`clear({sessionId, exitedOnly: true})` 清掉已经退出的。
 *
 * ── 读:一族 query,键 = 会话 id ─────────────────────────────────────────────
 * 谁在看谁 `ensure()`(条的 hook 挂上就确保问过)。后台命令的增减与退出不落会话账本,后端改的是会话环境里那一格
 * (`SessionEnvironment.background`),所以它一变后端就发 `session.environment-changed` —— 收到就标脏那一条(有人在看就
 * 后台补拉、不清屏)。另外三种也标脏:`background.output` 来了一条手里没有的编号(新起的那一条比环境信号先到)、
 * 这条会话的一轮收场(`run/end`,AI 起的命令都在一轮里)、流断过又接上(断线那一段的信号不补,整族标脏)。
 *
 * ── 写 ───────────────────────────────────────────────────────────────────
 *  · 停一条:不乐观(停要等进程真的退出,后端答了再换);成了标脏对账;败了一条通知(后端原话)。
 *  · 清掉已经退出的:乐观先从表里拿掉那几条,再发;败了回滚 + 通知。
 */

export interface NextBackgroundDeps {
  readonly background: () => Promise<ContractClient<BackgroundContract>>
  readonly stream: () => NextStreamFeed
}

const DEFAULT_DEPS: NextBackgroundDeps = {
  background: () => nextApi(backgroundContract),
  stream: nextStream,
}

/** 契约那一行 → 屏幕的形。 */
export function backgroundRowOf(row: BackgroundCommand): BackgroundCommandRow {
  return {
    number: row.number,
    command: row.command,
    outputFile: row.outputFile,
    startedAt: row.startedAt,
    running: row.status === 'running',
    exitCode: row.exitCode,
    signal: row.signal,
    endedAt: row.endedAt,
  }
}

/** 信号载荷里的会话 id 与编号(形状不对答 null)。 */
function outputOf(payload: unknown): { sessionId: string; number: number } | null {
  const value = payload as { sessionId?: unknown; number?: unknown } | null
  return typeof value?.sessionId === 'string' && typeof value.number === 'number' ? { sessionId: value.sessionId, number: value.number } : null
}

function failed(titleKey: 'background.stopFailed' | 'background.clearFailed', error: Error): void {
  notify({ level: 'warn', source: 'session.background', title: t(titleKey), body: error.message, detail: error.message })
}

export class NextBackgroundCommands implements BackgroundCommandsBackend {
  readonly lists: QueryFamily<readonly BackgroundCommandRow[]>
  readonly commands: BackgroundCommandsSlot
  readonly #deps: NextBackgroundDeps
  #offs: Array<() => void> | undefined

  constructor(deps: NextBackgroundDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.lists = createQueryFamily<readonly BackgroundCommandRow[]>('next.background', async (ctx) =>
      (await (await deps.background()).queries.list({ sessionId: ctx.key })).items.map(backgroundRowOf),
    )
    const stop: Mutation<BackgroundCommandTarget, void> = createMutation('next.background.stop', {
      key: ({ sessionId, number }) => `${sessionId}#${number}`,
      run: async ({ sessionId, number }) => {
        await (await deps.background()).commands.stop({ sessionId, number })
      },
      settle: (_result, { sessionId }) => this.lists.invalidate(sessionId),
      onError: (error) => failed('background.stopFailed', error),
    })
    const clearExited: Mutation<{ readonly sessionId: string }, void> = createMutation('next.background.clear', {
      key: ({ sessionId }) => sessionId,
      optimistic: ({ sessionId }) => this.lists.get(sessionId).patch((rows) => rows?.filter((row) => row.running)),
      run: async ({ sessionId }) => {
        await (await deps.background()).commands.clear({ sessionId, exitedOnly: true })
      },
      settle: (_result, { sessionId }) => this.lists.invalidate(sessionId),
      onError: (error) => failed('background.clearFailed', error),
    })
    this.commands = {
      useCommands: (sessionId) => {
        const query = this.lists.get(sessionId)
        useEffect(() => {
          if (!sessionId) return
          this.listen()
          void query.ensure()
        }, [sessionId, query])
        const rows = useQuery(query).data
        return sessionId ? rows : undefined
      },
      stop,
      clearExited,
    }
  }

  /** 订上推送(幂等:订过就不再订)。 */
  listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    const known = (sessionId: string) => this.lists.keys().includes(sessionId)
    this.#offs = [
      stream.onSignal('session.environment-changed', (payload) => {
        const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId
        if (typeof sessionId === 'string' && known(sessionId)) this.lists.invalidate(sessionId)
      }),
      stream.onSignal('background.output', (payload) => {
        const output = outputOf(payload)
        if (!output || !known(output.sessionId)) return
        const rows = this.lists.get(output.sessionId).get().data
        if (!rows?.some((row) => row.number === output.number)) this.lists.invalidate(output.sessionId)
      }),
      stream.onRecord((sessionId, record) => {
        if (record.type === 'run/end' && known(sessionId)) this.lists.invalidate(sessionId)
      }),
      stream.onReady(({ first }) => {
        if (!first) this.lists.invalidate()
      }),
    ]
  }

  /** 退订、整族归零(热更与测试用)。 */
  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.lists.reset()
  }
}
