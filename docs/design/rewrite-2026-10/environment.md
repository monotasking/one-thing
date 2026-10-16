# 环境、上下文更新、skills 与 MCP:信息怎么进请求、怎么更新(10-16)

状态:设计稿第二版,等用户拍。配套 `toolkit.md`(工具怎么执行)、`stages.md`(`environment` 相位)。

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

一条上下文更新 = **自模型上次看过以来,环境块里变了的那几行**。它不是一条消息,是**附在开启这一轮的那条用户消息上的一段文本**,正文之后、空一行、`<environment>` 包着,一行一个 `key: 文本`,删掉的 key 标 `(removed)`。没有变化就一个字都不追加。

为什么附在用户消息上而不是单独一条消息或 system:Anthropic 只有一个 system 参数、不接受历史里的第二条 system 消息,附在用户消息上是所有服务商都接受的唯一放法;放进 system 则每次变化让整个前缀缓存失效,而且模型只看到新状态、看不到「变了」。Claude Code 的 `<system-reminder>`、Codex 的 `<environment_context>` 都是这一种。

### 2.2 字节长什么样

第一条用户消息(全量快照):

```
帮我看看 issue 12 为什么还没修

<environment>
workdir: /Users/you/code/start-electron(macOS,zsh)
date: 2026-10-16
project: <AGENTS.md 全文,封顶 16KB>
skills: feature — 在新后端加一个功能时用…;review — 审一笔改动时用…
mcp: github — 已连接,14 个工具
</environment>
```

第二条(什么都没变):只有用户原文。

第三条(换了目录,github 掉线):

```
那这个目录呢

<environment>
workdir: /Users/you/code/other(macOS,zsh)
project: <other/AGENTS.md 全文>
skills: (removed)
mcp: github — 断开(连接被拒),工具已下线
</environment>
```

### 2.3 数据模型

- 块:`TurnBlock { key, text }`,环境对象的 `promptTurn` 是当前应有的全部块。
- 「模型已看过的」= 把这条分支上此前每条用户消息身上记的 `context/turn-update`(`set` / `removed`)按序折一遍得到的一张表。
- 差分 = 当前块对照已看过的表:文本不同的进 `set`,表里有而当前没有的进 `removed`。
- 记录:`context/turn-update { messageId, set, removed }`,挂在开启这一轮的用户消息上,一轮最多一条(多次请求共用)。
- 轮级块 `promptEphemeral`:也追加在这一轮,**不记账、不回放**,定义就是「不进历史」;它的信息在别处另有落点(附件本身是内容块、权限拒绝在工具结果里)。

### 2.4 回放:历史里的用户消息要带着当时的尾部

重建历史时,每条过去的用户消息都按它身上的 `context/turn-update` 用**同一个渲染函数**把尾部渲染回去,字节与当时发出的完全一致。这样:模型在第 N 轮的上下文里仍然有第 1 轮的快照和中间每次变化;差分「已看过」才真的成立;历史字节稳定,服务商的前缀缓存命中。今天没做这一步,是第一笔要修的洞。界面从折账的 `turnContext` 单独画这一段(折叠的「环境」行),不当用户原文显示。

### 2.5 怎么更新:谁在什么时候改环境

环境是一个纯函数:`环境 = f(输入)`,输入指纹变才重算。

| 输入 | 来源 | 变了怎么通知 |
| --- | --- | --- |
| 工作目录、模型等会话元数据 | 账本事实(`session/workdir-changed` 等) | 落账即重算 |
| 设置 | `settings.json`(S0-5) | 设置变即重算 |
| agent 定义 | 文件(T7) | 文件变即重算 |
| 扩展的贡献(skill 清单、MCP 状态、工具目录) | 各扩展自己的缓存 | 扩展调 `api.environment.invalidate()`,所有打开的会话重算 |

环境变换(`environment` 相位)是**同步纯读,50ms**:扩展在后台扫目录、连服务器、收通知,把结果放进自己的缓存,然后 `invalidate()`;变换只读缓存。重算后结果不同就发 `session.environment-changed`,界面和下一轮的尾部读的是同一个对象 —— 没有「预报」。

## 3. skills

**是什么**:一个目录,`SKILL.md`(frontmatter `name`、`description`,正文是指令),可带附件。

**从哪来(数据表)**:用户全局 `~/.agents/skills/`;项目 `<workdir>/.agents/skills/`、`<workdir>/skills/`;agent 定义点名的。同名近者为准(项目盖用户)。

**放哪**:
- 用户全局 skill 的清单 → **system 一段**(名字 + 一句,说明截到约 100 字符),它对该用户所有会话相同,只在装卸时变;agent 定义可以裁(写代码的 agent 只带开发类)。
- 项目 skill 的清单 → **环境块 `skills`**,换目录就变。
- agent 点名的 skill 正文 → system(T7)。
- 任何 skill 的正文与附件 → 模型调 `skill({ name, file? })` 工具取(只读、免问、脚印空;结果走 32KB 封顶)。为什么是工具:全局目录在工作目录之外 `read` 进不去;而且「用了哪个 skill」因此落账可查。

**`skills` 扩展做什么**:后台发现(工作目录变、`skills.refresh` 命令、以后加目录监听)→ 缓存 → `invalidate()`;`environment` 变换读缓存填 system 段与 `skills` 块;经 `api.tools.register` 登记 `skill` 工具;契约 `skills`:`list`、`refresh`。宿主不按描述自动匹配,模型看清单自己选。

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

## 5. 工具面与预算(先定形状,后做)

一台服务器几十条定义,每轮都进请求。顺序:环境裁面(agent / 设置说本会话带哪几台)→ 描述截断 → 延迟工具(环境块只列名字,模型调宿主级 `tools.load([...])` 取完整定义)。v1 不做,环境的 `tools` 一格给它留位置。

## 6. 核心要补的原语

| 原语 | 是什么 |
| --- | --- |
| 历史回放尾部 | `toModelMessages` 对每条用户消息按 `turnContext` 渲染尾部,与当时同一函数;**第一笔先修** |
| `<environment>` | 尾块标签与渲染;记录 `context/turn-update` 不改名 |
| `api.tools.register(tool)` | 扩展登记工具,停用自动注销 |
| 环境 `tools` 一格 + `toolkit.surface(ids)` | 本会话工具面由环境决定 |
| `api.environment.invalidate()` | 扩展通知贡献变了,所有打开的会话重算并发信号 |

## 7. 保证(写成测试)

1. 同一用户、同一 agent、同一工具面,两个不同目录的会话 system 哈希相等。
2. 第 N 轮的历史里,第 1 条用户消息带着当时的全量快照、中间每条带着当时的变化,字节与当时发出的相同。
3. 连续三轮没有输入变化,尾部为空;只改一个块,尾部只有那一个 key;删掉的 key 标 `(removed)`。
4. 轮级块只在那一轮出现,历史里没有。
5. 核心目录零提示词文本:两格初值为空,全由登记者填(进 `core:gate`)。
6. `invalidate()` 让所有打开的会话重算、各发一次信号。
7. skills:全局清单在 system、项目清单在环境块;项目盖用户;换目录后尾部只有 `skills` 与 `project`;`skill` 工具答得出正文与附件。
8. MCP(SDK 内存运输起假服务器):两条工具带前缀出现在面上;调一次转发到位;`list_changed` 后面与块都变;断开后块写断开、工具下线;调用问人;资源从不出现在面上。

## 8. 落地分笔

| 笔 | 内容 | 排期 |
| --- | --- | --- |
| 1 | 修回放洞;`<environment>` 渲染;保证 2、3、4 的测试 | 现在 |
| 2 | `api.environment.invalidate()`、环境 `tools` 一格、`api.tools.register`、保证 5、6 | S0-5 |
| 3 | 内容源:`workdir`(会话功能)、`date`、`project`(`AGENTS.md`,无则 `CLAUDE.md`,封顶 16KB)两只内置小扩展;保证 1 | S0-5 |
| 4 | `mcp` 扩展 | S3-1 |
| 5 | `skills` 扩展(全局进 system、项目进块、`skill` 工具) | S3-3 |
| 6 | 延迟工具、`@服务器` 加面、agent 点名 skill 进 system | 需要时 |
