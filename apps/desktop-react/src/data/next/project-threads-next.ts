import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { threadsContract, type ThreadsContract } from '@onething/contract/threads'
import { messageOf } from '../kernel'
import type { ProjectThreadsBackend } from '../project-threads'
import type { SidebarOutcome } from '../sessions-sidebar'
import { nextApi } from './next-connection'

/**
 * `ProjectThreadsBackend` 的新后端实现(10-25 方案一;判词在 `data/project-threads.ts`)。一条命令:
 * `threads.setStatus { threadId, state }`。答回来的那一行**不**写进新会话列表那份数据 —— 那份数据随
 * `threads.status` 信号就地改那一行(随后重拉看板补摘要),两处写同一格就是两份真相。
 */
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
