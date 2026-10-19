# 阶段(stage):扩展能碰一轮对话的全部位置

代码里零注释(U19),所以七个阶段相位的含义、谁发、能改什么、预算与出错处置写在这里。类型与表的正本是
`packages/contract/stages.ts`(`StageData`、`STAGES`、`MUTABLE_FIELDS`),本文与它不一致以它为准、改它就改这里。
这一页取代 v3 §3.3(交接 §6 勘误表)。

## 一句话

一个会话有一份**环境**(会话级,输入变了才重算),一轮对话从环境取快照后固定走 `setup → view → request → part → toolCall → settle`。
每个相位是一只有类型的数据对象,`readonly` 的字段扩展看得见改不了,没有 `readonly` 的是它能改的全部;扩展对它只有两种挂法:
`transform`(纯函数,返回只含可改字段的 `Patch`)与 `observe`(只读、不阻塞)。阶段由**原语**发,不由循环发(U6),所以换执行体不影响挂在阶段上的功能。

## 七个相位

| 相位 | 由谁发(文件) | 跑几次 | 可改字段 | 改不了 | 预算 / 出错 |
| --- | --- | --- | --- | --- | --- |
| `environment` | `session/session-environment.ts` 的重算 | 输入变一次算一次 | `providerId` `modelId` `thinking`(四档或空,空 = 跟模型缺省;模型自己在 `ModelInfo.thinking` 声明有哪几档,要的档没有就夹到最近的)`executor` `systemPrompt` `tools` `noTools`(标量;`tools` 是本会话给模型的工具 id 表,缺省 = 登记着的全部;`noTools` 写 true 时这一会话最终工具面为空,连按需加载的工具与 `tools_load` 也不给,渠道会话用它,10-19 U37);`flags`(记录,按键);`promptSystem` `promptTurn`(只追加) | 会话 id、种类、工作目录、`channel`(渠道会话的 `{ id, peer }`,普通会话 null)、`ext` 节点、输入指纹 | 50ms,**同步纯函数**,返回 Promise 不算,超预算不算;出错保持上一只的值 |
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
- **记录字段**(`flags`、`replace`、`annotations`):按键合并,同一个键两只扩展写就抛。
- **只追加字段**(`promptSystem`、`promptTurn`、`promptEphemeral`、`hide`):补丁里给数组,宿主拼接;空数组不算改。
- **出错处置三种**:`keep` 保持上一只的值继续(environment、turnSetup、request.before、part.end、toolCall.after);`veto` 出错即否决(toolCall.before);`fail` 出错即这一轮失败(view)。变换拿到的 `ctx.signal` 接着这一轮的中止,用户一停,正在跑的变换也停。
- 补丁里出现类型上没开放的字段:这只扩展的补丁整只作废、记日志,不抛(防 `as any`)。
- 改了字段的扩展记一条 `run/stage-changed { stage, by, fields }`(环境没有 runId,改用环境指纹进 `run/start` 与 `request/recipe`)。

## 环境的输入与优先级(`session/session-environment.ts`)

输入 = 账本折出的元数据(会话种类、工作目录、用户选的服务商与模型)+ `ext` 节点 + 设置缺省 + 已激活扩展的修订号。任一输入变化
→ 重算 → 结果不同就通知(信号 `session.environment-changed`,S0-4 接上 SignalBus)。优先级:**账本里的事实 > 扩展的变换 > 设置缺省**
—— 用户在界面选了模型,扩展改不掉它(宿主在变换之后把账本事实再盖回去)。界面显示的环境与下一次 `TurnSetup` 读的是同一个对象,所以没有「预报」这一类(U15)。

## 不是阶段的东西

进程与会话的生命周期(后端就绪、会话建删、设置变更、权限问答)是账本记录或信号,扩展经 `api.ledger.observe`(S0-5)看到;
跨 Run 的编排是 Job(U17);外部事件是事件源与收件账本(§12)。
