import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { threadsContract, type ThreadsContract } from '@onething/contract/threads'
import { messageOf } from '../kernel'
import type { ProjectThreadsBackend } from '../project-threads'
import type { SidebarOutcome } from '../sessions-sidebar'
import { nextApi } from './next-connection'

export interface NextProjectThreadsDeps {
  readonly threads: () => Promise<ContractClient<ThreadsContract>>
}

const DEFAULT_DEPS: NextProjectThreadsDeps = { threads: () => nextApi(threadsContract) }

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
      await (await this.#deps.threads()).commands.setStatus({ threadId, state })
      return { ok: true }
    } catch (error) {
      return failed(error)
    }
  }
}
