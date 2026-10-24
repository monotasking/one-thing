import { useMemo } from 'react'
import { create } from 'zustand'
import type { ThinkingRung } from '../providers/store'
import { createMutation } from './kernel'
import type { Mutation } from './kernel'
import { chooseBackend } from './backends'
import type { ModelsBackend } from './models-backend'
import { legacyModelsBackend } from './models-backend-legacy'
import { NextModelsBackend } from './next/models-next'
import { notify } from '../services/notify'
import { t } from '../i18n'
import {
  contextWindowOf,
  NO_THINKING,
  readingsOf,
  resolveModelSelection,
  thinkingStateOf,
  UNKNOWN_MODEL_READINGS,
} from './models-view'
import type {
  CatalogModel,
  ModelSelection,
  ProviderOption,
  ProviderPrefs,
  ThinkingState,
} from './models-view'

/**
 * 模型目录与当前模型的**真数据源**(D2)。全应用一个:模型抽屉从这里取目录,
 * 模型药丸从这里读「此刻跑的是谁」,读数环从这里问「这个模型的窗口多大」。
 *
 * ── S4-b 笔 8:新旧两套实现,只在 `backends.ts` 挑 ──────────────────────────
 * 正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2、§6 笔 8。随后端而变的取数、写口与推送经接缝
 * `models-backend.ts` 走:旧的在 `models-backend-legacy.ts`(搬家前这只文件的取数那一半,连同它的长文件头 ——
 * 取数时机、目录只有一个产地、窗口只读 `effective`、三张状态表都在那里),新的在 `next/models-next.ts`
 * (一个空间一份 `models.list`,会话那一格读 `session.environment`)。形状与纯判据在 `models-view.ts`,
 * 这里原样再交出去,消费者的 import 一行不动。
 *
 * 留在这里、两套共用的:
 *  · **当前模型是推导出来的**:`resolveModelSelection` 每次从三层事实里现算(乐观牌 → 会话事实 → 这个空间的
 *    默认),这里只把三层接到订阅上,会话事实那一层由实现交(`reads.useSessionModel`);
 *  · **写路**:切模型那只 mutation、乐观牌(`optimistic`)、「下一条新会话用谁」(`pending`)与撤牌排在对账
 *    之后的那条次序 —— 实现只交「怎么写」(`setSessionModel`)与「怎么对账」(`confirmSessionModel`);
 *  · **组件侧的 hook**:判据(分组、读数、思考态、窗口)在 `models-view.ts` 一处,这里只接订阅。
 *
 * ── 空间(笔 8)───────────────────────────────────────────────────────────
 * 新后端的目录与思考档位表按空间分,一条会话用它所在那个空间的。`useCurrentModelSelection` 把会话的空间填进
 * 选择对象(`ModelSelection.spaceId`),读数 / 思考态 / 窗口照它查;抽屉那三只 hook 收这块面板的会话 id,同一条
 * 判据(`reads.useSpaceOf`)。旧实现不答空间,一切照旧按当前空间。
 */

export type {
  CatalogModel,
  ModelOption,
  ModelSelection,
  ProviderGroup,
  ProviderModelPrefs,
  ProviderOption,
  ProviderPrefs,
  ThinkingState,
} from './models-view'
export {
  buildProviderGroups,
  contextWindowOf,
  defaultSelectionOf,
  EMPTY_PREFS,
  modelIdsOf,
  readingsOf,
  resolveModelSelection,
  thinkingStateOf,
  UNKNOWN_MODEL_READINGS,
} from './models-view'
/*
 * 旧实现的取数口与线上形状的投影:设置面(`providers/store.ts` 写完盘作废 `prefsQuery`)与用例还从这里拿。
 * 它们只属于旧后端那一侧,S4-e 随 `models-backend-legacy.ts` 一起删。
 */
export type { ProviderPrefsFacts } from './models-backend-legacy'
export {
  catalogKindOf,
  contextLengthOf,
  customProviderOptionsOf,
  mergeProviderOptions,
  prefsQuery,
  providersQuery,
  toCatalogModels,
  toProviderOption,
  toProviderPrefs,
} from './models-backend-legacy'

/**
 * 这一侧用哪套实现(挑的判据只在 `backends.ts`)。两个工厂都是模块级常量 —— `chooseBackend` 按工厂的身份
 * 记住造出来的那一份(新实现用到时才造)。
 */
const legacyModels = (): ModelsBackend => legacyModelsBackend
const nextModels = (): ModelsBackend => new NextModelsBackend()
function modelsBackend(): ModelsBackend {
  return chooseBackend({ legacy: legacyModels, next: nextModels })
}

/* ── 取数的编排:两口,判据都在实现里 ────────────────────────────────────── */

/** 读数环要窗口时:确保当前这一家的目录问过。 */
export async function ensureCatalog(providerId: string): Promise<void> {
  if (!providerId) return
  await modelsBackend().ensureCatalog(providerId)
}

/** 抽屉打开时:名册与可见那几家的目录。关掉的家、一条模型都没勾的家一发都不发。 */
export async function ensureVisibleCatalogs(current: ModelSelection | null): Promise<void> {
  await modelsBackend().ensureVisibleCatalogs(current)
}

/* ── 写:一只 mutation,一个格 ──────────────────────────────────────────── */

/** 忙态格子的**唯一词表**。store 记账与组件读账共用它 —— 两头各拼一次就是两处会漂。 */
export function selectKey(sessionId: string): string {
  return `select:${sessionId}`
}

/**
 * 一次写要带的全部东西。两口一个联合,`kind` 同时是分派与「立不立牌」的产地:
 *  · `select` —— 用户在抽屉里点了一个模型。立乐观牌,写完重拉会话表再撤牌;
 *  · `apply`  —— 新会话建出来之后兑现 `pending`。**不立牌、不重拉**
 *                (语义逐字保留:那条路刚刚才 create + refresh 过一遍,
 *                 再补一发对账是白跑一趟往返)。
 *
 * 两口共一只 mutation 的理由:失败那句话只该有一处产地。从前它在两个 action
 * 里各抄了一遍 try/catch + notify,那正是「同一句话在两处会漂」的形状。
 * 与 `agents-source.AgentWrite` 逐字同形。
 */
export type ModelWrite =
  | { kind: 'select'; sessionId: string; provider: string; model: string }
  | { kind: 'apply'; sessionId: string; provider: string; model: string }

/**
 * 最近一次**对账**(settle 里那发重拉 + 撤牌)的把手。
 *
 * 为什么需要它:`createMutation` 的 settle 是**不被 await 的** —— 对账是后台的事,
 * 不该把控件多按住一拍(理由写在 kernel 的 `mutation.ts` 里)。但撤牌这一步
 * **必须排在重拉之后**:中间那一段仍由牌顶着,药丸才不会闪回旧模型。而
 * `selectModel` 对调用方(以及用例)是有承诺的 —— 所以两件事各归各位:
 * **控件**的忙态在 settle 之前解除(律③要的那一拍),**action 自己**多等这一口。
 * 与 `agents-source.ts` / `workspace/store.ts` 的 `reconcile` 逐字同形。
 */
let reconcile: Promise<void> | undefined

/** 撤牌。成功走对账那一路,失败走 optimistic 交出来的回滚 —— 两条路不共用一份代码。 */
function dropOptimistic(sessionId: string): void {
  useModelsSource.setState((prev) => {
    if (!(sessionId in prev.optimistic)) return prev
    const next = { ...prev.optimistic }
    delete next[sessionId]
    return { optimistic: next }
  })
}

/*
 * 类型**显式写出来**,不靠推断:这只 mutation 与下面那只 store 互相引用
 * (它 setState 立牌撤牌;store 的两个 action 又调它的 run)。运行期没问题
 * (两边都是**调用时**才碰对方),但 TS 的推断会绕成一个环 —— 一句注解就把环
 * 剪断,与 `agents-source.ts` / `workspace/store.ts` 同一处判例。
 */
export const modelMutation: Mutation<ModelWrite, void> = createMutation<ModelWrite, void>(
  'models.select',
  {
    key: (input) => selectKey(input.sessionId),

    optimistic: (input) => {
      // 兑现那一路不立牌:会话刚建出来,屏幕上还没有一块要顶的牌。
      if (input.kind !== 'select') return
      const before = useModelsSource.getState().optimistic
      const card: ModelSelection = { provider: input.provider, model: input.model }
      useModelsSource.setState({ optimistic: { ...before, [input.sessionId]: card } })
      // 交出去的这个函数**就是**回滚 —— 补丁与它的撤销出自同一处,不会漂开。
      return () => {
        useModelsSource.setState((prev) => {
          const next = { ...prev.optimistic }
          if (input.sessionId in before) next[input.sessionId] = before[input.sessionId]
          else delete next[input.sessionId]
          return { optimistic: next }
        })
      }
    },

    // 「后端说没成」与「这一发抛了」在这条原语里是同一件事:实现抛出来,都走 onError。
    run: async (input) => {
      await modelsBackend().setSessionModel(input.sessionId, input.provider, input.model)
    },

    settle: (_result, input) => {
      if (input.kind !== 'select') return
      reconcile = (async () => {
        // 对齐:后端认了这件事之后,牌就该撤掉 —— 屏幕从此读会话事实那一层。
        // 撤牌**在对账之后**,中间那一段仍由牌顶着,所以药丸不会闪回旧模型。
        await modelsBackend().confirmSessionModel(input.sessionId)
        dropOptimistic(input.sessionId)
      })()
    },

    // 回滚已经由 kernel 在这之前跑过了(「屏幕上不许留一张后端没认下的牌,
    // 哪怕只留一帧」)。这里只剩说出来那一半 —— 后端原话原样进 body 与 detail。
    onError: (error) => {
      notify({
        level: 'warn',
        source: 'model.switch',
        title: t('model.switchFailed'),
        body: error.message,
        detail: error.message,
      })
    },
  },
)

/* ── store:只剩两格状态与六个 action ───────────────────────────────────── */

export interface ModelsSourceState {
  /**
   * 「还没进会话时选的那个模型」= 下一条新会话的模型。
   * 建会话的编排点(`expose/store.newSession`)建完就 `applyPendingModel` 兑现,
   * 与 `agents-source.pendingAgentId` 逐条同构。
   */
  pending: ModelSelection | null
  /**
   * 刚选完、还没被会话事实追认的那些。键 = 会话 id。
   *
   * 乐观更新的**唯一**存放处 —— 它是写路的东西,所以留在这只薄 store 里,
   * 不打在任何一格 query 上(与 `agents-source.optimistic` 同一条)。
   * 写成功立牌、对账之后撤牌;写失败当场撤牌 + notify(warn),**绝不留说谎的牌**。
   */
  optimistic: Record<string, ModelSelection>

  /** 连通后启动(幂等)。旧后端:订上换空间,并**只**拉设置(不碰网);新后端见 `next/models-next.ts`。 */
  start: () => Promise<void>
  /** 重新拉一次当前空间那一份(设置在别处被改过之后要它)。 */
  refresh: () => Promise<void>
  /**
   * 选一个模型。
   *  - 有会话:绑到这条会话上 —— **从下一轮起生效,历史照留**;
   *  - 没有会话:只记 `pending`(建会话时兑现)。
   */
  selectModel: (sessionId: string | null, provider: string, model: string) => Promise<void>
  /** 把 `pending` 兑现到刚建出来的那条会话上,然后**无论成败都清空**。 */
  applyPendingModel: (sessionId: string) => Promise<void>
  /**
   * 选中即默认(09-22 用户令「在选择模型的时候,即作为默认模型」):这个空间以后新会话默认用谁。
   * 与 `selectModel` 是同一下点击的两个收件人、各写各的(`composer/store.chooseModel`);这一侧没有「空间默认」
   * 这件事时什么都不做。
   */
  rememberDefault: (provider: string, model: string) => Promise<void>
  /** 改这一型的思考档(按模型记,U50):抽屉右栏那条阶梯。失败自己回滚并说。 */
  setThinking: (selection: ModelSelection, rung: ThinkingRung) => Promise<void>
  /** 测试用:回到未启动的干净态。 */
  reset: () => void
}

export const useModelsSource = create<ModelsSourceState>()((set, get) => ({
  pending: null,
  optimistic: {},

  start: async () => {
    await modelsBackend().start()
  },

  refresh: async () => {
    await modelsBackend().refresh()
  },

  selectModel: async (sessionId, provider, model) => {
    if (!provider || !model) return
    // 还没进会话:这次选择是「下一条新会话用谁」,不写盘也不发请求。
    if (!sessionId) {
      set({ pending: { provider, model } })
      return
    }
    // 同一条会话上已经有一发在飞:这一下不发第二发(律③的另一半 —— 反馈是
    // 「不可再点」,判据与药丸上那个 aria-busy 读的是同一格)。
    if (modelMutation.isPending(selectKey(sessionId))) return
    await modelMutation.run({ kind: 'select', sessionId, provider, model })
    // 成败都等这一口:失败时 reconcile 还是上一次那个(或 undefined),等它无害。
    await reconcile
  },

  applyPendingModel: async (sessionId) => {
    const selection = get().pending
    if (!sessionId || !selection) return
    // 清空是**无条件**的,而且在写之前:这一格说的是「下一条新会话用谁」,
    // 下一条已经建出来了,这句话就用掉了(理由与 `applyPendingAgent` 逐字相同)。
    set({ pending: null })
    // run 不抛 —— 失败已经在原语里处理完了(这一路没有牌可回滚,只剩 notify)。
    await modelMutation.run({
      kind: 'apply',
      sessionId,
      provider: selection.provider,
      model: selection.model,
    })
  },

  rememberDefault: async (provider, model) => {
    await modelsBackend().rememberDefault(provider, model)
  },

  setThinking: async (selection, rung) => {
    await modelsBackend().setThinking(selection, rung)
  },

  reset: () => {
    reconcile = undefined
    modelsBackend().reset()
    modelMutation.reset()
    set({ pending: null, optimistic: {} })
  },
}))

/**
 * **HMR 退役**(09-01 立法,起因是 chat-source 那一案:热更之后旧模块的模块级
 * 副作用没死,两个实例同时活着)。
 *
 * 这个文件的模块级副作用有两样:对账把手 `reconcile` 与写路 mutation(监听表 + 逐格计数);
 * 挑中的那一套实现的订阅与缓存由它自己的 `reset()` 收(旧实现的那只文件另有自己的一段退役)。
 *
 * 退役**复用这个模块已有的那一口拆卸**(`reset()`),不写第二套。它自身幂等;
 * 生产构建里 `import.meta.hot` 是 undefined,整段被 tree-shake 掉。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useModelsSource.getState().reset()
  })
}

/* ── 组件侧 ────────────────────────────────────────────────────────────── */

/**
 * 这块面板的会话那个空间的窄投影(开关、每家列哪几型、默认那一家、逐模型的思考档)。
 * `sessionId` 缺席 / 空串 = 草稿态,读当前空间。缺席(还没拉 / 这个空间没配过)= 恒等的空投影。
 */
export function useProviderPrefs(sessionId = ''): ProviderPrefs {
  const reads = modelsBackend().reads
  return reads.useProviderPrefs(reads.useSpaceOf(sessionId))
}

/** 抽屉里列哪几家(那个空间的;合流判据在实现里)。两半都缺席时交回同一个空表(律④)。 */
export function useProviderOptions(sessionId = ''): readonly ProviderOption[] {
  const reads = modelsBackend().reads
  return reads.useProviderOptions(reads.useSpaceOf(sessionId))
}

/**
 * 把「这几家的目录」拼成 `buildProviderGroups` / `contextWindowOf` 吃的那张表(那个空间的)。
 * 没拉过的格**不进表** —— 那正是 `buildProviderGroups` 里「目录还没到照样出组,只是窗口那一格是 null」要的形状。
 * 快照身份稳定(律④):没有一格的答案真的变过就交回上一次那个对象。
 */
export function useCatalogRecord(
  providerIds: readonly string[],
  sessionId = '',
): Readonly<Record<string, CatalogModel[]>> {
  const reads = modelsBackend().reads
  return reads.useCatalogRecord(providerIds, reads.useSpaceOf(sessionId))
}

/**
 * 这个选择的上下文窗口 —— 读数环与明细卡的那一格。
 *
 * 只订**当前这一家**那一格,不订整族:环要的是一个数,拿整张表来算等于让它
 * 跟着别人家的目录一起重渲。判据仍是 `contextWindowOf` 一处产地。
 *
 * 覆盖已经由后端折进那一行的 `effective`(§5.5):设置面写完覆盖表会作废这一格目录
 * (`providers/store.ts` 的 `settingsMutation.settle`),有人在看就后台补拉,环跟着换数。
 */
export function useModelWindow(selection: ModelSelection | null): number | null {
  const providerId = selection?.provider ?? ''
  const ids = useMemo(() => (providerId ? [providerId] : []), [providerId])
  const catalog = modelsBackend().reads.useCatalogRecord(ids, selection?.spaceId)
  return useMemo(() => contextWindowOf(catalog, selection), [catalog, selection])
}

/**
 * 这个选择的**读数一份**(窗口 / 价格 / 思考四格)。药丸与右栏那张卡共用。
 *
 * 与 `useModelWindow` 逐条同构:只订当前这一家那一格(那个空间的),
 * 不订整族、不订整份 settings。两只并存不是重复 —— 环只要一个数,而卡要一整份;
 * 让环跟着卡的对象身份重渲是白重渲。
 */
export function useModelReadings(selection: ModelSelection | null): Omit<CatalogModel, 'id'> {
  const providerId = selection?.provider ?? ''
  const ids = useMemo(() => (providerId ? [providerId] : []), [providerId])
  const catalog = modelsBackend().reads.useCatalogRecord(ids, selection?.spaceId)
  return useMemo(() => {
    if (!selection?.provider || !selection.model) return UNKNOWN_MODEL_READINGS
    return readingsOf(catalog[selection.provider]?.find((m) => m.id === selection.model))
  }, [catalog, selection])
}

/**
 * 此刻这个模型的思考态 —— 药丸与右栏阶梯的**唯一读法**。
 * 判据仍然只有 `thinkingStateOf` 一处产地,这里只是把它接到两条订阅上
 * (目录那一格 + 那个空间的偏好那一格)。
 */
export function useThinkingState(selection: ModelSelection | null): ThinkingState {
  const readings = useModelReadings(selection)
  const prefs = modelsBackend().reads.useProviderPrefs(selection?.spaceId)
  return useMemo(
    () =>
      selection?.model
        ? thinkingStateOf(readings, prefs.configs[selection.provider], selection.model)
        : NO_THINKING,
    [readings, prefs, selection],
  )
}

/** 这一型的思考档在写盘没有 —— 阶梯据此不可再点(律③逐格)。 */
export function useThinkingSaving(selection: ModelSelection | null): boolean {
  return modelsBackend().reads.useThinkingSaving(selection)
}

/**
 * 此刻跑的是哪个模型 —— 组件侧唯一的读法(药丸、抽屉、读数环共用)。
 * 判据仍然只有 `resolveModelSelection` 一个产地,这里只是把它接到订阅上,
 * 与 `files-source.useSessionCwd` 逐条同构。
 *
 * `sessionId` 是**入参**而不是就地读总览 store:那会让这个模块 import
 * `expose/store`,而 `expose/store` 为了兑现草稿态的预选又要 import 这里 ——
 * 一个可以不长出来的环。调用现场本来就知道自己在哪条会话上。
 *
 * 交出去的选择对象带上这条会话所在的空间(实现答得出时;见文件头「空间」)—— 读数、思考态、窗口照它查。
 */
export function useCurrentModelSelection(sessionId: string): ModelSelection | null {
  const reads = modelsBackend().reads
  const spaceId = reads.useSpaceOf(sessionId)
  const session = reads.useSessionModel(sessionId)
  const optimistic = useModelsSource((st) => st.optimistic)
  const pending = useModelsSource((st) => st.pending)
  const prefs = reads.useProviderPrefs(spaceId)
  return useMemo(() => {
    const selection = resolveModelSelection(optimistic, sessionId || null, session, pending, prefs)
    return selection && spaceId !== undefined ? { ...selection, spaceId } : selection
  }, [optimistic, sessionId, session, pending, prefs, spaceId])
}
