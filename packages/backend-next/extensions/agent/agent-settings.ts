import { z } from 'zod'
import type { SessionKind } from '@onething/contract/session-records'

export type AgentActive = Readonly<Record<SessionKind, string | null>>

export interface AgentSettings extends Record<string, unknown> {
  readonly active: AgentActive
}

export const AGENT_SETTINGS_VERSION = 2

const activeName = z.string().min(1).nullable().default(null)

export const agentSettingsSchema = z.object({
  active: z.object({ chat: activeName, coding: activeName }).default({ chat: null, coding: null }),
})

export function migrateAgentSettings(value: Record<string, unknown>, fromVersion: number): Record<string, unknown> {
  if (fromVersion >= 2) return value
  const name = typeof value.active === 'string' ? value.active : null
  return { ...value, active: { chat: name, coding: name } }
}
