# 桌面界面换到新后端:数据层双轨、推送与补齐、十三笔(S4-b,10-24)

状态:10-24 用户拍定(交接 U54),第 0 笔起逐笔做。拆笔方案由只读代理盘点 `apps/desktop-react/src` 后给出,本文是收拢后的正本。排期原写 5 天,拆出来约 18 天;权限卡从 S4-d 提进来(第 10 笔),藏 B 组归到这里(第 12 笔)。

**判据**:组件不动、只换数据层;新旧两套实现只在一个文件里选一次,组件里没有 `if (next)`;开关关着时界面逐字不变;每笔都能单独审、单独提交;真机门一律离屏、临时 store、临时 user-data-dir、`file` 档钥匙,不连 5175,不碰用户的窗口与数据。

## 0. 先修的一处硬阻塞

新后端的 Hono 服务没有 CORS。渲染层的页面源在 dev 下是 `http://localhost:5175`,打包后是 `file://`(源为 `null`),带 `Authorization` 头去打 `http://127.0.0.1:<端口>` 时浏览器先发预检 OPTIONS,新后端的 `bearerAuth` 对它答 401,fetch 被拦。旧后端按回环源回显 CORS 头(`packages/backend/http-server/http-server-routes.ts` 的 `resolveCorsOrigin`)。S4-a 的门不开窗,所以没碰到。第 0 笔先修。

## 1. 新旧两边差在哪

**新契约没有的**:尾页(第 11 笔补 `session.page`,之前冷载用整份 `session.get`);超过 64KB 的正文与结果(第 6 笔补 `session.blob`);章节标题(不做,目录 rail 只列用户消息);用户锚点与预览页(客户端从折账推);卡片预览行(不做,U54 ④);额度(U48 ④ 以后按家加,读数卡不画那一行);agent 选择、插件命令、页面引用(U48 不要);B 组(技能、AI 提问表单、ACP、检索、语音、生图、待办、音乐、宠物、AI 用的浏览器一侧、AI 操作工作台,藏起来);goal 与协作的 room / dm / swap(已退役);权限的排队与超时事件(新后端没有,超时记在 `permission/answered.by`);「正在压缩」(新后端没有进行中的信号)。

**形状不同**:列表分页(每页最多 200,置顶在前,缺省不含归档),卡片是 `SessionCard`(kind chat / coding / project,多 `spaceId`、`parentSessionId`、`ordinal`、`channel`);账本是 `session.get` / `session.ledger` 加契约的 `fold`;推送是 `/api/stream` 上 `record` / `signal` / `ready` 三种帧,广播所有会话;流式块是 `part.chunk`(按 runId / requestIndex / partIndex 定位、带 seq)与 `tool.output`;发送直接答 `{messageId, runId, steered, queued}` 或具名错误,附件是 `{path}` 引用或 `{name, mime, data}`;模型与思考等级是 `session.configure`(只改这个会话)/ `models.list(spaceId)` / `models.setThinking`(改模型的缺省);读数是 `session.budget`、`cost.session` / `cost.usage` 加 `cost.updated`;手动压缩是 `historyCompact.compact`;@ 文件是 `workspace.files`(后端挑、带拼音与高亮区间、敏感区不列);权限按 requestId 三档 allow / deny / always,always 的说法由工具给(`alwaysLabel`)。

**语义不同**:重试 = 从那条用户消息开新分支,原回答留在原分支(U47 A-2),入参是用户消息 id;消息带 `branchId`,界面要有「正在看哪条分支」;同来源的插话并进当前这一轮作为后一次请求,不同来源的排队(`queuedFor`);在飞的块不落账,断线后用 `inFlight` 补,SSE 没有 id;删除是软删,项目还有线程时拒,正在跑的先中止;chat 会话不能有工作目录,线程跟项目走,有轮在跑时不能换;有没有目录决定 kind;崩溃重拉后端口与 token 都换(U44 ④);忙是每(会话, 分支)一个槽;新增 `notice/posted`(别的会话推来的最终回复、授权、状态或文件)。

## 2. 新旧怎么并存

1. **只有一个事实** `backendKind(): 'legacy' | 'next'`,在 `src/platform/backend-kind.ts`。来源是 `host:connection` 成功那一支多一格 `backend`(`electron/main.ts` 按 `backendNext` 填),不加 IPC 通道,`transport:gate` 的 3 不动;浏览器壳由 vite 的 define 交这一格。
2. **每个业务一层接口、两套实现、一个选择点**:接口按壳的领域说话(`ChatBackend`、`SessionsBackend`、`ModelsBackend`、`MeterBackend`、`CommandsBackend`、`MentionsBackend`);旧实现原样搬进 `*-legacy.ts`;新实现在 `src/data/next/`,每个业务一只类;只在 `src/data/backends.ts` 读 `backendKind()` 选实现 —— 形状是 `chooseBackend({ legacy, next })`,由各业务把自己的候选交进来挑(笔 1 定:这只文件若直接 import 各家实现,会把聊天机器的模块图拖进 `sessions-source`,撞 `expose/store` 的 TDZ);新实现按需构造,只有新实现的业务(新会话列表)也走它。另外许读的只有 `platform/connection.ts`(笔 12 起 `main.tsx` 的启动表改读能力表 `platform/backend-capabilities.ts` 的 `requires`,不再读 `backendKind()`,白名单从三处缩成两处)。
3. **聊天那一刀**:`chat-source.ts` 的注册表、停靠池与 hooks 留在原文件,消费者不动;`ChatSource` 接口去掉 `handleEvent` / `handleStream` / `handleReconnect`(各实现自己的进料),新接缝 `ChatBackend { createMachine(sessionId, registry), attach(roster), detach }`(`data/chat-backend.ts`,笔 1 已立):`roster = { find, live }`,重连时要逐台遍历活着的机器;`registry` 是机器回头找注册表办的几件事(起底前等推送接上、换当前会话、重置、一轮跑完广播);新机器输出同一份 `ChatSourceState`,消息由纯函数 `folded-view.ts` 换成 `ProjectedMessage`(U14 允许「长得像旧形」),按 `FoldedMessage` 对象身份记忆,`assemble` 那层的 WeakMap 缓存照旧命中。
4. **防分叉**:一条单测扫源码,`backendKind(` 只许出现在上面两处(零基线);`*-legacy.ts` 冻结,只修 bug,新行为只落在新实现上;共用的纯函数(乐观条认领、跟随、assemble、呈现器)两边都用。三条写进 `apps/desktop-react/CLAUDE.md`。S4-e 删 `*-legacy.ts`、`backends.ts` 的岔口与旧 port,再把 `data/next/` 用 `git mv` 平移回 `data/`。
5. **为什么不只换 client**:旧机器的折叠器、水位、事件判据都是旧词汇写的;只换 client 就得把新记录翻成旧事件,这是 U14 不要的,S4-e 还得再重写一遍。

新会话列表(§5)是例外:它是新设计,只接新后端;开关关着时照旧是旧的树。

## 3. 16ms 合批与补齐

- **合批放在信号源头**,不放 SSE 层(排期原文写「SSE 加」,改了):`provider-call/provider-call-stream.ts` 每个开着的块一只 `SignalBatch`(`signal/` 已有,16ms,`tool.output` / `terminal.output` 同一条规矩);块结束和出错时先 flush 再记 `part/end`,所以同一条连接上一个块的最后一帧一定先于它的 `part/end`。`inFlight` 记「已经发出去的文字」与最后一批的 `seq`,契约 `inFlightSchema` 每个块加 `seq`。放在 SSE 层的话 `http-server` 就得认识各信号的名字与合并规则,核心点名能力;放源头 CLI 也受益,`stages.observe('part.chunk')` 照旧逐段观察。
- **后端先登记流、再写 `ready`**:今天的 `serveStream` 写完 `ready` 才登记,中间那一小段追加的记录会丢。
- **客户端补齐**:一条全局 `/api/stream`,不带 `?session`。记录按本账的 `lastSeq`:正好接上就折,不大于 `lastSeq` 就丢,跳号就发 `ledger({after: lastSeq})`;同一会话同时只有一发在飞,期间到的帧先攒着,回来按序排空。每收到一次 `ready`,在场与停靠池里的机器各补一次;有在飞回复的再问一次 `inFlight({branchId})`,把块的文字与 `seq` 换成后端那一份,之后的帧不大于已知就丢、接上就接、跳号再问。块结束时后端先把它从 `inFlight` 删掉、再记 `part/end`,中间几毫秒两边都看不到它:补齐时在飞表里没有、账本里也还没有的块,客户端保留手里已有的文字,等 `part/end` 记录或这一轮收场再换(笔 0 交回时确认的现状,不改后端顺序)。`?after=` 只留给 CLI 回放单个会话。
- **后端换了地址**(U44 ④):新客户端订 `host:backend-state` 里的 `connection` 那一格,换一只 `Transport`,流重连到新地址,`ready` 之后走同一套补齐。

## 4. 拍定的界面行为(U54)

1. **分支**:只在发生分叉的那条用户消息下画「‹ 2 / 3 ›」;打开会话落在最近有动静的分支;每条会话在本机记住上次看的分支。
2. **「改了再发」** S4-b 不加,只保留旧的「复制 / 重试」,以后单独加。
3. **选目录**:由列表的模式决定新建什么(§5),聊天会话不再有「选目录」那颗药丸;编程会话照旧能换目录,跑着时灰掉。
4. **会话卡片的预览行**不做,以后另设计;卡片只有标题与时间。
5. **目录 rail** 只列用户消息,不做章节标题;要不要做成扩展以后另拍。
6. **会话列表重做**,见 §5。
7. **别的会话推来的通知**:复用 ACP 提醒那一种系统行,按时间插在消息之间,点一下跳到来源会话。
8. **权限卡**提到 S4-b(第 10 笔):coding 会话里每条 bash 都先问,没有卡这类会话会一直停在等卡。

## 5. 新会话列表

用户说现在的列表「使用体验非常差」,最难受的是**两层分组叠在一起**:左边一条范围栏(全部 / 协作 / 无项目 / 各项目),右边又按今天、昨天分节,看一眼要对两层。新列表只留一层分组。

- **两种模式**:侧栏顶上「聊天 | 编程」两段切换;两种模式各记各的上次打开;新建跟着模式走 —— 聊天模式新建聊天会话,编程模式新建先选目录。
- **聊天模式**:只列聊天会话,一张列表。
- **编程模式**:上面「项目」一节,每个项目一行、不展开,某个线程卡住或在等同意时项目那一行亮一个点;下面「会话」一节,不属于任何项目的编程会话,按最近活动排。
- **线程只在项目里**:侧栏完全不出现线程。打开项目 = 主聊天,顶带右端一枚看板开关;看板住在右边一条能收没的抽屉里(每个线程的状态、卡住的原因与时长,`project.md` §2–§3),点一个线程抽屉整页翻到那个线程(它自己的过程、状态块、回复框),主聊天始终不被替换;主聊天里 AI 开的线程画成一张「开了线程」工具卡,点一行同样把抽屉翻到那个线程(U60,取代笔 5b 的看板一列与「← 项目名」线程顶带)。
- 界面暂不提供「新建项目」,先从 CLI 建。
- 走比稿流程:先出一张能点的样例页给用户比,候选台台能选,定了再接新后端(第 5 笔)。

## 6. 十三笔

| 笔 | 做什么 | 估时 | 开关开着之后新能用的 |
| --- | --- | --- | --- |
| 0 | 后端先行:CORS、流先登记再 `ready`、`part.chunk` 源头合批与 `inFlight` 带 seq、分支链挪进契约 | 1 | 窗口连得上 |
| 1 | 纯搬家:聊天与列表的接缝(`split:prove` 证) | 0.5 | 无 |
| 2 | 第一条路 | 2 | 借旧列表:列表第一页、新建、打开、发一句、流式、停止 |
| 3 | 新账本的真店规模夹具与五个数 | 1 | 一张数字表 |
| 4 | 断线、重拉、按 seq 补齐 | 1.5 | 崩溃、断网、「重启后端」后自己接上 |
| 5 | 新会话列表(先样例页比稿,再接新后端) | 2+ | 两种模式、项目、改名 / 置顶 / 删 / 归档 / 换目录、空间 |
| 6 | 消息流补全(可拆 6a / 6b) | 2 | 工具卡、大内容、折痕、通知、插话、排队、失败 |
| 7 | 重试与分支 | 1.5 | 重试、分支来回切 |
| 8 | 输入框:模型、思考、读数 | 1.5 | 药丸、读数环、花费 |
| 9 | 输入框:命令、@ 文件、附件 | 1.5 | `/new` `/cd` `/compact`、@、附件 |
| 10 | 权限卡 | 1 | coding 会话里能跑 bash |
| 11 | 真店规模达标 | 2 | 大会话在预算内 |
| 12 | 藏 B 组、浏览器壳 | 1 | 没有点了会报错的东西 |

**所有真机门共用**(第 2 笔写进 `apps/desktop-react/scripts/lib/next-desktop-harness.mjs`):先 `npm run electron:build`;Electron 走屏外档 `ONETHING_GATE_OFFSCREEN=1`;`ONETHING_BACKEND_NEXT=1`、`ONETHING_NEXT_STORE_PATH=<临时目录>`、`ONETHING_NEXT_PROVIDER=fake`、`ONETHING_NEXT_CREDENTIALS_KEYRING=file`;临时 `--user-data-dir`;vite 另挑端口,不是 5175;输入一律走 `page.evaluate` / CDP;`finally` 里收掉自己起的进程。每笔照跑旧档的 `gate:chat` / `gate:sessions` 等,证明开关关着时逐字不变。

### 笔 0 后端先行

- `http-server/http-server.ts`:在 `bearerAuth` 之前挂 Hono 自带的 `cors`,放行回环源与 `null`,头 `authorization` / `content-type`,方法 GET / POST / OPTIONS,SSE 应答也带;`serveStream` 先登记再写 `ready`。
- `provider-call/provider-call-stream.ts`:按 §3 合批,`inFlight` 带 `seq`;契约 `inFlightSchema` 每个块加 `seq`。
- 新 `packages/contract/session-branch.ts`:`session/session-model-view.ts` 里的 `messagesOnBranch` 与分支链判据挪过来,后端改为引用它,两边算同一条分支。
- 测:预检答 204 且带 `access-control-allow-origin`,SSE 也带;假服务商连吐 50 段 → 帧数被压下来、拼起来逐字相等、最后一帧先于 `part/end`;中途读 `inFlight` 再接上 seq 更大的帧 = 全文;流打开到 `ready` 之间追加的记录收得到;`session-branch` 用 `__fixtures__/ledger-v1/compact-branch-meta` 的金样。
- 门:`next:gate`、`typecheck:next`、`test:next`、`next:smoke`。

### 笔 1 纯搬家

`createChatSource` 那台机器搬到 `data/chat-machine-legacy.ts`,收窄 `ChatSource` 接口,立 `ChatBackend` 接缝;`sessions-source.ts` 的取数与推送判据经 `data/sessions-backend.ts`,旧实现搬到 `sessions-backend-legacy.ts`。`bun run split:prove` 证纯搬家。门:壳 `typecheck / lint / test / ui:consume`,旧档 `gate:chat`、`gate:sessions`、`gate:continuity`。

### 笔 2 第一条路

- `HostConnectionResult` 加 `backend` 一格(`electron/host-connection.ts`、`electron/main.ts`、`src/platform/connection.ts`);新 `platform/backend-kind.ts`;新后端下探针换成 `backend.status`,不造旧 client,`onethingClient()` 当场拒一句固定的话(没藏起来的旧面板被点也不去打 404)。
- `src/data/next/`:`next-connection.ts`(只引 `@onething/client-next` 的 client 与 transport 两个子路径;总入口带 `node:fs`,不许引)、`next-stream.ts`(类 `NextStream`,一条流,记录按会话分发、信号按名字分发,断了退避重连,状态接 `connectionStatus()`)、`session-list-next.ts` 与 `card-summary.ts`(只拉第一页;不认识的会话或 `session/created|renamed|deleted|pinned` 1 秒内合并重拉;新建调 `session.create`)、`chat-machine-next.ts` 与 `folded-view.ts`(打开用 `session.get` 只取根分支;契约 `fold` 逐条折,接不上整份重来,笔 4 换掉;`part.chunk` 进在飞表按帧推屏;发送先铸 `messageId` 挂乐观条,具名错误当场把那一条变失败;停止调 `session.abort`)、`data/backends.ts`。
- `main.tsx`:agents、models、theme、shell resources、agent notices、credentials lock、workspace load 这几项新后端下不起。
- 门的放行:`old-import-gate` 与 `headless-boundary-check` 只放行 `apps/desktop-react/src/data/next/**` 引 `@onething/contract/*` 与上面两个子路径,仍禁 `@onething/backend-next`、总入口与 `discovery`;自检夹具各加一条。壳 tsconfig 的 `lib` 需要时补 `DOM.AsyncIterable`。`apps/desktop-react/CLAUDE.md` 写上 §2 的三条规矩。
- 测(壳 vitest):`folded-view`(吃 `ledger-v1` 金样,形与身份稳定)、`chat-machine-next`(假 fetch 喂 `Transport`)、`next-stream`、`card-summary`、`backend-kind` 白名单。
- 门:壳四件、`boundary:gate`、`next:gate`;新离屏门 `npm run gate:next-chat` 进 verify:预建两条会话出现在侧栏 → 点开看到历史 → 发「hi」流式期间在长、最后是 `echo(1): hi` → 新建会话发一句列表多一条 → 发 `!hang` 后点停止收成中止。

### 笔 3 真店规模夹具与五个数

`apps/desktop-react/scripts/lib/seed-large-ledger-next.mjs` 直接写新格式的账本与 blobs(400 条消息、900 次工具调用、账本不小于 50MB,写完用契约 `foldAll` 自检);假服务商的 `!stream <字数> <毫秒>`(按后端时钟一次吐一个字,只动 `extensions/fake-provider/`)笔 0 已提前加了;新门 `gate:next-chat-layout`(dev 与 `--prod` 两档)量壳 CLAUDE.md 第 5 轴五个数(点击当帧 ≤ 16ms、池命中上屏 ≤ 100ms、冷载首屏 ≤ 300ms、来回切 ≤ 50ms、流式期间零个 ≥ 50ms 的长帧)与后端「第一次打开这条会话」的用时;达不到的格写进 `TRANSITIONAL`,每行写退场判据。从这一笔起每笔派工都带这个夹具与五个目标数。

### 笔 4 断线、重拉、补齐

§3 那套写进 `next-stream.ts` 与 `chat-machine-next.ts`;`next-connection.ts` 订 `host:backend-state.connection`,地址换了就换 `Transport`。后端死在一轮中间时,重拉后的后端自己记 `run/end failed`(`endInterruptedRun`),补齐时收到。门加两条:流到一半按发现文件的 pid `kill -9` 后端 → 监督件重拉 → 界面连到新端口 → 那一轮显示失败 → 再发一句能回;CDP 断网 1 秒再恢复 → 最终文字与账本里 `part/end` 的文字逐字相等。

### 笔 5 新会话列表

先按 §5 出样例页比稿;定了再做:分页拉齐(先上第一页,其余空闲时补)、卡片 meta 用契约 `fold` 折(与后端 `session-index.ts` 同一个函数);改名 / 置顶 / 删 / 归档 / 换目录就地更新,错误码按一张中英对照表转人话,没有对照的退回后端原话;项目一行亮点读 `threads.status`;空间切换器读 `spaces.list`;项目里的看板抽屉与「开了线程」卡(U60)。门:`gate:next-chat` 加两种模式、改名、置顶、删、项目与线程、切空间;布局门量 500 张卡。

### 笔 6 消息流补全

- **6a 工具卡与大内容**:工具 part 换成 `ProjectedToolCall`(状态、结果、两条记录相减得用时);`tool.output` 只留尾巴作 `progress.outputTail`;结果带 `fullBytes` 时「看全文」走 `session.toolOutput`,答 `cleared` 就说「完整输出只在对话进行中保留」;后端补 `session.blob {sessionId, hash}`;`read` / `write` / `bash` 三个呈现器照用。
- **6b 折痕、通知、插话、排队、失败**:压缩折痕读 `fold.compactions`;上下文更新折痕 = 相邻两轮 `run/start` 的 `environment.blocks` 按 key 做差;通知按 seq 插在消息之间(§4 ⑦);插话画在它被并进去的那次请求之前,拆出来的续写消息 id 确定为 `<runId>#<requestIndex>`(10-24 U55 起改读契约的分支时间线 `branchTimeline`:每一步按记在 `request/recipe` 上的读点 `readThrough` 摆,不再记 `steeredInto`、不再单独挪 `inRunOrder`);`ProjectedMessage` 落成壳自己的类型 `data/chat-view-types.ts`。
- 门:契约改动过 `next:gate` 与 `test:next`;`gate:next-chat` 加 YOLO 会话跑 `!tool bash` 看到实时输出与结果、`!stream` 期间插一句插话在原位置;布局门量 900 张工具卡。

### 笔 7 重试与分支

(12-27 改:本机不再记看哪条分支,打开总是当前对话,发送不带 `branchId`,旧版本只能看、要先「恢复这一版」;正本 `request-composition.md` §5.1。以下是当时的写法。)`session-view-state.ts` 每条会话多记「看哪条分支」(本机);机器按分支取消息,忙不忙看这条分支;重试调 `session.retry({messageId: 这条回答的 userMessageId})` 并当场切到新分支,`retryPending` 闩保留;发送带当前分支的 `branchId`;停止照旧停整条会话;分支控件按 §4 ①。门:点重试 → 出现 ‹2/2› → 切回 1 看到原回答 → 在 1 上接着聊。

### 笔 8 模型、思考、读数

`data/next/session-task-next.ts` 读 `task.describe`,收到 `task.changed` 重读;模型抽屉吃 `models.list`(换成现有 `ProviderOption` / `CatalogModel` 形),切模型与档位都是 `session.configure`(12-14 起会话里改档位只影响这个会话;还没建会话的草稿里改的是模型的缺省,`models.setThinking`);读数:上下文 = `session.budget` 比模型卡的 `contextWindow`,花费 = `cost.session`,`cost.updated` 来了就地更新,额度那一行不画。门:切到 `fake-counted`、选「高」、发一句,账本里的模型对、读数有数;旧档 `gate:composer-drawer` 照跑。

### 笔 9 命令、@ 文件、附件

命令表每行自述 `requires`(契约 id),后端没挂那份契约就不列;内置 `/new`、`/cd`、`/compact`(在飞时 pending,错误码转人话);以后扩展的 `/` 命令就是表上多一行。@ 文件吃 `workspace.files`,高亮用 `match.ranges`,聊天会话写一句「这条会话没有工作目录」。附件:有路径的按 `{path}` 引用,粘贴的截图按字节;拿路径在 preload 暴露 `webUtils.getPathForFile`(不是 IPC 通道);发送前按模型卡的 `inputs` 判断收不收得了;气泡预览走 `workspace.attachment`(「文件已不在」一种标记;「发送后改过」2026-12-03 去掉 —— 后端只拿前 256KB 比 sha256,256KB 以上的非图非 PDF 附件会恒报改过)。视频有路径时在气泡里写成一行 `[名字](路径)`。门:聊 5 轮后 `/compact` 出折痕;@ 一个文件再拖一张图,账本里两条附件、其中一条是引用。

### 笔 10 权限卡

车道:`fold.permissions` 里 `decision` 为 null 的就是待答卡;卡的说法与 `alwaysLabel` 用 `pendingPermissions` 查(卡出现时与 `permission/*` 记录到达时对一次账,同一会话同时一发;查回来之前不上屏,免得第三颗键事后插进来挤开「拒绝」),后端不改。三颗按钮:允许一次 / 拒绝 / `alwaysLabel`(有才画);收尾都靠 `permission/answered` 记录,别处(CLI、渠道)答掉的也一样;没有 `toolCallId` 的卡挂在这一轮末尾。门:普通会话跑 bash → 出卡 → 允许 → 有结果;点「以后不问」后第三次不再出卡;卡站在屏上时跑一遍 axe。

### 笔 11 真店规模达标

后端:`session.page {sessionId, branchId?, before?, limit}` 从内存里那份折账切片,不读盘;`ledger({after})` 改从每条开着的会话在内存里留的最近 N 条记录答(今天每次整本读再筛,`storage/storage-ledger.ts` 的 `read`);笔 3 若量出「第一次打开」是大头,另开一单做折账检查点。壳:冷载走 `page`(24 条),接上 `hasMoreBefore` / `loadOlder`;契约 `fold` 遇到手里没有的消息是恒等的,部分折账上增量照样成立。门:`gate:send-flow` / `tail-jitter` / `stream-geometry` 各加 next 档,清空 `TRANSITIONAL`,布局门进 verify。

### 笔 12 藏 B 组、浏览器壳

`platform/backend-capabilities.ts`:新后端下的可用集合 = `backend.status.contracts`,旧后端全有;`stage/items.ts`、`content/settings/pages.tsx`、输入框条带表每行自述 `requires`,B 组在新后端下自然不画,`main.tsx` 的启动项也改读这张表;`vite/dev-api-proxy.ts` 认新后端的 store,转发 `/api/*` 与 `/api/stream`。门:B 组的瓦一块都不在;`gate:web-shell -- --next`。

## 7. 新后端要补的

| 补什么 | 笔 |
| --- | --- |
| CORS(硬阻塞) | 0 |
| 流先登记再 `ready` | 0 |
| `part.chunk` 源头合批;`inFlight` 带 `seq` | 0 |
| `session-branch.ts` 进契约;排队摆放进契约 | 0 / 6 |
| 假服务商 `!stream` | 0(原排 3,提前) |
| `session.blob`;插话摆放(U55 起为 `readThrough` + `branchTimeline`) | 6 |
| `permission/asked` 带 `alwaysLabel`(笔 10 改用 `pendingPermissions` 查,不需要了) | — |
| `session.page`;`ledger(after)` 走内存段 | 11 |
| 可选:压缩进行中的信号;bash 结果里结构化的退出码;`toolCall/call` 的大参数也按 64KB 移进 blob | 6 / 11 |

## 8. 风险

- **交互预算**:整份 `session.get` 带所有分支、每轮环境块、扩展原始记录与工具全参数;后端第一次打开整本读折,`ledger(after)` 每次整本读。笔 3 先量、带退场判据挂过渡值,笔 11 达标。
- **停靠池**:新流全局广播,停着的 8 台机器都照收照折,契约 `fold` 每条记录拷一次消息数组,要量;吃不消就让停靠的机器只记 seq、切回来补齐。
- **身份稳定**:`folded-view` 按 `FoldedMessage` 对象记忆;`fold()` 每条记录换一个 `meta` 对象,组件不订整份 meta;续写消息 id 确定,滚动锚点与列表 key 才稳。
- **广播量**:`run/start` 带整份环境块,`request/recipe` 带整列消息哈希,400 条消息的会话每次请求几十 KB;笔 3 量,超了给流加「只要这几类记录」的参数。
- **契约进渲染层**:zod 进包(压缩前约 50KB);`client-next` 总入口由门钉住不许引。
- **两套代码**:冻结规矩与白名单单测;`next-stream.ts` 的模块级流配 `import.meta.hot.dispose`。

## 9. 陌生能力演练

- 笔记扩展(U45)要在聊天里给它的 `ext/notes/*` 画一行:扩展自己的模块、壳里它那一种行(`content/segments/kinds/`)、`folded-view` 的扩展记录登记表一行、瓦表一行 `requires: 'notes'`;流模块、机器、外壳零改动。前提:笔 6 起 `folded-view` 读 `fold.ext` 只经登记表。
- `git.changed` 刷改动面(S4-d):改动面自己的取数里一行 `onSignal('git.changed')`,流模块按名字分发、不认识任何信号。
- 某只扩展登记 `/translate`:扩展的契约加命令表一行,输入框零改动。
