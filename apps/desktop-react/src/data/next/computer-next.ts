import type { ContractClient } from '@onething/client-next/client-next-client'
import { computerContract, type ComputerContract } from '@onething/contract/computer'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { createMutation, createQuery, messageOf, type Mutation, type Query } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'


/** 此刻是哪个会话在操控电脑、操控的是哪个 app(扩展 computer 的租约)。 */
export interface ComputerHolder {
  readonly sessionId: string
  readonly app: string | null
  /** 设置 computer.miniWindow:有会话在操控时要不要自动弹出操控小窗口(旧后端不交,当 true)。 */
  readonly miniWindow: boolean
  /** 设置 computer.screenCursor:把 onething 的鼠标也画到真屏幕上(第四期,缺省关;旧后端不交,当 false)。 */
  readonly screenCursor: boolean
}

export interface NextComputerDeps {
  readonly computer: () => Promise<ContractClient<ComputerContract>>
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => Pick<NextStream, 'onSignal' | 'onReady'>
}

const DEFAULT_DEPS: NextComputerDeps = { computer: () => nextApi(computerContract), session: () => nextApi(sessionContract), stream: nextStream }

export function holderOfSignal(payload: unknown): ComputerHolder | null {
  const { holder, app, miniWindow, screenCursor } = (payload ?? {}) as { holder?: unknown; app?: unknown; miniWindow?: unknown; screenCursor?: unknown }
  return typeof holder === 'string' && holder !== '' ? { sessionId: holder, app: typeof app === 'string' ? app : null, miniWindow: miniWindow !== false, screenCursor: screenCursor === true } : null
}

/**
 * 「正在操控 某 app」那一格的数据:首读 computer.status,之后跟着信号 computer.status 就地改;
 * 停止 = 中止占着电脑的那个会话正在跑的那一轮(那一轮收场时扩展会还租约、再发一次信号)。
 * 没装电脑操控扩展时查询答错,当作没人在操控。
 */
export class NextComputerHolder {
  readonly #deps: NextComputerDeps
  readonly holder: Query<ComputerHolder | null>
  readonly stop: Mutation<{ readonly sessionId: string }, void>
  #offs: Array<() => void> | undefined

  constructor(deps: NextComputerDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.holder = createQuery<ComputerHolder | null>('next.computer.holder', async () => {
      this.#listen()
      try {
        const { status } = await (await deps.computer()).queries.status({})
        return status.holder === null ? null : { sessionId: status.holder.sessionId, app: status.holder.app, miniWindow: status.miniWindow, screenCursor: status.screenCursor }
      } catch {
        return null
      }
    })
    this.stop = createMutation('next.computer.stop', {
      key: (input) => input.sessionId,
      run: async (input) => {
        await (await deps.session()).commands.abort({ sessionId: input.sessionId })
      },
      onError: (error) => {
        const failure = messageOf(error)
        notify({ level: 'error', source: 'computer', title: t('notify.abortFailed'), body: failure, detail: failure })
      },
    })
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('computer.status', (payload) => { this.holder.patch(holderOfSignal(payload)) }),
      stream.onReady(({ first }) => { if (!first) this.holder.invalidate() }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
  }
}
