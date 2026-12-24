# 工具调用的架构:职责拆分与执行效率(10-16)

状态:10-16 用户拍定,两笔都已落地:§7(准备 / 调度 / 执行三段、`toolkit-schedule.ts`、`realpath` 规范路径)与 §7b(参数流式块 `tool_input`,信号带工具名与调用 id)。

## 1. 目标

一轮里模型给一组工具调用,我们要做到:

1. **审完才动**:任何一个调用开始产生副作用之前,这一批全部查过工具存在、参数合法、扩展没否决。
2. **能并发的并发**:互不相干的调用一起跑;会互相影响的按模型给的顺序排队。
3. **账本顺序 = 模型顺序**:`toolCall/call` 按模型给的顺序落账;结果交错无所谓,按 id 配对。
4. **每样事只做一次**:参数只解析一次,脚印从解析结果上拿,路径只规范一次。
5. **等人不挡别人**:权限卡等的是人,一张卡没答不影响已放行的别的调用。
6. **结果给模型的那份有上限**:32KB(U22 ②):头 8KB + 尾 + 路径,完整输出存进会话目录的 `outputs/`(`task-model.md` §4.2)。

## 2. 对象与职责

| 对象 | 在哪 | 管什么 | 明确不管什么 |
| --- | --- | --- | --- |
| `Tool` 及其子类 | `toolkit/toolkit-tool.ts`、`toolkit-file-tool.ts`、`tools/*` | 自述(id、说明、参数 schema);`parse` 规范并校验参数;`touches` 答会读什么、写什么;`run` 真跑,碰外面只经 `ctx.sys` | 权限、记账、并发、预算 |
| `Toolkit` | `toolkit/toolkit-runner.ts` | 工具目录(登记、工具面);**一批调用的流水线**:`prepare` → `plan` → `execute`;发 `toolCall.before` / `toolCall.after` 两个相位(`stage:gate` 钉在这只文件);结果封顶 | 决定什么时候调模型、什么时候结束一轮 |
| `ToolGate` | `toolkit/toolkit-gate.ts` | 工具动手的那一刻:对不对得上 `touches`、在不在权限表内、要不要问人(`ctx.sys` 的 `open` / `fetch` / `start` / `ask`) | 工具语义、顺序 |
| 调度(纯函数) | `toolkit/toolkit-schedule.ts` | 冲突判定 `touchesConflict`;把一组声明算成依赖表 `planExecution(touches) → blockers[][]` | 任何 IO、任何 Promise |
| `PermissionDesk` | `permission/` | 问、等答、超时 | 工具语义、顺序 |
| `ExtensionHost` | `extension/` | 两个相位的分发、预算、出错处置(`before` 出错 = 否决) | 调用顺序 |
| `SessionRecorder.toolkit()` | `session/session-recorder.ts` | 把每一步落账:`toolCall/call`、`permission/asked / answered`、`toolCall/result` | 判断 |
| 执行体(`local`) | `session/session-local-loop.ts` | 何时调模型、何时把一批调用交给 `Toolkit.runBatch`、何时再来一圈或结束 | 工具调用内部的任何一步 |
| `Run` | `session/session-run.ts` | 一轮的生命周期:`run/start`、中止信号、`settle`、`run/end` | |

一句话:**工具说自己是什么,Toolkit 走流水线,调度是张表,权限桌问人,记账员记账,执行体只决定节奏。**

## 3. 流水线:一批调用怎么走

`Toolkit.runBatch(calls, context, recorder)` 三段:

**准备段(按模型顺序,逐个)**

1. 记 `toolCall/call`。
2. 查工具在不在;不在 → 这条当场记 `toolCall/result`(不 ok),出局。
3. `parse`:规范并校验参数;不合 → 当场记结果(不 ok),出局。
4. 算 `touches`:`{ read, write }`,各是一组资源名。`FileTool` 答**规范化的绝对路径**(外加字面路径):文件存在用 `realpath`,不存在用最深存在的祖先的 `realpath` 拼剩余段,所以符号链接归到同一把 key,macOS 上已存在文件的大小写差异也归到一起(两个都还不存在的新文件只按字面比);`bash` 与没声明的工具答读写都是 `*`(一切)。
5. 把这一批**都走完上面四步之后**,对还活着的调用一起发 `toolCall.before`(`Promise.all`),谁被否决谁当场记结果(不 ok,`decision: deny`),出局。`before` 的预算 30 秒,一起发是为了四条命令各审两秒时不要等八秒;阶段边界不变:这一步结束前没有任何调用开始跑。

准备段的产物:`PreparedCall[]`,每条是 `{ call, tool, args, touches }`,出局的不在里面(它们的结果已经记完)。

**调度段(纯函数)**

`planExecution(prepared.map(p => p.touches))` 答一张表:第 n 条的 blockers 是它前面所有与它冲突的下标。冲突 = 一方写的,另一方要读或要写(`*` 与任何资源有交集,与什么都不碰的没有)。这个函数不碰 IO,十行,单独测。

**执行段(按表并发)**

每条 `PreparedCall` 一个 Promise:等 blockers 全部结束 → 中止了就不跑 → `tool.run`(每次经 `ctx.sys` 动手时才问:要问的记 `permission/asked`,等人或超时,记 `permission/answered`;拒了那一步抛错,记结果不 ok、`decision: deny`,不再走 `after`)→ `toolCall.after`(扩展可改结果与 ok,预算 2 秒,出错保持)→ 封顶 32KB(超出的完整文本由 `ToolOutputs` 存进会话目录的 `outputs/`)→ 记 `toolCall/result`。全部 Promise 建完后 `Promise.all`。

执行体那边只剩一行:`await handle.toolkit.runBatch(response.toolCalls, index)`。

## 4. 保证(写成测试)

1. 一批里任何调用开始 `run` 之前,全部调用都完成了准备段(含 `before`)。测:一个会被否决的 bash 排在第二,第一个写不会在否决决定之前落地 —— 用一只慢 `before` 扩展加时钟证明。
2. `toolCall/call` 按模型顺序落账,与并发无关。
3. 不冲突的并发、冲突的按序:现有两条测试(写 x / 写 y / 写 x / 读 x;读 / 读 / bash / 读)。
4. 参数解析只发生一次:`parse` 计数。
5. 符号链接到同一文件的两个写排队;macOS 上 `A.txt` 与 `a.txt` 排队。
6. 结果封顶与完整输出文件:`toolkit-outputs.test.ts`、`toolkit-runner.test.ts`、`session-tool-output.test.ts`。
7. 执行体零阶段调用(`stage:gate` 已守)。

## 5. 失败语义(一张表)

| 情形 | 记录 | ok | decision | 影响别人 |
| --- | --- | --- | --- | --- |
| 工具不存在 / 参数不合 / 没有工作目录 | `toolCall/result` | 否 | 无 | 不影响 |
| `before` 否决、出错或超时 | `toolCall/result` | 否 | `deny` | 不影响 |
| 权限拒绝或等待超时 | `permission/answered` + `toolCall/result` | 否 | `deny` | 不影响 |
| `tool.run` 抛错 / 命令非零退出 | `toolCall/result`(`工具执行失败:…` 或带 `[exit N]`) | 否 / 由工具定 | `allow` | 不影响 |
| 中止 | 没开始的记一条「这一轮已中止,没有执行」(call 已在准备段落账,不能留着永远 pending);在跑的子进程 SIGKILL,结果照记 | 否 | 无 | 这一批结束,轮以 `aborted` 收场 |
| 写账本失败 | 抛 | | | 等它的调用不跑,整轮 `failed` |

## 6. 效率账

一轮的时间 = 模型流式输出 + 准备段 + 执行段。

- 准备段:没有审查扩展时是微秒级(解析、拼字符串、几次 `realpath`);有审查扩展时 = 这一批里最慢的一条审查,不是总和。
- 执行段 = 依赖图的最长路径,不是总和。写 x / 写 y 并发,各自的权限卡同时出现。`bash` 是全局闸,它的时间谁也省不掉。
- 真正的大头在模型请求本身和送进去的 token 数,这就是 U22 ② 的 32KB 封顶与「system 段逐字相同、历史只在尾部增长」(前缀缓存)要守的。
- 账本每条调用两次 `write`(call、result),要问权限的再加两次;只有 `permission/answered` fsync。不是瓶颈。

## 7. 与当时的差别,第一笔(10 月;名字已随第 10 期再改,以 §2、§3 为准)

- `toolkit-runner.ts`:`run()` 拆成 `prepare(calls)` / `execute(prepared)`,外面套 `runBatch()`;`footprint()` 删掉(脚印在准备段产出)。
- 新文件 `toolkit-schedule.ts`:`footprintsConflict` 搬进来,加 `planExecution`;纯函数,单测。
- `Tool.touches` 改成可异步(`Promise<readonly string[]>`),`FileTool` 用 `realpath` 规范路径。
- `session-local-loop.ts`:调度那八行搬回 toolkit,执行体只剩 `runBatch` 一行。
- `session-run.ts`:`RunHandle.toolkit` 只剩 `surface()` 与 `runBatch()`。
- 测试:§4 的 1、2、4、5 新增,3、6 改断言(四条 call 先按序记,结果后到)。
- `stage:gate` 不动(两个相位仍只在 `toolkit-runner.ts` 发)。

## 7b. 第二笔:工具参数边写边看(10-16 用户要求)

模型吐 `tool_calls` 增量时,服务商除了拼装,也往 `sink` 发块:`partStart(kind: 'tool_input')` → 每个增量一条 `chunk` → 参数齐了 `partEnd`。`ModelCalls` 对它和文本块一样处理:发 `part.chunk` 信号(`runId` / `requestIndex` / `partIndex` / kind / 文本),界面经 SSE 实时显示「正在写参数…」;`inFlight` 查询补半截时也带上。账本不记这些块(U16),完整参数落在 `toolCall/call`:**流的时候看信号,事后看账本**。改动在 `provider-openai-chat.ts`(发块)与 `provider-call-stream.ts`(放行 `tool_input`),DeepSeek 自动继承;测试:假服务商按脚本吐参数增量,信号序列里出现 `tool_input` 块且 `toolCall/call` 的参数等于拼起来的 JSON。

## 8. 以后能长什么

- **边流边跑**(U22 ① 里推迟的那二十行):准备段本来就是逐条的,`planExecution` 的每一行只看前面的,所以把「整批」换成「来一条准备一条、算一次 blockers」不改结构。
- **`edit` 工具**:继承 `FileTool`,脚印、封顶、权限全自动进。
- **审查扩展(T2)**:挂 `toolCall.before`,一起发、审完才动。
- **只读但慢的工具**(网页抓取、检索):声明 `touches` 为空或具体资源,就能和别的只读并发,这才是脚印调度省出秒级时间的地方。
