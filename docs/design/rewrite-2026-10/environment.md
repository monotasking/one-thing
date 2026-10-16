# 环境、提示词与外来能力(skills / MCP)的架构(10-16)

状态:设计稿,等用户拍。拍了按 §9 分笔落地。配套:`toolkit.md`(工具调用怎么执行)、`stages.md`(`environment` 相位)。

## 1. 一句话

模型每一轮看到的东西只有三条通道:**system**(同一 agent 下所有会话逐字相同)、**工具定义**(工具自己的名字、说明、参数 schema,原样)、**环境块**(这个会话此刻的事实,带 key,第一次全量、以后只发变化)。大的内容**按需取**。skills 与 MCP 都是「从外面发现、会变、agent 能用的能力」,各由一只扩展拥有,只经这三条通道进请求,核心零 skill / MCP 字样。

**不再有的概念**:变量、项目变量、易变性分档、别名路径、`context update` 的那套通道规则;也不做「每个工具一段 system 指南」—— 工具怎么用写在它自己的 `description` 里,那本来就是模型读的地方。

## 2. 模型每一轮看到什么

一个会话,工作目录里有 `AGENTS.md`,装了 `feature` / `review` 两只 skill,设置里开着 `github` 一台 MCP 服务器。

**第 1 轮**

```
system:
  <agent 定义的身份与规矩,T7;今天为空>

tools:
  read / write / bash(内置,说明原样)
  github__get_issue / github__list_issues / …(MCP,名字带服务器前缀,说明与 schema 原样)
  skill(取某个 skill 的正文或附带文件)

user:
  帮我看看 issue 12 为什么还没修

  <environment>
  workdir: /Users/you/code/start-electron(macOS,zsh)
  date: 2026-10-16
  project: <AGENTS.md 全文,封顶 16KB>
  skills: feature — 在新后端加一个功能时用…;review — 审一笔新后端的改动时用…
  mcp: github — 已连接,14 个工具
  </environment>
```

**第 2 轮**(什么都没变):尾部为空。

**第 3 轮**(换了工作目录;github 掉线):

```
  <environment>
  workdir: /Users/you/code/other(macOS,zsh)
  project: <other/AGENTS.md 全文>
  skills: (none)
  mcp: github — 断开(连接被拒),工具已下线
  </environment>
```

一轮只属于这一轮的事(附了一张图、上一轮某张卡被拒)走 `promptEphemeral`,发一次不记。

## 3. 两层、一条规矩

| 层 | 放什么 | 变化节奏 | 谁填 |
| --- | --- | --- | --- |
| system | agent 身份与规矩;固定的输出约定 | 同一 agent 定义下所有会话逐字相同 | agent 定义(T7) |
| 环境块 | `workdir`、`date`、`project`、`skills`、`mcp`、扩展自己的块 | **只随输入变**,第一次全量、以后只发变化 | 会话功能填 `workdir`;其余各归其扩展 |
| 一轮一次 | 附件、上一轮的拒绝 | 发一次,不进「已看过」 | 谁产生谁填 |

规矩:**块只随输入变,从不按轮重算。** 它同时保证模型不被重复冲、服务商前缀缓存命中(system 不变、历史只在尾部增长)。

环境变换(`environment` 相位)是**同步纯读**,预算 50ms。慢的发现工作(扫目录、连服务器)在扩展自己的后台做,做完调 `api.environment.invalidate()`,环境重算时变换只读扩展的缓存。

## 4. 核心要补的原语(都小)

| 原语 | 是什么 | 为什么 |
| --- | --- | --- |
| `api.tools.register(tool)` | 扩展把一个 `Tool` 子类实例登记进工具目录,停用时自动注销 | 今天扩展能登记服务商、挂路由,还不能登记工具;MCP 的每条远端工具、skills 的 `skill` 工具都要走它 |
| 环境的 `tools` 一格 | 本会话工具面的 id 列表;`toolkit.surface(ids)` 按它出面 | 「这个会话能用什么」由环境决定,换 agent / 换设置 / 服务器掉线都经它;也是将来按预算裁面、`@服务器` 临时加面的落点 |
| `api.environment.invalidate()` | 扩展告诉宿主「我的贡献变了」,所有打开的会话重算环境并发信号 | 目录变了、服务器连上 / 掉线,都要能触发重算而不让变换去扫盘 |
| 环境块渲染 `<environment>` | 现有 `promptTurn` 差分机制改标签、改渲染,记录 `context/turn-update` 不改名 | |

## 5. skills

**是什么**:一个目录,里面一份 `SKILL.md`(frontmatter 的 `name`、`description`,正文是指令),可带附件文件。

**从哪来(数据表,按优先级)**:项目 `<workdir>/.agents/skills/`、`<workdir>/skills/` → 用户 `~/.agents/skills/` → agent 定义点名的。同名近者为准(项目盖用户)。

**`skills` 扩展做什么**:
- 后台发现:工作目录变、显式 `skills.refresh`、或目录监听(后一步)→ 重扫三处 → 更新缓存 → `invalidate()`。
- 环境变换:读缓存,填 `skills` 块(名字 + 一句说明 + 来源)。
- 登记一个 `skill` 工具:`skill({ name, file? })` 答正文(或某个附件文件),只读、免问、脚印空;正文走工具结果的 32KB 封顶。为什么是工具而不是让模型 `read`:用户全局目录在工作目录之外,`read` 进不去;而且「用了哪个 skill」因此有账可查。
- 契约 `skills`:`list` 查询(本会话环境里的那份)、`refresh` 命令;CLI 自动长出子命令。

**agent 定义点名的 skill**(T7):可选择把正文直接进 system —— 那是 agent 身份的一部分,仍然满足「同一 agent 下逐字相同」。

**不做**:宿主侧按描述自动匹配触发。模型看列表自己决定调 `skill`。

## 6. MCP

**标准形状**:宿主对每台服务器各开一个客户端(官方 `@modelcontextprotocol/sdk`,stdio 与 Streamable HTTP 两种运输,协议层不手写);服务器给工具 / 资源 / 提示词,并可能反过来要宿主采样、询问人、报根目录;`tools/list_changed` 通知面变了。

**从哪来(数据表,按优先级)**:设置 `mcp.servers`(名字 → 运输、命令或 URL、开关)→ 项目 `<workdir>/.mcp.json`(首次启用问人)→ 已知本机服务器表(检测到就列为「可启用」)。

**`mcp` 扩展做什么**:
- 连接是**进程级**的:后端起来连所有开着的服务器,自己管重连;状态进缓存,变了 `invalidate()`。
- 工具:连上就 `tools/list`,**每一条**经 `api.tools.register` 登记成一个 `McpTool` 实例:id `服务器__工具名`,`description` 与 `inputSchema` 原样,`effects: ['mcp_call']`(不在免问表 → 一律问人),`touches` 一切;`run` 转发 `tools/call`,结果内容块变成工具结果。`list_changed` → 登记 / 注销差集 → `invalidate()`。**模型看到的是一条条独立工具,不是「一个 MCP 工具」。**
- 资源与提示词:**不是工具**。契约查询 `mcp.resources` / `mcp.readResource` / `mcp.prompts` / `mcp.getPrompt` 给界面;用户 `@` 一个资源 → 内容作为附件进 `message/user`;选一个提示词 → 它返回的消息进对话。模型要不要能自己读资源,以后再议。
- 采样(`sampling/createMessage`)→ `models.complete`,辅助请求落账,首次问人。询问人(`elicitation/create`)→ 权限桌一张卡(旧设计:只答空表单)。根目录 → 当前打开的会话工作目录。
- 环境块 `mcp`:每台一行,`已连接,N 个工具` / `断开(原因)` / `可启用`。工具不在块里,在工具列表里。
- 契约 `mcp`:`servers` 查询、`add` / `remove` / `enable` / `disable` / `reconnect` 命令。

**「用 xxx mcp」怎么落**:系统不猜,模型选;系统保证选得到 —— 前缀 = 服务器名、块里有状态与工具名、没加载的能按名取、没配的能告诉用户怎么配。界面里 `@github` 是确定性的那条路:`turnSetup` 把那台的工具加进本轮工具面。

## 7. 工具面与预算(先定形状,后做)

一台服务器几十条定义,三台上百条,每轮都进请求。顺序:环境裁面(agent 定义 / 设置说本会话带哪几台)→ 描述截断 → **延迟工具**:环境块只列名字,模型调宿主级 `tools.load([...])` 取完整定义再用(Claude Code 的 ToolSearch 就是它)。延迟工具是工具面的管理,对内置、MCP、将来插件一视同仁。v1 不做,`tools` 一格给它留了落点。

## 8. 保证(写成测试)

1. 同一 agent 定义、同一工具面,两个不同目录的会话 system 哈希相等。
2. 连续三轮没有输入变化,尾部为空;只改一个块,尾部只有那一个 key。
3. 核心目录零提示词文本:`promptSystem` / `promptTurn` 初值为空,全部由登记者填(进 `core:gate`)。
4. skills:项目盖用户;换目录后尾部只有 `skills` 与 `project` 两行;`skill` 工具答得出正文与附件。
5. MCP(SDK 的内存运输起一台假服务器):两条工具带前缀出现在工具面;调一次转发到位、结果回到模型;`list_changed` 后面变、环境块变;断开后块写断开、工具下线;MCP 工具调用问人;资源从不出现在工具面。
6. `invalidate()` 让所有打开的会话重算并各发一次 `session.environment-changed`。

## 9. 落地分笔

| 笔 | 内容 | 排期 |
| --- | --- | --- |
| 1 | `<environment>` 渲染与差分测试;`api.environment.invalidate()`;环境 `tools` 一格 + `surface(ids)`;`api.tools.register` | S0-5 |
| 2 | 内容源:`workdir`(会话功能)、`date`、`project`(`AGENTS.md`,无则 `CLAUDE.md`,封顶 16KB)—— 后两者各一只内置小扩展 | S0-5 |
| 3 | `mcp` 扩展:SDK、两种运输、工具登记、`list_changed`、询问人、采样、环境块、契约 | S3-1 |
| 4 | `skills` 扩展:发现表、环境块、`skill` 工具、契约 | S3-3 |
| 5 | 延迟工具 `tools.load`、`@服务器` 临时加面、agent 定义点名的 skill 进 system | 需要时 |

**撤回的两处**:`Tool.guidance` 单独进 system(改为写在 `description`);`mcp_resource` 工具(资源走界面)。
