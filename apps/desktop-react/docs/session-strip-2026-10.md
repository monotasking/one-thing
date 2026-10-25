# 顶带与会话标签条(2026-10-09 拍板,方案 B)

样例:`docs/topbar-tabs-proposal-2026-10-09.html`(页内「方案 B · 会话的标签条」)。
本文是施工正本:拍板原话、分期、每期的改动面与验收、待拍的行为点。

## 1. 拍板(用户 10-09,逐条来自对话)

1. **一条线**:顶带里所有东西的垂直中心对齐红绿灯中心。顶带 44 → 40,`trafficLightPosition` → `{x:16, y:14}`,中线 y=20。
2. **一张纸**:顶带不再是灰条(`--strip-face`),与内容同一张纸;顶带下一条细线。
3. **标签是字不是卡片**:未选中 = 淡墨文字;悬停 = 浅底;选中 = 再深一档的浅底 + 最深的墨 + 字重 500;键盘焦点 = 全局环。不贴底连体、没有肩、没有强调色下划线,切换时什么都不位移。
4. **标签固定宽**(「tab 的宽度不要随个数而变化」「固定宽度,过长时省略」):`--tab-w` 140,名字长了末尾省略,悬停给全名。
5. **关闭钮**位置一直留着,只在悬停 / 选中时显形。
6. **标签属于会话,会话本身不是标签**(「顶栏不想要 tab,和 sessions 冲突了」→ 方案 B):
   - 一条标签条只属于一条会话;切会话只走侧栏;
   - **第一格就是会话本身**(「为什么这 session 有两个 tab」→ 会话名与 💬 合一):写会话名、字重 600、与其他标签同宽 140(「这个 title 也不要任意长」)、钉住不能关;右侧 ▾ 与右键是这条会话的菜单;
   - 之后是这条会话自己的(伴随面:目录 / 文件 / 改动),细竖线之后是跟着你走的(终端 / 浏览器…),后一组字淡一档;
   - 挤的时候先让跟着你走的那组退成图标,再把会话自己的放不下的收进「⋯」;会话那格与选中格永远在条上;
   - 同时看两条会话 = 开第二扇窗;「边聊边看文件」= 同一条会话分屏。
7. **侧栏通顶**:红绿灯住在侧栏第一行,侧栏自己的标签坐在灯右边同一条中线上;侧栏收起时灯回到主区顶带左端。
8. **助手进输入框**:与模型并成一颗胶囊(左半助手、右半模型),顶带右端只剩管整扇窗的东西。

## 2. 分期

| 期 | 内容 | 用户可感知的变化 |
| --- | --- | --- |
| **1 外观** | `ui/Tabs` 换档(`joined` → `soft`:浅底、固定宽、无肩);会话那格 = 会话名 + ▾(开叶菜单),不画图标;顶带 40 / 灯 y=14 / 顶带与檐底色 = 纸;**超量改成整格让出去进 ⋯、不横滚**(从第 2 期提前:固定宽 140 在 300 宽的侧栏里横滚会露半截);门与用例跟上 | 标签换画法、顶带矮 4px、灯下移居中;窄处放不下的标签收进 ⋯ |
| **2 一叶一会话** | 会话格钉在第一格;一片叶最多一条会话(开会话一律替换,`openMode` 三档退役);两组排序 + 竖线;挤的时候跟着你走的那组先退成图标 | 不能再在一条标签条里开两条会话;设置页「会话打开方式」那一行消失 |
| **3 侧栏通顶**(10-09 用户看真机「not same as the example」,提前做) | 左架子从 `<main>` 网格搬到外面一列、占满整高;灯进架子檐(檐左内边距 = `--topbar-lead`、整条 drag、可点的 no-drag);顶带读 `--topbar-own-lead`(左架子展开时 0);左架子檐用小号标签(`density='compact'`:宽随内容、没选中只画图标);`--strip-lead` 删除(推翻 09-13 侧栏对齐律 ⑥) | 左上角从两层变一层 |
| **4 助手** | 10-09 用户改口「助手从 ui 上先去掉」:**先只摘掉**顶栏的 `AgentChip` 与 ⌘J(`agent.menu` 命令退役、终端不再认领 `^J`);组件与 `agent-menu` store 留着,进输入框那一步另议 | 右上角助手徽消失,⌘J 出厂空着 |
| **5 分屏条进顶带**(可选) | 中央区分屏时,各叶的标签条坐在顶带里各自叶的正上方 | 分屏时少一行檐 |

每期独立提交,门绿再进下一期。

## 3. 第 1 期:改动面

- `src/ui/Tabs.tsx` / `Tabs.module.css`:`TabsLook = 'line' | 'soft'`;`soft` 档整段替换 `joined` 档(肩、连体、细分隔线、`--pane-face` 底全部删除)。换序 / 撕出 / 落定那几格 `data-*` 皮肤改挂 `soft`。`TabSpec` 加 `menu?: true`(会话那格:▾ 代替 ✕,点 ▾ 走 `onTabMenu`)与 `bare?: true`(不画图标)—— 名字说的是**这一格的档**,`ui/Tabs` 照旧不认识任何内容种类。
- `src/styles/tokens.css`:`--topbar-h` 40;删 `--tab-joined-*` / `--tab-shoulder` / `--tab-sep-inset`;加 `--tab-w` 140、`--tab-soft-h` 26、`--tab-soft-r`、`--tab-soft-hover-face`、`--tab-soft-on-face`;`--tab-max-w` / `--tab-wide-max` 只剩 `line` 档读者则保留。
- `electron/main.ts`:`trafficLightPosition` y 16 → 14(判词里的算式跟着改)。
- `src/stage/transitions.ts`:`TOP_CHROME` 44 → 40。
- `src/components/TopBar.module.css`:底色 `--strip-face` → `--surface-0`。
- `src/workbench/LeafStrip.*`、`TopBarTabs.*`:`look="soft"`;会话那格的 `menu` / `bare` 由宿主按种类自述给(`ContentKind.resident` 在场 = 这一组的家)。
- 门:`gate-drag-region` / `gate-squeeze`(joined 与肩的断言改成 soft 的固定宽断言)、`gate-layout`(`TOP_CHROME`)、`gate-dock`(`TOPBAR_H`);用例:`tabs-joined.test.tsx` → `tabs-soft.test.tsx`、`drop-tokens.test.ts`、`edge-shelf.test.tsx` 与其余读 `joined` 的几只。

### 第 1 期状态表

① 生命周期:标签条随宿主挂载(顶栏 / 架子 / 浮窗 / 分屏叶,四宿主同一件),换档不改挂载关系;切 tab 不重挂(key = tab.id)。

② UI 生命状态:单格(只有会话那格)/ 多格 / 超量(放得下 k = ⌊(条宽+间距)/(格宽+间距)⌋ 格,其余挂 `data-tab-out` 收进叶动作组的 ⋯;选中格永远在条上,不横滚)。

③ UI 交互状态(每格):rest(`--text-3`,无底)/ hover(`--tab-soft-hover-face`,字 `--text-2`,✕ 显形)/ selected(`--tab-soft-on-face`,字 `--text-1`,500,✕ 常显)/ focus-visible(全局环)/ 拖拽中(抬起 = 纸色底 + `--drag-lift-shadow`)/ 预览(斜体,本期保留,第 2 期随 `openMode` 退役)/ 未保存(StatusDot)。会话那格:字重 600,✕ 位换成 ▾,不画图标,不可关。

## 4. 待拍(用户可感知、本文先按缺省写,用户否了就改)

- **⌘T 在会话那格上**:今天 = 在同一片叶里新开一条会话标签。一叶一会话之后它不成立。缺省:⌘T 在会话格上**不答**(让给 ⌘N 新会话 = 替换当前会话);文件等其余种类的 ⌘T 不变。(第 2 期)
- **把一条会话拖进另一条会话的叶**:缺省拒绝(拒绝区播报一句)。(第 2 期)
- **设置页「会话打开方式」**:缺省整行删除,行为恒为替换。(第 2 期)

## 5. 施工记录

- **第 1 期**(10-09):`ui/Tabs` `soft` 档 + `fitSoftTabs`;tokens(`--topbar-h` 40、`--tab-w` 140、`--tab-soft-*`;删 `--tab-joined-*` / `--tab-shoulder` / `--tab-sep-inset` / `--strip-face-0/2`);`trafficLightPosition.y` 14;`TOP_CHROME` 40;四宿主 `--strip-face: var(--pane-face)`;主题桥不再映射 `--role-strip` / `--role-tab-hover`(后端 `theme-shell-roles.ts` 那两格角色今天没有读者,留账)。
  门:`gate:drag-region` 绿(「单叶组坐在叶正上方」那条与 W7-c 不符、有左架子时恒红,改成「吃满标签带」;肩的断言换成「一条线 + 固定宽」)、`gate:squeeze` 绿(超量档换成「整格让出去」)、`gate:sessions` 绿、`gate:dock` 绿。
  存量红(与本期无关,修前同红):单测 `stage/__tests__/summon-entries.test.ts` A9;`gate:layout` 场景 ① 崩在「Dock 菜单里没有『Right』那一行」(diff 瓦右键菜单取件,未在修前复跑核实)。
- **第 3 期**(10-09,提前):侧栏通顶 + 小号标签;`fitSoftTabs` 改成量实宽(两号通吃)。门:`gate:drag-region`(左架子展开时量檐的让位 / drag / 同高,顶带让位块归 0)、`gate:squeeze`(全屏檐带改比壳根的 `--topbar-lead`;让出去的格不算宽)、`gate:sessions`(⑥ 换成「架子顶 0、檐上图标在灯右、同中线」;行数只数整行在视野里的,骑线那一行两头不算)、`gate:dock` 全绿。
- **第 4 期(只摘不搬)**(10-09):TopBar 不挂 `AgentChip`;`agent.menu` 命令、⌘J 出厂键、终端 `^J` 认领一起删。门:`gate:drag-region` / `gate:squeeze` 绿;`gate:focus` 停焦点改用顶栏上那格非两格标签。`gate:a11y` 红的五屏(设置·models 对比度 4.38、音乐面重复 banner、内存监视器滚动区)与 `gate:focus` 场景 4(diff 瓦右键菜单没有「Right」,与 `gate:layout` ① 同根)都是存量,与本批无关。
- **身份格改成「名字 + ⋯」**(10-10,用户「顶 layout 的 title 不要有这个背景色了,也不要下拉,给他一个 ⋯ 可以重命名即可」):`soft` 档的家不画底(选中 / 悬停都不画);▾ 换成 ⋯(`TabSpec.more` / `onTabMore`),点开一张只有「重命名」的小表;改名框原地盖在那一格上(`LeafStrip.TabRename`,↵ 落定 / Esc 收回)。能力自述:`ContentKind.rename { can, commit }`,会话那一种接 `expose/store.commitRename`;叶动作右键表在身份格上多一项「重命名」(键盘入口)。开框晚一帧(`workbench/tab-rename.ts`,菜单卸载那一拍的结构性焦点归还会把焦点拽回标签)。门:drag-region / squeeze 绿;`gate:a11y` 的「恰好 N 项」加上「重命名」;那一屏仍红在存量的「Split」一项,另几屏的红(音乐面 / 内存监视器 / 侧栏 Tab 序多了「从 Agent 导入」/ 架子四边少了顶边)都是存量。
- **身份格改成「点名字原地改」**(10-25,交接 U60 方案一「聊天标题就是名字,没有底色、没有下拉,唯一的动作是改名」):⋯ 那颗钮与它那张小表删掉(`TabSpec.more` / `onTabMore` → `renamable` / `onTabRename`);名字 13px 半粗,只有已选中的那一格悬停时名字下面浮一条淡线(`--tab-name-underline-offset`),点一下 / ↵ / 空格原地开改名框;没选中的那一格点一下照旧是切过去。右键表里的「重命名」照旧。会话那一种的写路在新后端下改走新会话列表那份数据层(`session.rename`),旧后端逐字不变。门:旧后端 `gate:chat` ⑥、新后端 `gate:next-project`。
