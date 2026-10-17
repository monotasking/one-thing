import { z } from 'zod'
import type { SessionKind } from '@onething/contract/session-records'

export type CompactStrategy = 'summary' | 'index'

export type CompactStrategies = Readonly<Record<SessionKind, CompactStrategy>>

export interface HistoryCompactSettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly threshold: number
  readonly target: number
  readonly strategy: CompactStrategies
}

export const HISTORY_COMPACT_SETTINGS_VERSION = 2
export const DEFAULT_THRESHOLD = 0.8
export const DEFAULT_TARGET = 0.5
export const TARGET_MIN = 0.3
export const CROSSED_TARGET_GAP = 0.2
export const DEFAULT_STRATEGY: CompactStrategies = { chat: 'summary', coding: 'summary', project: 'index' }

const strategy = z.enum(['summary', 'index'])

export const historyCompactSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  threshold: z.number().min(0.5).max(0.9).default(DEFAULT_THRESHOLD),
  target: z.number().min(TARGET_MIN).max(0.7).default(DEFAULT_TARGET),
  strategy: z.object({
    chat: strategy.default(DEFAULT_STRATEGY.chat),
    coding: strategy.default(DEFAULT_STRATEGY.coding),
    project: strategy.default(DEFAULT_STRATEGY.project),
  }).default(DEFAULT_STRATEGY),
})

export function migrateHistoryCompactSettings(value: Record<string, unknown>, fromVersion: number): Record<string, unknown> {
  if (fromVersion >= 2) return value
  return { ...value, target: DEFAULT_TARGET, strategy: DEFAULT_STRATEGY }
}

export interface IndexLines {
  readonly threshold: number
  readonly target: number
  readonly crossed: boolean
}

export function indexLines(settings: HistoryCompactSettings): IndexLines {
  if (settings.target < settings.threshold) return { threshold: settings.threshold, target: settings.target, crossed: false }
  const lowered = Math.round((settings.threshold - CROSSED_TARGET_GAP) * 100) / 100
  return { threshold: settings.threshold, target: Math.max(TARGET_MIN, lowered), crossed: true }
}
