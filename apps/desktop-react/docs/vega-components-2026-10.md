# 照 shadcn vega 补齐组件库(2026-10-30 起)

用户 10-30:「把其他组件也按照 shadcn 的标准来做,然后应用到我们的项目中,所有的」,以及迁列表时留出来的导航列表、能展开的列表、
表格三族「都用组件去做,按照 shadcn 的标准去做」。做法与列表项 Item(`docs/item-2026-10.md`)一样:

1. 拉 vega 的组件源码与官方例子(`ui.shadcn.com/r/styles/radix-vega/<件>.json`、`<件>-example.json`),部件、变体、尺寸一一对应地搬;
2. 例子逐段搬进样例台 `?vega=<件>`(`src/dev/VegaLab.tsx` 一张表,外框是 vega 的 ExampleWrapper / Example,`src/dev/VegaExample.tsx`),
   量出来与 vega 的数逐个相等;
3. 业务面里手写的同类件换成它,离屏真机门跑前跑后;
4. 与 vega 不同的地方只出于 HTML 合法性、读屏、壳规,逐条写在下面。

## 空状态 Empty(10-30)

`src/ui/Empty.tsx`:Empty / EmptyHeader / EmptyMedia(default、icon)/ EmptyTitle / EmptyDescription / EmptyContent。
内边距 48、间距 16、头部最宽 384、图标格 40 里放 24 的图标、标题 18 中等(行高 28、字距 −0.025em)、说明 14(行高 1.625)浅色。
vega 用 className 给它加边框或底色(`border`、`bg-muted`),这里收成一格 `variant`:default / outline(虚线框)/ muted(浅底)。

**用在哪**:整块区域「什么都没有」的那一态 —— 任务、通知、会话里没有消息 / 没选会话 / 读取出错、中央区什么都没开、快速预览、
项目看板、内存的进程、模型服务没选服务商、检索预览、智能体;连接器、定时器、扩展这三页的内容就是一张列表,空的时候用虚线框那一型。
**不用在哪**:一节里的一句提示(还没有密钥、没有型号、白名单是空的)仍是一行字 —— vega 在列表一节里也是一行字。
会话侧栏的空态留给导航列表那一步(侧栏窄,48 的内边距放不下);音乐面与宠物照旧不动。

顺带:Button 补了 `link` 变体(强调色的字,悬停下划线;Empty 的例子要用),按钮里没自己定尺寸的图标按 vega 统一成 16
(`:where(.btn) > svg`,零特异性:消费方自己给了尺寸的照旧)。

## 提示条 Alert(10-30)

`src/ui/Alert.tsx`:Alert(default、destructive)/ AlertTitle / AlertDescription / AlertAction。
网格排版,内边距 12 / 16、行距 2、细框圆角 10、字 14 行高 20;第一个孩子是图标时两栏(栏距 10),图标 16 跨两行、往下挪 2
与第一行字对齐;有动作时右边让出 72,动作钉在右上角(框内 10 / 12)。出错那一型字是危险色、说明九成;说明里的链接随正文色带下划线。

**与 vega 不同的一处**:vega 的 Alert 恒为 `role="alert"`,这里是缺省值、可以覆盖 —— 不是出错的那几条(没绑工作目录、下载进度)
写 `role="status"`,读屏不打断正在念的东西。

**用在哪**:一块面「读取 / 保存失败」的那一句(任务、定时、任务详情、智能体规则、连接器、扩展、网络、定时器、用量、翻译审阅、
工具调用、微信、内存、待办、改动面与改动文件)一律是 destructive 型:危险图标 + 标题(哪件事失败)+ 说明(后端原话)+ 动作里的重试;
没绑工作目录、浏览器下载这两条带子换成 default 型。浏览器叶的「没有宿主」「标签页已关」两态是整块区域没内容,换成上一节的 Empty。
**动作放哪**:vega 只给右上角留 72(放一颗 xs 钮或一枚徽),比这宽的动作照它例子里「说明里带链接」的写法,写成说明里的一个
行内链接 —— 网络页的「重新保存」、浏览器下载的「在文件管理器中显示」都是这样,右上角只留那颗关闭钮。今天的重试钮是 sm(Button
还没有 xs),「Retry」比 60 的余量宽一个像素,Button 补 xs 那一步把 Alert 里的钮一起换成 xs。

**不用在哪**:列表一行里的反馈(连接器一行底下那句)仍归那一行;表单里某一格填错(定时器的校验句)留给 Field 那一步。

**推翻的旧裁定**:文件面「没绑工作目录」那条带子 09-02 批 9d 判过「不迁 Card —— 它是一条带子不是一块面」(横排、定高 22、只有下边线、
warn 8% 晕底),改动面的出错行同一个配方。按「所有的都照 shadcn 做」,这两条换成 Alert:四边细框、圆角、离面边 8,
底色不再晕警告色(状态色只上图标与字)。文件面点「绑定…」之后那一行输入仍是旧带子的样子,等 Field 那一步一起换。

**样例台**(`?vega=alert`):vega 的五组例子逐段搬。今天还缺 vega 的两件,先用相近的顶上,补齐时换回:「With Actions」的 Undo 是
`Button size="xs"`(这里用 sm)、Badge 是 `variant="secondary"`(这里用 tone ok)—— 两件在 Button / Badge 那一步补;
「Inside Card」的 Card 是我们的属性式 Card,Card 的部件化在 Card / Field 那一步。

## 分隔线 Separator(10-30)

`src/ui/Separator.tsx`:横的一像素满宽、竖的一像素撑满高,`--line-1` 色。缺省只作装饰(`role="none"`);`decorative={false}`
时是 `role="separator"`,竖的那条报 `aria-orientation`,与 Radix 一致。**与 vega 不同的一处**:选择器全包在 `:where()` 里,
特异性是零 —— vega 靠 tailwind-merge 让消费方的类赢,这里靠零特异性,消费方写一个类就能改长短、外边距、颜色
(Dock 那条短竖线就是这样)。带左右外边距的横线要自己写 `width: auto`(满宽加外边距会撑出去,vega 也一样)。

**用在哪**:列表项之间(ItemSeparator 现在就是 Separator 加上下 8)、会话总览侧栏固定档与项目之间、检索结果与动作行之间
(那条在 listbox 里,不是装饰)、Dock 的分组线。**不用在哪**:菜单里的分隔线等菜单那一步(vega 的菜单分隔线是自己的一件);
正文里的 `<hr>`、面包屑的斜杠与「·」是文字,不是分隔线;会话里的折痕线会动,是另一件东西。

## 开关钮 Toggle 与 ToggleGroup(10-30)

`src/ui/Toggle.tsx`:一颗按下去就「开着」的钮,variant default / outline,size sm / md / lg(高 32 / 36 / 40,最小宽同高),
左右 10、图标起头那侧 8(sm 6)、字 14 中等、圆角 8、图标 16;开着与悬停同一层浅底(`--st-hover`),outline 一圈细框加一层
浅影。自持(`defaultPressed`)与受控(`pressed` + `onPressedChange`)两种用法。同 Separator,状态 / 变体 / 尺寸的选择器包在
`:where()` 里,消费方的类盖得过(样例台的 64 见方字重选择就靠这个)。

`src/ui/ToggleGroup.tsx`:ToggleGroup + ToggleGroupItem,`type="single"` 每项是 radio(`aria-checked`),再点开着的那项交回空值;
`type="multiple"` 每项报 `aria-pressed`。一组只占一个 Tab 位、方向键在项之间走(`ui/a11y/roving`)。组上的 variant / size
压过项自己的。间距 `spacing` 按 4 的倍数,**vega 的缺省是 2**(源码如此,所以它所有例子都是分开的几颗钮);`spacing={0}`
时贴成一条:项左右 8、只有两端圆角、outline 相邻处只留一道线、整组一层浅影。

**改了哪里**:
- IconButton 的 `pressed`(开着)从强调色晕底 + 强调色图标改成 vega Toggle 那层浅底 + 正文色 —— 推翻了 IconButton 文件头
  「强调色留给开着」那一句;用到它的是密码框的眼睛、输入框的用量钉、查看器的铅笔、音乐的喜欢。
- 浏览器起始页的四枚搜索引擎从圆丸换成单选的 ToggleGroup(outline、sm):方向键在四枚之间走,点已选中的那枚不再发请求。

**没改的**:查看器状态栏的 Vim 与几个开关是状态栏里的小字链接(第 ③ 类行内动作),不是 32 高的钮;输入框里问答卡的选项
是整条的选择卡,等 Field 那一步的 choice card;工作区色板是色块;检索面的过滤片(FilterChip)等检索 / 命令面板那一步一起看。
Segmented(22 处)长得就是 vega 的 TabsList(浅槽 + 抬起的选中段),留到 Tabs 那一档对数,不换成 ToggleGroup。

**样例台**(`?vega=separator`、`?vega=toggle`、`?vega=toggle-group`):vega 的例子逐段搬。Toggle 的「With Button Text / Icon」
两组里 Button 还没有 lg 与方形图标尺寸,那几行先用 md 与 IconButton,Button 那一步补齐。

## 下拉选择 Select 与原生下拉 NativeSelect(10-30)

`src/ui/Select.tsx` 仍是**数据表驱动**(09-01 库自审:选项是封闭集合就走 `options` 表,不收 children),把 vega 那几个部件
收成表上的字段:`options` 可以是一张平表,也可以是一组 `{ label, options }`(vega 的 SelectGroup + SelectLabel,组与组之间
自动一条 SelectSeparator);每项可带 `icon`、`description`(vega「Subscription Plan」那种两行项)、`disabled`;
Select 自己多了 `placeholder`、`invalid`、`size`(sm 32 / md 36,vega 没有 lg,删了),其余属性透到触发器上
(Field 摊来的 id / aria 关联因此直接生效)。

**数**:触发器左 10 右 8、上下 8、间距 6、箭头 16 浅色、占位字浅色,`invalid` 时红框并报 `aria-invalid`;宽度不再写死满宽
—— 单独放时按内容宽(vega 的 `w-fit`),放进竖排 Field 时被撑满(vega Field 的 `*:w-full`),各设置行自己的类照旧定宽。
面板:与触发器同宽、最窄 144,不留外边距;每组四周 4,组标签上下 6 左右 8、12 号浅色;分隔线上下 4;选项上下 6、左 8、
右让 32,勾 16 钉在右 8(vega 的 Select 勾在右,菜单的勾在左),禁用项半透明且点不动。勾跟正文同色。
「勾在右、上下 6」写在 `ui/Menu` 的 listbox 档上,所以检索面的过滤片菜单(同样是 listbox)也跟着变。

**与 vega 不同的地方**:
- 面板缺省贴在触发器下方(vega 的 popper 档);vega 缺省的 item-aligned(让选中项盖在触发器上)没有做。
- 面板宽度封顶 320(选项名是目录名这类数据,09-04 用户报过无限变宽),比触发器窄时才起作用。
- 触发器的底沿用 Input 的面(`--surface-2`),vega 是透明 —— 等 Input / Field 那一步一起对。
- 禁用时不换成 not-allowed 手势:壳规「禁用的钮不给可点的手势」(`ButtonBase` 的测试守着)压过 vega 的 `cursor-not-allowed`。
- 没有按字母跳到选项(Radix 的 typeahead)。

**改了哪里**:35 处 Select 全部自动换上新样子,API 只加不改;外观页「浅色 / 深色主题、强调色」三格从撑满一行变成按内容宽贴右
(标签不再被挤成两行),其余各页宽度由各自的类定,只差内边距、间距与箭头。

`src/ui/NativeSelect.tsx`:原生 `<select>` 套上同一副皮(左 10、右让 32、箭头 16 钉在右 10),NativeSelectOption / OptGroup
用系统画布色。今天业务里没有原生下拉,只在样例台 vega 的「Inline with Input & NativeSelect」里用到。

**样例台** `?vega=select`:vega 的十三个例子逐个搬(In Dialog 用我们的 Dialog;样例台不挂壳的焦点派发器,所以在样例台里 Esc
关不了面板,真机里是好的)。

## 可搜索的下拉 Combobox(10-30)

`src/ui/Combobox.tsx`:一只输入框 + 浮出的候选,打字就按名字过滤。与 Select 同一套数据表(`options` 平表或分组、每项可带
icon / description / disabled),另有 `emptyText`(没有匹配时那一句,库件不落字面文案)、`placeholder`、`invalid`、`disabled`、
`autoHighlight`。单选:`value: string`,`showClear` 时右侧一颗清除钮(那时不画箭头,同 vega),选中即收起、输入框回显名字,
点到外面时没选中的打字内容退回已选项。多选(`multiple`):`value: string[]`,已选的画成纸片(高 22、12 号中等、浅底,
`showRemove` 缺省有 ×),选中追加一片且面板不收,输入框空着按退格删最后一片。

**数**:输入组高 36、左 10 右 4;纸片框最矮 36、四周 6 / 10(有纸片时左右 6)、片间 6;面板离输入框 6(翻到上方时同样留 6),
单选时比输入框宽 28、多选时与纸片框同宽,列表四周 4、最高 252;空态那句上下 8、14 号浅色;选项与 Select 一样
(上下 6、左 8、右让 32、勾在右 8)。

**键盘与焦点(与 vega 的行为一致,接法按壳规)**:焦点始终在输入框里,键盘位走 `ui/a11y/list-selection`,用
`aria-activedescendant` 指给读屏;↓ / ↑ 打开并移动键盘位,↵ 选键盘位那一项,Esc 先收面板。键盘位的底是 `--st-sel`、
鼠标悬停是 `--st-hover`,两件事各自一产地(壳的「hover ≠ active」法)。Esc 要走响应链,所以 Combobox 在
`focus/scopes.ts` 登记了一格 `combobox` 作用域(region 档,不遮原生视图):面板开着时它认领 Esc,关着时交给外层 ——
否则在设置浮窗里按 Esc 会先把浮窗关掉。点选项、清除钮、纸片 × 都在按下时阻止抢焦点,焦点留在输入框;箭头钮经作用域的
`activate()` 送焦点,不直接 `.focus()`(壳规 I3)。

**与 vega 不同的地方**:没做「Combobox in Popup」(按钮弹出、搜索框在面板里)—— 那是命令面板一族,归 Command 那一步;
没做按值以外的自定义选项渲染(vega 的 itemToStringValue + 任意 children),两行项走 `description`。

**用在哪**:今天业务里还没有「输入框 + 候选」的地方需要它(几处调色板式的搜索 —— 工作区、待办切换、编程目录 —— 是 Command
那一步的事)。选项很多的下拉(按服务商列出全部型号那几格)是它的候选,换不换要看那一步的状态表,这一步不动。

**样例台** `?vega=combobox`:vega 的例子除 In Popup 外逐个搬。

## 菜单 Menu 照 vega 的 DropdownMenu(10-30)

`src/ui/Menu.tsx` 仍是复合 children(项里装什么由消费方定),行与组标签照 vega 补齐:
- `MenuItem` 多三格:`icon`(16 的图标在字前,间距 8)、`shortcut`(vega 的 DropdownMenuShortcut:贴右、12 号、加宽字距 0.1em、
  浅色)、`inset`(左边让出 32,和带图标的行对齐);`checked` 照旧,另加 `checkbox` —— 有它报 `menuitemcheckbox`
  (vega 的 CheckboxItem),没有仍是 `menuitemradio`。
- 勾一律在右:行右让 32、16 的勾钉在右 8,跟正文同色(vega 的勾选项与单选项都是这样;从前我们勾在左、强调色)。
- 行:上下 6、左右 8、行高 20(= 32 高)、圆角 6、14 号;组标签 `MenuSection`:上下 6 左右 8、12 号中等浅色(= 28 高,
  从前是 22 高的小号字加字距),可 `inset`;分隔线横跨面板的内边距(vega 的 `-mx-1`);面板最窄 128(从前 176);
  子菜单的箭头 16、贴右。
- **与 vega 不同**:危险项悬停仍是普通的浅底、只换字色 —— vega 的危险项悬停是 10% 红底,壳规第 1 轴「状态色永不换底」
  只给 Button 的 danger 档开了例外。

**改了哪里**:125 处菜单行全部自动换上新样子;文件右键菜单与工作区菜单里手排的键帽(`Kbd`)和右缘读数换成 `shortcut`
(纯文字,mac 上 ⌘I,别处 Ctrl+I —— `keymap/transitions` 新的 `comboText`);文件菜单「打开方式」子菜单那格右缘读数改成同一副
快捷键字样。工作区菜单的单选勾、检索面过滤片菜单的勾随之移到右边。

**样例台** `?vega=menu`:Basic、With Icons、With Shortcuts、With Submenu、With Checkboxes、With Radio Group、With Inset、
With Destructive Items 八个例子。

## 对话框 Dialog 与确认框 AlertDialog(10-30)

`src/ui/Dialog.tsx` 仍是属性式(`title` / `children` / `footer`),补上 vega 的两格:`description`(标题下一句浅色说明,经
`aria-describedby` 关联)与右上角的关闭钮(`showClose` 缺省开,vega 的 showCloseButton 也是缺省开)。数:宽 448(vega 的
max-w-md,从前 400)、内边距 24、块间距 24(从前 12)、圆角 14、标题 14 号中等行高 1(vega 的 DialogTitle 只写了字重,
字号跟面板的 text-sm 走 —— 从前是 17 号粗体)、说明 14 号浅色、正文颜色是正文色(从前是次一档灰)、遮罩加 4 的背景模糊。
关闭钮离外缘 16(我们的面板是 1 像素边框,vega 是不占位的 ring,所以往回收一像素)。

新增 `src/ui/AlertDialog.tsx`:要用户拍板的那一问(删除、不保存就关、确认一类)。`role="alertdialog"`,点遮罩**不关**
(只有按钮与 Esc),开出来焦点落在页脚第一颗钮(约定把「取消」放第一颗,同 Radix);标题 18 号中等、说明 14 号浅色
(`text-wrap: balance`)、标题与说明间 6;宽 512,`size="sm"` 时 320、整块居中、页脚两颗钮各占一半;可带 `media`
(64 见方的浅底格,里面 32 的图标,缺省档在标题左边跨两行、sm 档在标题上方)。页脚的钮由调用方给:取消用 outline、
确定用 primary(要删东西时 danger),都是 md(36 高,vega 对话框里的钮是 default 档)。

**改了哪里**:`useConfirm` 的宿主(会话删除、音乐退出登录等所有经它问的)、查看器「关闭前要不要保存」、浏览器设置「删档案」、
连接器「移除」四处确认换成 AlertDialog;查看器那颗「不保存」从就地染的红描边换成 Button 的 danger 档。其余八处 Dialog
(自定义服务商、凭证、编程目录、打开目录、导入外部会话等)自动换上新样子,外加右上角的关闭钮。

**没做**:vega 关闭时的淡出 + 缩小。很多消费方写的是 `{open && <Dialog open />}`,父级一卸载就没有「关着的那一拍」可播;
要做得先让 Dialog 自己持有退场那一拍,留到 Button / 动效那一步。

**样例台** `?vega=dialog`:Dialog 的 With Form、No Close Button,AlertDialog 的 Basic、Small、With Media、Small With Media、
Destructive。

## 按钮 Button、徽 Badge、开关 Switch、键帽 Kbd、提示 Tooltip(10-30)

**Button**:尺寸补齐 vega 的四档 —— `xs` 24(左右 8、12 号字、12 的图标)、`sm` 32(缺省,我们的缺省仍是 sm;vega 的
default 是 36 = 我们的 md)、`md` 36、`lg` 40;左右一律 10(从前 12),间距 sm / xs 4、md / lg 6;图标标了
`data-icon="inline-start | inline-end"` 时那一侧收到 6(md / lg 8);`iconOnly` 四档方形 24 / 32 / 36 / 40。outline 与 ghost
的字从次一档灰改成正文色(vega 是 foreground)。Alert 右上角的重试钮按 vega 例子换成 xs。

**IconButton 没动**:它的 18 / 22 / 28 / 44 四档是壳里行尾、标签、檐上的紧凑钮,vega 最小的图标钮是 24,照搬会把树行、
标签条整体撑开;需要 vega 尺寸的地方用 `Button iconOnly` 加上面四档。

**Badge**:原来那颗只有 Dock 瓦在用的计数丸改名 `CountBadge`(数字 / 未读),`Badge` 换成 vega 的标签徽:高 20、左右 8、
12 号中等、全圆角、可带 12 的图标;六个变体 default(强调色底)/ secondary(浅底)/ destructive / outline(细框)/ ghost /
link。**destructive 不上红底**:壳规第 1 轴状态色只上字,只给 Button 开过例外,所以它是浅底红字。检索结果行首的类别徽、
快速预览的模型 / agent 徽换成 `Badge variant="outline"`(从前是 10 号等宽字的方胶囊);`--search-chip-min` / `-h` 两格随之退役。

**Switch**:缺省 32×18.4、球 16、内缩 1(从前 36×20、内缩 2);新增 `size="sm"` 24×14、球 12。关着的底仍是 `--line-2`:
vega 用输入框边线色,我们暖纸底上的 `--line-1` 太浅,白球会看不见。

**Kbd**:去掉描边与等宽字,换成 vega 的浅底小块 —— 20 见方起、圆角 6、左右 4、12 号中等浅色、不接指针;新增 `KbdGroup`
(间距 4)。放进 Tooltip 时反色(提示色 20% 的底、提示色的字)。

**Tooltip**:上下 6、左右 12(从前 4 / 8)、圆角 8、12 号行高 16、内容一行排开间距 6,加 vega 的小三角(10 见方、圆角 2、
转 45°、压进面板 2);离锚点 5(从前 8,三角补上了那段空)。

**样例台** `?vega=basics`:变体 × 尺寸、图标起头 / 收尾、方形图标钮、Badge 变体、Switch 两档、Kbd、Tooltip。

## 卡片 Card 与表单项 Field(10-30)

**Card** 仍是属性式(`title` / `note` / `notePlacement` / `help` / `actions` / `titleAs` / `bordered`,40 处在用),骨架照 vega 的
Card / CardHeader / CardTitle / CardDescription / CardAction 改:
- `pad` 换成 `size`:缺省 `sm`(vega 的 sm 档,内边距与块间距 16,从前是 12 / 8)、`md`(vega 的缺省档,24;从前的 `pad="lg"`
  三处 —— 内存面三张卡、分区错误卡 —— 换成它)。
- 头部是网格:标题行(标题 + 「?」+ 行内读数)、下方说明(`notePlacement="below"`,从前在头部外面,现在是 CardDescription
  的位置)、右上角动作跨两行;头部内间距 4。
- 标题 sm 档 14 号、md 档 16 号,中等(从前 14 号粗体);说明 14 号浅色(从前 12 号次灰);圆角 14(从前 10);有边线时加一层浅影。

**Field** 的 md 档(缺省)照 vega 的 Field:标签、控件、说明、错误之间 12(从前 4);标签 14 号中等(从前 13 号常规);说明与
错误 14 号、说明浅色(从前 10 / 12 号)。sm 档是我们自己的紧凑档(vega 没有):间距 8、字 12 号。横排(`layout="inline"`)
的间距跟着同一格。输入框里前缀图标那段间距读的是另一格 `--field-gap`,不受这次影响。

vega 的 FieldSet / FieldLegend / FieldGroup / 选项卡式的 FieldLabel 今天业务里没有对应的地方需要(设置页一节一节是我们的
Section),这一步不立件;问答卡的选项条要换成选项卡式那一形时再做。

**样例台** `?vega=card`:Login、Default Size、Small Size。

## 折叠 Collapsible 与手风琴 Accordion(10-30)

**Collapsible = 我们已有的 `ui/Fold`**:vega 的 Collapsible 只是 Radix 原件的透传(没有一个像素的样子),`ui/Fold`
(Fold / FoldTrigger / FoldBody,09-09 立的折叠基座)做的是同一件事 —— 只管开合与读屏,样子归消费方。不另立一份,也不改名
(17 处在用:思考段、压缩折痕、上下文 chip、权限卡、翻译注……)。

新增 `src/ui/Accordion.tsx`:Accordion(`type="single" | "multiple"`,single 可 `collapsible`;受控 `value` / `onValueChange`
或自持 `defaultValue`)/ AccordionItem(`value`、`disabled`)/ AccordionTrigger / AccordionContent。数照 vega:项与项之间一条线、
最后一项没有;触发行上下 16、14 号中等、悬停下划线,右边 16 的箭头浅色、收着朝下开着朝上;正文 14 号、下面留 16,里面的链接
带下划线、段落间 16。读屏:触发钮包在 h3 里、报 `aria-expanded` 并指向正文,正文是 `role="region"`、名字来自触发钮。
收起的正文**不挂载**(同 Radix 的缺省),所以开合不做高度过渡(vega 的 accordion-down / up 关键帧没搬)。

**用在哪**:工具调用页「按扩展设置」那串可展开的行(从前是手写的左箭头 + 整行悬停底),换成多开的 Accordion;行尾的来源
读数换成 `Badge variant="outline"`。**不用在哪**:会话上下文抽屉的明细行是 28 高的数据行,vega 的手风琴行高 52,
放进去整块抽屉要高一倍;那一块更接近 Table / 树,留给 Table 那一步一起看。

**样例台** `?vega=accordion`:Basic、Multiple、With Borders、In Card、With Disabled。

## 表格 Table(10-30)

`src/ui/Table.tsx`:Table(外面一层可横向滚的容器 + 原生 `<table>`)/ TableHeader / TableBody / TableFooter / TableRow /
TableHead / TableCell / TableCaption,都是原生表格元素,读屏拿得到表、列头、行、单元格与表题。数照 vega:14 号行高 20;
表头 40 高、左右 8、中等字;单元格四周 8;行与行之间一条线,表体最后一行没有;行悬停与 `aria-expanded` 打开的行是半浅底、
`data-state="selected"` 是浅底;页脚上一条线、半浅底、中等字;表题在表下方、上留 16、浅色。

**用在哪**:用量页的「明细」(从前是 div 拼的 `role="table"` 网格)换成它,外框圆角照旧由用量页给,首末列各多 12 的内边距
对齐卡片里的字。**不用在哪**:型号目录是一行一个型号、带能力图标与建议钮的行,没有列头,不是表;通知是一条一条推来的动态,
内存面的进程是分组加小条形图的读数 —— 这三处留给各自的列表 / 读数件。会话上下文抽屉的明细也没换:它是可展开的两层数据,
做成表要先定「展开行」那一形,vega 的 Table 没有。

**样例台** `?vega=table`:Basic(带表题)、With Footer、With Badges(含一行选中)。

## 命令面板 Command 与导航列表(10-30)

新增 `src/ui/Command.tsx`:Command(根:四周 4、圆角 14、浮层面)/ CommandInput(32 高的浅底输入框,左边 16 的放大镜半透明,
圆角 10)/ CommandList(listbox,最高 288 自己滚)/ CommandGroup(四周 4,`heading` 是 12 号中等浅色的组标题,组的名字取自它)/
CommandItem(option,上下 6 左右 8、圆角 6、14 号、16 的图标)/ CommandEmpty(上下 24 居中)/ CommandSeparator(横跨根的内边距)/
CommandShortcut(贴右、12 号、加宽字距、浅色)。

**与 vega 不同**:vega 的 Command 是 cmdk —— 它自己过滤、自己管选中、鼠标经过就改选中。这里的 Command 只管结构与样子:过滤由
各面自己做(它们本来就各有各的数据源),键盘位由各面经 `ui/a11y/list-selection` 给到 `CommandItem` 的 `active`;鼠标经过只画
悬停底、不改键盘位(壳的「hover ≠ active」法:键盘位 `--st-sel`、悬停 `--st-hover`,两条产地)。

**用在哪**:工作区调色板(⌘⇧W 那块)与待办的列表切换换成它 —— 输入框、列表、组标题、行、空态、键位都换成 Command 的件,
工作区行尾的 `Kbd` 键帽换成 CommandShortcut 的纯文字(`comboText`)。面板自己的定位、遮罩、页脚、建议行的强调色照旧。

**不用在哪 / 没做的**:
- 编程目录对话框是「对话框里的一张可选列表」,不是搜索面板,没换。
- 检索面板有自己的分页、多选、预览三件,正本 `docs/search-panel-2026-09.md` 的十二条规矩管着,这一步不动它。
- vega 的 Sidebar 是一整套侧栏布局(收起 / 浮出 / 子菜单);我们的会话侧栏有用户三次截图画线裁定的对齐律(图标列中心对红灯中心),
  照搬会推翻那套裁定,所以没换。侧栏空态是一行字(侧栏窄,Empty 的 48 内边距放不下),也没换。
- 待办切换与工作区调色板的真机门(`gate:todo`、`gate:a11y`)是旧后端门,这个 worktree 没有旧 server 产物,没跑;单测全过。

**样例台** `?vega=command`:建议 / 设置两组、带图标与快捷键、一项禁用、可打字过滤、无匹配出空态。

## 分段切换 Segmented 照 vega 的 TabsList(10-30)

`src/ui/Segmented.tsx` 的文字段换成 vega TabsList 的样子:槽高 36、四周 3、圆角 10、浅底(`--st-hover`),只占内容那么宽;
选项之间不留缝,每项比槽矮 1(29)、左右 8、一圈透明细边、圆角 8、14 号中等字、不折行;没选中的字用次一档字色,悬停只把字
加深、不再铺底;选中的那项照旧是面板底 + 一层浅影。API 没变,17 个文件里的分段切换一起换了样子。

**与 vega 不同**:
- vega 的 TabsList 是标签页(`tablist`),切的是下面一整块内容;分段切换是在选一个值,读屏上它是一组单选(`radiogroup` /
  `radio`),所以它照旧是自己一件,不并进 Tabs,只借 TabsList 的样子。
- 禁用只有整组一起禁(09-02 Dock 放大批立的规矩),没有 vega 那种单项禁用;样例台的 Disabled 是整组变灰。
- vega 深色模式下选中项多一圈输入框边线、底是输入框色的三成;这里配色走主题 token,与前面几件一样不搬 `dark:` 那一组。
- 焦点环走全局载体,不画 vega 的 3px 环。
- vega 浅色下没选中的字是正文色的六成透明;放在我们的浅槽上对比度只有 3.65(`gate:next-models` 的 axe 量出来的),不到 AA 的
  4.5,所以用次一档字色 `--text-2`(vega 深色模式下用的也是这一档 muted-foreground)。
- vega 的选项是 `flex-1`,槽被拉宽时各项分掉多出来的宽;壳的挤压律要求会伸的件同时能截断,不伸的一律 `flex: none`。今天没有
  一处把分段切换拉宽(槽只占内容那么宽),所以选项是 `flex: none`,屏上一个像素不差。

**没动的**:图标段(侧栏顶上「聊天 / 编程」那一枚)。它坐在 40 高的顶栏里、旁边的标签格只有 26 高,照 vega 的 Icon Only
会变成 36 高、每格 34 宽;选中底从旧格滑到新格的那一下 vega 也没有。这两样等用户在样例台上看过再定,这一步只给它补了
「只占内容那么宽」。

**样例台** `?vega=segmented`:Basic、Disabled、Icon Only、Multiple 四段照 vega 的 tabs 例子搬;外面套一层竖排的容器,
与 vega 里 TabsList 外面那层 Tabs 根一样。
