import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import type { SessionEnvironment } from '@onething/contract/stages'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { createMutation, createQuery, messageOf, useQuery, type Mutation, type Query } from '../kernel'
import type { PermissionMode, PermissionModeBackend, PermissionModeSlot, PermissionModeWrite } from '../permission-mode'
import { nextEnvironments, type NextEnvironments, type NextStreamFeed } from './environment-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'
import { PERMISSION_SETTINGS_SECTION, permissionRulesOf } from './permission-grants-next'
import { settingsChangedFor } from './settings-write'


export interface NextPermissionModeDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextStreamFeed
  readonly environments: () => NextEnvironments
}

const DEFAULT_DEPS: NextPermissionModeDeps = {
  session: () => nextApi(sessionContract),
  settings: () => nextApi(settingsContract),
  stream: nextStream,
  environments: nextEnvironments,
}


interface DraftPermissionModeState {
  readonly direct: boolean | null
}

export const useDraftPermissionMode = create<DraftPermissionModeState>()(() => ({ direct: null }))

const draftHolders = { count: 0 }

function holdDraft(): () => void {
  draftHolders.count += 1
  return () => {
    draftHolders.count = Math.max(0, draftHolders.count - 1)
    if (draftHolders.count === 0) useDraftPermissionMode.setState({ direct: null })
  }
}


export function permissionModeOf(
  sessionId: string,
  environment: Pick<SessionEnvironment, 'yolo' | 'parentSessionId'> | undefined,
  draft: boolean | null,
  fallback: boolean | undefined,
): PermissionMode | undefined {
  if (!sessionId) {
    const direct = draft ?? fallback
    return direct === undefined ? undefined : { direct, followsProject: false }
  }
  if (!environment) return undefined
  return { direct: environment.yolo, followsProject: environment.parentSessionId !== null }
}

function warnFailed(error: Error, direct: boolean): void {
  const followsProject = error instanceof ContractError && error.code === 'YOLO_FOLLOWS_PROJECT'
  const body = followsProject ? t('composer.permissionFollowsProject') : error.message
  notify({
    level: 'warn',
    source: 'session.permissionMode',
    title: t('composer.permissionFailed', { state: t(direct ? 'composer.permissionDirect' : 'composer.permissionAsk') }),
    body,
    detail: error.message,
  })
}

export async function settleNewSessionPermission(
  sessionId: string,
  deps: Pick<NextPermissionModeDeps, 'session' | 'environments'> = DEFAULT_DEPS,
): Promise<void> {
  const direct = useDraftPermissionMode.getState().direct
  if (direct !== null) {
    try {
      await (await deps.session()).commands.setYolo({ sessionId, yolo: direct })
    } catch (raw) {
      warnFailed(raw instanceof Error ? raw : new Error(messageOf(raw)), direct)
    }
  }
  await deps.environments().query.get(sessionId).ensure()
}


export class NextPermissionMode implements PermissionModeBackend {
  readonly mode: PermissionModeSlot
  readonly defaults: Query<boolean>
  readonly #deps: NextPermissionModeDeps
  readonly #environments: NextEnvironments
  #offs: Array<() => void> | undefined

  constructor(deps: NextPermissionModeDeps = DEFAULT_DEPS) {
    this.#deps = deps
    const environments = deps.environments()
    this.#environments = environments
    this.defaults = createQuery<boolean>('permissionMode.next.defaultYolo', async () => {
      this.listen()
      const section = await (await deps.settings()).queries.get({ id: PERMISSION_SETTINGS_SECTION })
      return permissionRulesOf(section.value).defaultYolo
    })
    const set: Mutation<PermissionModeWrite, void> = createMutation<PermissionModeWrite, void>('permissionMode.next.set', {
      key: (input) => input.sessionId,
      optimistic: (input) => {
        if (!input.sessionId) {
          const before = useDraftPermissionMode.getState().direct
          useDraftPermissionMode.setState({ direct: input.direct })
          return () => useDraftPermissionMode.setState({ direct: before })
        }
        const undos = [input.sessionId, ...environments.threadsOf(input.sessionId)].map((id) =>
          environments.query.get(id).patch((prev) => prev && { ...prev, yolo: input.direct }),
        )
        return () => {
          for (const undo of undos.reverse()) undo()
        }
      },
      run: async (input) => {
        if (!input.sessionId) return
        await (await deps.session()).commands.setYolo({ sessionId: input.sessionId, yolo: input.direct })
      },
      onError: (error, input) => warnFailed(error, input.direct),
      settle: (_result, input) => {
        if (input.sessionId) environments.invalidateWithThreads(input.sessionId)
      },
    })
    this.mode = { useMode: nextPermissionModeRead(this, environments), set }
  }

  listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#environments.listen(stream)
    this.#offs = [
      stream.onSignal('settings.changed', (payload) => {
        if (settingsChangedFor(payload, PERMISSION_SETTINGS_SECTION)) this.defaults.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (!first) this.defaults.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.defaults.reset()
    this.mode.set.reset()
  }
}

function nextPermissionModeRead(backend: NextPermissionMode, environments: NextEnvironments): PermissionModeSlot['useMode'] {
  return function useMode(sessionId: string): PermissionMode | undefined {
    const environment = useQuery(environments.query.get(sessionId)).data
    const draft = useDraftPermissionMode((state) => state.direct)
    const fallback = useQuery(backend.defaults).data
    useEffect(() => {
      backend.listen()
      if (sessionId) {
        void environments.query.get(sessionId).ensure()
        return undefined
      }
      void backend.defaults.ensure()
      return holdDraft()
    }, [sessionId])
    return useMemo(() => permissionModeOf(sessionId, environment, draft, fallback), [sessionId, environment, draft, fallback])
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    draftHolders.count = 0
    useDraftPermissionMode.setState({ direct: null })
  })
}
