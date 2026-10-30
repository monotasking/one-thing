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
