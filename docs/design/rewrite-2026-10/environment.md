# 环境、上下文更新、skills 与 MCP:信息怎么进请求、怎么更新(10-16)

> **12-14 改名**(`task-model.md` 第 3 期):会话环境并进进程,不再单独存在。下文的 `SessionEnvironment` = `SessionTask`,`promptSystem` / `promptTurn` = 进程内存的 `system` / `turn`,`environment` 变换 = `settings` 与 `memory` 两个变换,`api.environment.invalidate()` = `api.sessions.invalidate()`,信号 `session.environment-changed` = `task.changed`。「环境块」这个说法不变,仍是每轮放在用户消息前的那条。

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
| **system** | agent 定义的身份与规矩(T7);**skill 清单**(用户全局一段、项目一段,§3);项目说明文件(§3b);agent 点名的 skill 正文;固定输出约定 | **只在人动手时变**:改 agent 定义、装卸 skill、改项目说明;换工作目录时项目那几段跟着换。同一项目内逐字相同(`request-composition.md` §2) |
| **工具定义** | 每个工具的名字、`description`、参数 schema,原样;MCP 的每条远端工具也是一条独立工具 | 工具面变时(扩展登记 / 注销、服务器连上 / 掉线) |
| **环境块** | 自己会变的小事实:随会话变的(工作目录)与随时间变的(日期、MCP 服务器状态) | 输入变时;第一次全量,以后只发变化 |

规矩一句话:**system 放人改的,环境块放自己会变的,工具定义放能做的;块只随输入变,从不按轮重算。**

大的内容按需取:skill 正文由模型用 `read` 读(U41,§3),MCP 资源经界面附件。

## 2. 环境块:是什么、长什么样、怎么更新

正本是 `request-composition.md` §1–§3(10-17 拍定),这里只留结论。

### 2.1 定义

环境块 = 一轮开始时环境里的轮级块(`promptTurn`)加本轮一次性块(`promptEphemeral`),渲染成**一条独立的 `system` 消息**,放在**那一轮用户消息之前**。只放小而一轮一变的东西(`workdir`、`date`、一次性块),几十 token;项目说明这类大而稳的内容在**系统提示**里(§3b),不在环境块。

**只在变化时发**(12-04 U64,推翻 10-17 U26 的「每轮全量」):轮级块按 key 和这条分支上一次发过的相比,只发变了的格:新出现的、文字变了的照发,消失了的发一行 `<key>: (removed)`;一次性块(`promptEphemeral`)每次都发。什么都没变、也没有一次性块,这一轮就没有环境块。会话第一轮、压缩之后的第一轮没有「上一次」,全发。所以 `date` 一天发一次,`cwd` 只在换目录时发,`host` 只在后端重启后发。

**发过的留在历史里**:每一轮的块原样留在它那一轮的位置,永不改写、不删除(压缩切掉整段除外)。这是缓存的要求:历史只追加,前缀逐字稳定。一轮里的多次请求块的位置与字节不变。差分在轮开始时算一次、记进账本就定了,不回放、不重算 —— 块就在列表里,模型从历史里看得到每一格最近一次的值。

**快照记录**:`run/start.environment` 记两样:`turn` 是轮开始时环境里全部轮级块(完整状态,下一轮拿它比);`blocks` 是这一轮真发出去的块(变了的格、`(removed)` 行、一次性块)。折账把两样都挂在那轮的助手消息上(`environmentTurn`、`environmentBlocks`),视图在那轮用户消息前插 `blocks`;轨迹面板「模型这轮看到了什么环境」读 `blocks`,「这时环境全貌」读 `turn`。比较的对象是视图真会插进历史的那一份:同一条用户消息有几次 run 时,视图只插第一份非空的,「上一次发过的」也按这个挑,两边口径相同。没有 `turn` 的旧记录当作「不知道上一次」,下一轮全发一次。

**块里的文字一律英文**(12-05 U65):每格的值、`(removed)`、一次性块(如 `skills` 的变化提醒)都写英文;块的 key 本来就是英文。清单里给界面看的块名标签(`environment.turn` 里的「当前目录」这类)照旧中文,它们不进请求。

**线上角色由服务商协议类决定**:OpenAI 这一族原样发 `system`;Anthropic 并进紧挨的那条 user 消息作为第一个文本块。正文字节相同。

10-16 的差分 + 回放、10-17 上午的「现挂全量不留旧的」、10-17 下午的「每轮全量、留在历史」都被这版取代。和 10-16 的差分不同的是不回放:发过的块本来就留在历史里。

### 2.2 字节长什么样

```
[system]   系统提示(agent 规矩、用户全局 skill 清单、<project-instructions> 项目说明 </project-instructions>、项目 skill 清单)
[system]   <system-reminder>
           cwd: /Users/you/code/start-electron (macOS, zsh)
           host: this session runs inside the onething backend, pid 4242, store /Users/you/.onething-next, started by the onething desktop app
           date: 2026-10-17
           </system-reminder>
[user]     第 1 轮的话
[assistant]
[user]     第 2 轮的话(环境没变,没有环境块)
[assistant]
[system]   <system-reminder>
           date: 2026-10-18
           </system-reminder>
[user]     第 3 轮的话(跨了天,只发 date)
```

### 2.3 数据模型

- 块:`TurnBlock { key, text }`;大文本是 blob 引用时渲染成 `[blob <hash>]`。
- 记录:`run/start.environment.turn`(轮级块的完整状态)与 `run/start.environment.blocks`(这一轮发出去的块)。`turn` 是 12-04 新加的可选字段,旧记录没有。
- 预算表的 `environment` 段按块记字符与估算 token,记的是发出去的。

### 2.4 压缩与环境块

压缩按落点切掉一段历史,那段里的环境块随之切掉;落点之后每轮的块原样在。摘要里不需要环境信息。落点之后第一轮找不到「上一次发过的」,全发一次。

### 2.5 怎么更新:什么触发,动哪些 key

环境是纯函数 `环境 = f(输入)`,输入指纹变才重算;下一轮开始时拿重算后的轮级块和上一次发过的比,只发变了的格(§2.1)。

| 触发 | 来源 | 会动的 key |
| --- | --- | --- |
| 换工作目录 | 账本 `session/workdir-changed` | 环境块 `workdir`;系统提示的 `project` 段与项目 skill 清单段(项目盖掉的名字变了时,全局清单段也变) |
| 根目录说明文件改了 | project 扩展监听 | 系统提示的 `project` 段(缓存前缀重置一次) |
| 装卸、改动 skill | skills 扩展 `invalidate()` | 系统提示的 skill 清单段(下一次请求起变,缓存前缀重置一次) |
| MCP 连上 / 掉线 / `list_changed` | mcp 扩展 `invalidate()` | `mcp` |
| `tools_load` | 账本 `tools/loaded` | 工具定义本身;`mcp` 那行的「未加载」字样 |
| 跨天 | date 扩展 | `date` |
| 后端重启(pid 变了) | 装配时交给 `api.backend` 的事实(pid、store、由谁拉起) | `host`(只给工具面上有 bash 的会话) |
| 设置、agent 定义 | 文件 | 视内容 |

环境变换(`environment` 相位)是**同步纯读,50ms**:扩展在后台扫目录、连服务器、收通知,把结果放进自己的缓存,然后 `invalidate()`;变换只读缓存。重算后结果不同就发 `session.environment-changed`,界面和下一次请求读的是同一个对象。

### 2.6 `host`:会话跑在哪个进程里(12-24)

起因:编程会话为了验证「重启后数据还在不在」,调了自己所在后端的 `backend.shutdown`,那一轮当场断掉。它读得到 `run/http.json` 里的 pid,却没有任何地方告诉它那就是自己。

- `host` 一行写三件事实:后端 pid、store、由谁拉起。提示词(`agent-coding.md`)写不随机器变的那一半:命令是后端的子进程,后端一退出这一轮就断、不会自动接着跑。两处都只写事实,不写「不许重启」。
- 由谁拉起走进程参数 `--launched-by <desktop|cli>`,不走环境变量:bash 继承后端的环境变量,会话里另起的后端会把自己误报成桌面拉起的。没带这个参数就写 `a direct command`。
- 断了的轮次不接着跑,这次没有做。

## 3. skills(以 Agent Skills 开放规范为准,12-04 U63)

**标准**:skill 的格式、客户端怎么发现与启用 skill,都以 Agent Skills 开放规范为准(Anthropic 发起,现归 Linux 基金会下的 Agentic AI Foundation)。格式看规范 <https://agentskills.io/specification>;客户端的做法看接入指南 <https://agentskills.io/integrate-skills>。规范只管 skill 目录里装什么;放在哪、怎么进请求是指南的推荐做法,下面逐条写明我们取哪一种。这一节和规范对不上时,改这一节。

**是什么(规范)**:一个目录,里面必须有 `SKILL.md`,由 YAML frontmatter 和 Markdown 正文组成。目录里还可以放 `scripts/`、`references/`、`assets/` 或别的文件,正文引用它们时一律写相对 skill 根目录的路径。frontmatter 的字段:

| 字段 | 必填 | 约束 |
| --- | --- | --- |
| `name` | 是 | 1–64 字符;只许小写字母、数字、连字符;不以连字符开头或结尾;不连写两个连字符;与目录名相同 |
| `description` | 是 | 1–1024 字符;写清它做什么、什么时候用 |
| `license` | 否 | 许可证名,或指向目录里的许可证文件 |
| `compatibility` | 否 | 最多 500 字符,写环境要求(给哪个产品用、要装什么、要不要联网) |
| `metadata` | 否 | 字符串到字符串的表 |
| `allowed-tools` | 否 | 空格分隔的预先放行工具名;规范标为实验性 |

**从哪来**:

| 层 | 扫的目录(同一层里按这个先后) |
| --- | --- |
| onething(12-25 起) | `<store>/skills/`。只有这里的能当工具,见 `tool-skill.md` |
| 用户 | `~/.agents/skills/`、`~/.claude/skills/` |
| 项目 | `<workdir>/.agents/skills/`、`<workdir>/.claude/skills/` |
| agent 定义 | 从上面两层里点名的几只(T7) |

- 每个目录下,直接含 `SKILL.md` 的子目录就是一只 skill,别的文件不看,不往下递归。
- `.agents/skills/` 是各家客户端之间通用的位置,项目与用户两层用它,不另开 `.onething/skills/`。12-25 起另有 onething 自己的一层 `<store>/skills/`,那里的 skill 可以带程序当工具,不和别的 agent 共用。`.claude/skills/` 是兼容位置,因为很多现成的 skill 装在那里(本机 `~/.claude/skills` 里就有两只 `~/.agents/skills` 没有的)。
- 10-16 原稿里的 `<workdir>/skills/` 去掉:规范和指南都没有这个位置,别的客户端不会往那里装。
- 重名:项目盖 onething,onething 盖用户;同一层里先扫到的为准(`.agents` 先于 `.claude`)。两个目录项经符号链接指向同一个真实路径时只算一只,不记;真的重名时被盖掉的那只记一条警告进诊断。

**校验(宽松,照指南)**:别的客户端写的 skill 不一定严格合规,所以只在缺了必需的东西时才不加载。
- 名字不合规(与目录名不同、超长、用了别的字符)→ 记诊断,照样加载,清单里用 frontmatter 里写的名字。
- `description` 缺了或是空的 → 不加载,记错误(没有说明,模型就无从判断什么时候用它)。
- YAML 解析失败 → 先把含冒号却没加引号的值包上引号再解析一次(别的客户端写的 skill 常有这种写法);还失败就不加载,记错误。
- 诊断经 `skills.list` 交给界面,同时进日志。

**怎么进请求(规范的渐进加载:清单常在、正文按需、附件更晚)**:

1. **清单**放进**系统提示**。每只 skill 给 `name`、`description`(原样,不截断,规范上限就是 1024 字符)、`location`(`SKILL.md` 的绝对路径)。清单前面写一两句用法:任务和某只 skill 的说明对得上时,先用 `read` 读它的 `SKILL.md`;skill 里的相对路径都相对 `SKILL.md` 所在的目录。清单分两段:
   - **用户全局段**:同一用户、同一 agent 的会话逐字相同。被当前项目盖掉的名字从这一段拿掉,所以只有出现重名时,这一段才随项目不同。agent 定义可以裁这一段(写代码的 agent 只带开发类)。
   - **项目段**:跟着工作目录变,紧跟在 `<project-instructions>` 后面。10-16 原稿把它放在环境块,但 10-17 起环境块只放小而一轮一变的东西(`request-composition.md` §3),项目清单大而稳,和项目说明一样进系统提示。
   - 哪一段没有 skill,那一段整个不出现;两段都没有时,用法那几句也不出现(指南:不要给模型一个空清单)。
   - **清单随时最新**(12-04 U63):skill 一有增删改,下一次请求起系统提示里就是新清单,缓存前缀因此重置一次。装 skill、改 skill 都少见,这个代价可以接受;换来的是说明始终在清单里,通知只要说「哪只变了」。
2. **正文**由模型自己判断要不要用,用的话拿 `read` 读整份 `SKILL.md`,frontmatter 一起读进去,所以 `compatibility` 这类字段模型也看得到。不做专门的启用工具(U41;指南说模型能读文件时,专门工具是可选的)。宿主不按说明自动匹配。
3. **附件**等正文点到时,模型再用 `read` 读、用 `bash` 跑。

系统提示里长这样(用法那几句的措辞以扩展目录里的文字文件为准):

```
[system]   ……agent 规矩……
           Skills are written procedures. When a task matches a skill's description, read its SKILL.md with the read tool before acting. Relative paths inside a skill are relative to the directory of its SKILL.md.
           <available_skills scope="user">
             <skill>
               <name>design-reasoning-chain</name>
               <description>把一段流程或子系统从「能跑」推到「既对又快」时走的思维链……</description>
               <location>/Users/you/.agents/skills/design-reasoning-chain/SKILL.md</location>
             </skill>
           </available_skills>
           <project-instructions> ……AGENTS.md…… </project-instructions>
           <available_skills scope="project">
             <skill>
               <name>feature</name>
               <description>在新后端加一个功能或扩展时用……</description>
               <location>/Users/you/code/start-electron/.agents/skills/feature/SKILL.md</location>
             </skill>
           </available_skills>
```

**变化怎么告诉模型**(12-04 U63):系统提示里的清单已经是新的,环境块再提醒一句「哪只变了」,只写种类、名字、路径,不写改了什么,模型要细节就照路径去读。reminder 里一律英文。它是一次性块(`promptEphemeral`,key `skills`),只在有变化的那一轮出现:

```
<system-reminder>
skills: added pdf-processing /Users/you/.agents/skills/pdf-processing/SKILL.md
modified feature /Users/you/code/start-electron/.agents/skills/feature/SKILL.md
removed old-skill /Users/you/.agents/skills/old-skill/SKILL.md
</system-reminder>
```

- 「变了」跟**这个会话的模型上一轮看到的清单**比,不跟后端上一次扫描比:几个会话开始的时间不同,各有各的起点。每个会话的起点记在它自己的账本里:skills 扩展在轮开始(`turnSetup` 的 observe)发现清单和起点不同时,写一条 `ext/skills/seen { skills: { <name>: { path, hash } } }`;没有这条记录的会话(新会话、扩展上线前的旧会话)第一轮只记起点、不提醒,因为系统提示里的清单就是全部。
- 每只 skill 的指纹 `hash` 是 `SKILL.md` 全文的 sha256 前 16 位。名字新出现是 added,名字没了是 removed,名字在而 `hash` 或路径变了是 modified(包括项目里新放了一只同名的盖掉用户那只)。
- 一次性块不进下一轮的比较(§2.1),所以提醒只出现一次,不会在下一轮变成 `skills: (removed)`。

**怎么发现变化**(12-04 U63):文件监听换成 chokidar(最常用的监听库,6.x 纯 JS、只依赖 `readdirp`,不碰原生模块规矩),核心的 `api.files.watch` / `watchDir` 换它做底子,接口不变。skills 扩展盯每个 skill 根目录这一层(子目录增删 = skill 增删;根目录还不存在时 chokidar 等它出现)和每份 `SKILL.md`(内容改 = 修改);用户层与每个工作目录各管各的监听,一个范围扫完只停自己不再要的那几只。不做每轮补扫;用户可以手动 `skills.refresh`。

chokidar 在 macOS 上的底子是 node 的 `fs.watch`,而 libuv 给一个进程里所有目录监听共用一条 FSEvents 流,加减任何一只监听都要把这条流拆掉重建;重建前后那几十毫秒里的改动,所有监听一起收不到(backlog B31)。实测:监听刚挂上就改目录,不补的话 6 次 6 次收不到。核心的监听因此带一道**补读**:进程里经 `api.files` 加减任何一只监听,约 100ms 后把活着的全部重读一遍(文件看 inode、字节数、修改时间;目录这一层看自己与直接子文件的这三样、子目录的名字),和上一次读到的对,变了照样回调;挂监听那一刻起改过的(修改时间不早于挂上那一刻)第一次补读也算变了。原先不存在、补读时看见它在了的,换一只新监听 —— 等它出现的那只若正好丢了「出现」那一下,会一直等下去。补读只在加减监听时做,不定时轮询;回调可能比改动多一次,用的人照旧重读、对比,不怕重复。

**人点名(指南:用户要能不等模型、直接启用一只 skill)**:在输入框里 `@` 一只 skill,它的 `SKILL.md` 作为附件挂进这条用户消息。这种附件一律走 `attachments.md` §2 的内联路,在不在工作目录里都一样,所以正文直接进请求,模型不用再去 `read`;内联时用 `<skill_content name="…">` 包住正文,并写明 skill 目录。人亲手点名就等于人信任它,当场按指纹记信任,不出首次信任卡(`permission.md` §6)。发送之后文件又被改了,照 `attachments.md` §3 加提示行;改过的内容要不要重新过信任,S3-3 时定。

**压缩不丢正文(指南第 5 步)**:`history-compact` 把落点之前的历史写成摘要时,落点之前进来的 skill 正文不进摘要,按名字去重、取最后一次,原样接在摘要后面,每只用 `<skill_content name location>` 包着。模型 `read` 进来的,字节取账本里当时那份工具结果,不重读磁盘(模型照着做的就是那一版);人 `@` 进来的,留下那条附件引用,照附件的解析步按路径读。留下的正文算进「压完是否仍超线」,超线就照旧让这一轮失败。认哪条是 skill 正文,由 skills 扩展登记判据,`history-compact` 读登记表、不点名 skills;接口 S3-3 时定。

**选填字段怎么用**:`allowed-tools` 不认。认了就等于 skill 正文给自己开权限,这正是 `permission.md` 要防的「被 skill 带偏」;它只在首次信任卡上列出来给人看。`license`、`metadata` 只经 `skills.list` 交给界面。`compatibility` 不另作处理,模型读正文时自己看得到。

**信任**:照 `permission.md` §6(首次信任,按目录加内容指纹记)。指南只建议项目 skill 要过信任;我们全局的也要过,比指南严,这一条不改。

**指南里的可选项,不做**:专门的启用工具(U41);同一只 skill 读第二次时跳过不注入(读两次就进两份,模型自己看得到);在子 agent 里跑 skill(U30 不做子 agent)。

**`skills` 扩展做什么**:后台发现(启动、工作目录变、文件监听、`skills.refresh` 命令)→ 解析、校验、记诊断 → 缓存 → `invalidate()`;`environment` 变换读缓存,填系统提示里的两段清单;`turnSetup` 变换比起点、出一次性块 `skills`,observe 记新起点;记信任(`permission.md` §6);登记压缩时要保留的判据;契约 `skills`:`list`(每只的名字、说明、位置、层、选填字段、诊断、是否被盖掉)、`refresh`。不登记工具。

**分笔**(12-04 开工):① chokidar 换底;② 环境块只在变化时发(核心,§2.1);③ skills 扩展本体:发现、宽松校验、两段清单、变化提醒、契约 `list` / `refresh`;④ 首次信任(`permission.md` §6);⑤ `@` 点名;⑥ 压缩保留正文。①–③ 先做,④–⑥ 各自一笔。

## 3b. 项目说明文件:根目录常在;子目录的暂不做

- 根目录 `<workdir>/AGENTS.md`(没有就 `CLAUDE.md`)→ **系统提示的 `project` 段**(`<project-instructions>` 包着全文),封顶 16KB,会话一开始就在;文件改了段就变。10-17 从环境块挪到系统提示:它大而稳,放每轮的块里会让缓存每轮丢一段(`request-composition.md` §2)。
- 子目录的说明文件**暂不做**(用户 10-16:它把环境和工具调用耦合起来,今天没有真实需要)。将来要做的形状记在这里备查:工具碰到子目录下的文件时才加载成 `project:<相对目录>`,判据是准备段算出的脚印 `touches`(那时再记进 `toolCall/call`),这也会是第一个轮中更新的生产者。

## 4. MCP

**标准形状**:宿主对每台服务器各开一个客户端(官方 `@modelcontextprotocol/sdk`,stdio 与 Streamable HTTP;协议层不手写)。服务器给工具、资源、提示词;可能反过来要宿主采样、询问人、报根目录;`tools/list_changed` 通知面变了。

**从哪来(数据表)**:设置 `mcp.servers` → 项目 `<workdir>/.mcp.json`(首次启用问人)→ 已知本机服务器表(检测到的列为「可启用」)。

**放哪**:
- 工具 → **工具定义**:连上就 `tools/list`,每一条经 `api.tools.register` 登记成一个 `McpTool` 实例,id `服务器__工具名`,`description` 与 schema 原样,`effects: ['mcp_call']`(不免问,一律问人),`touches` 一切,`run` 转发 `tools/call`。**模型看到的是一条条独立工具,不存在「一个 MCP 工具」。** `list_changed` → 登记 / 注销差集 → `invalidate()`。
- 服务器状态 → **环境块 `mcp`**:每台一行,`<名字>: connected, N tools (set mcp:<id>): …` / `<名字>: disconnected (<原因>)` / `<名字>: connecting` / `<名字>: disabled`。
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
3. 连续三轮没有输入变化,没有 system 消息;只改一个块,那条消息只有那一个 key;删掉的 key 标 `(removed)`;消息里不出现 environment 字样;压缩之后第一轮全发(12-04 U64 起由测试守着)。
4. 一次性块只在那一轮出现,不进下一轮的比较。
5. 核心目录零提示词文本:两格初值为空,全由登记者填(进 `core:gate`)。
6. `invalidate()` 让所有打开的会话重算、各发一次信号。
7. skills(§3,以 agentskills.io 规范为准):两段清单都在系统提示,环境块里没有 skill;说明原样不截断、`location` 是 `SKILL.md` 的绝对路径;项目盖用户,被盖的名字从全局段里拿掉并记警告,同一真实路径只算一只;没有 skill 时清单和用法那几句都不出现;换目录后只有项目说明段、项目清单段(有重名时还有全局段)变;名字不合规照样进清单并记诊断,没有说明的、YAML 修不好的不进;skill 增删改后下一次请求的系统提示就是新清单,那一轮的环境块有一次性 `skills` 块、英文写 added / modified / removed 加名字与路径,下一轮不再出现;新会话第一轮不提醒;`@` 一只 skill 时正文随那条用户消息进请求、记信任;压缩后落点之前的 skill 正文按名字去重、原样跟在摘要后面;`allowed-tools` 不放行任何东西。
8. MCP(SDK 内存运输起假服务器):未钉住的服务器只在环境块里列名字;`tools_load` 后定义进面、落账、重启仍在;调一次转发到位;`list_changed` 后面与块都变;断开后块写断开、工具下线;调用问人;资源从不出现在面上。
9. 每次请求的 `request/recipe` 带分段预算,各段之和等于总估算;`request/response` 的真实值与估算的比写进校准;CLI `session budget` 答得出表。

## 9. 上下文预算:每次请求占了什么,分段记

每次请求都在账本里留一张表,界面画一条堆叠条,CLI `onething-next session budget` 直接答:

| 段 | 怎么分 | 来源怎么知道 |
| --- | --- | --- |
| system | 按段 id:agent 定义、用户全局 skill 清单、项目说明、项目 skill 清单、固定约定 | `SystemSegment.id` |
| environment | 这次请求里所有 environment 消息,按 key | `TurnBlock.key` |
| tools | 每条工具定义一行,再按来源汇总:内置 / `mcp:<服务器>`(skills 不登记工具,U41) | 登记时记下谁登记的(`origin`),工具自己不用管 |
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
| 1 | 环境块是独立 `system` 消息(协议类映射角色,`<system-reminder>` 正文);10-17 起每次请求现挂当前全量、放在本轮用户消息之前,不差分、不回放、不记账(U26);12-04 改成只在变化时发,`run/start` 加 `turn` 快照(U64,§2.1) | 已做(10-16 / 10-17);U64 12-04 做 |
| 2 | 预算表:`request/recipe.budget` 分段估算、`request/response` 校准、CLI `session budget`;保证 9;计数走 `Provider.tokenizer` | 已做(10-16) |
| 3 | `api.environment.invalidate()`、环境 `tools` 一格 + `toolkit.surface(ids)`、`api.tools.register`;保证 5、6 | 已做(10-16 / 10-17);`tools_load` 与 `tools/loaded` 等 MCP(S3-1)有了成百的工具再做 |
| 4 | 内容源:`workdir`(会话功能)、`date`、`project`(根目录,§3b);保证 1 | S0-5 |
| 5 | `mcp` 扩展(三档、名字清单、询问人、采样、契约) | S3-1 |
| 6 | `skills` 扩展,按 agentskills.io 规范(§3):两层目录扫描与宽松校验、两段清单进系统提示、变化提醒、`read` 启用、`@` 点名、压缩保留正文;保证 7 | S3-3;12-04 开工,§3 末尾分笔 |
| 7 | `@服务器` 加面、agent 点名 skill 进 system、子目录说明文件碰到才加载(轮中更新) | 需要时 |
