import { z } from 'zod'
import type { AgentKind } from '@onething/contract/agent'

export type AgentActive = Readonly<Record<AgentKind, string | null>>

export interface AgentSettings extends Record<string, unknown> {
  readonly active: AgentActive
}

export const AGENT_SETTINGS_VERSION = 4

const activeName = z.string().min(1).nullable().default(null)

export const agentSettingsSchema = z.object({
  active: z.object({ chat: activeName, coding: activeName, project: activeName, thread: activeName, channel: activeName }).default({ chat: null, coding: null, project: null, thread: null, channel: null }),
})

export function migrateAgentSettings(value: Record<string, unknown>, fromVersion: number): Record<string, unknown> {
  if (fromVersion >= AGENT_SETTINGS_VERSION) return value
  const twoSlots = fromVersion >= 2 ? value : migrateFromOneName(value)
  const active = isRecord(twoSlots.active) ? twoSlots.active : {}
  const projectSlots = fromVersion >= 3 ? { project: active.project ?? null, thread: active.thread ?? null } : { project: null, thread: null }
  return { ...twoSlots, active: { chat: active.chat ?? null, coding: active.coding ?? null, ...projectSlots, channel: null } }
}

function migrateFromOneName(value: Record<string, unknown>): Record<string, unknown> {
  const name = typeof value.active === 'string' ? value.active : null
  return { ...value, active: { chat: name, coding: name } }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
