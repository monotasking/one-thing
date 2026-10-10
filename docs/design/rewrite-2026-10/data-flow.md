# 数据流重新设计:从界面到账本只走一条看得见的路(2026-10-09,设计稿,未开工)

> 起因:用户 10-09 说「前端一条数据经过很多弯弯绕绕才到 RPC,追踪不到底;前后端的数据交互需要一个统一的协议;
> context update 的链路有问题;事件驱动模型似乎前端也在用 emit;事件与订阅的链路有问题;后端引入了很多我讨厌的概念,
> 接线之类;provider 不像基类加子类,只像 interface」。本篇先把五条真实数据的旅程逐跳摸清(证据全在文末附录),
> 再给设计。**只读代码,未改一行;拍板前不动手。**
>
> 读法:每一节的前两三句就是结论,不看代码也能懂;file:line、跳数表、形状转换表、追丢点清单统一放在文末「附录:证据」。
> 文中路径都是仓库相对路径。

## §0 一句话与分期总览

**一句话**:今天一条数据从界面到账本再回到屏幕要走四十多跳、换十九次形状,病根不是「跳多」,而是**命令与事件混在同一条总线上、
同一件事有两种线上形状、事件名散落成十几处裸字符串、装配靠八十多只模块级「先装后用」的槽**。治法是把线上形状收成**命令 / 查询 / 事件三种**,
每种只有一个信封、一套序号、一处清单;壳里每个动作只有一个函数;后端装配靠构造参数,不靠槽。

**分期总览**(每期能单独回退;「用户能感觉到什么」缺省是「没有变化」,有变化的在 §6 列给用户选):

| 期 | 做什么 | 动哪里 | 能否单独回退 | 用户能感觉到什么 |
| --- | --- | --- | --- | --- |
| P0 清死路、改名 | 删没人走的路(七条旧 SSE 路由、`hooks.after*`、`permission:timeout`、四只旧 provider 文件),把同名不同物的类改名 | `http-server/`、`backend.ts`、`event/`、`provider/vendors/` | 能 | 没有 |
| P1 命令离开事件总线 | 会话命令改成普通 RPC 方法,直接调引擎、等真实结果;总线上只剩事件 | `shared/ipc/session-command.ts`、`session/session-client-api-commands.ts`、`agent-loop-stream-engine.ts`、壳 `chat-port.ts` | 能 | 发送失败当场在气泡上看到(今天要等流报错) |
| P2 事件一个信封、一套序号 | SSE 只剩「账本事件」与「信号」两类帧;序号只用账本 seq;事件名在契约里只写一份,SDK 全部有类型,壳零裸字符串 | `shared/events/`、`http-server-routes.ts`、`backend-client/`、壳 17 只 port | 能 | 没有 |
| P3 流式正文只走一条路 | 退役没有序号的 `session:stream` 分片,改发与账本同名同形的 `assistant/chunks` 小批 | `event/event-stream-coalescer.ts`、`event-ui-stream.ts`、壳 `chat-source.ts` / `stream-water.ts` | 能(开关已在) | 没有(打字机节奏不变) |
| P4 壳数据层压扁 | 每个动作一个函数,删 port 那一层,测试缝只留「假传输」一处 | `apps/desktop-react/src/data/*-port.ts`(约 30 只) | 能 | 没有 |
| P5 context update 六病 | 去重账与模型眼睛同源、trace 看得见、编辑重发不撞键、eval 与真路径同函数、压缩锚点一处 | `engine/engine-session-turn-context.ts`、`agent-loop/agent-loop-turn-context.ts`、`session/trace/` | 能 | 轨迹面板多一行「上下文更新」 |
| P6 后端概念减负 | `configure*/reset*` 改成构造参数;删装配钩子;「名册 / 登记表 / cordis」三个词收成两个 | `backend.ts`、各功能的 `configure*` | 分批能 | 没有 |
| P7 provider 一家一个对象 | `manifest` 与 `runtime` 合成一只 `Vendor` 对象,名册只剩一张,`dialect` 从字符串改成对象引用 | `provider/vendors/`、`provider/provider-factory.ts` | 能 | 没有 |

依赖:P1 → P2 → P3 顺序做;P4、P5、P6、P7 互不依赖,可并行,也可以单独先做。

## §1 摸底结论

### §1.1 五条旅程概览

一条消息从按下发送到回复上屏要走 45 跳、换 19 次形状;其中真正「做事」的只有六七跳,其余是层与层之间的转手。
最长的转手段在壳里(composer → store → sink → chat-source → dispatch → port → client → transport,10 跳才出网),
以及后端「RPC 处理函数 → 事件总线 → 引擎订阅」那一段 —— 命令被扔上总线再由引擎捡起来,RPC 在引擎开始干活之前就答了 `success:true`。

| 旅程 | 跳数 | 形状转换 | 追丢点 | 一句话病 |
| --- | --- | --- | --- | --- |
| ① 发一条消息 | 45 | 19 | 24 | 命令走总线、RPC 应答不等引擎;流式正文有两条平行路靠字节匹配对齐 |
| ② 改语义召回开关 | 23 | 9 | 8 | 负责这个开关的数据源根本不订 `settings:changed`,另一扇壳看不到;`settings:changed` 一个名字两种载荷 |
| ③ context update | 首发 9 + 回放 4 | 8 | 6 | 去重账与模型实际看到的历史不同源(goal 会话会漏发);trace 看不到;两套回合尾块 |
| ④ 工具授权 | 22 | 8 | 3 | 待答卡两个来源(事件 + 查询);应答走 `emit` 拿不到真实结果;`mcp_consent` 卡无超时 |
| ⑤ 会话列表 / 切换 | 11 / 12 | 6 / 6 | 8 | 列表增量 = 整份重拉;切换不经 `?after=` 回放,靠断号重折 —— 这条其实是对的 |

(逐跳表见附录 A–E。)

### §1.2 用户六条逐条对上

| 用户的话 | 是真病还是误会 | 病根一句话 |
| --- | --- | --- |
| 1 前端一条数据弯弯绕绕才到 RPC,追踪不到底 | **真病** | 壳里每个功能都有 port(接口)+ source(状态)+ kernel(取数原语)三层,外加 composer 自己的 store / sink 两层;port 层是为了可测,但每个功能各造一只,10 跳里有 6 跳是「可替换持有器」或「按 id 查表」,F12 到那里就断 |
| 2 前后端需要统一协议 | **真病** | 今天有 13 种线上形状(附录 F),同一件事常有两种:命令既是 RPC 又是总线事件;待答卡既推又查;`settings:changed` 总线上带 `changedKeys`、SSE 上带整份设置;七条旧 SSE 路由与八条 REST 路由只有手机端在用 |
| 3 context update 链路有问题 | **真病,六处** | 去重账读的是账本原始消息,模型看到的历史被另一处过滤过(goal 会话漏发);落账的事件 trace 不折、请求指纹不盖尾块;进程内 `decided` 集合与编辑重发撞键;草稿纸尾块是第二套「每回合尾块」,不进账本;eval 回放只认字符串正文;压缩锚点三处各算 |
| 4 事件驱动模型似乎前端也在用 emit | **一半误会** | 壳里 5 处 `.emit(` 全是**命令**(叫后端做事、要应答),名字叫 emit 是因为后端真把它 `eventBus.emit` 上了总线。壳自己没有事件总线,22 处 listeners-Set 只是 React 的「变了,重渲」信号。真正该指的是**后端把命令与事件放进同一条总线、同一个序号空间、同一条 SSE** |
| 5 事件、订阅的链路有问题 | **真病** | 一条事件到屏幕经 7 层;SSE 的 `?after=` 回放对桌面壳**从来没生效过**(壳订的是 `*` 全部会话,服务端只对指定会话回放);后端重拉后序号从 0 重计,`after` 失效;命令帧被广播给所有客户端再被静默丢弃;SDK 只给 3 个帧名做了类型,16 种全局事件在壳里全靠裸字符串挑 |
| 6 后端概念多、接线多;provider 只是 interface | **概念多是真病;provider 一半误会** | 必须先懂的概念 22 个,其中 4 组是「同一件事两套机制」(宿主能力注入有四条路;装配钩子没人用;名册 / 登记表 / cordis 三个词;`GenericEventBus` 与 `EventBus` 同名不同物);`configure*` 86 只、`reset*` 72 只。provider 在服务商那一层确实是「填表 + 组合」,但往下一层是真继承(`BaseAgentProvider → HttpAgentProvider → 四只 Wire`,17 只 ThinkingWire 子类);不给每家造子类是 `provider-oop-2026-08.md` 明文拒绝过的 |

### §1.3 协议盘点结论

前后端之间今天有 13 种交互形状,但 React 壳真正在用的只有 5 种:RPC、SSE 的会话事件、SSE 的流分片、SSE 的全局事件、Electron 的三条 IPC 口。
另外 8 种(七条旧 SSE 路由、八条 REST 路由、手机端的 `/api/sessions/:id/events`)是 Vue 时代或手机端留下的。
同一件事两种形状的有 9 组,最要紧的三组:命令同时是 RPC 和总线事件;待答卡同时推和查;`settings:changed` 一名两形。
(清单见附录 F。)

### §1.4 前端 emit 的结论

壳里没有事件总线。`sessionCommands.emit` 是 RPC 域 `session-command` 的唯一方法,它发的 11 种 `command:*` 都是命令。
壳 → 后端唯一真正的「事件」是 `resources.emit`(壳认领的 `workbench:` 命名空间向后端**报事实**)。
用户的直觉有一半对:前端确实在**间接驱动**后端的事件总线,因为后端把命令当事件处理。改掉后端那一步,前端的 `emit` 自然就改名成 `send` / `abort` / `respond`。

### §1.5 事件与订阅链的结论

一条会话事件从后端 `emit` 到屏幕经 7 层(总线 → 门面 → SSE 处理 → 合批器 → SDK 传输 → SDK 枢纽 → 壳)。
丢与重的真实情况:桌面壳对会话正文的一致性**不依赖** SSE 回放,依赖「断过就整份重折」(账本 seq 断号 → `listRaw` 重拉),这条是对的、该保留;
真正会丢的是全局事件(终端输出、壳命令、额度推送)和没有序号的流分片;真正会重的是命令帧(广播给每个客户端)和终端 attach 回放与推送重叠(壳已按 seq 去重)。
事件名的清单:契约里 4 份正本,SDK 类型表只登记 3 个帧名,壳里散落 12 处以上裸字符串和 2 张派生表。(逐层表见附录 G。)

### §1.6 后端概念负担的结论

读后端要先懂 22 个机制级概念(附录 H 逐个列了「解决什么、在哪、几处用、能不能删」)。
能直接删的:装配钩子 `hooks.after*`(生产零使用);能合并的:四条宿主能力注入路收成「端口表一条 + 构造参数」;
该改名的:`GenericEventBus / EventBus`、`GenericStreamChannel / StreamChannel`、`GenericRingBuffer / RingBuffer` 三对;
要拍板的:cordis 只为「自进化」一只功能活着,留不留看那只功能。

### §1.7 provider 结构的结论

服务商一层是「两张表 + 一份配方」:`<id>-manifest.ts`(纯数据)、`<id>-runtime.ts`(可选钩子)、`<id>-dialect.ts`(把策略对象拼成一份 Dialect)。
往下一层是真继承:4 只 Wire 类继承 `HttpAgentProvider`,管线写死在模板方法里;17 只 ThinkingWire 子类。14 家里 6 家的 dialect 不到 40 行,就是填表。
改成「每家一个子类」会得到 6 个空子类和 3 个三百行的大类,不会更好读;今天真正难读的是**一家的信息分在两张表、两只名册、三处登记表**,
读者要在五处拼出「这家是什么」。治法在 §4.4:一家一个 `Vendor` 对象,名册一张。

## §2 原则(每条都能写成门)

先说一句总的:下面七条都在说同一件事 —— **一条数据从壳里的一个名字出发,F12 能一路跳到账本,中间不经过字符串键、不经过可替换的槽、不换第二种形状**。
每条后面写明用哪道门守;没有门的原则不算数。

| # | 原则(人话) | 门 |
| --- | --- | --- |
| R1 | **一个动作一个入口**:壳里每个动作只有一个函数;线上只有一种信封(`POST /api/rpc`);不再有 REST 路由与 Proxy 式调用 | `transport:gate` 现有棘轮降到零;新增:REST 路径(`/api/sessions`、`/api/streams`、`/api/permissions`、`/api/search`)在 `http-server-routes.ts` 之外零命中(手机端迁走前豁免它自己的文件) |
| R2 | **命令不走事件总线**:总线载荷类型只有 `SessionEvent`;引擎不再 `onAnySession('command:…')` | 类型:删掉 `SessionBusMessage` 联合;`boundary:gate` 加一条「`packages/backend` 非测试源码零出现 `onAnySession(SESSION_COMMAND_TYPES`」 |
| R3 | **事件名只写一份**:事件类型与载荷在契约文件里声明,SDK 的事件表由契约生成,壳与主进程零裸字符串 | 新门 `event-names:gate`:`apps/desktop-react` 与 `packages/backend-client` 非测试源码里 `events.on('` / `frame.name === '` / `event.name === '` 带字面量零命中(零基线) |
| R4 | **一条数据一种序号**:会话里只有账本 `seq`;SSE 帧的 `id:` 就是它;后端重拉不重计 | 测试:`http-server-sse.test.ts` 断言 `id` 等于 `record.seq`;壳 `chat-source` 删掉 `envelope.sequence` 的读法 |
| R5 | **查与推同形**:同一件事「查」的应答类型与「推」的事件载荷是同一个类型或它的补丁(`Partial`),不许一名两形 | 契约:`defineRouter` 加 `events` 一格,事件载荷类型从契约里引;`settings:changed` 只剩一种形状 |
| R6 | **壳里不用字符串键查表、不用 `as unknown as`**:按会话找 source 用 Map 可以,但对外只暴露一个函数;契约类型一路带到组件 | 新棘轮 `shape:gate`:`apps/desktop-react/src/data` 与 `packages/backend/http-server` 里 `as unknown as` 与 `as never` 的处数只许降 |
| R7 | **装配期注入用构造参数**:只在装配时给一次的东西走工厂入参;模块级 `configure*/reset*` 只留给「宿主独有能力」(端口表那 15 格) | `assembly:gate` 扩一格:`export function configure` 的只数只许降(今天 86) |

## §3 统一协议

一句话:**线上只有三种东西 —— 命令(请你做)、查询(请你答)、事件(告诉你发生了)**。命令与查询走同一个 RPC 信封,事件走同一条 SSE;
事件再分两类:**账本事件**(落了盘、带 seq、能从账本补)与**信号**(没落盘、不带 seq、断了就靠查询恢复)。
今天已经有 RPC 信封与 SSE 这两条管,改的是「装什么、怎么编号、怎么补」,不是换管。

### §3.1 目标形状

| 类 | 方向 | 信封 | 序号 / 补发 | 错误 |
| --- | --- | --- | --- | --- |
| 命令 | 壳 → 后端 | `POST /api/rpc {domain, method, payload}`(不变);应答 `{ok:true, data} \| {ok:false, error:{code, message, details?}}` | 无序号;应答就是结果(等处理函数跑完,不是「进了总线」) | `code` 改成**必填**:处理函数抛的错按类映射成 code(`busy` / `not-found` / `denied` / `invalid` / `internal`),壳按 code 决定文案 |
| 查询 | 壳 → 后端 | 同上 | 无 | 同上 |
| 账本事件 | 后端 → 壳 | SSE 帧 `id: <seq>` `event: ledger` `data: {sessionId, record}`;`record` 就是 `events.jsonl` 那一行 | `seq` 是账本序号;`?after=<seq>&sessionId=` 从**账本**补(读 `events.jsonl`),不从环形缓冲;壳断号仍走整份重折 | — |
| 信号 | 后端 → 壳 | SSE 帧 `event: signal` `data: {scope:'session'\|'global', sessionId?, type, payload}` | 不带 `id`、不补;每种信号在契约里写明「断了怎么恢复」(待答卡 → `permission.getPending`;设置 → `settings.getSettings`;终端 → `terminal.attach`) | — |

信号的名单(从今天的事件里分出来):`permission:request / queued / settled`、`assistant/chunks` 的小批(P3 之后)、`tool-progress`、
`settings:changed`、`terminal:data / exit`、`resource:event`、`resource:shell-command`、`provider:quota`、`oauth:*`、`credentials:locked`、
`acp:*`、`agent:notification`、`app:*`。会话生命周期(`session:created / deleted / switched`)从全局信号删掉,只留账本事件 `session/created` 一条路。

### §3.2 与今天的对照

| 今天 | 目标 | 迁移 |
| --- | --- | --- |
| `session-command.emit {command}` 一个方法,11 种命令按 `type` 在总线上分派 | `session` 域 11 个具名方法(`send / editAndResend / abort / resumeAfterConfirm / respondPermission / respondInteraction / retry / compact / steer / retractSteer / followUp`),处理函数直接调引擎方法并 `await` | P1;壳 `chat-port.ts` 五处 `emit` 改成具名调用;`SessionCommand` 类型留作处理函数入参,不再上总线 |
| 总线 `SessionBusMessage = SessionEvent \| SessionCommand` | `SessionEvent` | P1 |
| `session:event`(总线信封,`sequence` 是总线号)+ `session:ledger-event`(账本行套在里面) | `ledger` 帧,`id` = 账本 seq,`data` = 账本行 | P2;壳 `feedLedger` 不变(它本来就只认账本 seq) |
| `permission:request` 等走总线、占序号、进环形缓冲 | `signal` 帧 | P2;壳折法不变 |
| `session:stream` 分片,无 id,靠 `stamp` 字节匹配与账本对齐 | `assistant/chunks` 小批作为信号发,词汇与账本同名同形(`ONETHING_UI_STREAM=events` 那条已建好的路) | P3;删 `StreamWater` 与 `claimDeltaStamp` |
| `settings:changed` 总线上 `{changedKeys}`、SSE 上整份脱敏设置 | 一种:`{changedKeys}`;收到的人重拉(今天所有订阅者本来就是重拉) | P2 |
| `GLOBAL_EVENT_LEAVES_PROCESS` 名单 + `IPC_CHANNELS` 40 条 + SDK `TransportEvents` 3 条 + 壳裸字符串 | 契约里每个域的 `events` 格;SDK 事件表由它生成;`IPC_CHANNELS` 退役 | P2 |
| 环形缓冲 1000 格 + `?after=` 回放(桌面壳从未命中) | 删出网回放;环形缓冲只留给进程内订阅者(或一起删) | P2;手机端 `/api/sessions/:id/events?after=` 改读账本 |
| `transport:resync-required` 帧没人处理 | 作为信号,壳收到就整份重折 | P2 |
| 七条旧 SSE 路由、八条 REST 路由 | 删;手机端迁到 RPC 后删 REST | P0 删 SSE 七条;REST 等手机端(§8) |
| Electron 三条 IPC、两条单向推送、发现文件、`GET /api/capabilities`、shell dispatch | **不动**:它们不是数据通道,已经各只有一种形状 | — |

### §3.3 断线之后怎么恢复(唯一一套)

壳重连后做三件事,顺序固定:① 重拉当前会话的尾页并记 `seq`;② 对每种信号按契约写的「恢复查询」查一次;③ 继续订。
不再有「`?after=` 回放 + 查询对账」两套并存。今天桌面壳实际就是这么做的(附录 E),只是文档和注释还说有回放。

## §4 目标结构

### §4.1 壳的数据层:一个动作一个函数

一句话:今天壳里每个功能有 port(接口)、source(状态与订阅)、kernel 的 query / mutation(取数写数原语)三层,
port 存在的唯一理由是测试时能换成假的;改成**整个壳只有一个替换缝 —— 假传输**(`createFakeTransport`,SDK 已有 `Transport` 接口),
port 那一层整个删掉,source 直接 `client.api(router)`。一条消息出壳从 10 跳变成 4 跳(组件 → source 的 `send()` → `client.api(sessionRouter).send` → 传输)。

| 今天 | 目标 |
| --- | --- |
| `chat-port.ts`、`sessions-port.ts` … 约 30 只 `*-port.ts`,各自一份「契约子集」接口 + `configureXxxPort` 换假 | 删;测试用 `createClient({ transport: fakeTransport })` 一处替换 |
| composer 的 `store.send → sink.send → chat-source.sendChatMessage → sourceFor(id).send → dispatch → port` | `composer/store.ts` 的 `send()` 直接调 `chatSource(sessionId).send()`;`sink` 持有器删 |
| 壳里 12 处裸字符串帧名 + 2 张派生事件表 | `client.events.on(sessionRouter.events.ledger, …)`;事件名与类型从契约来 |
| `useChatSourceOf(sessionId, selector)` | 不变 —— 这是 React 订阅,不是数据链路 |
| kernel 的 `createQuery / createMutation` | 不变 —— 四律的落点,与本篇无关 |

### §4.2 事件与订阅:七层变四层

一句话:事件从后端到屏幕今天经 7 层,目标 4 层 —— 总线 → SSE 出口 → SDK 枢纽 → 壳的 source;
中间「门面」与「合批器」两层的工作并进 SSE 出口(合批只对 `assistant/chunks` 小批做,16ms 不变),SDK 的传输与枢纽合成一层。
退订、断线、重连的语义只有 §3.3 那一套。

后端那一侧:`GenericEventBus → SessionEventBus`(会话专用)、`GenericStreamChannel` 随 P3 删、`GenericRingBuffer` 随 P2 变成进程内件或删。
`EventBus.emit` 保持「拦截 → 提交 → 扇出」,但载荷类型收成 `SessionEvent`;扇出里 handler 抛错**照旧只记日志**(事件是已发生的事实,观察者失败不撤销事实);
命令不再经这里,所以「命令失败被吞」的问题随 P1 消失。

### §4.3 后端概念:删、并、改名

一句话:22 个概念里,删 1 个、并 3 组、改名 3 对,剩下的保留并各写一句人话在入口文件头。

| 概念 | 处置 | 理由 |
| --- | --- | --- |
| 装配钩子 `hooks.afterSettings / afterEngine / afterTools` | **删**(测试改用 `backend.own()` 之后的实例字段) | 生产零使用 |
| `configure* / reset*` 单槽(86 / 72 只) | **并**:装配期一次性注入的改成构造参数或工厂入参;只留端口表那 15 格 | 四条注入路收成一条;`*ForTests` 39 只说明模块级状态本身是测试负担 |
| 名册 roster / 登记表 registry / cordis feature-registry | **并成两个词**:静态表叫「名册」,运行期可登记撤销的叫「登记表」;cordis 去留随「自进化」功能拍板(§6 D5) | 三个词三种实现,读者分不清 |
| `GenericEventBus / EventBus`、`GenericStreamChannel / StreamChannel`、`GenericRingBuffer / RingBuffer` | **改名**:会话专用的加 `Session` 前缀,泛型去 `Generic` | CLAUDE.md 自己承认同名不同物造成过误引 |
| 引擎六端口 `StreamEnginePorts` | 保留,改叫「可选能力」(`optionalCapabilities`);`pluginIntercept` 只剩一个方法,并进投递口 | 缺席 = 没这能力,语义清楚 |
| 主体 principal 两处铸(每回合 / 每 RPC) | 保留,但 `http-server-principal.ts` 改成调 `agent-loop-turn-principal.ts` 的同一个函数 | 文件头自述「只是复述一遍」 |
| `backend-current.ts` 槽、`own()/dispose()`、档位、shell dispatch、本机信任、`RpcDispatchContext`、`defineRouter`、`defineClientApi`、`PromptSource`、toolkit 管线、`Intent.effects`、`MemoryHolder` | 保留 | 各自只有一种写法 |
| `RpcDispatchContext.transport: 'ipc' \| 'http'` | 删 `'ipc'` 档 | 没有生产宿主再铸它 |
| 「接线」这个词 | 文档与注释里不再用;代码里 `*-wiring*` 已退役 | R2 的层字眼 |

### §4.4 provider:一家一个对象,名册一张

一句话:保留「Wire 是类、Dialect 是策略表、Vendor 是配方加几个钩子」这三层,但把一家的两张表合成一只 `<id>-vendor.ts` 导出一个 `Vendor` 对象,
名册从两张变一张,`dialect` 从字符串 id 改成对象引用(拼错在 typecheck 就红),删掉四只只有测试在引的 `*-agent-provider.ts`。
读者的心智模型只剩一句:**wire 是四条管线,dialect 是填给管线的策略表,vendor 是 dialect 加几个可选钩子,名册把 vendor 排成一排。**

对用户「基类 + 子类」的回答:不推荐在服务商这一层造子类 —— 14 家里 6 家会是只有一行 `super()` 的空类,codex / grok / openrouter 三家会各长成三百行的大类,
把今天分在 dialect / thinking / quota 三个文件里的东西揉回一处,反而看不出「这家改了哪一维」。继承已经用在它该在的地方(管线那一层)。
今天让它「看起来只是 interface」的是五处拼图(两张表 + 两只名册 + 三处登记表),不是缺基类。

| 今天 | 目标 |
| --- | --- |
| `<id>-manifest.ts`(纯数据)+ `<id>-runtime.ts`(钩子)+ 名册两张 | `<id>-vendor.ts` 导出 `const KIMI: Vendor = { manifest, dialect, thinkingWires?, oauth?, quota?, models?, nativeTools? }`;名册 `VENDORS` 一张 |
| `manifest.dialect: 'openai-chat'` 字符串 → `getDialect(id)` 运行期查 | `dialect: KIMI_DIALECT` 对象引用;`registerDialect` 退役 |
| `auth-registry / quota-registry / native-tools / model-registry / client-api-models` 五处各扫 `VENDOR_RUNTIMES` | 五处读同一张 `VENDORS` |
| `vendors/{claude,gemini,deepseek,codex}/<id>-agent-provider.ts` | 删;测试改打 `createProvider` |
| `provider:drill` 断言「两份名册 + 两份 i18n」 | 改断言「一份名册 + 两份 i18n」 |

## §5 context update 的修法(用户点名)

一句话:这条链路的产地、组装、落账、回放四段各自都对,病在**段与段之间没有共用同一个「模型看得见什么」的定义**,
以及有第二套尾块绕开了整条链。六处病各一个修法,全部不改线上字节(回放逐字相同仍成立)。

| # | 病(人话) | 修法 | 动哪里 |
| --- | --- | --- | --- |
| B1 | 去重账按账本原始消息算「已投递」,但模型实际看到的历史在另一处被过滤过(goal 会话把被取代的 drive 消息上的 `turnContext` 清空),于是去重账以为发过、模型其实没看到,内容不变就一直不补 | 抽一个函数 `visibleHistoryForModel(session)`,去重账与历史重建都调它;goal 的折叠在这个函数里做一次 | `agent-loop/agent-loop-turn-context.ts`、`engine/engine-stream-message-helpers.ts`、`engine/engine-session-turn-context.ts` |
| B2 | 轨迹面板不折 `context/turn-update`;请求指纹只盖静态前缀与原始正文,账本上没有任何一处能证明「这轮多发了哪些块」 | `session-trace-assemble.ts` 加一个分支;`request/recipe` 的 `contentHash` 改盖**渲染后的** content(含尾块) | `session/trace/session-trace-assemble.ts`、`engine/stream/engine-agent-loop-executor.ts` |
| B3 | 「这条消息判过、没东西可挂」记在进程内一个集合里,键是消息 id;编辑重发复用同一个 id,于是第二次直接跳过,期间变过的块不发 | 删掉进程内集合;「判过、无可挂」也落一条 `context/turn-update {messageId, set:{}}`,幂等闸只看账本字段 | `engine/engine-session-turn-context.ts`、`session/session-command-events.ts` |
| B4 | 草稿纸的「每回合给模型的尾块」是第二套机制:独立 user 消息、不经 composer、不落账、壳看不到 | 草稿纸改成一个 `PromptSource`,片段声明 `channel:'turn'`;是否落账见 §6 D7(缺省保持不落账:加 `persist:false` 一格,渲染进请求但不写 `turnContext`) | `scratchpad/`、`prompt/prompt-composer.ts`、`agent-loop/agent-loop-runtime-turn.ts` |
| B5 | eval 回放贴尾块只认字符串正文,带附件的消息整块静默丢 | `prompt-turn-delivery.ts` 删掉自己那份,改调 `TurnContextLedger.applyTo` | `evals/`、`prompt/prompt-turn-delivery.ts` |
| B6 | 压缩锚点(摘要到哪条消息)在三处各算一遍 | 锚点只在投影里折一次(`session-account.ts` 已有),其余两处读它 | `agent-loop/agent-loop-history.ts`、`agent-loop/agent-loop-turn-context.ts` |

「看起来像病其实不是」的四条(regenerate 不更新 datetime、工具循环中间轮不重发、压缩后整板重发、四个无状态 `TurnContextLedger` 实例)在附录 C 末尾,都是设计。

## §6 决策点表

每条三段:要决定什么、选项、推荐与理由。「用户拍」= 用户可感知或涉及产品取舍;其余由施工时按推荐做。

| # | 要决定什么 | 选项 | 推荐与理由 | 谁拍 |
| --- | --- | --- | --- | --- |
| D1 | 会话命令的 RPC 形状 | a. 保留 `session-command.emit` 一个方法,只改成等结果;b. 改成 `session` 域 11 个具名方法 | **b**。F12 从壳的 `send()` 直接跳到后端 `send` 处理函数,不再经 `type` 字符串分派;信封不变 | 施工 |
| D2 | 发送失败何时上屏 | a. 保持今天:RPC 先答成功,失败靠流报错;b. RPC 等引擎受理,拒绝当场让气泡标 failed | **b**。这是 P1 的自然结果;用户感知:忙时发送被拒会立刻看到,不再「转一会才红」 | **用户拍** |
| D3 | 流式正文走哪条路 | a. 保留裸 delta 但盖上账本段号;b. 退役裸 delta,用已建好的 `assistant/chunks` 小批(`ONETHING_UI_STREAM=events`) | **b**。词汇与账本同名同形,壳少一套 `StreamWater`;风险是 U1 的影子对账没跑完,所以 P3 单独一期、开关可回退 | 施工 |
| D4 | SSE 回放去留 | a. 保留环形缓冲回放并让桌面壳真用上;b. 删出网回放,恢复只靠「重拉尾页 + 按信号查询」 | **b**。桌面壳从来没用过回放,它的重折路径已经证明够用;少一套序号 | 施工 |
| D5 | cordis 与「自进化」功能 | a. 保留自进化,cordis 留着但从名册联合类型里拆出去;b. 退役自进化与 cordis | 没有推荐 —— 这是产品问题:自进化是不是核心卖点 | **用户拍** |
| D6 | provider 合表 | a. 维持两张表两只名册;b. 一家一个 `Vendor` 对象、一张名册 | **b**。改动只在 `provider/` 内,`provider:drill` 改一行断言 | 施工 |
| D7 | 草稿纸尾块并入 turn 通道后落不落账 | a. 不落账(今天的行为,壳看不到);b. 落账,折痕行里多一块「草稿纸」 | **a**(缺省保持旧行为)。b 会让每轮折痕行多一块,用户没要过 | **用户拍** |
| D8 | `settings:changed` 的载荷 | a. 整份脱敏设置;b. 只带 `changedKeys`,收到的人重拉 | **b**。今天四个订阅者全是重拉,整份载荷没人读 | 施工 |
| D9 | 壳的 port 层 | a. 保留 port 做测试缝;b. 删 port,测试缝只留假传输 | **b**。30 只 port 文件是旅程里最长的一段转手;假传输一处能覆盖它们全部 | 施工 |
| D10 | 待答卡的恢复来源 | a. 事件回放 + 查询两套;b. 只查询(`permission.getPending`) | **b**。随 D4;壳的 `reconcilePermissions` 已经在做 | 施工 |
| D11 | `mcp_consent` 卡的超时 | a. 维持无超时;b. 经与普通卡同一条 `enforcePermissionPolicy` 路,吃同样的 60 / 120 秒降级 | **b**。CLI 档与无人值守下今天会永远挂着;用户感知:无人值守时 MCP 的询问 60 秒后自动拒 | **用户拍** |
| D12 | 命令错误码 | a. 保持 `code` 可选;b. `code` 必填,五个固定值 | **b**。壳按 code 挑文案,不再比对 message 字符串 | 施工 |

## §7 陌生能力演练

拿一个设计时没想过的能力:**「消息书签」** —— 用户给一条消息打星,列表里能看到星号,别的客户端同步看到,星号落盘。
它要一条命令(打星 / 取消)、一条查询(列出本会话的星)、一条事件(星变了)。按新设计要改的文件:

| 文件 | 改什么 |
| --- | --- |
| `packages/shared/ipc/bookmark.ts` | 新:`defineRouter('bookmark', { star, unstar, list }, { events: { changed: BookmarkChangedEvent } })` —— 命令、查询、事件三样在一个契约里 |
| `packages/backend/bookmark/bookmark.ts` | 新:功能入口,状态落 `<store>/bookmark/`(经 `getOnethingStorePath()`) |
| `packages/backend/bookmark/bookmark-client-api.ts` | 新:三个处理函数 + `defineClientApi`;`star` 处理完 `emitSignal(bookmarkRouter.events.changed, …)` |
| `packages/backend/http-server/http-server-client-api-roster.ts` | 一行 |
| `packages/backend/package.json` | 一把 exports 键 |
| `docs/audit/feature-layers-2026-10.json` | 一行 |
| `apps/desktop-react/src/data/bookmark-source.ts` | 新:`createQuery(() => client.api(bookmarkRouter).list(...))` + `createMutation(star)` + `client.events.on(bookmarkRouter.events.changed, q.invalidate)` |
| `apps/desktop-react/src/content/message/StarButton.tsx` | 新:组件 |

功能目录之外只动了名册一行、exports 一键、层次表一行(与今天 §7 的答案相同);**多出来的能力没有碰** `shared/events/global-events.ts` 的出网名单、
`IPC_CHANNELS`、SDK 的事件表、壳的任何裸字符串 —— 这四处今天加一个事件都要各改一笔,新设计里它们不存在。演练通过。

## §8 不做 / 以后做

- **不动** Electron 的三条 IPC 口、两条单向推送、发现文件、`GET /api/capabilities`、shell dispatch:它们各只有一种形状,不是数据通道。
- **不动** `events.jsonl` 的格式与会话投影 reducer:账本是对的,本篇只改「怎么把账本送到屏幕」。
- **不动** kernel 的 `createQuery / createMutation` 与四律。
- **不改** provider 的 Wire / Dialect / ThinkingWire 三层继承结构;只合表。
- **以后做**:手机端从 REST 与 `/api/sessions/:id/events` 迁到 RPC + 统一 SSE(迁完删 REST 八条);列表增量从「整份重拉」改成按账本事件打补丁(今天 1 秒节流能用);`permission.respond` 结构化忽略的结果经 D12 的 code 回到壳。
- **不做**:前端自己的事件总线(没有需要它的场景);多窗口协同编辑类的双向流。

---

## 附录:证据

> 路径都相对仓库根;行号是 2026-10-09 工作树(HEAD 1617185b9)的实际行号。每张跳数表的「→」指下一跳。

### 附录 A 旅程①:composer 发一句话 → 助手回复上屏(45 跳)

**A.1 界面出站(10 跳)**

| # | file:line | 函数 / 做什么 |
| --- | --- | --- |
| 1 | `apps/desktop-react/src/composer/components/Composer.tsx:290` | `doSend = useComposerSend(...)`,回车与发送键同一个 |
| 2 | `apps/desktop-react/src/composer/useComposerSend.ts:230-255` | `parseDraftCommand` 为真走命令路;否则 `sendPlain → send(text, undefined, segments)`;首开草稿态先 `composerSink().startSession()` |
| 3 | `apps/desktop-react/src/composer/store.ts:341-358` | `send()`:收附件 → `composerSink().send(...)` |
| 4 | `apps/desktop-react/src/composer/sink.ts:93-94, 109` | `realSink.send → sendChatMessage(...)`;`composerSink()` 是可替换持有器 |
| 5 | `apps/desktop-react/src/data/chat-source.ts:2699-2708` | `sendChatMessage → sourceFor(sessionId)?.getState().send(...)` 按会话查表 |
| 6 | `apps/desktop-react/src/data/chat-source.ts:1945-1982` | **乐观气泡产地**:`entry = {kind:'pending', messageId: crypto.randomUUID()(1964), status:'sending', ...}` 进 `overlay`;`dispatch(...)` |
| 7 | `apps/desktop-react/src/data/chat-source.ts:1846-1866` | `dispatch → port.sendMessage(target, text, messageId, files, presented)`;`result.success` 否则 `failEntry` |
| 8 | `apps/desktop-react/src/data/chat-port.ts:250-279` | `sendMessage`:物化引用与附件 → `sessionCommands.emit({sessionId, command:{type:'command:send-message', content, messageId, attachments, presented}})`;`sessionCommands = client.api(sessionCommandRouter)`(205) |
| 9 | `packages/backend-client/client.ts:68-73` → `packages/backend-client/rpc/router-client.ts:45-58` | `api(router)` WeakMap 缓存;`api[method] = payload => invoke({domain, method, payload})`;`ok` 取 data 否则 throw `RpcError` |
| 10 | `packages/backend-client/transport/http.ts:130-141` | `fetch(baseUrl + '/api/rpc', {POST, Bearer, 'x-onething-shell-id'(`apps/desktop-react/src/platform/connection.ts:143` 注入), body: JSON})` |

信封:`RpcRequest {domain:'session-command', method:'emit', payload:{sessionId, command}}`(`packages/shared/ipc/rpc.ts:18-25`);应答永远 HTTP 200 + `{ok:true,data}|{ok:false,error:{message,code?}}`(152-154)。

**A.2 后端(24 跳)**

| # | file:line | 函数 / 做什么 |
| --- | --- | --- |
| 11 | `packages/backend/http-server/http-server-routes.ts:108-121` | `identifyRequest`(`http-server-identity.ts:49-52` 只认 Bearer)→ `createServerRpcDispatchContext(...)` |
| 12 | `packages/backend/http-server/http-server-rpc-context.ts:26-67` | 铸 `RpcDispatchContext {transport:'http', ownerUid, workspaceId, callerId?, sandboxRoot, signal}`,永不读信封 |
| 13 | `packages/backend/http-server/http-server-routes.ts:189, 272-287` | `POST /api/rpc` 字符串路由 → `handleRpc → dispatchRpc(request, rpcContext, rpcPorts)` |
| 14 | `packages/backend/http-server/http-server-dispatch-table.ts:164-224` | `domains.get(domain)`(174)→ `entry.methods.has(method)`(178)→ 契约自述的会话授权(192-208)→ `backend.runTask('rpc:…', () => entry.handlers[method](payload, context, ports))`(216-218);注册来源名册 `http-server-client-api-roster.ts:163` |
| 15 | `packages/backend/session/session-client-api-commands.ts:189-242` | `emit`:`sessionAccess.resolve(..., 'write')`(191)→ `takePresented`(196)→ 带附件且引擎在飞 → `{success:false}`(210-218)→ `context.transport==='http'`(227)→ `emitToBus`(239) |
| 16 | `packages/backend/session/session-client-api-commands.ts:176-186` | `emitToBus → emitCoreSessionCommandForIpc({eventBus: getEventBus(), executionContext})` |
| 17 | `packages/backend/event/event-ipc-operations.ts:63-83` | `eventBus.emit(sessionId, command, {executionContext})`(72)→ `{success:true, result}` —— 这就是回给界面的结果 |
| 18 | `packages/backend/event/event-bus.ts:99-143` | `GenericEventBus.emit`:拦截(102-115)→ 每会话 `sequence+1`(118-119)→ 信封(121-126)→ `executionContext` 以不可枚举属性挂上(127-129)→ 环形缓冲(131-136)→ `fanOut`(142;定义 404,handler 抛错只记日志 417-419)。**命令与事件同一条总线、同一套序号** |
| 19 | `packages/backend/agent-loop/agent-loop-stream-engine.ts:338-345, 288-296` | `subscribeToCommands`:`eventBus.onAnySession(commandType, …)`;`handleSendMessage(...).catch(...)`(295)。**RPC 的 success 在引擎跑之前就回去了** |
| 20 | `packages/backend/engine/engine-stream-dispatcher.ts:151-152` | `ProductStreamEngine.handleSendMessage → trackSessionExecution(...) → performProductSendMessage` |
| 21 | `packages/backend/agent-loop/agent-loop-stream-engine.ts:624-711` | `performSendMessage`:忙时闸门(649-659)→ 建 `userMessage {id: resolveUserMessageId(cmd.messageId)(687; 609-616 认领客户端 id), ...} as unknown as TMessage`(684-699)→ `store.addMessage`(706)→ `eventBus.emit({type:'message:user-created'})`(708-711) |
| 22 | `packages/backend/engine/engine-main-stream-runtime.ts:75` → `packages/backend/session/session-commands.ts:336-359` | 注入端口 `addMessage → sessionCommands.appendMessage`:取刻 `at` → `events.appendMessage`(352)+ `saveSession` |
| 23 | `packages/backend/session/session-command-events.ts:131-142` | role user → `ports.write(sessionId, 'user/message', {message}, {surfaceOp:'append'})`;assistant 且 `isStreaming` 一条不写(134) |
| 24 | `packages/backend/session/session-event-writer.ts:78-98` → `packages/backend/session/session-event-log.ts:649-712` | `appendSessionLogEvent`:`seq = lastSeq+1`(680)→ 编码行(691)→ 同步通知观察者 → 排队 `appendFile(<store>/sessions/<id>/events.jsonl)`(704-712) |
| 25 | `packages/backend/session/session-event-broadcast.ts:87-93, 56-66` | 观察者 → `bus.emit(sessionId, {type:'session:ledger-event', record})`(62-66)。**壳折消息只认这一条** |
| 26 | `packages/backend/agent-loop/agent-loop-stream-engine.ts:751-800` | 助手占位 `{id, role:'assistant', isStreaming:true}`(752-760)→ `store.addMessage`(771,账本不写)→ `openAssistantRun`(775)→ `packages/backend/session/session-runs.ts:190` 写 `run/start` → `message:assistant-created`(785-788)→ `executeMessageStream`(800) |
| 27 | `packages/backend/engine/stream/engine-stream-executor.ts:334-416` | `ensureSessionRun`(363)→ `runMessageStream`(403)→ finally `endSessionRun`(416)→ `session-runs.ts:310` 写 `run/end` |
| 28 | `packages/backend/engine/stream/engine-agent-loop-executor.ts:1008-1016` | `emitStreamStart` → bus `stream:start {messageId, assistantMessageId}`(合批器靠它记 messageId) |
| 29 | `packages/backend/agent-loop/agent-loop-runner.ts:434, 390` → `agent-loop-executor-stream-chunks.ts:332, 558-561` → `engine-agent-loop-executor.ts:814-815` | provider 事件 → `onEvent` → `handleTextChunk` |
| 30 | `packages/backend/agent-loop/agent-loop-stream-processor.ts:433-440` | `accumulatedContent += text` → `store.updateMessageContent`(438)→ `emitter.sendTextChunk`(439) |
| 31 | `packages/backend/agent-loop/agent-loop-event-only-emitter.ts:271-279, 262-264` | `claimDeltaStamp('text', text)`(`event/event-delta-stamp.ts:49-61`,章由 `engine-stream-session-event-recorder.ts:677` 先放好,按 `(kind, text)` 字节认领)→ `streamChannel.push({type:'text-delta', text, turnIndex, stamp})`(`event-stream-channel.ts:45`)。账本侧并行:recorder 折活投影(703)、攒批写 `assistant/chunks`(651)、段尾 `assistant/part-end`(750/816) |
| 32 | `packages/backend/http-server/http-server-routes.ts:466-525` | `GET /api/events`:`?after=` / `Last-Event-ID`(471-475)→ 每连接一只 `SessionStreamCoalescer`(503-505)→ `runtime.events.subscribe(sid, env => { coalescer.handleEvent(env); writeSse('session:event', env, env.sequence) })`(509-513)→ `runtime.streams.subscribe(sid, p => coalescer.handleChunk(...))`(517-518);门面在 `session/session-client-api-live-delivery.ts:39-66`(replay 50、onAny 51、streams 61) |
| 33 | `packages/backend/event/event-stream-coalescer.ts:253-267, 272-310, 339-364` | 任何会话事件先 `flush`(256-257);只攒 `text-delta / reasoning-delta / tool-input-delta`(293);16ms(310)→ `sink.sendChunk({...chunk, messageId})`(360-363) |
| 34 | `packages/backend/http-server/http-server-sse.ts:17-19, 110-115` | 帧 `id:\nevent:\ndata:`;`session:event` 带 `id` = 总线 sequence;`session:stream` **不带 id**;1MB 积压上限溢出发 `transport:resync-required`(103) |

**A.3 回程(11 跳)**

| # | file:line | 函数 / 做什么 |
| --- | --- | --- |
| 35 | `packages/backend-client/transport/http.ts:195-216` | `events()`:`fetch('/api/events?after=')` → `parseSseStream`(`transport/sse.ts:66-91`)→ `{name, data, id}`;断线按 `id` 续 |
| 36 | `packages/backend-client/events/subscriptions.ts:55, 92-99, 127-131, 184` | 枢纽 `for await` → `byName.get(event.name)` 逐个调;`on(name, cb)` |
| 37 | `apps/desktop-react/src/data/chat-port.ts:235-236` | `onSessionEvent / onSessionStream = client.events.on(IPC_CHANNELS.SESSION_EVENT / SESSION_STREAM)`(常量 `packages/shared/ipc/channels.ts:131-132`) |
| 38 | `apps/desktop-react/src/data/chat-source.ts:2498-2510, 2529-2535` | `ensureSubscribed`;`dispatchSessionEvent(env) → find(env.sessionId)?.handleEvent(env)`(在册 + 停靠池两张表) |
| 39 | `apps/desktop-react/src/data/chat-source.ts:1507-1520` | `onEvent`:只认 `session:ledger-event → feedLedger(record)`;`message:user-created` 等**不折消息** |
| 40 | `apps/desktop-react/src/data/chat-source.ts:1281-1304` | `feedLedger`:重折在飞则攒;`seq <= lastSeq` 丢;`seq !== lastSeq+1 → scheduleRefold`(1222);否则 `reduceSessionProjection(state, record)`(1303) |
| 41 | `packages/shared/session/projection/reducer.ts:434` | `switch(event.type)`:`user/message → addMessageNode`(442-445);`run/start` 建 AssistantNode + `activeRun`(536-556);`assistant/chunks → foldAssistantLogicalDelta`(644-654);`run/end → activeRun = undefined`(588-600)。壳与后端同一份 reducer |
| 42 | `apps/desktop-react/src/data/chat-source.ts:1617-1663` | `onStream`:取 `chunk.messageId`(1631,没有就丢)→ `STREAM_R2`(129-135,localStorage 开关)→ `water.feed(stamp, text)`(`stream-water.ts:144`,无章直接丢)→ `schedulePush` |
| 43 | `apps/desktop-react/src/data/chat-source.ts:816-860, 867` | `compose`:`materializeChatMessagesCached(fold.state, ..., water)`(`chat-materialize.ts:88` → `packages/shared/session/projection/chat-messages.ts:68`)→ `mergePageAndFold`(827)→ `reconcileOverlay`(828)→ `set({messages, activeMessageId, overlay})`(840-860);一帧一次 |
| 44 | `apps/desktop-react/src/content/ChatStream.tsx:105-107, 452, 474-479, 728-748, 1012` | `useChatSourceOf(sessionId, …)` → `<MessageRow streaming={id === activeMessageId}>`;列尾 `<TailSlot>`(`content/message/TailSlot.tsx:252`) |
| 45 | `apps/desktop-react/src/content/ChatStream.tsx:1112, 1141` | 回合结束判据:`run/end → activeRun undefined → streaming=false → !streaming && message.stop` 画收场。React 壳没有独立「工作组」折叠器,唯一判据是 `activeRun` |

**A.4 乐观气泡与账本回声**:乐观条目进 overlay 车道(`chat-fold.ts:794` `PendingSend`),`messageId` 在 `set` 之前铸好;引擎 `resolveUserMessageId` 认领;`chat-fold.ts:897-919` `reconcileOverlay` 按 `message.id === entry.messageId` 对上(回退按正文字节 912-914);账本盖掉本地条目。**双产地是设计**(账本是真相,overlay 是影子)。认不上的情形:引擎拒了客户端 id、正文被改写(`chat-port.ts:88-96` 记的历史坑)、`success:false → failEntry`。

**A.5 形状转换 19 次**:草稿 → `PendingSend`(1949)→ `SessionCommand`(chat-port 266)→ `RpcRequest`(router-client 50)→ JSON(http 133)→ `RpcRequest`+`RpcDispatchContext`(routes 121/274)→ 剥 `presented`(196)→ `SessionEventEnvelope`(event-bus 121-129)→ `ChatMessage`(agent-loop 684)→ 账本记录(session-command-events 135 / session-event-log 681)→ JSONL 行(691)→ `session:ledger-event` 信封(broadcast 62)→ provider delta → `StreamChunk`(emitter 273)→ 合批 + messageId(coalescer 360)→ SSE 帧(sse 19)→ `{name,data,id}`(sse.ts 89 / http 212)→ `SessionProjectionState`(chat-source 1303)→ `ProjectedChatMessage[]`(819)→ 屏幕 `messages`(840)→ `MessageRow` props(ChatStream 474)。

**A.6 追丢点 24 处**:`composerSink()` 持有器(sink 109);`sourceFor(id)`(chat-source 2707);`chatPort()` 持有器(chat-port 302-306);`api[method]` 动态属性(router-client 45-49);字符串路由 `/api/rpc`(routes 189);`domains.get / handlers[method]` + 名册(dispatch-table 174/216,roster 163);`command as SessionCommand`(commands 181);`'command:send-message'` 字符串 + `Object.entries(buildCommandHandlers())` + `envelope.event as …`(agent-loop 339-341/295);`executionContext` 不可枚举(event-bus 127);`as unknown as TMessage`(699);注入端口 `store.addMessage`(engine-main-stream-runtime 75);账本事件名字符串(session-command-events 135 等);观察者列表(event-writer 114);`claimDeltaStamp` 字节匹配(delta-stamp 57);`runtime.events/streams` 门面 + `as unknown as SessionEventEnvelope`(roster 170-174,routes 510);SSE 帧名与 `IPC_CHANNELS` 两边各写(routes 505/513,channels 131-132);`byName.get`(subscriptions 92);`find(sessionId)` 两张表(2516/2529);`record as never` / `chunk as {…}`(1303/1618-1630);reducer `switch` 字符串(434);节点缓存(chat-materialize 88);`STREAM_R2` localStorage(129);`useChatSourceOf`(ChatStream 105);**两套都叫 seq 的序号**(event-bus 118 vs session-event-log 680)。

### 附录 B 旅程②:设置页改「语义召回」开关(23 跳)

| # | file:line | 函数 / 做什么 |
| --- | --- | --- |
| 1 | `apps/desktop-react/src/content/settings/SearchSettings.tsx:125, 220` | `useQuery(semanticSearchQuery)` 读 `enabled`;`<Switch onChange={next => setSemanticSearchEnabledMutation.run(next)}>` |
| 2 | `apps/desktop-react/src/data/kernel/mutation.ts:109, 121` | `run`:先 `optimistic`(`search-settings-source.ts:294-304` 翻开关、抹 `vector`)再 `run`,成功 `settle` |
| 3 | `apps/desktop-react/src/data/search-settings-source.ts:291-321` | `port.readSettings()`(310)当场读一份 → `port.saveSettings({...current, search:{..., semantic:{enabled, modelId}}})`(315)整份写回 |
| 4 | `apps/desktop-react/src/data/search-settings-port.ts:71-85` | `realPort`:`readSettings = api.getSettings({})`、`saveSettings = api.saveSettings(...)`,`api = client.api(settingsRouter)`(75) |
| 5–8 | `router-client.ts:49-50` → `http.ts:116-142` → `http-server-routes.ts:189, 272-286` → `http-server-dispatch-table.ts:164, 215-216` | 同附录 A 的 9–14;`RpcRequest{domain:'settings', method:'saveSettings'}` |
| 9 | `packages/backend/settings/settings-client-api.ts:181-182` → `:105-144` | `saveSettingsFromRpc`:http 来访者先 `mergeServerSettingsUpdate`(112)→ `saveOnethingSettingsWithRuntimeEffectsForIpc`(144) |
| 10 | `packages/backend/settings/settings-ipc-operations.ts:28, 37` → `packages/backend/settings/settings-save.ts:91-106` | `preserveOnethingRegistryOwnedProviderFields`(102)→ `saveSettings`(105)→ 重读归一化那份(106) |
| 11 | `packages/backend/settings/settings-client-api.ts:128` → `packages/backend/settings/settings-store.ts:161-164` | `settingsRepository().save(prepareSave(settings))` |
| 12 | `packages/backend/settings/settings-repository.ts:81-86` | `withFileLockSync` 同步写 `<store>/settings.json`(路径 `settings-store.ts:35`) |
| 13 | `packages/backend/settings/settings-client-api.ts:165` | `broadcastSettingsChanged(normalized, {excludeCallerId: context.callerId})` |
| 14 | `packages/backend/settings/settings-events.ts:39, 52-61` | `broadcaster?.({type:'settings:changed', settings, excludeCallerId})`;载荷 `SettingsEvent`(27-35)= **整份 `AppSettings`**;`broadcaster` 是模块级单槽 `let` |
| 15 | `packages/backend/search/search-service-setup.ts:334, 562-578` | `watchSettingsChanged`:把自己串在前一只广播器上,先调 `previous?.(event)`(566)再调自己(568) |
| 16 | `packages/backend/settings/settings-client-api-change-events.ts:40-51` | 上一只广播器(`http-server-runtime-roster.ts:132, 184` 建):`sanitizeSettingsForClient`(43)→ 逐个 handler;**不看 `excludeCallerId`,全发** |
| 17 | `packages/backend/http-server/http-server-global-events.ts:57-61` → `http-server-sse.ts:110-115` | `subscribeChanged(settings => writeSse(ctx, 'settings:changed', settings))`;**无 `id:`**;挂在 `http-server-routes.ts:493`,与合批器无关 |
| 18 | `packages/backend/search/search-service-setup.ts:329-338` | listener → `applySemantic(semanticWorkerConfig(settings))`(123 折成 `IndexWorkerData['semantic']`) |
| 19 | `packages/backend/search/search-service-setup.ts:509-532` → `search/index/search-index-service.ts:74` → `search-index-worker-host.ts:177, 196` | 同值不换(511)→ `cancelModelDownload`(521)→ `restart`(531):`terminate` 旧 Worker,`createWorker`(476-479)起新;空窗排队 |
| 20 | `packages/backend-client/transport/http.ts:178-220` | `events()`:只在有 `after` 时挂 `?after=`(195-197);读到 `id:` 才更新 `after`(215-216)→ `{name, data: safeParseJson}` |
| 21 | `packages/backend-client/events/subscriptions.ts:81-100` | 先喂 `onAny`(82),再 `byName.get(event.name)` 喂具名(92-94);类型来自 `transport/types.ts:55-58` 的 `TransportEvents`(只有 3 条) |
| 22 | `apps/desktop-react/src/theme/theme-port.ts:78`、`data/theme-settings-port.ts:75`、`data/notes-port.ts:87` | 三个订阅者都 `() => callback()` 丢掉载荷再 `getSettings`。**`search-settings-source.ts` 零订阅**(只在 133 `ensure` 与 336 `settle` 时作废) |
| 23 | `apps/desktop-react/electron/main.ts:136` → `apps/desktop-react/electron/core-client.ts:66, 80-88` | `createSettingsFeed`:`onAny(event => event.name === 'settings:changed' && read(client))` → `getSettings({})` 整份重拉(49-52 注释:SSE 上那条是脱敏形);重连 `reconnecting→live` 也重拉 |

**形状转换 9 次**:`boolean` → 乐观补丁(source 295)→ `SaveSettingsRequest`(315-319)→ `RpcRequest` → JSON → `unknown` → `mergeServerSettingsUpdate` 合整份(client-api 112)→ `prepareSave` → 磁盘 → 归一化 `AppSettings`(save 102-106)→ `SettingsEvent`(events 56-60)→ 脱敏 `AppSettings` → SSE 字符串(change-events 43 / sse 115)→ `unknown` → 按表断言 `AppSettings`(http 218 / subscriptions 94)→ `IndexWorkerData['semantic']`(setup 123-131)。

**追丢点 8 处**:`handlers[method]` + `payload: unknown`(dispatch-table 215-216);模块级 `let broadcaster` 串链、顺序由装配顺序决定、退订不在槽顶就放弃还原(settings-events 39,setup 575);总线 `SettingsChangedEvent{changedKeys}` 与 SSE 整份设置**同名不同形**(`packages/shared/events/global-events.ts:28-31` vs 412);事件名字面量 `'settings:changed'`(global-events 61,core-client 83);`handler as (settings) => void`(change-events 58);`listener as (payload: unknown) => void`(subscriptions 94);`excludeCallerId` 在 HTTP 侧从不使用(change-events 34-36);`search-settings-source.ts` 不订 `settings:changed`。

### 附录 C 旅程③:context update(首发 9 跳,回放 4 跳)

**C.1 产地**(`PromptSource` 实现 5 个,`engine/prompt/engine-system-prompt.ts:253-259` 定顺序;产 turn 片段的 3 个)

| 来源 | file:line | turn 块 id | 时机 |
| --- | --- | --- | --- |
| 内置段落表 `builtinPromptSource` | `packages/backend/prompt/prompt-builder.ts:224-335` | `voice`(227)、`active-project`(284)、`known-projects`(293)、`skills`(303)、`todo`(321)、`agents-md`(331,每次读盘) | 每次 `buildPrompt` |
| 工具目录 `toolkitPromptSource` | `packages/backend/toolkit/toolkit-prompt-source.ts:44` | 无(`agent-loop-prompt-fragments.ts:112-116` 注释说明) | — |
| 片段登记表 | `packages/backend/prompt/prompt-fragments.ts:27` | 今天没有注册者写 `channel:'turn'` | — |
| 变量板 `VariableBoardSource` | `packages/backend/prompt/prompt-variable-board.ts:32-55` → `variable/variable-system.ts:245-253` → `variable-format.ts:69` | `variables`(datetime、workdir、goal、agent-self …) | 每次 `buildPrompt` |
| 插件 `PluginPromptContextSource` | `packages/backend/plugin/plugin-prompt-context.ts:220-236`(熔断 `plugin-prompt-context-breaker.ts:107`) | `plugin:<id>/<provider>`;无 pluginId 退化成共享 id(244-249) | 每次,异步带超时 |
| **第二产地(不经 composer)**:草稿纸瞬态尾块 | `engine/stream/engine-agent-loop-stream-runtime.ts:506` → `agent-loop/agent-loop-runtime-turn.ts:87, 248-290` `applyAgentLoopEphemeralTail` | 独立 user 消息(`<scratchpad ` 开头),每 turn 替换,不落账 | 每个 turn |

`buildPrompt` 调用时机:`engine-agent-loop-stream-runtime.ts:454` 回合开始一次;`rebuildAgentMessagesFromSession`(456-478)压缩 / 重建时再调;工具循环中间轮不重建(`agent-loop-runner.ts:528` 内存追加)。

**C.2 组装 → 落账 → 壳**

| # | file:line | 做什么 |
| --- | --- | --- |
| 1 | `packages/backend/prompt/prompt-composer.ts:118-161, 221-229, 235-279` | `compose`:收齐 → 过滤 / 排序 / 渲染 / 分桶(`slot==='section' && channel==='turn'` 进 turn 桶 272-275)→ 同 id 合并成 `TurnBlock{id, content}`(143-158) |
| 2 | `prompt-composer.ts:191-219` | `build` 把 `turn` 原样带出,不渲染进 messages |
| 3 | `packages/backend/engine/stream/engine-agent-loop-stream-context.ts:192-205` | 装配层包装 `buildPrompt → sessionTurnContext.attach(sessionId, messages, turn)` |
| 4 | `packages/backend/engine/engine-session-turn-context.ts:95-136` | `attach`:`store.listMessages`(102)取最新 user(57-62);幂等闸两道:字段(114)、进程内 `decided` 集合(117-118,容量 4096);`visibleMessagesAfterSummary`(120-123)→ `ledger.diff`(124);有 delta → `updateMessageTurnContext`(128)+ `renderInto`(154-166)改写本次请求 |
| 5 | `packages/backend/agent-loop/agent-loop-turn-context.ts:95-108, 128-130, 176-195` | `deliveredState` 每次把可见历史的 `turnContext.set/removed` 折成 `Map<id, content>`;逐字相等比较(128);缺席发 `removed` 墓碑(130);渲染 `<section name=id>` / `removed="true"`(176-185)→ `<context-update>`(193-195) |
| 6 | `packages/backend/engine/stream/engine-agent-loop-stream-context.ts:275-280` → `session/session-commands.ts:394-404` → `session/session-command-events.ts:172-193, 197` | `patchMessage({turnContext}, hint:'settle')` → 事件 **`context/turn-update`** `{messageId, set?, removed?}`;`turnContext` 从 `message/patched` 里剔除,只落一条 |
| 7 | `packages/shared/session/projection/reducer.ts:781-790`;`chat-messages.ts:127` | `node.turnContext = {set, removed}`;物化到 `ProjectedChatMessage.turnContext`。`reducer.ts:379-380` 的 `lastUserMessageId` 自称默认落点,实际没用 |
| 8 | `apps/desktop-react/src/content/ChatStream.tsx:400, 1426` → `content/message/ContextDeltaSeam.tsx:116-121, 146-160` | `hasContextDelta → <ContextDeltaSeam>`:摊成行、摘要「上下文更新 · 变量 1 · 待办 1」;只读 `turnContext`,不读正文 |

**C.3 回放**:不重算,回放账本里的 delta。`engine/engine-stream-message-helpers.ts:57-67, 188, 606-615` 把 `finalizeContent: applyTurnContextToBuiltContent` 注进 `session/session-history-messages.ts:58-67`,parts 构造**之后** `TurnContextLedger.applyTo`。四个 `new TurnContextLedger()`(`engine-session-turn-context.ts:73`、`engine-stream-message-helpers.ts:575`、`session-projection-model-history.ts:85`、`prompt-turn-delivery.ts:17`)一套逻辑、无状态。

**C.4 六处病的证据**

| # | 证据 |
| --- | --- |
| B1 | `engine-stream-message-helpers.ts:526-551` `collapseSupersededGoalDrives` 把被取代 drive 消息的 `turnContext: undefined`(543-549);`engine-session-turn-context.ts:102, 120-124` 的 `visible` 来自 `sessionReads.listMessages` 原始消息,中间没有共用的可见过滤。复现:goal 自动续推,第 N 次 drive 首发 `todo` 块 → N+1 次 N 被折叠清空 → ledger 认为已投递 → 不发,内容不变就一直不发。同类隐患 `agent-loop-history.ts:795-801` 跳过 `isStreaming` 消息、ledger 不跳 |
| B2 | `session/trace/session-trace-assemble.ts:193-482` switch 无 `context/turn-update`(落 default 474-482);`engine-agent-loop-executor.ts:1059-1064` `contentHash` 用 store 的 `message.content`(不含尾块);`engine-stream-session-event-recorder.ts:560-563` `systemPromptHash` 只盖静态前缀 |
| B3 | `engine-session-turn-context.ts:117-118, 125` 键 `${sessionId}\u0001${target.id}` 永不清理;`session-command-events.ts:257, 303` `user/message-edited` 复用 messageId;reducer 449-456 新节点无 `turnContext` |
| B4 | `agent-loop-runtime-turn.ts:265-290`、`scratchpad/scratchpad-service-bound.ts:114-137`;`engine-agent-loop-stream-runtime.ts:657-679` 每 turn 跑;`session-events.ts:591` 另一条消费事件 |
| B5 | `prompt/prompt-turn-delivery.ts:29-44`(35 只认 `typeof content === 'string'`)vs `agent-loop-turn-context.ts:149-164` 支持 parts;`evals/eval-runner.ts:530`、`eval-replay.ts:346` 走前者 |
| B6 | 锚点三抄:`agent-loop-turn-context.ts:60-69`、`agent-loop-history.ts:769-774`、`session-projection-model-history.ts:128`;真相折在 `session-account.ts:261-266` |

小异味:插件 provider 超时 → 片段缺席 → 墓碑 → 恢复后重发,抖动的 provider 造成 churn(`agent-loop-turn-context.ts:130` + `plugin-prompt-context.ts:225-226`);`session-store-messages.ts:233` 注释引用 `reducer.ts:684` 实际在 781;`prompt-variable-board.ts` 文件头与 `variable-system.ts:240-241` 注释互相矛盾(代码是不跳过 workdir,`variable-format.ts:72-76`)。

**看起来像病其实不是**:regenerate 后 datetime 不更新(同一条 user 消息已带 `turnContext`,`attach` 114 直接 return,为了请求字节稳定与缓存);工具循环中间轮变量变了不重发(`decided` 闩与字段闩刻意,注释 74-82);压缩后整板重发(`visibleMessagesAfterSummary` 忘掉摘要前的投递,模型也看不见了);四个 ledger 实例无状态无害;`turnContext` 不进 `message/patched` 是裁定;旧 `contextUpdate` 被读成 `variables` 段(`LEGACY_TURN_CONTEXT_SECTION_ID` 52)刻意。

**形状转换**:`CorePromptFragment{channel:'turn'}` → `RenderedFragment` → `TurnBlock` → `TurnContextDelta{set, removed}` → 事件 `SessionContextTurnUpdateEventData`(`packages/shared/session/events/types.ts:857-863`)→ `MessageNode.turnContext` → `ProjectedChatMessage.turnContext` → 请求侧 `string | ContentPart[]` → 壳 `ContextDeltaEntry[]`。

### 附录 D 旅程④:一次工具调用需要授权(正向 13 跳 + 逆向 9 跳)

**D.1 正向:工具 → 卡片上屏**

| # | file:line | 做什么 |
| --- | --- | --- |
| 1 | `packages/backend/engine/stream/engine-stream-tool-execution.ts:104` | `runToolkitToolDirectly(toolName, args, …)` |
| 2 | `packages/backend/toolkit/toolkit-runner.ts:150-187` | `beforePlan`(152)→ `tool.plan`(181)→ `assertWithinDeclaredEffects`(182)→ `authorizer.decide`(187)。文件头 4 行的顺序是 `beforePlan → validate → plan → 越权 → authorize → apply → budget`(CLAUDE.md 写的 `validate → intercept → plan` 顺序不一致) |
| 3 | `packages/backend/toolkit/toolkit-authorizer.ts:107-157` | `intent.effects.map(toPermissionEffect)`(108);`wouldAsk` 预判(114);零效果直接 allow(119);`enforce`(124);`isPermissionRejected → Decision.deny({byUser:true})`(135-141) |
| 4 | `packages/backend/permission/permission-enforcement.ts:227-248` | 按回合类型挑桥:无人值守 → `unattendedBridge`;协作 → `collabReminderBridge`(201-206,30 分钟一条 `permission:ask-stale`,无限等);系统驱动 → `timeoutAskBridge`(120s,87-94)；system 主体 + 宿主无人 → `unattendedHostBridge`(60s,155);宿主声明期限 → `hostDeadlineBridge`(CLI 档 60s,`backend-launcher.ts:316/326` → `permission-unattended.ts:74`);否则裸 `Permission`。降级法 `createAutoDenyBridge`(107-131)走正常 `respond('reject')` |
| 5 | `packages/backend/permission/permission-policy.ts:256-300, 168-224, 151-162` | 逐 effect `evaluatePermissionPolicy`:硬拒 throw;`dangerously-allow-all`;`matchGrant`;`auto-accept-edits`;否则 `ask`。`alwaysScopeOf`(151-162)→ `permission.ask({type, pattern, callId: toolCallId, title, alwaysScope, choices, …})`(282-299) |
| 6 | `packages/backend/permission/permission-asks.ts:480-560` | `Permission.ask`:**`targetChannel = channelResolver(sessionId)`**(493;`backend.ts:996-998` 装成 `engine.getChannel`,`agent-loop-stream-engine.ts:154` 缺省 `'ipc'`);`Info{id: randomUUID(), callId, targetChannel, …}`(494-510);`findEquivalentPending` 归并;进 `pending` + `promptOrder`;`emitNextPrompt` 队头才 emit |
| 7 | `permission-asks.ts:337-364` | `eventBus.emit(sessionId, {type:'permission:request', requestId, targetChannel, toolCallId, messageId, permissionType, title, pattern, metadata, alwaysScope?, choices?})`;**会话总线**,盖 sequence 进环形缓冲;契约 `packages/shared/events/session-events.ts:370-397` |
| 8 | `packages/backend/http-server/http-server-routes.ts:496-526` | 同附录 A 32;合批器对权限事件只 flush-before-event(`event-stream-coalescer.ts:11-12, 249-257`) |
| 9 | `packages/backend-client/transport/http.ts:209-220` → `events/subscriptions.ts:184` | SSE → 枢纽 |
| 10 | `apps/desktop-react/src/data/chat-port.ts:235` → `chat-source.ts:2503, 2529` | `onSessionEvent → find(sessionId)?.handleEvent` |
| 11 | `apps/desktop-react/src/data/chat-source.ts:1522` → `:1413-1455` | `foldPermissionEvent`:`request → askFromRequestEvent → patchPermissions`(1414-1418);`queued` 画等待;`settled` 按 `toolCallIds` 出局;`timeout` 按 `permissionId` 出局。壳 store 第四条车道 `state.permissions: Record<toolCallId, PermissionAsk>`(`permission-ask.ts:22-100`) |
| 12 | `apps/desktop-react/src/content/permission/PermissionSlot.tsx:27-40, 59-76` | `useChatSourceOf(s => s.permissions[toolCallId]) → <PermissionCard>`;找不到调用的卡由 `OrphanPermissions` 兜底 |
| 13 | `apps/desktop-react/src/content/permission/PermissionCard.tsx:184-208, 215-272` | 五键 `once/session/workdir/always/reject`;第四键只在 `alwaysScope` 在场时画(201-203);`choices` 在场按发问方选项画(ACP) |

**D.2 逆向:点「允许」→ 工具继续 → 结果回屏**

| # | file:line | 做什么 |
| --- | --- | --- |
| 14 | `chat-source.ts:2728-2733` → `:2158-2196` | 乐观 `canRespond:false, answered`;`port.respondPermission`;失败回滚。收尾归 `permission:settled` |
| 15 | `apps/desktop-react/src/data/chat-port.ts:292-295` | `sessionCommands.emit({command:{type:'command:permission-respond', toolCallId, decision}})`;信封里没有 channel、没有 requestId |
| 16 | `packages/backend/session/session-client-api-commands.ts:188-245, 161-174` | HTTP 下 `PERMISSION_RESPOND → emitToBus({...record, channel: adoptPendingPermissionChannel(...)})`(237-241):显式 channel 优先,否则 `getPendingPrompts` 按 `requestId` 再按 `callId` 找 `targetChannel`,找不到答 `'api'` |
| 17 | `packages/backend/permission/permission-asks.ts:377-424` | `bus.onAnySession('command:permission-respond')`:`byRequestId ?? findPendingByCallId`(384-387);指向未 emit 的排队卡 → 忽略(393-396);**`expectedChannel !== cmd.channel` → warn 并忽略**(403-407);→ `respond({permissionId, response, rejectReason})` |
| 18 | `permission-asks.ts:565-700, 273-283, 297-330, 661-683` | `always` 且 `!canGrantAlways`(596)→ 返回 false 卡继续挂;`reject` → `settlePendingReject`;`session` → `addGrant({scope:'session'})`;`always → addGrant({scope:'workspace', pattern:'<scheme>:*', workspaceRoot})`(661-683);`settleNewlyGrantedPending`;`emitSettled {requestId, toolCallIds[], decision}` |
| 19 | `permission-policy.ts:282` → `toolkit-authorizer.ts:124` | `await permission.ask` resolve → `Decision.allow({asked, answers})` |
| 20 | `toolkit-runner.ts:189-193` | deny → `Outcome.denied`;否则 `tool.apply(intent.approved(decision))` → `budget.finalize` |
| 21 | `packages/backend/toolkit/toolkit-ipc-observer.ts:219-230, 269` | `Outcome.denied + byUser → {success:false, rejected:true}` |
| 22 | `engine/stream/engine-stream-session-event-recorder.ts:1085` → `session-event-broadcast.ts:63` → `chat-source.ts:1518-1520` → `reducer.ts:1569` | `tool/result` 落账 → SSE → `feedLedger` → `outcome==='denied' → rejected:true`。**权限本身不进账本** |

**D.3 专题**:「始终允许」存 `<permissionsDir>/workspace-grants.json`(`permission-runtime.ts:31-52`,`permission-grants.ts:102-103, 145-181`),判在 `matchGrant`;`mcp_consent`(`packages/shared/toolkit/effects.ts:210`;`mcp/mcp-elicitation.ts:100-121`)先 `matchGrant` 再**直接 `Permission.ask`**,绕过 runner / Authorizer / `enforcePermissionPolicy`,不经任何超时桥,不带 `alwaysScope`;`userOnly` 在 `resource/resource-shell-provider.ts:142-145` plan 期抛 `ShellOpUserOnlyError`(自述 76);待答卡恢复两种来源并存:SSE 回放(总线有 sequence)与 `reconcilePermissions → permission.getPending`(`chat-port.ts:291` → `permission-client-api.ts:49-56`),后者在起底完成(`chat-source.ts:1163`)与缺号重折(1214)末尾整份替换(1471-1497,`permissionRev` 防串号)。

**D.4 病与双产地**:① `permission:timeout` 后端非测试零处 emit(壳 `chat-source.ts:1449`、`session-subscriber.ts`、`permission-client-api-pending.ts` 消费);② `POST /api/permissions/:id/respond`(`http-server-routes.ts:216, 453-462`)→ `permission-client-api-pending.ts` 自己维护一份 `pendingPermissions` 镜像并自己拼命令 —— 第二产地,React 壳不用;③ `chat-source.ts:1462` 注释说「SSE 不重放、`?after=` 只补账本行」与 `event-bus.ts:117-124` 事实不符;④ `Permission.respond` 返回 false 时 RPC 仍 `success:true`,壳停在「已答等确认」直到下次 `reconcilePermissions`;⑤ `mcp_consent` 在 CLI 档 / 无人值守下永远 pending;⑥ `Decision.allow.asked` 来自预判 `wouldAsk`(authorizer 114/152),与 `enforce` 实际问没问是两次评估。

**形状转换 8 次**:`Invocation → Intent.effects → PermissionEffect[] → Permission.Info → PermissionRequestEvent → SessionEventEnvelope / SSE 帧 → PermissionAsk(壳)→ PermissionRespondCommand → Permission.Response → Decision → Outcome → OnethingToolExecutionResult → 账本 tool/result → ToolCall.rejected`。**追丢点**:事件名常量两端一致(`SESSION_EVENT_TYPES`);toolCallId 对账两次反查(adopt 与 initialize 监听器各一次),无 `callId` 的 ask 壳整条丢(`permission-ask.ts:108`);`targetChannel` 缺省 `'ipc'`、adopt 找不到补 `'api'` → 必然 mismatch 但以 warn 形式、壳得到 `success:true`。

### 附录 E 旅程⑤:会话列表(11 跳)/ 切换会话(12 跳)

**E.1 列表**

| # | file:line | 做什么 |
| --- | --- | --- |
| 1 | `apps/desktop-react/src/expose/components/SessionTree.tsx:70`(`NavRows.tsx:64` 同口) | `useSessionsSource(st => st.sessions)` |
| 2 | `apps/desktop-react/src/data/sessions-source.ts:1078-1090` | `start()`:先订 `port.onSessionEvent`(1084)后拉 `sessionsQuery.ensure()`(1090) |
| 3 | `sessions-source.ts:342-350` | `createQuery('sessions.list', () => port.listMeta())`;`equals` 逐条 `sameSession` |
| 4 | `apps/desktop-react/src/data/sessions-port.ts:125-128` | `sessionsApi = client.api(sessionsRouter)`;`listMeta` |
| 5 | 同附录 A 9–14 | `RpcRequest{domain:'sessions', method:'listMeta'}` |
| 6 | `packages/backend/session/session-client-api.ts:255-256` → `:243-253` | `listMeta → list`:`readSession(context, SESSION_COLLECTION_PATH('@all'), 'list')`(245)→ `sessionAccess.filter`(250) |
| 7 | `session-client-api.ts:171-177, 158` → `session/session-caller-ops.ts:86-90` | `resources().read('session:@all', 'list')`;`resources = getCurrentBackendInstance().resources` |
| 8 | `packages/backend/resource/resource-kernel.ts:333-362` | `read`:解析 scheme → `guard.decide`(352-354)→ `provider.read`(362) |
| 9 | `packages/backend/resource/resource-session-provider.ts:391-395, 824` | `name === 'list' → this.list(query)` → `store.getSessionsList() as unknown as Record<string, unknown>[]` |
| 10 | `packages/backend/session/session-repository.ts:765-767, 483-484, 1200-1201` | `loadSessionsIndex → readJsonFile(<store>/sessions/index.json)`。**来源 = index.json,不读 meta.json、不重折账本**;每次读盘(`session-store.ts:123-134` 指纹缓存只给 `findSessionIndexMeta`) |
| 11 | 回程 → `sessions-source.ts:346-349, 912+` | `GetSessionsListResponse{sessions}` → `SessionSummary[]` → 按 space 投影 |

增量:`sessions-source.ts:924 onEvent` 收 `session:event`,按 488-494 那组类型判「会话动了」,`REFRESH_THROTTLE_MS = 1000`(233)后 `sessionsQuery.refetch()`(920)**整份再拉**;只有 `session:renamed`(946)/ `session:model-changed`(964)就地 patch,`session:removed`(932)单独删。

**E.2 切换**

| # | file:line | 做什么 |
| --- | --- | --- |
| 1 | `apps/desktop-react/src/content/session-projection.ts:88, 138, 157, 162, 224` | `syncSessionProjection → chatSources.setCurrent(next)`;进场 `acquire(id)`,离场 `release(id)` |
| 2 | `apps/desktop-react/src/data/chat-source.ts:2465, 2455, 2482, 2349, 567` | `acquire → retain`:停靠池有就复用;没有才 `createChatSource`;`release` 停进池,`CHAT_SOURCE_DOCK_LIMIT = 8`(Map 插入序即 LRU) |
| 3 | `chat-source.ts:555, 1117-1123, 162` | 起底:最多猎 `CHAT_PAGE_HUNT_LIMIT = 8` 页,`port.readPage(sessionId, {limit: 24, before?})` —— **冷载只拉尾页** |
| 4 | `apps/desktop-react/src/data/chat-port.ts:227, 211-221, 207` | `readPage → readSession(sessionId, 'page', query) as SessionTailPage` → `resources.read({ref:'session:<id>', read:'page'})`;结局 `ReadView` 四支 |
| 5 | 同附录 A 9–14 | `RpcRequest{domain:'resources', method:'read'}` → `resource-kernel.ts:333, 362` |
| 6 | `resource-session-provider.ts:405-406, 926` | `case 'page' → sessionReads.pageMessagesAtWatermark(request)` |
| 7 | `packages/backend/session/session-reads.ts:254-257` | `fromEvents(() => ports.events.eventsPageMessagesAtWatermark(request))` |
| 8 | `packages/backend/session/session-events-reads.ts:412-421, 440-441` | **两条路**:活投影命中 → `messagesFromState` + `watermark: state.lastSeq`;否则 `withEventReader` 开 `events.jsonl` 重折一页。不读 meta.json、不走旧 `messages.jsonl`(`session-reads.ts:164-168` 化石回落只在 `listMessages` 整份路上) |
| 9 | `packages/backend/session/session-resource-spec.ts:220-241` → `chat-port.ts:227` | `SessionTailPage{messages, hasMoreBefore, nextBefore, watermark}` → 信封 → JSON → cast |
| 10 | `chat-source.ts:1147, 1154, 388` | `mine.lastSeq = watermark`(**这就是「检查点」**)、`hydrated = true`;起底期间到的事件攒在 `pendingLedger` 后回放 |
| 11 | `chat-source.ts:1284-1304, 1069, 138` | 续折:`seq <= lastSeq` 丢、`seq !== lastSeq+1` → `resync` → `chat-port.ts:233 sessionEventsApi.listRaw` 整本重折(`REFOLD_THROTTLE_MS = 3000`) |
| 12 | `apps/desktop-react/src/platform/connection.ts:139-143` → `http-server-routes.ts:467, 490` | 只建一个传输、**不传 `after`、不传 `sessionId`** → 服务端 `sessionId = '*'` 全部会话一条流;`?after=` 只在传输层断线重连时自动挂(`http.ts:196-197, 216`)。**切换会话不订新流、不触发回放** |

**形状转换**:列表 6 次(`index.json TMeta[]` → `SessionMeta[]`(repository 766-768)→ `Record<string,unknown>[]`(provider 824)→ `{sessions}`(client-api 248-252)→ JSON → `SessionSummary[]`(source 346-349)→ 按 space 投影);切换 6 次(账本记录 → 一页消息(events-reads 417/441)→ `SessionTailPage` → `ReadOutcome` 信封 → `ReadView` → cast(chat-port 211-227)→ fold 态(chat-source 381-402, 1147-1154)→ 段模型(`content/assemble/index.ts:61-86` LRU 2000 段))。
**追丢点 8 处**:`read(name: string)` 字符串 switch + `query: unknown`(provider 391-413;契约 `session-resource-spec.ts:300/430` 只是 JSON schema);双重 cast(824);`(value as {sessions}).sessions`(client-api 250);`as SessionTailPage`(chat-port 227);`(event as {seq?}).seq`(chat-source 1184/1284,信封上 `seq` 不是必填);`'*'` 字面量(routes 467);列表每次读盘不吃缓存(repository 484);增量 = 整份 refetch(source 920)。

### 附录 F 协议盘点(13 种形状)

| # | 形状 | 信封 | 序号 / 回放 | 错误 | 谁在用 |
| --- | --- | --- | --- | --- | --- |
| 1 | `POST /api/rpc` | `RpcRequest{domain, method, payload}`;上下文 `RpcDispatchContext` 不在信封里(`packages/shared/ipc/rpc.ts:17-60`) | 无 | `{ok:false, error:{message, code?}}`;派发器自己的 code 只有 `UNKNOWN_DOMAIN / UNKNOWN_METHOD / BAD_REQUEST`,处理函数失败**不带 code**(147-178);SDK 转 throw `RpcError`(`router-client.ts:30`) | 契约 55 只文件;名册 47 个域(`http-server-client-api-roster.ts:83-355`);壳所有 `client.api`;CLI `apps/cli/src/backend-requests.ts:6`;主进程 `core-client.ts:65`、`shell-resources.ts:106` |
| 2 | SSE `session:event` | `id: <总线 sequence>` + `SessionEventEnvelope{sessionId, sequence, timestamp, event}`(`http-server-sse.ts:17-20`,`event/event-types.ts:15-22`) | `?after=` 优先、`Last-Event-ID` 回落(`routes.ts:471-475`);环形缓冲 1000(`event-ring-buffer.ts:29`);`replay(after+1)`(`live-delivery.ts:49-50`) | 1MB 积压 → `transport:resync-required` 后断连(`sse.ts:61-73, 100-108`);写阻塞 30s 杀连接(41-45) | 壳 `chat-port.ts:235`、`sessions-port.ts:141`、`connection.ts:157`;CLI `backend-ask-stream.ts:2`;手机端 `/api/sessions/:id/events`(`routes.ts:213`,`apps/mobile/src/lib/event-stream.ts:10,109`) |
| 3 | SSE `session:stream` | `{sessionId, chunk: StreamChunk & {messageId?}}`(`packages/shared/events/envelope.ts:51-54`),16ms 合批 | **无 id、不回放**(`event-stream-channel.ts:13`) | 同 2 | 壳 `chat-port.ts:236`;CLI |
| 4 | SSE 全局事件(帧名 = `type`) | 原样 `GlobalEvent`(`http-server-global-events.ts:71-79`);出网名单 `GLOBAL_EVENT_LEAVES_PROCESS`(`global-events.ts:404-497`):出网 15 种、不出网 6 种 | 无 id、不回放;总线有 `globalSequence` 但不出网(`event-bus.ts:341-346`) | 无 | 壳 9 只 port 经 `onAny` 按 `frame.name` 挑;主进程 `core-client.ts:82`、`shell-resources.ts:108` |
| 5 | SSE `settings:changed` | 整份脱敏 `AppSettings`(`global-events.ts:55-66`;`settings-events.ts:52-62`、`settings-client-api-change-events.ts:56-64`) | 不带 id | 无 | 壳三只 port;主进程(收到后重拉) |
| 6 | 另外 7 条 SSE 路由 | `/api/oauth/events`(`routes.ts:157`)、`/api/voice/events` + `/api/voice/runtime-commands`(165-166)、`/api/todo-plan/events`(167)、`/api/scratchpad/events`(168)、`/api/files/watch/events`(183)、`/api/media/events`(192);裸 `response.write` 无背压(`sse.ts:110-116`) | 无 | 无 | **React 壳一条不用**(`files-port.ts:36-44` 明说 watch 不在枢纽上) |
| 7 | REST 残留 | `GET/POST /api/sessions`、`/api/session-messages/page`、`/api/streams/abort`、`/api/sessions/:id/max-tokens`、`/api/permissions/:id/respond`、`/api/search/actions`、`/api/media/file/:name`(`routes.ts:196-234`) | — | `{success:false, error}` + HTTP 状态码 | 只有手机端(`apps/mobile/src/lib/rpc.ts:7-9`) |
| 8 | Electron IPC ×3 | `host:connection → {baseUrl, token}`(`electron/main.ts:436`,`preload.ts:37`);`host:client-action` 七个动词(`packages/shared/contracts/client-action.ts:19, 79-111`,`main.ts:449`);`host:native-view`(`browser/native-view-ipc.ts:197`) | 无 | `ClientActionDone`(`client-action.ts:97`) | `src/platform/host.ts:21,136` |
| 9 | 主进程单向推送 ×2 | `host:fullscreen`(`main.ts:203,348`);`host:backend-state → BackendHostState`(`client-action.ts:56-70`,`main.ts:172,362`) | 窗口建好后补发一次 | 无 | `preload.ts:32,76`;`host.ts:137` |
| 10 | shell dispatch | 去:全局事件 `resource:shell-command{shellId, callId, kind, scheme, op, ref, params}`(`global-events.ts:170-230`);回:RPC `resources.shellResult`;登记 `mountShell / unmountShell`、报事实 `resources.emit`(`packages/shared/ipc/resources.ts:262-283`) | 广播 + 载荷 `shellId` 自对号;断线窗口的命令就丢,10s 超时 → `ResourceHomeUnavailableError`(`resource-shell-dispatch.ts:97, 314-353`);心跳 30s / 90s 过期(`resource-shell-registry.ts:133`,`electron/shell-resources.ts:15,33`) | `ShellCommandFailedError`(`dispatch.ts:65`) | 主进程 `shell-resources.ts:103-124`(`browser:`);渲染层 `src/resources/shell-host.ts:222,383`(`workbench:`) |
| 11 | 发现文件 `run/http.json` | `HttpDiscoveryRecord{port, host, token?, pid, startedAt, owner, launcher?, cdp?}`(`packages/shared/backend/http-discovery.ts:95-109`),0600(`http-server-discovery.ts:69-73`) | 活性看 pid | — | 主进程、CLI、`backend-client/http-discovery-io.ts:46`、vite 代理 |
| 12 | `GET /api/capabilities` | `RuntimeHostCapabilities`(`http-server-capabilities.ts:27-80`,`routes.ts:148`) | — | — | SDK `Transport.capabilities()`(`types.ts:95`) |
| 13 | 终端输出 | 全局事件 `terminal:data{terminalId, seq, data}` / `terminal:exit`(`global-events.ts:226-237`);补发靠 RPC `terminal.attach` 回放 + `lastSeq` + `generation`,`terminal.ack` 流控(`packages/shared/ipc/terminal.ts:89-126, 181-191`) | 自带 `seq`(与 SSE id 无关);壳按 `seq <= lastSeq` 去重(`content/terminal/session.ts:44-59, 128-130`) | — | `data/terminal-port.ts:102-121` |

壳里零处直接 `fetch(` / `EventSource` / `WebSocket`;附件以 RPC 载荷走;唯一的流就是 #2/#3 那条 SSE(SDK 自己解析,`backend-client/transport/sse.ts:2-8`)。

**同一件事两种形状(9 组)**

| 事 | 查 | 推 | 问题 |
| --- | --- | --- | --- |
| 命令 | RPC `session-command.emit`(`packages/shared/ipc/session-command.ts:47-51`) | 处理函数 `eventBus.emit(sessionId, command)`(`event-ipc-operations.ts:70-72`);`SessionBusMessage = SessionEvent \| SessionCommand`(`session-events.ts:771`);引擎 `onAnySession(commandType)`(`agent-loop-stream-engine.ts:339-341`) | 命令占会话 sequence、进环形缓冲;SSE 的 `onAnySessionAny` 不按类型过滤(`live-delivery.ts:44-48`),**`command:*` 作为 `session:event` 广播给所有客户端**,壳静默丢 |
| 权限待答 | `permission.getPending`(`permission-client-api.ts:49-54`) | `permission:request / queued / settled / timeout` | 壳两边都接,注释自认会打架(`chat-source.ts:1471-1475`) |
| 设置 | `settings.getSettings` | SSE 整份 + 总线 `{changedKeys}` 同名(`global-events.ts:408-413` 因此禁出网) | 收到的人都重拉 |
| 会话创建 / 删除 | `sessions.list` | 账本 `session/created` + `session:removed`(SDK `session-lifecycle.ts:58-102`);全局 `session:created / deleted / switched` 也出网(`global-events.ts:414-416`,只 `scheduler-agent-task-runner.ts:178` 与插件 API 在发) | 同一事实三条路 |
| 终端 | `terminal.attach` | `terminal:data` 自带 seq | 两套序号,设计上有意 |
| ACP 状态 | `acp.sessionState / getAgents` | `acp:session-state / agent-state`(`global-events.ts:459-468`) | 壳 `acp-session-state-source.ts:84-85`、`acp-agents-source.ts:91-92` |
| 额度 / OAuth / 凭证锁 | `providers.quota / oauth.status / spaces.credentialsStatus` | `provider:quota / oauth:* / credentials:locked` | `provider-settings-port.ts:297-304`、`meter-port.ts:71`、`credentials-port.ts:82` |
| 资源事实 | `resources.list / describe / read` | `resource:event` | 注释规定断线错过就重读(`global-events.ts:16-19`) |
| 消息分页 | `sessionEvents.list / listRaw`、`chat.history` | `session:ledger-event` 逐条 | 壳用账本 `record.seq` 做水位,不用总线 `envelope.sequence` |

### 附录 G 前端 emit 与事件订阅链

**G.1 壳里全部 `.emit(`(非测试 11 处;`packages/backend-client` 零命中)**:`data/chat-port.ts:266, 282, 287, 293`(send / abort / retry / permission-respond,**命令**)、`data/commands-port.ts:92`(compact,命令)、`resources/shell-host.ts:383`(`resources.emit` 报事实,**事件**,壳→后端)、`content/editing/editor-document.ts:111,130,138`(类内部广播)、`dev/todo-lab-port.ts:95,101`(dev)。
**G.2 自造订阅**:`listeners = new Set<() => void>()` + `useSyncExternalStore` 共 22 处声明(`platform/connection.ts:91`、`data/kernel/query.ts:196,382`、`kernel/mutation.ts:64`、`data/chat-source.ts:2426`、`data/home-dir.ts:66`、`data/browser-find.ts:53`、`data/browser-notices.ts:65`、`data/pet-source.ts:239`、`data/music-source.ts:408`、`theme/theme-source.ts:252`、`components/snap-hint.ts:13`、`ui/drag/DragSession.ts:206`、`pets/stage-controller.ts:80`、`content/terminal/session.ts:136`、`content/editing/editor-document.ts:74`、`dev/MusicLab.tsx:258,345`、`dev/todo-lab-port.ts:27`、`services/perf.ts`);`useSyncExternalStore` 出现在 20 个文件;没有 zustand、没有 `EventTarget / CustomEvent`。SDK 的 `EventHub` 只有 `on / onAny / onStatusChange`,没有 `emit`(`subscriptions.ts:184-200`)。

**G.3 事件逐层**

| 层 | file:line | 做什么 | 形状 |
| --- | --- | --- | --- |
| 总线 | `event/event-bus.ts:98-143, 404-460` | 分 sequence、封信封、环形缓冲 1000、扇出(handler try/catch) | `SessionEvent → SessionEventEnvelope` |
| 流通道 | `event/event-stream-channel.ts:37-60` | 扇出,无缓冲无回放 | `StreamChunk` |
| 门面 | `session/session-client-api-live-delivery.ts:39-66` | `'*' → onAnySessionAny`;指定会话且有 `afterSeq` → 先 `replay` 再 `onAny`;`audience.covers` 授权 | 不变 |
| SSE 出口 | `http-server-routes.ts:466-525` | `sessionId` 缺省 `'*'`(467);每连接一只合批器;退订随 `close`(`sse.ts:96-97`)+ `coalescer.dispose()`(522) | → SSE 帧 |
| 合批器 | `event/event-stream-coalescer.ts:235-368` | 16ms(244);只攒四种 delta(296-299);`tool-progress` 直送(284-293);任何会话事件先 flush(253-258);盖 messageId | 多条 delta → 一条 |
| SDK 传输 | `backend-client/transport/http.ts:182-240` | 自己 fetch + 解析;`id` 记为 `after`(216);断线退避 `min(1000·2^n, 30000)`(229-239) | → `TransportEvent{name, data, id?}` |
| SDK 枢纽 | `backend-client/events/subscriptions.ts:55-200` | 单连接多路复用;第一个 `on` 拉流、最后一个退订 abort(118-125, 163-170);无去重 | → `on(name, data)` |
| 壳 | 17 个文件 22 处(`sessions-port.ts:141-142`、`chat-port.ts:235-239`、`connection.ts:148,157`、`provider-settings-port.ts:297,303`、`theme-port.ts:78`、`notes-port.ts:87`、`theme-settings-port.ts:75`、`terminal-port.ts:104`、`browser-port.ts:111`、`resource-port.ts:62`、`meter-port.ts:71`、`credentials-port.ts:82`、`agent-notices-source.ts:71`、`acp-session-state-source.ts:84`、`acp-agents-source.ts:91`、`shell-host.ts:222`);主进程 4 处(`core-client.ts:82,86`、`shell-resources.ts:108,116`) | 按名挑帧 | — |

**G.4 丢与重**

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| 重连后 `?after=` | **实际不回放**:壳不带 `sessionId` → `'*'` → 跳过 replay 分支;只有手机端享受回放 | `routes.ts:467`,`live-delivery.ts:47-51`,`apps/mobile/src/lib/event-stream.ts:109` |
| 后端重拉 | 每会话 sequence 从 0 重计,`after` 失效;壳靠重折兜,主进程靠 `live && previous === reconnecting` 重登记 / 重拉设置 | `event-bus.ts:118`;`shell-resources.ts:116-120`;`core-client.ts:86-89` |
| 背压溢出 | 服务端发 `transport:resync-required` 后 `end()`;**客户端零处处理**,当普通断线 | `sse.ts:61-73, 100-108` |
| 全局事件在断线窗口 | 丢,不回放 | `global-events.ts:12-19`;`shared/events/global-events.ts:194-201` |
| 流分片在断线窗口 | 丢;靠账本事件 / 重折补 | `http.ts:18-20` |
| 环形缓冲满 | 旧的被覆盖,无缺口信号 | `event-ring-buffer.ts:36-66` |
| 命令帧 | 广播到每个客户端(多余帧),壳静默丢 | 附录 F 第一行 |
| 终端 attach + 推送重叠 | 可能重,壳按 seq 去重 | `terminal/session.ts:51-56` |

**G.5 事件名清单有几份**:`SESSION_EVENT_TYPES` 53 条(`packages/shared/events/session-event-types.ts:21-111`);`SESSION_COMMAND_TYPES` 11 条(`session-command-types.ts:19-29`);`GLOBAL_EVENT_LEAVES_PROCESS` 21 条(`global-events.ts:404-497`);流分片联合类型 7 条无常量表(`stream-chunks.ts:76-188`);`IPC_CHANNELS` 40 条、壳只用 3(`packages/shared/ipc/channels.ts:62,131,132`);SDK `TransportEvents` 3 条、16 种全局事件不在表里(`backend-client/transport/types.ts:55-59`);壳裸字符串 ≥ 12 处(`terminal-port.ts:120-121`、`browser-port.ts:112`、`resource-port.ts:63`、`acp-session-state-source.ts:85`、`acp-agents-source.ts:92`、`agent-notices-source.ts:72`、`shell-host.ts:223`、`electron/core-client.ts:83`、`electron/shell-resources.ts:109`,及 `provider-settings-port / meter-port / credentials-port` 的 `xxxPushOfFrame` 判形函数);壳派生表 2 张(`sessions-source.ts:487-495` `MESSAGE_EVENTS`、`chat-source.ts:448` `NODE_CREATING_LEDGER_TYPES`)。

### 附录 H 后端概念清单(22 个)与 provider 结构

**H.1 概念逐个**(「用量」是 `rg` 计数)

| # | 概念 | 一句人话 | 定义处 | 用量 | 判断 |
| --- | --- | --- | --- | --- | --- |
| 1 | 引擎六端口 `StreamEnginePorts` | 引擎需要而装配才有的六件可选能力,缺席 = 没这能力 | `agent-loop/agent-loop-engine-ports.ts:52,67,85,104,121,131`(汇总 139-144) | 只在 `backend-assemble-engine.ts:227-260` 填一次;读处 10 行 | 留,改叫「可选能力」;`pluginIntercept` 只剩 `postReply` 一个方法(86) |
| 2 | 宿主端口表 `OnethingHostPorts` | Electron 独有能力递进后端的唯一通道 | `backend-host-ports.ts:130`,15 格(132-190),`applyHostPorts` 220 | 三处宿主表 | 留;但只覆盖 16 只 `configure*` |
| 3 | `configure* / reset*` 单槽 | 模块级「先装后用」持有器 | 全包 `configure` 86 只 / `reset` 72 只;`ForTests` 39 只;真正成对 14 对;configure-only 72;reset-only 58 | `backend.ts` 直接调 23 只(`configureAppRuntimeAdapters` 198 里再调 14 只) | **最大负担**:装配期一次性注入的改构造参数 |
| 4 | 装配钩子 `hooks.after*` | 装配中途插代码的三个时点 | `backend.ts:257-261`,调用 838 / 994 / 1231 | 生产零使用;唯一调用者 `__tests__/store-backup-activation.test.ts:21` | **删** |
| 5 | 名册 roster | 一行一条目、顺序即挂载顺序 | `http-server-client-api-roster.ts:80`;`http-server-runtime-roster.ts:95`;`provider-vendor-manifests.ts:25`;`provider-vendor-runtimes.ts:138`;`mcp/mcp-known-servers.ts:62`;`provider-builtin-manifests.ts:94` | 叫 roster 2 只,叫 manifests / runtimes / known 4 只 | 统一叫「名册」 |
| 6 | 登记表 registry | 运行期可登记 / 撤销的表 | 文件名含 `registry` 的非测试文件 32 只 | — | 与 #5 边界只是静态 / 动态;provider 一家就有三张 |
| 7 | feature-registry / cordis | 可挂载 / 卸载功能的底座 | `feature-registry/feature-registry-context.ts:37`、`-cordis-root.ts:18`、`-table.ts:25`(全包只这 3 处 import cordis) | 使用者:名册 `mountFeature`(`roster.ts:374`)与唯一的 `FeatureDefinition` —— 自进化 `toolkit/toolkit-client-api-self-evolution.ts:122` | 第三套注册机制;去留随自进化(§6 D5) |
| 8 | client-api 第二入口 `defineClientApi` | 一个 RPC 域 = 一行 | `http-server-dispatch-table.ts:87` | 47 只 `*-client-api*.ts` | 留 |
| 9 | `own() / dispose()` | 谁起了带尾巴的东西谁登记拆除 | `backend.ts:546`;阶段表 `backend-shutdown.ts:2`(七个 phase) | `backend.ts` 内 92 处,外部 29 处 | 留 |
| 10 | 档位 launcher | 环境变量决定桌面档 / CLI 档 / 缺省档 | `backend-launcher.ts:66, 77, 138, 253, 322, 340` | 唯一读处 | 留;是第四条往端口表填格的路(`launchHostPorts` 253) |
| 11 | shell dispatch | 后端请客户端在屏幕上做一件事 | `resource/resource-shell-registry.ts:150`、`-dispatch.ts:99`、`-provider.ts:103` | 14 个导出;`home:'shell'` 18 处 | 留;「shell」一词在仓里有三义 |
| 12 | 主体 principal | RPC 边界铸一次「谁在调」 | `http-server-principal.ts:66`;类型 `packages/shared/permission/principal.ts:17` | — | 留;文件头 4-13 自述「只是把 turn-principal 复述一遍」 |
| 13 | 本机信任 `isHostLocallyTrusted` | 来访者是不是本机的唯一判据 | `http-server-host-trust.ts:118`,`configureHostLocalTrust` 85 | 51 处 | 留 |
| 14 | `RpcDispatchContext` | 宿主鉴权后铸的调用上下文 | `packages/shared/ipc/rpc.ts:43`,7 格 | 39 只后端文件 | 留;`'ipc'` 档已无生产宿主 |
| 15 | `backend-current.ts` 槽 | 进程唯一的当前实例 | `backend-current.ts:200,206,217,224,251` | 65 只文件 import;`getStreamEngine()` 11 处 | 服务定位器;与 #3 是同一种全局状态的两种写法 |
| 16 | `MemoryHolder` | 可重建缓存登记自己好被 trim | `memory/memory-registry.ts:25` | `registerHolder` 4 处 | 留 |
| 17 | `PromptSource` | 提示词的一个来源 | `prompt/prompt-composer.ts:39, 48, 101` | 实现 5 只 | 留 |
| 18 | toolkit 管线 | 每次工具调用的固定步骤 | `toolkit/toolkit-runner.ts:4, 150-158, 181, 187, 192, 201` | — | 留;CLAUDE.md 写的顺序与代码不一致 |
| 19 | `Intent.effects` | 授权只看效果 | `toolkit/toolkit-intent.ts:88`;`packages/shared/toolkit/effects.ts:236, 269` | — | 留 |
| 20 | `defineRouter` | RPC 契约 | `packages/shared/ipc/router.ts:112` | 55 只 | 留 |
| 21 | `GenericEventBus / EventBus` 等三对 | 泛型基类 vs 会话专用子类 | `event/event-bus.ts:43` / `event-session-bus.ts:10`;`event-stream-channel.ts:37` / `event-session-stream-channel.ts:4`;`event-ring-buffer.ts:23` / `event-session-ring-buffer.ts:8` | `GenericEventBus` 在 event 目录外 8 只文件直接用 | **改名** |
| 22 | 模块级 `let` 棘轮 | 禁模块级可变状态 | `docs/audit/assembly-baseline-2026-09-02.txt`(127 行) | — | 是 #3 的后果 |

**H.2 同一件事两套机制(5 组)**:① 宿主能力注入四条路(端口表 16 只 / `backend.ts` 直调 23 只 / `configureAppRuntimeAdapters` 14 只 / `launchHostPorts` 4 格);② 装配时插代码两套(六端口有人用、`hooks.after*` 没人用);③ 按能力登记三个词三种实现(roster / `*-registry` 32 只 / cordis);④ 全局状态两种写法(`backend-current` 实例槽 65 处 vs 模块级 configure 单槽 86 只);⑤ 主体铸两次(`agent-loop-turn-principal.ts` 每回合、`http-server-principal.ts:66` 每 RPC)。

**H.3 provider 今天的组织**

```
provider/base/        21 文件:BaseAgentProvider(provider-base-agent.ts:21,abstract)
                      → HttpAgentProvider<TBody,TChunk>(provider-base-http-agent.ts:61,abstract,模板方法)
                      + 策略接口 AuthStrategy / UsageNormalizer / ErrorMapper / SamplingPolicy / CachePolicy / ToolChoicePolicy / ThinkingWire(provider-base-thinking-wire.ts:14)
provider/wires/       17 文件:4 只类 extends HttpAgentProvider —— OpenAIChatWire(:159) / OpenAIResponsesWire(:405) / AnthropicMessagesWire(:304) / GeminiWire(:318)
provider/dialects/     9 文件:每条 wire 一份配方函数 defineOpenAIChatDialect(recipe.ts:256) / defineResponsesDialect(:374) / defineAnthropicDialect(:136) / defineGeminiDialect(:155),各带 create*Provider
provider/thinking/    15 文件:17 只 ThinkingWire 类(两棵小树各一 abstract)
provider/model-families/ 5 文件:型号家族 ≠ 服务商
provider/vendors/     73 文件,14 家,每家 3–9 文件
provider-call/         9 文件:provider-call-chat.ts:131 generateChatResponse、provider-call-factory.ts:79 createAgentProviderFromRuntime
```

`Dialect` 接口(`provider/base/provider-base-dialect.ts:73`):`id, label?, wire, referenceFor?, endpoint, auth, request, parts?, attachments?, usage?, reasoning: ThinkingWire[], errors?, toolCalls?, finish?, toolChoice?, sampling?, cache?, extraBody?, thinkingIntent?(), quotaFromHeaders?()` —— 每格是策略对象。
`ProviderManifest`(`provider/provider-manifest.ts:130`):纯数据(id、name、dialect 字符串 id、auth、models、billing、modelRules、defaultBaseUrl、envVars …)。
`VendorRuntime`(`provider/vendors/provider-vendor-runtimes.ts:110-135`):`id` 必填,其余全部可选钩子(`thinkingWires? quotaSources? oauth? createModelsFetcher? fallbackModels? nativeTools? createProvider?`)。
一次对话:`provider-call-chat.ts:131` → `provider-factory.ts:234 createAgentProviderFromRuntime` → `agentProviderRuntimeFactories`(170;489 从 `VENDOR_RUNTIMES` 填)→ 该家 `createProvider` → 四只 `create*Provider` 之一 → `switch (dialect.wire)`(276-297,全包唯一认识 wire 名的地方)→ `new XxxWire(ctx, dialect)` → 模板方法 `streamTurn`。

**H.4 服务商 × 行为维度**

| id | wire | thinking | oauth | quota | 列表口 / 兜底 | nativeTools | 自带代码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| openai | responses | 公共 | – | – | – | – | 179 行 dialect |
| codex | responses | 公共 | ✓ | ✓ | ✓ | ✓(唯一) | 9 文件 62 导出 |
| grok | responses | 自家 `GrokEffortWire` / `GrokResponsesReasoningWire`(`grok-thinking.ts:51,71`) | – | – | 兜底 | – | 281 行 |
| grok-oauth | responses | 同 grok | ✓ | – | 兜底 | – | 18 行 |
| claude | anthropic | 默认 | – | – | – | – | 19 行 |
| claude-code | anthropic | 默认 | ✓ | ✓ | – | – | 29 行 |
| gemini | gemini | `GEMINI_THINKING_WIRES` | – | – | – | – | 30 行 |
| deepseek | chat | 自家 `DeepSeekInferredThinkingWire`(`deepseek-thinking.ts:35`) | – | ✓ | – | – | 自家 `SamplingPolicy`(`deepseek-dialect.ts:63`) |
| kimi | chat | 公共 | – | ✓ | – | – | `KimiSamplingPolicy`(90)、`thinkingIntent`(62)、`KimiFileExtractChannel` |
| kimi-code | chat | 同 kimi | ✓ | – | – | – | 37 行 |
| zhipu | chat | 自家(`zhipu-thinking.ts:10`) | – | – | – | – | 18 行 |
| qwen | chat | 自家(`qwen-thinking.ts:33`) | – | – | – | – | 37 行 |
| openrouter | chat | 公共 | – | ✓ | – | – | 228 行 |
| github-copilot | chat | 无思考 | ✓ | – | ✓ | – | 21 行 |

真正有差异的维度 7 个;14 家里 6 家 dialect ≤ 37 行。一家最少 3 文件 8 导出(openai),最多 9 文件 62 导出(codex),中位 4–5 文件;名册外只动两只名册各一行(`provider:drill` 证明)。
`class … extends` 在 provider 下 22 处,全在基础设施层(4 只 Wire、`ExternalAgentProvider extends BaseAgentProvider`(`provider-external-agent.ts:151`)、13 只 ThinkingWire、3 只 Error);`vendors/` 下只 5 处、全是 thinking 线型,没有一家有 `XxxProvider extends`。
provider 一家三张登记表:`ProviderManifestRegistry`(`provider-manifest.ts:273`)、`registerDialect`(`provider-base-dialect.ts:145`,`manifest.dialect` 字符串经 `getDialect(id)` 153 查回 —— `provider-factory.ts:381,406`)、`agentProviderRuntimeFactories`(`provider-factory.ts:170`);另有 `auth-registry.ts:20`、`quota/provider-quota-registry.ts:22`、`provider-native-tools.ts:23`、`settings-model-registry-service.ts:73`、`provider-client-api-models.ts:102` 五处各扫 `VENDOR_RUNTIMES`。
死码:`vendors/{claude,gemini,deepseek,codex}/<id>-agent-provider.ts`(56–90 行)只被 `__tests__` import。
不造子类的原话:`docs/design/provider-oop-2026-08.md:8`「Wire 类决定管线,Dialect 是类型化的组合配方」、`:25`「子类不可覆盖顺序」、`:95-96`「组合优先,必要时继承;不允许为了每家一个类而造空子类」、`:103` 架构测试禁 `base/` 下 `switch (dialect.`。
