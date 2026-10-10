# 排期:新后端 S0–S4(2026-10-10)

> 配 `rewrite-handoff-2026-10.md`(下称「交接」)读。交接 §7 是五期的一句话总表,这里把每期切成批:每批写**做什么、落在哪些文件、完成标志、估时**。估时按「一天一个有效的 agent 会话、用户只在标 ★ 的地方审」粗估,不是承诺;每批都是若干笔提交,每笔只做一件事(交接 §10)。
>
> **前提**(交接 §13 里还没拍的几条,排期先按推荐做;用户改了哪条,对应批次跟着改):新包 `packages/backend-next`(`@onething/backend-next`),契约与两边共算的纯逻辑进新包 `packages/contract`,CLI 走与壳同一只客户端 SDK,S0 完成标志含「重启接着聊」,试车加 T13–T15。S3 的顺序按「用户日常要用」猜的,**切换清单到了就重排**。

## 0. 总表

| 期 | 批 | 做什么 | 估时(天) | 审 |
| --- | --- | --- | --- | --- |
| S0 骨架 | S0-0 | 立包、立门、CI | 2 | |
| | S0-1 | 存储布局表 + 账本 + 投影 | 3 | |
| | S0-2 | 六个阶段 + 扩展宿主 | 3 | |
| | S0-3 | 一轮:Run、原语、默认循环、DeepSeek、三工具、权限桌 | 4 | |
| | S0-4 | 契约、HTTP / SSE、客户端 SDK、CLI `chat` | 3 | |
| | S0-5 | 收件账本 + 事件源集合 + 定时器事件源 | 2 | ★ S0 完成标志 |
| S1 试车 | S1-a | 入门层三题:T3 花费、T4 标题、T1 翻译 | 2 | |
| | S1-b | 拦截两题:T2 工具前审查、T5 压缩 | 2 | |
| | S1-c | 服务商题:T12 Anthropic 协议类 + 一家 | 2 | |
| | S1-d | 过程层两题**先不用 Job 写**:T6 goal、T11 定时;记下各自造了多少状态机 | 2 | |
| | S1-e | 生命周期三题:T13 子进程、T14 Worker + 派生存储、T15 宿主能力 | 2 | |
| | S1-f | 成绩表 | 0.5 | ★ 用户审第一次 |
| S2 补原语 | S2-a | `Job`:定义、YAML 装载、四种节点、解释器、暂停 / 恢复 / 取消、契约与卡片 | 4 | |
| | S2-b | T6 / T11 改写成 Job;新写 T9 固定流程(带人工确认)、T8 委派 | 3 | |
| | S2-c | `branch` 原语 + T10 分叉对比 | 2 | |
| | S2-d | 成绩表更新、核心封板(行数与对象数记档,`core:gate` 豁免名单为空) | 0.5 | ★ 用户审第二次 |
| S3 长功能 | S3-1 | 日用必需:四只协议类齐、用户常用的几家服务商、凭证池与钥匙串、设置、MCP、用量 | 10 | |
| | S3-2 | 外部 agent 与事件:ACP(Claude Code)、微信事件源 + 路由 workflow、用户定时任务 | 6 | |
| | S3-3 | 检索索引、笔记、接入目录、技能 | 6 | |
| | S3-4 | 协作、语音、生图、其余按切换清单(或退役) | 按需 | 每只扩展可单审 |
| S4 接界面 | S4-a | 桌面拉起新后端(构建配方、发现文件、`backend-process.ts` 指新产物) | 2 | |
| | S4-b | 会话流与 composer 换到新契约(Store 类 + SSE 账本流) | 5 | |
| | S4-c | 设置页:扩展列表(E2 / E7)、服务商、凭证 | 3 | |
| | S4-d | 权限卡、终端、内置浏览器、改动面等壳侧资源认领 | 3 | |
| | S4-e | 删旧包,`git mv backend-next → backend`,CLI 合并,改 CLAUDE.md | 2 | ★ 切换 |

合计约 70 个有效天。S0 → S1 → S2 一条线,S3 的四批可按清单重排也可并行,S4 在 S3-1 之后就能开始(壳先接日用必需的那一截)。

## 1. S0 骨架 v0(约 17 天)

目标:交接 §5 全部;完成标志见 S0-5。

### S0-0 立包、立门、CI(2 天)

> **状态(10-10):已做,待提交。** 落地与排期的出入:门脚本住 `scripts/next-gate/`(不是 `scripts/next-gate/*.mjs` 散在 scripts 根),七道门(core / stage / name / entry / extension / old-import / assembly)各带 `--self-test`,`bun run next:gate` 先自检再判;`old-import:gate` 两边都判(旧世界也不许引新世界);`extension:drill` 会把主检出里未提交的新世界改动镜像进 worktree 再演练,所以提交前也能跑;CI job 叫 `gates-next`。

- `packages/backend-next/package.json`(exports 只认精确键,与今天同)、`tsconfig`、根 `package.json` 的 `workspaces` 加两行;`packages/contract/` 同样立起。
- 门,**先于代码**:`scripts/next-gate/core-gate.mjs`(核心目录零 import `extensions/**`、零已登记扩展 id 字面量)、`stage-gate.mjs`(`stages.transform / observe` 只在原语文件各一处;执行体文件零出现)、`name-gate` / `entry-gate`(照搬今天的规则,目标目录换成新包)、`old-import-gate`(新包与 `packages/contract` 零 import `@onething/backend`、`@shared`)、`assembly-gate`(模块级 `let` 零基线,不是棘轮)、`import-side-effect-free` 测试、typecheck。
- CI:`.github/workflows/test.yml` 加一个 `gates-next` job。
- 完成标志:空包全门绿;`extension:drill` 脚本骨架能在临时 worktree 里加一只空扩展并断言目录外只动名册。

### S0-1 存储布局表 + 账本 + 投影(3 天)

- `storage/storage-layout.ts`(每个顶层目录一行 `{ path, owner, kind, version, retention }`,五类 truth / derived / blob / temp / log)、`storage-atomic-write.ts`、`storage-paths.ts`(根 = `ONETHING_NEXT_STORE_PATH` → `~/.onething-next`,与旧 store 永不重叠)。
- `session/session-ledger.ts`(唯一写者,append 返回 seq,写失败抛)、`session-records.ts`(记录类型:`run/*`、`message/*`、`part`、`toolCall`、`context/turn-update`、`run/stage-changed`、`ext/<id>/*`)、投影归约器放 `packages/contract/session/session-fold.ts`(壳将来折同一份;`ext/` 前缀只一个分支)。
- 完成标志:追加 → 关 → 重开 → 重折,投影逐字节相等;超 64KB 内容进 blob 并以 `Ref` 引用;`storage:gate` 的 dry-run GC 孤儿数为 0。

### S0-2 六个阶段 + 扩展宿主(3 天)

- `session/session-stages.ts`(九只类型 + `STAGES` 表,全文件无逻辑)、`extension/extension.ts`(入口)、`extension-host.ts`(load / activate / deactivate / transform / observe,拓扑排序、预算、keep / veto、熔断账)、`extension-api.ts`(按档裁剪;v0 只接 builtin 档,user / dev 的类型先立)、`extensions/builtin-extensions.ts`(空名册)。
- 清单类型 `packages/contract/extension/extension-manifest.ts`。
- 完成标志:单测覆盖顺序声明成环即装载失败、超时按 `onFail`、`Patch<S>` 类型挡越界字段;`trust:gate` 类型测试;`stage:gate` 绿。
- 本批就把 §13 第 5 条做进去:Plan 标量字段第二只扩展再写就抛。

### S0-3 一轮(4 天)

- `session/session-run.ts`(`execute()` 十行量级)、`session-local-loop.ts`(`local` 执行体,零阶段调用)、`session-model-view.ts`(发 View)、`session-steering.ts`、`session.ts` 入口(`send / abort / respondPermission`)。
- `provider/provider.ts`(`Provider` 基类 + `OpenAIChatProvider`;另三只协议类留到 S1-c / S3-1)、`provider/vendors/deepseek/deepseek-provider.ts`(思考与用量字段的特殊点写在类上)、`provider-call/provider-call-stream.ts`(发 Request / Part)。
- `toolkit/toolkit-runner.ts`(发 ToolCall;管线固定)、`toolkit/tools/` 的 read / write / bash(效果声明)、`permission/permission-desk.ts`(按效果授权、发问记录、等待策略读 `Plan.askPolicy`)。
- 测试用假服务商 `provider/vendors/fake/`(进名册,不豁免)。
- 完成标志:vitest 里一轮端到端 —— 两次模型请求、一次要授权的工具、流中 abort 落 `run/aborted`、`run/stage-changed` 记录正确。

### S0-4 契约、HTTP / SSE、SDK、CLI(3 天)

- `packages/contract/contract-define.ts`(`defineContract(id, { commands, queries, events, errors })`)、`shapes.ts`(Card / Detail / Ref / Inline / Page)、`session.ts` 契约。
- `http-server/http-server.ts`(Bearer、`POST /api/rpc`、`GET /api/events` 一条 SSE:账本记录按会话 16ms 合批 + 信号;`?after=` 回放)、`http-server-dispatcher.ts`(读契约集合)、发现文件 `<store>/run/http.json`(形状与今天相同,壳将来直接认)。
- 客户端 SDK:`packages/backend-client/contract-client.ts`(`client.of(contract)` + 事件订阅,复用今天的 `Transport`;新增文件,不动旧路)。
- `apps/cli-next/`(bin `onething-next`):`chat` 一条命令,流式上屏、答权限卡、Ctrl-C 中止;只经 SDK,零进程内捷径(门:`apps/cli-next` 零 import `@onething/backend-next`)。
- `backend-standalone-main.ts` 进程入口 + `assembleBackend()` 构造式装配(无 `configure*`、无全局当前实例)。

### S0-5 收件账本 + 事件源集合 + 定时器(2 天)

- `inbox/inbox.ts`(应用级账本 `inbox/events.jsonl`,持久;`api.events.observe / await`)、事件源集合 `api.events.registerSource`(第五集合)、第一个事件源 `extensions/timer/`(cron / interval / at,写 `event/timer/fired`)。
- **S0 完成标志(★)**:① `onething-next chat` 与 DeepSeek 完整聊一轮,含一次要授权的工具;② 流中 Ctrl-C 后账本收得干净;③ 进程退出零残留(`dispose` 逆序跑完、发现文件删掉);④ 杀掉后端重启,同一会话接着聊;⑤ 定时器事件落收件账本且重启不丢;⑥ 全门绿。

## 2. S1 扩展性试车(约 10.5 天)

每题一只扩展 `extensions/<id>/` + 契约 `packages/contract/<id>.ts` + 名册一行;写完留在仓库里进 CI。每题记三个数:功能目录外动了哪些文件、核心改了几行、加了什么原语。

- **S1-a**(2 天)T3 花费读数(observe `request.after` + 信号)、T4 标题(observe `settle` + `api.sessions.rename`)、T1 翻译(observe `settle` + `models.complete` + `ext/translate/result` + 契约)。只用入门层成员。
- **S1-b**(2 天)T2 工具前审查(`toolCall.before` veto,调辅助模型)、T5 压缩(`View.compact` 同步落点 + `Plan.maxTokens` 夹;把旧后端的夹窗口算法抄过来改写)。
- **S1-c**(2 天)T12:`AnthropicMessagesProvider` 协议类进核心(一笔,零功能名)+ 一家子类成扩展(一笔)。
- **S1-d**(2 天)T6 goal 与 T11 定时任务**故意不用 Job 写**:goal 用 `Settle.continue` + 自己的 `ext/goal/*`,定时用 timer 事件 + `api.sessions.send`。目的是让成绩表里出现「两只扩展各造了一个暂停 / 恢复状态机」,作为 S2-a 立项证据。
- **S1-e**(2 天)T13 假 stdio 子进程(activate 起、deactivate 收、SIGTERM 5 秒)、T14 Worker + `derived` 存储(删了自己重建)、T15 `requires: ['speechOutput']`(缺省档不激活)。
- **S1-f**(0.5 天)成绩表 `docs/audit/extension-drill-scorecard-2026-10.md`。★ 用户审:看成绩表与两三只扩展的 `activate`;若有题目要改核心且不是「加原语」,回 S0 改骨架。

## 3. S2 补原语(约 9.5 天)

每个原语单独一笔,diff 零功能名,附一句「还有哪两个功能会用它」。

- **S2-a**(4 天)`job/job.ts` 入口;`job-workflow.ts`(图的 TypeScript 类型:四种节点 run / call / wait / fanout、边带命名输出)、`job-workflow-yaml.ts`(YAML 装载器,只做格式转换)、`job-ledger.ts`(`jobs/<id>/events.jsonl`,布局表一行)、`job-interpreter.ts`(从账本折位置 → 执行下一节点 → 追加记录;无内存状态)、`job-commands.ts`(pause / resume / cancel 各是一条记录)、契约 `packages/contract/job.ts`(卡片 / 详情 / 游标分页)。`run` 节点 = 一个 Run,`call` = `models.complete`,`wait` = 在收件账本或会话账本上等一条记录。
- **S2-b**(3 天)T6 改写:goal = 单节点 Job(终止 = 模型声明 continue / complete / pause + 预算 + 失速);T11 改写:timer 事件触发 Job;新写 T9(翻译 → 审校,中间 `wait` 人工确认)与 T8 委派(运行期生成子 Job,像调工具一样)。成绩表里 T6 / T11 的「自造状态机」行数应归零。
- **S2-c**(2 天)`branch` 原语(账本记录 `branch/created`、消息带 `branchId`、`ModelView` 只看当前分支)+ T10 用 `fanout` 节点跑两个模型。
- **S2-d**(0.5 天)成绩表更新;核心封板:记档核心对象数(目标 16:v3 的 14 + 收件账本 + Job)、核心行数、`core:gate` 豁免名单为空。★ 用户审第二次:只看核心目录与成绩表。此后 S3 每一笔都在 `extensions/<id>/`。

## 4. S3 长功能(约 22 天 + 按需)

顺序按「用户日常要用」猜,切换清单到了就重排。每只功能:先列旧后端里要抄的叶子文件(交接 §13 第 1 条那张表),再按 S1 的形状写。

- **S3-1 日用必需**(10 天):`OpenAIResponses` / `Gemini` 协议类进核心(两笔);用户常用的几家服务商各一只扩展(claude、codex、kimi、grok、openai 兼容……,抄旧 `provider/vendors/<id>/` 的方言与配额逻辑);凭证池 `credentials/`(主密钥 + 钥匙串 3 秒超时,抄旧实现)+ 口令导出导入;`settings/`(清单 schema 声明,`patch` 改一项);MCP(动态工具登记 + `mcp:` 资源 + elicitation 走 `api.permissions.ask`);用量账本与读数。
- **S3-2 外部 agent 与事件**(6 天):ACP 执行体(第二只执行体,Claude Code 走它;`steering.take()`);微信事件源(iLink 协议抄旧 `gateway/channels/`)+ 一条内置路由 workflow(`on: wechat.message` → 找或建会话 → `run`);用户定时任务(timer 事件源 + Job 的设置页数据)。
- **S3-3 检索 / 笔记 / 目录 / 技能**(6 天):检索索引(Worker 唯一写者、`derived`、语义召回开关;抄旧 `search/index/`)、笔记(Obsidian CLI 驱动,抄旧 `note/`)、接入目录与沙箱根、技能根。
- **S3-4 其余**(按需):协作(会话种类原语 + 每位发言一个 Run,或改成 Job)、语音、生图能力位、音乐 / 宠物 / 练习等按切换清单决定做或退役。

## 5. S4 接界面(约 15 天)

壳的组件尽量不动,只换数据层;S3-1 完成后即可开始 S4-a / S4-b。

- **S4-a**(2 天)`apps/desktop-react/scripts/build-electron.mjs` 加新后端产物 `backend-next.cjs`;`electron/backend-process.ts` 按开关(`ONETHING_BACKEND_NEXT=1`)拉起新后端;发现文件形状不变,壳不改连法。
- **S4-b**(5 天)会话流与 composer:`src/` 里每业务一只 Store 类(`SessionStore` 等)改读 `client.of(sessionContract)` 与 SSE 账本流(`resync` 带 seq);消息投影用 `packages/contract/session/session-fold.ts`;发送直接拿 `{ messageId, runId }` 或具名错误(命令不再上总线)。
- **S4-c**(3 天)设置页:扩展列表一栏(E2 / E7,按清单 schema 自画)、服务商、凭证池 UI 接新契约。
- **S4-d**(3 天)权限卡、终端、内置浏览器、改动面:壳侧资源认领(`resources.mountShell`)接新契约;Job 卡片与详情(goal 状态栏、workflow 进度)。
- **S4-e**(2 天)★ 切换:删 `packages/backend`,`git mv packages/backend-next packages/backend`、`packages/contract` 并入 `packages/shared` 或取而代之(届时定),`apps/cli-next` 合进 `apps/cli`;重写根 `CLAUDE.md` §3–§9;旧 store 不迁移(U3)。

## 6. 每期能停在哪

- S0 停:有一个能聊的最小后端和一套门,旧后端零影响。
- S1 停:成绩表说明骨架行不行;不行回 S0,代价是 S1 那十来只小扩展。
- S2 停:核心封板,扩展模型可用,之后任何人都能按 §8 的形状长功能。
- S3 停:新后端能用 CLI 日常用,壳没接。
- S4 中途停:开关 `ONETHING_BACKEND_NEXT` 关掉就回旧后端,直到 S4-e 才删旧包。
