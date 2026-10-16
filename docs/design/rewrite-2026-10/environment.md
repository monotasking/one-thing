# 环境、上下文更新、skills 与 MCP:信息怎么进请求、怎么更新(10-16)

状态:设计稿第四版(10-16:独立消息;消息里不出现 environment 字样、只有 system;更新单位从轮改成请求;子目录 AGENTS.md 碰到才加载;MCP 名字常在定义按需;分段预算),等用户拍。配套 `toolkit.md`(工具怎么执行)、`stages.md`(`environment` 相位)。

## 0. 今天的实现到哪了

| 件 | 状态 |
| --- | --- |
| 环境对象 `SessionEnvironment`,两格 `promptSystem` / `promptTurn`,轮级 `promptEphemeral` | 有,**两格没人填**,模型拿到的 system 是空字符串 |
| 环境重算(输入指纹变才算)、信号 `session.environment-changed` | 有 |
| 差分:对照「模型已看过的块」只发变化,记 `context/turn-update` | 有 |
| 重建历史时把过去各轮的尾部按记录渲染回去 | **没有,这是一个洞**:第二轮起模型手里没有环境信息(见 §2.4) |
| 扩展登记工具(`api.tools.register`) | 没有 |
| 环境里「本会话工具面」一格 | 没有 |
| 扩展通知「我的贡献变了」(`invalidate`) | 没有 |
| skills 扩展、MCP 扩展 | 没有(排期 S3-3、S3-1) |

**不再有的概念**:变量、项目变量、易变性分档、别名路径、旧的 context update 通道规则;也不做「每个工具一段 system 指南」—— 工具怎么用写在它自己的 `description` 里。

## 1. 三条通道、一条规矩

模型每轮看到的东西只有三条通道:

| 通道 | 放什么 | 什么时候变 |
| --- | --- | --- |
| **system** | agent 定义的身份与规矩(T7);**用户全局 skill 清单**(名字 + 一句);agent 点名的 skill 正文;固定输出约定 | **只在人动手时变**:改 agent 定义、装卸 skill。同一用户同一 agent 的所有会话逐字相同 |
| **工具定义** | 每个工具的名字、`description`、参数 schema,原样;MCP 的每条远端工具也是一条独立工具 | 工具面变时(扩展登记 / 注销、服务器连上 / 掉线) |
| **环境块** | 自己会变的事实:随会话变的(工作目录、项目说明文件、项目 skill)与随时间变的(日期、MCP 服务器状态) | 输入变时;第一次全量,以后只发变化 |

规矩一句话:**system 放人改的,环境块放自己会变的,工具定义放能做的;块只随输入变,从不按轮重算。**

大的内容按需取:skill 正文经 `skill` 工具,MCP 资源经界面附件。

## 2. 上下文更新:是什么、长什么样、怎么更新

### 2.1 定义

一条上下文更新 = **自模型上次看过以来,环境块里变了的那几行**。它是一条**独立的 `system` 消息**,不混进用户的话,也不叫 environment —— 上线的词只有 system;`SessionEnvironment` 是后端内部那个算出来的对象的名字,不出现在请求里。它紧跟在**触发它的那条消息之后**:一轮开头跟在用户消息后,一轮中间(工具跑完环境变了)跟在工具结果后。没有变化就没有这条消息。

**线上角色由服务商协议类决定**:OpenAI 这一族接受历史里的 `system` 角色消息,就原样发 `system`(DeepSeek 跑真请求验证一次);Anthropic 只有一个顶层 system、消息必须 user / assistant 交替,就发成 `user` 角色、紧挨着前一条,它的 API 会把相邻同角色合成一个 turn。不管哪种角色,**正文字节完全一样**。

为什么不放顶层 system 参数:每次变化让整个前缀缓存失效,模型只看到新状态、看不到「变了」,而且 system 跨会话就不再相同。

### 2.2 字节长什么样

第一轮,两条消息:

```
[user]
帮我看看 issue 12 为什么还没修

[system]
<system-reminder>
workdir: /Users/you/code/start-electron(macOS,zsh)
date: 2026-10-16
project: <AGENTS.md 全文,封顶 16KB>
skills: feature — 在新后端加一个功能时用…;review — 审一笔改动时用…
mcp: github — 已连接,14 个工具:get_issue, list_issues, …(未加载,要用先 tools.load)
</system-reminder>
```

同一轮第 2 次请求(模型读了 `packages/backend-next/toolkit/x.ts`,那个目录有自己的 `AGENTS.md`):

```
[assistant]  (工具调用 read …)
[tool]       (read 的结果)
[system]
<system-reminder>
project:packages/backend-next: <那份 AGENTS.md 全文>
</system-reminder>
```

第二轮(什么都没变):只有用户消息。

第三轮(换了目录,github 掉线):

```
[user]
那这个目录呢

[system]
<system-reminder>
workdir: /Users/you/code/other(macOS,zsh)
project: <other/AGENTS.md 全文>
project:packages/backend-next: (removed)
skills: (removed)
mcp: github — 断开(连接被拒),工具已下线
</system-reminder>
```

### 2.3 数据模型

- 块:`TurnBlock { key, text }`,环境对象的 `promptTurn` 是当前应有的全部块。
- 「模型已看过的」= 把这条分支上此前所有 `context/update` 记录按序折一遍得到的表。
- 差分 = 当前块对照已看过的表:文本不同的进 `set`,表里有而当前没有的进 `removed`。
- 记录:`context/update { runId, requestIndex, set, removed }`,**每次请求前**算一次,有变化才记;一轮可以有多条(S0 未封板,把今天的 `context/turn-update { messageId }` 改成这个形状,金样跟着改)。折账给界面一个独立的「系统提示」行,挂在它跟着的那条消息下面。
- 轮级块 `promptEphemeral`:进本轮第一次请求的那条 system 消息,**不记账、不回放**,定义就是「不进历史」。

### 2.4 回放:历史里原位置重现

重建历史时,每条 `context/update` 都在它当时的位置(所在请求的最后一条消息之后)用**同一个渲染函数**生成那条 system 消息,字节与当时发出的完全一致。这样模型在第 N 轮的上下文里仍有第 1 轮的快照和中间每次变化;差分「已看过」才真的成立;历史字节稳定,前缀缓存命中。今天没做这一步,是第一笔要修的洞。

### 2.5 怎么更新:什么触发,动哪些 key

环境是纯函数 `环境 = f(输入)`,输入指纹变才重算;重算后只有变了的 key 进下一次请求。

| 触发 | 来源 | 会动的 key |
| --- | --- | --- |
| 换工作目录 | 账本 `session/workdir-changed` | `workdir`、`project`、全部 `project:<dir>`(清掉)、`skills` |
| 根目录说明文件改了 | project 扩展监听 / 轮开头重读 | `project` |
| 工具碰到了带 `AGENTS.md` 的子目录 | `toolCall/call` 记下的 `touches`(§3b) | 新增 `project:<dir>` |
| 装卸 skill | skills 扩展 `invalidate()` | system 的全局清单(下一轮 system 变)、环境块 `skills` |
| MCP 连上 / 掉线 / `list_changed` | mcp 扩展 `invalidate()` | `mcp` |
| `tools.load` | 账本 `tools/loaded` | 工具定义本身;`mcp` 那行的「未加载」字样 |
| 跨天 | date 扩展 | `date` |
| 设置、agent 定义 | 文件 | 视内容 |

环境变换(`environment` 相位)是**同步纯读,50ms**:扩展在后台扫目录、连服务器、收通知,把结果放进自己的缓存,然后 `invalidate()`;变换只读缓存。重算后结果不同就发 `session.environment-changed`,界面和下一次请求读的是同一个对象。

## 3. skills

**是什么**:一个目录,`SKILL.md`(frontmatter `name`、`description`,正文是指令),可带附件。

**从哪来(数据表)**:用户全局 `~/.agents/skills/`;项目 `<workdir>/.agents/skills/`、`<workdir>/skills/`;agent 定义点名的。同名近者为准(项目盖用户)。

**放哪**:
- 用户全局 skill 的清单 → **system 一段**(名字 + 一句,说明截到约 100 字符),它对该用户所有会话相同,只在装卸时变;agent 定义可以裁(写代码的 agent 只带开发类)。
- 项目 skill 的清单 → **环境块 `skills`**,换目录就变。
- agent 点名的 skill 正文 → system(T7)。
- 任何 skill 的正文与附件 → 模型调 `skill({ name, file? })` 工具取(只读、免问、脚印空;结果走 32KB 封顶)。为什么是工具:全局目录在工作目录之外 `read` 进不去;而且「用了哪个 skill」因此落账可查。

**`skills` 扩展做什么**:后台发现(工作目录变、`skills.refresh` 命令、以后加目录监听)→ 缓存 → `invalidate()`;`environment` 变换读缓存填 system 段与 `skills` 块;经 `api.tools.register` 登记 `skill` 工具;契约 `skills`:`list`、`refresh`。宿主不按描述自动匹配,模型看清单自己选。

## 3b. 项目说明文件:根目录常在,子目录碰到才加载

- 根目录 `<workdir>/AGENTS.md`(没有就 `CLAUDE.md`)→ 块 `project`,封顶 16KB,会话一开始就在。
- 子目录的 `AGENTS.md` / `CLAUDE.md` → **工具碰到那个子目录下的文件时才加载**,成为块 `project:<相对目录>`,一次加载、以后不重发(差分保证),换工作目录全部清掉。不预先扫全仓:几十份子目录说明全塞进去既贵又噪;这也是 Claude Code 对嵌套 `CLAUDE.md`、Codex 对 `AGENTS.md` 链的做法。
- 判据现成:准备段算出的脚印 `touches` 就是工具碰了哪些路径。把它记进 `toolCall/call`(界面顺带能画「这次动了哪些文件」);project 扩展观察这些路径,沿「工作目录 → 文件所在目录」的链查说明文件,有而未见过的进缓存、`invalidate()`;下一次请求的 system 消息里就有了。
- 同一目录两个文件都在就取 `AGENTS.md`;链上最多几份,各自封顶。

## 4. MCP

**标准形状**:宿主对每台服务器各开一个客户端(官方 `@modelcontextprotocol/sdk`,stdio 与 Streamable HTTP;协议层不手写)。服务器给工具、资源、提示词;可能反过来要宿主采样、询问人、报根目录;`tools/list_changed` 通知面变了。

**从哪来(数据表)**:设置 `mcp.servers` → 项目 `<workdir>/.mcp.json`(首次启用问人)→ 已知本机服务器表(检测到的列为「可启用」)。

**放哪**:
- 工具 → **工具定义**:连上就 `tools/list`,每一条经 `api.tools.register` 登记成一个 `McpTool` 实例,id `服务器__工具名`,`description` 与 schema 原样,`effects: ['mcp_call']`(不免问,一律问人),`touches` 一切,`run` 转发 `tools/call`。**模型看到的是一条条独立工具,不存在「一个 MCP 工具」。** `list_changed` → 登记 / 注销差集 → `invalidate()`。
- 服务器状态 → **环境块 `mcp`**:每台一行,`已连接,N 个工具` / `断开(原因)` / `可启用`。
- 资源与提示词 → **界面,不是工具**:契约 `mcp.resources` / `readResource` / `prompts` / `getPrompt`;用户 `@` 一个资源,内容作为附件进 `message/user`;选一个提示词,它返回的消息进对话。
- 采样 → `models.complete`,辅助请求落账,首次问人;询问人 → 权限桌一张卡;根目录 → 打开的会话的工作目录。

**连接是进程级的**:后端起来连所有开着的服务器,自己管重连;哪些服务器的工具进某个会话的工具面,由环境的 `tools` 一格决定(v1:全部连着的)。

**「用 xxx mcp」怎么落**:系统不猜,模型选。系统保证选得到:前缀 = 服务器名、环境块有状态、没配的能告诉用户怎么配。界面里 `@github` 是确定性的路:`turnSetup` 把那台的工具加进本轮工具面(后一步)。

## 5. 工具面三档:名字常在,定义按需

一台 MCP 服务器几十条定义,几台就上百条,全进请求会撑爆上下文。工具面分三档:

| 档 | 什么进请求 | 谁决定 |
| --- | --- | --- |
| **常驻** | 完整定义:内置工具,加 agent 定义或设置钉住的服务器 | agent 定义 / 设置 |
| **已连未加载** | 只有名字:环境块 `mcp` 每台一行 —— 服务器名、一句说明、工具名清单(超过 30 个只列前 30 加「等 N 个」) | 模型要用时调宿主级 `tools.load({ server })` 或 `tools.load({ names })`,定义进下一次请求 |
| **未连** | 一行「可启用」 | 人点头(权限卡)才连 |

**加载是会话事实**:`tools.load` 落一条 `tools/loaded { names }`,环境的 `tools` 一格从账本折出来,所以重启后同一会话的工具面不变,界面也知道。界面里 `@github` 走同一条路,不经模型。`tools.load` 是宿主级工具,对内置、MCP、将来的插件一视同仁,它管的是工具面不是 MCP。

名字的代价:一个名字约 5 token,一百个工具约 500 token,进环境块一次、以后只在变化时重发。

## 6. 核心要补的原语

| 原语 | 是什么 |
| --- | --- |
| 历史回放 | 每条 `context/update` 在原位置重现为一条 system 消息,与当时同一渲染函数;**第一笔先修** |
| `context/update { runId, requestIndex, set, removed }` | 更新单位从轮改成请求,一轮可多条;替换今天的 `context/turn-update { messageId }`(S0 未封板,金样跟着改) |
| `toolCall/call.touches` | 准备段算出的脚印记进账本,子目录说明文件与界面都读它 |
| `system` 消息角色 | 视图层的 `ModelMessage` 多一种角色,协议类各自映射(OpenAI 一族原样 `system`,Anthropic 紧挨的 `user`);正文只有 `<system-reminder>` 包着的 key 行,不出现 environment 字样 |
| `tools.load` 宿主级工具 + 记录 `tools/loaded` | 名字常在、定义按需;加载是会话事实 |
| 预算表 | `request/recipe` 带分段估算,`request/response` 带真实值校准(§9) |
| `api.tools.register(tool)` | 扩展登记工具,停用自动注销 |
| 环境 `tools` 一格 + `toolkit.surface(ids)` | 本会话工具面由环境决定 |
| `api.environment.invalidate()` | 扩展通知贡献变了,所有打开的会话重算并发信号 |

## 7. 保证(写成测试)

1. 同一用户、同一 agent、同一工具面,两个不同目录的会话 system 哈希相等。
2. 第 N 轮的历史里,每条 `context/update` 在原位置重现,正文字节与当时发出的相同;换服务商协议只换角色不换正文;一轮中间的更新跟在工具结果后。
3. 连续三轮没有输入变化,没有 system 消息;只改一个块,那条消息只有那一个 key;删掉的 key 标 `(removed)`;消息里不出现 environment 字样。
3b. 工具读了带 `AGENTS.md` 的子目录下的文件,同一轮的下一次请求里出现 `project:<dir>`,之后不重发;换目录后标 `(removed)`;不碰的子目录永不出现。
4. 轮级块只在那一轮出现,历史里没有。
5. 核心目录零提示词文本:两格初值为空,全由登记者填(进 `core:gate`)。
6. `invalidate()` 让所有打开的会话重算、各发一次信号。
7. skills:全局清单在 system、项目清单在环境块;项目盖用户;换目录后尾部只有 `skills` 与 `project`;`skill` 工具答得出正文与附件。
8. MCP(SDK 内存运输起假服务器):未钉住的服务器只在环境块里列名字;`tools.load` 后定义进面、落账、重启仍在;调一次转发到位;`list_changed` 后面与块都变;断开后块写断开、工具下线;调用问人;资源从不出现在面上。
9. 每次请求的 `request/recipe` 带分段预算,各段之和等于总估算;`request/response` 的真实值与估算的比写进校准;CLI `session budget` 答得出表。

## 9. 上下文预算:每次请求占了什么,分段记

每次请求都在账本里留一张表,界面画一条堆叠条,CLI `onething-next session budget` 直接答:

| 段 | 怎么分 | 来源怎么知道 |
| --- | --- | --- |
| system | 按段 id:agent 定义、全局 skill 清单、固定约定 | `SystemSegment.id` |
| environment | 这次请求里所有 environment 消息,按 key | `TurnBlock.key` |
| tools | 每条工具定义一行,再按来源汇总:内置 / `mcp:<服务器>` / `skills` | 登记时记下谁登记的(`origin`),工具自己不用管 |
| history | 用户消息、助手消息、工具结果,各自合计 | 消息角色 |
| 合计 | 估算总数;服务商报回的真实输入 token;缓存命中数 | `request/response` |

每段记字符数与估算 token;估算器用上一次「真实 / 估算」的比校准,所以分段数字可信、总数是真的。记录位置:`request/recipe.budget`(估算与分段)、`request/response.usage`(真实)。目的有两个:看得见谁在吃上下文(MCP 名字清单?项目文件?历史?),以及给工具面裁面、历史压缩一个按数字触发的依据。

## 8. 落地分笔

| 笔 | 内容 | 排期 |
| --- | --- | --- |
| 1 | 上下文更新改成独立 `system` 消息(协议类映射角色,`<system-reminder>` 正文);记录改 `context/update { runId, requestIndex }`,一轮可多条;`toolCall/call` 记 `touches`;修回放洞;保证 2、3、4 的测试 | 现在 |
| 2 | 预算表:`request/recipe.budget` 分段估算、`request/response` 校准、CLI `session budget`;保证 9 | 现在 |
| 3 | `api.environment.invalidate()`、环境 `tools` 一格 + `toolkit.surface(ids)`、`api.tools.register`、`tools.load` 与 `tools/loaded`;保证 5、6 | S0-5 |
| 4 | 内容源:`workdir`(会话功能)、`date`、`project`(根目录常在,子目录碰到才加载,§3b);保证 1、3b | S0-5 |
| 5 | `mcp` 扩展(三档、名字清单、询问人、采样、契约) | S3-1 |
| 6 | `skills` 扩展(全局进 system、项目进块、`skill` 工具) | S3-3 |
| 7 | `@服务器` 加面、agent 点名 skill 进 system | 需要时 |
