# 颜色 token 重做:Onething 主题(2026-11-02)

用户 11-02:「无需考虑之前的选择和喜好,发挥主观能动性,重新设计一版 UI 的颜色 token」。起因是对比实验量出来的事实:默认主题 Flexoki 的浅色档里,
卡片、侧栏、选中项都比页面更暗,分段切换的选中项 `#D8D6CC` 比它的槽 `#DAD9CE` 还暗(对比度 1.03)。这张映射写成 `app: base100 → panel: base150 → floating: base300`,
深色档下色阶翻过来恰好越浮越亮,浅色档就反了;18 套主题 36 档里只有这一档面板比画布暗。

## 四条规矩

1. **越浮越亮,两档同一个方向**:画布 < 卡片 ≤ 浮层。层次靠明度和一条细线,不靠把卡片压暗。右、下架子是内容区,与画布同色;左架子是导航区,用内嵌色(见「区域与浮起」)。
2. **内容是主角**:画布接近白但不刺眼;中性色几乎不带色相(chroma 很低),颜色只留给有意义的东西。
3. **颜色有含义才出现**:强调色只给主操作、选中、焦点、链接;四种状态色各管一种状态;文字层次只靠四档中性墨。
4. **对比度由测试判,不靠眼睛**:`packages/backend-next/extensions/theme/__tests__/theme-onething.test.ts` 钉住方向、四档字和强调色、状态色压在每一层面及其悬停底上不低于 4.5。

## 色值

| token | 含义 | 浅色 | 深色 |
| --- | --- | --- | --- |
| `--surface-shelf` | 右、下架子;左架子改读 `--surface-sidebar` | 同 `--surface-0` | 同 `--surface-0` |
| `--surface-1` | 内嵌:代码块、diff、终端 | `#F3F3F1` | `#121211` |
| `--surface-0` | 画布:聊天区、设置页身子 | `#FAFAF8` | `#181817` |
| `--surface-2` | 卡片:工具卡、设置卡、对话框、菜单 | `#FFFFFF` | `#20201F` |
| `--surface-3` | 浮起,也是输入框和 Dock 半透明底的来源 | `#FFFFFF` | `#292928` |
| `--surface-thumb` | 分段切换的选中项 | `#FFFFFF` | `#3A3A38` |
| `--line-1` / `--line-2` | 分隔线 / 强一档的线 | `#E6E6E2` / `#D2D2CD` | `#30302E` / `#424240` |
| `--text-1` | 正文 | `#1A1A18` | `#EDEDE9` |
| `--text-2` | 次要 | `#454541` | `#CECEC9` |
| `--text-3` | 说明、路径、时间 | `#56564F` | `#B0B0AB` |
| `--text-4` | 占位、时长 | `#66665F` | `#A0A09B` |
| `--accent` / `--accent-deep` | 强调 / 悬停 | `#1B62C9` / `#1652A8` | `#6FA8F5` / `#8DBAF7` |
| `--on-accent` | 强调色上的字 | `#FFFFFF` | `#0E1522` |
| `--ok` | 成功 | `#1B7349` | `#4FC58D` |
| `--warn` | 警告 | `#8F5B00` | `#E2B04A` |
| `--danger` | 危险 | `#BF2F28` | `#F17A72` |
| `--info` | 提示 | `#0E6C77` | `#56C2CC` |
| `--scrim` | 遮罩 | 墨 32% | 黑 55% |

悬停、按下、选中仍是墨或强调色的透明叠加(`--st-hover` 6%、`--st-active` 10%、`--st-sel` 强调色 10%;主题角色表带 `selTint` 时选中改叠那个颜色),所以在哪一层面上都成立。

## 新拆出来的 token

- `--surface-shelf`:右、下架子铺什么底,就是 `--surface-0`;主题角色表里没有 `shelf` 这一格。
- `--surface-thumb`:深色下卡片比槽暗,选中项不能再借卡片色。
- 角色表多了 `ink3`、`line2`、`warn`、`info`、`scrim`。带角色表的主题里 `--text-3` 从前只能与 `--text-2` 同值;`--warn` / `--info` 从前主题管不到,深色下也是浅色的值;`--scrim` 从前是墨 40%,深色下成了一层发白的雾。

## 按 base46 重映射:Flexoki 与 Gruvbox Light 的浅色档

内置主题不走 Lua,`theme.bg` 是手写的映射表。拿 NvChad base46 v3.0 的同名主题一比,Flexoki 差得最远:页面用了作者的边框色 `#E6E4D9`(base46 是 `#FFFCF0`),再被管线兑墨压到侧栏 `#D8D6CC`,浮层到 `#C2C0B8`,所以整屏发灰。Gruvbox Light 的底色饱和度与 base46 相同,怪在另外两处:青色强调 10% 叠在黄底上成了橄榄,管线兑墨又算出 `#EDE3BA` 贴着主题自己的 `#EBDBB2`。

两套都改成角色表,值取自 base46,不经管线的面层护栏。映射规则与旧后端 `base46ShellRoles` 相同:

| 角色 | base46 | Flexoki 浅色 | Gruvbox Light |
| --- | --- | --- | --- |
| `canvas` / `card` | `black` | `#FFFCF0` | `#F2E5BC` |
| `inset` | `darker_black` | `#F7F4E9` | `#E8DBB2` |
| `raised` / `strip` | `black2` | `#F2EFE4` | `#E3D6AD` |
| `line` | `line` | `#D6D4CA` | `#DED1A8` |

三处不照 base46,有意为之:

- **字色不进角色表**:这两套 base46 的 `base05` 与 `white` 同值,照搬的话正文与次要字就分不开了。字色仍走主题的 `text` 映射与管线。
- **`ink3` 单独给一格**(`#62605C` / `#5A5348`):管线兑出来的第三档字压在选中行上不到 4.5。
- **选中色 `selTint`**(`#1C1B1A` / `#282828`,两套调色板里最深的墨):base46 的选中不用强调色(`CursorLine` 与 `TelescopeSelection` 是 `black2`,`NvimTreeCursorLine` 是 `black`),只差一档面层。壳里 `--st-sel` 要在每一层面上都成立,所以用墨的 10% / 16% 叠加代替,色相留在底色上。

深色档一个值都没变,`flexoki:dark` 的金样照旧;`gruvbox-light:dark` 的金样跟着定义变了,但这套主题没有深色档,选不到它。守卫在 `packages/backend-next/extensions/theme/__tests__/theme-base46-mapping.test.ts`。其余带 base46 版本的浅色主题还没有这样改。

## 区域与浮起(2026-12-15)

用户问「右架子和下架子没有跟随主题背景色吗」「surface2 的设计是否有问题」。两件事混在 `--surface-2` 里:平铺并排的**区域**(聊天、侧栏、架子)和叠在上面的**浮起**(卡片、菜单、弹窗)。
现在分开:

- 右、下架子与主区同色,只靠 `--line-1` 分隔;左架子用 `--surface-sidebar`。`--surface-2` 只给卡片和浮层。
- 面板的根节点读 `--pane-face`(所在区域的底色),不自己铺卡片色,否则檐与身子两截。守卫:`face-pair.test.ts`。
- 每套浅色主题都带 `shellRoles`,取主题作者自己的颜色:画布 = `bg.chat`,侧栏与内嵌 = `bg.sidebar`,卡片与浮层 = `bg.chat` / `bg.panel` / `bg.elevated` 里最亮的。
  在这之前六套浅色主题走管线推算,五套的卡片比画布暗;Latte 的画布取成了最外层的 `crust`。Flexoki 与 Gruvbox Light 的 `raised` 也从 base46 的 `black2` 改成与卡片同色。
  守卫:`theme-catalog.test.ts` 的「越浮越亮」。
- 深色主题的取色没动;Onething 深色的右、下架子从 `#121211` 变成画布色。

下面一节是 11-05 的旧做法,架子的取色以本节为准。

## 架子的底色(2026-11-05)

11-02 把架子从 `--surface-2` 拆成更暗的 `--surface-shelf`,用户在亮色下报红绿灯那一行与右架子发灰。真机离屏量 Flexoki 浅色:架子 `#F7F4E9`,画布与卡片 `#FFFCF0`;下架子同样。这一拆还留了第二个毛病:架子里的面板(文件面板这类)自己铺 `--surface-2`,于是檐一截、身子一截,两档底色。

所以 Flexoki、Gruvbox Light、Onething 的浅色档都去掉 `shelf`,架子回到卡片色,与其余主题的取法相同。架子的外壳 `.shelf` 也改读 `--surface-shelf`,收起后那条细梁与展开时同色,这一格在深色档也生效。`inset` 不动,代码块、表头这些内嵌面仍然比纸退一档。守卫:`theme-catalog.test.ts` 判每套主题的浅色档都不带 `shelf`,`section-head-css.test.ts` 判外壳与身子读同一格。

**没动的**:输入框等 `raised` 面在 Flexoki 与 Gruvbox Light 的浅色档仍比画布暗(`#F2EFE4` / `#E3D6AD`,取自 base46 的 `black2`);终端内容区在所有浅色主题下都是 `palette.css` 写死的 `#ffffff`,不跟主题。

## 落在哪

主题文件 `packages/backend-next/extensions/theme/builtin/onething.json`,缺省主题(`DEFAULT_THEME_ID`)换成它。它带明暗两份角色表(`shellRoles.light` / `.dark`),
值原样到桥,不经主题管线的面层护栏。别的 18 套主题没有这几个新角色,桥退回原来的取法;除下面「按 base46 重映射」那两套的浅色档,颜色表与旧后端逐键相等(golden 测试照旧)。

顺带改了所有主题都读的两处:`--sh-*` 与 `--elev-*` 的阴影按明暗取值(深色下从前几乎看不见);`palette.css` 的静态兜底换成新色值。

**没动的**:旧后端(`packages/backend/theme`)、强调色七种预设、Dock 上工作区那块瓦的颜色(`--ws-*`,按工作区 id 分配的身份色,不是强调色)、`--viz-*` 图表色、音乐面专属色。
