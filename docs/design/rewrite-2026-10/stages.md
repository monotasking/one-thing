# 阶段(stage):扩展能碰一轮对话的全部位置

代码里零注释(U19),所以七个阶段相位的含义、谁发、能改什么、预算与出错处置写在这里。类型与表的正本是
`packages/contract/stages.ts`(`StageData`、`STAGES`、`MUTABLE_FIELDS`),本文与它不一致以它为准、改它就改这里。
这一页取代 v3 §3.3(交接 §6 勘误表)。

## 一句话

一个会话是一个**进程**,身上有身份、设置、打开表、内存四部分(会话级,输入变了才重算,见 `task-model.md` §2);一轮对话从它取快照后固定走 `setup → view → request → part → toolCall → settle`。
每个相位是一只有类型的数据对象,`readonly` 的字段扩展看得见改不了,没有 `readonly` 的是它能改的全部;扩展对它只有两种挂法:
`transform`(纯函数,返回只含可改字段的 `Patch`)与 `observe`(只读、不阻塞)。阶段由**原语**发,不由循环发(U6),所以换执行体不影响挂在阶段上的功能。

## 八个相位

| 相位 | 由谁发(文件) | 跑几次 | 可改字段 | 改不了 | 预算 / 出错 |
| --- | --- | --- | --- | --- | --- |
| `settings` | `session/session-task.ts` 的重算,先跑 | 输入变一次算一次 | `executor` `systemPrompt`(标量);`flags`(记录,按键);`presets`(记录,按格子的 `key`):扩展给某一格设置的值,写成 `{ value, from, insteadOfOwn? }`,`from` 是来源(界面写「来自 agent X」用的就是它),`insteadOfOwn` 说明会话自己填的为什么用不了;`requiredTools`(只追加):怎么挑工具都去不掉的几只 | 身份(会话 id、父会话、空间、种类、序号、渠道)、`own`(会话自己填的各格)、`model`(会话自己填的模型,没填是缺省那个)、`ext` 节点、输入指纹 | 50ms,**同步纯函数**,返回 Promise 不算,超预算不算;出错保持上一只的值 |
| `memory` | 同上,在 `settings` 定下来之后跑 | 同上 | `system` `turn`(只追加):模型看得到的系统提示段与环境块 | 身份、定好的设置、`pickedTools`(设置里挑的工具,还没并进按需加载的)、打开表、`ext` 节点 | 同上 |
| `turnSetup` | `session/session-run.ts` 的 `setupTurn()`,`Session.send()` 调它、跑完才返回(拒发当场抛) | 一轮一次 | `override`(本轮覆盖:providerId / modelId / systemPrompt,给 Job 的 `run` 节点按节点改模型用)`askPolicy` `reject`(标量);`promptEphemeral`(只追加,进请求不落账) | 用户消息原文、分支、环境快照 | 2s;出错保持 |
| `view` | `session/session-model-view.ts` 的 `history()` | 每次请求前一次 | `hide`(只追加)`replace`(记录,按消息 id)`compact`(标量) | 插入、改 role、改顺序 | 无固定预算,只认这一轮的中止(压缩闸要调模型,大转录就是要等);**出错 = 这一轮失败**(改模型所见的变换做不成就不能发,10-17 request-composition.md §4.5) |
| `request.before` | `provider-call/provider-call-stream.ts` 的 `stream()` | 每次调模型 | `params` | system、messages、tools | 50ms;出错保持 |
| `request.after` | 同上 | 每次调模型之后 | 无(只 observe) | — | 5s |
| `part.chunk` | 同上(信号,不落账) | 每个流式块 | 无(只 observe) | — | 5s |
| `part.end` | 同上 | 每个块结束 | `content` `annotations`(记录,按键) | `raw`、`kind` | 2s;出错保持 |
| `toolCall.before` | `toolkit/toolkit-runner.ts` 的 `run()` | 每次工具调用 | `veto`(只能否决) | `args` | 30s;**出错或超时 = 否决**,否决走独立分支永不丢 |
| `toolCall.after` | 同上 | 每次工具调用之后 | `result` `ok` | `args`、`decision`、`effects` | 2s;出错保持 |
| `settle` | `session/session-run.ts` 的 `Run.end()`(`drive()` 的 try/finally 里,一定发) | 一轮一次 | 无(只 observe;续推原语已删,U17) | — | 5s |

辅助请求(`models.complete`,标题、翻译、审查)只发 `request.after` 带 `purpose`,不跑 `request.before` 变换。

## 合并规则(`extension/extension-merge.ts`)

- 顺序由清单 `stages.<相位>.before / after` 声明,宿主在 `load` 时拓扑排序,成环 = 装载失败;没声明的按名册序排在声明者之后。
- **标量字段**:一次分发里只许一只扩展写;第二只再写,整次分发抛 `ExtensionConflictError`(整轮失败并记日志)。同一只扩展再写不算冲突。
- **记录字段**(`flags`、`presets`、`replace`、`annotations`):按键合并,同一个键两只扩展写就抛。
- **只追加字段**(`requiredTools`、`system`、`turn`、`promptEphemeral`、`hide`):补丁里给数组,宿主拼接;空数组不算改。
- **出错处置三种**:`keep` 保持上一只的值继续(settings、memory、turnSetup、request.before、part.end、toolCall.after);`veto` 出错即否决(toolCall.before);`fail` 出错即这一轮失败(view)。变换拿到的 `ctx.signal` 接着这一轮的中止,用户一停,正在跑的变换也停。
- 补丁里出现类型上没开放的字段:这只扩展的补丁整只作废、记日志,不抛(防 `as any`)。
- 改了字段的扩展记一条 `run/stage-changed { stage, by, fields }`(`settings`、`memory` 没有 runId,改用输入指纹进 `run/start` 与 `request/recipe`)。

## 计时(`extension/extension-timings.ts`)

宿主调扩展只有三处:异步变换、`settings` 与 `memory` 的同步变换、observe 的排队通道。每处在调用前后各读一次 `clock.monotonic()`
(系统时钟是 `performance.now()`,带小数,量得出零点几毫秒;手动时钟与 `now()` 一起走,测试里拨多少就量出多少),按「扩展 × 面」
在内存里累计:次数、总耗时、最长一次、最近一次、超预算次数;observe 另记从交出数据到真正开跑,在这只扩展的队里等了多久。
查询 `extensions.timings` 按总耗时从大到小交出这张表(CLI 是 `onething-next extensions timings`),后端重启清零。
这两个相位的 50ms 预算也改用这个读数判,不再用只到毫秒的 `now()`。

- **不每次调用写一行日志**:`part.chunk` 一挂上观察者就是每个流式块一次,一条回复几百行,而日志器不按级别过滤;要回答
  「谁慢」本来也得汇总。所以只有单次耗时达到这一面预算的一半(`view` 不限时,按 1 秒)且没超预算的,才记一条 info
  `extension slow`(扩展、面、耗时、预算、排队、会话、runId)。超预算的已经有 warn,不重复记。
- **超预算记的是宿主等了多久**:到点宿主就不等了,扩展的代码若不理 `ctx.signal` 会在后台跑完,真实跑了多久不知道;
  这几次的耗时约等于预算,看 `overBudget` 的次数判断它是不是常超。
- **熔断中被跳过的调用不计**:它没跑。
- **怎么读**:transform 阻塞这一轮,耗时直接加在用户等待上,先看它;observe 不阻塞,耗时本身不碍事,看排队等待会不会越积越长
  (同一只扩展的 observe 跨阶段、跨会话共用一条队)。
- **不进会话账本**:耗时是诊断数据,换一台机器就变,账本只记会话里发生的事。

## 会话进程的输入与优先级(`session/session-task.ts`)

输入 = 账本折出的元数据(会话种类、会话自己填的各格 `meta.settings`)+ `ext` 节点 + 设置缺省 + 已激活扩展的修订号。任一输入变化
→ 重算 → 结果不同就通知(信号 `task.changed`,只带会话 id,听的人自己用 `task.describe` 取新的)。每一格的优先级:**会话自己填的 > 项目的(权限、工作目录) > 扩展的 `presets` > 缺省**
—— 会话选了模型,扩展改不掉它;只有带 `insteadOfOwn` 的预设才顶替会话自己填的,原因写进那一格的说明。每格的值与来源由 `task.describe` 的 `settingRows` 答(`task-model.md` §2.4)。界面显示的(`task.describe`)与下一次 `TurnSetup` 读的是同一个对象,所以没有「预报」这一类(U15)。

## 不是阶段的东西

进程与会话的生命周期(后端就绪、会话建删、设置变更、权限问答)是账本记录或信号,扩展经 `api.ledger.observe`(S0-5)看到;
跨 Run 的编排是 Job(U17);外部事件是事件源与收件账本(§12)。
