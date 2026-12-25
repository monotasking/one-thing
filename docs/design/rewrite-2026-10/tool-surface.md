# 工具怎么给模型:两种会话、工具集合、三档工具面、用法段

**12-24 起作废的部分**:§3 的「按需」那一档、§6 全节。`tools_load` 已删,MCP 改成在 `bash` 里用 `mcp-call` 叫,见 `task-model.md` §7。

状态:10-17 **已落地**(S1.5-a 六笔,排期 §2b 状态行);§2 的「工具集合」是用户 10-17 提议、当天点头的;§9 的拍点按本文写的倾向执行,实现时的出入已就地写进各节。按需加载(§6)10-18 随 S3-1 ⑤a 落地,实现出入写在 §6 末。起因是审 S1 时的三个追问:「现在的工具是怎么给模型的?返回一个数组吗?」「考虑把 tools 给 agent 的方式」「同时考虑两种模式,聊天和 coding」。拍定后它取代 `environment.md` §5(工具面三档)的说法;`environment.md` §4(MCP)里与本文冲突的以本文为准。附件怎么给模型在 `attachments.md`,那里的「引用路」依赖本文的 coding 会话。

**判据**(与 `request-composition.md` 同一套):形状一致(两种会话各自每轮长得一样);缓存(工具面一轮内不变、轮间只在环境变化时变);token 不堆积(定义不每轮全量重发);对模型诚实(模型知道有哪些能力,没有的不假装有,拿不到的不悄悄消失)。

## 0. 今天的实现

- 工具是 `Tool` 子类:`id`、`description`、`inputSchema`、`effects`、`touches`。核心三只 `read` / `write` / `bash`;扩展经 `api.tools.register` 登记,origin `ext:<id>`。
- 环境 `tools` 一格的缺省值 = 登记表全部 id;`agent` 扩展按定义文件的 `tools` 往下裁;`toolkit.surface(environment.tools)` 按 id 过滤,交给请求的 `tools` 字段(OpenAI 的 functions、Anthropic 的 tools),一只工具一条定义,就是一个数组。
- 每轮 `tools` 字节相同,是缓存前缀的一部分;三只内置共几百 token。
- 用法说明只有 `description` 一句。
- `SessionKind` 只有 `chat`;`workdir` 可空;没有工作目录时工具一律答「这个会话没有工作目录,工具不能跑」。CLI 的 `chat` 永远拿当前目录建会话。

撑不住的三处:**规模**(MCP 一台服务器几十只工具,三台就是两三万 token 每轮都在请求里,占的是窗口硬额度,缓存只省钱不省窗口);**挑选只能点名**(agent 要用一台 MCP 得抄三十个工具名,服务器加了工具它不知道);**用法说明没地方放**(`read` 的分页写在 description 里勉强够,复杂工具不够)。

## 1. 两种会话:chat 与 coding

| | chat | coding |
| --- | --- | --- |
| 工作目录 | 没有 | 必有,就是仓库根 |
| 缺省工具面 | 空;以后是网页、笔记、记忆这类集合 | `local` 集合:`read`、`write`、`bash`(以后 `edit`、`grep`) |
| 系统提示 | 助手人格、聊天规矩 | 编码规矩:先读再改、不猜、改动最小、跑测试 |
| 环境块 | `date` | `workdir`(路径、平台、shell)、`date`;以后 git 分支 |
| 项目说明 | 无 | `AGENTS.md` / `CLAUDE.md` 进系统提示 |
| 附件 | 全部内联(`attachments.md` §2) | 工作目录内的文本走引用路,其余内联 |
| 权限 | 基本没有要问的 | `write`、`bash` 要问 |
| 压缩、预算、缓存 | 一样 | 一样 |

怎么落:

- `SessionKind = 'chat' | 'coding'`,建会话时给,记在 `session/created`,**不可变**。要换形态就新开一个会话,没有「把聊天变成编码」的命令。
- 建会话的规矩:coding 必须带 `workdir`,chat 不许带(带了拒绝,具名错误)。chat 的 `workdir` 从头到尾是 null。
- `kind` 不给时按有没有 `workdir` 定(有 = coding,没有 = chat);给了就按上一条校验。两个错误码 `CODING_WITHOUT_WORKDIR` / `CHAT_WITH_WORKDIR`,校验在开账本之前,被拒的会话不留目录。
- CLI:`chat` 缺省建 chat 会话;`chat --coding` 或 `--workdir <dir>` 建 coding 会话,工作目录缺省当前目录。冒烟脚本带工具的那一段改成 coding 会话。
- 会话种类只管三件事:有没有工作目录、缺省 agent 是哪只、环境块出不出 `workdir`。**工具面不看种类**,看 §2 的挑选;核心里没有「这种会话给哪些工具」的判断。
- 第三种会话 `project`(项目主聊天)与挂在它下面的线程见 `project.md`;对本文的影响只有两处:`SessionKind` 多一个值,§5 的内置缺省定义多两只(`project`、`thread`)。

## 2. 工具集合:工具只说自己是什么,归谁用是配置

`read` 不该知道「编码会话」这种产品概念。工具只声明自己是什么(`description`、schema、`effects`、`tier`、`usage`);**归哪个集合、给谁用,是配置**。

**集合**:

```
ToolSet { id: string; members: readonly string[] }
```

- `members` 里混写工具 id 与集合 id,集合可以含集合;展开时去重,环不算错(走过的不再走)。(10-18 审查后把 `tools` / `sets` 两格合成一格:展开时两格处理完全一样,分开只是看起来存在。)
- 集合 id 与工具 id 在**同一个名字空间**里唯一:登记重名拒(含与工具同名),这样挑选列表里混写集合名与工具 id 不会歧义。
- **谁登记工具谁登记集合**:核心给自己的三只登记 `local`(本机文件与 shell);扩展经 `api.tools.registerSet`,停用自动注销;MCP 扩展每台服务器连上自动登记 `mcp:<服务器名>`,服务器加了工具集合自动长(S3-1)。
- 以后:用户在设置里自己凑集合(`tools.sets`)。这次不做,今天没有消费者。

**挑选**,只有两处:

- agent 定义的 `tools:` 一行,写集合名或工具 id,混写都行(`tools: local, mcp:github, web_search`)。
- 会话里 `tools_load`(§6),加载集合或工具,落账。

**工具面** = 挑中的东西展开、去重、**按 id 排序**(确定性顺序:进程重启、扩展激活顺序变了,字节不变)。挑了登记表里没有的(服务器没配、扩展没开):环境照算、面里没它、`agent.list` 的卡片标出来、日志一行;不静默也不报错。

**核心的缺省面**:没有任何 agent 变换时,环境 `tools` = 全部 `tier: resident` 的工具(今天的行为,测试世界靠它)。核心不认会话种类;按种类给不同的面是 `agent` 扩展里两只缺省定义的事(§5)。`api.tools.resolve(selection)` 把一份挑选展开成 `{ tools, unknown }`,agent 扩展用它,不自己翻登记表。

## 3. 三档

| 档 | 给模型什么 | 谁进这一档 | 什么时候变 |
| --- | --- | --- | --- |
| 常驻 | 完整定义,在 `tools` 字段里 | agent 挑中的集合与工具展开后的全部(含被挑中的 on-demand 工具,这就是「钉住」) | 轮开始时从环境快照取,整轮不变 |
| 按需 | 只有名字和一句话,在提供者自己写的环境块里一行;模型要用先调 `tools_load`,定义才进 `tools` | `tier: 'on-demand'` 且没被挑中的:MCP 服务器的工具、以后的 skill 工具 | 名字那行随服务器连上掉线变;加载是会话事实,落账 `tools/loaded`,从那以后一直在 |
| 不给 | 不出现 | 没被挑中的常驻工具;设置关掉的 | 跟 agent 定义与设置走 |

四条规矩:

1. **一轮内不变**。工具面从轮开始的环境快照取,一轮里多次请求字节相同。唯一例外是加载:`tools_load` 之后,从本轮下一次请求起多出加载的那些,其余一个字节不动(只增)。这是加载付一次的代价:两家的缓存都把 `tools` 算进前缀,变一次重算一次。
2. **轮间只在环境变化时变**。换 agent、改设置、加载了按需工具、一台 MCP 服务器的集合长了;变了接受一次缓存前缀重置,和系统提示变是一回事。不按调用频率排、不按「最近用过」挑。
3. **加载过的不卸载**。`tools/loaded` 是账本记录,折进环境输入;服务器掉线后已加载的工具留在面上,调用时答「服务器断开」,不悄悄消失。重启后同一会话的工具面照样在,界面也知道模型加载了什么。
4. **按需这一档不绑服务商**。Anthropic 有自家的工具搜索与延迟加载,OpenAI 没有对应物;我们的加载是账本记录,各家一样走。以后哪家的原生机制更省,在那家的协议类里作为优化接上,不改模型面。

数字:一百只 MCP 工具全给是两三万 token 每轮;按名字给约一千 token;加载几只再加几百到两千。常驻工具的用法段每只几十到几百 token,一次性进系统提示。

## 4. 用法段

- 每只工具的 `description` 必须自足,模型只看它就会用。这是底线。
- `Tool.usage?: string`:常驻工具可以额外交一段用法。核心把本会话常驻面上所有带 `usage` 的工具的用法合成系统提示的**一段**,segment id `tools`、order 0(在 agent 的 −100 之后、项目说明的 100 之前),正文 `<tool-usage>` 包着,每只工具一小节、以工具 id 开头。因为常驻面整轮不变,这一段也不变,不伤缓存;没被挑中的工具,它的用法也不在段里。
- `tier: 'on-demand'` 的工具**不许**带 `usage`:登记时就拒(否则每加载一次系统提示就变,前缀全废)。用法全写进 `description`。
- 三只内置工具各写一段:`read`(分页、行号、二进制与目录怎么答)、`write`(整文件覆盖、先读再写)、`bash`(工作目录、超时、后台、输出封顶 32KB 怎么续)。

## 5. 缺省 agent 按 kind 选

- `agent` 扩展内置四只缺省定义,写在扩展源码里(不是用户目录里的文件):`chat`(助手人格与聊天规矩,`tools:` 空,工具面为空)、`coding`(编码规矩:先读再改、不猜、改动最小、跑测试、带 `path` 没正文的附件用 `read` 读;`tools: local`)、`project`(指挥台,`tools: project, read`)与 `thread`(编码规矩 + 做完 `thread_done` / 做不下去 `thread_blocked`;`tools: local, thread`),后两只见 `project.md` §5。「编码规矩」这类提示词文本与「哪种会话给哪些工具」这类产品知识都住在扩展里,核心还是零提示词、零种类判断。
- 用户的定义文件 frontmatter 多一格 `kind: chat | coding`;不写 = 两种会话都能用;写了不认识的词进定义的 `problems`,带 problems 的定义不许激活(`AGENT_INVALID`)。`tools:` 一行按 §2 写集合名或工具 id;**不写 = 沿用这种会话内置那只的挑选**(chat 空面、coding `local`;10-17 实现时改的:原先写「不动核心缺省面」,会让没有工作目录的 chat 会话拿到三只跑不了的工具)。`agent.list` 把两只内置也列出来(卡片 `builtin: true`,带指令原文),界面才知道两格为 null 时生效的是哪只。
- 设置 `agent.active` 从一个名字改成按 agent 种类分格 `{ chat, coding, project, thread }`(每格 `string | null`,null = 用内置缺省那只;agent 的种类四个,线程是带父的 coding 会话、用 `thread` 那只,选格是纯函数 `agentKindOf({ kind, parentSessionId })`)。设置声明带版本与迁移(版本 1 的一个名字迁成两格相同,版本 2 的两格补 project / thread 为 null)。
- `agent.activate` 给的 agent 的 `kind` 不含要激活的那一格,拒(具名错误),不悄悄不生效。
- 环境变换:按 `environment.kind` 取那一格的 active,没有就取内置缺省;`tools` 一格 = `api.tools.resolve(定义的挑选).tools`;账本里会话自己定过的模型照旧优先于 agent。

## 6. 按需加载(12-24 已删):形状 10-17 定,S3-1 ⑤a 10-18 落地

- `Tool.tier: 'resident' | 'on-demand'`,缺省 `resident`。on-demand 的工具不在核心缺省面上;只有被 agent 挑中(钉住)或 `tools/loaded` 过的才进。
- 名字清单由提供工具的扩展写进**自己的环境块**(MCP 扩展每台服务器一行:`mcp: github: connected, 12 tools (set mcp:gh): issues_list, pr_create, …`,超过 30 个只列前 30 加 `and N more`),核心不生成清单。与 `environment.md` §4 一致。
- 核心工具 `tools_load { names }`:`names` 是集合名或工具 id;origin core、`tier` resident,**只在登记表里有 on-demand 工具时**才进面。校验名字存在 → 落账 `tools/loaded { names, by: 'model' | 'user' }` → 环境输入变 → 本轮下一次请求起 `tools` 多了它们(展开后与已有的合并、去重、排序)。界面里 `@github` 走同一条记录,`by: 'user'`。
- **实现(10-18,S3-1 ⑤a)**:id 是 `tools_load`,不是本节原写的 `tools.load` —— OpenAI 与 Anthropic 的函数名只收字母、数字、`_`、`-`,点号直接 400,而新后端发给服务商的工具名就是登记的 id、不做别名。进面的位置与原写法有出入:它不在 `residentIds()` 与 `local` 集合里,由环境计算在全部变换之后经 `Toolkit.onDemandSurface(loadedTools)` 并进 `tools` 一格(登记表里有按需工具时带上它,再加上加载过的名字展开出的按需工具),这样 agent 扩展整个换掉 `tools` 时它也在;一轮里加载了,同一轮下一次请求起生效(`session-run.ts` 每次请求重算这一格)。加载集合只带进其中的按需成员,常驻成员不跟进来,一轮内 system 与用法段逐字不变。`FoldedMeta.loadedTools` 可选;用户那条路(契约 `session.loadTools`)传常驻名字整条拒 `TOOL_NOT_ON_DEMAND`,不落空记录;工具里中途问人用 `ToolContext.askPermission(title, effects?)`,effects 不传就用工具自己的。
- **改(10-20,U39 ⑥,S3-2 IM 笔 B)**:上一条里「`tools_load` 由核心在全部变换之后并进 `tools`、agent 换掉面时它也在」作废。现在**工具面就是挑选**:`tools_load` 是一只要挑的工具,环境算完后核心只做一步 `Toolkit.withLoaded(挑选, 加载过的)` —— 挑选里有 `tools_load` 且登记表里有按需工具时保留它并把加载过的按需工具并进来,否则去掉它、什么都不并(加载记录照旧在账本里,只是不进面);按需工具的名字目录块(MCP 的 `mcp:` 块)也只在面上有 `tools_load` 时才挂(MCP 扩展清单 `stages.environment.after: [agent]`,读 agent 挑完的面;一台都没连上时块照样写「断开(原因)」)。内置 `coding` / `project` / `thread` 的挑选加上 `tools_load` 与 `deliver`(`send_file`),`chat` 照旧空;agent 种类多一格 `channel`(渠道会话),内置那只挑 `projects`(`project_send`)。用户的 agent 文件 `tools:` 不写 `tools_load` 就不能按需加载。核心缺省面(没有 agent 变换)仍是全部常驻工具,含 `tools_load`。
- 折账:`FoldedMeta.loadedTools: string[]`(记的是挑选,不是展开结果;展开在算环境时做,所以服务器后来加的工具也在),进环境输入。
- 10-17 写本节时契约与代码都没动(免得先立一堆没人消费的类型);10-18 随 S3-1 ⑤a 落地:记录 `tools/loaded { names, by: model | user }`、契约 `session.loadTools`、核心工具 `tools_load`、`Toolkit.tierOf / onDemandSurface`、`ToolContext.loadTools / askPermission`,测试 `session-tools-load.test.ts` 八条。

## 7. 不变量(每条一个会红的测试)

1. chat 会话(缺省 agent)的请求不带 `tools`;coding 会话的面 = `local` 集合展开、按 id 排序。
2. 建会话:coding 不带 `workdir` 拒、chat 带 `workdir` 拒,都是具名错误;没有改 kind 的命令。
3. 一轮多次请求 `tools` 字节相同(假服务商记录逐字节比)。
4. 换 agent 后下一轮面变、正在跑的这一轮不变。
5. 集合:登记重名拒(与工具同名也拒);集合含集合展开去重、有环不炸;挑了不存在的,面里没它、`resolve` 的 `unknown` 里有它。
6. 用法段:常驻面上带 `usage` 的都在段里、没被挑中的不在;on-demand 带 `usage` 登记即拒。
7. 两只缺省 agent:coding 会话系统提示含编码段、面是 `local`;chat 会话含聊天段、面为空;`agent.active` 那一格有值就换成用户的;kind 不匹配 `activate` 拒。
8. 设置迁移:旧 `active: 'x'` 读出来是 `{ chat: 'x', coding: 'x' }`。
9. `encode-v1` 金样加一例 coding 请求(`tools` 字段 + 用法段),两家各一份。

## 8. 改动清单与分笔

每笔单独审、单独提交;顺序按依赖。

| 笔 | 改什么 | 动哪里 |
| --- | --- | --- |
| 1 kind 进契约 | `SessionKind` 两值;`session.create` 收 `kind`、按 §1 校验;CLI `chat --coding`;冒烟带工具那段用 coding 会话 | `contract/session-records.ts`、`contract/session.ts`、`session/session-sessions.ts`、`apps/cli-next/src/cli-next-chat.ts`、`scripts/next-gate/chat-smoke.mjs`,夹具 `ledger-v1` 里已有 `kind: 'chat'` 不用改 |
| 2 工具集合 | `ToolSet`;`Toolkit.registerSet` / `resolve`(纯展开:去重、环、unknown、排序);核心登记 `local`;`api.tools.registerSet` / `resolve`;`Tool.tier` 一格(缺省 resident,这笔只用来算核心缺省面);空面不发 `tools` | `toolkit/toolkit-tool.ts`、`toolkit/toolkit-runner.ts`(或新 `toolkit-set.ts`)、`toolkit/toolkit.ts`、`extension/extension-api.ts`、两只协议类(空数组不带字段)、金样 |
| 3 用法段 | `Tool.usage`;`compose()` 从常驻面合成 segment `tools`;三只内置各一段;on-demand 带 usage 登记即拒 | `toolkit/toolkit-tool.ts`、`toolkit/tools/*`、`session/session-model-view.ts`、金样 |
| 4 两只缺省 agent | 内置 chat / coding 定义;frontmatter `kind`;`tools:` 行经 `api.tools.resolve` 展开(取代今天的过滤);设置 `active` 两格 + 迁移;`activate` 校验;卡片带 `kind` 与 `unknown` | `extensions/agent/*`、契约 `agent.ts` |

不在这次范围:按需加载的实现(§6,S3-1)、用户自定义集合的设置(§2)、`edit` / `grep` 工具、集合以外的可见性条件(按目录、按文件类型)。

## 9. 待拍的点

1. 模式是会话种类,建时定,不可变(§1)。
2. chat 会话不许带 `workdir`,coding 必须带(§1)。候选:chat 也允许带,工具照旧不给。我倾向不许:少一种「有目录但没工具」的中间态。
3. **已拍(10-17)**:工具面按集合配置 —— 谁登记工具谁登记集合,挑选只在 agent 定义与 `tools_load` 两处,核心缺省面不认会话种类(§2)。
4. 三档与四条规矩(§3);加载是一轮内工具面唯一的变化,前缀重算一次。
5. 常驻工具可带用法段进系统提示、按需工具不许(§4)。
6. agent 扩展内置两只缺省定义按 kind 选;`agent.active` 按 kind 两格(§5)。候选:仍一格,kind 不匹配时退回内置缺省。我倾向两格:用户可以同时有自己的聊天 agent 与编码 agent。
7. 按需加载这次只定形状,S3-1 实现(§6)。

## 推理链(按 `design-reasoning-chain` 十环)

| 环 | 问与答 |
| --- | --- |
| 一 | 今天:登记表全部 id → agent 裁 → `surface` 过滤 → 请求 `tools` 数组,每轮同样字节;没有工作目录时工具答「不能跑」 |
| 二 | 大头不是三只内置(几百 token,缓存命中),是将来 MCP 的几万 token 定义,占窗口硬额度;其次是没有用法说明导致的错用重试 |
| 三 | 缓存的精确约束:`tools` 在前缀最前,变一次全部重算 → 面要么整轮不变,要么只增一次 |
| 四 | 工具按「常不常用」分三档;「给谁用」不写在工具上,写成集合由配置挑;再细(按目录、按文件类型挑工具)省不出可见 token,停 |
| 五 | 轮开始定面(快照);加载是请求前同步落账的事实;用法段随面定,随面不变 |
| 六 | 工具自述 `tier` / `usage`,集合由登记者登记、由 agent 挑,核心只展开与排序;提示词文本与「哪种会话给什么」都住在扩展里,核心零提示词、零种类判断 |
| 七 | 九条不变量各一测试 |
| 八 | `tools/loaded` 落账界面就知道模型加载了什么;`agent.list` 卡片带 kind 与挑了却不存在的名字 |
| 九 | 否决「工具自己声明给哪种会话」(工具不该认产品概念;用户 10-17 提议改成集合)、「按最近使用动态排工具」(每轮重算前缀,省不出 token 还丢缓存)、「chat 也带工作目录」(多一种中间态,今天没有消费者) |
| 十 | 「返回一个数组吗?」→ 一;「tools 给 agent 的方式」→ 四;「两种模式」→ 一与六(模式是种类,不靠 agent 模拟);「根据 set 来设置」→ 六(归属是配置不是自述) |
