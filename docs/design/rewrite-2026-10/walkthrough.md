# 实现导读(S0-3 时点,写给不熟 TypeScript 的人)

这一页讲**今天代码里真有的东西**:住在哪、长什么样、一条消息怎么走完。代码里零注释(U19),所以「为什么」在 `handoff.md` 与 `stages.md`,「是什么」在这里和 `.agents/skills/feature/feature-map.md`。摘录的代码与仓库一字不差,但只摘关键的几段。

## 0. 先认十来个记号

读 TypeScript 只要认得这些,剩下的是英文单词。

| 看到 | 意思 |
| --- | --- |
| `interface TurnSetup { runId: string; reject: X \| null }` | 一个对象长什么样:有哪些字段、每个字段什么类型。它只在编译期存在,运行时没有这个东西。字段名后带 `?` 表示可以没有。 |
| `type Stage = 'turnSetup' \| 'view'` | 只能是这几个值之一。`A \| B` 读作「要么 A 要么 B」。 |
| `readonly runId: string` | 这个字段只能读不能改。在阶段类型里它就是「扩展看得见改不了」。 |
| `class Ledger { constructor(…) {} append(…) {} }` | 带状态和方法的对象;`new Ledger(…)` 造一个。`private` 开头的字段与方法只有它自己能用。 |
| `async`、`await`、`Promise<T>` | 要等的事(读文件、调模型)。`Promise<T>` 是「以后会给你一个 T」,`await` 是在那里等它拿到 T。函数前写了 `async` 才能在里面 `await`。 |
| `import { Storage } from '@onething/backend-next/storage'` | 从另一个功能的**入口**拿名字。`@onething/backend-next/storage` 对应 `packages/backend-next/package.json` 里 exports 的一把键,指到 `storage/storage.ts`。 |
| `export class …` / `export function …` | 这个名字外面能用。每个功能的入口文件只做 export,它就是那个功能的目录。 |
| `Ledger<R>` | 泛型:同一个类,`R`(记录长什么样)由用的人填。`Ledger<SessionRecord>` 就是会话账本。 |
| `{ ...state, lastSeq: 5 }` | 复制 `state` 再把 `lastSeq` 改成 5,原来的 `state` 不动。所有「不可变」的地方都这么写。 |
| `Map` / `Set` | 键值表 / 不重复的集合。 |
| `AbortController` / `AbortSignal` | 取消令牌。谁调了 `controller.abort()`,拿着它 `signal` 的人都知道该停(模型请求、工具子进程)。 |
| `(m) => m.role === 'user'` | 匿名函数:给一个 `m`,返回它是不是用户消息。 |
| `x as unknown as T` | 强转,「编译器你信我」。新后端只在泛型合并那几处用;审到它就问一句为什么。 |

## 1. 代码住哪

| 目录 | 一句话 | 层 |
| --- | --- | --- |
| `packages/contract/` | 后端与客户端都认的名字与形状:账本记录类型、折账归约器、七个阶段的类型、扩展清单、`Ref` / `Inline` / `Page`、`defineContract` 与 session / backend 两份契约、契约名册。只引自己加 zod。 | 契约 |
| `packages/backend-next/clock/` | 时钟接口与两只实现;预算、定时都读它,测试里手动推。 | L0 |
| `logging/` | 日志接口与两只实现。 | L0 |
| `signal/` | 信号总线:瞬时通知的发布订阅(流式块、环境变化)。 | L0 |
| `storage/` | store 根目录、布局表、原子写、通用账本 `Ledger<R>`、blob 库。 | L0 |
| `provider/` | 服务商协议类:`Provider` 基类与 `OpenAIChatProvider`。核心只有协议,具体哪几家是扩展。 | L1 |
| `permission/` | 权限桌:按效果判要不要问人,问就落账、等答。 | L2 |
| `toolkit/` | 工具系统:`Tool` 基类 → `FileTool` / `ProcessTool` → `ReadTool` / `WriteTool` / `BashTool`(与服务商同一种层次),`Toolkit` 管线。 | L2 |
| `provider-call/` | 用服务商干活:登记表 `ProviderRegistry`、调一次模型 `ModelCalls`。 | L2 |
| `extension/` | 扩展宿主:装载、排序、激活、按阶段分发、合并补丁。 | L2 |
| `session/` | 一个会话的一切:账本壳、索引、环境、命令面、Run、默认循环、ModelView、会话的 HTTP 路由(`session-routes.ts`,一个接口一行)。 | L3 |
| `http-server/` | 界面与 CLI 连进来的 HTTP 面,一只 Hono 应用(`@hono/node-server` 起在 node:http 上):Bearer 中间件、`mount(子应用, [契约])`(挂各功能的路由并查契约覆盖)、`GET /api/stream` 一条 SSE、`GET /api/openapi.json`、发现文件 `run/http.json`(带线上协议的版本 `protocolVersion`,常量 `BACKEND_PROTOCOL_VERSION` 在契约 `backend.ts`,从 1 起,契约有不兼容的改动时手动加一;没有这一格的是加它之前的旧后端,客户端借用已经在跑的后端前先比它)。 | L4 |
| `backend.ts`、`backend-standalone-main.ts` | 装配配方 `assembleBackend()` 与进程入口(按路径把名册交给装配)。 | 包根 |
| `packages/client-next/` | 客户端 SDK:`Transport`(fetch + Bearer,SSE 用 `eventsource-parser` 切帧)、`Client.of(契约)`、发现文件读取。只引契约。 | 客户端 |
| `apps/cli-next/` | CLI `onething-next`:`backend start\|stop\|status`、`chat`,其余子命令由契约名册生成;机器优先。只经 SDK。 | 客户端 |
| `extensions/<id>/` | 内置扩展,今天四只:`fake-provider`(测试用)、`deepseek`、`workspace`(环境块 `workdir` / `date`)、`project-instructions`(系统提示的 `project` 段)。名册 `extensions/builtin-extensions.ts`。 | 扩展 |

每个目录的入口是 `<目录>/<目录>.ts`,文件名都以目录名打头,所以 `rg session-run` 只会命中一处。全部功能的入口交出什么、哪些不变量有测试,看生成的 `.agents/skills/feature/feature-map.md`。

## 2. 磁盘上只有一样东西:账本

一个 store(缺省 `~/.onething-next`)里:

```
sessions/<会话 id>/ledger.jsonl     这个会话的账本,只追加
sessions/<会话 id>/blobs/<hash>     超过 64KB 的正文,按内容哈希存
sessions-index.json                 会话列表的索引,派生物,删了会重建
```

账本一行一条记录,长这样(`seq` 与 `time` 是账本盖的,其余是写者给的):

```json
{"seq":3,"time":1791700000000,"type":"message/user","data":{"id":"m1","branchId":"main","content":"读一下 a.txt","attachments":[],"source":"user"}}
```

**写一行**在 `storage/storage-ledger.ts`:

```ts
private async writeLine(record: R, durable: boolean): Promise<Sealed<R>> {
  const seq = this.lastSeq + 1
  const sealed: Sealed<R> = { seq, time: this.now(), ...record }
  const line = `${JSON.stringify(sealed)}\n`
  const bytes = Buffer.from(line, 'utf8')
  await this.handle.write(bytes, 0, bytes.length, this.byteLength)
  if (durable) await this.handle.datasync()
  this.byteLength += bytes.length
  this.lastSeq = seq
  return sealed
}
```

逐行读:序号加一;把序号和时间盖到记录上(`...record` 是把记录的字段复制进来);变成一行 JSON 文本;转成字节;写到文件当前长度的位置;要求持久就 `datasync`(逼操作系统落盘,只在轮结束、权限应答、退出时要求);记下新长度和新序号。追加前另有一步核对文件长度,别的进程写过就抛错。`Ledger` 不认识记录的含义,会话、收件、Job 三本账共用它。

**会话账本壳**在 `session/session-ledger.ts`:路径、超过 64KB 的文本字段先写 blob 再把记录里的那一格换成 `{ ref: { hash, bytes } }`、按记录类型决定缺省要不要 `datasync`、追加后通知索引。打开一条已有的会话**整本只读一遍、每行只解析一遍**:`Ledger.openWithRecords` 恢复时校验 seq 读出的全部记录一并交出,`Session.open` 拿它折账,交完不留(S4-b 笔 11);开着的会话在内存里留最近 `SESSION_LEDGER_TAIL`(1024)条已落账的记录,`session.ledger({after})`、流的 `?after=` 回放、`session.budget` 在这一段里就不读盘。为什么是 1024:真店规模夹具的大会话(200 轮、7070 条记录)一轮的记录数中位 33、p95 57、最多 68;一次工具调用连同它那一步要记 6–7 条(配方、阶段变化、`part/end`、回执、花费、调用、结果),调上百次工具的重 agent 轮约 700 条 —— 1024 盖得住这样一整轮,寻常的轮盖得住三十来轮,断线补齐、停靠的会话切回来补的都在里面。记录里的大字符串与折账共用,多占的主要是配方的消息指纹表,夹具大会话约 4MB。界面冷载用 `session.page`:从内存里那份折账按分支时间线按轮切一页(契约 `pageOf`),答一份部分折账加翻页游标,不读盘。

**折账**在 `packages/contract/session-fold.ts`,只有一只函数:

```ts
export function fold(state: FoldedSession, record: SealedSessionRecord, options: FoldOptions = {}): FoldedSession {
  const next = foldOne(state, record, options)
  return { ...next, lastSeq: record.seq, meta: { ...next.meta, updatedAt: record.time } }
}
```

给它「现状」和「一条记录」,它返回新的「现状」,旧的不动。`foldOne` 里是一个 `switch`,每种记录类型一个分支:`message/user` 往 `messages` 尾部加一条用户消息;`run/start` 加一条状态为 `streaming` 的助手消息(它的 id 就是 `runId`);`part/end` 往那条助手消息的 `parts` 里加一个内容块;`toolCall/call` 加一个 `status: 'pending'` 的工具块,`toolCall/result` 把它改成 `done`;`run/end` 把状态改成 `completed` / `failed` / `aborted`。整本账从空状态开始一条条 `fold` 过去就是 messages,后端与界面用的是同一份代码。

折出来的会话 `FoldedSession` 有:`meta`(标题、工作目录、服务商、模型……)、`branches`、`messages`、`permissions`(问过的卡与答案)、`compacted`(最近一次压缩)、`ext`(扩展自己的节点,核心不看)、`lastSeq`。

## 3. 一条消息的旅程

### 3.1 `Session.send`(`session/session-commands.ts`)

```ts
async send(input: SendInput): Promise<SendResult> {
  const messageId = input.messageId ?? randomUUID()
  const source = input.source ?? 'user'
  await this.ledger.append({ type: 'message/user', data: { id: messageId, branchId: ROOT_BRANCH_ID, content: input.text, attachments: [], source } })
  if (this.activeRun !== null) {
    this.steering.push()
    return { messageId, runId: this.activeRun.id, steered: true }
  }
  const environment = this.environment()
  const runId = randomUUID()
  const recorder = new SessionRecorder(this.ledger, runId)
  const baseSetup: TurnSetup = { … }
  const { setup, changes: setupChanges } = await setupTurn({ stages: this.deps.stages, base: baseSetup, log: this.deps.log })
  await recorder.runStart({ … environmentHash: environment.inputsHash })
  for (const change of setupChanges) recorder.stageChanged(change.stage, change.by, change.fields)
  if (setup.reject !== null) {
    await recorder.runRejected(…)
    throw new RunRejectedError(runId, setup.reject.by, setup.reject.reason)
  }
  const run = new Run({ setup, environment, recorder, … fold: () => this.state, … })
  this.activeRun = run
  this.steering = new Steering()
  run.start().finally(() => { if (this.activeRun === run) this.activeRun = null })
  return { messageId, runId, steered: false }
}
```

读法:`??` 是「左边没有就用右边」。先把用户消息落账。如果这个会话正有一轮在跑,就只是记一笔「有人插话」然后返回,那条消息会被下一次请求自然带上(见 3.3)。否则取**会话进程身上的设置与内存**(`this.task()`,输入没变就是缓存的那份),铸一个 `runId`,造 `baseSetup`,交给 `setupTurn` 跑 `turnSetup` 阶段(扩展在这里改问答策略、拒发等),然后 `run/start` 落账。`reject` 不为空就记 `run/rejected` 并抛错,调用方(将来是 CLI)当场拿到。否则造一个 `Run`,`run.start()` 不等它跑完就返回。`.finally(…)` 是「不管成败,跑完把活动轮清掉」。

### 3.2 `Run.execute`(`session/session-run.ts`)

```ts
private async execute(): Promise<void> {
  const { setup, environment, recorder, stages, executors } = this.options
  let outcome: Settle['outcome'] = 'completed'
  let error: { name: string; message: string } | undefined
  try {
    const executor = executors.get(environment.executor)
    await executor.drive(this.handle())
    if (this.controller.signal.aborted) outcome = 'aborted'
  } catch (err) {
    outcome = this.controller.signal.aborted ? 'aborted' : 'failed'
    if (outcome === 'failed') error = …
    this.options.log.warn('run failed', { runId: this.id, outcome, err })
  } finally {
    const settle: Settle = { runId: this.id, outcome, lastAssistantText: …, usage: this.usage, requests: this.requests }
    await recorder.runEnd(outcome, { …error…, …by… })
    stages.observe('settle', settle, this.context())
    this.resolveDone({ outcome, usage: this.usage, requests: this.requests })
  }
}
```

`try / catch / finally` 是这一段的全部骨架:正常跑完是 `completed`;抛错了看是不是因为被中止,是就 `aborted`,不是就 `failed`;**不管哪种**,`finally` 里一定写 `run/end`、一定发 `settle` 给观察的扩展。`executors.get(environment.executor)` 取执行体,缺省是 `local`;`this.handle()` 造一只句柄交给它,句柄上只有原语,拿不到 `Session`、`Ledger`。

### 3.3 默认循环(`session/session-local-loop.ts`)

```ts
export const localExecutor: RunExecutor = {
  id: 'local',
  uses: ['view', 'models.stream', 'toolkit.run'],
  drive: async (handle) => {
    for (let index = 0; ; index++) {
      if (handle.signal.aborted) return
      const history = await handle.view.history()
      const composed = handle.view.compose(history, handle.toolkit.usage())
      const response = await handle.models.stream({ index, system: composed.system, messages: composed.messages, tools: handle.toolkit.surface(), attribution: composed.attribution })
      await handle.toolkit.runBatch(response.toolCalls, index)
      if (response.finish !== 'tool_calls' && (await handle.settle())) return
    }
  },
}
```

这就是整个 agent 循环,十几行,**一行阶段调用都没有**(门守着)。每一圈:从折出来的会话重算模型看到的历史,拼成请求,调一次模型,把它要的一批工具调用整批交给 `toolkit.runBatch`(准备 → 调度 → 执行三段,说明在 `toolkit.md`:准备段按模型顺序落账、解析参数、算脚印、整批过 `toolCall.before`;调度是纯函数,至少一个会改东西且碰到同一个文件才算冲突;执行段冲突的排队、其余并发,`bash` 的脚印是「一切」所以前后都是闸),然后决定要不要再来一圈:模型说还要调工具就再来;模型说做完了,就问 `handle.settle()` —— 会话在同一个排他步里看这条分支上有没有读点之后、同来源、没排队的用户消息,有就答 false(再来一圈),没有就当场放槽、记 `run/end` 并答 true(U55,`request-composition.md` §5.0)。读点是 `view.history()` 读折账那一刻记下的,写进这一步的 `request/recipe`。它不自己存历史,所以工具结果、跑着时用户再发的话、压缩都在下一圈自然出现。

### 3.4 模型看到的历史(`session/session-model-view.ts`)

`history()` 三步(`modelHistoryOf` 是纯函数):只留当前分支上的消息;有压缩记录就把被压掉的那段换成一条摘要;每轮用户消息前插那轮的环境块(来自 `run/start` 快照)。**一条折账消息就是一条模型消息**:助手消息带它全部的段(文字、思考(带签名的连签名一起,没签名的只有文字;回不回放、回放哪一格由各家协议的编码器定)、工具调用、紧跟的工具结果),不拆;还没有任何段的助手消息不出现。然后交 `view` 相位让扩展 `hide` / `replace`。拆成 assistant / tool 交替(OpenAI)或 content block(Anthropic)是各家协议类编码器的事,`view-v1` 与 `encode-v1` 两道金样把「账本 → 视图 → 请求体」钉死(10-17,request-composition.md §5)。

`compose(history)` 拼 system(进程内存里各扩展推的 `system` 段落按 `order` 排好拼起来,或者本轮覆盖的整份替换),再挂**环境块**:进程内存里全部 `turn` 块加本轮 `promptEphemeral`,渲染成一条独立的 `system` 角色消息(正文 `<system-reminder>` 包着一行一个 `key: 文本`),放在本轮用户消息之前;每次请求都是当前全量,历史里不留旧的,不记账、不差分、不回放(U26)。(以下旧文标 `(removed)`)插在这轮用户消息之后;没有变化就没有这条消息。重建历史时每条 `context/update` 在原位置用同一个渲染函数重现,字节与当时相同。协议类决定线上角色:OpenAI 一族原样 `system`,Anthropic 发成紧挨的 `user`。只属于这一轮的块(`promptEphemeral`)并进第 0 次请求的那条消息,不记账、不回放。说明在 `environment.md`。

### 3.5 调一次模型(`provider-call/provider-call-stream.ts`)

`ModelCalls.stream` 做的事按顺序:发 `request.before` 阶段(扩展只能改参数)→ 记 `request/recipe`(system 的哈希、每条消息的哈希、环境指纹)→ 取服务商实例 → 调它的 `streamTurn`,给它一只 `sink`。服务商每收到一个流式块就调 `sink.chunk`,这边逐段 `observe('part.chunk')`;给界面的信号由这个块自己的一只 `SignalBatch` 约 16ms 合一批再发(`seq` 按块从 1 数),`inFlight` 记着已经发出去的文字与最后一批的 `seq`。一个块收完调 `sink.partEnd`,这边先把攒着的那批发掉,再发 `part.end` 阶段(扩展可改内容)、记 `part/end`,所以同一条流上一个块的最后一帧总在它的 `part/end` 之前。工具调用的参数也是一种块(`tool_input`,`partStart` 时带工具名与调用 id):边到边发信号,界面能看到「正在写参数…」,但它不记 `part/end`、不进消息,完整参数落在 `toolCall/call` 里 —— 流的时候看信号,事后看账本。流结束记 `request/response`(用量、收场原因)并 `observe('request.after')`。中途抛错(含中止):同样先发掉攒着的那批,把还开着的块写成 `part/end { truncated: true }`,记 `request/error`,再把错抛回去。

服务商那边,`provider/provider-openai-chat.ts` 的 `OpenAIChatProvider.streamTurn` 发 HTTP 请求、用 `eventsource-parser` 把响应体切成 SSE 帧、把 `reasoning_content` 和 `content` 分成两种块、把工具调用的参数跨多帧拼起来。DeepSeek 只是它的子类,改了基址、模型表和用量字段的映射。

### 3.6 跑一个工具(`toolkit/toolkit-runner.ts`)

```ts
async run(call: ToolCallInput, context: ToolRunContext, recorder: ToolkitRecorder): Promise<ToolRunOutcome> {
  const { stages, permissions } = this.options
  await recorder.toolCall(call)
  const before: ToolCallBefore = { runId: context.runId, id: call.id, toolId: call.toolId, args: call.args, veto: null }
  const reviewed = await stages.transform('toolCall.before', before, context.stageContext)
  if (reviewed.veto !== null) {
    return this.finish(recorder, call, { text: `工具调用被 ${reviewed.veto.by} 否决:${reviewed.veto.reason}` }, false, 'deny')
  }
  const tool = this.tools.get(call.toolId)
  …
  args = tool.validate(call.args)
  …
  const permission = await permissions.ask({ … effects: tool.effects }, context.askPolicy, recorder)
  if (permission.decision === 'deny') { … }
  result = await tool.apply(args, { … workdir: context.workdir, signal: context.signal, … })
  …
  const final = await stages.transform('toolCall.after', after, context.stageContext)
  return this.finish(recorder, call, final.result, final.ok, 'allow')
}
```

管线分三段(`toolkit.md`):准备段按模型顺序对每条调用落账 → 查工具 → `parse` 校验参数 → 算脚印,再对整批一起让扩展审(只能否决,审完才动);调度段算出谁等谁;执行段每条按**效果**授权 → `run` 执行 → 让扩展改结果 → 送给模型的那份封顶 32KB → 落账。超过 32KB 时完整输出写进 `sessions/<id>/outputs/<callId>.log`,记录里留头 8KB、尾巴和这个路径,模型用 `read` 读它不用问;关会话、重启后端都还在,会话删除或 7 天没读过才清(`task-model.md` §4.2)。工具是类:`Tool` 基类定四样自述(id、说明、参数 schema、效果)与两只方法(`parse`、`run`);`FileTool` 收着「只在工作目录里解析路径」,`ReadTool` 按行分页(`offset` / `limit`,缺省 400 行,32KB 封顶)、每行带行号、超长行截断、二进制与目录各有说法,所以它永远不需要 blob;`ProcessTool` 收着「起子进程、按注入的时钟超时、中止就杀」;`ReadTool` / `WriteTool` / `BashTool` 各二十行。每个工具自报 `effects`:`read` 是 `fs_read`,`write` 是 `fs_write`,`bash` 是 `shell_exec`。继承最多两层,与服务商那一套同形。权限桌(`permission/permission-desk.ts`)对 `fs_read` 直接放行,其余记一条 `permission/asked` 然后等:用户答了就 `permission/answered`,等待有上限且没人答就按拒绝处理。所有「不该跑」的情形(否决、没这个工具、参数不对、没工作目录、被拒)都走「结果不 ok」而不是抛错,模型会在下一圈看到那句话。

### 3.7 收场

`run/end` 落账,`settle` 发给观察者(标题、翻译、花费这些将来都在这里异步做)。

### 3.8 进程外怎么看到这一切(`http-server/`、`packages/client-next/`、`apps/cli-next/`)

客户端对每条命令或查询发它自己的那条路径,比如 `POST /api/session/send`,请求体就是入参 `{ sessionId, text }`,没有信封(U21)。HTTP 面是一只 Hono 应用(U20,不手写 node:http):`cors` 中间件(`hono/cors`:只放行回环源与打包页面的 `null` 源,预检不要 token)之后 `bearerAuth` 挡 token;每个功能一只路由文件,一个接口一行,照 Hono 的原生写法 —— `session/session-routes.ts` 里是 `app.post('/api/session/send', zValidator('json', commands.send.input, invalidInput), async (c) => c.json(await …))`,路径是字面字符串,校验用契约里的 zod schema,`c.req.valid('json')` 拿到带类型的入参,成功时应答体就是出参(`null` 也是),失败时答 `{ error: { code, message, details } }`:HTTP 层自己的三个码按 HTTP 的意思(401 / 404 / 500),其余(入参不合、契约里声明的错误码)一律 400,`code` 说明是哪一种。装配处 `http.mount(sessionRoutes(sessions), [sessionContract])` 一行挂一个功能,`mount` 当场核对契约里每条命令 / 查询都有路由,少一条启动就报。想知道有哪些接口:读 `packages/contract/*.ts`,或起着的后端上 `GET /api/openapi.json`(从契约生成)。`GET /api/stream` 是唯一的事件流(Hono 的 `streamSSE`):每条账本记录追加时推一帧 `record`,每个信号推一帧 `signal`;带 `?session=<id>&after=<seq>` 时先回放那本账;流一打开就登记,回放与 `ready` 写完之前到的帧先攒着,`ready` 之后按到达顺序发,与回放重叠的不重发。客户端用 `client.of(sessionContract)` 得到一组有类型的函数,`commands.send({ sessionId, text })` 的入参出参类型都从契约派生。CLI 的子命令就是把这些函数接到命令行:`onething-next session send sessionId=… text=…`,输出 JSON,退出码 0 成功、1 契约错误码、2 用法、3 连不上后端;`chat` 是手写的那条,开流、发消息、逐帧打 NDJSON 直到 `run/end`。

## 4. 扩展怎么挂上来(`extension/`)

一只扩展是一个对象,两样东西:**清单**和 **`activate(api)`**。看最小的真例子,`extensions/deepseek/deepseek-extension.ts`:

```ts
export const deepseekExtension = defineExtension({
  manifest: { id: 'deepseek', name: 'DeepSeek', version: '0.0.0', description: '…' },
  activate(api) {
    api.providers.register(new DeepSeekProvider(process.env[DEEPSEEK_API_KEY_ENV] ?? ''))
  },
})
```

`api` 上今天有:`stages.transform(阶段, 函数)`、`stages.observe(阶段, 函数)`、`providers.register(服务商)`、`extensions.use(别的扩展 id)`、`onDispose(函数)`、`log`。扩展**只能** `import '@onething/backend-next/extension'`(协议类也从这里出),不能引任何核心功能,门守着。

宿主分发一个阶段(`extension/extension-host.ts`):

```ts
async transform<S extends TransformStage>(stage: S, data: StageData[S], ctx: StageContext): Promise<StageData[S]> {
  const spec = STAGES[stage]
  let current = Object.freeze({ ...data }) as unknown as StageData[S]
  const writtenBy: WrittenBy = new Map()
  for (const { id, fn } of this.handlers(stage, 'transforms')) {
    const controller = new AbortController()
    let patch: Patch<S> | undefined
    try {
      patch = await this.withBudget(() => Promise.resolve(fn(current, { ...ctx, signal: controller.signal })), spec.budgetMs, controller)
    } catch (err) {
      if (spec.onFail === 'veto') { current = this.applyVeto(stage, current, id, err, writtenBy); … }
      this.log.warn('extension transform failed', { ext: id, stage, … })
      continue
    }
    current = this.applyPatch(stage, current, patch, writtenBy, id, ctx)
  }
  return current
}
```

按清单声明的顺序挨个调扩展的函数,每只有预算(`withBudget` 到点就 `abort`),抛错或超时就「保持上一只的值」继续;只有 `toolCall.before` 例外,失败等于否决。扩展返回的补丁经 `applyPatch` 合进数据:只许改类型上开放的字段,标量字段一次分发只许一只扩展写,追加字段拼接,记录字段按键合并。`Object.freeze` 让扩展改不了传进去的对象。八个阶段各能改什么、谁发、预算多少,在 `stages.md`。

**会话进程**(`session/session-task.ts`)身上有四部分:身份、设置(工作目录、服务商、模型、执行体、工具……)、打开表(后台命令)、内存(system 段、turn 块),由账本元数据、ext 节点、设置缺省算出,输入不变不重算。扩展分两步改它:先 `settings`(定用哪个模型、挑哪些工具),再 `memory`(照定好的设置推段落与环境块)。扩展跑完之后,用户在账本里选的服务商与模型会再盖回去。界面经 `task.describe` 看到的与下一次 TurnSetup 读的是同一个对象。

**进程表**(`task/`)答「现在有哪些活、各在干什么」:会话、后台命令、workflow 各登记一个 `TaskProgram`,问的时候现算,不存盘。CLI `onething-next task list` 列全,`task describe id=<id>` 看一个。

## 5. 怎么验证、怎么读测试

- `bun run next:backend --store <dir>` 起一台后端;`bun run next:cli backend start --store <dir>` 后台拉起一台并等它就绪;`bun run next:cli chat "你好" --store <dir>` 聊一句(缺省服务商走环境变量 `ONETHING_NEXT_PROVIDER` / `ONETHING_NEXT_MODEL`,`fake` / `fake-1` 是回显)。
- `bun run typecheck:next`:类型检查。`bun run next:gate`:十道结构门加地图检查,每道门红了会打出规矩与修法。`bun run test:next`:全部单测。`bun run next:drill`:在临时 worktree 里加一只空扩展证明只动目录与名册。`bun run next:ledger-smoke`:两万条记录、硬杀、重开。
- 端到端测试在 `session/__tests__/session-run.test.ts`。它先用 `session-world.ts` 的 `buildWorld()` 搭一个完整的小世界(临时 store、手动时钟、宿主、假服务商、工具、权限桌、`Sessions`),然后给假服务商写**脚本**:第一次回什么块、要调哪个工具,第二次回什么。读一条测试就是读一遍「用户发了什么 → 账本里出现了哪几行 → 折出来的消息长什么样」。`waitFor` 是等条件成立;`world.clock.advance(30_001)` 是把手动时钟拨快 30 秒,让「审查扩展超时」真的发生而不用真等。
- 契约的金样在 `packages/contract/__fixtures__/ledger-v1/`:手写的账本与期望折法,一种记录类型改了折法,diff 里一眼看见。

## 6. 名字对照

| 名字 | 是什么 | 在哪 |
| --- | --- | --- |
| 账本 `Ledger` / 账本记录 | 只追加的 JSONL 与它的一行 | `storage/storage-ledger.ts`、`contract/session-records.ts` |
| 折账 `fold` / 折出来的会话 `FoldedSession` | 从账本算出的现状(messages 等) | `contract/session-fold.ts` |
| `Ref` / `Inline` | 大内容的引用 / 可能很大的文本字段 | `contract/shapes.ts` |
| 会话 `Session` / `Sessions` | 一个会话的命令面 / 打开着的会话们 | `session/session-commands.ts`、`session-sessions.ts` |
| 送话 `SessionDelivery` / 抄送 `SessionRelays` | 一句话进会话时并进、排队还是先放着 / 这个会话的回复、授权请求、文件抄给谁 | `session/session-delivery.ts`、`session/session-relays.ts` |
| 一轮 `Run` / 执行体 `RunExecutor` / `local` | 一条用户消息引起的全部 / 替 Run 跑的那段代码 / 缺省的那只 | `session/session-run.ts`、`session-local-loop.ts` |
| 会话进程 `SessionTask` | 一个会话的身份、设置、打开表、内存 | `contract/stages.ts`、`session/session-task.ts` |
| 进程表 `TaskTable` / 一行 `TaskRow` / 程序 `TaskProgram` | 正在跑、在等、睡着的所有活 / 其中一个 / 一类活怎么列出来(session、command、workflow) | `task/`、`contract/task.ts` |
| `TurnSetup` | 轮级:覆盖、问答策略、拒发、瞬态块 | `contract/stages.ts` |
| `ModelView` | 模型这次请求看到的历史 | `session/session-model-view.ts` |
| 阶段 / `transform` / `observe` / `Patch` | 扩展碰一轮的位置 / 两种挂法 / 补丁 | `contract/stages.ts`、`extension/` |
| `Toolkit` / `Tool` → `FileTool` / `ProcessTool` / 效果 | 工具管线 / 工具的类层次 / 它声明的副作用 | `toolkit/` |
| `PermissionDesk` | 权限卡的问与答 | `permission/` |
| `Provider` / `OpenAIChatProvider` | 协议类;一家服务商是它的子类,住扩展里 | `provider/`、`extensions/deepseek/` |
| `ModelCalls` / `ProviderRegistry` | 调一次模型 / 扩展登记的服务商表 | `provider-call/` |
| `SignalBus` | 瞬时通知 | `signal/` |

## 7. 必须知道的(S0-3 时点)

**根规矩**:磁盘上只有账本,一切现状是算出来的,写只有 `Ledger.append` 一条路;记录类型只加不改、未知类型跳过,起名是永久决定;核心不认识任何功能,扩展只从 `@onething/backend-next/extension` 一扇门拿东西;阶段由原语发、循环零阶段调用;门红了改代码不改门,没有基线与豁免;一个会话同时一个活动轮,忙时发消息并入当前轮;一个 store 一个后端,靠文件长度抓外来写者、没有锁;进程被杀不丢已写记录,断电可能丢流式过程里最后几条(只在轮结束、权限应答、退出时 `datasync`);`request/response` 在工具调用之前落账,助手消息 id = `runId`,内容块按 `requestIndex` 分组,TurnSetup 期间的改动攒到 `run/start` 之后写;权限逐次问,`fs_read` 免问,没有「始终允许」。

**今天还没有**:设置与凭证(钥匙读 `ONETHING_NEXT_DEEPSEEK_KEY`)、压缩扩展、分支的创建、Job 与收件账本、第三方扩展与热重载、熔断、开发期深冻结、临时文件清扫与 GC、打开会话的淘汰、代理与受管 fetch。

**已知毛刺**:bash 的工作目录只是 cwd,`cd ..` 就出去了,沙箱是「问人」不是「关住」;`session/compacted` 的 `by` 写死 `ext:view`;压缩摘要塞成一条 user 消息放历史开头;宿主与合并里几处 `as unknown as` 是泛型绕编译器;`Appendable` 的品牌只在类型上;端到端测试的 `waitFor` 轮询真时间。

**协议层不手写(U20,10-13)**:HTTP 面是 Hono,`@hono/node-server` 起在 node:http 上,Node 与 Bun 走同一条路;SSE 切帧三处(客户端 SDK、服务商流)都用 `eventsource-parser`。顺带一个类型上的事实:`tsconfig.next.json` 不带 DOM lib,`fetch` / `Response` / `ReadableStream` / `TextDecoderStream` 的类型都来自 `@types/node` —— DOM lib 的 `ReadableStream` 没有 `for await`,带上它反而编不过;将来壳接进来时壳自己的 tsconfig 带 DOM。
