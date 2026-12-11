import {
  acpRouter,
  type ACPSessionOption,
  type ACPSessionOptionsRequest,
  type ACPSessionOptionsResponse,
  type ACPSetSessionOptionRequest,
} from '@shared/ipc/acp'
import { createMutation, createQueryFamily, type Mutation } from './kernel'
import { acpSessionStateKey, acpSessionStateQuery } from './acp-session-state-source'
import { notify } from '../services/notify'
import { t } from '../i18n'


export interface AcpOptionsView {
  options: ACPSessionOption[]
  live: boolean
}

export interface AcpOptionsPort {
  sessionOptions(request: ACPSessionOptionsRequest): Promise<ACPSessionOptionsResponse>
  setSessionOption(request: ACPSetSessionOptionRequest): Promise<ACPSessionOptionsResponse>
}

let port: AcpOptionsPort | undefined
let pending: Promise<AcpOptionsPort> | undefined

export function configureAcpOptionsPort(next: AcpOptionsPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<AcpOptionsPort> {
  const { onethingClient } = await import('../platform/connection')
  const api = (await onethingClient()).api(acpRouter)
  return {
    sessionOptions: (request) => api.sessionOptions(request),
    setSessionOption: (request) => api.setSessionOption(request),
  }
}

function acpOptionsPort(): Promise<AcpOptionsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}

const SEP = '\u0000'

export function acpOptionsKey(agentId: string, sessionId: string | null | undefined): string {
  return `${agentId}${SEP}${sessionId ?? ''}`
}

function parseKey(key: string): { agentId: string; sessionId?: string } {
  const [agentId = '', sessionId = ''] = key.split(SEP)
  return sessionId ? { agentId, sessionId } : { agentId }
}

function viewOf(response: ACPSessionOptionsResponse): AcpOptionsView {
  if (!response.success) throw new Error(response.error || 'acp.sessionOptions 未成功')
  return { options: response.options, live: response.live }
}

export const acpOptionsQuery = createQueryFamily<AcpOptionsView>('acp.sessionOptions', async (ctx) =>
  viewOf(await (await acpOptionsPort()).sessionOptions(parseKey(ctx.key))),
)

export interface SetAcpOptionInput {
  agentId: string
  sessionId: string | null | undefined
  optionId: string
  value: string
}

export function acpOptionPendingKey(agentId: string, sessionId: string | null | undefined, optionId: string): string {
  return `${acpOptionsKey(agentId, sessionId)}${SEP}${optionId}`
}

export const setAcpOptionMutation: Mutation<SetAcpOptionInput, void> = createMutation<SetAcpOptionInput, void>(
  'acp.setSessionOption',
  {
    key: (input) => acpOptionPendingKey(input.agentId, input.sessionId, input.optionId),
    optimistic: (input) => {
      const withValue = (options: ACPSessionOption[]) =>
        options.map((option) => (option.id === input.optionId ? { ...option, currentValue: input.value } : option))
      const rollbackOptions = acpOptionsQuery
        .get(acpOptionsKey(input.agentId, input.sessionId))
        .patch((prev) => (prev ? { ...prev, options: withValue(prev.options) } : prev))
      const stateKey = input.sessionId ? acpSessionStateKey(input.sessionId, input.agentId) : null
      const rollbackState =
        stateKey && acpSessionStateQuery.keys().includes(stateKey)
          ? acpSessionStateQuery
              .get(stateKey)
              .patch((prev) => (prev ? { ...prev, configOptions: withValue(prev.configOptions) } : prev))
          : () => undefined
      return () => {
        rollbackOptions()
        rollbackState()
      }
    },
    run: async (input) => {
      viewOf(
        await (await acpOptionsPort()).setSessionOption({
          agentId: input.agentId,
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          optionId: input.optionId,
          value: input.value,
        }),
      )
    },
    onError: (error) => {
      notify({
        level: 'error',
        source: 'composer.acp-options',
        title: t('composer.agentOptionFailed'),
        body: error.message,
        detail: error.message,
      })
    },
    settle: (_result, input) => acpOptionsQuery.invalidate(acpOptionsKey(input.agentId, input.sessionId)),
  },
)
