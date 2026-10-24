import type { ThinkingRung } from '../providers/store'
import type { CatalogModel, ModelSelection, ProviderOption, ProviderPrefs } from './models-view'

/**
 * **模型这一面的接缝**(S4-b 笔 8;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2、§6 笔 8)。
 *
 * `models-source.ts` 里随后端而变的是三件事:**取数**(哪几家、每家列哪几型、目录读数、这条会话记着哪一型)、
 * **写**(换会话的模型、选中即默认、改思考档)与**推送**(什么说明那几格旧了)。这三件经这里走,各后端一套实现
 * (旧的在 `models-backend-legacy.ts`,新的在 `next/models-next.ts`),只在 `backends.ts` 挑;乐观牌、
 * 「下一条新会话用谁」、切模型那只 mutation 与它的对账次序、三层推导(`resolveModelSelection`)与思考判据
 * (`thinkingStateOf`)都留在 `models-source.ts` / `models-view.ts`,两套共用。
 *
 * ── 为什么读法是一组 hook(`reads`)──────────────────────────────────────
 * 两边缓存的形状不同:旧的是三族 query(当前空间那份设置、全机一份名册、按 (空间, provider) 一格目录),
 * 新的是一个空间一份 `models.list`(名册、模型卡、思考档位一发全到)。共用一套 hook 就得先把一边翻成另一边的
 * 词汇,所以「怎么订、订哪一格」由各实现自己说,`models-source.ts` 的 hook 只把结果接到判据上。
 * 一程只连一台后端(`platform/backend-kind.ts`),同一个组件这一生调到的永远是同一组 hook,不违反 hook 的次序规矩。
 * hook 放在一只对象里而不是类的方法上:类里的 hook 过不了 `react-hooks/rules-of-hooks`。
 *
 * ── 空间 ─────────────────────────────────────────────────────────────────
 * `spaceId` 缺席 = 当前空间。旧实现忽略这一格(它的设置与目录本来就按当前空间认格);新实现按它取那个空间的
 * `models.list` —— 一条会话的目录是它所在空间的那一份(`reads.useSpaceOf`)。
 */
export interface ModelsBackend {
  /** 连通后启动一次(幂等):订上「这几格旧了」的推送,并把当前空间那一份先问上。 */
  start: () => Promise<void>
  /** 当前空间那一份重读一次(设置在别处改过之后)。 */
  refresh: () => Promise<void>
  /** 读数环要窗口时:确保这一家的目录问过。 */
  ensureCatalog: (providerId: string) => Promise<void>
  /** 抽屉打开时:确保可见那几家的目录问过(`current.spaceId` 说是哪个空间的)。 */
  ensureVisibleCatalogs: (current: ModelSelection | null) => Promise<void>
  /**
   * 把一条会话绑到这一型。**从下一轮起生效,历史照留**。后端说不行就抛,原话在 `message` 里
   * (调用方那只 mutation 负责回滚与通知)。
   */
  setSessionModel: (sessionId: string, provider: string, model: string) => Promise<void>
  /** 绑成之后让「会话事实」那一层追上(撤牌之前要等的那一口)。不抛。 */
  confirmSessionModel: (sessionId: string) => Promise<void>
  /** 选中即默认(09-22):这个空间以后新会话默认用谁。这一侧没有这件事时什么都不做。失败由这一侧自己说。 */
  rememberDefault: (provider: string, model: string) => Promise<void>
  /** 改这一型的思考档(按模型记,U50)。失败由这一侧自己回滚并说。 */
  setThinking: (selection: ModelSelection, rung: ThinkingRung) => Promise<void>
  /** 测试与 HMR:退订、缓存归零,回到没启动过的样子。 */
  reset: () => void
  /** 组件侧的读法(一组 hook,见文件头)。 */
  readonly reads: ModelsReads
}

/** 会话事实那一层:这条会话记着的那一对。`model` 为空 = 它没记(用的是缺省)。 */
export interface SessionModelFact {
  provider: string | null
  model: string | null
}

export interface ModelsReads {
  /** 这块面板的会话在哪个空间(空串 = 草稿态 → 当前空间)。旧实现答 undefined(一律当前空间)。 */
  useSpaceOf: (sessionId: string) => string | undefined
  /** 这条会话记着哪一对。不知道(没有这条 / 还没读到)= undefined。 */
  useSessionModel: (sessionId: string) => SessionModelFact | undefined
  /** 抽屉里列哪几家(合流之后的那一张)。缺席时交恒等的空表。 */
  useProviderOptions: (spaceId?: string) => readonly ProviderOption[]
  /** 那个空间的窄投影(开关、每家列哪几型、默认那一家、逐模型的思考档)。缺席时交 `EMPTY_PREFS`。 */
  useProviderPrefs: (spaceId?: string) => ProviderPrefs
  /** 这几家的目录(没拉过的家不进表)。身份稳定:没有一格真的变过就是同一个对象。 */
  useCatalogRecord: (providerIds: readonly string[], spaceId?: string) => Readonly<Record<string, CatalogModel[]>>
  /** 这一型的思考档在写盘没有(阶梯据此不可再点,律③)。 */
  useThinkingSaving: (selection: ModelSelection | null) => boolean
}
