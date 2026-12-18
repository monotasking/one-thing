# 排期:新后端 S0–S4(2026-10-10,审阅后修订版)

> 配 `handoff.md`(下称「交接」)读。交接 §7 是五期的一句话总表,这里把每期切成批:每批写**做什么、落在哪些文件、完成标志、估时**。估时按「一天一个有效的 agent 会话、用户只在标 ★ 的地方审」粗估,不是承诺;每批都是若干笔提交,每笔只做一件事(交接 §10)。
>
> **完成标志的约束(U12 agent 友好)**:每批的「完成标志」都必须是命令跑得出来的(`bun run …` / 门 / 测试 / `onething-next … --json` 加断言),没有「打开桌面看一眼」;写不成命令的标志回来改成命令。
>
> **10-10 审阅后的修订**(交接 U16–U18):流式块走信号不落账;跨 Run 编排只有 Job;删 S1-d;收件账本从 S0-5 挪到 S2-a;S0 补六件通用件、砍提前付费的几样;服务商从 S0 起就是扩展;客户端 SDK 开 `packages/client-next`。

## 0. 总表

| 期 | 批 | 做什么 | 估时(天) | 审 |
| --- | --- | --- | --- | --- |
| S0 骨架 | S0-0 | 立包、立门、CI(**已做,10-10 提交 7fc42b305…800bb9516**) | 2 | |
| | S0-1 | 存储布局表 + 通用 `Ledger<R>` + 记录类型与折账 + 派生索引 + 金样账本 | 3 | |
| | S0-2 | 七个阶段相位 + 会话环境 + 扩展宿主(只 builtin 档) | 3 | |
| | S0-3 | 一轮:Run、原语、默认循环、协议类、DeepSeek 扩展、三工具、权限桌 | 4 | |
| | S0-4 | 契约(zod)、HTTP / SSE、`client-next` SDK、CLI(契约生成子命令 + `chat`) | 3 | |
| | S0-5 | 环境与提示词的底座(独立 system 消息、回放、三个内容源、分段预算)+ 六件通用件(设置 / 账本读 / 模型元数据 / 扩展存储 / 宿主档位 / 时钟)+ 扩展登记工具 + S0 完成标志(**已做,10-16 至 10-17,十一笔 b88794422…cd0a8ecde;`--real` 档 10-17 用户手跑真 DeepSeek 全绿,S0 六条完成标志全部命中**) | 3 | ★ S0 完成标志 |
| S1 试车 | S1-a | 入门层三题:T3 花费、T4 标题、T1 翻译(**已做,10-17**) | 2 | |
| | S1-b | 拦截与环境三题:T2 工具前审查、T5 压缩、T7 agent 定义(**已做,10-17**) | 2.5 | |
| | S1-c | 服务商题:T12 Anthropic 协议类 + 一家(**已做,10-17**) | 2 | |
| | S1-d | 生命周期三题:T13 子进程、T14 Worker + 派生存储、T15 宿主能力(**已做,10-17**) | 2 | |
| | S1-e | 成绩表脚本 `next:scorecard`(**脚本已做,10-17**) | 0.5 | ★ 用户审第一次(待) |
| S1.5 请求面 | S1.5-a | 工具面:会话种类 `chat` / `coding`、工具集合、用法段、缺省 agent 按种类(`tool-surface.md` §8,四笔) | 2.5 | |
| | S1.5-b | 附件:引用形与 `send`、解析步与模型输入能力位、两只协议类编码、引用路(`attachments.md` §6,四笔) | 3 | |
| | S1.5-c | 项目模式:`project` 种类与父子 + `api.sessions.*`、project 扩展、目录压缩、历史工具、两只缺省 agent(`project.md` §10,五笔) | 4 | ★ 三份正本的拍点按写的倾向执行,开工前有异议改正本 |
| S2 过程层 | S2-a | `Job` + 收件账本 + 事件源集合 + 定时器事件源 + 崩溃恢复四条(**已做,10-18**) | 5 | |
| | S2-b | T11 定时、T9 固定流程(带人工确认),用 Job 写;T6 goal 与 T8 委派不做(10-18 退役,U31 / U30)(**已做,10-18**) | 2 | |
| | S2-c | `branch` 原语 + T10 分叉对比(**已做,10-18**) | 2 | |
| | S2-d | 成绩表更新、核心封板(核心入口导出的 class 数与行数记档)(**已做,10-18**) | 0.5 | ★ 用户审第二次(待) |
| | S2-e | 核心原语:无会话 run(`api.sessions.runOneShot`),deep-search 扩展消费(**11-25 用户拍 A**) | 0.5 | ★ 已拍 |
| S3 长功能 | S3-1 | 日用必需:另两只协议类、用户常用的几家服务商、凭证池与钥匙串、MCP、用量 | 10 | |
| | S3-2 | 外部 agent 与事件:ACP、微信事件源 + 路由 workflow、YAML 装载器、`user` / `dev` 档与第三方加载 | 7 | |
| | S3-3 | 检索索引、笔记、接入目录、技能(**10-18 用户拍定先不做**;10-23 U46:检索索引不做,搜索收窄成聊天内查找与列表挑选;笔记按 `notes.md` 重做;**P-1 列表挑选 10-23 已做**:核心加 `pick/`(匹配与读法包登记表,封板后第一个新核心目录,基线随它重写)+ 扩展 `pinyin` + `session.list` 的 `query`,正本 `picking.md`) | 6 | |
| | S3-4 | 语音、生图、其余按切换清单(或退役);协作不做(10-17 退役,交接 U28)(**10-18 用户拍定先不做**) | 按需 | 每只扩展可单审 |
| S4 接界面 | S4-a | 桌面按开关拉起新后端,发现文件形状不变 | 2 | |
| | S4-b | 会话流、会话列表与 composer 换到新契约,权限卡;13 笔(`desktop-data-layer.md`) | 18 | |
| | S4-c | 设置页:扩展列表(E2 / E7)、服务商、凭证 | 3 | |
| | S4-d | 终端、内置浏览器、改动面、Job 卡片与详情 | 3 | |
| | S4-e | 删旧包,`git mv` 改回 `backend` / `backend-client` / `shared`,合并 CLI,重写 CLAUDE.md | 2 | ★ 切换 |

合计约 80 个有效天(10-17 插入 S1.5 后)。S0 → S1 → S2 一条线,S3 的四批可按清单重排也可并行,S4 在 S3-1 之后就能开始。

## 1. S0 骨架 v0(约 17 天)

目标:交接 §5 全部;完成标志见 S0-5。

### S0-0 立包、立门、CI(2 天,已做)

> **状态(10-10):已提交。** 落地与排期的出入:门脚本住 `scripts/next-gate/`(不能叫 `scripts/gate-*/`,旧 entry 门把那一类当被测产物进程入口),七道门各带 `--self-test`,`bun run next:gate` 先自检再判;`old-import:gate` 两边都判;`extension:drill` 会把主检出里未提交的新世界改动镜像进 worktree 再演练;CI job 叫 `gates-next`。

### S0-1 存储布局表 + 账本 + 折账(3 天)

> **状态(10-10):已做,四笔提交。** 落地与排期的出入:① 折出来的助手消息 id = `runId`,`run/end` 是一轮唯一的收场记录(没有 `run/aborted`,中止是 `outcome`);② `request` 次数按 recipe / response / error 三种记录的 `requestIndex` 取最大;③ 会话账本新建时把 `ledger/opened` 也交给索引回调,否则增量索引与重扫的 `ledgerVersion` 对不上(测试抓到的);④ 金样按场景分五份(基本一轮 / 工具与权限 / 压缩分支元数据 / 拒发中止出错 / ext 与未知),另有一条测试断言每种核心记录类型至少出现在一份里;⑤ 冒烟脚本是 `bun scripts/next-gate/ledger-smoke.ts`(bun 直接跑 TS),实测两万条记录 3.0MB,读加折 255ms;⑥ 契约包的测试文件不受「只引自己」约束,zod 预先列为唯一允许的依赖。`Storage.sweepTemp`、GC、占用统计没写(没有消费者)。

- `storage/storage.ts`(入口;`Storage` 类按 store 根构造,一步步传下去,没有全局 getter;根 = `--store` 或 `ONETHING_NEXT_STORE_PATH` 只在进程入口读一次,缺省 `~/.onething-next`)、`storage-layout.ts`(布局表,每行 `{ path, owner, kind, version, retention }`,五类 truth / derived / blob / temp / log 加 run)、`storage-atomic-write.ts`(临时名 → fsync → rename,建文件时 fsync 父目录)、`storage-ledger.ts`(**通用 `Ledger<R>`**:只追加、读时截掉不完整尾行并记日志、`seq`、追加前核对文件长度抓外来写者、`append(record, { durable })` 决定要不要 fsync、第一条记录 `ledger/opened { version }`;会话 / 收件 / Job 三本账共用它)、`storage-blob-store.ts`(内容寻址,`Ref { hash, bytes, mime }`,先写 blob 再写引用)。
- `packages/contract/session-records.ts`(会话账本记录类型的联合:`ledger/opened`、`session/created | renamed | archived | deleted | workdir-changed | model-changed | compacted`、`branch/created`、`message/user | deleted`、`run/start | rejected | end | aborted | stage-changed`、`request/recipe | response | error`、`part/end`(含 `truncated`)、`toolCall/call | result`、`permission/asked | answered`、`context/turn-update`、`ext/<id>/*`;每条自足,只加不改;**没有 `part/chunk`**,块是信号)、`packages/contract/session-fold.ts`(`fold(state, record) → state` 一只归约器,全量 = `reduce`、增量 = 调一次;输出 `FoldedSession { meta, branches, messages, ext }`;`ext/` 前缀调扩展交来的 `fold`;dev 下深冻结)、`packages/contract/shapes.ts`(`Ref`)。
- `session/session-index.ts`:会话列表的派生索引(`derived` 类,JSON,主线程单写者),每行 `(sessionId, lastSeq, byteLength, title, updatedAt)`,追加后更新;启动时与每本账的文件 stat 比对,只重扫对不上的那几本。
- 金样账本:`packages/contract/__fixtures__/ledger-v1/`,每种记录类型一份最小账本,测试断言折得出期望形状;版本升格只在折账入口做,永不改写文件。
- exports 加两把键:`./storage`、`./session`(S0-1 只交 `Ledger` 相关;`Session` 命令面在 S0-3)。
- **注释按三类写**(交接 §10),从这一批的第一个文件起。
- 完成标志:`bun run typecheck:next && bun run next:gate && bun run test:next && bun run next:drill` 全绿;测试覆盖:每种记录类型一条映射用例;追加 → 关 → 重开 → 重折,与关闭前相等;超 64KB 内容进 blob 并以 `Ref` 引用;尾行截断后能继续追加且 `seq` 连续;外来写者抛;索引删掉后重建一致;**append 之后、写索引之前 kill,重启后列表仍正确**;`node scripts/next-gate/ledger-smoke.mjs`:两万条记录、`kill -9` 后重开相等并打耗时。

### S0-2 七个阶段相位 + 会话环境 + 扩展宿主(3 天)

> **状态(10-11):已做。** 落地与排期的出入:① 阶段类型住 `packages/contract/stages.ts`,人话说明是新文件 `stages.md`(取代 v3 §3.3);`Appendable<T>` 是带品牌的只读数组,补丁里给普通数组、宿主拼接;可改字段有运行期对照表 `MUTABLE_FIELDS`,类型测试用 `expectTypeOf` 钉住它与 `MutableKeys` 一致;② `settle` 改成只 observe(续推原语删了,它没有可改字段);③ 环境相位是同步变换,返回 Promise 或超 50ms 都不算;④ 执行体、系统提示词模式、flags 进了环境,Plan 只剩本轮覆盖三格、askPolicy、reject、promptEphemeral;⑤ 补丁里出现类型上没开放的字段 = 这只扩展的补丁整只作废(不抛,防 `as any`),同字段双写 = 整次分发抛;⑥ 时钟是单独的 L0 功能 `clock/`(systemClock + createManualClock),宿主预算与会话环境都注入它;⑦ `extension:gate` 禁的是 `node:fs` 与 `node:child_process` 的 import(比「写调用」更严、更好判),扩展要读文件走将来的 api;⑧ `stage:gate` 的受体约定叫 `stages`,也认 `transformSync`。熔断三振、`user` / `dev` 档、`trust:gate` 按 U18 推到 S3-2。

- `packages/contract/stages.ts`(阶段名、九只阶段类型与 `environment` 相位,`STAGES` 表,全文件无逻辑;住契约包因为壳与 CLI 也要认阶段名)、`session/session-environment.ts`(`SessionEnvironment`:由声明的输入算出,任一输入变就重算、发信号 `session.environment-changed`;`environment` 相位只在这里发,同步纯函数、50ms 预算、禁调模型;环境指纹进 `run/start` 与 `request/recipe`)、`extension/extension.ts`(入口)、`extension-host.ts`(load / activate / deactivate / transform / observe,拓扑排序、预算 + try/catch;**VETO 合并走独立分支**;不做熔断三振、不做 `user` / `dev` 档)、`extension-api.ts`(入门层 api;只 builtin 档)、`extensions/builtin-extensions.ts`(名册,元素类型改成 `ExtensionDefinition`)。
- Plan 的标量字段第二只扩展再写就抛;Plan 留本轮覆盖三格。
- `extension:gate` 加两条:扩展目录零 `node:child_process`、零 `node:fs` 写调用(`writeFile / mkdir / rm / rename / appendFile`,按 TypeScript 扫描器判)。
- 完成标志:单测覆盖顺序声明成环即装载失败、超时按 `onFail`、VETO 不丢、`Patch<S>` 类型挡越界字段、同字段双写抛、环境在输入变化时重算且不变化时不重算(用注入的 `Clock` 与假输入);`stage:gate` 绿(表里已有 `environment` 行)。

### S0-3 一轮(4 天)

> **状态(10-11):已做。** 落地与排期的出入:① 忙时 `send` 不报忙,记一条 `message/user` 并入当前轮(U17 的并发模型推到普通聊天),默认循环在一次请求结束后若有并入就再发一次;② 每次请求前都从折出来的会话重算 ModelView,执行体不另存一份历史,所以工具结果、并入的消息、压缩都自然进下一次请求;助手消息的内容块按 `requestIndex` 分组成「assistant → tool」的协议消息(契约的 `toolCall/call` 为此加了 `requestIndex`);③ Plan 期间的 `run/stage-changed` 先攒着,`run/start` 落账后再写,账本顺序才对;④ `request/response` 在模型流结束时落账,工具调用在它之后;⑤ 权限卡的等待策略读 `Plan.askPolicy`,`fs_read` 免问;⑥ 服务商钥匙暂读环境变量 `ONETHING_NEXT_DEEPSEEK_KEY`(凭证池 S3-1);⑦ 假服务商是名册里的一只扩展 `fake-provider`,没脚本时回显最后一句并带上历史条数,`exports.provider` 给测试写脚本;⑧ 信号总线先是一只 L0 功能 `signal/`,S0-4 接到 SSE;⑨ 工具调用的参数不对、工具不存在、没有工作目录都走「结果不 ok」不抛。`Plan` 10-11 改名 `TurnSetup`(阶段 `turnSetup`、`setupTurn()`),排期正文里的 Plan 都读作它。v3 草图四个 bug 各一条测试:拒发在 `send` 里当场抛、执行体抛错仍发 settle 与 `run/end failed`、审查超时 = 否决、辅助请求不过 `request.before`。⑪(10-13,U20)HTTP 面改成 Hono + `@hono/node-server`,SSE 切帧改用 `eventsource-parser`(服务商流与客户端 SDK 两处),线上形状与错误码不变;客户端 SDK 的 `sseEvents` 删掉,`client-next-transport.test.ts` 用注入的 fetch 测切帧;HTTP 测试多断言客户端断开后服务端不再持有那条流。⑫(10-13,U21)去掉 RPC 信封与 `Dispatcher`:每条命令 / 查询是自己的一条 `POST /api/<契约>/<名字>`,请求体即入参、应答体即出参,失败答 `{ error: { code, message } }` 带状态码(401 / 404 / 500,其余 400);`UNKNOWN_METHOD` 改 `NOT_FOUND`;`api.rpc` 改 `api.contracts`;SDK 的 `transport.rpc(契约, kind, 名字, 入参)` 改 `transport.call(契约, 名字, 入参)`。⑬(10-14,U21 追加)路由改成 Hono 原生写法:`session/session-routes.ts` 与包根 `backend-routes.ts` 一个接口一行(`zValidator` + 字面路径),删「照契约循环挂路由」的 `ContractRoutes` 与无类型的处理函数表;`HttpServer.mount(子应用, [契约])` 当场查契约覆盖,`api.contracts` 改 `api.http.mount`;`HttpServer` 永远构造、`http: false` 只是不 `listen`;新增 `GET /api/openapi.json`。

- `session/session.ts` 入口(`send / abort / steer / respondPermission`;**`send()` 在返回前跑完 Plan**,拒发当场抛具名错误)、`session-run.ts`(`execute()` 十行量级;`drive()` 包 try/finally,保证一定发 Settle、写 `run/end`;出错与中止都记 `run/end`(`outcome: 'failed' | 'aborted'`,一轮只有一条收场记录,S0-1 定),中止时把已收到的块写成 `part/end { truncated: true }`)、`session-local-loop.ts`(`local` 执行体,零阶段调用,**每次请求前都过一次 View**)、`session-model-view.ts`(发 View;分支、压缩切片、hide / replace、转协议形状、尾块渲染)、`session-steering.ts`、`session-context-update.ts`(环境块对照上次发出做差 → `context/turn-update`)。
- `provider/provider.ts`(`Provider` 基类 + `OpenAIChatProvider` 协议类;模型元数据三格:单价、上下文窗口、输出上限)、`provider-call/provider-call-stream.ts`(发 Request / Part;块经 `SignalBus` 发 `part.chunk` 信号;**辅助请求 `models.complete` 只发 `request.after` 带 `purpose`,不跑 `request.before` 变换**)。
- `extensions/deepseek/deepseek-extension.ts` + `deepseek-provider.ts`(第一只服务商扩展,`api.providers.register(DeepSeekProvider)`)。
- `toolkit/toolkit-runner.ts`(发 ToolCall;管线固定)、`toolkit/tools/` 的 read / write / bash(效果声明)、`permission/permission-desk.ts`(按效果授权、发问记录、等待策略读 `Plan.askPolicy`)。
- 测试用假服务商 `extensions/fake-provider/`(进名册,不豁免;`Clock` 注入)。
- 完成标志:vitest 里一轮端到端 —— 两次模型请求、一次要授权的工具、流中 abort 落 `run/aborted` 且账本里不存在没有 end 的块、`run/stage-changed` 与环境指纹正确;v3 草图四个 bug 各一条会红的测试(Plan 在 `send` 里跑完;`drive` 抛错仍有 Settle 与 `run/end`;审查扩展超时 = 否决;辅助请求不过 `request.before`)。

### S0-4 契约、HTTP / SSE、SDK、CLI(3 天)

> **状态(10-11):已做。** 落地与排期的出入:① zod 用仓库里已有的 v4(单一副本),契约包与后端包都声明它;② 契约的 `signals` 字段每条带 `recover` 查询,名册测试断言 recover 的查询存在;输出用 `z.custom<T>()` 只定类型不校验(输出是后端自己的,校验的是入参这道边界);③ RPC 信封 `{ contract, kind, name, input }` → `{ ok, output } | { ok: false, error: { code, message, details } }`,校验失败 400、未知方法 404、内部错 500、契约里的错误码 200;④ SSE 只有一条 `/api/stream`,帧是 `record` / `signal` / `ready` 三种,`?session=&after=` 回放那一本账,不做 16ms 合批;⑤ 核心契约(session、backend)的处理函数住 `session/session-contract-handlers.ts` 与 `backend.ts`,扩展的经 `api.rpc.implement` 进同一只 Dispatcher;⑥ `assembleBackend(options)` 构造式装配,`Backend.own()` / `dispose()` 逆序;测试世界 `session-world.ts` 改成直接调它,不再手搭一遍;⑦ 进程入口 `backend-standalone-main.ts` 按路径接线,`core:gate` 对 `*-standalone-main.ts` 豁免;⑧ `@onething/client-next`:Transport(fetch + Bearer + SSE 生成器)、`Client.of(契约)`、发现文件读取;⑨ CLI `onething-next`:`backend start|stop|status`(`start` 用 bun 起进程入口、detached、日志进 `<store>/log/backend.log`,等发现文件)、`chat`(先取当前 lastSeq 再开流回放、NDJSON 逐帧、`--answer allow|deny` 自动答卡、Ctrl-C 发 abort 退 130)、其余子命令由契约名册生成(`<契约> <命令> 字段=值…` 或 `--input json`);退出码 0 / 1 / 2 / 3;bin 是 `#!/usr/bin/env bun`,构建到 dist 等 S4;⑩ CLI 的测试是真子进程:拉起后端、建会话、聊一轮、错误码、停掉。ModelCalls 记在飞的块给 `inFlight` 查询。

- `packages/contract/contract-define.ts`(`defineContract(id, { commands, queries, signals, errors })`,入参出参用 zod schema;**契约包只引自己 + zod**)、`shapes.ts` 补齐 Card / Detail / Inline / Page、`contract-roster.ts`(契约名册,一行一份)、`session.ts` 契约(含 `queries.environment`、`queries.ledger({ after })`、`queries.inFlight`(重连补半截回复))。
- `http-server/http-server.ts`(Bearer、`POST /api/rpc`、`GET /api/stream` 一条 SSE:账本记录按序号 + 信号;`?after=` 回放记录;**不做 16ms 合批**,消费者只有 CLI,合批到 S4-b)、`http-server-dispatcher.ts`(读契约名册,zod 校验入参)、发现文件 `<store>/run/http.json`(形状与今天相同,壳将来直接认)。
- `packages/client-next/`(`@onething/client-next`:`Transport`(fetch + SSE + Bearer)、`client.of(contract)`、信号订阅;只引 `@onething/contract`;`old-import:gate` 加它:可被 `apps/cli-next` 引,不被 `backend-next` 引)。
- `apps/cli-next/`(bin `onething-next`),**机器优先**:子命令由契约名册生成(`onething-next <域> <命令> --json`,每条命令 / 查询自动有一条);手写的只有 `chat`(流式 NDJSON、答权限卡、Ctrl-C 中止)与 `backend start|stop|status`;`--store <dir>`;退出码 0 成功 / 1 命令错误码 / 2 用法 / 3 连不上后端;错误输出是契约里的固定码。只经 SDK(门:`apps/cli-next` 零 import `@onething/backend-next`)。
- `backend-standalone-main.ts` 进程入口 + `assembleBackend(host, { clock, … })` 构造式装配(无 `configure*`、无全局当前实例、无 `Scheduler`)。

### S0-5 环境底座 + 六件通用件 + S0 完成标志(3 天)

> 10-16 并入环境与提示词的底座(讨论见 `environment.md`,它是设计正本,这里只记执行顺序与状态)。顺序:① → ② → ③ → ④,每步一笔或几笔。
>
> **状态:① 已做(10-16),10-17 按 U26 改法重做。** 10-16 的做法是差分 + 原位置回放 + `context/update` 记录;10-17 用户审时拍定「最新的直接带上」:每次请求在本轮用户消息**之前**现挂一条当前全量的环境块(含本轮一次性块),历史里不留旧的,不记录、不差分、不回放。`context/update` 记录类型、折账里的 `contextUpdates`、差分与「已看过」的计算全部删除,五份金样重生成(`rejected-aborted-error` 少一条记录,seq 重排)。
>
> **状态:②a 已做(10-16)。** 出入:三个块都由内置扩展出(`workspace` 出 `workdir` 与 `date`,`project-instructions` 出 `project`),会话功能不出任何块,这样「核心零提示词文本」能当门守;为此扩展 api 多了 `files.readText / watch` 与 `clock`(扩展仍不许碰 `node:fs`),`environment.invalidate()` 提前从 ③ 挪到这里做了;`date` 过了本地午夜由扩展自己 `invalidate`;`project` 用目录监听,文件改了下一轮就变。②b 预算表接着做。

> **状态:②b 已做(10-16)。** 出入:token 计数做成服务商的能力 —— `Provider.tokenizer(modelId)` 交 `{ method, count(text) }`,预算表记 `method`,没交的回落 `chars/4`,两种都用上一次真实用量校准;DeepSeek 按官方公布的字符比例数(汉字 0.6、其余 0.3),精确分词器与 OpenAI / Anthropic / Gemini 的接法记在 `environment.md` §9 的表里,等那几家服务商扩展进来时再接。工具定义按条记并带 `origin`(`core` / 扩展 id);历史按角色合计;system 按段(`request.before` 若整个换掉了 system,退成一段)。查询 `session.budget` 答最近一次请求的表加真实用量,CLI 子命令由契约自动长出。

> **状态:③ 已做(10-17,四笔:8a5c07d9b / 81e33acae / 9b652a034 / 1624ac21d)。** 出入:① 设置与目录分家(交接 U24):设置只放用户亲手拍的偏好,一份 `settings.json` 按扩展 id 分节、每节过清单登记的 zod schema(对空对象必须给得出缺省值)、单节 64KB 上限当门;模型列表这类目录数据不进设置,走 `models.list` 查询从服务商登记表现读;用户对模型的决定(开关、缺省、自定义)将来是设置里的稀疏表,与目录的合并只在那一条查询里做,今天没有消费者先不写。② 宿主档位是 `assembleBackend({ profile })` 一张能力名表,清单 `requires` 缺一项扩展就停在 `unmet` 带原因,依赖它的也 `unmet`;扩展状态多了这一档,`backend.status` 的扩展表带 `reason`。③ 扩展存储按清单 `storage.kinds` 开 `store/ext/<id>/<truth|derived>/`,`api.storage` 只给 JSON 读写、列出、删除与目录路径;布局表加 `ext` 一行。④ `api.ledger.read` 经 `Sessions` 读一本账(会话不存在就报错),写账本等 S1-a。⑤ `api.tools.register` 的工具来源记 `ext:<id>`,停用自动注销,登记即让所有打开的会话重算环境;环境多一格 `tools`(标量,缺省 = 登记表全部,扩展可改),`toolkit.surface(ids)` 按它出工具面,预算表的工具段也按它。⑥ 演练扩展改成把设置、存储、工具登记、账本读、时钟、阶段观察全用一遍,`next:drill` 仍只允许动名册与功能地图。

- **① 上下文更新成独立消息 + 回放**:视图层 `ModelMessage` 多一种角色 `system`,正文 `<system-reminder>` 包着 key 行(不出现 environment 字样),紧跟在那轮用户消息之后;协议类映射角色(OpenAI 一族原样 `system`,Anthropic 紧挨的 `user`);记录 `context/turn-update { messageId }` 改成 `context/update { runId, requestIndex, set, removed }`(今天 `requestIndex` 恒 0),金样跟着改;重建历史时每条 `context/update` 在原位置重现、字节与当时相同(修今天的回放洞);测试:历史字节一致、没变化没有消息、只改一个 key 只发那一个、轮级块不进历史。
- **② 内容源与预算**:`workdir` 块(会话功能自己填:路径、平台、shell)、`date` 块(按天)、`project` 块(根目录 `AGENTS.md`,没有就 `CLAUDE.md`,封顶 16KB,文件改了块就变)—— 后两者各一只内置小扩展;`request/recipe.budget` 分段估算(system 按段、system 消息按 key、工具按条并按来源、历史按角色,字符数与估算 token)+ `request/response` 真实值校准 + 查询 `session.budget`;测试:同一 agent 两个目录的会话 system 哈希相等、换目录后只多 `workdir` / `project` 两行、预算各段之和等于总估算。
- **③ 六件通用件 + 扩展登记工具**:设置(清单 `settings.schema` + `api.settings.get / patch / onChange`,落 `settings.json`)、账本读(`api.ledger.read`)、模型元数据(`queries.models`)、扩展存储(清单 `storage: { kinds }` → `api.storage` truth / derived)、宿主档位(`profile`,`requires` 缺席不激活)、时钟(已有);`api.tools.register(tool)`(停用自动注销)、环境 `tools` 一格 + `toolkit.surface(ids)`、`api.environment.invalidate()`(所有打开的会话重算并发信号)。
- **④ 收件账本与 Job 只定记录形状**(`inbox-records.ts`、`job-records.ts`)并各留一份金样,实现在 S2-a;然后 S0 完成标志。

> **状态:④ 记录形状已做(10-17)。** 出入:交接 §12.3 第 4 条的 `event/timer/missed` 落成通用的 `event/missed { source, kind, dueAt, noticedAt }`,定时器是 `source: 'timer'` —— 核心记录类型里不出现任何事件源的名字(core:gate 的精神)。Job 的 `wait` 条件有三种形状:等收件(按来源 / 种类)、等某会话账本的某类记录、等人确认。金样只验形状(seq 连续、首条 ledger/opened、每种类型都出现、run 节点带预铸 runId、woke 带游标),折账等 S2-a 有了解释器再写。
>
> **状态:④ S0 完成标志已做(10-17)。** `scripts/next-gate/chat-smoke.mjs`(`bun run next:smoke`,进 CI 的 gates-next):只用 node 起 CLI(bun 跑 `onething-next`),临时 store 与工作目录,假服务商 —— ① `backend start` → `chat --answer allow` 发一条「`!tool write {…}`」→ 帧序列按序(message/user → run/start → toolCall/call → permission/asked → permission/answered → toolCall/result → run/end completed)、退出码 0、文件真写了、第二次请求的回显说明历史里带着工具结果;② 发「`!hang`」,流中给 CLI 发 SIGINT → 退出码 130、账本最后一条 run/end aborted、半截块都有 part/end 且标 truncated、inFlight 为空;④ `kill -9` 后端 → `backend start` 认出陈旧发现文件拉起新的 → 同一会话再发一条,回显计数 2 证明历史回放、`session list` 的 lastSeq 等于账本末条 seq;③ 停机前 `pgrep -P` 零子进程 → `backend stop` 退出码 0、进程退了、发现文件删了、status 答 running false。⑥ `--real` 档(手跑,要 `ONETHING_NEXT_DEEPSEEK_KEY`)只跑「起后端 → 真 DeepSeek 聊一轮 → 停机」,10-17 用户手跑一次全绿。出入:假服务商为此认两条文本指令(`!hang`、`!tool <名> <JSON>`),进程外才驱动得了它;⑤ 的四条命令本来就在 CI 里,不重复进脚本。
- **不在这一批**:MCP(S3-1)、skills(S3-3)、`tools_load` 三档、子目录 `AGENTS.md`、agent 定义(S1-b)。

- **S0 完成标志(★,全部命令)**:
  1. `node scripts/next-gate/chat-smoke.mjs`(假服务商,CI 跑):起后端 → `onething-next chat --json` 发一条 → 一次要授权的工具 → 答卡 → 收到最终回复;断言 NDJSON 帧序列与退出码 0。
  2. 同一脚本的中止段:流中发 SIGINT → `onething-next session ledger <id> --json` 的最后一条是 `run/end` 且 `outcome` 是 `aborted`,且没有不带 end 的块。
  3. 同一脚本的退出段:`backend stop` → `pgrep -P <pid>` 数出 0 个子进程、发现文件不存在、退出码 0。
  4. 同一脚本的重启段:`kill -9` 后端 → `backend start` → 同一会话再发一条,回复里引用到上一条的内容(假服务商回显历史);`session list --json` 的那一行 `lastSeq` 正确。
  5. `bun run typecheck:next && bun run next:gate && bun run test:next && bun run next:drill` 全绿。
  6. `ONETHING_NEXT_DEEPSEEK_KEY=… node scripts/next-gate/chat-smoke.mjs --real`(手跑,不进 CI):真 DeepSeek 完整聊一轮。

## 2. S1 扩展性试车(约 9 天)

每题一只扩展 `extensions/<id>/` + 契约 `packages/contract/<id>.ts` + 名册一行;写完留在仓库里进 CI。每题记三个数:功能目录外动了哪些文件、核心改了几行、加了什么原语。提交标题带 `[Tn]` 标签,成绩表从它生成。

- **S1-a**(2 天)T3 花费读数(observe `request.after`,含辅助请求的 `purpose`,+ 信号)、T4 标题(observe `settle` + `api.sessions.rename`)、T1 翻译(observe `settle` + `models.complete` + `ext/translate/result` + 契约查询读 `api.ledger.read`)。只用入门层成员。

> **状态:S1-a 已做(10-17,四笔)。** 先补原语一笔(4847b4658,核心 +169/-13 行,全在 `extension-api.ts`、`session-sessions.ts`、`session-commands.ts`、`provider-call-registry.ts`、`backend.ts`):`api.ledger.append`(只许 `ext/<自己>/`)、`api.sessions.get / environment / rename`(by 记 `ext:<id>`)、`api.models.complete`(不给模型用会话环境的,发 `request.after` 带 purpose)/ `info`(目录三格)、`api.signals.emit`(只许自己前缀)。三题各一笔,成绩:
>
> | 题 | 提交 | 功能目录外动了 | 核心改了 | 加了什么原语 |
> | --- | --- | --- | --- | --- |
> | T3 花费 | 350da493e | 契约 `cost.ts`、名册(拆成核心 / 扩展两张表)、CLI 改读全表、假服务商给 `fake-counted` 单价、功能地图 | 0 行 | 无(用 `models.info` 读单价,是上一笔的) |
> | T4 标题 | 0283129f4 | 名册一行、测试世界暴露 `settings`、功能地图 | 0 行 | 无 |
> | T1 翻译 | 96abdd858 | 契约 `translate.ts`、名册一行、功能地图 | 0 行 | 无 |
>
> 出入:① 契约名册分成 `CORE_CONTRACTS` / `EXTENSION_CONTRACTS` / `ALL_CONTRACTS`,带契约的扩展在名册加一行,CLI 按全表长子命令;② `rpc.implement` 在 U21 之后就是 `api.http.mount(routes, [contract])`,扩展自己写 Hono 路由;③ 标题扩展 id 叫 `auto-title` 不叫 `title`,因为 `title` 这个字面量核心里到处都是,`core:gate` 会把它们全算成点名扩展;④ `models.complete` 的 provider / model 省略时按 `sessionId` 取会话环境的,所以扩展不用自己记缺省模型;⑤ 冒烟脚本的 lastSeq 比对改成最多等 2 秒收敛,因为轮后扩展还在追加记录。
- **S1-b**(2.5 天)T2 工具前审查(`toolCall.before` veto,调辅助模型;审查请求自己不过 `request.before`)、T5 压缩(`View.compact` 同步落点 + `maxTokens` 按窗口剩余夹,读 `Provider` 的上下文窗口;把旧后端的夹窗口算法抄过来改写)、T7 agent 定义成文件(`environment` 变换:模型、指令段、工具清单;账本事实优先于它)。

> **状态:S1-b 已做(10-17,三笔)。** 成绩:
>
> | 题 | 提交 | 功能目录外动了 | 核心改了 | 加了什么原语 |
> | --- | --- | --- | --- | --- |
> | T2 审查 | f4f88bf84 | 名册一行、功能地图 | 0 行 | 无 |
> | T5 压缩 | ae45411a4;**10-17 用户审后按 `request-composition.md` §4 重写**(真数触发、保留最近 4 轮、转录含上一份摘要与工具结果、无超时、失败即停、压后核对) | 名册一行、功能地图、核心一只测试 | `session-model-view.ts` +31/−5:压缩落点校验(改成断言)、`session/compacted.by` 记真正写 `compact` 的扩展、合法压缩本次请求当场切片 | 无新原语,是把 v3 §3.3 写明的三条规矩补进核心 |
> | T7 agent | f80a5f349 | 契约 `agent.ts`、名册一行、功能地图 | 0 行 | 无 |
>
> 出入:① 压缩扩展 id 叫 `history-compact` 不叫 `compact`,`compact` 是 `View` 的字段名,核心里到处是这个字面量,`core:gate` 会全算成点名扩展(与 S1-a 的 `auto-title` 同一个坑,写进交接 §8 ②的注意事项);② 估算器照抄旧后端(中文 1.8 字一个 token、其余 4 字),T5 自己算输入估算,没用预算表(预算表记的是上一次请求,夹的是这一次);③ agent 定义文件放在扩展自己的 truth 目录 `store/ext/agent/truth/<名字>.md`,激活用设置 `agent.active` 全局一只,按会话绑 agent 等 `session/created` 有 agent 一格再做;frontmatter 自己解析 `key: value` 行,不引 YAML 库(S3-2 装载器来了再换);④ 缺的一件:`api.files` 没有目录监听,新加的定义文件要经 `agent.reload`,已有文件改了能自动重读;⑤ 冒烟脚本先经 `settings patch` 关掉工具前审查再跑带工具那一段,因为假服务商答不出 SAFE、审查会把一切否决 —— 顺手证了 settings 契约从 CLI 可用、内置扩展在真进程里跑(`ext/cost/request` 随流出来)。
- **S1-c**(2 天)T12:`AnthropicMessagesProvider` 协议类进核心(一笔,零功能名)+ 一家子类成扩展(一笔)。

> **状态:S1-c 已做(10-17,两笔)。** 协议类 768e66c91:`provider/provider-anthropic-messages.ts` +162(零服务商名;流式三种块、`partial_json` 边到边、用量从 `message_start` / `message_delta` 读、`cache_read_input_tokens` 记缓存命中;请求体 `system` 顶层、`system` 角色消息并进 `user`、工具结果是 `user` 的 `tool_result` 块、相邻同角色合并、`max_tokens` 必填按模型上限,模型不认识用常数 8192),入口两行。扩展 8ff0e3246:`extensions/claude/` 只写这一家的事实(四个模型的窗口 1M、输出 128K、单价抄 10-17 官方页;haiku 记 10 万 token 以下那一档),钥匙读 `ONETHING_NEXT_ANTHROPIC_KEY`;功能目录外只有名册一行与功能地图,核心 0 行。出入:没有本地分词器,`tokenizer` 答 null 走 `chars/4`。
>
> **追加(10-17,U25,一笔):两只协议类换到官方 SDK;思考档位进 base 层。** `ModelInfo.thinking` 声明每个模型的分层(可选的档与缺省档),`resolveThinkingLevel` 按声明夹档,协议类做标准映射、各家可覆盖;环境 `thinking` 改可空(空 = 跟模型缺省);Anthropic 思考块的 `signature` 经 annotations 落账并回放;`models.list` 带分层。四家的声明:fake-1 无;fake-counted 四档缺省 off;deepseek-chat 无、deepseek-reasoner 低中高缺省中(映射 low / high / max);claude fable 与 opus 常开(低中高,缺省 high / medium)、sonnet 与 haiku 可关(四档,缺省 high / medium)。xhigh / max 不进档位。还没做:兜底分词器(o200k)与 DeepSeek 精确分词、DeepSeek 思考内容在工具循环里的回传。
- **S1-d**(2 天)T13 假 stdio 子进程(`api.process.spawn`,activate 起、deactivate 收,零残留 = 子进程数 0)、T14 Worker + `derived` 存储(删了自己重建)、T15 `requires: ['speechOutput']`(缺省档不激活)。

> **状态:S1-d 已做(10-17,原语一笔 + 三题三笔)。** 原语 411579277:核心功能 `process/`(`Processes`:`spawn` 按行读 stdout / 写 stdin、`worker`、`list`、按主人收尾 SIGTERM → 宽限 3 秒 → SIGKILL),`api.process.spawn / worker / list` 以 `ext:<id>` 为主人、扩展停用宿主自动收;`extension-gate` 连 `node:worker_threads` 也不许扩展直接碰。三题(都不进内置名册,只给测试与成绩表):T13 `stdio-probe` 01958e53e(node 回显子进程,停用后 pid 不活、表上零残留)、T14 `word-index` 9a28b21b1(`worker_threads` 数词频,结果落 `derived/index.json`,删了 `ensure` 自己重建;`*-worker.ts` 算进程入口:不被 import、允许直接用 `worker_threads`,门与 import 副作用测试同步)、T15 `speech-probe` 324fe0c46(`requires: ['speechOutput']`,缺省档 `unmet` 带原因,`profile` 给了才激活)。三题核心 0 行。出入:Worker 入口是 `.ts` 文件由 Node 24 直接剥类型跑(CI 的 Node 22.18+ 同样),S4 打包时构建配方要按清单读 Worker 文件;`api.host.*`(宿主独有能力的调用面)还没有,T15 只证了「缺能力不激活」这一半。
- **S1-e**(0.5 天)`scripts/next-gate/scorecard.mjs`(`next:scorecard`):按提交标签 `[Tn]` 从 `git diff --stat` 生成 `docs/audit/extension-scorecard-2026-10.md`,过期就红。★ 用户审:看成绩表与两三只扩展的 `activate`;若有题目要改核心且不是「加原语」,回 S0 改骨架。

> **10-17 用户审时插入一批「请求拼装」**(正本 `request-composition.md`,交接 U27,五笔全部入库:0fb3a1870 核心规矩 / 74afe4cc0 环境 / 5120d0774 拆中间层 / 20a038b7f 压缩重写 / 仪表),T5 成绩表那一行随之重写。
>
> **状态:S1-e 脚本已做(10-17),★ 用户审待做。** `next:scorecard` 从提交历史生成成绩表(`[Tn]` 提交一行一题;以「(S1-x 原语)」收尾的提交单独一表),`--check` 进 `next:gate`。成绩:11 笔题目提交里核心改动只有两处 —— T5 的压缩落点校验(+31/−5,是把 v3 §3.3 写明的规矩补进核心,不是为题目开口)与 T12 的协议类(+166,协议类本来就定义在核心);其余九笔核心 0 行。两笔原语(S1-a 入门层六件、S1-d 子进程与 Worker)单独一表。请审:成绩表 `docs/audit/extension-scorecard-2026-10.md`,以及 `extensions/translate/`(入门层最小样)、`extensions/history-compact/`(唯一碰了核心的题)、`extensions/agent/`(environment 变换)三只的 `activate`。

## 2b. S1.5 请求面:工具面、附件、项目模式(约 9.5 天,10-17 插入)

> **来历**:10-17 用户审 S1 时连续追问「工具怎么给模型」「两种模式」「messages 里除了文本还有什么」「附件是拷贝还是引用」「loop 是谁的、有没有子状态」,聊透后写成三份正本:`tool-surface.md`、`attachments.md`、`project.md`(都在本目录,`README.md` 8d–8f)。用户看完说「开始做」并要求先进排期。三份正本各自「待拍的点」里写了我的倾向,**按倾向执行**,开工前用户有异议就改正本再开;已明确拍定的只有「工具面按集合配置」(tool-surface §9 第 3 条)。
>
> **顺序与依赖**:S1.5-a → S1.5-b → S1.5-c。附件笔 4(引用路)依赖工具面笔 1(种类)与笔 4(缺省 agent);项目笔 1 依赖工具面笔 1,项目笔 5 依赖工具面笔 4。每笔单独提交、单独审,标题不带 `[Tn]`(不是试车题,不进成绩表)。

- **S1.5-a 工具面**(2.5 天,`tool-surface.md` §8):① `SessionKind` 两值、`session.create` 校验、CLI `chat --coding`、冒烟改 coding;② `ToolSet` 与 `registerSet` / `resolve`、核心 `local` 集合、`api.tools.registerSet / resolve`、`Tool.tier`、空面不发 `tools`;③ `Tool.usage` 与系统提示 `tools` 段、三只内置各一段、on-demand 带 usage 登记即拒;④ agent 扩展两只内置缺省定义、frontmatter `kind`、`tools:` 行经 `resolve` 展开、设置 `active` 两格 + 迁移、`activate` 校验。
  **完成标志**:`bun run test:next` 含 tool-surface §7 的九条不变量各一测试;`bun run next:view-goldens --check` 的 `encode-v1` 含一例 coding 请求(`tools` 字段 + 用法段,两家各一份);`bun run next:smoke` 多两段 —— chat 会话的请求假服务商记录里没有 `tools` 字段、coding 会话 `!tool read` 照旧跑通;`bun run next:gate` 全绿。
> **状态:S1.5-a 已做(10-17,六笔,opus agent 实现、我审后提交)。** 笔 1 会话种类 1667cb33c;笔 2 工具集合 170d51104;笔 2b 工具调用只许调本轮面上的工具 2677b03ea(实现者发现 `prepare` 查整张登记表,agent 裁掉的面能被模型绕过);笔 3 用法段 8eafc7a66(usage 不进 `ToolSpec`,走 `Toolkit.usage(ids)`;`next:view-goldens --check` 顺手加上);笔 3b 工具真实行为三修 bc3679e18(bash 杀进程组、read 一页按最终输出计字节、封顶文案改成模型能照做的);笔 4 两只缺省 agent 7a7c7d405(不写 `tools:` = 沿用内置挑选;`problems` 清单与 `AGENT_INVALID`;list 列内置)。出入:核心缺省面不认会话种类(全部常驻工具),按种类给空面是 agent 扩展内置定义的事;chat 会话的请求不带 `tools`、系统提示无用法段靠 agent 扩展保证。留账:tool-surface §7 第 3 条(一轮多次请求 `tools` 字节相同)还没有单独的测试,S1.5 收尾时补。

- **S1.5-b 附件**(3 天,`attachments.md` §6):① `Attachment` 形、`session.send` 收 `attachments`、嗅探 mime 与 sha256、§1 全部拒绝、没路径的写 `sessions/<id>/files/`、CLI `chat --attach`、夹具加一条带附件的用户消息;② `ModelContentPart` 的引用段与三种字节段、resolve 一步(含 blob 回读,修「>64KB 用户消息到模型是 `[blob]`」的洞)、sha256 比对与三种占位、`ModelInfo.inputs` 四家声明、`send` 时查能力、预算段;③ 两只协议类编三种字节段、`encode-v1` 金样;④ 引用路(面上有 `read` 的会话、工作目录内文本 → 一行)、coding 缺省 agent 规矩多一句。
  **完成标志**:`bun run test:next` 含 attachments §5 的八条各一测试;`next:view-goldens --check` 的 `view-v1` / `encode-v1` 含图片、PDF、文本三种附件各一例;`bun run next:smoke` 多一段 —— `chat --coding --attach <临时 png> --attach <临时 txt>`,假服务商收到 image 字节段与 `<attachment>` 文本段,第二轮同附件字节逐字节相同,改文件后第三轮带「已改过」行且轮不失败;`next:gate` 全绿。
> **状态:S1.5-b 已做(10-17,四笔)。** 笔 1 契约与 send 28a9e4c89;笔 2 解析步与能力位 f376b9a87(resolve 挪到 view 变换之前,压缩看到真正文;顺手修了 >64KB 正文到模型是 `[blob]` 的洞);笔 3 两家编码字节段 9adc5d215;笔 4 引用路 3e42f5ac1(引用行不带 bytes)。出入:附件在 `ModelContentPart` 里是引用段(`attachment` / `text_blob` / `tool_result_blob`),`modelHistoryOf` 仍纯;`ModelInfo.inputs` 必填,`send` 时按当前模型拒 `ATTACHMENT_UNSUPPORTED_BY_MODEL`;金样里只有 png 没有 PDF(document 块靠单测守)。留账:助手产的图与 >64KB 的思考段 / 环境块外置文本仍不发;文件改过后 mime 不重嗅、体积不重查;Files API、PDF 转文本不做。

> **状态:S1.5-c 笔 1 / 2a / 2a′ / 2b / 3 已做(10-17)**:笔 1 种类与父子 + 四个 api 03643f255;2a 原语 `api.sessions.observe` 6429fe3e2(线程状态要可信只能按账本记录推);2a′ 会话状态与账本追加同步 db45de2d9(`running` 从折账推、待答卡在写记录前登记 —— 2a 的实现者发现监听者读到的状态落后一拍);2b 线程扩展 `threads` c4cd3f09f(核心 0 行;判定顺序 `waiting-approval` 提到 `running` 前);笔 3 目录压缩 853364767(只在留 4 轮仍超高线才失败;低线不合规取高线 − 0.2)。扩展 id 定为 `threads`(核心里有种类字面量 `'project'`,`core:gate` 不许同名扩展),下面 ② ④ 的 `extensions/project/` 读作 `extensions/threads/`。笔 5 内置 project / thread 两只 agent 2cfc90079(agent 种类四个,线程用 thread 那只);笔 4 历史工具 + 看板首行修 c7167d96a,**S1.5-c 全部已做**。另:补了 tool-surface §7 第 3 条的测试 14d701be3。**S1.5 三批十五笔(含实现时发现的洞 2b / 3b / 2a′)全部入库**;留账见各批状态行与正本。

- **S1.5-c 项目模式**(4 天,`project.md` §10):① 核心:`project` 种类、`parentSessionId` / `ordinal`、建与删的校验、折账 / 卡片 / 环境多两格、`session.list` 按父过滤、`api.sessions.create / send / status / children`、夹具加一个带父的会话;② `extensions/project/`:`project` / `thread` 两个集合的工具、状态推导、看板环境块、契约 `project.board` 与用户标完成、信号、叫醒设置;③ `history-compact` 多 `strategy` / `target` 两格、目录生成、按种类选策略;④ `history_search` / `history_read`(扫账本);⑤ agent 扩展内置 `project` 与 `thread` 两只、选择规则 = 种类 + 有没有父。
  **完成标志**:`bun run test:next` 含 project §9 的九条各一测试;`bun run next:smoke` 多一段 —— 建 `project` 会话,主 agent `!tool thread_open {…}` 后 `project.board --json` 里线程先 `running` 后 `idle`,线程里 `!tool thread_blocked {…}` 后看板为 `blocked` 且 SSE 上有 `project.thread-status` 信号,删项目被拒并列出线程;目录压缩在小窗口的假模型上触发、`session/compacted` 一条、假服务商辅助请求计数为零;`next:gate` 全绿。

> **S1.5 总审与修复(10-18)**:十五笔入库后派一只 opus 只读总审(读过代码、多数写脚本真跑过),交回 23 条(高 6 / 中 12 / 低 5)。按三批修:**R1 核心**(418b23841 / 790d8fee3):一个会话一个 Run 用同步占位真正成立、收尾窗口的插话不丢、已有 id 拒建、强杀后悬空的一轮补收场(待答卡与工具调用也补)且 running / pendingPermissions 同从折账推、权限卡挂着时能中止、工作目录校验、`api.environment.invalidate(sessionId?)`、没工作目录只由文件 / shell 工具自己拒、核心抛具名错、`insideWorkdir` 共用、CLI 开关表、`ToolSet { id, members }`、dispose 以 system 中止活动的一轮;**R2 扩展**(0fcffecbb):目录不再另落账而是从折账重算、目录行带消息 id、`thread_read` 复用历史渲染与封顶、线程工具声明 `session_write`(「免问」与「只读」分成两件事:`autoAllowEffects` / `readOnlyEffects`)、去掉吞错的 catch、分轮等五件搬进 `contract/session-turns.ts`、`thread_open` 发失败的提示、agent 同名、序号兜底、看板只重算本项目;**R3 核心类型**(已做):内容段拆成解析前后两型(`HistoryPart` / `ModelContentPart`)、核心不给压缩结果加标签、摘要 id 前缀成契约常量 `COMPACTED_MESSAGE_ID_PREFIX`。总审 23 条里没修的只剩低优先级的几条,记在各提交的留账里。正本随之改:tool-surface §2 / §5、project §2 / §3 / §4 / §5、attachments §3。

## 3. S2 过程层与补原语(约 10.5 天)

每个原语单独一笔,diff 零功能名,附一句「还有哪两个功能会用它」。

- **S2-a**(5 天,10-18 起分三笔派工)`inbox/inbox.ts`(收件账本:`Ledger<InboxRecord>` 的一本应用级账,保留规则;事件源集合 `api.inbox.registerSource`;`api.inbox.observe / read`)、`extensions/timer/`(cron 事件源,cron 纯函数抄老 `scheduler-cron.ts`;错过的触发只记 `event/missed`)、`job/job.ts` 入口、`job-workflow.ts`(图的 TypeScript 类型:节点 run / call / wait,`fanout` 等 S2-c 的分支原语一起做;边带命名输出)、`job-ledger`(`jobs/<id>/ledger.jsonl`,布局表一行)、`job-interpreter.ts`(从账本折位置 → 执行下一节点 → 追加记录;无内存状态;**崩溃恢复四条**:`job/node-started` 预铸 runId 并 fsync、唤醒查 `run/end` 查不到算中断永不重跑、`job/woke { inboxSeq }` 游标、缺省广播)、`job-commands.ts`(pause / resume / cancel 各是一条记录)、契约 `packages/contract/job.ts`(卡片 / 详情 / 游标分页)。会话并发模型(U17)在 `Session` 上落:一槽(S1.5 已是同步占位的 `RunPlace`)、Job 跑着时用户发话转 steer。
> **状态:S2-a 笔 1 已做(10-18,8ccbcec00)**:核心 `inbox/`(收件账本、`api.inbox.registerSource / observe / read`、契约 `inbox.list`)+ 扩展 `timer`(cron 纯函数抄老 `scheduler-cron.ts`,到点 `fired`、错过只记一条 `missed`、醒来晚了不连发)。出入:cron 与时区不进 zod schema(一条写错不让全部定时器停),有问题的条目进卡片 problems;`event/missed` 原形状没有载荷(笔 2 加可选 payload);通用 Ledger 的 id 改可选。笔 2 第 0 段 624294a78(settings 重读竞态、收件去重索引增量、`event/missed` 载荷);笔 2 Job 核心 535ff4fda(`job/`:Workflow 三种节点单出口、Job 账本每条 fsync、`JobState` 契约折账、无内存状态的解释器、崩溃恢复四条、`JobRunner`、派生索引、契约 `job` 七条、`api.jobs`;`Session.send` 允许 Job 给定 runId;测试世界 `crash()` 真模拟 kill -9)。出入:`fanout` 随 S2-c;`job/waiting.afterSeq` 新加(手动时钟下只有 seq 分得清先后);解释器 382 行(比估的多,约 90 行是纯函数与类型)。笔 3 冒烟 + cancel 收尾 + Job 帧进 SSE 2ac533955。**S2-a 全部已做**,S2 完成标志的前半(`run` 节点 kill -9 → interrupted、工具只跑一次)已在冒烟 ⑧ 里命中。

- **S2-b**(2 天)T11 定时 = timer 事件触发的 Job;T9 翻译 → 审校(中间 `wait` 人工确认)。T6 goal **不做**(10-18 用户拍定不做管家,交接 U31:线程已覆盖「给一个任务一直干到做完」)。T8 委派**不做**(10-18 用户拍定不做 subagent、多 agent 分工统一用线程,交接 U30);「线程完成后接着做」走 Job 的 `wait` 等 `ext/threads/status`。
> **状态:S2-b 已做(10-18,两笔,核心 0 行)**:T11 3f1f55b50(timer 设置每条可带 workflow,fired 落账后经派生游标起 Job,missed 不起,游标丢了从最新起并记 warn);T9 c4a27716a(扩展 translate-review:translate(call)→ confirm(wait)→ review(call),确认走核心 job.confirm)。成绩表 82c2d9fc4。留账:起 Job 与写游标之间断电会再起一次;Job 列表比单个状态慢一拍。

- **S2-c**(2 天)`branch` 原语(`branch/created`、消息带 `branchId`、`ModelView` 只看当前分支)+ T10 用 `fanout` 节点跑两个模型。
> **状态:S2-c 第一段已做(10-18,af1a0397c)**:`session.branch`、`send / inFlight / abort` 带 `branchId`、一槽按(会话, 分支)(`Session.places` 是 Map,`status.runningBranches`)、`SendInput.override` 只给 Job、强杀收尾按分支各补一条;Job 的 `fanout` 节点(并行多分支、输出按 runs 顺序、一条失败等全部收场再判、缺 run/end 判 interrupted、cancel 全停)。出入:解释器 509 行。T10 424dc0cbc(扩展 model-compare:fanout 每模型一条分支 + call 写对比,核心 0 行;冒烟 ⑨ 三条)。**S2-c 全部已做。**

- **S2-d**(0.5 天)成绩表更新;核心封板:`scripts/next-gate/core-size.mjs` 数核心入口导出的 class 与核心行数记档,`core:gate` 零命中。★ 用户审第二次:只看核心目录与成绩表。此后 S3 每一笔都在 `extensions/<id>/`。

> **状态:S2-d 已做(10-18,0295be165)**:成绩表 53dd6e4d6(15 题:T1–T5、T7、T9–T15,T6 / T8 退役);`core-size` 门进 `next:gate`(八道),基线 = S2 末:15 个核心目录、50 只 class、核心 7558 行(含核心契约 1475 行);多目录 / 多 class / 行数超 1.2 倍(总 1.1 倍)红。**S2 全部已做**,完成标志在冒烟 ⑧ 命中。★ 用户审第二次待做:看 `packages/backend-next/{job,inbox,session}/` 与 `docs/audit/extension-scorecard-2026-10.md`、`docs/audit/core-size-baseline-2026-10.json`。

> **追加(2026-11-25,S2-e,用户拍 A)**:核心增加原语 `api.sessions.runOneShot` —— 复用 `Run` / `localExecutor` / 工具与权限，但用 `OneShotRecorder`（内存账本）与内存 blob，不建会话、不落盘、不跑真会话的 settle 观察者。`deep-search` 扩展改为消费它，不再建研究子会话。这一笔属于「通用原语」，不是能力；核心行数因此上涨（`extension`、`session` 与总行数三格），按本排期重写 `docs/audit/core-size-baseline-2026-10.json`，不加豁免。
- S2 完成标志加一条(CLI 可跑):`run` 节点中途 `kill -9`,重启后 `onething-next job get <id> --json` 的状态是 `interrupted`,会话账本里工具只跑了一次。

## 4. S3 长功能(约 23 天 + 按需)

> **10-18 用户拍定:S3-3 与 S3-4 先不做**(交接 U32),S3 只做 S3-1 与 S3-2。影响:项目模式的 `history_search` / `history_read` 继续扫账本(原计划 S3-3 的检索索引来了换成查索引);笔记、接入目录、技能、语音、生图都不在这一期。

顺序按「用户日常要用」猜,切换清单到了就重排。每只功能:先列旧后端里要抄的叶子文件(交接 §13 第 1 条那张表),再按 S1 的形状写。

- **S3-1 日用必需**(10 天):`OpenAIResponses` / `Gemini` 协议类进核心(两笔);用户常用的几家服务商各一只扩展(claude、codex、kimi、grok、openai 兼容……,抄旧 `provider/vendors/<id>/` 的方言与配额逻辑);凭证池 `credentials/`(主密钥 + 钥匙串 3 秒超时,抄旧实现)+ 口令导出导入;MCP(动态工具登记 + `mcp:` 资源 + elicitation 走 `api.permissions.ask`);用量账本与读数。
> **S3-1 分笔(10-18 开工)**:① `OpenAIResponsesProvider` 协议类进核心(官方 `openai` SDK 的 `responses`,流式、工具、思考档位、推理项加密内容回传、图与文件输入,`encode-v1` 金样;核心封板基线按拍定改动重写);② `GeminiProvider` 协议类(`@google/genai`);③ 服务商扩展逐家(抄老 `provider/vendors/<id>/` 的事实:codex、kimi、grok、openai、openrouter 这类 OpenAI 兼容……,具体哪几家等用户点);④ 凭证池 `credentials/`(核心:主密钥 + 钥匙串 3 秒超时 + 口令导出导入,服务商钥匙从环境变量搬进来);⑤ MCP 扩展(`tools_load` 按需加载、`mcp:` 资源、elicitation 走权限卡);⑥ 用量账本与读数。

> **状态(10-18)**:S3-1 ① `OpenAIResponsesProvider` 64dc161b8 + 1b 9fa4bd057(include 按模型档位;三只协议类流中途中止一致抛 AbortError);④ 凭证池 d1d9aa23e(核心 `credentials/`,三档主密钥、加密落盘、口令导出导入、契约、`api.credentials` 只给登记了那家的扩展;vitest 全局钉 `none` 补在 da32d9d1e);⑤a 按需加载核心 a95ae6c64(记录 `tools/loaded`、契约 `session.loadTools`、核心工具 **`tools_load`**(设计原写 `tools.load`,服务商函数名不收点号,出入记 `tool-surface.md` §6)、`ToolContext.loadTools / askPermission`);⑤b MCP 扩展 105a93bc9(官方 client 2.0,stdio + Streamable HTTP,每台服务器的工具登记成按需工具 `mcp__<id>__<name>`、集合 `mcp:<id>`、效果 `mcp_call` 一律问人,elicitation 空表单经 `askPermission` 用 `mcp_consent`;契约 `mcp.servers / reconnect`;不做 SSE / OAuth / `.mcp.json` / 已知服务器 / 资源提示词 / 采样 / roots / 自动重连);⑥ 用量 d59e530b5(cost 扩展 derived `usage.json`,`cost.usage` by day / model / provider,删了经 `api.sessions.list()` 从全部账本重建;核心加 `SessionFacts.cards()`)。**③ 服务商(10-18 用户拍「主流的都接上」,U33)**:③-0 通用件 `api.providers.registerWithApiKey` f48399a95(backlog B4 清);③-1 Chat 协议类三个钩子(`defaultHeaders` / `reasoningDelta` / 思考回传)+ `core-gate` 跳过 import 包名 4066d7efa;③-4 思考回传改三档 `reasoningReplay none | turn | all` + 推理段 `thoughtSignature` 一格 243e07581;③-2 openai(Responses)/ openrouter / grok c1bede290;③-3 openai-compatible 自定义端点(设置里配端点与模型表,每端点一家服务商,冒烟 ⑬ 假端点)12379fdd5;② Gemini 协议类(`@google/genai`,两份锁文件)+ ③-5 gemini 44f3e31ba;③-6 kimi / qwen / zhipu(端点档位设置)fb44fbbe3。至此 S3-1 的 API 钥匙类服务商全部落地:deepseek、claude、gemini、openai、openrouter、grok、kimi、qwen、zhipu、openai-compatible(加 fake),模型表全是静态声明(窗口 / 输出上限 / 美元单价 / 思考档位 / 输入能力,出处与日期写在各家 description);思考只抄服务商文档里的字段事实,不抄老后端的 wire 注册表与两旋钮结构。**待用户拍**:订阅类 OAuth 服务商(codex / github-copilot / kimi-code / grok-oauth / claude-code,要先给凭证池加 oauth 令牌一种 + 登录流程);思考档位三处(四档够不够 / 缺省不发 / Gemini 2.5 预算数)。核心封板基线随 ① ④ ⑤a ⑥ ③-0 ⑤b ③-1 ③-4 ② 重写(16 个核心目录、53 只 class、8889 行)。**订阅类 OAuth(10-19 用户拍,U34)**:只接 ChatGPT 订阅,走 OpenAI 官方 Sign in with ChatGPT;笔 1 核心那一半 35f91aa24(凭证池 oauth 一种、登录生命周期 `CredentialsLogin` 在 127.0.0.1 起回调监听、`OAuthAccess` 每次请求现取令牌并提前 5 分钟刷新、协议类钥匙收 `string | ApiKeySource`、契约 login / loginComplete / loginCancel / logout / logins / oauthProviders、CLI `login`、假扩展 fake-oauth 与冒烟 ⑭);笔 2 扩展 chatgpt 6cc770181(openid-client、主机标识、请求体删不支持字段、工具进 namespace、订阅错误码翻人话、冒烟 ⑮ 零出网)。核心基线 9505 行、56 只 class。10-19 用户真号验收通过(`onething-next login chatgpt` 登录 + coding 会话里带工具聊天)。**S3-2(10-19)**:④-a 信任档与熔断 18a7da222(第九道门 trust-gate);ACP 往后推(U36);微信 677652045(核心:会话渠道字段 `channel`、凭证池 `secret` 一种与 `api.secrets`、环境 `noTools`;扩展 wechat:iLink 扫码登录、长轮询、白名单缺省严格、按联系人进当前会话、「新会话」另起、每一轮回复发回;冒烟 ⑯ 假 iLink;U37);核心基线 10019 行。IM 让 agent 干活(U38 / U39,10-20):笔 A 核心通信链 9a5875fc5(来源链、不同来源不合并、通知记录与按来源回推、渠道批授权口子、send_file、去掉请求上限)、修授权台同号顶掉 2416d0123、笔 B 工具面与转发 72052e572(撤 noTools、tools_load 要挑、channel 一格 agent、project_send 转原话、projects: 块、线程状态通知)、笔 C 微信接上 570ecbe51(发送落账、通知发出去、微信里批授权、发文件与图片、扫码人进白名单、-14 暂停一小时重试、群聊丢弃);核心基线 10501 行。**权限与沙箱(U40 / U41,10-20)**:正本 `permission.md`,三笔已做:笔 1 开关与表 6f4c722e7(顺带修用量金额浮点顺序 ba05a19db)、笔 2 `bash` 进 srt 沙箱 884f3b533(B27 会话 id 一并修)、笔 3 MCP 按服务器问 / 自动 7258091a4;核心基线 10975 行、56 只 class。**10-21 U42 撤掉命令沙箱**,改成命令先问、放过的那类不再问,bash 补成真终端(`bash.md`):笔 4a 撤沙箱 5ecacb04e → 4b 命令规则 046add28a → 4c-0 后端进程改 node(U43)6665846e3 → 4c-1 真终端与输出 38b9ff71c → 4c-2 后台命令,全部已做;核心基线 11693 行、58 只 class。留账 B28(整套测试满载时偶发计时失败)、B29(伪终端吞吐、Linux CI 首跑)。skills 首次信任随 S3-3。**待**:微信真号扫码验收整条链路(backlog B26 七条);④-b 第三方装载(先补 B20 / B21)。

- **S3-2 外部 agent 与事件**(7 天):~~ACP 执行体(第二只,Claude Code 走它、用本机自己的登录;`steering.take()`)~~(U36 往后推,先不做);微信事件源(iLink 协议抄旧 `gateway/channels/`),每个联系人一个会话、不挂 Job,会话带渠道字段不做成项目(U35 ② / U37);~~一条内置路由 workflow、YAML 装载器~~(U35 ② 删,装载器照 U18 推后);`user` / `dev` 档、熔断三振、`trust:gate`(④-a 18a7da222 已做)、第三方加载(④-b)。
- **S3-3 检索 / 笔记 / 目录 / 技能**(6 天):检索索引(Worker 唯一写者、`derived`、语义召回开关;抄旧 `search/index/`)、笔记(Obsidian CLI 驱动,抄旧 `note/`)、接入目录与沙箱根、技能根(skills 扩展:`session/workdir-changed` → 解析 → 环境)。
- **S3-4 其余**(按需):语音、生图能力位、音乐 / 宠物 / 练习等按切换清单决定做或退役。协作**不做**(10-17 用户拍定协作调度 agent 不是好方式,交接 U28;多 agent 分工走项目模式的线程;S2-b 的委派也在 10-18 退役,U30)。

## 5. S4 接界面(约 15 天)

壳的组件尽量不动,只换数据层;S3-1 完成后即可开始 S4-a / S4-b。

- **S4-a**(2–3 天,10-22 按 U44 细化)桌面按开关拉起新后端、连通,界面数据层不换:① `apps/desktop-react/scripts/build-electron.mjs` 打 `backend-next.cjs`,连同不能进包的文件(命令解析的两个 wasm、独立线程入口;`node-pty` 已随旧终端解包);② 在 Electron 自带的 Node(`ELECTRON_RUN_AS_NODE=1`)下证 `node-pty` 加载、wasm 读得到、`--use-env-proxy` 认不认(不认换等价环境变量);③ `electron/backend-process.ts` 按 `ONETHING_BACKEND_NEXT=1` 拉起新后端、store 用 `~/.onething-next`;认新后端的发现文件(只有事实,不看 owner 分类),自己拉起的才停、借来的从不停;④ 新后端加 `--exit-with-parent`(管道关闭即收尾),桌面拉起时接上,开着「退出后继续运行」就不接;⑤ 崩溃重拉照旧限次,不承诺端口与 token 不变,新地址经后端状态推给界面;⑥ 「定位后端日志」指向新后端的日志;⑦ 门:Electron 二进制 + `ELECTRON_RUN_AS_NODE` 起新后端,不开窗、临时 store —— 发现文件活着、bash 在伪终端里跑且命令规则判断正常(wasm 加载成功的证据)、SIGTERM 宽限内退、管道一关就退、`kill -9` 后桌面那只监督件重拉、借来的不停。开关打开时界面的会话与发送还用不了(S4-b 换数据层),只给门与开发用。**状态(10-22):已做。** 出入:wasm 文件名单只记在解析器交出的 `BASH_PARSER_WASM` 一处,构建脚本读它拷到包旁、运行时先找包旁再找 node_modules;新后端内置名册里没有 Worker,不用另带线程入口;Electron 41 内嵌 Node 24.14.0,`node-pty`、wasm、`--use-env-proxy` 都认;`--exit-with-parent` 用 3 号描述符的管道;信号处理挪到装配之前(门抓出:发现文件写好、处理还没挂上时收到 SIGTERM 会被直接杀);开关打开时主进程不建旧 `/api/rpc` 客户端,设置订阅、代理重套、`browser:` 认领、终端 `detachAll`、旧凭证交接都不起;「退出后继续运行」新后端还没有这格设置,按关处理;门在用户 shell 带 `NODE_USE_SYSTEM_CA` 时观察到 Electron 下建过 TLS 的进程退出要等读系统证书的线程 3–11 秒,只影响刚起就退的场景。
- **S4-b**(约 18 天,10-24 按 U54 细化)会话流、会话列表、composer、权限卡:每个业务数据模块公开面不动,底下一层接口两套实现,只在 `src/data/backends.ts` 按开关选一次;消息折账用 `packages/contract/session-fold.ts`;补齐按每本账的 seq(`session.ledger({after})` + `session.inFlight`);16ms 合批放在后端信号源头(不放 SSE 层);会话列表按 U54 ⑥ 重做;拆 13 笔,每笔的落点、测试与门见 `desktop-data-layer.md` §6,第 0 笔先补新后端的 CORS。
- **S4-c**(3 天)设置页:扩展列表一栏(E2 / E7,按清单 schema 自画)、服务商、凭证池 UI 接新契约;「我要做…挂在哪」里的环境可视化(`queries.environment`)。
  > **追加(10-25,模型服务补三件,未提交)**:① 型号表从厂商现拉:新扩展 `model-list`(契约 `modelList.status / refresh`、信号 `model-list.changed`)—— 服务商实例自己说怎么拉(`Provider.listModels`,协议类各写一处、各家可覆盖读法)、自己声明哪些 id 不是对话模型(`notForChat`),扩展负责滤、与资料表合并(资料表里有的用表里的思考档与收图,上下文 / 输出 / 单价厂商给了用厂商的;表里没有的照样列,缺的几格用缺省并记进模型卡 `estimated`)、按空间缓存在扩展派生存储、换钥匙或地址重拉、订阅登录变了重拉;写死的表从此只是资料表(`Provider.models()` 改名 `catalog()`,`models()` 交合并后的那一份)。② 服务地址:新扩展 `provider-options`(契约 `providerOptions.list / setEnabled / setBaseUrl`,设置按空间),用钥匙接的内置服务商 `create(apiKey, { baseUrl })` 收地址,改了核心重建那一家。③ 按工作区停用:同一只扩展经核心的服务商选项来源(`api.providers.useOptions`)供「这一家在这个空间启用着没有」,核心登记表据此不列、拒请求(`ProviderDisabledError`),`models.list` 加 `includeDisabled` 与卡片 `enabled`。核心只加了这几个口子(`extension/extension-provider-hooks.ts` 与 `api.providers.inSpace / watch / useOptions / optionsChanged / onOptionsChange`),封板基线没动。自定义端点(`openai-compatible`)加 `add / update / remove`,只要名字和地址,手写模型改成可选。壳的模型服务页:刷新钮与来处一句、服务地址一格、自定义端点三格对话框与右键删改、页头「在这个工作区启用」。门 `gate:next-model-lists`。
- **S4-d**(3 天)终端、内置浏览器、改动面(权限卡 10-24 提到 S4-b 第 10 笔):壳侧资源认领接新契约;Job 卡片与详情(goal 状态栏、workflow 进度)。门:壳里事实样式的组件只接账本折出的 Store 与会话环境。
- **S4-e**(2 天)★ 切换:删 `packages/backend` / `packages/shared` / 旧 `backend-client`,`git mv` 把 `backend-next → backend`、`client-next → backend-client`、`contract → shared`(届时定),`apps/cli-next` 合进 `apps/cli`;重写根 `CLAUDE.md` §3–§9;旧 store 不迁移(U3)。

## 6. 每期能停在哪

- S0 停:有一个能聊的最小后端和一套门,旧后端零影响。
- S1 停:成绩表说明骨架行不行;不行回 S0,代价是 S1 那十来只小扩展。
- S2 停:核心封板,扩展模型与过程层可用,之后任何人都能按 §8 的形状长功能。
- S3 停:新后端能用 CLI 日常用,壳没接。
- S4 中途停:开关 `ONETHING_BACKEND_NEXT` 关掉就回旧后端,直到 S4-e 才删旧包。(12-18 起缺省是新后端,`ONETHING_BACKEND_NEXT=0` 回旧后端;旧的真机门与探针脚本都钉了 `0`。)
