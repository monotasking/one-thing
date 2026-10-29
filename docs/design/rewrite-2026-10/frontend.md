# 新界面重写(2026-10)

状态:草案。10-28 用户令「写正本」;§2 的决定是按 10-28 对话里的建议写进来的,审过之后进 `handoff.md` 的 U 表。审定之前不写代码。

一句话:新界面在 `apps/desktop-next` 从空目录写起,只连新后端,和旧壳零 import;外壳不认识任何功能,每个功能在自己的清单里说明它往外壳上挂什么;代码零注释,知识住在名字、类型、测试、门的报错和本文里。

读的顺序:§1 为什么重写 → §2 决定 → §3 技术栈 → §4 结构 → §5 零注释 → §6 对 agent 友好 → §7 对人好读 → §8 样式与主题 → §9 体验规格 → §10 验收 → §11 门 → §12 分期 → §13 和 S4 的关系 → §14 待定。

---

## 1. 为什么重写

10-28 对旧壳 `apps/desktop-react` 量出来的数(不算测试,共 22.5 万行):

- **组件库太薄。** `src/ui` 只有 1.4 万行。业务面的样式文件里有 163 条 `:hover`,分散在 67 个文件;组件库自己只有 42 条。只清掉浏览器默认样式、自己不画的 `ButtonBase` 被 89 个业务文件拿去自己画外观。壳规范里自己写着「hover 不合规范屡犯的病根即各面自绘」,应对办法是不断加门,前端的门脚本已有 69 个。
- **token 文件变成了组件常量的仓库。** `tokens.css` 2600 行、886 个 token,其中 605 个只被一个文件用,94 个没有任何引用。
- **设计尺度没有收拢。** 字重有 8 种取值;规范要求组件里零字面量,`.module.css` 里仍有 222 处写死的 px。
- **注释压过代码。** 注释占非测试代码的 35%(7.9 万行),`tokens.css` 里占 58%。
- **改动成本高。** 09-02 到 10-27 的 400 次提交,每次改的文件数中位是 10,四分之一改了 20 个以上;`tokens.css` 被 26% 的提交改过,中英两份文案文件各被约 44% 的提交改过。
- **加一个功能要碰外壳的多张中心表。** 宠物 P0(`2cecdb677`)在功能目录之外改了 7 个中心文件:`tokens.css`、`motion.css`、两份文案、`focus/scopes.ts`、`focus/types.ts`、`App.tsx`。

用户要的是:一个没有注释的界面代码库,结构好,对 agent 是好代码库,对人好读。在旧壳上改造做不到这几条而不动全身,所以重写。

旧壳做得好、要原样带过来的也写在这里:交互预算有具体毫秒数和真店规模的夹具,有无障碍扫描和焦点树,类型零 `any`,中英文案逐键对齐。这些变成新界面的验收标准(§10)。

---

## 2. 决定

| 编号 | 决定 | 状态 |
| --- | --- | --- |
| F1 | **打法。** 新界面在 `apps/desktop-next` 从空目录写起;只连新后端;和旧壳零 import,两个方向都不许;旧壳在 S4 收尾后冻结,只修 bug,直到 R5 切换 | 按建议写入,待审 |
| F2 | **技术栈** 见 §3:shadcn/ui(原语用 Base UI)、Tailwind v4、Lucide、Motion、react-resizable-panels、dnd-kit、Zustand | 用户 10-28 点名,待审 |
| F3 | **视觉方向。** 颜色用 shadcn 的中性色,以 `ui.shadcn.com/typeset` 为样;字体 Geist 与 Geist Mono;只有浅色和深色两档,不要暖色。形状用 Maia(圆角大、间距宽;`components.json` 写 `base-maia`),是在实验台里和 Nova 并排比过之后选的 | 10-28 定 |
| F4 | **体验规格。** §9 里 shadcn 管不到的应用级行为照带;视觉和组件内部的写法(第 6、9、11、25、28、30 条)让位给 shadcn | 10-28 改,随 F12 |
| F13 | **布局系统沿用旧壳,只重排每个面的里面。** 内容 / 树 / 区域三层、叶与标签条、四边架子、浮窗、舞台、全屏、Dock、右抽屉这套结构照旧(正本 `apps/desktop-react/docs/desktop-os-2026-09.md`、`workbench-2026-09.md`、`pane-tree-2026-09.md`);每个面里面的排版换成 shadcn 的组件重新排,架子用 shadcn 的 Resizable(底下就是 react-resizable-panels) | 10-28 用户方向 |
| F14 | **布局系统的四处调整**(搬骨架时看出来的):① 一格只有一个标签时画成标题,第二个标签来了才变成标签条;② 旧壳项目线程的侧抽屉(U60 的 0 ↔ 360)并进右架子,不另造抽屉机制;③ Dock 两档(常驻 / 自动隐藏)都留,缺省改成自动隐藏,鼠标到窗口底边浮出来;④ 舞台退役,居中大浮层的用途由浮窗承担;⑤ 左右架子用顶栏两端的按钮开合,收起时宽度归零、不留竖条(底部架子照旧留 12px 竖条),里面的内容照旧不卸载 | ①–④ 10-28 用户「都按推荐」;⑤ 10-28 用户「左右架子用按钮来触发,不用线条了」 |
| F12 | **组件库优先。** 能用 shadcn 原样的就用原样:组件、变体、尺寸、间距、状态样式、焦点环、主题变量都不改;缺的先在 shadcn 的注册表里找,只有它没有的(工作台布局、Dock、终端、原生视图、聊天流的长列表)才自己写,写的时候也只拼 shadcn 的件 | 10-28 用户方向 |
| F5 | **验收。** §10 列的真机门,数字与断言照搬,只改选择器 | 按建议写入,待审 |
| F6 | **长尾功能**(§12 R4)逐个定:补、藏,还是不要 | R4 定 |
| F7 | **代码零注释,由门守**(§5) | 按建议写入,待审 |
| F8 | **外壳不认识功能。** 每个功能一份清单,一份名册登记全部功能;外壳只读名册(§4) | 按建议写入,待审 |
| F9 | **同名。** 一个功能主要是在呈现某一只新后端扩展时,用和那只扩展相同的名字(`terminal`、`git`、`threads`、`timer`、`translate`、`wechat`、`workspace`、`mcp`) | 按建议写入,待审 |
| F10 | **Tailwind 是唯一的样式系统;功能代码里只用布局类**(§7) | 按建议写入,待审 |
| F11 | **Electron 主进程不在这条线上重写。** 现有主进程按开关 `ONETHING_UI_NEXT=1` 加载新界面 | 按建议写入,待审 |

F1 改变了 U44 ①「界面组件尽量不动、只换数据层」的长期方向。S4 照原计划做完,旧壳接上新后端,作为 R5 之前的日常用壳;新界面另起一条线(§13)。

---

## 3. 技术栈

| 用途 | 选什么 | 规矩 |
| --- | --- | --- |
| 组件 | shadcn/ui,原语库选 Base UI;`components.json` 的 `style` 写 `base-nova` 或 `base-maia`(F3 定) | 源码拷进 `src/ui/`,归我们;改它只在 `ui/` 里改 |
| 样式 | Tailwind CSS v4 | 唯一的样式系统,没有 CSS Modules;主题变量只在 `ui/theme/` 一处 |
| 图标 | `lucide-react` | 只用它;图标尺寸由 ui 组件的变体决定 |
| 动画 | Motion(`motion/react`) | 出现与消失、布局变化、手势用它;hover 这类即时反馈用 CSS 直接变色,不做过渡;系统「减少动态效果」和应用的动效档位经 `MotionConfig` 一处接入 |
| 分隔条 | `react-resizable-panels` | 只管两块之间拖分隔条;布局树是我们自己的 |
| 拖拽 | dnd-kit | R2 在 `@dnd-kit/core` 与 `@dnd-kit/react` 之间实测后选一代;拖拽开始时通知原生视图换成快照 |
| 状态 | Zustand | 每个功能自己的 store,住在功能目录里;组件只订阅自己用到的那几格 |
| 框架与构建 | React 19、Vite、TypeScript strict | |
| 测试 | Vitest + Testing Library;Playwright 跑状态图廊和真机门 | |
| 渲染管线 | 沿用旧壳选的库:shiki、katex、mermaid、micromark 一族、`@xterm/*` | 只引库;旧壳里调这些库的代码可以照着重写,不 import |
| 连后端 | `@onething/client-next` 的 `client-next-client` 与 `client-next-transport` 两个子路径,`@onething/contract/*` | `@onething/client-next` 的总入口带 `node:fs`,不许引 |

---

## 4. 结构

### 4.1 目录

```
apps/desktop-next/
  index.html
  vite.config.ts
  components.json
  goldens/
  scripts/
  src/
    main.tsx
    ui/
      theme/
      button.tsx
      button.states.tsx
      ...
    shell/
      connection/
      feature/
      focus/
      keymap/
      layout/
      dock/
      float/
      host/
      strings/
    features/
      features.ts
      <功能>/
        <功能>.ts
        <功能>-view.tsx
        <功能>-store.ts
        <功能>-strings.ts
        <功能>-states.tsx
        __tests__/
```

三层,各管一件事:

- **`ui/`** 是组件库:shadcn 的件、主题、状态图廊的数据。它不认识外壳,也不认识任何功能。
- **`shell/`** 是外壳骨架:后端连接、焦点树与快捷键派发、窗口布局(tab、分屏、架子、浮窗、全屏)、Dock、浮层登记、和 Electron 主进程之间的桥、文案装载。它读名册,自己一个功能都不 import。
- **`features/<功能>/`** 是一个功能的全部:视图、store、数据、中英文案、状态、测试,以及一份清单。

`main.tsx` 只做一件事:把名册交给外壳,`startShell({ features: FEATURES })`。

### 4.2 依赖方向

- `ui/` 只引第三方库。
- `shell/` 只引 `ui/` 和第三方库。
- `features/<a>/` 可以引 `shell/`、`ui/`;引别的功能只能经过对方的入口 `features/<b>/<b>.ts`,入口之间不成环。
- `features/features.ts` 是唯一一只 import 全部功能的文件,`main.tsx` 是唯一一只 import 名册的文件。

### 4.3 功能清单

清单的类型住在 `shell/feature/`,因为清单里的每一格都是外壳开出来的挂载点:

```ts
export type FeatureManifest = {
  id: FeatureId
  description: string
  requires: readonly ContractId[]
  strings: FeatureStrings
  contents?: readonly ContentKind[]
  dockTiles?: readonly DockTile[]
  settingsPages?: readonly SettingsPage[]
  commands?: readonly Command[]
  scopes?: readonly FocusScopeDecl[]
  start?: (context: FeatureContext) => Disposable
}
```

外壳拿每一格做什么:

- `description`:一句人话说这个功能是什么,功能地图(§6)读它。
- `requires`:这个功能要用的契约 id。新后端 `backend.status` 答的契约清单里缺一个,这个功能就整个不挂,界面上不出现它的任何东西。
- `strings`:中英文案,键自动加上功能 id 作前缀;`zh` 与 `en` 的键必须一致,由类型保证。
- `contents`:这个功能提供的内容种类。布局能在一格 tab 里打开它,`spawn`、`snapshot`、`restore` 三格决定 ⌘T 能不能再开一格、怎么存、怎么恢复。
- `dockTiles`:Dock 上的瓦,点了打开哪一种内容。
- `settingsPages`:设置页的一页,导航和内容读同一张表。
- `commands`:命令与出厂键位。外壳启动时把全部功能的命令合成一张表,冲突规则对出厂表也跑一遍,撞了就启动失败,并说出撞的是谁。
- `scopes`:焦点作用域,以及它答得出哪些命令、要不要把哪些键让给里面的程序。
- `start`:连通之后调一次,返回的拆除函数在断开或热更新时跑。

一个虚构功能的样子:

```ts
export const stopwatch = defineFeature({
  id: 'stopwatch',
  description: '一个可以开始、暂停、清零的秒表,住在 Dock 上。',
  requires: ['timer'],
  strings: stopwatchStrings,
  contents: [{ kind: 'stopwatch', title: 'title', render: StopwatchView }],
  dockTiles: [{ id: 'stopwatch', icon: TimerIcon, label: 'title', opens: 'stopwatch' }],
  commands: [{ id: 'stopwatch.toggle', label: 'toggle', defaultCombos: [{ primary: true, alt: true, key: 's' }], app: false }],
  scopes: [{ id: 'stopwatch', answers: ['stopwatch.toggle'] }],
})
```

名册:

```ts
export const FEATURES = [sessions, chat, composer, stopwatch] satisfies readonly FeatureManifest[]
```

### 4.4 陌生能力演练

用一个设计时没想过的能力来试:「剪贴板历史」。它要一枚 Dock 瓦、一种内容、一页设置、一条带快捷键的命令、一个焦点作用域、一套文案,再加一份后端契约。

- 旧壳:功能目录之外至少要改 9 个中心文件(`tokens.css`、`zh.ts`、`en.ts`、`focus/scopes.ts`、`stage/items.ts`、`content/kinds/index.ts`、`content/settings/pages.tsx`、`keymap/commands.ts`、`platform/backend-capabilities.ts`),数据文件还要另放在 `data/` 里。
- 新界面:只改 `features/clipboard/` 和名册里的一行。后端契约属于后端那边,不算在界面里。

`ui-next:drill`(§11)每次都把这件事真做一遍。

---

## 5. 零注释:知识放哪

代码里没有注释,`.ts`、`.tsx`、`.css` 都算。今天写在注释里的东西,在新代码库里有固定的去处:

| 今天写在注释里的 | 新代码库里的去处 |
| --- | --- |
| 这个东西是什么 | 名字本身;功能还有清单里的 `description`,功能地图生成时读它 |
| 为什么要这样做(比如侧栏对齐到红绿灯中心 22px) | 一个说人话的常量名,加一条断言这件事的测试或门;门的报错直接写出规矩和改法 |
| 每个状态长什么样 | 状态图廊:每个件、每个视图的各种状态都画出来,存成基准截图(§6) |
| 这条规矩当初是怎么来的 | 提交信息,以及本文或对应的设计文档 |
| 别这么用 | 结构上写不出来;写得出来的由 lint 或门拦住 |

判据只有一条:一个「为什么」重要到要写下来,就写成一条测试或一道门。只能用文字讲清的(为什么选这套交互、为什么这样分层),写进本文或 skill。

测试名用完整的人话句子说出行为,例如「鼠标划过不改键盘选中位」「收起之后再展开,树身还是同一个 DOM 节点」。读测试名的列表,就能知道这个件承诺了什么。

只放行两种工具指令:`@ts-expect-error` 和 `eslint-disable-next-line`,后面要跟一句理由(那是工具要求的格式)。门用 TypeScript 解析器找注释:建出语法树后,读每个节点前后的注释区间,不用正则扫描,因为字符串和模板里的 `//` 不是注释。

---

## 6. 对 agent 友好

1. **先看地图。** `bun run ui-next:feature-map` 从名册生成 `.agents/skills/ui/feature-map.md`。每个功能一行:是什么、挂了哪些内容种类、Dock 瓦、设置页、命令,依赖哪些契约,有哪些测试。`ui-next:gate` 里的 `--check` 发现过期就红。做法和新后端的 `feature-map.md` 一样。
2. **改动是局部的。** 加一个功能只动它自己的目录和名册里的一行,由 `ui-next:drill` 证明。
3. **一种事只有一种写法。**

   | 要做的事 | 唯一的写法 |
   | --- | --- |
   | 一个能交互的元素 | `ui/` 里的件;业务代码里不许出现裸的 `<button>`、`<input>`、`<select>` |
   | 样式 | Tailwind;CSS 文件只许 `ui/theme/` 一只 |
   | 动画 | Motion,或者 ui 件自带的变体 |
   | 状态 | 功能自己的 Zustand store |
   | 浮层(菜单、弹层、对话框、提示) | `ui/` 的浮层件,它们自己登记进焦点树、通知原生视图遮挡 |
   | 拖拽 | dnd-kit,经 `shell/layout/` 的拖拽会话 |
   | 快捷键 | 清单里的 `commands` 加作用域的 `answers`;`keydown` 监听只许住在 `shell/focus/` |
   | 搬焦点 | `activateScope()`;`.focus()` 只许出现在 `shell/focus/` 和 ui 的漫游原语里 |
   | 文案 | 功能的 `strings` |
   | 内联 `style` | 只许传运行时量出来的几何值 |

4. **完成标志是一条命令。** 每一期、每一笔都写成命令:单元测试、状态图廊的截图比对、真机门的数字。没有「打开桌面看一眼」。
5. **流程写成 skill。** `.agents/skills/ui/SKILL.md` 写清加一个功能、加一个 ui 件、改样子的步骤和判据;现有的 `ui-state` skill(十五条状态视觉判据)原样带入。agent 被纠正一次,就改 skill 里的一行。
6. **文件名唯一。** 在 `apps/desktop-next` 里按文件名搜索只出一个结果:功能目录里的文件以功能名打头,外壳子目录里的文件以子目录名打头(`focus-tree.ts`、`keymap-commands.ts`),`ui/` 保留 shadcn 的文件名。
7. **状态图廊。** 每个 ui 件和每个功能视图旁边有一只 `*.states.tsx`,把它的状态列成数据:静息、悬停、聚焦、按下、进行中、禁用、出错、空、超量(数据多到 10 倍、100 倍时的样子)。图廊页逐个画出来,`bun run ui-next:goldens` 用 Playwright 截图,和 `apps/desktop-next/goldens/` 里的基准图比,有差别就红,加 `--update` 才收下新图。agent 改完样子自己看图对比,用户审的是图。图廊在浏览器里跑,不需要 Electron。

---

## 7. 对人好读

1. **一个功能从上往下就能读懂。** 先读清单(它往外壳上挂什么),再读视图,再读 store,最后读数据。每个功能都是这个顺序。
2. **功能代码里,Tailwind 只用来排布局。** 一长串 className 本身就难读,所以颜色、圆角、阴影、字号这些交给 `ui/` 的组件变体,功能代码里只摆位置:
   - 许用:`flex`、`inline-flex`、`grid`、`hidden`、`block`、`contents`;`flex-*`、`items-*`、`justify-*`、`self-*`、`grid-cols-*`、`col-span-*`、`order-*`;`gap-*`、`space-*`;按刻度的 `p*`、`m*`、`w-*`、`h-*`、`size-*`、`min-*`、`max-*`;`overflow-*`、`truncate`、`line-clamp-*`;`relative`、`absolute`、`sticky` 与按刻度的 `inset-*`、`top-*` 一族;`sr-only`。
   - 不许:颜色(`bg-*`、`text-<颜色>`、`border-<颜色>`、`fill-*`、`stroke-*`)、`rounded-*`、`shadow-*`、`ring-*`、`font-*`、`text-<字号>`、`leading-*`、`tracking-*`、`opacity-*`、`transition-*`、`animate-*`、`duration-*`、`z-*`,以及任何方括号任意值。

   门解析 className 字符串和 `cn()` 的参数来判。这样业务代码读起来就是「几个组件摆成什么样」,外观也自然统一。
3. **用类型讲清状态。** 界面状态写成可辨识联合,例如 `{ status: 'loading' } | { status: 'ready', items } | { status: 'error', reason }`。读的人一眼就知道有哪几种,`switch` 漏处理一种 `tsc` 会报错。
4. **一只文件一件事。** 按后端内聚门的判据:一只文件里住着两件不相干的事就拆开。
5. **一笔提交一件事。** 改样子(`ui/theme/`、ui 件的变体)和改行为分开提交。

---

## 8. 样式与主题

- **颜色只有 shadcn 那组 CSS 变量**:`--background`、`--foreground`、`--card`、`--popover`、`--primary`、`--secondary`、`--muted`、`--accent`、`--destructive`、`--border`、`--input`、`--ring`、`--radius`,外加 sidebar 那一组。值取 shadcn 的中性色,10-28 从 `ui.shadcn.com/typeset` 现量:浅色白底、纯黑字、`--muted` 与 `--accent` 是 lab 96.5、`--border` 是 lab 91;深色底 lab 2.8、字 lab 98.3、边框是白色 10% 透明。灰全部无色相,没有彩色强调色,`--primary` 就是黑(深色下是浅灰)。
- **只有浅色和深色两档。** 跟随系统或用户手选。旧壳的 15 只内置主题、暖纸色板、紫色强调色都不带过来:旧色板每一个灰都带着暖色相,值没法沿用;它留下的只是教训,比如次要文字要过 AA 对比度(中性色的 `--muted-foreground` 压在白底上是 4.7:1)。
- **不加自己的颜色变量。** 等某一屏真的需要「成功 / 警告」这类状态色时,再按 shadcn 的命名补一对变量(值和前景色),不提前造。
- **字体是 Geist 和 Geist Mono**(`@fontsource-variable/geist`、`@fontsource-variable/geist-mono`),中文落到系统的苹方。长篇正文(聊天回复、Markdown)照 typeset 的节奏:15px、行高 1.75;界面控件用 shadcn 组件自己的字号。
- **尺度只有一套。** 间距、字号、圆角、阴影全用 Tailwind 和 shadcn 的刻度,不另起 token。

---

## 9. 体验规格(全部带入)

来源是 `apps/desktop-react/CLAUDE.md` 和历次用户拍板,括号里是出处日期。按 F4 / F12:shadcn 管不到的应用级行为照带;第 6、9、11、25、28、30 条是视觉或组件内部的写法,让位给 shadcn —— 文本框的焦点环照 shadcn 的样子(这一条推翻 10-09 的「点进输入框不亮」)、浮层列表的限高与滚进视野由组件自带、选中与悬停的样子用组件的、侧栏按 shadcn Sidebar 的内边距排(把 Electron 的红绿灯位置挪到它的图标列上,而不是改组件)、Dock 用 shadcn 的件拼、引用块与链接用 typeset 的排版。在新界面里能由结构保证的就由结构保证(写明落在哪个件或哪层),其余的由门或测试守。

**键盘与焦点**

1. 任何时刻只有一个第一响应者;启动时是主内容,有会话就是它的输入框(09-02)。→ `shell/focus/`
2. 打开什么,焦点就进什么;挪到哪,焦点就跟到哪;关掉什么,焦点回到打开它的地方(09-02)。→ `shell/focus/`
3. Esc 从最深一层往外退一层,没人接就放行,不吞输入法的按键(09-02)。→ `shell/focus/`
4. 一张命令表,响应者沿活动路径由深到浅认领;局部先接,没接住才轮到应用级(09-01、09-12)。→ `shell/keymap/`
5. ⌘N 跟着焦点走,不是全局键;⌘1–9 不给工作区;⌘P 不给检索,检索用 ⌘⇧F;有键位组和导入;用户绑的键盖过出厂键(09-12、09-13)。改既有键位是用户的拍点。
6. 焦点环只在键盘操作时亮;鼠标点进文本框不亮,窗口聚焦也不亮(10-09)。→ `ui/` 的焦点样式
7. 内置浏览器拿着焦点时,保留键照样到得了壳;菜单栏是命令表的投影(09-12)。→ `shell/host/`

**列表与选择**

8. 键盘选中位和鼠标悬停是两个状态:鼠标移动不改键盘位,回车永远落在键盘位上(09-01)。→ `ui/` 的列表选择原语
9. 浮层和抽屉里的列表有最大高度,选中项滚进视野。
10. 分页四条:同一把查询键、页在格内累加、加载时旧行一像素不动、行集增长不触发滚动(09-06)。
11. 选中的行仍然有悬停反馈:选中叠上悬停时加深一档,两种状态在同一行上都看得出。

**动作与菜单**

12. 一个条目的全部动作收进同一张右键菜单;头部只放身份(名字和状态)与关闭(09-01)。
13. 不用双击触发动作:打开是单击或回车,动作走右键菜单(09-01)。
14. 会话打开缺省是覆盖当前这一格,新开一格是可选项(09-10)。

**反馈与加载**

15. 写操作就地更新,后台重拉对账;重拉期间旧内容留在屏上,骨架只在首次加载时画;异步动作一定有进行中的反馈;列表 key 稳定,不整树重挂(交互稳定性四律)。
16. Spinner 只出现在按钮里或状态栏;列表和卡片的加载用文字或骨架。
17. 说得出「还有多少」才用进度条;不知道进度时不画停在 0% 的槽(09-17)。
18. 复制的反馈就地显示:按钮变成「已复制」,读屏同时播报;不弹 Toast(壳规范)。

**文案**

19. 不用原生 `title` 提示,一律用 Tooltip;纯图标按钮要有可及名。
20. 不用没有上下文的缩写;能力类用图标加 Tooltip 写全名。
21. tab、列表、组头不挂计数徽;文字读数可以,比如「已选 2/5」。
22. 设置项的标签只写它叫什么;常识不解释,要解释的放进右上角的「?」(10-26)。
23. 界面上的字是给用户看的:状态靠画面表达,不写旁白(09-17)。
24. 中英文案成对;会造成扣钱的风险警告文案当数据,不进字典。

**布局与对齐**

25. 侧栏以红绿灯中心为对齐线(无红绿灯的宿主取 24):每行的图标列中心落在线上,整块面只有一条文字起笔线,悬停和选中的底色左右探出同样的距离(09-13)。
26. 挤压纪律:一行只有一个可以弯腰的件,结构行只截断不换行,在声明的最小宽度下零重叠。
27. 打开查看、切换文件、开关浮层都不卸载兄弟区;收起不等于关闭,收起之后再展开是同一个 DOM 节点(09-12)。
28. Dock 只有一个形:一枚独立悬浮的玻璃药丸,两档的差别只在平时藏不藏;不挤开其他内容,贴边距 4;从窗边到图标最远处是一整块感应区(09-25)。缺省档是自动隐藏(F14 ③,10-28)。
29. 输入框属于会话那一格,外壳不认识它;新内容要底栏就在它自己那一种里画(09-13)。
30. 引用块是「大引号纯排版」那一版(08-31);引用 chip 是 B 版:无盒、真 SVG 图标、强调色的词、细下划线(09-14)。
31. 新后端档的界面按 U54、U59、U60 定稿:侧栏「聊天 / 编程」分段,项目单独一节,项目的线程在右侧抽屉里看。

**速度**

32. 交互预算(09-10),§10 第一行。

---

## 10. 验收

新界面要通过的真机门,数字和断言照搬旧壳,只改选择器。新门住在 `apps/desktop-next/scripts/`,和旧门同名,起的是新界面;读数口径与旧门逐字相同,包括帧环境检查、离屏档 `ONETHING_GATE_OFFSCREEN`、按分段开关取样窗口。达不到的格挂过渡值,并写明退场判据,体例照 `gate-chat-layout`:抬预算是改法,不许让它恒红。

| 门 | 量什么 | 数字 | 期 |
| --- | --- | --- | --- |
| `gate-next-chat-layout` | 真店规模夹具(`scripts/lib/seed-large-ledger-next.mjs`)上点会话 | 首帧 ≤ 16ms、池命中上屏 ≤ 100ms、冷载首屏 ≤ 300ms、来回切 ≤ 50ms、流式期间零 ≥ 50ms 长帧;dev 和 prod 各一遍 | R1 |
| `gate-next-chat`、`gate-next-sessions`、`gate-permission` | 发送、流式、会话列表、权限卡 | 断言照搬 | R1 |
| `gate-sessions` | 侧栏对齐 | 图标中心 = 线、最左一笔墨 = 线 − 8、盒最左 = 线 − 16 | R1 |
| `gate-focus` | 焦点与 Esc | 十二个场景 | R1 起逐期加 |
| `gate-a11y` | axe 扫描 | 每屏零违例;新面都要进扫描 | 每期 |
| `gate-layout`、`gate-drag`、`gate-dock`、`gate-dock-wake`、`gate-squeeze`、`gate-motion` | 工作台、拖拽、Dock、挤压、动效 | 断言照搬 | R2 |
| `gate-browser` | 内置浏览器 | tab 切换 ≤ 50ms;遮挡换图 ≤ 100ms(旧壳今天是 dev 320 / prod 300,挂着过渡值) | R2 |
| `gate-terminal` | 终端 | `seq 1 20000` 喷流期间零 ≥ 50ms 长帧 | R3 |
| `gate-files`、`gate-changes`、`gate-search*`、`gate-next-settings`、`gate-next-project`、`gate-next-files` | 文件、改动、检索、设置、项目 | 断言照搬 | R3 |

真机门不许抢用户的前台:窗口不上前台、不动真光标,输入走 CDP。

---

## 11. 门

R0 第一天立起来,`bun run ui-next:gate` 跑下面全部,先自检再判(和 `next:gate` 同样的体例)。

| 门 | 判什么 |
| --- | --- |
| `no-comment` | 代码里零注释,只放行 §5 的两种工具指令;用 TypeScript 解析器判 |
| `direction` | `ui/` 不引 `shell/` 和 `features/`;`shell/` 不引 `features/`;功能之间只经入口;入口之间不成环 |
| `shell-names` | 外壳代码里出现名册里任何一个功能 id 就红,标识符和字符串字面量都算 |
| `name` | 文件名在 `apps/desktop-next` 里唯一,并符合 §6 第 6 条的前缀规矩 |
| `style` | CSS 文件只许 `ui/theme/` 一只;功能代码的 className 只许 §7 的布局类,不许任意值;内联 `style` 只许几何值 |
| `interaction` | 业务代码里的裸交互元素;`keydown` 监听、`.focus()`、读 `document.activeElement` 只许出现在规定的地方 |
| `old-import` | 扩展现有的 `scripts/next-gate/old-import-gate.mjs`:`apps/desktop-next` 不引旧世界,`apps/desktop-react` 也不引 `apps/desktop-next` |
| `strings` | 每个功能的中英文案键一致(类型已经保证,门在运行期再核一次) |
| `feature-map --check` | 功能地图和代码一致 |
| `drill` | `ui-next:drill`:在临时 worktree 里加一个虚构功能「秒表」(一种内容、一枚 Dock 瓦、一页设置、一条带键的命令、一个作用域、一套文案),断言功能目录之外只改了名册一行;typecheck 和上面各门全绿;演练测试经名册把它挂进外壳,能打开、能按键 |

另有三条命令:`bun run typecheck:ui-next`、`bun run test:ui-next`、`bun run ui-next:goldens`。

---

## 12. 分期

每一期都是先立门、再写代码,完成标志都是命令。

**R0 · 骨架**

- 第一件是 F3 比稿:Nova 与 Maia 两种形状,都用中性色和 Geist,在四个真实场景里摆出来(设置页的一页、右键菜单加确认框、侧栏、聊天与 Dock)。10-28 已做,用户选 Maia;实验台留档在 `ui-next/lab` 分支的第一笔提交里。
- R0 拆成六笔,一笔一件事:
  1. **骨架**:`src/ui/` 放 shadcn 的 `base-maia` 组件,`src/ui/theme/` 放中性色主题与字体,`src/shell/` 与 `src/features/features.ts` 先立空的入口;去掉 shadcn 源码里的注释。
  2. **第一批门**:零注释、依赖方向、文件名、样式(CSS 文件只许在 `ui/theme/`,功能代码的 className 只许布局类),每道门带自检用例。
  3. **外壳内核**:焦点树与派发器、命令表、浮层登记,照着旧壳的 `src/focus/` 与 `src/keymap/` 和它们的测试重写。
  4. **状态图廊与基准截图**:先给 Button、Tooltip、Menu 三件。
  5. **接进桌面**:Electron 主进程按 `ONETHING_UI_NEXT=1` 加载新界面,一道门证明窗口起来并连上新后端。
  6. **功能地图、演练门与 `ui` skill 第一版**。
- `apps/desktop-next`:Vite、React 19、Tailwind v4,按选定的风格用 shadcn 初始化;`ui/` 先放 Button、Tooltip、Menu 三件,每件带状态图廊。
- 外壳内核:后端连接、焦点树与派发器、命令表、浮层登记(和原生视图遮挡的接口先定下来)、读名册、文案装载、主题装载。
- 现有 Electron 主进程按 `ONETHING_UI_NEXT=1` 加载新界面(F11)。
- §11 的门全部立起来,功能地图生成器、`ui` skill 第一版。
- 完成标志:`bun run ui-next:gate` 全绿(含演练);`bun run ui-next:goldens` 绿;`bun run typecheck:ui-next`、`bun run test:ui-next` 绿;`ONETHING_UI_NEXT=1 ONETHING_BACKEND_NEXT=1` 起桌面,一道新门断言窗口起来、连上新后端、`backend.status` 答得出契约清单。

**R1 · 先切最难的一刀**

- 侧栏会话列表(聊天 / 编程两种模式,按 U54、U60)、聊天流(流式、工具卡、权限卡、分支切换)、输入框(发送、停止、模型与思考档位、@ 文件)。
- 先拿最难的性能路径证明这套栈撑得住,而不是从设置页这种简单的面开始。
- 完成标志:§10 里 R1 那几行的新界面版全绿,`gate-next-chat-layout` 的五个数 dev 和 prod 都达标;这三屏 axe 零违例。

**R2 · 工作台**

- tab、分屏、拖拽、四边架子、浮窗、全屏、Dock;内置浏览器的原生视图接入:遮挡换图、键位下传、焦点双向交接。
- 完成标志:§10 里 R2 那几行全绿。

**R3 · 其余内容**

- 文件、目录、查看器、diff、改动、终端、检索、设置(旧壳今天 17 页:general、pet、models、extensions、agents、connectors、appearance、dock、open、search、notes、browser、network、permissions、usage、workspace、keymap)、命令面板、通知、项目与线程的侧抽屉(U60)、目录 rail。
- 完成标志:§10 里 R3 那几行全绿;每一屏都进 axe 扫描。

**R4 · 长尾功能**

- 逐个定补、藏,还是不要:音乐、宠物、待办与计时、工作区切换、memory 瓦,以及旧壳里还剩的别的面。先列对照表,用户拍完再做。

**R5 · 切换**

- 新界面过完全部门之后,用户切到新界面日常使用;并行一段时间以后,删掉 `apps/desktop-react` 和它的门,重写根 `CLAUDE.md` 里界面的部分。

---

## 13. 和 S4 的关系

- S4-a 已做。S4-b、S4-c、S4-d 在 10-24 到 10-27 之间已大部分落进旧壳(笔 5a、5b、7、8、9、10、11,设置页、目录瓦、改动面、终端面板接新后端)。旧壳就是 R5 之前的日常用壳。
- S4-e 照做:删旧包、`git mv`。之后旧壳只剩新后端那一套数据层,冻结,只修 bug。
- 新界面不 import 旧壳的 `src/data/next/`,自己的数据层直接按契约写;旧壳里验证过的做法照着重写,比如按每本账的 seq 补齐、16ms 合批放在信号源头。
- 旧壳的 `gate-next-*` 一族就是 §10 新门的样板。

---

## 14. 待定

- **dnd-kit 选哪一代**:R2 实测后定。
- **Electron 主进程要不要也重写**:建议 R5 之后再议。
- **`apps/desktop-next` 进不进根 `package.json` 的 workspaces**:R0 第一笔按根 `CLAUDE.md` §1 的两份锁文件规矩定。
- **原生视图和主进程之间的桥**:旧壳的类型住在 `@shared`(旧世界),新界面不能引。R0 在新世界里重新声明这份形状,放在哪(`packages/contract` 还是 `shell/host/`)由 R0 第一笔定。
