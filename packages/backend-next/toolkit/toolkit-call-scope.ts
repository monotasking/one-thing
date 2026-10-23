import { AsyncLocalStorage } from 'node:async_hooks'
import type { SessionOrigin } from '@onething/contract/session-records'

export interface ToolCallScope {
  readonly sessionId: string
  readonly spaceId: string
  readonly runId: string
  readonly origin: SessionOrigin
}

interface OpenToolCall {
  readonly scope: ToolCallScope
  open: boolean
}

const toolCalls = new AsyncLocalStorage<OpenToolCall>()

export async function runInToolCall<T>(scope: ToolCallScope, run: () => Promise<T>): Promise<T> {
  const call: OpenToolCall = { scope, open: true }
  try {
    return await toolCalls.run(call, run)
  } finally {
    call.open = false
  }
}

export function currentToolCall(): ToolCallScope | null {
  const call = toolCalls.getStore()
  return call !== undefined && call.open ? call.scope : null
}

export function outsideToolCall<T>(run: () => T): T {
  return toolCalls.exit(run)
}
