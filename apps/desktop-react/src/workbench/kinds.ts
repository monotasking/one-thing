import { formatRef, parseRef, sameRef as sameResourceRef } from '@shared/resource/ref'
import type { ComponentType, ReactNode } from 'react'
import type { ResourceRef } from '@shared/resource/ref'
import type { PanelVisibility } from '../content/visibility'
import type { FocusScopeId } from '../focus/types'
import type { LiveTitle } from '../stage/live-title'
import type { RegionId } from './regions'

/**
 * **内容模型**(设计 `apps/desktop-react/docs/workbench-2026-09.md` §1.1)。
 *
 * 一句话:**屏幕上任何一块能看的东西都是一个「内容引用」**;引用住在某棵拼贴树的
 * 叶子里;每棵树归一个区域持有(`./regions.ts`)。
 *
 * **地址与 core 的 `Ref` 同一套语法,唯一产地在 core**(K2b-1,今天住在 `packages/shared/resource/
 * ref.ts`;判词整段在下面 `ContentRef` 之上)。壳这边不再自己写切法与 scheme 语法。
 *
 * ── 这只文件里为什么一个种类名都没有 ──────────────────────────────────────
 * 「加功能不许改骨架」那条法在这里的字面落地:核心层只认 `{kind, key}` 两个
 * 字符串,**每一种内容在自己的模块里 register 一次**,核心层只读表。于是
 * 「终端实例按 cwd 各一个当 tab」这种设计时没想过的能力,要改的文件是
 * `content/kinds/terminal.tsx`(它自己)+ `content/kinds/index.ts` 一行登记 ——
 * 树、区域、隐藏、文件树标记、持久化一个字不动。演练全文在设计 §7。
 *
 * 判据:**凡「按种类枚举」的地方改成「种类自述、别人读表」**。这只文件是那张表。
 *
 * ── 与 `stage/items.ts` 的关系 ────────────────────────────────────────────
 * `STAGE_ITEMS` 是 Dock 上那 11 块瓦的**静态声明**,它整体登记成 `panel` 这一种
 * (`content/kinds/panel.tsx`,`key` = 瓦 id,`singleton: true`)。查看器从「一块瓦」
 * 降格为 `file` 这一种(`key` = 绝对路径,不是单例:两个文件两份实例),
 * 聊天区登记成 `session`(W5-b:`key` = 会话 id,**不是单例** —— 两条会话可以
 * 并排各占一片叶)。三种各在自己的模块里,谁都不认识谁。
 */

/*
 * ── 地址合一:这里的 ref 与 core 的 `Ref` 是**同一套语法**(K2b-1)────────────
 * `docs/design/atom-2026-09.md` §7 盲点 2:「壳的 `ContentRef` 与 core 的 `Ref` 必须
 * 是同一套语法、同一张 scheme 表,否则又是『一种东西两个名字』」。
 *
 * **语法的唯一产地从此在 core**(`packages/shared/resource/ref.ts`):切法(第一个冒号)、
 * scheme 语法(`^[a-z][a-z0-9-]*$`)、往返保证,壳这边一个字都不再自己写 —— 下面三只
 * (`refId` / `parseRefId` / `sameRef`)全是**委托**。可见的行为变化只有一条:
 * `Demo:x` / `1a:x` / `a_b:x` 从今天起**不是**合法 ref(从前壳这边只判「有没有冒号」)。
 *
 * ── 为什么 `ContentRef` 不是 `ResourceRef` 的裸别名 ──────────────────────────
 * 两边字段名不同:壳叫 `{kind, key}`,core 叫 `{scheme, path}`。`type ContentRef =
 * ResourceRef` 会让壳里几百处 `.kind` / `.key` 当场编译不过 —— 那是一次改名战役,
 * 不是「地址合一」这一单要办的事(合的是**语法**,不是字段名)。所以这一格留成壳
 * 自己的接口,合流点收在下面那**一对转换**上:全仓只有这两只函数知道 `kind ↔ scheme`
 * / `key ↔ path` 的对应,别处一个字都不许再写这层翻译。
 *
 * 字段名的统一(以及 `ContentRefId` 收紧成 core 的 `Ref` 模板字面量类型)留给
 * 后续那一单;今天它是纯粹的机械改名,与本单的判据无关。
 */

/**
 * 一块内容的身份。`kind` 是种类名(= core 的 `scheme`),`key` 是这一种里的哪一个
 * (= core 的 `path`)。核心层只认这两个字符串 —— 它不知道 `key` 是路径、瓦 id
 * 还是会话 id。
 */
export interface ContentRef {
  readonly kind: string
  readonly key: string
}

/** `refId` 是这块内容在全应用的唯一名字:memo 的 key、live-title 的键、树里的定位都用它。 */
export type ContentRefId = string

/* ── 壳的 `{kind, key}` ⇄ core 的 `{scheme, path}`。全仓唯一一处这层翻译。 ────── */
const asResource = (ref: ContentRef): ResourceRef => ({ scheme: ref.kind, path: ref.key })
const fromResource = (ref: ResourceRef): ContentRef => ({ kind: ref.scheme, key: ref.path })

export const refId = (ref: ContentRef): ContentRefId => formatRef(asResource(ref))

/**
 * `refId` 的逆。**在第一个冒号处切**(`key` 里允许有冒号 —— Windows 的
 * `C:\…` 与将来的 `web:https://…` 都会带),切不出合法的两半就回 null。
 *
 * 判据整个来自 core 的 `parseRef`,包括那条**新生效**的 scheme 语法闸:
 * 大写、数字开头、带下划线的种类名从此解析不出来(种类注册那一头由
 * `__tests__/ref-syntax.test.ts` 对着 `contentKindList()` 逐个核)。
 */
export function parseRefId(id: string): ContentRef | null {
  const parsed = parseRef(id)
  return parsed ? fromResource(parsed) : null
}

export function sameRef(a: ContentRef, b: ContentRef): boolean {
  return sameResourceRef(asResource(a), asResource(b))
}

/**
 * **一种内容由别的内容拼起来**(W6-a,设计 `workbench-tabs-2026-09.md` §2.1)。
 *
 * 「一个标签装两格」在核心层里**不是一种特例**,而是一种普通内容的自述:树上它
 * 仍旧是一格 tab,标签条画它的标题,关它就是关它。核心层因此照旧不认识 `pair`
 * 这四个字母 —— 它问的是这张表:
 *  · `parts(ref)`   这一格由哪几格组成(拆开、逐格问 `beforeClose`、引用账要
 *                   看进去、`countKind` 要数进去,靠的都是它);
 *  · `compose(a,b)` 这两格并得起来吗、并出来是哪一格。答 `null` = 并不了
 *                   (今天唯一的实现拒绝两条:任一格自己就是复合的、两格是同一格)。
 *
 * 判据与 `resident` / `fullable` / `singleton` 同族:**能力自述、别人读表**。
 * `workbench/store.ts` 里因此一个 `'pair'` 都没有 —— 它只会问
 * `composeContent(a, b)` 与 `partsOfContent(ref)`。
 */
export interface ContentComposite {
  /** 这一格由哪几格组成。**顺序即左右**(两格时 `[左, 右]`)。 */
  parts(ref: ContentRef): readonly ContentRef[]
  /** 把两格并成这一种。并不了(规则不允许)答 `null`。 */
  compose(a: ContentRef, b: ContentRef): ContentRef | null
}

/**
 * **进场会话的坐标**(C3)。伴随面的「继承种类不继承内容」要问它:
 * 「给**这一条**会话开一格它自己的目录树」这句话里,目录是哪一个。
 *
 * 它由**发起那一拍注入**(`content/session-companions.ts` 从会话名册上取),
 * 与 `tree.SanitizeOptions.alive` 逐字同一条理由:核心层答不出「那条会话的
 * 工作目录是什么」,而那本账住在数据源那一侧。
 */
export interface CompanionEnv {
  readonly sessionId: string
  /** 这条会话绑的工作目录。没绑 = null(那时该开的东西开不出来,**就不开**)。 */
  readonly workdir: string | null
  /**
   * **这一条会话的伴随面记在哪一格**。有工作目录的会话按工作目录共用一个键(同一个
   * workdir 下的所有会话共享目录 / 文件 / 改动面),没有工作目录的会话按会话 id 各记一份。
   *
   * 键由内容层算(`content/session-companions.ts` 的 `companionScopeOf`),核心层只把它
   * 当不透明字符串用 —— 与「能力自述、别人读表」同一条:核心不知道 scope 的拼法,更不
   * 知道工作目录是什么。
   */
  readonly scope: string
  /**
   * **只属于这一条会话的那一格账**(12-31 标签整理第二期 ④)。同一个工作目录下的会话共用
   * `scope`,但网页这类「跟着人在哪条会话里做事」的内容要各记各的,就记在这一格上。
   * 拼法同样在内容层(`companionScopeOf` 旁边),核心层只当不透明字符串。缺席 = 不收放这一层。
   */
  readonly ownScope?: string
}

/**
 * **伴随面分两层**(第二期 ④)。`shared` = 按 `CompanionEnv.scope` 收放(同一工作目录的会话
 * 共用,目录 / 文件 / 改动走这层);`own` = 按 `CompanionEnv.ownScope` 收放,每条会话各一份
 * (自述 `perSession` 的种类走这层)。一种内容只在一层。
 */
export type CompanionLayer = 'shared' | 'own'

/** 一种内容「我是伴随面」的自述(判词在 `ContentKind.companion` 上)。 */
export interface ContentCompanion {
  /**
   * 这**一格** ref 算不算伴随面。缺席 = 这一种全部都算。
   * (`panel` 那一种要用它把 `diff` 一格挑出来 —— 见 `ContentKind.companion`。)
   */
  matches?(ref: ContentRef): boolean
  /**
   * **没记录时按种类继承**:给进场会话开哪一格。答 `null` = 开不出来(那条会话
   * 没有 workdir),缺席 = **这一种不继承**(文件查看器:那是上一条会话在看的
   * 文件,与进场这条无关)。
   *
   * 今天 `dir` / `diff` / `file` 三种都**不**自述这一格:同一个 workdir 的会话共享
   * 同一份伴随面,切过去不重新打开;不同 workdir 的会话从空上下文开始。留着这一口是
   * 给将来「确实要按会话预置一格」的内容用的。
   */
  seed?(env: CompanionEnv): ContentRef | null
  /**
   * **每条会话各一份**,即使几条会话共用一个工作目录(第二期 ④)。缺席 = 跟着工作目录走
   * (`shared` 层)。自述它的种类切会话时按 `CompanionEnv.ownScope` 收放,不继承种类。
   */
  perSession?: boolean
}

/**
 * **一格家具记在哪一本账上**(S1,dock-scope §2.1)。判词整段在 `ContentKind.level` 上。
 *
 * 这个联合可以被枚举而内容种类不可以,理由与 `RegionId` 那一段逐字同源:账本只有
 * 两本(这台壳的 / 这个工作区的),而那是**壳的家具**数得出来的封闭小集合。
 */
export type ResidencyLevel = 'app' | 'space'

/**
 * 一种内容的**自述**。每一种在自己的模块里 register 一次,核心层只读表。
 */
/** 一种内容的改名能力(`ContentKind.rename`)。 */
export interface ContentRename {
  /** 这一格此刻改得动吗(缺席 = 改得动)。 */
  can?(ref: ContentRef): boolean
  /** 交新名字(已去掉首尾空白、非空、与旧名不同)。写失败由这一种自己的写路说话。 */
  commit(ref: ContentRef, name: string): unknown
}

export interface ContentKind {
  id: string
  /**
   * 单例:同一个 `key` **在它那一层的账上**至多一格,再打开一次 = 激活既有的那一份。
   * `file` 与 `session` 都**不是**单例 —— 同一份文件可以在两片叶里各开一个
   * (W3「拖一份到旁边对照着看」),两条会话可以并排各占一片叶(W5-b「会话多开」)。
   *
   * ── 它为什么许**按 key 答**(S1,dock-scope §2.4 / §3)────────────────────
   * 从前这一格是种类级的布尔,读法是 `isSingletonContentKind(id)`。dock-scope
   * §6 演练三问的是「『搜索』瓦想同一空间开两份并排」:那是**一块瓦**的事,而
   * 11 块瓦整体登记成 `panel` 一种 —— 种类级布尔答不出「这一种里只有这一个可以
   * 多开」,于是那条能力就得去动 `tree.sanitize` 的去重,也就是**惊动核心层**。
   * 放宽成「许按 ref 答」之后,那条能力是 `panel.tsx` 一行 + 瓦表一格。
   *
   * 今天**没有任何一种用到函数形**(`panel` 全 `true`,`file` / `dir` / `session` /
   * `pair` 全 `false`),放宽只是把口留在自述这一侧。读法一律 `isSingletonContent(ref)`。
   */
  singleton: boolean | ((ref: ContentRef) => boolean)
  /**
   * **这一格家具记在哪一本账上**(S1,正本 `apps/desktop-react/docs/dock-scope-2026-09.md`
   * §2)。缺席 = `space`,也就是今天全部内容的行为。
   *
   *  · `space` —— 实例、位置、记忆都在**这个工作区**的账上:换空间收进账、回来摊开;
   *  · `app`   —— **这一格内容随人走**。它在哪棵树、哪片叶、浮窗多大,换到任何工作区
   *    都一样;在 B 空间关掉它,回到 A 它也不在。对用户的意思是「这东西不属于哪个
   *    工作区,是这台壳的」。
   *
   * 机制是**换装时剥离再携带**(dock-scope §2.3):树照旧全部 per-space,换空间那一拍
   * 把 app 级的格从离场的活树里捡出来,原样放进进场的树(进场那棵先把自己账上残留的
   * app 级格剥掉 —— 它们是上一次离场时留下的旧影)。两只纯函数在 `./tree.ts`,
   * 接线在 `./store.ts` 与 `../stage/store.ts` 各一处 `carry`。
   *
   * 与 `singleton` 同族许**按 ref 答**:11 块瓦整体登记成 `panel` 一种,而「工作区 /
   * 设置 / 所有应用是 app 级、其余是 space 级」是**逐瓦**的事实(`panel.tsx` 转问瓦表)。
   *
   * **一种内容只有一个 level**(dock-scope §6 演练四):它是内容的自述,不是空间的
   * 属性 —— 「在 A 空间是 app 级、在 B 空间不是」答不出来,也明确不支持。
   *
   * **与 `resident` 互斥**:常驻说的是「这个**区域**里至少留一格」,而区域是某个
   * 工作区的地。判据落在 `registerContentKind` 的那一句抛上(见那儿)。
   */
  level?: ResidencyLevel | ((ref: ContentRef) => ResidencyLevel)
  /**
   * **常驻**:出厂就在这个区域里有一格,而且**至少要留一格**(关不掉、藏不掉)。
   *
   * 一格声明担两份工,而两份工问的是同一句话「这一种在这个区域里必须在场」:
   *  · 出厂布局:`workbench/store` 播种时按这一格摆(核心层于是不必知道
   *    「中央区第一片叶里装的是聊天」——它只是照着表摆);
   *  · T0 拍点 2「最后一片 chat 叶不可关」:核心层问的是**「关掉之后这个区域里
   *    还剩不剩同种的」**,而不是「它是不是 chat」。**W5-b 兑现了这句话**:
   *    `chat` 改名 `session`、`singleton` 翻成 false、`key` 换成会话 id,
   *    而 `canDetachTab` 一个字都没改 —— 关到只剩一条时它自己就变回「不可关」。
   */
  resident?: {
    region: RegionId
    /**
     * **播种时摆哪一个**(W5-b 裁定 2)。W1 这里是一格死的 `key: string`,
     * 因为那时常驻那一种是单例(`chat:main`,全应用一份)。会话多开之后
     * `key` 是**会话 id**,而「出厂那一片摆哪条会话」这件事只有这一种内容
     * 自己答得出(它要问当前那条会话在不在、还活着没有)。
     *
     * 于是这一格从**值**变成**问句**:核心层照旧不知道 key 是什么
     * (它只是把答案原样放进树),而「延迟到播种那一刻才铸」这件事
     * 让 merge / seed / 换装三处入口各自拿到当下正确的那一格。
     */
    seed(): string
  }
  /**
   * 身份由内容自答。这是**静态那一半**(文件名、瓦名);会跟着内容变的那一半
   * (未保存丸、正在读取)由内容自己发布到 `stage/live-title`(键 = `refId`),
   * 叶檐读表时活的盖静的。两半分开是因为这只表不是 React —— 它不能订阅。
   */
  title(ref: ContentRef): LiveTitle
  /** lucide 图标名(与 `StageItemSpec.icon` / `TabSpec.icon` 同一套字符串)。 */
  icon(ref: ContentRef): string
  render(ref: ContentRef, visibility: PanelVisibility): ReactNode
  /*
   * **`toolbar?(ref)` 整格退役**(W7-c 裁定 2)。W1 起这一格让内容把一件工具条挂
   * 进叶檐的动作组;用户 09-05 说「按钮太多」,顶栏右端从此只剩 ⋯ 与 AgentChip。
   * 它唯一的住户(markdown 的「渲染 ⇄ 源码」)搬进了**内容区自己的右键菜单**
   * ——「一个文件能做什么」全仓只有那一张表(09-01 判例),看法也是它能做的事。
   * 今天那一组由查看器型自述(`ViewerHandler.viewModes`,纯数据),不再是一个
   * 会自己读 store 的 React 元素。
   */
  /**
   * 关闭前的一问(脏文件确认)。缺席 = 直接关。
   * 回 `'cancel'` = 这一次关闭作废,树一个字不动。
   */
  beforeClose?(ref: ContentRef): Promise<'close' | 'cancel'>
  /** 实例被真正丢弃(**关闭**,不是隐藏)时清它自己的状态。 */
  dispose?(ref: ContentRef): void
  /** 这一种可以开在哪些区域。缺席 = 都可以。 */
  regions?: readonly RegionId[]
  barredRegions?: readonly RegionId[]
  /**
   * 这一种**进不进得了全屏**(W2)。缺席 = 进得了。
   *
   * 判据照旧是**种类自述**,不是核心层按名字点人:`workbench/store` 的
   * `toggleFull` 只问这一格,`full.*` 那条拒绝提示也只说「这一种不支持」。
   *
   * ── 今天**没有一种说 false**(W5-c-3 起)────────────────────────────────
   * 从前 `session` 与 `pair` 两格说 false,理由是同一条:「输入框挂在外壳的
   * `.center` 上、不在树里,会话叶进全屏会把它盖掉」。路线 A 之后输入框就是会话
   * 叶自己的器官,跟着叶一起进全屏 —— 两格于是一起撤。
   *
   * **这一格因此仍旧有意义,而且不是死码**:`canGoFull` 对**认不得的种类**也答
   * false(说不出自己是谁的东西不该铺满整扇窗),所以「结构化拒绝」那条路照旧
   * 走得到;将来第二种真要拒绝时,写的仍然是这一行,不是核心层里的一条 if。
   */
  fullable?: boolean
  /**
   * **这一种是由别的内容拼起来的**(W6-a)。缺席 = 它是一格原子内容。
   * 判词与两只口的分工写在 `ContentComposite` 上。
   */
  composite?: ContentComposite
  /**
   * **这一格被激活时,焦点落进哪一格作用域**(W7-t / B3)。缺席 = 落进它自己的
   * 内容层(`leaf` 那一格 passThrough 下去,也就是从前唯一那条路)。
   *
   * ── 它为什么是一格自述,而不是 `focus-into` 里的一条 if ──────────────────
   * 报障是「切到会话标签,焦点落在消息流上,直接打字进不去」。修法有两种写法:
   * 在 `focus-into` 里写一句「如果这一格是会话就送去输入面板」——那就是**核心层
   * 点名一种内容**,而下一种有「激活时该落在别处」需求的内容(终端?表单?)
   * 会在同一处再长一条 if;或者让**内容自己说**它想把焦点交给哪块面,壳只读表。
   * 这一格是后者,与 `resident` / `fullable` / `composite` 同族。
   *
   * 值是**声明 id**(`focus/scopes.ts` 那张封闭表里的一格),不是实例 ——
   * 挑哪一份实例是注册表的事(MRU + owner,判词在 `FocusTree.activateScope` 上)。
   * 送不进去(那块面此刻一份可交互的实例都没有)一律回落到内容层,
   * 与「送不进去不追」同一条纪律。
   */
  focusInto?: FocusScopeId
  /**
   * **这一种是不是伴随面**(C3,设计 `session-continuity-2026-09.md` §3)。缺席 = 不是。
   *
   * 伴随面 = 「它不是工作区的家具,是**某条会话的**」:切会话那一拍它跟着收放。
   * 判据照旧是**能力自述、别人读表** —— `workbench/companions.ts` 与 store 里
   * 因此一个 `'dir'` / `'file'` / `'diff'` 都不出现,它们只问这一格。
   *
   * 两只口的分工在 `ContentCompanion` 上。**给 `diff` 留的口就是 `matches`**:
   * 改动面板今天还是一块单例瓦(`panel:diff`),而 `panel` 那一种下面装着十几块
   * 面 —— 「这一种全算」说不通,所以判据必须能落到**一格 ref** 上。它自述那天
   * 要改的是 `content/kinds/panel.tsx`(或它自己那时的模块)一行,核心层一个字不动。
   */
  companion?: ContentCompanion
  /**
   * **这一种没有「藏起来」这个状态**(2027-01-01 标签整理,用户原话「tab没有后台的,不能有关闭了
   * 浏览器tab还在的问题」)。缺席 = 藏得起来(隐藏表记位置、实例留着)。
   *
   * 说 `false` 的种类:关浮窗、收一整个区域、「隐藏标签」落到它身上时,**它被关掉**(`dispose`),
   * 不进隐藏表;档案里存量的隐藏条目在水合时剔掉。今天只有网页一种说 false —— 一格藏起来的
   * 网页在主进程里照样活着、照样放声音、照样被「打开浏览器」那一下翻出来,而用户以为它关了。
   */
  hideable?: boolean
  /**
   * **同类再开一格**(K2,方案 §4 ④)。缺席 = 这一种开不出第二格
   * (查看器 / 面板:⌘T 在它们身上就是一个**不响**的键)。
   *
   * ── 契约:**只创建,不摆放** ────────────────────────────────────────────
   * 答一格新 ref,摆到哪儿由**叫它的那片叶**说了算(⌘T 是「紧挨着当前那一格」,
   * ⌘N 是「按这种内容自己的打开方式」)。两件事分开,是因为同一次创建有两种
   * 摆法,而把摆法焊进创建里就等于两条键各要一条创建路。
   *
   * **焦点归它点名**:响应链规则 2 的落焦形是「开的人点名、被开的那一格挂载时
   * 自己取走」(`requestTerminalFocus` / `requestBrowserFocus` 那一族),而
   * 「开的人」正是这只函数 —— 核心层不认识任何一种内容的点名机制,也不该认识。
   *
   * 开不出来(后端拒绝 / 这台宿主没有这种东西 / 一次创建已经在飞)答 `null`,
   * 叶那一头什么都不做:摆一格指着不存在的东西的标签比不摆更糟。
   */
  spawn?(ref: ContentRef): Promise<ContentRef | null>
  /**
   * **关闭时留一份影**(K2;`restore` 是它的逆)。缺席 = **用 ref 本身当快照** ——
   * 会话 / 文件 / 目录 / 终端的 ref 就是它的全部身份,重开把同一格 ref 放回去
   * 就是原来那一格。
   *
   * 有它的是那些「ref 会随着关闭一起作废」的种类:浏览器关一格 tab 是**删一行**,
   * 那个 tabId 从此不存在,所以它留的影是 `{ url, profile }`,重开 = 按 url
   * 再开一格(方案 §7 留账:「浏览器关闭的 tab 没有历史」那一格就是这里补的,
   * 不另起机制)。
   *
   * 内容是**不透明**的:核心层只负责把它原样存进那片叶的关闭栈,再原样交回
   * `restore` —— 它不解释里面有什么。
   */
  snapshot?(ref: ContentRef): unknown
  /**
   * **照着影重开一格**(K2)。收的是自己 `snapshot` 交出去的那份;答 `null` =
   * 重开不了(那一份影已经没意义了,比如 url 为空),叶那一头当这一下没发生。
   *
   * 与 `spawn` 同一条契约:**只创建,不摆放**,焦点由它自己点名。
   */
  restore?(snapshot: unknown): Promise<ContentRef | null>
  /**
   * **这一个实例今天还认得出吗**(2026-09-13)。缺席 = 这一种的每一格都算认得出。
   *
   * ── 它治的是哪一句 ────────────────────────────────────────────────────
   * `tree.sanitize` 从前只问 `known(kind)` ——「这**一种**还在不在」。而一块瓦
   * 退役(模型服务并进设置页)之后,存量档案里那格 `panel:providers` 的**种类**
   * 好端端地在,没了的是那一个 **key**:于是它活下来,在标签条上变成一格点开
   * 是空白的 tab。「剔掉整格是唯一诚实的处理」这句话本来就写在 `sanitize` 的
   * ① 上,只是从前问不出这一层。
   *
   * ── 为什么是自述而不是核心层一句 `if` ─────────────────────────────────
   * 判据照旧是「**能力自述、别人读表**」:核心层不知道「瓦」是什么,更不知道
   * 「瓦表里还有没有这一行」。`panel` 那一种自己答得出(`findItem(key)`),
   * 下一种有同样需求的内容(一个退役了的资源 scheme?)也只改它自己那一个模块。
   *
   * ── 谁**不该**声明它 ─────────────────────────────────────────────────
   * `file` / `session` / `terminal` / `dir` 这些:它们的 key 存不存在是**异步
   * 事实**(要问磁盘、问后端),而这一口是**同步**的、每次水合都跑。会话那一层
   * 对应的口是 `SanitizeOptions.alive` —— 由发起清洗的那一拍**注入**,因为答案
   * 住在列表那本账上(判词整段在那一格上)。两口的分界就是「问这一种」与
   * 「问这一个、而且答案在别人手里」。
   */
  exists?(ref: ContentRef): boolean
  tabNote?(ref: ContentRef, open: readonly ContentRef[]): string | undefined
  /**
   * **标签条上的图标节点**(2026-11-25)。`icon` 是给拖拽预览 / 菜单用的
   * lucide 名字,而标签条现在要能画文件类型字标(那是一个节点,不是一个名字)。
   * 缺席 = 走 `icon`。核心层只负责把节点放进那一格,不认识任何一种图标。
   */
  tabIcon?(ref: ContentRef): ReactNode
  /**
   * **这一种的一格可以改名**(2026-10-09,用户「顶栏的 title 不要背景色、不要下拉,给他一个
   * ⋯ 可以重命名即可」;正本 `docs/session-strip-2026-10.md`)。
   *
   * 能力自述,标签条读表:`can` 答「这一格此刻改得动吗」(新会话占位那一格还没有名字可改),
   * `commit` 把新名字交给这一种自己的写路。缺席 = 不能改名。标签条(`LeafStrip`)只认这一格,
   * 一个种类名都不认识 —— 它在身份格上画 ⋯、在右键表里加「重命名」、原地开一只输入框。
   */
  rename?: ContentRename
  /**
   * **这一种内容自带一条头**(待办 B 形 U1,2026-09-17;正本 `docs/todo-app-b-2026-09.md` §3)。
   *
   * 起因是用户看真机上的待办浮窗:「要想一个 app,而不是一堆 tab 的组装,这一个窗口太像
   * 一个 tab 页了」—— 浮窗 / 架子 / 分屏的标题栏**就是**那片叶的标签条(W4 判例),于是
   * 条上一格「待办」、内容里又一排清单切换,两条带子叠着。
   *
   * 答一个组件 = 这一格**独占一片叶**时,叶的标签条不画标签、改画这条头(叶的动作组与宿主
   * 那几颗钮照旧挂在右端,条上空白处照旧拖窗);叶里有两格以上时标签条照常,内容读
   * `PanelVisibility.headerInStrip === false` 自己把头画在正文顶上。答 `undefined` = 不自带头。
   * 是函数而不是一个组件,因为 `panel` 那一种是所有瓦共用的,要按 key 问。
   */
  stripHeader?(ref: ContentRef): ComponentType<StripHeaderProps> | undefined
  /**
   * **这条头钉在檐上,不退回正文顶上**(2026-10-26,用户「模式切换（聊天 / 编程）在红绿灯
   * 那里,打开目录之后就被挤到下面了,请始终固定在顶上」)。
   *
   * `stripHeader` 那一格今天只有一档:头**独占**一片叶时画在檐上,叶里有两格以上时标签条
   * 照常、内容自己把头画在正文顶上。会话总览那枚「聊天 / 编程」钮正好撞在这一档上 ——
   * 用户在左架子里开一个目录(叶里变成两格),它就掉到第二行去了。
   *
   * 答 `true` = 即使叶里还有别的格,这条头也照旧画在檐上(排在标签条前面);每一格**照旧
   * 有自己那格标签**(头说的是「这块瓦的模式」,标签说的是「切到这块瓦」,两件事)。
   * 答 `false` / 缺席 = 今天的行为。与 `stripHeader` 同一条判据:**能力自述、叶读表** ——
   * 叶不认识「会话」「聊天模式」,它只问这一种内容要不要钉住。
   */
  stripHeaderPinned?(ref: ContentRef): boolean
  /**
   * **这一格在叶檐右端挂的东西**(10-25 方案一:项目会话的顶带右端那枚「看板」开关)。答一个组件 = 这一格是
   * 叶里的活动格时,叶的动作组(`LeafActions`)在它最前面画它;答 `undefined` = 什么都不挂。
   *
   * 与 `stripHeader` 同一条判据:**能力自述、叶读表** —— 叶不认识「项目」「看板」,它只问活动那一格要不要在檐上
   * 挂一样东西。是函数而不是一个组件,理由也同:一种内容的不同几格可以各答各的(会话那一种按会话问)。
   */
  accessory?(ref: ContentRef): ComponentType<StripAccessoryProps> | undefined
  /**
   * **这一格开着时,提供一个可以被 `@` 的目录根**(09-18,正本
   * `docs/composer-open-dir-mentions-2026-09.md` §2.1)。答绝对路径;缺席 / 答 `null` = 不提供。
   *
   * 读者只有一个:`references/roots.ts`(经 `referenceRootOfContent`)。它遍历此刻树上开着的
   * 每一格问这一句 —— 所以核心层与引用那一侧都不认识「目录面板」,终端哪天也想让它的 cwd
   * 能被 `@`,就是它自己那一种多答这一格。
   */
  referenceRoot?(ref: ContentRef): string | null
  /**
   * **这一格开着,等于把哪个资源摆在了助手面前**(09-18,同一正本 §2.5.0)。答资源地址
   * (`dir:/abs`…);缺席 / `null` = 不算。
   *
   * 它与 `referenceRoot` 答的是两个问题,所以是两格:一个说「能不能从这里找东西 `@`」,
   * 一个说「这是不是一件摆在眼前的事实」。发送时随命令走(`presented`),后端今天只校验、
   * 不据此授权 —— 这一格是给将来的鉴权留的入口。
   */
  presents?(ref: ContentRef): string | null
}

/** 自带的头拿到的东西:它是哪一格。其余(清单、搜索)由内容自己的数据层给。 */
export interface StripHeaderProps {
  readonly contentRef: ContentRef
}

/** 这一格有没有自带的头(叶与宿主问这一句,不认识任何一种内容)。 */
export function stripHeaderOf(ref: ContentRef | null | undefined): ComponentType<StripHeaderProps> | undefined {
  return ref ? REGISTRY.get(ref.kind)?.stripHeader?.(ref) : undefined
}

/** 这一格的头要不要**始终**画在檐上(叶问这一句,不认识任何一种内容)。 */
export function stripHeaderPinnedOf(ref: ContentRef | null | undefined): boolean {
  return ref ? (REGISTRY.get(ref.kind)?.stripHeaderPinned?.(ref) ?? false) : false
}

/** 檐右端挂的东西拿到的东西:它替哪一格挂着。其余由那一格自己的数据层给。 */
export interface StripAccessoryProps {
  readonly contentRef: ContentRef
}

/** 这一格要不要在叶檐右端挂一样东西(叶的动作组问这一句,不认识任何一种内容)。 */
export function stripAccessoryOf(ref: ContentRef | null | undefined): ComponentType<StripAccessoryProps> | undefined {
  return ref ? REGISTRY.get(ref.kind)?.accessory?.(ref) : undefined
}

/** Vite 的 `import.meta.hot` 里这一批只用得到 `dispose` 一口(照 `content/blocks/registry` 的形)。 */
export interface ImportMetaHot {
  dispose(cb: () => void): void
}

/*
 * ── 模块级单例注册表 + HMR 退役(09-01 立法)──────────────────────────────
 * 这张 Map 的寿命是「这个模块实例」,所以每一次 `registerContentKind` 都要有一口
 * 退役。做法与 `content/blocks/registry.ts` 逐字相同:**把调用模块自己的
 * `import.meta.hot` 递进来**(注册表拿不到调用方那一份),退役那一段只写一遍。
 */
const REGISTRY = new Map<string, ContentKind>()

/**
 * 登记一种内容。返回**注销口**(测试与运行时插件用);给了 `hot` 就自动配好热更退役。
 *
 * 重名**抛**而不是替换:两处抢同一个种类名是真冲突,把它放宽成替换等于为了治
 * 热更把真冲突一起放过(病历与理由在 `content/blocks/registry.ts` 的
 * `registerBlock` 上,一字不改地适用)。热更那一路由 `hot.dispose` 先摘干净。
 */
export function registerContentKind(kind: ContentKind, hot?: ImportMetaHot): () => void {
  const now = REGISTRY.get(kind.id)
  if (now && now !== kind) throw new Error(`content kind 重复注册:${kind.id}`)
  /*
   * **常驻与层级互斥**(S1,dock-scope §2.5)。常驻说的是「**这个区域**里至少留
   * 一格」,而区域是某个工作区的地 —— 一种既要「随人走」又要「这个区域里必须
   * 在场」的内容,在换空间那一拍要么被剥掉(违背常驻),要么被播种成第二格
   * (违背单例),两条路都说不通。所以在**登记时**抛,而不是在换装那一拍
   * 静默挑一边:自述互相打架是写码的人可以当场看见的错。
   *
   * 判据宽到「常驻的不许自述层级」:函数形的 `level` 在登记这一刻答不出来
   * (它要一格 ref 才答得出),而一条**判不出来**的互斥等于没有互斥。显式写
   * `level: 'space'` 是恒等声明,放行。
   */
  if (kind.resident && kind.level !== undefined && kind.level !== 'space') {
    throw new Error(`content kind 常驻与 level:'app' 互斥:${kind.id}`)
  }
  REGISTRY.set(kind.id, kind)
  const off = () => {
    // 只摘「确实是我登记的那一格」—— 别人已经换上去了就不动它。
    if (REGISTRY.get(kind.id) === kind) REGISTRY.delete(kind.id)
  }
  hot?.dispose(off)
  return off
}

export function contentKindOf(id: string): ContentKind | undefined {
  return REGISTRY.get(id)
}

/**
 * **关一格之前问种类那一句**(脏文件确认)。回 `true` = 可以关。
 *
 * 判据住在这里而不是在檐里,是因为它有**两个**发起方:中央叶那条檐
 * (`PaneLeaf`)与面板内那条身份带(`LeafStrip` 的 `SoloLeafStrip`)。
 * 两处各写一遍 `?.beforeClose?.(ref) !== 'cancel'` 的下场是它们迟早分叉,
 * 而分叉的第一处必然是「种类没登记 / 没声明 beforeClose 时怎么办」这一格
 * (答案:直接放行 —— 缺席就是「不必问」)。
 */
export async function mayCloseContent(ref: ContentRef): Promise<boolean> {
  const answer = await REGISTRY.get(ref.kind)?.beforeClose?.(ref)
  return answer !== 'cancel'
}

/* ── 复合那三只读法(W6-a)。核心层只经这三只说话,一个种类名都不出现。 ──── */

/**
 * 这一格由哪几格组成。**不是复合的答 `null`**(「它是一格原子内容」)——
 * 与「是复合但恰好零格」在调用方那里从来不是一件事。
 */
/** 这一格的改名能力(种类自述 + 此刻改得动)。没有 = null。 */
export function renamerOf(ref: ContentRef): ContentRename | null {
  const rename = contentKindOf(ref.kind)?.rename
  if (!rename) return null
  return rename.can && !rename.can(ref) ? null : rename
}

export function partsOfContent(ref: ContentRef): readonly ContentRef[] | null {
  const parts = REGISTRY.get(ref.kind)?.composite?.parts(ref)
  return parts ?? null
}

/** 这一格是不是复合的。 */
export function isCompositeContent(ref: ContentRef): boolean {
  return REGISTRY.get(ref.kind)?.composite !== undefined
}

/**
 * **把两格并成一格**(二合一)。
 *
 * 核心层不知道并出来的是哪一种,所以它**问整张表**:哪一种自述得出
 * `composite.compose` 且对这两格答得出东西,就是它。今天只有一种自述了
 * (`content/kinds/pair.tsx`),而「将来有第二种(三格?自定义拼版?)」这件事
 * 因此不必惊动这只文件 —— 那正是「能力自述、别人读表」的意思。
 *
 * 按**登记序**取第一个答得出的。谁都答不出 = 这两格并不了。
 */
export function composeContent(a: ContentRef, b: ContentRef): ContentRef | null {
  for (const kind of REGISTRY.values()) {
    const made = kind.composite?.compose(a, b)
    if (made) return made
  }
  return null
}

/**
 * **把一格摊成它真正装着的那几格**(复合的摊开,原子的就是它自己)。
 *
 * 「这个区域里这一种还剩几个」「全壳摆着哪些会话」这类问句问的都是**内容**,
 * 不是**标签** —— 一格 `pair` 标签里装着的那条会话当然算在场。递归展开,
 * 深度封顶只是防一份手改档案里自己指着自己的复合(今天并不出这种形)。
 */
export function flattenContent(ref: ContentRef, depth = 4): ContentRef[] {
  const parts = depth > 0 ? partsOfContent(ref) : null
  if (!parts || parts.length === 0) return [ref]
  return parts.flatMap((part) => flattenContent(part, depth - 1))
}

export function contentFits(ref: ContentRef, region: RegionId | string): boolean {
  return flattenContent(ref).every((part) => {
    const kind = contentKindOf(part.kind)
    const within = (list: readonly string[] | undefined) => list?.includes(region)
    return within(kind?.regions) !== false && within(kind?.barredRegions) !== true
  })
}

/** 认不认得这个种类名。 */
export function isKnownContentKind(id: string): boolean {
  return REGISTRY.has(id)
}

/**
 * **这一格内容今天还认得出吗** —— 两问合一:种类在不在表上,以及那一种自己
 * 认不认得这一个实例(`ContentKind.exists`,缺席 = 都认)。
 *
 * `tree.sanitize` 与 `store.normalizeHidden` 拿它剔存量档案里的死条目。它**不靠
 * 版本号**,每一次水合都跑 —— 与「存档是不可信输入」同源(判例
 * `keymap/persisted.ts`):一块瓦昨天退役、今天档案里还留着它,那不是一次迁移
 * 能一劳永逸的事(别的空间那一份、别人机器上那一份、回退过一版再上来的那一份)。
 */
export function isKnownContent(ref: ContentRef): boolean {
  const kind = REGISTRY.get(ref.kind)
  if (!kind) return false
  return kind.exists?.(ref) ?? true
}

/**
 * **这一格被激活时焦点该落进哪一格作用域**(W7-t / B3;缺席 = 内容层)。
 * `workbench/focus-into` 只经这一只问 —— 于是它里面一个种类名都不出现。
 */
export function focusIntoScopeOf(ref: ContentRef): FocusScopeId | undefined {
  return REGISTRY.get(ref.kind)?.focusInto
}

/** 这一格藏得起来吗(`ContentKind.hideable`,缺席 = 藏得起来;认不得的种类也算藏得起来)。 */
export function canHideContent(ref: ContentRef): boolean {
  return REGISTRY.get(ref.kind)?.hideable !== false
}

/**
 * **这一格是不是伴随面**(C3)。`workbench/companions.ts` 只经这一只问 ——
 * 于是它里面一个种类名都不出现。
 */
export function isCompanionRef(ref: ContentRef, layer?: CompanionLayer): boolean {
  const companion = REGISTRY.get(ref.kind)?.companion
  if (!companion) return false
  if (layer !== undefined && (companion.perSession === true) !== (layer === 'own')) return false
  return companion.matches ? companion.matches(ref) === true : true
}

/**
 * **这一种给进场会话开哪一格**(C3 的「继承种类不继承内容」)。
 * 不是伴随面 / 没自述 `seed` / 这条会话开不出来 → `null`,一律「什么都不开」。
 */
export function companionSeedOf(kindId: string, env: CompanionEnv): ContentRef | null {
  return REGISTRY.get(kindId)?.companion?.seed?.(env) ?? null
}

/**
 * **这一格是不是单例**(S1 起按 ref 答,取代从前的 `isSingletonContentKind(id)`)。
 * `tree.sanitize` 拿它去重,`store.openRef` 拿它判「已经开着就激活」。
 * 判词与「为什么许按 key 答」整段在 `ContentKind.singleton` 上。
 */
export function isSingletonContent(ref: ContentRef): boolean {
  const declared = REGISTRY.get(ref.kind)?.singleton
  return typeof declared === 'function' ? declared(ref) === true : declared === true
}

/**
 * **这一格记在哪一本账上**(S1)。没登记 / 没自述 = `space`(今天全部内容的行为)。
 *
 * `workbench/tree` 的两只携带纯函数、`workbench/store` 与 `stage/store` 的两处
 * `carry` 只经这一只问 —— 于是它们里面一个种类名、一个瓦名都不出现。
 * 判词整段在 `ContentKind.level` 上。
 */
export function residencyLevelOf(ref: ContentRef): ResidencyLevel {
  const declared = REGISTRY.get(ref.kind)?.level
  if (declared === undefined) return 'space'
  return typeof declared === 'function' ? declared(ref) : declared
}

/** 这一格提供的 `@` 根(没自述 = `null`)。判词在 `ContentKind.referenceRoot` 上。 */
export function referenceRootOfContent(ref: ContentRef): string | null {
  return REGISTRY.get(ref.kind)?.referenceRoot?.(ref) ?? null
}

/** 这一格开着所呈现的资源地址(没自述 = `null`)。判词在 `ContentKind.presents` 上。 */
export function presentedByContent(ref: ContentRef): string | null {
  return REGISTRY.get(ref.kind)?.presents?.(ref) ?? null
}

/* ── 标签族那三只读法(K2)。核心层只经这三只说话,一个种类名都不出现。 ──── */

/**
 * **同类再开一格**(`tab.new` / `content.new` 与浏览器叶檐那颗 `+` 共用的唯一一只)。
 * 这一种开不出第二格(没自述 `spawn`)= `null`,调用方据此**不交出 handler**,
 * 于是那个键在这种内容上是一个诚实的哑键,而不是一个「按了没反应」的键。
 */
export function canSpawnContent(ref: ContentRef): boolean {
  return REGISTRY.get(ref.kind)?.spawn !== undefined
}

export function spawnContent(ref: ContentRef): Promise<ContentRef | null> {
  const spawn = REGISTRY.get(ref.kind)?.spawn
  return spawn ? spawn(ref) : Promise.resolve(null)
}

/**
 * **关这一格之前留的那份影**。没自述 `snapshot` 就是 ref 自己(判词在
 * `ContentKind.snapshot` 上:多数种类的 ref 就是它的全部身份)。
 */
export function snapshotContent(ref: ContentRef): unknown {
  const kind = REGISTRY.get(ref.kind)
  return kind?.snapshot ? kind.snapshot(ref) : ref
}

/**
 * **照着影重开**。`kindId` 是关掉的那一格是哪一种 —— 影可能是一份不带种类的
 * 裸对象,所以种类要单独记(关闭栈那一格记的正是 `{ kind, snapshot }`)。
 *
 * 没自述 `restore` 的种类走「影就是 ref」那一档:原样交回去。影的形状不对
 * (手改过的档案 / 换过版本)一律 `null` —— 宁可这一下不响。
 */
export async function restoreContent(kindId: string, snapshot: unknown): Promise<ContentRef | null> {
  const kind = REGISTRY.get(kindId)
  if (!kind) return null
  if (kind.restore) return kind.restore(snapshot)
  const ref = snapshot as ContentRef | null
  if (!ref || typeof ref !== 'object') return null
  return typeof ref.kind === 'string' && typeof ref.key === 'string' ? ref : null
}

/** 按登记序。 */
export function contentKindList(): readonly ContentKind[] {
  return [...REGISTRY.values()]
}

/** 只给测试:用例之间归零。 */
export function resetContentKinds(): void {
  REGISTRY.clear()
}
