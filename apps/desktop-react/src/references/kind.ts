import type { RefTag } from '@shared/references/ref-tag'
import type { LucideIcon } from '../components/icons'
import type { FileGlyph } from '../data/file-icons'
import type { MessageKey, MessageVars } from '../i18n'
import type { AskSpec } from '../composer/types'

/**
 * **一种引用 = 一份自述**(正本 `apps/desktop-react/docs/composer-references-2026-09.md` §2)。
 *
 * ── 这只文件里为什么一个种类名都没有 ──────────────────────────────────────
 * 仓根 CLAUDE.md「加功能不许改骨架 / 凡『按能力枚举』的地方改成『能力自述、别人读表』」
 * 在这条链上的字面落地。09-12 之前「一种引用」的知识散在五处各自枚举:
 * 拾取端(`DrawerKind` / `parseToken` 两条手写正则 / `usePickDrawer` 八处分支 /
 * `DrawerPickList` 六处分支)、落稿端(`ComposerInput.insert(kind)` 的闭合联合)、
 * 呈现端(`content/user-message.tsx` 两张 switch)。加一种引用要改五处;
 * 今天要改的是**它自己那只模块 + `references/index.ts` 一行登记**。
 *
 * 演练全文在正本 §3(「@ 一条会话」),守卫在 `__tests__/structure.test.ts`:
 * 那条演练在测试文件里现登记一份假自述,**一个生产文件都不改**。
 *
 * ── 五格 ──────────────────────────────────────────────────────────────────
 *   拾取 `source`  —— 哪个触发字符下出现、候选怎么查、一行画什么、组头念什么
 *   落稿 `draft`   —— 选中的候选变成哪一枚引用、它在句子里占哪几个字、怎么展开
 *   认出 `parse`   —— 从出站句子 / 从 `contentParts` 部件 / 从一格行内码里怎么认出它
 *   标签 `tag`     —— 这一枚在**线上那条 `<ref/>`** 里长什么样、怎么认回来(B2)
 *   呈现 `render`  —— 图标、标签、提示、可不可点(**数据,不是 JSX**);
 *                     09-14 起这一格是**三个宿主唯一那一份形**(草稿 / 在飞 / 落账)
 *   打开 `open`    —— 点了做什么
 *
 * 六格**没有一格是必填的**,而缺席各有各的意思(每一格自己那段注写着)。
 * 结构闸在 `registry.registerReferenceKind`:**有 `parse` 就必须有 `render`**、
 * **有 `tag` 也必须有 `render`** —— 认得出却画不出来,那是一格会在屏幕上开天窗的
 * 自述(两条是同一条理由的两个入口)。
 */

/** 触发字符。它是**触发的词汇表**,不是种类名 —— 多种引用共用一个字符是常态。 */
export type ReferenceTrigger = '@' | '/'

/**
 * 这个触发字符在句子的哪儿算数。
 *  · `anywhere`   —— 句中也触发(`@` 引文件是常态);
 *  · `line-start` —— 整段话以它开头才触发(命令是一句话的主语,不是句中的词)。
 */
export type ReferenceWhere = 'anywhere' | 'line-start'

/** 取数的四态。与 `data/file-mentions-source.FileMentionsStatus` 同形(那是它的第一个实现)。 */
export type ReferenceStatus = 'idle' | 'loading' | 'ready' | 'error'

/** 抽屉此刻的现场。每一种的 `useQuery` 都收同一份,自己决定要不要发。 */
export interface PickContext {
  /** 抽屉开在哪个触发字符下(null = 没开)。 */
  trigger: ReferenceTrigger | null
  /** 触发字符之后那几个字。 */
  query: string
  /** 这条会话的工作目录;拿不到 = null(判据的唯一产地在 `data/files-source`)。 */
  cwd: string | null
  /**
   * **`@` 从哪些目录里找**(09-18,正本 `docs/composer-open-dir-mentions-2026-09.md` §2.2)。
   * 工作目录在第一格(`primary`),其后是此刻开着、自述了 `referenceRoot` 的内容。唯一产地是
   * `references/roots.ts`;空 = 一个根都没有(退回宿主自己的搜索根)。
   *
   * 它与 `cwd` 并存而不是替掉它:技能按**工作目录**发现(`kinds/skill.ts`),那是另一个问题。
   */
  roots: readonly PickRoot[]
  sessionId: string
  /** **这一种此刻在不在场** = 抽屉开着、而且开的正是它那个触发字符。 */
  active: boolean
}

/** 一个 `@` 根。形状的判词在 `references/roots.ts`。 */
export interface PickRoot {
  /** 绝对路径,无尾斜杠。 */
  path: string
  /** 会话工作目录那一格。它的候选念相对路径、排在最前、不带根名。 */
  primary: boolean
}

/**
 * 一次取数的答案。**取数状态进契约**(正本 §2 修正②):抽屉的四态
 * (正在找 / 旧候选留屏 / 失败并陈 / 真无匹配)从这一格读,不再按种类特判。
 * 没有取数可言的那一种(命令是编译期常量)照实答 `ready`。
 */
export interface PickResult<Hit> {
  hits: readonly Hit[]
  status: ReferenceStatus
  /**
   * 一条候选都没有、而且这一种说得出**为什么**时那一句(S4-b 笔 9:新后端的 `@` 文件 —— 聊天会话没有工作目录)。
   * 缺席 = 照四态那张表说(正在找 / 没找成 / 无匹配)。
   */
  note?: MessageKey
}

/**
 * 抽屉里一行**画出来所需要的全部**,一格不多 —— 而且是**数据,不是 JSX**。
 *
 * 三格的分工照挤压纪律律一「一行恰有一个弯腰件」:`primary` 是身份(不许截),
 * `secondary` 是说明(唯一那个弯腰件,抢剩余宽 + 省略号),`meta` 是语法(不许截,
 * 窄档整格收掉)。只给 `primary` 的那一族(文件候选)因此是一行等宽路径。
 */
export interface RowSpec {
  primary: string
  /** `primary` 里哪几段是命中(UTF-16 下标,含头不含尾;后端判的,S4-b 笔 9)。缺席 = 不高亮。 */
  primaryRanges?: readonly { readonly start: number; readonly end: number }[]
  secondary?: string
  meta?: string
}

/**
 * 一枚引用**画成什么**。它是数据:`references/ReferenceChip` 只按这张表摆元素,
 * 一个种类名都不认得。
 *
 * ── 09-14:它从「气泡那一半的呈现」升成**三个宿主唯一那一份形** ─────────────
 * 从前输入框里那枚 chip 有自己的一格自述(`ReferenceDraft.chip` 交 `{label, tone}`,
 * 由 `ComposerInput` 拿 `document.createElement` 画),于是同一枚引用在草稿里是
 * `@相对路径`、在气泡里是 basename —— 一条消息按下回车之后换两次形。今天草稿里
 * 那一枚也是 `ReferenceChip` 画的(宿主节点 + portal),所以**这张表是唯一那一份**:
 * 输入框、在飞的乐观气泡、落账的气泡读的都是它。
 */
export interface ChipSpec {
  /** 外层类名(皮肤归各种类自己那份 CSS —— 「能力自述」的呈现半边)。 */
  className: string
  /** 屏幕上那几个字。 */
  label: string
  /** 标签外面那一层(截断 + 省略号那一格);缺席 = 标签直接当文字放。 */
  labelClassName?: string
  /**
   * 标签后面那一截**不许截断**的字(B2:文件那一枚的 `:12 · parseToken`)。
   *
   * 它与 `label` 分家的理由是挤压纪律律一「**一行恰有一个弯腰件**」:会缩的只有
   * `label`,而这一截是**语法** —— 把 `:12` 截掉之后这枚 chip 就在说谎(它指的
   * 是那一行,不是那份文件)。缺席 = 这一种没有要跟在名字后面的东西。
   */
  suffix?: string
  suffixClassName?: string
  /** 图标那一族。 */
  icon?: LucideIcon
  /** 文件 / 目录 / 链接那一族:交给 `FileGlyphMark` 画(图标包能覆盖)。与 `icon` 二选一。 */
  glyph?: FileGlyph
  iconClassName?: string
  /** 字符记号那一族(◇ 这种)。与 `icon` 可以并存,今天没有人两样都要。 */
  mark?: string
  /** 落在元素上的种类标记(门与测试按它找)。 */
  dataKind?: string
  /** 鼠标停上去说的整句;它同时是无障碍名。缺席 = 不挂提示、不挂 aria-label。 */
  tooltipKey?: MessageKey
  tooltipArgs?: MessageVars
  /**
   * **屏幕上那句提示改画成这条路径**(09-13)。给了就把悬停时看到的东西换成
   * 「名字一行 + 目录一行、家目录缩成 `~`」,而 `tooltipKey` 那一句
   * (「打开 /Users/…」)**留在 `aria-label` 上** —— 动词从可见文字里退出,
   * 无障碍名照旧说得出「这是可以打开的什么」,可见文字包含在无障碍名里,
   * WCAG 2.5.3 成立。
   *
   * 它与别处的 `TitleTip` 路径形是同一件事的同一格:**「这是一条路径」由这一种
   * 自述**,`ReferenceChip` 只读表,不许 `if (looksLikePath(label))`
   * (判词整段在 `content/model/title-tip.ts`)。缺席 = 提示就是 `tooltipKey`
   * 那句话。
   */
  tooltipPath?: { path: string; dir?: boolean }
  /**
   * **屏幕上那句提示就是这几个字**(09-14,给网页那一种用)。
   *
   * 它不过字典,因为它**是数据**不是文案 —— 一条 URL 没有中英两说。与
   * `tooltipKey` 互斥(同时给以 `tooltipPath` ▷ `tooltipText` ▷ `tooltipKey`
   * 为序,判词在 `ReferenceChip`)。
   */
  tooltipText?: string
  /** 可点 = 一枚真按钮(`open` 缺席时这一格必须是 false —— 屏幕上不该有按了没反应的东西)。 */
  clickable?: boolean
  /** `open` 答 false 时说的那句话(异步反馈纪律:失败得有人说话)。 */
  failKey?: MessageKey
  /** 那条通知的来源标(它进通知面板的分组,所以由种类自己说)。 */
  failSource?: string
}

/**
 * **右键一枚引用时那张动作表里的一行**(2026-11-24)。
 *
 * 它是**自述**:哪一种引用有哪几件可做的事由那一种自己说,`ReferenceChip` 只把
 * 表画成菜单 —— 那只文件里出现任何种类名都是骨架破了(见 `structure.test.ts`)。
 *
 * 缺席 = 这一枚没有右键菜单(左键那一下仍旧由 `open` 说,两件事互不替代)。
 */
export interface ChipAction {
  /** 菜单上那一行。走字典 —— 它是文案,不是数据。 */
  labelKey: MessageKey
  /** 那一行前面那枚图标。缺席 = 不画图标。 */
  icon?: LucideIcon
  /** 图标托底那一格用强调色(复制一类的「另一类动作」)。 */
  iconTone?: 'accent'
  /**
   * **就地反馈**(复制一类):有它 = 这一下不关菜单,那一行临时换成
   * 「已复制 / 没能复制」,过 `COPY_FEEDBACK_MS` 换回来。
   * 缺席 = 点完就关(开浏览器那两行)。
   */
  feedback?: { done: MessageKey; failed: MessageKey }
  /** 同 `open`:同步做完答 boolean,要等一发交 promise(答 false 走 `failKey`)。 */
  run(ctx: ReferenceOpenContext): boolean | Promise<boolean>
}

/**
 * **点这一枚的时候,它长在谁身上**(B2)。
 *
 * 由宿主递进来(`references/host-context`),不是这一枚自己知道的事 —— 同一枚
 * `<ref type="command"/>` 出现在两条会话里,点开要填的是各自那块输入框。
 * 每一格都可缺席:缺席 = 这一层宿主答不出这件事,由那一种自己决定降级成什么。
 */
export interface ReferenceOpenContext {
  /** 这一枚长在哪条会话里。缺席 = 不在任何一条会话里(独立渲染的一段 markdown)。 */
  sessionId?: string
  /**
   * **这条会话的工作目录**(11-25)。相对路径的行内链接靠它拼绝对路径 —— 与
   * `ReferenceCodeContext.baseDir` 是同一个事实、同一个产地,拿不到就缺席
   * (含义见那一格)。
   */
  cwd?: string
}

/** 抽屉宿主交给候选的那几口动作(选中这一条不落 chip 的那一族要用)。 */
export interface PickActions {
  /** 清空草稿。 */
  clearDraft(): void
  /** 把本体行切成问卷形。今天唯一的用户是那条 dev 扳机。 */
  openAsk(spec: AskSpec): void
}

/** ── 拾取 ────────────────────────────────────────────────────────────── */
export interface ReferenceSource<Hit> {
  trigger: ReferenceTrigger
  /** 缺席 = `anywhere`。同一触发字符下有人说 `line-start`,整个字符就按它来(见 registry)。 */
  where?: ReferenceWhere
  /**
   * 触发字符之后,除 `\w` 之外**还算 token 的字符**。`parseToken` 的字符组由
   * 同一触发字符下所有种类的这一格并起来 —— 所以 `@` 收 `.-`、`/` 收 `:-`,
   * 两边互不影响(并的是同字符下那几家,不是全表)。
   */
  tokenChars?: string
  /**
   * 这一组的组头。`always` = 空着也画 —— 给「这个触发字符下只有这一组」那一族:
   * 组头说的是整列是什么,不是「这里有几条」。缺席 = 不画组头。
   */
  group?: { key: MessageKey; always?: boolean }
  /** 选中那一行右端念的那句(「↵ 引用」/「↵ 运行」)。 */
  hint?: MessageKey
  /**
   * 候选怎么查。**它是一只 hook** —— 候选住在 zustand 里,取数由 effect 推着走。
   * 抽屉按注册序逐个调它,所以**注册表在渲染期间不许变**(演练与测试要在渲染
   * 之前登记;判词在 `registry.ts` 的 `referencePickKinds` 上)。
   */
  useQuery(ctx: PickContext): PickResult<Hit>
  row(hit: Hit): RowSpec
  /**
   * 这条候选**落稿时算哪一种**。缺席 = 就是这一种。
   * 今天唯一的用户:`@` 那一列里目录与文件是同一次取数的两种结果,
   * 而它们在气泡里是两种引用 —— 拾取归一家,落稿归两家。
   */
  kindOf?(hit: Hit): string
}

/** ── 落稿 ────────────────────────────────────────────────────────────── */
export interface ReferenceDraft<Hit, Ref> {
  /**
   * 抽屉选中的那条候选 → **这一枚引用本身**(09-14)。
   *
   * 从前这一格是 `chip(hit): ChipDraft` —— 「草稿里写什么」由落稿那一头说,
   * 而「气泡里画什么」由 `render(ref)` 说,于是同一枚引用有**两种写法**,
   * 用户看见的就是按下回车之后 chip 换一次形。今天落稿交出来的是 Ref,
   * 画成什么三个宿主一律问 `render(ref)`:**一枚引用只有一种写法**。
   */
  toRef(hit: Hit): Ref
  /**
   * 这一枚在**线上那句话**里占的那截字(`{{file:/abs}}` / `/cd`)。
   *
   * 它收的是 Ref 而不是候选 —— 草稿是可以存下来、铺回去、再发出去的,而那时候
   * 那条候选早就不在了(表已经换过好几批)。记号由 Ref 算得出来,是「Ref 才是
   * 真相」这句话的另一半。
   *
   * **不是可选格**:每一种落得了稿的引用都得说得出自己在句子里占哪几个字 ——
   * 缺席就只能回到「屏幕上写什么、交出去就是什么」,而那正是这一单拆掉的东西。
   */
  token(ref: Ref): string
  /**
   * 出站时记号 → 句子。缺席 = 记号本身就是句子。
   * **展开在草稿出口**(`ComposerInput.readDraft`,正本 §2 修正③):乐观上屏那
   * 一句必须与账本上的逐字相同,所以它不许再发生在端口里。
   */
  expand?(token: string): string
  /**
   * **这一枚在线上写成哪一形**(B2,正本 `docs/design/reference-tag-2026-09.md` §2.4)。
   *
   *  · 缺席 —— 有 `tag` 就写 `<ref/>`,没有才走 `token → expand` 那条老路;
   *  · `'token'` —— **压过 `tag`**,线上仍旧是那截记号。
   *
   * 今天说 `'token'` 的只有命令与技能,理由是同一句话:`/compact`、`/skill:x`
   * 是**一句话的主语**,引擎照它执行 —— 它们不是「指着一个东西」,改成标签就
   * 等于把一条要执行的命令改成一枚要渲染的引用。它们的 `tag` 因此只服务**认出**
   * (助手写的 `<ref type="command" …/>`),不服务出站。
   */
  wire?: 'tag' | 'token'
  /** 选完之后还要人填的那一截(灰色幽灵占位)。 */
  argHint?(hit: Hit): string | undefined
  /**
   * 选中这一条时**先问它**:答 true = 这一下由它自己消化掉了(不落 chip、不收抽屉)。
   * 缺席 = 照常落 chip。今天唯一的用户是那条 dev 扳机(选中即切问卷形)。
   */
  onPick?(hit: Hit, actions: PickActions): boolean
}

/**
 * 从**一格行内码**里认出来的那一半(09-20)。
 *
 * ── 它为什么存在 ──────────────────────────────────────────────────────────
 * 线上写法仍旧只有 `<ref/>` 那一条。这一格是**只读的识别器**,与 `@/abs` 那条
 * 旧正则同性质:模型不照提示词写、把路径包进反引号的时候(09-20 真机:一条
 * deepseek 会话重启后 6900 字正文里 `<ref` 零个、反引号绝对路径三个),壳照样
 * 认得出它指着什么。**没有人会写出**一格 `parse.code` 形的引用 —— 出站永远走
 * `tag` / `token`,所以它不是第二种写法,是「宿主接不住的路修宿主」的那一句。
 *
 * ── 判词 ──────────────────────────────────────────────────────────────────
 *  · 问的是**一格行内码的全文**,不是「在这格码里找一段子串」。一格码是一个
 *    不可分的整体(`` `npm run dev -- /a/b.ts` `` 里那条路径是命令的一部分,
 *    不是一枚引用),在里面挖字就会把一句命令劈成两半。
 *  · 答 `null` = 这一格不是我的,注册表接着问下一家。
 *  · **多家都认时按注册序第一个非 null 赢**。今天文件与目录判据互斥(尾斜杠),
 *    所以这条规则不决定任何现有行为,写下来是为了让第三家进来时有个答案。
 *  · 早退是**各家自己的事**:「首字符不是 `/` 也不是 `~` 就不是我」是路径那两种
 *    的知识,注册表不许知道 —— 所以那一句写在 `toRef` 的第一行(`path-ref.ts`)。
 */
export interface ReferenceCodeParse<Ref> {
  /**
   * 一格行内码的全文 → 这一枚引用。答 null = 不是我。
   *
   * `ctx` 是**那一格长在哪儿的事实**(11-25):今天只有一格 `baseDir` —— 会话
   * 工作目录,相对路径靠它才拼得出绝对路径。不需要它的种类就别收第二个参数
   * (TypeScript 允许少收),于是「哪些种类读了宿主事实」在这一行上是自明的。
   */
  toRef(text: string, ctx: ReferenceCodeContext): Ref | null
}

/**
 * 一格行内码识别时的**宿主事实**(11-25)。
 *
 * 与 `ReferenceOpenContext` 分开:识别只关心「相对路径相对谁」,不关心是哪条
 * 会话、点开要打给谁。两件事都由宿主给,但读它们的是链上不同的两拍。
 */
export interface ReferenceCodeContext {
  /**
   * 这一格所在会话的工作目录(绝对路径,判据的唯一产地是
   * `data/files-source` 的 `sessionCwdOf` / `useSessionCwd`)。缺席 = 这一拍没有
   * 基准(独立渲染的一段 markdown、没有工作目录的会话)—— 相对路径照旧不认,
   * 宁可画成一行码,也不拿页面 URL 去猜一个谁也没写过的路径。
   */
  baseDir?: string
}

/** 从**出站句子**里认出来的那一半。 */
export interface ReferenceTextParse<Ref> {
  pattern: RegExp
  /** 只在整条消息的开头认(命令那一族)。缺席 = 全文都认。 */
  at?: 'start'
  /** 同一位置上谁先试,大的先(`/skill:x` 比 `/x` 具体)。缺席 = 0。 */
  specificity?: number
  /**
   * 一次命中 → 一枚引用 + **它到底吃掉了哪一段**(绝对下标,相对这一截正文)。
   * 答 null = 这一条不是我的(扫描器接着试下一家 / 下一处)。
   *
   * `start` / `end` 与 `m[0]` 不必相等:文件那一族要把尾随标点**还给正文**,
   * 靠的就是 `end` 短于整条命中。
   */
  toRef(m: RegExpExecArray): { ref: Ref; start: number; end: number } | null
}

/** 引擎折出来的一格 `contentParts`。形状故意是宽的,收窄发生在各家的 `toRef` 里。 */
export interface ReferencePart {
  type?: string
  content?: string
  title?: string
  name?: string
  skillId?: string
  promptId?: string
}

/** 从 **`contentParts` 部件**里认出来的那一半。 */
export interface ReferencePartParse<Ref> {
  type: string
  toRef(part: ReferencePart): Ref | null
  /**
   * 这一格在**用户打的那句话里**长什么样(`/skill:x`、`{{prompt:id}}`)。
   *
   * 只有一个读者:`segment.displayTextOfParts` —— 把账本上的一条用户消息
   * 还原成发送方手里那句话,给 `reconcileOverlay` 的文本兜底比对用(引擎写账本前
   * 会把正文换成模型版,`content` 与那句话从来不是同一句;按 id 认领是正路,
   * 这一格只管旧引擎 / steering 那几条没有 id 可认的路)。缺席 = 这一格在
   * 那句话里不占字。
   */
  typed?(part: ReferencePart): string | null
}

/**
 * **这一种在线上那条 `<ref/>` 里的两半**(B2,正本 §2.4)。
 *
 * ── 为什么它是一格自述,而不是编解码器里的一张表 ──────────────────────────
 * `packages/shared/references/ref-tag.ts` 把 `type` 与每一格属性都当**不透明的
 * 字符串**读:它不知道 `file` 要 `path`、`reference` 要 `href`。知道这件事的只有
 * 这一格 —— 于是「加一种 `<ref type="session"/>`」是写一只 `kinds/session.ts`
 * 加一行登记,编解码器、`to-inline` / `to-blocks` / `InlineRun`、`segment.ts`
 * 一个字都不改(演练全文在正本 §3,守卫在 `__tests__/structure.test.ts`)。
 *
 * ── `toRef` 答 null 是**一等答案** ────────────────────────────────────────
 * `<ref type="file"/>` 少了 `path`:type 认得,这一枚不成立。那时按「认不出」
 * 处理 —— 画一枚中性不可点 chip,把原话摆在屏上。**永远不吞字**。
 *
 * ── `label` 是**通用属性**,但收不收由那一种自己说 ──────────────────────────
 * 编解码器把 `label` 与别的属性一视同仁地收进 `attrs`,宽容形
 * `<ref …>那几个字</ref>` 的标签文字也折在这一格里(`withLabel`)。提示词因此
 * 向模型承诺「想写什么字就写在 label 里」—— 而**兑现那句承诺的是各家的 `toRef`
 * / `render`**,不是编解码器:它连 `label` 是「屏幕上那几个字」都不知道,它只
 * 知道这是一格属性。
 *
 * 谁收:指着一个东西的那几种(文件 / 目录 / 技能 / 出处)—— 模型比壳更知道这一处
 * 在这句话里该念作什么。谁不收:**命令**(`kinds/command.ts` 写着判词)——
 * 它的字面就是要填进输入框的那一行,换几个字就是骗人。
 */
export interface ReferenceTagCodec<Ref> {
  /** 线上 type(`[a-z][a-z0-9-]*`)。**全表唯一**,重复登记直接抛。 */
  type: string
  /** 标签 → 这一种的 Ref。答 null = 属性不合法,按「认不出」画。 */
  toRef(tag: RefTag): Ref | null
  /**
   * Ref → 标签。**属性的插入序就是写出来的顺序**(编解码器按插入序渲染),
   * 所以这一格要按一个固定的次序建对象 —— 账本上的字节因此是决定性的。
   */
  toTag(ref: Ref): RefTag
}

export interface ReferenceKind<Hit = any, Ref = any> {
  /** 这一种的名字。全表唯一(重复登记直接抛,见 registry)。 */
  id: string
  source?: ReferenceSource<Hit>
  draft?: ReferenceDraft<Hit, Ref>
  /** 线上 `<ref/>` 那一半(B2)。有它就必须有 `render`(结构闸在 registry)。 */
  tag?: ReferenceTagCodec<Ref>
  parse?: {
    text?: ReferenceTextParse<Ref>
    part?: ReferencePartParse<Ref>
    /** 一格行内码整格是不是这一枚(09-20,只读识别器;判词在 `ReferenceCodeParse`)。 */
    code?: ReferenceCodeParse<Ref>
  }
  render?(ref: Ref): ChipSpec
  /**
   * 点了做什么。**同步开完就同步答**(`boolean`),要等一发才交一个 promise ——
   * 抽 pending 那一格的判据就是这个:交 promise 的才画「在飞」。
   * 缺席 = 只是个记号,不可点(`render` 那边的 `clickable` 要跟着说 false)。
   *
   * `ctx` 是**宿主的事实**(这一枚长在哪条会话里),由 `ReferenceChip` 从
   * `references/host-context` 读出来递进来。绝大多数种类用不到它 —— 那就别收
   * 第二个参数,TypeScript 允许少收。
   */
  open?(ref: Ref, ctx: ReferenceOpenContext): boolean | Promise<boolean>
  /**
   * **右键这一枚时那张动作表**(2026-11-24)。缺席 / 空表 = 没有右键菜单。
   *
   * 左键那一下不因为有了它而改变:`open` 说「默认怎么开」,这一格说「还能怎么开」。
   * 今天唯一的用户是出处引用(`kinds/link.ts`)—— 「在内置浏览器打开 / 在默认浏览器
   * 打开」两行;行内 markdown 链接读的是同一份 `content/link-open`,两个宿主不分叉。
   */
  actions?(ref: Ref, ctx: ReferenceOpenContext): readonly ChipAction[]
  /**
   * **这一枚引用把哪个资源摆在了助手面前**(09-18,正本
   * `docs/composer-open-dir-mentions-2026-09.md` §2.5.0)。答资源地址;缺席 / `null` = 不算。
   * 读者只有 `references/presented.ts`;发送时随命令走,后端今天只校验不授权(给鉴权留的入口)。
   */
  presents?(ref: Ref): string | null
}
 
