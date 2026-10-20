# 环境、上下文更新、skills 与 MCP:信息怎么进请求、怎么更新(10-16)

状态:10-16 用户拍定进 S0-5(执行顺序在 `schedule.md`);① 独立 system 消息(10-17 两改,最终版见 `request-composition.md`:每轮一条小块放用户消息前、发过的留历史、`run/start` 记快照;项目说明进系统提示)、②a 内容源(`workspace`、`project-instructions` 两只内置扩展)与 `api.environment.invalidate()` 已落地;②b 预算、③ 其余原语(`tools` 格、`api.tools.register`)已落地;`tools_load` 三档等 S3-1。配套 `toolkit.md`(工具怎么执行)、`stages.md`(`environment` 相位)。

## 0. 今天的实现到哪了

| 件 | 状态 |
| --- | --- |
| 环境对象 `SessionEnvironment`,两格 `promptSystem` / `promptTurn`,轮级 `promptEphemeral` | 有,**两格没人填**,模型拿到的 system 是空字符串 |
| 环境重算(输入指纹变才算)、信号 `session.environment-changed` | 有 |
| 差分:对照「模型已看过的块」只发变化,记 `context/update`;更新是独立 `system` 消息 | 有(10-16 ①) |
| 重建历史时把过去各轮的更新按记录渲染回去 | 有(10-16 ①) |
| 扩展登记工具(`api.tools.register`) | 没有 |
| 环境里「本会话工具面」一格 | 没有 |
| 扩展通知「我的贡献变了」(`api.environment.invalidate()`) | 有(10-16 ②a):`Sessions` 把贡献版本号并进环境输入,所有打开的会话重算并各发一次信号 |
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

## 2. 环境块:是什么、长什么样、怎么更新

正本是 `request-composition.md` §1–§3(10-17 拍定),这里只留结论。

### 2.1 定义

环境块 = 一轮开始时环境里的轮级块(`promptTurn`)加本轮一次性块(`promptEphemeral`),渲染成**一条独立的 `system` 消息**,放在**那一轮用户消息之前**。只放小而一轮一变的东西(`workdir`、`date`、一次性块),几十 token;项目说明这类大而稳的内容在**系统提示**里(§3b),不在环境块。

**发过的留在历史里**:每一轮的块原样留在它那一轮的位置,永不改写、不删除(压缩切掉整段除外)。这是缓存的要求:历史只追加,前缀逐字稳定。一轮里的多次请求块的位置与字节不变。不差分、不算「模型看过什么」、不回放 —— 块就在列表里。

**快照记录**:`run/start.environment.blocks` 记轮开始时算出来的全部块。折账把它挂在那轮的助手消息上(`environmentBlocks`),视图在那轮用户消息前插块就读它;轨迹面板「模型这轮看到了什么环境」也读它。

**线上角色由服务商协议类决定**:OpenAI 这一族原样发 `system`;Anthropic 并进紧挨的那条 user 消息作为第一个文本块。正文字节相同。

10-16 的差分 + 回放、10-17 上午的「现挂全量不留旧的」都被这版取代,来历见 `request-composition.md` 末尾的推理链。

### 2.2 字节长什么样

```
[system]   系统提示(agent 规矩、全局 skill 清单、<project-instructions> 项目说明 </project-instructions>)
[system]   <system-reminder>
           workdir: /Users/you/code/start-electron(macOS,zsh)
           date: 2026-10-17
           </system-reminder>
[user]     第 1 轮的话
[assistant]
[system]   <system-reminder> … 第 2 轮开始时的 workdir / date … </system-reminder>
[user]     第 2 轮的话
```

### 2.3 数据模型

- 块:`TurnBlock { key, text }`;大文本是 blob 引用时渲染成 `[blob <hash>]`。
- 记录:`run/start.environment.blocks`(整块快照,不是差分)。
- 预算表的 `environment` 段按块记字符与估算 token。

### 2.4 压缩与环境块

压缩按落点切掉一段历史,那段里的环境块随之切掉;落点之后每轮的块原样在。摘要里不需要环境信息。

### 2.5 怎么更新:什么触发,动哪些 key

环境是纯函数 `环境 = f(输入)`,输入指纹变才重算;重算后下一次请求挂的就是新的全量块。

| 触发 | 来源 | 会动的 key |
| --- | --- | --- |
| 换工作目录 | 账本 `session/workdir-changed` | 环境块 `workdir`、`skills`;系统提示的 `project` 段 |
| 根目录说明文件改了 | project 扩展监听 | 系统提示的 `project` 段(缓存前缀重置一次) |
| 装卸 skill | skills 扩展 `invalidate()` | system 的全局清单(下一轮 system 变)、环境块 `skills` |
| MCP 连上 / 掉线 / `list_changed` | mcp 扩展 `invalidate()` | `mcp` |
| `tools_load` | 账本 `tools/loaded` | 工具定义本身;`mcp` 那行的「未加载」字样 |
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
- 任何 skill 的正文与附件 → 模型用 `read` 读、脚本用 `bash` 跑(10-20 U41 改,原设计的 `skill` 工具不做):清单每行带 skill 目录的绝对路径,清单头写「skill 里的相对路径都相对它自己的目录」。当初做工具的两个理由在新权限表下都没了 —— 全局目录 `read` 读得到;`read` 落账带真实路径,用了哪个 skill 查得到。首次信任、禁读区与卡见 `permission.md` §6。

**`skills` 扩展做什么**:后台发现(工作目录变、`skills.refresh` 命令、以后加目录监听)→ 缓存 → `invalidate()`;`environment` 变换读缓存填 system 段与 `skills` 块;记信任(`permission.md` §6);契约 `skills`:`list`、`refresh`。不登记工具。宿主不按描述自动匹配,模型看清单自己选。

## 3b. 项目说明文件:根目录常在;子目录的暂不做

- 根目录 `<workdir>/AGENTS.md`(没有就 `CLAUDE.md`)→ **系统提示的 `project` 段**(`<project-instructions>` 包着全文),封顶 16KB,会话一开始就在;文件改了段就变。10-17 从环境块挪到系统提示:它大而稳,放每轮的块里会让缓存每轮丢一段(`request-composition.md` §2)。
- 子目录的说明文件**暂不做**(用户 10-16:它把环境和工具调用耦合起来,今天没有真实需要)。将来要做的形状记在这里备查:工具碰到子目录下的文件时才加载成 `project:<相对目录>`,判据是准备段算出的脚印 `touches`(那时再记进 `toolCall/call`),这也会是第一个轮中更新的生产者。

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
| **已连未加载** | 只有名字:环境块 `mcp` 每台一行 —— 服务器名、一句说明、工具名清单(超过 30 个只列前 30 加「等 N 个」) | 模型要用时调核心工具 `tools_load({ names })`(names 写集合名 `mcp:<服务器 id>` 或工具 id),定义进下一次请求 |
| **未连** | 一行「可启用」 | 人点头(权限卡)才连 |

**加载是会话事实**:`tools_load` 落一条 `tools/loaded { names }`,环境的 `tools` 一格从账本折出来,所以重启后同一会话的工具面不变,界面也知道。界面里 `@github` 走同一条路,不经模型。`tools_load` 是宿主级工具,对内置、MCP、将来的插件一视同仁,它管的是工具面不是 MCP。

名字的代价:一个名字约 5 token,一百个工具约 500 token,进环境块一次、以后只在变化时重发。

## 6. 核心要补的原语

| 原语 | 是什么 |
| --- | --- |
| 历史回放 | 每条 `context/update` 在原位置重现为一条 system 消息,与当时同一渲染函数;**第一笔先修** |
| `context/update { runId, requestIndex, set, removed }` | 替换今天的 `context/turn-update { messageId }`(S0 未封板,金样跟着改);今天只在轮开头产生 |
| `system` 消息角色 | 视图层的 `ModelMessage` 多一种角色,协议类各自映射(OpenAI 一族原样 `system`,Anthropic 紧挨的 `user`);正文只有 `<system-reminder>` 包着的 key 行,不出现 environment 字样 |
| `tools_load` 宿主级工具 + 记录 `tools/loaded` | 名字常在、定义按需;加载是会话事实 |
| 预算表 | `request/recipe` 带分段估算,`request/response` 带真实值校准(§9) |
| `api.tools.register(tool)` | 扩展登记工具,停用自动注销 |
| 环境 `tools` 一格 + `toolkit.surface(ids)` | 本会话工具面由环境决定 |
| `api.environment.invalidate()` | 扩展通知贡献变了,所有打开的会话重算并发信号(已有) |
| `api.files.readText / watch`、`api.clock` | 扩展读用户文件、监听文件变化、看时钟都经 api,不碰 `node:fs`(`extension:gate` 照旧禁);`project-instructions` 与将来的 skills 扩展都靠它(10-16 ②a 加,设计稿里原先没有) |

## 7. 保证(写成测试)

1. 同一用户、同一 agent、同一工具面,两个不同目录的会话 system 哈希相等。
2. 第 N 轮的历史里,每条 `context/update` 在原位置(那轮用户消息之后)重现,正文字节与当时发出的相同;换服务商协议只换角色不换正文。
3. 连续三轮没有输入变化,没有 system 消息;只改一个块,那条消息只有那一个 key;删掉的 key 标 `(removed)`;消息里不出现 environment 字样。
4. 轮级块只在那一轮出现,历史里没有。
5. 核心目录零提示词文本:两格初值为空,全由登记者填(进 `core:gate`)。
6. `invalidate()` 让所有打开的会话重算、各发一次信号。
7. skills:全局清单在 system、项目清单在环境块;项目盖用户;换目录后尾部只有 `skills` 与 `project`;`skill` 工具答得出正文与附件。
8. MCP(SDK 内存运输起假服务器):未钉住的服务器只在环境块里列名字;`tools_load` 后定义进面、落账、重启仍在;调一次转发到位;`list_changed` 后面与块都变;断开后块写断开、工具下线;调用问人;资源从不出现在面上。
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

**token 怎么数是服务商的能力**(10-16 用户拍定:「至少要有这个口子,并且这个能力应该是 provider 提供的」)。`Provider.tokenizer(modelId)` 交一只 `Tokenizer { method, count(text) }` 或 `null`;预算表每段的 `tokens` 用它数,表上记 `method` 是哪种计法,这样界面能说清这个数字是数出来的还是估的。没交的回落 `chars/4`。校准(上一次真实输入 / 这次的原始计数,夹在 0.2–5 之间)两种计法都套:真分词器也数不到消息框架与工具定义序列化那几十个 token。各家能往口子里塞什么(10-16 查过):

| 服务商 | 官方给的办法 | 今天 |
| --- | --- | --- |
| DeepSeek | 文档公布比例:1 个汉字 ≈ 0.6 token、1 个英文字符 ≈ 0.3 token;另给离线分词器包 `deepseek_tokenizer.zip`(HF `tokenizer.json`,Python 示例用 transformers 加载),并说真实数以返回的 `usage` 为准 | `deepseek-char-ratio` 按比例数;要精确可装纯 JS 的 `@huggingface/tokenizers` 加载那份 `tokenizer.json` |
| OpenAI 系(Codex 也是) | 没有计数接口;本地 `tiktoken`,GPT-4o / 4.1 / 5 / o 系用 `o200k_base`;cookbook 的聊天计数公式(每条消息 +3)自称是估算,工具定义的计法没公开 | 还没接;接法是 `gpt-tokenizer`(纯 JS、零依赖、带 `encodeChat`,4.0.3) |
| Anthropic | `POST /v1/messages/count_tokens`(SDK `client.messages.countTokens`),收 system / messages / tools,整请求一个数,免费、按 RPM 限;文档自称是估算、可能差一点;Claude 3 以后没有官方本地分词器 | 还没接;它是整请求计数,不是分段 —— 放进口子时按段数只能用它多次请求,或者只拿它做校准 |
| Gemini | `models/{model}:countTokens`,免费、3000 RPM,同样是整请求一个数 | 同上 |

所以口子的形状是「数一段文本」而不是「数整个请求」:分段表要的就是每段一个数;整请求的精确值我们每次请求后都从 `usage` 拿到了,校准就是它。

## 8. 落地分笔

| 笔 | 内容 | 排期 |
| --- | --- | --- |
| 1 | 环境块是独立 `system` 消息(协议类映射角色,`<system-reminder>` 正文);10-17 起每次请求现挂当前全量、放在本轮用户消息之前,不差分、不回放、不记账(U26) | 已做(10-16 / 10-17) |
| 2 | 预算表:`request/recipe.budget` 分段估算、`request/response` 校准、CLI `session budget`;保证 9;计数走 `Provider.tokenizer` | 已做(10-16) |
| 3 | `api.environment.invalidate()`、环境 `tools` 一格 + `toolkit.surface(ids)`、`api.tools.register`;保证 5、6 | 已做(10-16 / 10-17);`tools_load` 与 `tools/loaded` 等 MCP(S3-1)有了成百的工具再做 |
| 4 | 内容源:`workdir`(会话功能)、`date`、`project`(根目录,§3b);保证 1 | S0-5 |
| 5 | `mcp` 扩展(三档、名字清单、询问人、采样、契约) | S3-1 |
| 6 | `skills` 扩展(全局进 system、项目进块、`skill` 工具) | S3-3 |
| 7 | `@服务器` 加面、agent 点名 skill 进 system、子目录说明文件碰到才加载(轮中更新) | 需要时 |
