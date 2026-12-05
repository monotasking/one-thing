import type { Attachment } from './types'

/**
 * **一条会话一份草稿**(W7-t / B2,设计 `workbench-2026-09.md` §8 W5)。
 *
 * ── 报障与病根 ────────────────────────────────────────────────────────
 * 真机读数(审计 B 第 79 条):A、B 两格会话并排,在 A 里打字 → 切到 B,B 的
 * 输入框里躺着 A 的稿;在 B 里接着打 → 回到 A,A 的稿已经被顶掉了
 * (`leak: true, aOverwritten: true`)。
 *
 * 病根是**输入框是外壳级的一件、而它的内容没有主人**:草稿住在那块
 * contenteditable 的 DOM 里,附件住在一格模块级 store 里,两样都只有一份,
 * 而屏幕上会话有好几条。W5-a 治过同型的一遍(聊天数据机器从模块级单例改成
 * 「一条会话一台 + 一张注册表」),这一格走的是同一条路:
 *
 *  · **按 `sessionId` 键**的一张表 —— 一条会话一份稿;
 *  · W7-t/B2 时 `.composerDock` 那只输入框组件**只有一个**(路线 B:它在
 *    `.center` 上不进树),渲染的是当前活动会话那份:换会话时先把旧那份存下来,
 *    再把新那份铺上去(接线在 `composer/components/Composer.tsx` 那一句
 *    layout effect 上)。**W5-c 路线 A 之后一片会话叶一只**,`sessionId` 是叶递
 *    下来的 prop、一格叶一辈子不变,于是那句接线在生产上只剩「挂载铺稿 / 卸载
 *    存稿」两条边 —— 这张表因此比从前更简单,而它一行都没改;
 *  · 丢弃时机只有一个 —— **那条会话被真的关掉**(`ContentKind.dispose`,
 *    在 `content/kinds/session.tsx` 上)。藏起来的会话叶照样留着稿。
 *
 * ── 为什么存 HTML 而不是纯文本 ────────────────────────────────────────
 * 那块可编辑区里 `@` 引用是**真节点**(不可编辑的 chip,真正代表的那截文本挂在
 * `data-token` 上,判词在 `ComposerInput.readDraft`)。存纯文本等于换一格会话
 * 回来 chip 就散成几个字 —— 而它散掉之后发送出去的那句话与人看见的不再是同一句。
 *
 * ── 「输入框高度」那一格 ──────────────────────────────────────────────
 * 它不是一格状态:那块可编辑区的高由内容自己撑(`Composer.module.css`),
 * 所以把 HTML 铺回去,高度当场跟着回来。这里因此没有它的位置。
 *
 * ── 热更 / 整页重载:「打到一半的字不许没」(2026-11-27 用户报障)────────
 * 表里那两条边(挂载铺稿 / 卸载存稿)只在**组件被正常拆掉**时成立。dev 下的
 * 热更有两条路都绕过它们:
 *  · 改了任何一只**非组件模块**(`composer/store.ts`、`useComposerSend.ts` …
 *    ——这个仓里绝大多数文件都是这种),React Fast Refresh 认不出边界,vite
 *    直接**整页 reload**,React 一帧卸载都不跑;
 *  · 整个 Electron 重启(`electron/**` 改动走的那条),窗口都是新的一扇。
 * 于是那张 Map 连同框里的字一起没了 —— 而人正打到一半。
 *
 * 修法是给表加一层**落盘**:`sessionStorage`(它的寿命正好是这扇窗,与这张
 * 表现行的寿命同一条,不是「跨重启的收藏」)。写口有两个,各说一件事:
 *  · `saveComposerDraft` —— 整份稿(切会话 / 卸载 / 关会话),与从前逐字同;
 *  · `saveComposerDraftText` —— **框里此刻那行字**(只 html 一格),由
 *    `ComposerInput` 每一次改 DOM 之后叫一声(`onDraftChange`)。它不进
 *    `DRAFTS`,只进下面那张 `LIVE`:整份稿里还挂着「附件对象 URL」这种
 *    落不了盘的东西,拿它去救热更,救回来的是一摞死链缩略图。
 *
 * 于是重载之后:模块初始化 `hydrate()` 把盘上那份铺回 `DRAFTS`,会话叶挂载照旧
 * `readComposerDraft` → `restore` —— 那条路一行没变。附件不在其中(对象 URL
 * 出不了这扇窗),文档里说清楚。
 *
 * 写是**每次输入同步写一趟**,不排队、不防抖:重载可能发生在任意一帧,而一个
 * 几百字节的 `setItem` 比一次键盘事件便宜;同理也没有 `pagehide` 监听 —— 最后
 * 一下输入的那一刻盘上就已经是它了。
 *
 * ── 寿命 ──────────────────────────────────────────────────────────────
 * 这张 Map 的寿命是「这个模块实例」,所以配一段 HMR 退役(09-01 立法);
 * 退役复用 `resetComposerDrafts()` 那一口,不写第二套。**但退役不擦盘上的那份**
 * —— 热更之后新一任模块接着 `hydrate()` 读回来,那正是这一层的用处。
 */

export interface ComposerDraft {
  /** 那块可编辑区的 `innerHTML`(chip 是真节点,见文件头)。 */
  html: string
  /** 这条会话上挂着还没发出去的附件。对象 URL 跟着它走 —— 丢弃时才 revoke。 */
  attachments: readonly Attachment[]
  /** 拍立得摞是展开着的吗。 */
  attOpen: boolean
}

const DRAFTS = new Map<string, ComposerDraft>()

/**
 * **一次交接**:`from` 那一格卸载时留下的稿要落到 `to` 上(新建会话绑真 id 那一拍)。
 *
 * 病与时机:⌘N / 「新会话」先在树上摆一格保留键 `session:new`,人当场就能打字;
 * 后端把 id 交回来之后那一格换成 `session:<id>` —— 内容层按 refId 分格,于是
 * 输入面板重挂一次。重挂前那一拍,旧面板的卸载钩子把稿存回 `''`;新面板读的是
 * 新 id 那一格(空),框里刚打的字当场消失 —— 用户报的「新建会话后,之前的
 * 数据变为空数据」。
 *
 * 所以绑定那一拍先登记这一次交接:源格的存稿改投到目标 id。只允许一次
 * (绑定这一刻只有一格保留键),存过就清掉。
 */
let handover: { readonly from: string; readonly to: string } | null = null

/**
 * **框里此刻那行字**,只有 html 一格(判词见文件头「热更 / 整页重载」)。
 *
 * `''` 是一格**合法的值**——它说的是「这一格里此刻没有字」,所以这里用的是
 * `set('')` 而不是 `delete`:删掉的话下面那趟落盘会退回去读 `DRAFTS` 里的旧 html,
 * 于是人清空的稿在重载之后又冒出来。
 */
const LIVE = new Map<string, string>()

/** 一份空稿。**同一个常量**,免得三处各写一遍 `{ html: '', … }` 而漏一格。 */
export const EMPTY_DRAFT: ComposerDraft = { html: '', attachments: [], attOpen: false }

/** 这一份是不是「什么都没有」—— 空稿不进表(表里躺着一堆空壳没有意义)。 */
function isEmpty(draft: ComposerDraft): boolean {
  return draft.html.trim().length === 0 && draft.attachments.length === 0
}

/* ── 落盘那一格 ──────────────────────────────────────────────────────────
 *
 * 形状是一张 id → html 的表。**只存 html**,附件(对象 URL)与 `attOpen` 不进:
 * 前者出了这扇窗就是死链,后者说的是那摞附件开没开,没有附件时它没有意义。
 * `v` 是形状的版本 —— 读到的不是这一版就当没读到(水合从不猜)。
 */
const STORAGE_KEY = 'onething.composer-drafts'
const STORAGE_VERSION = 1

interface PersistedTable {
  v: number
  drafts: Record<string, string>
}

/**
 * 这台宿主给不给 sessionStorage。**读写都包 try**:Node 与某些宿主上它是一个
 * 残缺的全局(有对象、没方法),`file://` / 隐私档里 `setItem` 还会抛配额错。
 * 拿不到就当没有 —— 救的是「打到一半的字」,不该反过来把输入框弄挂。
 */
function storage(): Storage | null {
  try {
    const s = (globalThis as { sessionStorage?: Storage }).sessionStorage
    return s && typeof s.getItem === 'function' && typeof s.setItem === 'function' ? s : null
  } catch {
    return null
  }
}

/**
 * 把此刻的表写进 sessionStorage。**`LIVE` 优先**:它说的是框里真正的字,
 * `DRAFTS` 那一份可能停在最后一次卸载 / 切会话那一拍(比 `LIVE` 旧)。
 * 空白的 html 不落盘 —— 与 `isEmpty` 同一条口径:空稿不留空壳。
 */
function persist(): void {
  const s = storage()
  if (!s) return
  const drafts: Record<string, string> = {}
  for (const id of new Set([...DRAFTS.keys(), ...LIVE.keys()])) {
    const html = LIVE.get(id) ?? DRAFTS.get(id)?.html ?? ''
    if (html.trim().length === 0) continue
    drafts[id] = html
  }
  try {
    if (Object.keys(drafts).length === 0) s.removeItem(STORAGE_KEY)
    else s.setItem(STORAGE_KEY, JSON.stringify({ v: STORAGE_VERSION, drafts } satisfies PersistedTable))
  } catch {
    /* 配额满 / 宿主禁写:救生圈没了,输入框照旧能用。 */
  }
}

/**
 * 模块初始化时把盘上那份铺回表里(热更与整页重载之后那一次)。
 * 认不出形状 / 版本不对就整份不算 —— 水合不猜。
 */
function hydrate(): void {
  const s = storage()
  if (!s) return
  let raw: string | null = null
  try {
    raw = s.getItem(STORAGE_KEY)
  } catch {
    return
  }
  if (!raw) return
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return
  }
  const table = parsed as Partial<PersistedTable> | null
  if (!table || typeof table !== 'object') return
  if (table.v !== STORAGE_VERSION || typeof table.drafts !== 'object' || table.drafts === null) return
  for (const [id, html] of Object.entries(table.drafts)) {
    if (typeof html !== 'string' || html.trim().length === 0) continue
    DRAFTS.set(id, { html, attachments: [], attOpen: false })
  }
}

/**
 * 存下这条会话的稿。**空稿等于删掉**:一格会话打完字又清空,表里不该留一具空壳。
 * `sessionId` 空串 = 「还没绑会话」那一态,它照样是一格合法的键(首开草稿态的
 * 那些字要留得住),所以这里**不**拿空串当缺席。
 */
export function saveComposerDraft(sessionId: string, draft: ComposerDraft): void {
  /*
   * 交接中的源格:这一份不是存回 `sessionId`,而是存到这次新建出来的真 id 上,
   * 并把源格那两格清掉(不清的话下一次开「新会话」还会读到这份陈稿)。
   */
  const to = handover?.from === sessionId ? handover.to : null
  if (to !== null) {
    handover = null
    DRAFTS.delete(sessionId)
    LIVE.delete(sessionId)
  }
  const target = to ?? sessionId
  if (isEmpty(draft)) {
    // 这一次 `persist()` 也把上面删掉的源格一起落了盘(空稿 = 删掉)。
    dropComposerDraft(target)
    return
  }
  DRAFTS.set(target, draft)
  LIVE.set(target, draft.html)
  persist()
}

/**
 * **登记一次草稿交接**:保留键那一格绑成真会话时叫一次(`bindNewSessionRef`)。
 *
 * 在切 ref 之前叫 —— 旧输入面板的卸载钩子随后才跑,它的存稿经上面那一格改投到
 * `to`;而新面板的挂载 layout effect 排在旧面板卸载之后,读到的就是同一份稿。
 * 先把此刻的 `LIVE` / `DRAFTS` 抄一份过去,是为了不依赖那个次序(两边都先有一份
 * 可读的稿);卸载那一拍再用整份快照覆盖它(附件与 `attOpen` 只有那一刻是准的)。
 */
export function handOverComposerDraft(from: string, to: string): void {
  if (from === to) return
  handover = { from, to }
  /*
   * 抄过去之后源格当场清掉:交接已经开始,源格不再是一个「还留着一份稿」的键。
   * 旧面板随后那一下输入 / 卸载都经上面的改投落 `to`,不会在 `from` 上复活;
   * 万一它没卸载(理论上到不了),盘上也不会留一份指向保留键的陈稿。
   */
  const live = LIVE.get(from)
  if (live !== undefined) {
    LIVE.set(to, live)
    LIVE.delete(from)
  }
  const draft = DRAFTS.get(from)
  if (draft !== undefined) {
    DRAFTS.set(to, draft)
    DRAFTS.delete(from)
  }
  persist()
}

/**
 * **框里此刻那行字**(判词见文件头「热更 / 整页重载」)。它只碰 `LIVE`,
 * 一个字节都不往 `DRAFTS` 里写 —— 整份稿的产地仍是「切会话 / 卸载」那两拍,
 * 那里才有附件与 `attOpen` 的真话。
 *
 * 内容没变就当场返回:输入法组字期间 `input` 会连发几次同样的现场。
 */
export function saveComposerDraftText(sessionId: string, html: string): void {
  // 交接已登记、旧面板还没卸载时,最后几下输入也要跟着落到新 id 上(理由见 `handover`)。
  const target = handover?.from === sessionId ? handover.to : sessionId
  if (LIVE.get(target) === html) return
  LIVE.set(target, html)
  persist()
}

/** 读这条会话的稿。没有 = 一份空稿(调用方不必判 undefined)。 */
export function readComposerDraft(sessionId: string): ComposerDraft {
  return DRAFTS.get(sessionId) ?? EMPTY_DRAFT
}

/**
 * **这条会话此刻有没有一份还没发出去的稿**(C2 转正之二的读口)。
 *
 * 它是**一句谓词**而不是让调用方自己去比 `readComposerDraft(id).html.trim()`:
 * 「什么算空稿」在这只文件里已经有一个产地(`isEmpty` —— 存稿那一口也读它),
 * 而外面再写一遍的下场是草稿多一格字段时两处判据分叉。
 *
 * 唯一调用点是 `content/session-open.previewSeatOf`:要换掉预览格之前先问一句
 * ——「里面有人打了字」就把它转正,另开一格预览。`LIVE` 也一起问(2026-11-27):
 * 它记的正是「刚打完、一次都还没卸载过」的那些字,而那正是这个读口最想知道的
 * 那一格 —— 从前这里答不到它,留账写在文件头上。
 */
export function hasComposerDraft(sessionId: string): boolean {
  const draft = DRAFTS.get(sessionId)
  if (draft !== undefined && !isEmpty(draft)) return true
  const live = LIVE.get(sessionId)
  return live !== undefined && live.trim().length > 0
}

/**
 * 丢掉这条会话的稿(会话被关掉 / 稿被清空)。
 * **对象 URL 谁造谁销**:附件的 URL 是 `composer/store` 造的,这里只是它的
 * 第三个销点 —— 所以销那一句由调用方注入(`configureDraftRevoke`),
 * 这只文件不认识 `URL.revokeObjectURL`。
 */
export function dropComposerDraft(sessionId: string): void {
  const gone = DRAFTS.get(sessionId)
  DRAFTS.delete(sessionId)
  LIVE.delete(sessionId)
  persist()
  if (!gone) return
  revoke?.(gone.attachments)
}

/**
 * **销附件 URL 那一口由 `composer/store` 注入**。理由是「谁造谁销」:URL 是那只
 * store 造的,它自己那两处(删一枚 / 发出去)已经在销了,这里是第三处 ——
 * 三处调同一只函数,而不是这只文件自己再写一遍 `URL.revokeObjectURL`。
 * 单产地的另一半好处:jsdom / 非浏览器宿主的缺席判据也只有一份。
 */
let revoke: ((atts: readonly Attachment[]) => void) | undefined
export function configureDraftRevoke(fn: (atts: readonly Attachment[]) => void): void {
  revoke = fn
}

/** 只给测试与整台壳重置:把这张表清空(附件 URL 一并销掉,**盘上那份也擦掉**)。 */
export function resetComposerDrafts(): void {
  handover = null
  for (const [id, gone] of DRAFTS) {
    DRAFTS.delete(id)
    revoke?.(gone.attachments)
  }
  LIVE.clear()
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    /* 与 persist 同一条:清不掉就算了。 */
  }
}

/** 只给测试:表里此刻记着哪几条会话。 */
export function composerDraftKeys(): readonly string[] {
  return [...DRAFTS.keys()]
}

/*
 * 水合排在一切定义之后:模块初始化时把盘上那份铺回 `DRAFTS`(热更 / 整页重载)。
 */
hydrate()

/*
 * 模块级可变状态的 HMR 退役(09-01 立法)。复用已有那口拆卸,不写第二套。
 *
 * **但这里不擦盘上的那份**,也不用 `resetComposerDrafts()` —— 那一口会连
 * sessionStorage 一起清掉,而热更之后要救的正是它。新一任模块在 `hydrate()`
 * 里把它读回来;`LIVE` 已经逐键落过盘,丢掉不影响。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    handover = null
    for (const id of [...DRAFTS.keys()]) {
      const gone = DRAFTS.get(id)
      DRAFTS.delete(id)
      if (gone) revoke?.(gone.attachments)
    }
    LIVE.clear()
  })
}
