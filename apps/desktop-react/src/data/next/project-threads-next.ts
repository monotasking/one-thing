import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import { messageOf } from '../kernel'
import type { ProjectThreadsBackend } from '../project-threads'
import type { SidebarOutcome } from '../sessions-sidebar'
import { nextApi } from './next-connection'

export interface NextProjectThreadsDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
}

const DEFAULT_DEPS: NextProjectThreadsDeps = { session: () => nextApi(sessionContract) }

export const APPROVAL_CHANGED = 'APPROVAL_CHANGED'

function failed(error: unknown): SidebarOutcome {
  return { ok: false, code: error instanceof ContractError ? error.code : null, message: messageOf(error) }
}

export class NextProjectThreads implements ProjectThreadsBackend {
  readonly #deps: NextProjectThreadsDeps

  constructor(deps: NextProjectThreadsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  async setStatus(threadId: string, state: 'completed' | 'reopened'): Promise<SidebarOutcome> {
    try {
      const session = await this.#deps.session()
      if (state === 'completed') await session.commands.exit({ sessionId: threadId, ok: true })
      else await session.commands.reopen({ sessionId: threadId })
      return { ok: true }
    } catch (error) {
      return failed(error)
    }
  }

  async answer(threadId: string, title: string | null, decision: 'allow' | 'deny'): Promise<SidebarOutcome> {
    try {
      const session = await this.#deps.session()
      const cards = await session.queries.pendingPermissions({ sessionId: threadId })
      const card = cards.find((one) => one.title.trim() === title)
      if (card === undefined) return { ok: false, code: APPROVAL_CHANGED, message: APPROVAL_CHANGED }
      await session.commands.respondPermission({ sessionId: threadId, requestId: card.requestId, decision })
      return { ok: true }
    } catch (error) {
      return failed(error)
    }
  }

  async send(threadId: string, text: string): Promise<SidebarOutcome> {
    try {
      const session = await this.#deps.session()
      await session.commands.send({ sessionId: threadId, text })
      return { ok: true }
    } catch (error) {
      return failed(error)
    }
  }
}
