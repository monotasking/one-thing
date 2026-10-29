# 聊天正文的排版引擎与可配置排版(2026-10-29)

用户原话:「针对这个页面,你设计一下,让他的排版可配置」(指 shadcn 的 typeset 页)。拍定的方案是:排版引擎直接用 shadcn 的
`typeset.css`,中文那几样交给 Chromium 自带的 CSS 能力,不引任何 JS 库;设置放在 设置 → 外观 → 阅读,七根排版轴加一个样例和
「恢复默认」。缺省值等于改版前的样子,颜色主题与缺省字体都不动。

代码里不写注释(10-29 起旧壳也适用),这份文档就是那几只文件的说明书。

## 1. 引擎:shadcn typeset.css

- 文件:`src/styles/typeset.css`,出处与 MIT 许可证在旁边的 `typeset.LICENSE.md`。声明与规则次序是 shadcn 原文,改了三处:
  ① 去掉注释;② 去掉链接的焦点环(`a:focus-visible` 那一条)—— 这台壳的焦点环只有 `src/styles/global.css` 一处产地,
  `ui:consume` 的 `focus-ring-handwritten` 硬闸会抓;③ **选择器改写**,见下一节。`main.tsx` 在 `global.css` 之后引它。
- 它住在 `@layer components` 里,用 `.typeset` 类开启。**不分层的 CSS Module 规则永远压过它**,所以块件自己的样式不用和它比特异性。
- 它只认六个变量:`--typeset-font-body/heading/mono`、`--typeset-size`、`--typeset-leading`、`--typeset-flow`。消息框
  (`ChatStream.module.css` 的 `.row`)把阅读设置接到这六个变量上,再把它用到的颜色变量(`--color-foreground` 等)接到我们的
  token 上 —— 颜色仍然只来自主题。
- 它只写 `margin-block-start`,所有间距都从 `flow` 推出来:h2 上方 = flow × 1.4,h3 上方 = flow,标题之后 = 1em,列表项之间 = 0.5em,
  分隔线 = flow × 2.4。编辑视图(`EditableDoc`)不走 typeset,`tokens.css` 里那组 `--pr-h2-top` 等变量用的是同一套公式,
  `typeset-engine.test.ts` 逐条对照。
- 标题字号与行高(h1 1.75em/1.3、h2 1.25em/1.4、h3 1.125em/1.45)在 `Heading.module.css` 里与 typeset 逐字相同,聊天与编辑视图长得一样。

### 选择器为什么要改写

shadcn 原文的每一条规则都挂在同一个前缀上:`.typeset *:not(:where(.not-typeset, [data-not-typeset], .not-typeset *,
[data-not-typeset] *, .typeset [data-slot], .typeset [data-slot] *))`,后面再接 `&:where(p)` 之类。这个形状让 Chromium 没法按标签
把规则分桶,每一个元素都要把七十多条规则过一遍,而且 `:not()` 里的 `X *` 每条都要逐个祖先往上查。聊天正文里绝大多数元素恰好是
它要跳过的组件内部(代码块的高亮 span、工具卡),于是每次整页重算样式都白付这一笔。

真店规模夹具(50.9MB、400 条消息、900 张工具卡,全部挂上后 41,283 个元素)上,`--spin-angle` 每帧写一次 `<html>` 触发的整页
重算(见 §4)量出来:原文 ≈ 470ms 一帧,把 typeset 整张表关掉 ≈ 90–104ms。

改写成 `@scope (.typeset) to ([data-slot], .not-typeset, [data-not-typeset]) { p { … } h2 { … } … }`:「在 `.typeset` 里、
不在组件里」由 `@scope` 说,规则本身只剩标签,能分桶;`:where()` 一并去掉。去掉 `:where()` 会让 typeset 自己的规则之间有了
特异性高低,逐对核过:原文里后写的规则恰好都是更具体的那一条(`li > p` 在 `p` 之后、`ul ul` 在 `ul` 之后、`hr + h2` 在
`h2 + *` 之后、首个子元素清零在最后),所以每一对的赢家不变。实测同一状态下改写后 ≈ 102–124ms,与关掉整张表没有差别。

等价性是在浏览器里量的,不是推的:同一夹具上 40,666 个元素 × 27 个计算样式,改写前后**零差别**;再加一块覆盖 typeset 全部元素的
合成片段(h1–h6、各种列表与任务列表、dl、details、kbd / mark / sup / del、表格、脚注、`hr + h2`、组件内部、`.not-typeset`),
142 个元素 × 49 个计算样式加列表 marker,唯一的差别是「组件里面又嵌了一块 `.typeset`」:原文让里面那块退回浏览器缺省样式,
`@scope` 把它当成新的一块排版区照常排。今天的界面里没有这种嵌法(译文在一个普通 `div` 里,对比卡没有 `data-slot`)。
以后从 shadcn 更新这份文件,要照同样三步改写再提交。

### 组件不吃 typeset 的排版

typeset 对带 `data-slot` 的元素不排版。消息里的组件一律挂 `data-slot`,名字说它是什么:

| `data-slot` | 是什么 | 字体 |
| --- | --- | --- |
| `block` | 代码块、表格这类块壳 | 界面字体、`--fs-body`、`--lh-ui` |
| `tool` | 工具卡 | 同上 |
| `research` | 检索段与来源脚注 | 同上 |
| `seam` | 折痕(压缩、上下文更新) | 同上 |
| `chrome` | 消息自己的动作行 | 同上 |
| `error` | 错误卡 | 同上 |
| `thought` | 思考段 | 跟正文走 |
| `quote` | 引用块(大引号定稿) | 跟正文走 |
| `math` | 公式 | 跟正文走 |

规则在 `.row` 上:组件上方留整整一个段距(`--pr-flow-k × --pr-fs`,用 px 算,因为组件自己把字号重置成了界面字号,用 em 会算小);
组件不留下边距;连续的工具卡之间近一档(段距 × 0.64);动作行贴着消息(`--sp-2`);连续的思考段之间是段距 × 0.4。

### 中文那几样(Chromium 146 / Electron 41 实测)

- `text-autospace: normal`:中英文之间自动留出四分之一字宽的空。缺省是关的,要显式打开。
- `text-spacing-trim`:缺省 `normal` 已经会挤掉行首与连续标点的半个字宽,不用写。
- `text-wrap: pretty`:段落最后一行不留孤字。
- `text-box: trim-both text`:只用在用户那条气泡上,裁掉首行之上与末行之下多出来的半个行距,让气泡的上下内边距看起来相等。
- `hanging-punctuation` 不支持,不用。

### 消息之间的距离不归阅读设置

`.column` 的 `gap` 是 `--msg-gap`(`--sp-5`)。它说的是「一次发言与下一次发言」之间的距离,不是纸面上的行文节奏,所以不跟段距走。
事后才出现的那一行(`.rowLate`)与座位(`.seat`)用 `calc(-1 * var(--msg-gap))` 先抵掉这一格。

### 同一份排版的几处读者

聊天正文、译文(`TranslationNote`)、对比卡的结论(`CompareCard`)、查看器里的 markdown(`viewer/kinds/markdown.tsx`)、设置页的样例
(`ReadingSample`)都是 `chat.row` 加 `typeset` 两个类。**不许在别处抄第二份**:两份同特异性的规则谁赢取决于 CSS Module 的打包先后,
而且改了一处必然忘另一处。行宽 `--pr-col` 的读者是消息列、输入框(`Composer.module.css`,两条列逐像素齐平)、目录条、查看器与样例。

## 2. 七根排版轴

| 轴 | 档 | 缺省 | DOM 属性 | 落到哪个变量 |
| --- | --- | --- | --- | --- |
| 字号 | 14 / 15 / 16 / 18(小 / 标准 / 大 / 特大) | 15 | `data-reading-fs` | `--pr-fs` |
| 行高 | 紧 1.6 / 标准 1.75 / 松 1.9 | 标准 | `data-reading-leading` | `--pr-lh` |
| 段距 | 紧凑 1em / 标准 1.25em / 舒展 2em | 标准 | `data-reading-flow` | `--pr-flow-k` |
| 行宽 | 窄 60 / 适中 70 / 宽 80 / 很宽 90 / 满幅 | 宽 | `data-reading-measure` | `--pr-measure`,满幅直接 `--pr-col: 100%` |
| 正文字体 | Schibsted Grotesk、Geist、Inter、DM Sans、IBM Plex Sans、Lora、Merriweather、Noto Serif | Schibsted Grotesk | `data-reading-body-font` | `--pr-font-latin` |
| 中文字体 | 思源黑体(随包)、苹方(系统)、宋体(系统 Songti SC) | 思源黑体 | `data-reading-cjk-font` | `--pr-font-cjk` |
| 标题字体 | 同正文,或任一种正文字体 | 同正文 | `data-reading-heading-font` | `--pr-font-heading` |
| 等宽字体 | JetBrains Mono、Geist Mono、IBM Plex Mono、系统等宽 | JetBrains Mono | `data-reading-mono-font` | `--pr-font-mono` |

外加原有的动效档(`data-motion-tier`),它不算排版,「恢复默认」不动它。

- **档值就是写进 DOM 属性的那个字符串**,CSS 那边的 `:root[data-reading-fs='14']` 是这张表的另一半,中间不加「语义名 → 属性值」的映射层。
- **贴的是属性,不是行内变量**(`reading/apply.ts`):行内样式压过一切样式表,主题层就再没有机会按皮肤微调阅读设置。JS 这边因此
  一个字号、一个字体名都不知道 —— 唯一的例外是下拉里的字体预览,字体名表在 `reading/fonts.ts`,`reading-fonts.test.ts` 逐条对照
  `tokens.css`,两边说的是同一套字体。
- **行宽按字号折成固定长度**:`--pr-col = 档数 × 0.6 × 字号`。0.6 是 typeset 的 `ch` 近似(拉丁字母平均宽);一个汉字是 1em,所以
  窄 / 适中 / 宽 / 很宽在中文里大约是每行 36 / 42 / 48 / 54 字,这句话写在行宽那一行的「?」里。
- 字体栈:正文 = 拉丁字体、中文字体、系统回退。中文字体的系统那两档后面都垫着思源黑体,机器上没有苹方或宋体时退回随包的那一套。
  标题选了别的字体时,中文部分仍然跟着中文字体走。
- 字体文件全在本地(`src/assets/fonts/`,离线可用),由 `scripts/fetch-fonts.mjs` 从 Google Fonts 抓:新加的九家只留 latin 与
  latin-ext,三家衬线字体带斜体 400 / 600,IBM Plex Mono 不是可变字体所以按字重各一个文件,合计约 1.4MB。`@font-face` 用到才取文件,
  没选的字体不花加载;下拉一打开,八种字体名各用自己的字体画,这时才取那几支。`reading-fonts.test.ts` 钉着「能选的字体都随包带着」。
  10-29 加这九家时,上游 Noto Sans SC 的分片和 Schibsted 的一条 unicode-range 已经变了;为了不动缺省字体,这一次只把九家新规则接在
  旧规则后面,下次整份重跑脚本会把这三家一起刷新,要先看一眼缺省字体的样子再提交。
- 改一档时属性**留到下一帧开头才贴**(`requestAnimationFrame`,同一帧里改几档只贴一次):设置面上的分段器在 React 提交里会把焦点
  交给选中那一格,`focus()` 会逼浏览器当场重算样式;属性要是先贴上去,这一下就变成整页重排,而且同一帧里还要再排一次。实测 dev
  里点击处理从 35–46ms 降到 3–4ms。
- 首帧就是最终的样子:`startReadingAxes()` 在 `main.tsx` 里排在 `createRoot` 之前贴一次,然后订 store 与系统减弱偏好两条来源
  (老 Safari 只有 `addListener`,两条路都写)。

### 动效档的两格

`motion` 是用户选的那一档,`motionChosen` 记用户有没有亲手选过。不用第四档 `'system'`:「我选了标准」与「我没选过、系统也没要求
减弱」在存盘里应当分得开 —— 用户后来打开系统的减弱开关时,前者不动、后者跟着变。规则一句话:选过就听用户的,没选过就听系统的。
设置面上高亮的是**此刻生效的档**(`effectiveMotionTier`),不是存着的那个,否则屏幕不动而面上写着「标准」。

### 存盘与迁移(`onething.reading`,版本 3)

阅读设置是一条偏好,不并进 `stage/store`:那边说的是外壳怎么摆,清工作台不该把阅读偏好一起清掉。

| 从 | 到 | 怎么搬 |
| --- | --- | --- |
| v1 | v2 | 字号整体上移一格:13→14、14→15、15→16、16→17 |
| v2 | v3 | 17→18;密度拆成行高与段距(紧凑→紧/紧凑,舒适→标准/标准,宽松→松/舒展);列宽换成行宽(标准→宽 80,宽→很宽 90,满幅→满幅);删掉 `density` 与 `column` |

认不出的旧值迁移时原样交回,合并处(`merge`)再钳一次:存盘可能来自旧版本、被人手改过,或者被一个还开着的旧实例写回来绕过了迁移,
不认识的值一律退回缺省。

## 3. 设置页:外观 → 阅读

一节,平铺的行,只有一层分组:字号、行高、段距、行宽(带「?」)、正文字体、中文字体、标题字体、等宽字体,然后是样例、「恢复默认」,
最后是原有的动效。四根分段轴用 `ui/Segmented`,四格字体用 `ui/Select`;`ui/Select` 为此多了一格 `previewFont`,带了它的选项在触发器
与面板里都用自己的字体画。全部即点即生效,没有保存钮。

入口:聊天里没有右键菜单,所以没有做「右键 → 排版」那一格;改成一条应用命令 `reading.typography`(「排版…」),出厂不绑键,
在键位设置里可以绑,也会出现在菜单栏投影里,落点是 `openSettingsPage('appearance')`。

### ① 生命周期

| 时刻 | 发生什么 |
| --- | --- |
| 应用启动 | store 从 localStorage 水合(迁移 → 钳值),`startReadingAxes()` 在首帧之前把八个属性贴到 `<html>` 上并开始订阅 |
| 外观页挂载 | 只读 store,不订推送、不起计时器;样例按当前语言解析一次 markdown |
| 换宿主(舞台 / 浮窗 / 架子) | 设置页整页重挂,这一节没有自己的状态,换了就是重新读 store |
| 卸载 | 什么都不清:阅读设置的寿命是整个应用,不是这一页 |

### ② UI 生命状态

| 态 | 判据 | 屏幕上 |
| --- | --- | --- |
| 就绪 | 永远 | 设置是本机同步数据,没有加载态与错误态 |
| 缺省 | 七根轴都等于缺省 | 「恢复默认」禁用 |
| 改过 | 任一根轴不等于缺省 | 「恢复默认」可按,按下去只放回七根排版轴 |
| 存盘认不出 | 旧版本或手改 | 迁移 + 钳值后退回缺省,不报错 |
| 字体不在 | 苹方 / 宋体在这台机器上没有,或某个拉丁字体没打包 | 退回思源黑体 / 系统回退栈,样例与正文看到的是同一个结果 |
| 超量 | 会话很长 | 改一档 = 整列重排一次;读数见 §4 |
| 窄 | 设置页落在 240 宽的架子里 | 和原有的字号、动效两行一样横向溢出:这一节最宽的是动效(约 428px,原有)和行宽(约 411px),要约 430px 才排得下 |

### ③ UI 交互状态

| 件 | 态 |
| --- | --- |
| 分段轴 | 随 `ui/Segmented` 全套:rest / hover / 选中 / 焦点(全局环) |
| 字体下拉 | 随 `ui/Select` 全套,外加每一项用自己的字体画 |
| 「?」 | 随 `ui/HelpTip` |
| 恢复默认 | 随 `ui/Button`:rest / hover / 焦点 / 禁用(在缺省时) |
| 样例 | 只读;代码块的「复制源码」照常可用 |

没有进行中态:每一次改动都是本机同步写,屏上当场就变。

## 4. 量测

夹具:`scripts/lib/seed-large-ledger.mjs` 缺省一份(50.9MB / 400 条消息 / 900 张工具卡),旧后端 `dist/server` 跑在临时 store 上,
浏览器壳 1280×820,设置浮窗开着「外观」页,点「字号」从标准到特大再回来,各四次。读数用 Event Timing(点击从按下到下一次上屏)
与 Long Animation Frames(≥50ms 的帧)。

| 状态 | 档 | 点击端到端 | 点击处理 | 最长帧 |
| --- | --- | --- | --- | --- |
| 刚打开会话(尾部 24 条挂着) | dev | 80–88ms | 3.3–4.1ms | 没有 ≥50ms 的帧 |
| 刚打开会话(尾部 24 条挂着) | prod | 40–48ms | 1.2–2.3ms | 没有 ≥50ms 的帧 |
| 400 条全挂上(往上翻到头) | dev | 330–360ms | 6–20ms | 183ms |
| 400 条全挂上(往上翻到头) | prod | 208–288ms | 1.6–12.8ms | 124ms |

改之前(原文选择器 + 订阅里当场贴属性 + 整页订 store),dev 尾部状态点击端到端 112–136ms、点击处理 35–46ms、每次一帧 62–73ms;
全挂上时这一帧 430–460ms。

**全挂上那一行的大头不是排版设置**:`ui/spin-clock.ts`(10-27)在 `main.tsx` 开机就起,每一帧往 `<html>` 写一次 `--spin-angle`,
不管屏幕上有没有转圈,这一下就是一次整页样式重算。尾部状态它一帧 ≈ 30ms,全挂上 ≈ 80–104ms(prod / dev),点击端到端里的
78–165ms「输入延迟」就是在等它那一帧。这件事归转圈时钟,不在这一批里改。

其余几项:

- a11y:axe(wcag2a / wcag2aa / best-practice)扫外观页整页 30 个控件与打开的正文字体下拉,零违例。
- 截图:明暗两种主题各拍了缺省与两头的极端(18px / 松 / 舒展 / 窄 / Lora + 宋体 + Merriweather 标题 + IBM Plex Mono,
  与 14px / 紧 / 紧凑 / 满幅 / Inter + 苹方 + 系统等宽);满幅时输入框跟着变宽。
- 窄:见 §3 的状态表。
