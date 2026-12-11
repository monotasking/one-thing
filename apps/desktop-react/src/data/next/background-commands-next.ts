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


export interface NextBackgroundDeps {
  readonly background: () => Promise<ContractClient<BackgroundContract>>
  readonly stream: () => NextStreamFeed
}

const DEFAULT_DEPS: NextBackgroundDeps = {
  background: () => nextApi(backgroundContract),
  stream: nextStream,
}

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

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.lists.reset()
  }
}
