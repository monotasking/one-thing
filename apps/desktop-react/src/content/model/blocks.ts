import type { InlineNode } from './inline'

/**
 * 块词汇 —— 富文本里的**物件单位**(§1)。
 *
 * 三条读法:
 *
 * 1. **模型是数据,不是组件**。这里一个 React 类型都没有,也没有一个函数指针:
 *    块可序列化、可深比、可单测。谁来画由注册表(blocks/registry.ts)按 `kind`
 *    查表决定 —— 同一个 `code` 块,来自 markdown 围栏还是来自 read 工具的结果,
 *    画出来是同一个组件。这是「一张注册表,两个产地」的落点。
 * 2. **`figure` 不枚举图种**:`figKind` 是二级注册表的键(§3.3)。今天只有
 *    mermaid,明天来 sequence / math / gantt 时这张表一行都不改。
 * 3. **`source-fallback` 是一切失败的归宿**:解析不出来、注册表不认识、渲染器
 *    抛错,统统落到它 —— 源码永远可见。这不是兜底的客气话,是全系统的失败语义,
 *    所以它是一等公民,和 `code` 平级。
 *
 * P0 只有 `paragraph` 与 `source-fallback` 有渲染器;其余变体的类型先立着 ——
 * 词汇是一次拍板的事,渲染器是逐期补的事,两件事不必同时发生。
 */

/** 结构化 diff 的一段。`edit`/`write` 工具的 changes 与 markdown 的 ```diff 围栏共用。 */
export interface DiffHunk {
  /** 原文起始行(1 基);拿不到结构时缺席。 */
  oldStart?: number
  newStart?: number
  /**
   * `@@ …… @@` 那一行的**原文**(P3 补)。
   *
   * 不由 oldStart/newStart 现合成:真实的 hunk 头后面常挂一段所属函数名
   * (`@@ -1,7 +1,9 @@ function foo()`),合成出来的那一行会把它吞掉。存原文是
   * 「解析不动的东西原样透传」这条纪律在结构化字段上的同一个答案。
   * 碎片 diff(没有 @@ 的那种)这一格缺席,渲染时就没有头行。
   */
  header?: string
  lines: DiffLine[]
}

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx'
  text: string
}

export type BlockModel =
  | { kind: 'paragraph'; inline: InlineNode[] }
  | { kind: 'heading'; level: 1 | 2 | 3; inline: InlineNode[] }
  /**
   * 一项是**一串块**,不是一行行内树(08-31 真机报障后升级)。
   *
   * 从前是 `InlineNode[][]` —— 一项装不下子块,于是项里的围栏 / 表 / 引用只能取源码
   * 原文当字面文字塞进去,屏幕上就是 ``` ```lua ``` 四个字符明晃晃地摊着。
   * 升成 `BlockModel[][]` 之后,项内是什么由**同一张注册表**画(铁律 1:嵌套 =
   * 注册表复用),和引用块的 `blocks: BlockModel[]` 是同一个答案。
   *
   * 子列表也是项内的一个 `list` 块(2026-11-26 起)—— 层级是真 DOM 嵌套,
   * 顺序、记号类型、有序起点各归各层;从前那条「拍平一层」的裁定已翻。
   */
  | { kind: 'list'; ordered: boolean; items: ListItemModel[] }
  | { kind: 'quote'; blocks: BlockModel[] }
  /** `closed:false` = 流式中还没闭合的围栏(§6 的流式契约靠它成立)。 */
  | { kind: 'code'; lang: string | null; source: string; file?: string; closed: boolean; numbers?: 'single' }
  | { kind: 'table'; caption?: string; head: InlineNode[][]; rows: InlineNode[][][] }
  | { kind: 'figure'; figKind: string; source: string; title?: string }
  /**
   * 纸上居中的一行公式(`$$…$$` / `\[…\]`)。
   *
   * `source` 是**定界符之内**的那段 TeX,不含 `$$` / `\[` —— 与行内那一档
   * (`InlineNode` 的 `math`)是同一件东西的两个位置,所以两边装的是同一种内容。
   *
   * 它**不是 figure 的一种图种**,虽然 §3.3 当初把 katex 列在图种表的候选里。
   * 三条差别把它挡在那张表外面:图是 `object`(白卡 + 檐 + 放大 + 导出 PNG),公式是
   * 纸上的一行字,套卡等于把一句话装进相框;图种表交出来的是一段 SVG,katex 交出来
   * 的是一段 HTML;图在流式期由 `code(closed:false)` 代画,而公式从第一个 `$$` 起
   * 就是 math 块(micromark 的 math flow 不等收尾就开块)。
   *
   * `closed` 与 code 的那一格是**同一条流式判据**:只从源文本看得出来(AST 对一个
   * 没收尾的 `$$` 一样产出 math 节点,它在 EOF 处闭合),判据只有 to-blocks.ts 一处。
   */
  | { kind: 'math'; source: string; closed: boolean }
  /**
   * 独占一段的图 —— **一件物件**(正本 §1)。
   *
   * mdast 里 image 永远是行内节点,所以「块」这一档是翻译表提升出来的:一段里只装
   * 着一张图(前后只有空白)时它是物件,夹在字里时它留在段落里当行内词。判据只有
   * `to-blocks.ts` 一处 —— 两处判必然分叉成两种真相。
   *
   * `alt` 永远在(没写就是空串):它是复制正文时代替这张图的那句话,缺席与空串在
   * 消费侧是同一件事,给它一个「可能没有」的格子只会让每个读者各判一次。
   */
  | { kind: 'image'; ref: ImageRef; alt: string; title?: string }
  /**
   * `source` 是那段**统一 diff 原文**(P3 补)。
   *
   * 结构(hunks / stat)是从它解析出来的**投影**,不是替代品:「查看源码」与降级
   * 都要拿到作者/引擎真正给的那几行(`blockSourceText` 认的就是这一格),而 hunks
   * 里被归成 ctx 的那些「解析不动的行」也因此有一份逐字对照。同 `code` 一样,
   * 一个块自己带着它的源码,失败语义才落得下来。
   */
  | { kind: 'diff'; file?: string; source: string; hunks: DiffHunk[]; stat: { add: number; del: number } }
  /**
   * bash 的终端抽屉:Shell / cwd / `$ command` / 输出 / 退出状态。
   * 它不是 code 的一种语言 —— 结构是终端自己的。
   */
  | {
      kind: 'terminal'
      command: string
      cwd?: string
      output: string
      status?: { text: string; tone: 'ok' | 'bad' }
    }
  /**
   * web_search / web_open 的来源清单。标题、URL、域名是工具结果里的三格事实。
   */
  | { kind: 'sources'; items: readonly { title: string; url: string; domain?: string }[] }
  /**
   * `---` 分隔线(mdast `thematicBreak`,08-31 真机报障后补画法 —— 此前它落
   * source-fallback,一条横线被画成带「复制源码」的代码块)。零参数:它没有内容,
   * 只有存在;节奏量 `--pr-hr` 在 tokens.css 里早就备好,今天起有了消费者。
   */
  | { kind: 'divider' }
  /**
   * 文档开头的 YAML frontmatter —— 渲染成**属性表**(Obsidian 把这一块叫
   * Properties)。
   *
   * 它不是一个 markdown 语法节点:`---` 开头的三行在 CommonMark 里会被读成
   * 「分隔线 + setext 标题」,所以识别发生在 `parseMarkdown` 进入 mdast 之前
   * (`markdown/frontmatter.ts`),识别出来就换成这一块,原文一个字不丢地留在
   * `source` 里 —— 「查看源码」与降级要看到作者写的那几行,不是 YAML 被解析
   * 之后的一份投影。
   *
   * `entries` 保持 frontmatter 里的书写顺序(YAML 映射本身是有序的),不排序:
   * 属性表的顺序是作者排的,壳没有第二意见。
   */
  | { kind: 'properties'; entries: PropertyEntry[]; source: string }
  /**
   * 一切失败的归宿。`reason` 是**机器口径的一个词**(`render-error` /
   * `unknown-kind:foo` / `tool-default`),不是界面文案 —— 它和错误边界的 `where`
   * 同一条判据:换一门语言它不该跟着变,所以它不进字典,原样以 mono 灰显示。
   */
  | { kind: 'source-fallback'; reason: string; source: string }

/**
 * 图从哪儿来 —— **从第一天就是联合,不是一根字符串**(正本 §1)。
 *
 * 两员:
 *  · `url` —— 作者在 markdown 里写下的那个地址(`![](a.png)`);
 *  · `embed` —— Obsidian 的嵌入(`![[a.png]]`,2026-11-26):`target` 是**一个名字**,
 *    不是一条地址。它可能带目录(库相对),也可能只是一个文件名 —— 按名找哪个文件
 *    是**库自己的规则**(从 `.obsidian/app.json` 的 `attachmentFolderPath` 算起,
 *    见 `data/obsidian-embed.ts`),不是在这里拼路径。
 *
 * P2 的账本图片(生图流、附件缩略)再走 `{ kind: 'blob'; blob: BlobRef }` —— 加的是
 * 这里一员 + `blocks/asset/resolve.ts` 一支。写成 `url: string` 的话,到 P2 就得
 * 改这一格的型,而那正是「加功能改骨架」。
 */
export type ImageRef = { kind: 'url'; url: string } | { kind: 'embed'; target: string }

/**
 * 一条属性(frontmatter 的一个键)。
 *
 * 值分成四档,不是一根字符串:布尔要画成勾选框、列表要画成一组片、数字要按数字
 * 排版 —— 全塞进 `text` 的话,渲染器只能猜「这个字符串是不是 `true`」,而猜错
 * 一次就是一条属性被画成了另一个意思。
 *
 * 认不出的值(嵌套对象、嵌套列表)由解析侧折成一段诚实的文本(`JSON.stringify`),
 * 不在这里开第五档 —— 开一档就需要一个画法,而今天没有。
 */
export type PropertyValue =
  | { type: 'text'; text: string }
  | { type: 'number'; text: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'list'; items: string[] }

export interface PropertyEntry {
  readonly key: string
  readonly value: PropertyValue
}

export type BlockKind = BlockModel['kind']

/** 注册表查不到时兜到的那个 kind —— 写成常量,免得三处各拼一遍字符串。 */
export const SOURCE_FALLBACK_KIND = 'source-fallback' satisfies BlockKind

/**
 * 列表的一项。
 *
 * 一项是**一串块**:段落、围栏、表、引用、子列表都在里面,顺序与源文本一致。
 * 子列表是一个 `{ kind: 'list' }` 块(2026-11-26 起) —— 所以层级是真的 DOM 嵌套
 * (`<ul>` 套 `<ul>`),记号的类型与有序列表的起点各自归各层,不再靠 `depth` 缩进。
 * 正本 `apps/desktop-react/docs/todo-editor-2026-09.md` §2 的模型那一格跟着改了。
 */
export interface ListItemModel {
  readonly blocks: BlockModel[]
  /** `- [ ]` / `- [x]`;null = 不是任务项。 */
  readonly checked: boolean | null
}
