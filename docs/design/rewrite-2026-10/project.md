# 项目模式:一个主聊天、若干线程、一张看板、按 token 滚的上下文

状态:10-17 **已落地**(S1.5-c 七笔,排期 §2b 状态行);方向用户 10-17 当天点头(「项目 = 一个会话,线程 = 它的子会话,loop 不改,Job 不为它而建」),§11 的拍点按本文写的倾向执行,实现时的出入已就地写进各节。起因是用户要的一种工作形态:在一个「项目」里对话,从里面开线程,线程像一个会话;主聊天的上下文靠滚动始终合法;能看到每个线程的状态(卡住、要人同意、进行中、空闲、完成);主聊天的 agent 能查旧消息、能开线程,线程卡住能提醒。依赖 `tool-surface.md`(会话种类、工具集合、缺省 agent)与 `request-composition.md`(压缩走 `View.compact`);不改 `handoff.md` §12 的 Job 设计,只在那上面多认一种 `wait`。

> **10-23 交接 U46**:本文里给主聊天 AI 用的 `history_search` 已删掉;`history_read` 先删后按用户「project 的 history read 保留」恢复,目录里「按消息 id 读」照旧由它兑现。

**判据**:复用(线程不发明任何自己的机制,状态、账本、Run、压缩、权限全是会话已有的);诚实(状态只有核心事实与 agent 的声明两种来源,不猜);缓存(主聊天的上下文整段滚,不逐轮滚);不等(主循环从不等线程,所以不需要编排)。

## 0. 今天的实现

- 会话只有 `chat` 一种,没有父子关系;`sessions-index.json` 一行一个会话(`FoldedMeta` + lastSeq + 字节数)。
- 一个会话一个活动 Run 槽(交接 U17);会话之间没有任何联系。
- 扩展 api 里的 `sessions` 只有 `get` / `environment` / `rename`,扩展不能建会话、不能往会话里发消息、不知道会话有没有在跑。
- 压缩只有一种策略:请模型写摘要(`history-compact`,`request-composition.md` §4),策略全局一份。
- 没有「搜历史」「读另一个会话」的工具。

**扩展的名字叫 `threads` 不叫 `project`**(10-17 实现笔 1 时定):核心里有会话种类的字面量 `'project'`,`core:gate` 会把同名扩展的 id 当成核心点名扩展;这只扩展管的本来就是线程与看板,叫 `threads` 更准。契约 `threads`、信号 `threads.status`、记录 `ext/threads/status`、设置 `threads.*` 跟着。

## 1. 对象

| 用户的词 | 是什么 | 多了什么 |
| --- | --- | --- |
| 项目 | 一个会话,`kind: 'project'`,必须带工作目录。它的消息列表就是主聊天 | 什么都不多:项目 id = 会话 id,项目账本 = 会话账本 |
| 线程 | 一个会话,`kind: 'coding'`,多一格 `parentSessionId` 指向项目;工作目录继承项目的 | 自己的账本、环境、Run、压缩、权限,全是会话已有的 |
| 看板 | 项目下所有线程的状态,**派生**:从各线程的账本与在飞事实折出来 | 进界面侧栏,也进主聊天每一轮的环境块 |
| 主 agent | 项目会话的缺省 agent(`tool-surface.md` §5 多一只内置定义 `project`),带 `project` 工具集 | 它只是配置,不是执行单位 |

规矩:

- `project` 必须带 `workdir`,不能有父;线程的父必须是一个存在、未删除的 `project`;线程不能再开线程(父是线程 → `create` 拒)。
- 删项目前先删线程:还有未删除的线程时 `session.delete` 拒,具名错误。(10-23 A-1 已落:`session.delete` 遇到还有没删线程的项目拒 `SESSION_HAS_CHILDREN`,`session.setWorkdir` 对这种项目也拒同一个码。)
- 不另造「项目」「线程」对象,也不加第二张索引:`sessions-index.json` 的行多 `kind` 与 `parentSessionId` 两格,看板从它和各线程账本折出来。

## 2. 线程的状态

| 状态 | 从哪来 |
| --- | --- |
| `running` | 这个会话有活动 Run(核心事实,`api.sessions.status`) |
| `waiting-approval` | 有没应答的权限请求(核心事实,同上) |
| `blocked` | 线程的 agent 调了工具 `thread_blocked { reason }`,在线程自己的账本记 `ext/threads/status { state: 'blocked', reason }` |
| `completed` | 线程的 agent 调了 `thread_done { summary }`,记 `ext/threads/status { state: 'completed', summary }`;用户在界面点「完成」也写同一条 |
| `failed` | 最近一个 Run 的收场是 `failed`(网络、压缩失败) |
| `idle` | 以上都不是:上一轮正常结束,等人说话 |

- **判定顺序**:`waiting-approval` > `running` > 最近一条声明(`blocked` / `completed`,且它在最近一条用户消息之后;`reopened` 作废之前的)> `failed` > `idle`。(10-17 实现时把 `waiting-approval` 提到 `running` 前:卡只会在跑着时挂着,反过来排它永远出不来。)线程被人或主 agent 再发一句话,之前的声明就作废(线程被重新推动了),重新从头判。
- **只认声明,不猜**:不从「最后一句话是不是问号」推 `blocked`。线程的缺省 agent(`tool-surface.md` §5 多一只内置定义 `thread`:编码规矩 + `tools: local, thread`)带一句规矩:做完要 `thread_done`,做不下去要 `thread_blocked` 并说清要谁决定什么。
- **提醒**:状态一变,扩展发信号 `threads.status { projectId, threadId, status }`;进 `blocked` / `waiting-approval` / `failed` 时界面在项目上亮点、看板那一行带原因与时长。要不要**叫醒主 agent**(往项目会话发一条 `source: 'ext:threads'` 的消息「线程 T3 卡住:…」,让它跑一轮)是一格设置 `threads.wakeLeadOnBlocked`,缺省关:每次卡住都烧一轮主模型,而且会在用户没说话时自己说话。
- **通知另推一份给项目**(10-24 用户拍定,起因是 TLA+ 的 `ProjectThreads_everyrun`:项目那一轮的来源是微信联系人时,它开的线程跑完只推给那位联系人,项目一条都收不到,只能看看板):线程里的每一条通知 —— 每一轮的最终回复(失败、中止、被拒时是那句「这一轮没成:…」)、要授权、交文件,以及 `thread_done` / `thread_blocked` 的完成 / 卡住 —— 照旧推给来源链的最前端(`origin`),另外**总**推一份同内容的给线程所属的项目;来源本来就是项目时只推一份。线程那一轮的来源是线程自己(用户直接在线程里打字)、或线程没有来源(直接建的)时,项目照样收到。通知不让项目跑一轮,项目下次跑时在历史里看到。前三种由核心按 `parentSessionId` 推(`session-notices.ts` 的 `replyPostsOf` / `permissionPostsOf` / `filePostsOf`),完成 / 卡住由 `threads` 扩展推。
- **通知不丢、不落在删除之后**(10-24,同一批 TLA+ 发现):回复通知的 id 由轮 id 派生(`reply-<runId>`),落账前在目标会话自己的写入顺序里查重,所以同一条补几次都只一条;后端起来时(开始服务之前)扫一遍上次起来之后有新记录的会话,来源不是自己的轮(以及线程的轮之于项目)已经收场、目标账本里却没有那条回复通知的就补推(扫到哪里记在 `sessions-relayed.json`,这份文件不在时从当时的账本起算,不回补更早的);「目标还在不在」也在目标自己的写入顺序里判,正在删(删除已受理、`session/deleted` 还没记)也算删,丢掉并记一行 warn。完成 / 卡住、要授权、文件这几种通知今天不补推。

## 3. 看板进环境块

主聊天每一轮的环境块多一块 `threads`(`threads` 扩展的 `environment` 变换只给 `kind: 'project'` 的会话加):

```
threads:
  T3 修复登录超时 — blocked 15 min: 要你决定用 redis 还是内存
  T5 补集成测试 — running
  T2 重命名模块 — completed 2 h (summary: … )
```

- 一行一个线程:短号(项目内按建立顺序 T1、T2…,写在线程的 `session/created` 里,不另存)、标题、状态、时长紧跟状态,后面才是 `blocked` 的原因或 `completed` 的摘要第一句(`T2 卡住 — blocked 15 min: 要你定用哪个库`);`completed` 只列最近 3 条,更早完成的不出现;`failed` 带上一轮的报错,不带时长;`idle` / `running` 什么都不带。
- 时长按桶写(`< 5 min`、5 的倍数 `N min`、`N h`),同一桶内字节相同;环境块本来就一轮一变、留在历史里,几十到几百 token。
- 没有线程的项目没有这一块。线程会话不出这一块(它不需要知道兄弟)。

## 4. 主聊天的上下文:按 token 滚,整段滚,滚出去的留目录

合法区间只有一个尺子:token。时间和条数都是近似,会在长回复或大工具结果上失准。

- **按轮切**,不在轮中间切(一轮 = 一条用户消息加它的回复,工具调用在回复里)。
- **整段滚**:投影超过窗口 × 高线(`threshold`,已有,缺省 0.8)时,一次滚到低线以下(`target`,新格,缺省 0.5),至少留最近 4 轮;然后稳定几十轮。逐轮滚会让前缀每轮都变、缓存每轮全丢。判据直接用 `history-compact` 已有的真数校准。
- **滚出去的轮不扔,留一张目录**。替代它们的那条「摘要」消息不请模型写,由程序从折账生成,一轮一行:

  ```
  此前 37 轮已滚出上下文。
  这些轮仍在账本里,可按消息 id 读(每行末尾的 #<id>)。
  - [此前 2 轮的摘要]
  - [10-17 09:12] 用户: 登录偶发超时,查一下 → 助手: 定位到连接池… (工具 2 次) #8f2c1d3e-…
  - [10-17 09:40] 用户: 顺手把 utils 拆了 → 助手: 拆成三个文件… (工具 1 次) #0b9e4a77-…
  …
  更早的 12 轮没有列出。
  ```

  目录最多 50 行(最近滚出的 50 轮),每行取用户与助手第一行各不超过 80 字、工具次数、那一轮用户消息的 id(主 agent 直接 `history_read { fromMessageId }`);头两行不提工具名(目录策略可能被配给没有历史工具的会话)。目录**不另落账**,每次压缩从折账重算(滚出去的轮都还在账本里;账本里有过模型摘要的写成一行「此前 N 轮的摘要」并计数)。目录是确定性的,**没有失败模式**;它走的还是 `View.compact` 与 `session/compacted` 那个口子,核心一行不改。(10-18 审查后改:原先另记一条 `ext/history-compact/index`,是可推算、会漂的第二份事实,而且在 view 变换里落账早于核心校验落点。)
- **策略按会话种类配**:`history-compact` 的设置多一格 `strategy: { chat: 'summary', coding: 'summary', project: 'index' }`。线程是干活的,要细节连贯,用摘要;项目主聊天是指挥台,要的是「发生过什么」加随时能查,用目录。手动压(`historyCompact.compact`,10-23 U47 A-2)也按这一格挑压法,目录一次滚到只剩最近 4 轮;线程推回来的回复通知不会被当成落点;目录里「此前 N 轮的摘要」那一行只认落点在这条分支上的模型摘要(`request-composition.md` §4.6)。
- **要细节用工具**(`project` 集合里的两只):`history_search { query, since?, thread? }` 搜本项目的主聊天与全部线程(`thread` 是短号或会话 id,只搜那一个;正在跑的这一轮与两只历史工具自己的调用不进被搜的文字),答命中的轮(时间、主聊天或短号、消息 id、命中行前后各一行,最多 20 条);`history_read { thread?, fromMessageId?, lastTurns? }` 按范围读原文(缺省主聊天最近 5 轮),工具自己按轮截到约 24KB 并说从哪条消息接着读。v1 直接扫本项目的几本账(`api.ledger.read`),S3-3 的检索索引来了换成查索引,工具的形状不变。两只工具只认本项目的会话,别的会话拒。

## 5. 主 agent 的工具:`project` 集合

| 工具 | 做什么 | 效果 |
| --- | --- | --- |
| `thread_open { title, instructions }` | `api.sessions.create({ kind: 'coding', workdir: 项目的, parentSessionId })` + `api.sessions.send(threadId, instructions)`(来源自动是 `ext:threads`),**立刻返回**线程 id 与短号,不等它跑;建了会话但第一句没发出去时说清「T<n> 已建,用 `thread_send` 补发,不要再开」 | `session_write`(免问但不算只读:同一批里写同一线程的调用串行),`touches` `session:new` |
| `thread_send { thread, text }` | 往线程发一句(线程在跑就是插话,核心已有) | `session_write`,`touches` `session:<线程>` |
| `thread_read { thread, lastTurns? }` | 看板那一行 + 线程最近几轮的原文(与 `history_read` 同一套按轮渲染,自己截到约 24KB 并说从哪条消息接着读) | 只读 |
| `history_search` / `history_read` | §4 | 只读 |

主 agent 的内置缺省定义 `project`:`tools: project, read`(能看文件、能查、能开线程,**不**带 `write` / `bash`:指挥台自己不动手,要动手就开线程;用户要让它亲自动手,自己的 agent 文件改一行 `tools:`)。线程的内置定义 `thread`:`tools: local, thread`,`thread_done` / `thread_blocked` 同样是 `session_write`,`touches` `session:self`。原设计里 `thread_open` 的 `agent?` 参数没有做(线程一律用内置 `thread` 那只或用户激活到 `thread` 格的定义)。「免问」与「只读」是两件事:权限桌的 `autoAllowEffects` 管问不问,`readOnlyEffects` 管调度器要不要按 `touches` 串行(10-18 审查后分开,`session_write` 免问但不只读)。

## 6. loop 与 Job

- **loop 不改**。一个会话一个 Run 槽,线程各自有槽;一个项目同时跑 1 + N 个独立循环。主循环**从不等**线程:开线程是一次工具调用,当场返回;结果从看板和 `thread_read` 来。循环之间只有两种联系 —— 账本记录(状态)与消息(`thread_send`)—— 没有嵌套、没有父等子。中止项目的 Run 不中止线程;线程各自中止。
- **Job 不为项目模式而建,也不变形**。它管「有人要等别人」:线程 A 完成后自动开线程 B、每天九点在项目里跑一轮、goal 续推。到 S2-a 的 Job 上就是一张 `wait → run` 的图,`wait` 多认一种记录(线程的 `ext/threads/status`)。项目模式 v1 不碰 Job。
- 线程完成之后主 agent **不会自己动**:它没有循环在等;线程的回复与完成 / 卡住通知另推一份进了项目的账本(§2,10-24),用户下次说话它在历史与看板里都看得到。要「做完自动汇报」开 §2 那格叫醒设置;要「做完接着做下一件」是 Job。

## 7. 核心要补的

每样都有别的消费者,所以是原语不是为项目开口:

| 补什么 | 是什么 | 还有谁用 |
| --- | --- | --- |
| `SessionKind` 加 `project`;`session/created` 加 `parentSessionId?` 与短号 `ordinal?` | `create` 按 §1 校验;`FoldedMeta` / `SessionEnvironment` / 会话卡片各多这两格;`session.list` 可按 `parent` 过滤 | ~~微信网关(渠道下按联系人建的会话归到渠道会话下,S3-2)~~(10-19 U37:微信不做成项目,改用会话的渠道字段)、以后别的「一个会话管几个会话」的形态 |
| `api.sessions.create(input)` / `send(id, text, { source })` / `status(id)` / `children(id)` | 扩展建会话、往会话发消息(来源记 `ext:<id>`)、读在飞事实 `{ running, pendingPermissions, lastRunOutcome }`、列子会话 | 微信网关(收到消息建会话、发进去)、定时器(到点发一句)、Job 的 `run` 节点 |
| `session.delete` 带线程时拒 | §1 | — |

不改核心的:看板、目录、工具、信号、叫醒都在 `extensions/threads/`;目录压缩在 `history-compact` 里多一种策略;两只缺省 agent 在 `agent` 扩展里多两条内置定义。

## 8. 失败表

| 情况 | 哪一步 | 结果 |
| --- | --- | --- |
| 建 `project` 不带工作目录 / 线程的父不是 project / 父已删 / 父是线程 | `session.create` | 具名错误 |
| 删还有线程的项目 | `session.delete` | 具名错误,列出线程 |
| `thread_open` 在非 project 会话里调 | 工具 | 工具结果报错,轮照常 |
| 线程的 Run 失败 | 线程 | 状态 `failed`,信号,看板那行带原因;主聊天不受影响 |
| `history_read` 指向别的项目 | 工具 | 工具结果报错 |
| 目录生成 | 压缩 | 只有程序错误一种,出错即这一轮失败(与 `request-composition.md` §4.5 同) |
| 叫醒消息发进项目会话时项目正在跑 | 扩展 | 并入当前轮(核心的插话规则),不另开轮 |

## 9. 不变量(每条一个会红的测试)

1. §1 的五条建会话 / 删会话规矩各一例,都是契约错误码。
2. `thread_open` 立刻返回;主会话账本里只有那次工具调用与结果,线程的消息全在线程账本;主 Run 结束不等线程。
3. 状态表六行各一例;线程收到新消息后 `blocked` / `completed` 失效;判定顺序(正在跑且有旧的 blocked 声明 → `running`)。
4. 看板块只在 project 会话出现;一行一个未完成线程 + 最近 3 条完成;同样的输入同样的字节;没有线程没有这块;线程会话没有这块。
5. 目录压缩:超高线一次滚到低线以下、至少留 4 轮;一轮一行、最多 50 行、更早的一句话;全程零辅助模型请求(假服务商计数);`session/compacted` 一条;滚过之后连续多轮前缀字节不变。
6. `strategy` 按种类:coding 会话仍走摘要(假服务商收到摘要请求),project 会话零摘要请求。
7. `history_search` / `history_read` 只认本项目的会话;命中带会话与短号;输出受 32KB 封顶。
8. 信号:进 `blocked` 发一次、不重复;`wakeLeadOnBlocked` 关不发消息、开发一条 `source: 'ext:threads'` 的消息且项目在跑时并入当前轮。
9. 中止项目的 Run,线程照跑;中止线程,项目照跑。

## 10. 改动清单与分笔

每笔单独审、单独提交;依赖 `tool-surface.md` 笔 1(kind)与笔 4(缺省 agent)。

| 笔 | 改什么 | 动哪里 |
| --- | --- | --- |
| 1 核心:种类与父子 | `project` 种类、`parentSessionId` / `ordinal`、建会话与删会话校验、折账与卡片与环境多两格、`session.list` 按父过滤;`api.sessions.create / send / status / children` | `contract/session-records.ts`、`session-fold.ts`、`session.ts`、`session/session-sessions.ts`、`session-commands.ts`、`session-index.ts`、`extension/extension-api.ts`,夹具 `ledger-v1` 加一个带父的会话 |
| 2 扩展 project | 两套工具(`project` / `thread` 两个集合)、状态推导、看板环境块、契约 `threads.board` 与用户标完成、信号、叫醒设置 | `extensions/threads/*`、`contract/threads.ts`、名册一行、功能地图 |
| 3 目录压缩 | `history-compact` 多 `strategy` 与 `target` 两格设置、目录生成、按种类选策略 | `extensions/history-compact/*` |
| 4 历史工具 | `history_search` / `history_read`(扫账本;S3-3 换索引) | `extensions/threads/*` |
| 5 两只缺省 agent | 内置 `project`(`tools: project, read`)与 `thread`(`tools: local, thread`)定义;选择规则 = 种类 + 有没有父 | `extensions/agent/*` |

不在这次范围:每线程一个 git worktree、子线程、Job 串接(S2)、没有工作目录的项目、界面。

## 11. 待拍的点

1. 项目 = `project` 种类的会话、线程 = 带父的 `coding` 会话;不另造对象(§1)。
2. 状态只认核心事实与 agent 的声明,不猜;新消息作废旧声明(§2)。
3. 叫醒主 agent 是设置、缺省关;提醒缺省只到界面与看板(§2)。
4. 主聊天按 token 整段滚、滚出去的留程序生成的目录、策略按种类配(§4)。候选:主聊天也用模型摘要。我倾向目录:没有失败模式,细节随时能查。
5. 主 agent 缺省 `tools: project, read`,不带 `write` / `bash`(§5)。
6. 主循环不等线程、Job 不为项目模式而建(§6)。
7. 删项目要先删线程;线程不能开子线程(§1)。

## 推理链(按 `design-reasoning-chain` 十环)

| 环 | 问与答 |
| --- | --- |
| 一 | 今天:一个会话一个 Run,会话之间零联系;扩展不能建会话、发消息、看在飞状态;压缩只有摘要一种 |
| 二 | 大头是主聊天的 token:一个项目聊几百轮,主聊天如果每轮都带着全部历史,窗口撑爆、缓存全丢;线程之间互不影响 |
| 三 | 缓存的精确约束照旧:前缀变一次从那里全部重算 → 滚动必须整段、稀疏;线程状态要可信的精确约束:只有核心事实与显式声明,推断没有 |
| 四 | 项目 / 线程按「是不是一个会话」分 → 都是;状态按「谁知道」分 → 核心两个、agent 两个、缺省一个;再细(线程里再开线程、按文件分线程)今天没有消费者,停 |
| 五 | 开线程是工具调用,当场返回;状态是账本记录;看板是每轮环境块;目录是压缩那一步;叫醒是一条消息 —— 没有一步需要「等」 |
| 六 | 状态推导是纯函数(账本 + 在飞事实 → 状态);目录生成是纯函数(折账 → 文本);核心只多种类、父子、四个 api;产品知识(看板文案、工具、缺省 agent)都在扩展 |
| 七 | 九条不变量各一测试;七行失败表 |
| 八 | 状态变化发信号界面立刻亮;`ext/threads/status` 落账界面与主 agent 看到的是同一份;`session/compacted` 的目录在轨迹里能读 |
| 九 | 否决「线程是新对象」(全是会话已有机制的重复)、「逐轮滚动」(缓存每轮全丢)、「从最后一句推 blocked」(不可信)、「主 agent 等线程」(需要编排,等 Job)、「项目用模型摘要」(有失败模式,细节不可查) |
| 十 | 「loop 是 agent 还是 session 的?」→ 一;「有没有子状态?」→ 四与六(子状态 = 线程的会话账本 + 声明);「Job 是 message 里的?」→ 六(Job 在会话之上,引用不包含) |
