import type { PermissionCard } from '@onething/contract/session'
import type { FoldedPermission } from '@onething/contract/session-fold'
import type { PermissionResponse } from '@shared/ipc/permissions'
import { t } from '../../i18n'
import { messageOf } from '../kernel'
import { NO_PERMISSION_ASKS, type PermissionAsk } from '../permission-ask'


export interface PermissionFacts {
  readonly cards: ReadonlyMap<string, PermissionCard>
  readonly checked: ReadonlySet<string>
  readonly answering: ReadonlyMap<string, PermissionResponse>
}

const EFFECT_TYPES: Readonly<Record<string, string>> = {
  fs_read: 'read',
  fs_write: 'file_write',
  shell_exec: 'bash',
  skill_run: 'bash',
  mcp_call: 'mcp',
  mcp_consent: 'mcp_consent',
  session_write: 'session_message',
}

export function effectTypeOf(effects: readonly string[]): string {
  const first = effects[0]
  if (first === undefined) return ''
  return EFFECT_TYPES[first] ?? first
}

export function laneKeyOf(permission: Pick<FoldedPermission, 'toolCallId' | 'requestId'>): string {
  return permission.toolCallId ?? permission.requestId
}

export function waitingPermissions(permissions: readonly FoldedPermission[]): FoldedPermission[] {
  return permissions.filter((permission) => permission.decision === null)
}

function askOf(permission: FoldedPermission, card: PermissionCard | undefined, answered: PermissionResponse | undefined): PermissionAsk {
  return {
    toolCallId: laneKeyOf(permission),
    permissionId: permission.requestId,
    title: card?.title ?? permission.title,
    type: effectTypeOf(card?.effects ?? permission.effects),
    permissionQueued: false,
    canRespond: answered === undefined,
    ...(answered !== undefined ? { answered } : {}),
    toolAlways: { label: card?.alwaysLabel || null },
  }
}

function sameAsk(a: PermissionAsk, b: PermissionAsk): boolean {
  return (
    a.toolCallId === b.toolCallId &&
    a.permissionId === b.permissionId &&
    a.title === b.title &&
    a.type === b.type &&
    a.permissionQueued === b.permissionQueued &&
    a.canRespond === b.canRespond &&
    a.answered === b.answered &&
    a.toolAlways?.label === b.toolAlways?.label
  )
}

export function permissionLane(
  permissions: readonly FoldedPermission[],
  shownRuns: ReadonlySet<string>,
  facts: PermissionFacts,
  previous: Readonly<Record<string, PermissionAsk>>,
): Readonly<Record<string, PermissionAsk>> {
  const next: Record<string, PermissionAsk> = {}
  let count = 0
  let changed = false
  for (const permission of permissions) {
    if (permission.decision !== null || !shownRuns.has(permission.runId)) continue
    const card = facts.cards.get(permission.requestId)
    if (card === undefined && !facts.checked.has(permission.requestId)) continue
    const key = laneKeyOf(permission)
    if (key in next) continue
    const fresh = askOf(permission, card, facts.answering.get(permission.requestId))
    const before = previous[key]
    const ask = before !== undefined && sameAsk(before, fresh) ? before : fresh
    if (ask !== before) changed = true
    next[key] = ask
    count += 1
  }
  if (count === 0) return NO_PERMISSION_ASKS
  if (!changed && count === Object.keys(previous).length) return previous
  return next
}

export function nextDecisionOf(decision: PermissionResponse, ask: PermissionAsk): 'allow' | 'deny' | 'always' | undefined {
  if (decision === 'once') return 'allow'
  if (decision === 'reject') return 'deny'
  if (decision === 'always' && ask.toolAlways?.label) return 'always'
  return undefined
}

export function respondFailureText(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'NO_PENDING_PERMISSION') return t('chat.nextPermissionGone')
  if (code === 'ALWAYS_NOT_OFFERED') return t('chat.nextPermissionNoAlways')
  if (code === 'SESSION_NOT_FOUND') return t('chat.nextPermissionSessionGone')
  return messageOf(error)
}
