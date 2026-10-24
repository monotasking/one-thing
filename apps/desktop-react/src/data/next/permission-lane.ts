import type { PermissionCard } from '@onething/contract/session'
import type { FoldedPermission } from '@onething/contract/session-fold'
import type { PermissionResponse } from '@shared/ipc/permissions'
import { t } from '../../i18n'
import { messageOf } from '../kernel'
import { NO_PERMISSION_ASKS, type PermissionAsk } from '../permission-ask'

/**
 * **新后端的审批车道**:折账里的权限记录 → 壳那一格 `ChatSourceState.permissions`(S4-b 笔 10;纯函数;正本
 * `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 10)。
 *
 * 卡长什么样、什么时候出现、什么时候收起,规矩全在这一只文件里;机器(`chat-machine-next.ts`)只管取数与答卡。
 *
 * ── 哪几张算「在等」────────────────────────────────────────────────────
 * 契约折账 `fold.permissions` 里 `decision` 为 null 的就是待答卡。收尾只认 `permission/answered` 记录:人在这台
 * 窗口里点的、CLI 答的、渠道(微信回 1 / 2)答的、超时与中止收掉的,折进来都是 `decision` 有了值,卡就不在车道上。
 * 另有一条可见性:只画**在屏上的那几轮**的卡(`FoldedView.shownRuns`)—— 别的分支上那一轮的工具卡不在屏上,
 * 卡挂过去也说不清问的是哪一次调用。
 *
 * ── 说法从哪来 ──────────────────────────────────────────────────────────
 * 账本记录(`permission/asked`)带标题与效果,但不带 `alwaysLabel`(「以后不问」那一颗的字,工具在问的那一刻才算
 * 得出来);那一格只有 `session.pendingPermissions` 答得出。所以机器在「卡出现」与「`permission/*` 记录到达」时
 * 问它一次(同一会话同时一发),答回来的放进 `cards`;问过一次(答回来了,或者问不到)的记进 `checked`。
 * **一张卡在问过之前不上车道**:先画两颗、问回来再插进第三颗,第三颗会挤开「拒绝」—— 人正要点拒绝的那一下可能
 * 落在「以后不问」上。本机一次往返是几毫秒的事。问不到的卡照旧画,只是没有第三颗(说法用记录里的标题)。
 *
 * ── 车道的键 ────────────────────────────────────────────────────────────
 * 有 `toolCallId` 的按它(工具卡里那只槽按调用 id 订);没有的按 `requestId`,于是它在消息里找不到调用,由
 * `OrphanPermissions` 画在消息列末尾、座位垫块之前 —— 在等的卡属于正在跑的那一轮,那一轮在屏上就是最后一轮
 * (例外:这一轮跑着时到的、模型还没读到的话按次序画在它后面,卡落在它们下面)。
 * 同一次调用同时有两张在等(工具跑着时又问一次)时只上先问的那张,答掉它下一张才上。
 *
 * ── 身份稳定 ────────────────────────────────────────────────────────────
 * 工具卡里的槽订的是 `permissions[toolCallId]`,靠 `Object.is` 在九成的帧里不重渲染;所以每张卡逐格比对上一份,
 * 一格没变就交回上一份那个对象,整条车道没变就交回上一条车道,空了就是那张恒等的空表。
 */

/** 机器手里的、账本外的几样事实。 */
export interface PermissionFacts {
  /** `session.pendingPermissions` 答回来的卡,按 `requestId`。 */
  readonly cards: ReadonlyMap<string, PermissionCard>
  /** 问过一次的卡(答回来了,或者问不到)。 */
  readonly checked: ReadonlySet<string>
  /** 已经答出去、等 `permission/answered` 收尾的卡:`requestId` → 答了哪一下。 */
  readonly answering: ReadonlyMap<string, PermissionResponse>
}

/**
 * **效果名 → 卡上那一格效果类**,一种效果一行(登记表,不在别处点名效果)。卡上那一行「执行命令」「写文件」读的是
 * 旧的效果类词表(`content/permission/effect-label.ts`),新后端的效果名在这里换成旧词;认不出的原样交,卡上就显示
 * 那个英文名 —— 那是事实,编一句中文是猜。
 */
const EFFECT_TYPES: Readonly<Record<string, string>> = {
  fs_read: 'read',
  fs_write: 'file_write',
  shell_exec: 'bash',
  mcp_call: 'mcp',
  mcp_consent: 'mcp_consent',
  session_write: 'session_message',
}

/** 卡上那一格效果类:取第一种效果(今天每只工具只声明一种)。 */
export function effectTypeOf(effects: readonly string[]): string {
  const first = effects[0]
  if (first === undefined) return ''
  return EFFECT_TYPES[first] ?? first
}

/** 车道的键:有调用 id 的按它,没有的按 `requestId`(判词在文件头「车道的键」)。 */
export function laneKeyOf(permission: Pick<FoldedPermission, 'toolCallId' | 'requestId'>): string {
  return permission.toolCallId ?? permission.requestId
}

/** 折账里在等的那几张(只看 `decision`;可见性在 `permissionLane` 里判)。 */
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

/**
 * 整条车道。`previous` 是上一份(身份稳定靠它);折账的 `permissions` 数组按记录次序,所以同一次调用的两张里
 * 先问的那张排在前面。
 */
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

/**
 * 卡上那颗键 → 新契约 `session.respondPermission` 的 `decision`。只认三颗:允许一次 → allow、拒绝 → deny、
 * 「以后不问」→ always(只在工具给了说法时;没给时那颗键根本没画,这里也不认)。别的几档(本会话 / 本工作目录 /
 * 始终拒绝)是旧后端的词,新卡上不画,答 undefined = 不发。
 */
export function nextDecisionOf(decision: PermissionResponse, ask: PermissionAsk): 'allow' | 'deny' | 'always' | undefined {
  if (decision === 'once') return 'allow'
  if (decision === 'reject') return 'deny'
  if (decision === 'always' && ask.toolAlways?.label) return 'always'
  return undefined
}

/**
 * 答卡出错时说的那句人话。认得出的具名错误换成一句说清「现在怎么了」的话,别的(连不上后端这类)照抄那句原话 ——
 * 后端的原话里带着 requestId 与契约词(allow / deny),不是给人看的。
 */
export function respondFailureText(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'NO_PENDING_PERMISSION') return t('chat.nextPermissionGone')
  if (code === 'ALWAYS_NOT_OFFERED') return t('chat.nextPermissionNoAlways')
  if (code === 'SESSION_NOT_FOUND') return t('chat.nextPermissionSessionGone')
  return messageOf(error)
}
