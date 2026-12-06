import type { ProjectedMessage } from '../../data/chat-view-types'
import type { MessageKey, MessageVars } from '../../i18n'
import type { CompactMarker } from '../compact/marker'
import type { TextBlock } from '../text/text-stream'
import type { BlockModel } from './blocks'
import type { TitleTip } from './title-tip'

/**
 * 段词汇 —— 一条消息**内部的排布单位**(§1)。
 *
 * 两层词汇的分工:**段**是「屏幕上从上到下依次是什么」,**块**是「一段富文本里的
 * 物件」。段里可以装块(`rich-text` 段就是 markdown 解析出来的块序列),反过来不行。
 *
 * 段是**类型层封闭的词汇**:它由装配管线独家产出,不接受插件或解析器扩展,所以这个
 * 联合就是全部 —— 加一种段先在这里加一支。但「谁生产、谁画」**不再枚举**(G 线 P3,
 * 正本 `docs/stream-geometry-2026-09.md` §20):每一型在 `content/segments/kinds/` 下
 * 自述它的产地(`node` / `claim`)、`View`、几何三问与 `prose`,装配与 `SegmentView`
 * 只读那张表。与块表的差别是**查不到就抛、不兜底**:块的产地有两个且将来要接插件,
 * 一个没见过的块是正常情况;段的产地正是表里那几条 def,一个查不到的段只能是装配错误。
 * 「未知算不算错误」不是风格问题,是「这份词汇由谁定义」的事实。
 *
 * **光标不是段**(P3 从词汇里删掉了那一支):它从来没有产地也没有消费者 —— P1 起光标
 * 住在尾槽(`message/TailSlot.tsx`),而 G4 的推论「只在流式期存在的东西不许住在流里」
 * 是永久的。那一格不是「等装配拿得到活跃态再收进来」,是不会再收进来。
 */

/** 大块二进制的引用(图片 / 附件),真正的字节在账本的 blob 里。 */
export interface BlobRef {
  hash: string
  bytes: number
  mime?: string
}

/**
 * 一个工具调用的**原始事实**(折叠器物化出来的那一份)。
 *
 * 词汇住在 model 层而不是 tools/ 下,是因为**段模型自己要带它**:C1 抽屉的详情是
 * 惰性的(`presenter.detail(call)` 只在抽屉真被拉开那一刻算),所以段里必须留着
 * 那份原始事实,而不是一个函数。它是纯数据、可序列化,与「模型是数据」不冲突 ——
 * 进模型的是**事实**,不是渲染。
 */
export type ProjectedToolCall = NonNullable<ProjectedMessage['toolCalls']>[number]

/**
 * 右端那一格的内容(成果词 / 失败原因 / 状态)。
 *
 * **不是一个已经翻译好的字符串**:presenter 是纯函数,拿不到当前语言;真在
 * presenter 里调一次 `t()` 的话,装配结果会被那一刻的语言腌进 memo,切语言时
 * 已经算过的行不会跟着变。所以模型只说「是哪一句 + 变量是什么」,翻译发生在
 * 渲染那一层(它订阅了 locale)。
 *
 * `text` 那一支是**后端说的原话**(错误信息、工具自报的标题)—— 它按定义不进
 * 字典:换一门语言它不该跟着变。
 */
export type ToolOutcomeModel =
  | { text: string }
  | { key: MessageKey; vars?: MessageVars }

/**
 * 工具卡那一行的数据(A1 + V2)。
 *
 * `status` 故意是 `string` 而不是后端那个联合:后端哪天加一档新状态,这里要能
 * **原样把那个英文枚举摆出来**,而不是在类型上假装它不存在(与 ChatStream 那张
 * 状态字典表同一条纪律)。
 */
export interface ToolRowModel {
  callId: string
  /** 图标名(components/icons 的注册键),不是组件 —— 模型不持有组件。 */
  icon: string
  /** 行首那个词:read 是文件名、bash 是命令首词 —— presenter 说了算。 */
  name: string
  /**
   * **头行里这一步叫什么** —— presenter 自述(§6.1)。
   *
   * 缺席是常态,回落规则是「工具名 + 行名(两者相同就只说一次)」:read 的行名是
   * 文件名,读作「read a.ts」,正是人要的那句。
   *
   * 有它的只有一种工具:行名**本身就是动词**的那种。`bash` 的行名是命令首词
   * (`rg`),按回落规则头行会读成「bash rg」—— 把首词念了两遍。
   *
   * 为什么是一格自述而不是 card.ts 里的一个 if:那个 if 里必须出现 `'bash'` 这个
   * 字面量,于是「头行怎么念」就成了**按能力枚举** —— 下一个「行名即动词」的工具
   * (`git` / `docker` / 一个插件工具)接进来,要么头行说错,要么再加一行 if。
   * 能力自述、card.ts 只读表,是这条纪律唯一的解法。
   */
  headLabel?: string
  command?: string
  /**
   * **收起的 working group 头行主标题** —— presenter 自述这一族调用在跑的时候
   * 该叫自己什么(`Reading file` / `Running command` / `Editing file` …)。
   *
   * 和 `headLabel` 同一条纪律:头行不按工具名枚举,叫法由懂这个工具的那一方给。
   * 缺席时 `baseToolRow` 已经填了 generic 那一句(`Using {tool}`),所以渲染层
   * 永远读得到一个 key,不猜。
   */
  workingLabel?: { key: MessageKey; vars?: MessageVars }
  /**
   * 收起的 working group 第三个读数里,这一类工具叫什么名词(`Read` / `Command` /
   * `Edit` …)。与 `workingLabel` 同一条自述纪律:动词由懂工具的人给,
   * 计数句不在渲染层按工具名枚举。
   */
  workingCountLabel?: { key: MessageKey; vars?: MessageVars }
  /** 收起的 working group 第二行摘要:`Read 1 file` / `Ran 1 command` … */
  workingSummaryLabel?: { one: MessageKey; many: MessageKey; vars?: MessageVars }
  /**
   * 悬停才看得到的全称(全路径 / 整条命令)。拿不到就缺席,不编。
   * **路径形由 presenter 自述**(09-13):交 `{ path }` 的那一种画成「名字一行 +
   * 目录一行」,交字符串的(bash 的整条命令、web 的 URL)照原样画。
   */
  title?: TitleTip
  /** 参数摘要(V2):文件名之后那一小段灰字。 */
  summary?: string
  status: string
  /** 右端成果词或失败原因(V2)。 */
  outcome?: ToolOutcomeModel
  /** 耗时(ms)。折叠器算得出就有,算不出就缺席 —— 渲染层不猜一个。 */
  durationMs?: number
  /**
   * **工具自报的三格事实**(ACP A2-c;产地 `tools/result.ts`,由 `baseToolRow` 统一读,
   * 所以哪个 presenter 都自动带上 —— 不是「ACP 的 presenter 才有」,是「结局里写了就有」):
   *
   *  · `phase` —— 还在跑时跑到哪一步(`pending` / `in_progress`),右端画「等待 / 进行中」;
   *  · `locations` —— 碰过的那几处,卡脚一行可点的 `path:line`;
   *  · `terminalId` —— 嵌着的那一格终端,卡脚一颗「打开终端」。
   *
   * 缺席是常态(本地工具一格都不写),渲染层见不到就一个节点都不多画。
   */
  phase?: 'pending' | 'in_progress'
  locations?: ReadonlyArray<{ path: string; line?: number }>
  terminalId?: string
}

/**
 * 清单里的一格:**一行 + 它背后那份事实**。
 *
 * 两件东西必须一起走:行是画出来的那一行(presenter 的产物),call 是抽屉被拉开
 * 时才用得上的原始事实。分开放会让「哪一行对应哪一次调用」变成渲染层要重新配对
 * 的活儿 —— 配对是装配的事,不是画画的事。
 */
export interface ToolStepModel {
  row: ToolRowModel
  call: ProjectedToolCall
}

/**
 * 卡里的一格(展开时的一行)。
 *
 * **同名连续调用聚合在数据层**,不在渲染层:`children` 是逐条,`count` 是几条。
 * 聚合键是**工具名**而不是行名 —— 连读两个文件时行名是两个文件名,但它们仍然
 * 是「read ×2」;按行名聚合会把它们当成两种东西。
 */
export interface ToolCardEntry {
  /** 聚合键 = 工具名。 */
  tool: string
  /** 代表行:`count === 1` 时就是它本身,聚合时取首条(图标从它来)。 */
  row: ToolRowModel
  count: number
  /** 逐条。`count === 1` 时它就是 `[row 对应的那一格]`,不另设空数组特例。 */
  children: ToolStepModel[]
  /** 这一格里失败了几条(聚合行上那点红)。 */
  failed: number
}

/**
 * 多步卡的**头行**(§6.1)。
 *
 * 它不是一句旁白(「执行了 7 步」那种计数句 C2-a 退役了),而是**这几步本身**:
 * 一叠最多三枚工具图标 + 由各步的名拼成的摘要句 + 右端总耗时与失败点。
 * 计数只在「×N」聚合上出现 —— 那是事实,不是徽。
 */
export interface ToolCardHead {
  /** 图标名叠(最多三枚),按工具**种类**首次出现序去重 —— 种类没变就不重画。 */
  icons: string[]
  /** 摘要句「rg · read ×3 · edit ChatStream.tsx」。 */
  text: string
  /** 失败条数(0 = 右端不画那一格)。 */
  failed: number
  /** 总耗时(ms);一条都算不出就缺席。 */
  durationMs?: number
  /** 还有步没收场 —— 头行的色调按它走。 */
  live: boolean
  /** 收起的 working group 主标题:当前那一步的短动作(来自 `row.workingLabel`)。 */
  action?: { key: MessageKey; vars?: MessageVars }
  /** 主标题下面那一行:当前那一步的目标 / 命令 / 路径。 */
  detail?: string
  /**
   * 已经出现过的步骤(时间序,不预置未来步)。每一步只有图标与状态:
   * 步骤轨说的是「已经走过什么」,不是「还剩几步」。
   */
  rail?: readonly { icon: string; status: string }[]
  /** 按工具类型聚合的计数 —— 只统计已经出现过的步骤。 */
  counts?: readonly {
    key: MessageKey
    vars?: MessageVars
    count: number
    summaryOne: MessageKey
    summaryMany: MessageKey
    summaryVars?: MessageVars
  }[]
}

/**
 * 一张工具卡(§6.1「一件事一张脸」)。
 *
 * 一次调用与连续多次调用是**同一个模型、同一张壳**:两者都有 `head`(收起时的
 * working group 头行),一次调用只是 `steps.length === 1`。
 *
 * `steps` 是**时间序,不重排**(拍点 ⑨:失败不置顶)——顺序是这张卡唯一的结构,
 * 把出事的那条提上来等于把「先做了什么」抹掉。`entries` 是同一批 step 的聚合视图
 * (同名连发折成一格),两者指向**同一批对象**,不是两份拷贝。
 */
export interface ToolCardModel {
  /** 逐步,时间序。 */
  steps: ToolStepModel[]
  /** 这条消息还在流 —— 头行据此保持「进行中」,不因为当前工具跑完就变「用时」。 */
  running?: boolean
  /** 这条消息此刻真的在思考(reasoning 是序列最后一件)。 */
  thinking?: boolean
  /** 展开时按格画;`entries` 里的 children 就是 `steps` 里的那些对象。 */
  entries: ToolCardEntry[]
  /** 有工具调用就有头(一次调用也算一个 working group)。 */
  head?: ToolCardHead
  /** 调用数(= steps.length,聚合之后与 entries.length 不再相等)。 */
  total: number
  /** 失败条数。 */
  failed: number
  /**
   * 这一族自带的卡面名(呈现器自述的 `face`;`tools/card-faces.ts`)。缺席 = `ToolCard` 那一张。归组保证一张卡里
   * 只有一族,所以它是整张卡的事实,不是哪一步的。
   */
  face?: string
}

/**
 * 一条来源(检索段清单里的一行、预览卡里的一张脸)。
 *
 * **一份事实两处呈现**:清单行与(将来的)引用预览卡读的是同一个对象,不是各取
 * 各的一份 —— 两份就会分叉。
 */
export interface ResearchSource {
  /** 段内稳定身份:`<引入它的那次调用 id>#<序>`。同一个 URL 在一段里只有一条。 */
  id: string
  url: string
  title?: string
  /** 域名(去 `www.`);解析不了就是原样那串字符 —— 不编一个。 */
  domain: string
  /** 摘录:搜索结果的 snippet 或打开页面的 excerpt,已剥 HTML。取不到就缺席。 */
  excerpt?: string
  /**
   * 摘录里的命中词:`[起, 止)` 下标对,落在 `excerpt` 上。
   *
   * 搜索引擎把命中词包在 `<b>` / `<strong>` 里回来 —— 剥标签时**记下位置**而不是
   * 把标签留着:那是外部文本,当 HTML 渲染是注入口;屏幕按位置自己画粗体。没有就缺席。
   */
  excerptMarks?: ReadonlyArray<readonly [number, number]>
  /** 引入它的那次调用 —— 来源行点开的抽屉认这一格。 */
  callId: string
  /** 被 `web_open` 真打开过。 */
  opened: boolean
  /** 打开它的那次调用(有就用它开抽屉:比「搜到过它」更贴近人想看的东西)。 */
  openCallId?: string
  /**
   * 打开的结局。**没打开过就缺席** —— 不拿「搜索成功」冒充「页面打开成功」:
   * 搜到一条链接和读到那一页是两件事,后者常常失败(反爬、无正文)。
   */
  openStatus?: 'ok' | 'failed'
}

/**
 * 按查询词分的一组。
 *
 * 未署名组(`query` 缺席)是**开在最前的 `web_open`**:模型直接给了一个 URL,
 * 没有先搜。给它编一个查询词是造事实,所以它自成一组、用「直接打开」当组头。
 */
export interface ResearchQueryGroup {
  /** 组的稳定身份(渲染 key)。 */
  id: string
  /** 查询词。未署名组缺席。 */
  query?: string
  /** 产生这一组的那次 `web_search`(未署名组没有)。 */
  callId?: string
  sources: ResearchSource[]
}

/**
 * 检索的一步 —— 流中态步骤单里的一行(按发生先后)。
 *
 * 一次 `web_search` 带几条查询词就是几步(每条查询词各自有结果数);一次 `web_open`
 * 是一步。`status` 说的是**这一步**的结局:搜索 = 调用的结局,阅读 = 页面的结局
 *(调用成功而页面没读到正文也是 `failed`,与 `ResearchSource.openStatus` 同一条判据)。
 */
export interface ResearchStep {
  /** 段内稳定身份(渲染 key)。 */
  id: string
  kind: 'search' | 'open'
  status: 'running' | 'ok' | 'failed'
  /** 搜索那一步的查询词。 */
  query?: string
  /** 搜索那一步带回几条结果。没收场或读不到就缺席。 */
  resultCount?: number
  /** 阅读那一步的域名 / 标题。 */
  domain?: string
  title?: string
}

/** 流中态那一行现在在忙什么 —— 由**最后一次还没收场的调用**说了算。 */
export interface ResearchActivity {
  kind: 'search' | 'open'
  query?: string
  domain?: string
  title?: string
}

/** 检索段(§5.3 四件套读它)。 */
export interface ResearchEpisodeModel {
  /** 按查询词分组的清单(展开态画它)。 */
  groups: ResearchQueryGroup[]
  /**
   * 全部来源,按首次出现序、按 URL 去重 —— `groups` 里的**同一批对象引用**。
   * 收起行的「N 个来源」数的就是它,所以它与清单上看得见的行数逐条相等。
   */
  sources: ResearchSource[]
  /** 署了名的查询词(收起行的「M 组查询」数的是它的长度)。 */
  queries: string[]
  /** 段里每一次调用的行 + 事实:来源行的抽屉按 callId 到这里取。 */
  steps: ToolStepModel[]
  /** 按发生先后的每一步(流中态的步骤单画它)。 */
  trail: ResearchStep[]
  /** 真读到正文的页面数(收起行「细读 M 篇」)。 */
  openedCount: number
  /** 失败了几次调用。 */
  failed: number
  /** 失败了几次搜索(收起行右端的红字之一)。 */
  failedSearches: number
  /** 打开过却没读到正文的来源数(收起行右端的红字之二)。 */
  unreadCount: number
  /** 总耗时(ms);一次都算不出就缺席。 */
  durationMs?: number
  /** 还有调用没收场 —— 画流中态行而不是收起行。 */
  running: boolean
  /** 只在 `running` 时有。 */
  active?: ResearchActivity
}

export type SegmentModel =
  /**
   * 思考。`live` 的产地是折叠器给的 `isStreaming`。
   *
   * **它不是一个字符串,是一串块 + 一条活动尾**(正本 `docs/thinking-stream-2026-09.md`
   * §3)。理由与 `rich-text` 带 `offsets`/`ids` 那一条完全相同:流式期间同一段字每帧
   * 重画一次,而「哪一截已经定了、哪一截还在长」是**装配的事实**,不该让渲染层每帧
   * 自己猜一遍。`blocks` 里的对象跨帧是**同一个实例**(`content/text/text-stream.ts`),
   * 所以渲染层 memo 的那一层连比都不用比。
   *
   * `preview` 是收起时唯一挂载的那点字(前 240)。它进模型而不是渲染层现切,是因为
   * 「收起时挂什么」是这一段的事实:正本 §0 量到停靠池里 175 段旧思考共 104 万字,
   * 收起态若挂全文,那 104 万字就一直在 DOM 里。
   *
   * `latest` 是**同一条理由的第二格**(G 线 P1,2026-09-20):这块思考还在进行时
   * 收起态那一行显示的是**末尾**那 240 字(`textLatest`),之后换回 `preview`。两格
   * 都在模型里,因为「收起时挂什么」在这两种时刻是两个不同的事实,而渲染层不许拿
   * 6 万字的串现切(判词在 `assemble/text.ts` 的 `textLatest` 上)。
   *
   * **`live` 与 `thinking` 是两句话,不许合并**(P1b 裁定 D,2026-09-21):
   *  · `live` = **这条消息**还在流 —— R 线块冻结的判据,`textToFrame` 拿它决定
   *    哪一截已经定了;
   *  · `thinking` = **这一块思考**此刻还在进行 = `live` ∧ 它是序列上的最后一件。
   *    模型转去写正文之后,前面那块思考的 `live` 仍为真而 `thinking` 已经是假 ——
   *    用户 09-21 报的正是这个差:「think 区域的流式动画效果在这块思考结束后应该
   *    停止」。为什么判据是「最后一件」而不是账本上的 `part.ended`,写在
   *    `assemble/index.ts` 那段循环上面。
   */
  | {
      kind: 'thinking'
      blocks: readonly TextBlock[]
      tail: string
      live: boolean
      thinking: boolean
      preview: string
      latest: string
    }
  /**
   * markdown 解析的产物。
   *
   * `offsets[i]` = `blocks[i]` 在**源文本里的起始偏移** —— 它是解析的一个事实
   * (mdast 的 `position.start.offset`),不是渲染的字段:流式重解析时,同一个块
   * 的源偏移逐帧不变,而它的**下标会变**(前面插进来一个块,后面全体平移)。
   * key 由偏移派生(assemble/key.ts),React 因此不会在流式期间把代码块整棵重挂。
   *
   * 与「key 不进模型」不冲突:进模型的是**偏移**(哪来的),不是 key(怎么画)。
   */
  /**
   * `ids` 是 R4a 的**块流身份号**(与 blocks 一一对应)。旧路缺席 —— 那时身份由
   * 渲染侧按 `offsets` 现算。两列并存不是重复:偏移是**解析事实**(工具产地的块
   * 序列没有它),身份号是**流的事实**,将来资产型的号会由内容地址派生而不是偏移。
   */
  | {
      kind: 'rich-text'
      blocks: BlockModel[]
      offsets: readonly number[]
      ids?: readonly string[]
      /**
       * **还在流的那一段不在这里解析**(2026-11-28,正本 `docs/streaming-text-2026-11.md`)。
       *
       * 流式时有节奏缓冲:屏幕上该显示的是全文的一个**前缀**,而那个前缀每 50ms
       * 才往前走一格 —— 它是一条随时间变的读数,不是装配那一刻的事实。装配是纯
       * 函数,拿不到「此刻是第几毫秒」,所以流式期的 `blocks` 是空的,原文放在
       * `text` 里,由 `segments/kinds/rich-text.ts` 的 `View` 订阅缓冲、现解析。
       *
       * 落定那一刻 `live` 变假、`text` 缺席、`blocks` 回来 —— 两条路给出的块身份号
       * 逐字相同(产地派生),所以收尾不重挂(那条纪律由 `assemble` 的缓存与
       * `blockKey` 一起保证)。
       */
      live?: boolean
      /** 流式期的原文(`live === true` 时在场)。 */
      text?: string
    }
  /**
   * 挨着做的那几件事。**一次调用也是一张卡** —— C2-a 起单发与连发是同一个组件、
   * 同一张壳(§6.1);单发与连发都有 working group 头行。
   *
   * 从前这里还有一格 `{kind:'tool'}`,09-01 P2 撤掉:段种带进 key,第二次调用一
   * 到达同一位置就换段种,React 把整段卸载重挂(真机 t=6614 那一帧整行替换)。
   * 「画成一行还是画成头行 + 一列」是呈现的事,不该决定「这是不是同一件东西」。
   * 段种名 `tool-group` 一字不改,理由同上:改名就是换 key 就是重挂。
   */
  | { kind: 'tool-group'; card: ToolCardModel }
  | { kind: 'research'; episode: ResearchEpisodeModel }
  /**
   * **压缩折痕**(U2,设计正本 `docs/compact-seam-2026-09.md`)。
   *
   * 账本上它只是一条 system 消息,正文是一段 JSON;装配管线**按内容自述**把它认出来
   * (`content/compact/marker.ts` 的 `parseCompactMarker`),于是「这条 system 消息
   * 是不是压缩标记」这个判断有且只有一个产地,MessageRow 与 SegmentView 都不加分支。
   *
   * 段里装的是**已经解析好的事实**,不是那串 JSON:折痕不自己解析,读数环读的也是
   * 同一只函数 —— 两个消费方各 `JSON.parse` 一次就是两份对协议的理解。
   */
  | { kind: 'compact'; marker: CompactMarker }
  | { kind: 'image'; blob: BlobRef }

export type SegmentKind = SegmentModel['kind']
