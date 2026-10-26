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

/**
 * **新后端那一套权限开关**(10-26;接缝 `../permission-mode.ts`,由 `data/backends.ts` 挑)。契约:`session.setYolo`
 * (切)、`session.environment` 的 `yolo`(读)、设置 `permissions.defaultYolo`(新会话的缺省)。
 *
 * ── 读:三处来源,一条判据(`permissionModeOf`)────────────────────────────────
 *  · **有会话**:读这条会话的环境(`environment-next.ts` 全进程那一只,模型药丸读的是同一份)。环境里的 `yolo` 就是
 *    后端此刻会用的那一档 —— 线程的那一格后端已经换成了项目的,`parentSessionId` 不为空就是线程(只能看、不能切)。
 *    环境还没到答 undefined(药丸不画)。别处切了(另一扇窗、CLI):后端记 `session/yolo-changed` 并发
 *    `session.environment-changed`,环境那一族两样都认(项目切了连带标脏手里记着的它的线程),药丸跟着变;
 *  · **草稿态**(空串,还没建出会话的那块输入框):切过就是切过的那一档,没切过就是设置的缺省(本文件自己一只 query 读
 *    `permissions` 一节;那一节一变、流重新接上都标脏)。设置还没到答 undefined;
 *  · 两样都不是 = 不知道。
 *
 * ── 写 ───────────────────────────────────────────────────────────────────
 *  · 有会话:乐观先把环境里那一格翻过去(连同手里记着的、属于它的线程),再 `session.setYolo`;成了标脏对账,败了回滚 +
 *    通知(后端原话;`YOLO_FOLLOWS_PROJECT` 换成那句人话)。线程不发(药丸那一头就不让点,这里再挡一次不白打一发);
 *  · 草稿态:只记在本机这一格(`useDraftPermissionMode`),不发请求。
 *
 * ── 草稿态切过的那一档怎么兑现(「见到的就是会生效的」)────────────────────────────
 * 契约 `session.create` 不收开关(新会话一律取设置的缺省),所以兑现在建会话那条路上:`session-list-next.ts` 的
 * `create` 建好之后、把 id 交出去之前 `await settleNewSessionPermission(id)` —— 切过就 `session.setYolo`,然后把这条
 * 会话的环境先问一次(药丸换到真会话那一帧手里就有值,不闪成空的再出来)。第一句话在这之后才发,所以它起的那一轮
 * 已经是切过的那一档。切过的那一档**寿命是草稿态那块输入框**:挂着几颗草稿态的药丸记一个数,一颗都不剩(草稿那一格
 * 绑成了真会话,或被换走、关掉)就作废 —— 人离开草稿之后,下一次别处新建不会悄悄带上一个他早就看不见的选择。
 */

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

/* ── 草稿态那一格(模块级:建会话那条路也要读它)───────────────────────────── */

interface DraftPermissionModeState {
  /** 草稿态切过的那一档;null = 没切过(照设置的缺省)。 */
  readonly direct: boolean | null
}

export const useDraftPermissionMode = create<DraftPermissionModeState>()(() => ({ direct: null }))

/** 此刻挂着几颗草稿态的药丸。一个 `const` 持有器,不是模块级 `let`。 */
const draftHolders = { count: 0 }

/** 一颗草稿态的药丸挂上来;交回的函数是它下场(最后一颗下场时切过的那一档作废)。 */
function holdDraft(): () => void {
  draftHolders.count += 1
  return () => {
    draftHolders.count = Math.max(0, draftHolders.count - 1)
    if (draftHolders.count === 0) useDraftPermissionMode.setState({ direct: null })
  }
}

/* ── 纯判据 ───────────────────────────────────────────────────────────── */

/**
 * 一条会话此刻是哪一档。`sessionId` 空串 = 草稿态:切过的那一档 ▷ 设置的缺省;有会话:环境里那一格。都不知道答 undefined。
 */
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

/** 切不成时那条通知(后端原话;线程那一种换成药丸上那句人话)。 */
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

/**
 * **建好一条会话、把 id 交出去之前**(`session-list-next.ts` 的 `create` 调):草稿态切过就兑现,再把它的环境先问一次。
 * 永不抛 —— 兑现不成只说一句(会话已经建成了,建会话本身不算失败;药丸读的是环境,屏上照实是没切过去的那一档)。
 */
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

/* ── 实现 ──────────────────────────────────────────────────────────────── */

export class NextPermissionMode implements PermissionModeBackend {
  readonly mode: PermissionModeSlot
  /** 设置里「新会话直接动手」那一格(草稿态读它)。 */
  readonly defaults: Query<boolean>
  readonly #deps: NextPermissionModeDeps
  readonly #environments: NextEnvironments
  /** 订着的推送的退订;还没订 = undefined。 */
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

  /** 订上推送(幂等):环境那一族的四种、设置 `permissions` 那一节变了、流重新接上。 */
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

  /** 退订、缓存与在飞的账归零(测试与 HMR)。环境那一族是全进程共用的,不归这里收。 */
  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.defaults.reset()
    this.mode.set.reset()
  }
}

/**
 * 组件侧的读法(一只 hook)。写在函数返回的对象里而不是类的方法上:类里的 hook 过不了 `react-hooks/rules-of-hooks`
 * (与 `models-next.ts` 的 `nextModelsReads` 同一个形)。挂上就确保问过;草稿态那一颗挂着时记一个数(见文件头)。
 */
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

/**
 * **HMR 退役**(壳 CLAUDE.md 施工纪律):模块级的是草稿态那一格与挂着的药丸数 —— 寿命是这个模块实例,热更时归零。
 * 实例的订阅由接缝那只文件的 dispose 经 `close()` 收。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    draftHolders.count = 0
    useDraftPermissionMode.setState({ direct: null })
  })
}
