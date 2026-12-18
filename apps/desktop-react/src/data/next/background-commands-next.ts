import { useEffect } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { taskContract, type TaskContract, type TaskRow } from '@onething/contract/task'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import type { BackgroundCommandRow, BackgroundCommandsBackend, BackgroundCommandsSlot, BackgroundCommandTarget } from '../background-commands'
import { createMutation, createQueryFamily, useQuery, type Mutation, type QueryFamily } from '../kernel'
import { changedTaskIdOf, type NextStreamFeed } from './session-task-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'

export interface NextBackgroundDeps {
  readonly tasks: () => Promise<ContractClient<TaskContract>>
  readonly stream: () => NextStreamFeed
}

const CALL_PROGRAM = 'call'

const DEFAULT_DEPS: NextBackgroundDeps = {
  tasks: () => nextApi(taskContract),
  stream: nextStream,
}

function callNumberOf(id: string): number | null {
  const match = /#(\d+)$/.exec(id)
  return match ? Number(match[1]) : null
}

export function backgroundRowOf(row: TaskRow): BackgroundCommandRow | null {
  const number = callNumberOf(row.id)
  if (row.program !== CALL_PROGRAM || number === null) return null
  return {
    number,
    command: row.label,
    outputFile: row.output ?? '',
    startedAt: row.startedAt,
    running: row.state !== 'ended',
    exitCode: row.end?.code ?? null,
    signal: null,
    endedAt: row.endedAt,
  }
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
      (await (await deps.tasks()).queries.list({ parentId: ctx.key })).items.flatMap((row) => backgroundRowOf(row) ?? []),
    )
    const stop: Mutation<BackgroundCommandTarget, void> = createMutation('next.background.stop', {
      key: ({ sessionId, number }) => `${sessionId}#${number}`,
      run: async ({ sessionId, number }) => {
        await (await deps.tasks()).commands.stop({ id: `${sessionId}#${number}` })
      },
      settle: (_result, { sessionId }) => this.lists.invalidate(sessionId),
      onError: (error) => failed('background.stopFailed', error),
    })
    const clearExited: Mutation<{ readonly sessionId: string }, void> = createMutation('next.background.clear', {
      key: ({ sessionId }) => sessionId,
      optimistic: ({ sessionId }) => this.lists.get(sessionId).patch((rows) => rows?.filter((row) => row.running)),
      run: async ({ sessionId }) => {
        await (await deps.tasks()).commands.clear({ parentId: sessionId })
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

  listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    const known = (sessionId: string) => this.lists.keys().includes(sessionId)
    this.#offs = [
      stream.onSignal('task.changed', (payload) => {
        const sessionId = changedTaskIdOf(payload)
        if (known(sessionId)) this.lists.invalidate(sessionId)
      }),
      stream.onRecord((sessionId, record) => {
        if (record.type === 'run/end' && known(sessionId)) this.lists.invalidate(sessionId)
      }),
      stream.onReady(({ first }) => {
        if (!first) this.lists.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.lists.reset()
  }
}
