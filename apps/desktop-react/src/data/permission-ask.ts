import { effectPolicyFor } from '@shared/toolkit/effects'
import type { PermissionInfo, PermissionResponse } from '@shared/ipc/permissions'
import type { PermissionChoice, PermissionRequestEvent } from '@shared/events/session-events'
import type { JsonObject } from '@shared/json'

export interface PermissionAsk {
  toolCallId: string
  permissionId: string
  title: string
  type: string
  pattern?: string | string[]
  alwaysScope?: { scheme: string }
  toolAlways?: { readonly label: string | null }
  permissionQueued: boolean
  canRespond: boolean
  answered?: PermissionResponse
  choices?: readonly PermissionChoice[]
  diff?: string
  path?: string
  additions?: number
  deletions?: number
}

export function previewFromMetadata(
  metadata: JsonObject | undefined,
): Pick<PermissionAsk, 'diff' | 'path' | 'additions' | 'deletions'> {
  if (!metadata) return {}
  const { diff, path, additions, deletions } = metadata
  return {
    ...(typeof diff === 'string' && diff.trim() ? { diff } : {}),
    ...(typeof path === 'string' && path ? { path } : {}),
    ...(typeof additions === 'number' ? { additions } : {}),
    ...(typeof deletions === 'number' ? { deletions } : {}),
  }
}

function choicesOf(raw: readonly PermissionChoice[] | undefined): readonly PermissionChoice[] | undefined {
  if (!raw || raw.length === 0) return undefined
  const known = raw.filter(
    (choice) =>
      typeof choice?.id === 'string' &&
      typeof choice.label === 'string' &&
      (choice.kind === 'once' || choice.kind === 'always' || choice.kind === 'reject' || choice.kind === 'reject-always'),
  )
  return known.length > 0 ? known : undefined
}

export const NO_PERMISSION_ASKS: Readonly<Record<string, PermissionAsk>> = Object.freeze({})

export function isGrantablePermissionType(type: string): boolean {
  return effectPolicyFor(type).policy !== 'never-grantable'
}

function withChoices(raw: readonly PermissionChoice[] | undefined): Pick<PermissionAsk, 'choices'> {
  const choices = choicesOf(raw)
  return choices ? { choices } : {}
}

export function askFromRequestEvent(event: PermissionRequestEvent): PermissionAsk {
  return {
    toolCallId: event.toolCallId,
    permissionId: event.requestId,
    title: event.title,
    type: event.permissionType,
    ...(event.pattern !== undefined ? { pattern: event.pattern } : {}),
    ...(event.alwaysScope ? { alwaysScope: event.alwaysScope } : {}),
    ...withChoices(event.choices),
    ...previewFromMetadata(event.metadata),
    permissionQueued: false,
    canRespond: true,
  }
}

export function askFromPendingInfo(info: PermissionInfo): PermissionAsk | undefined {
  if (!info.callId) return undefined
  const queued = info.promptState === 'queued'
  return {
    toolCallId: info.callId,
    permissionId: info.id,
    title: info.title,
    type: info.type,
    ...(info.pattern !== undefined ? { pattern: info.pattern } : {}),
    ...(info.alwaysScope ? { alwaysScope: info.alwaysScope } : {}),
    ...withChoices(info.choices),
    ...previewFromMetadata(info.metadata),
    permissionQueued: queued,
    canRespond: !queued,
  }
}
