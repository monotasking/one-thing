# 用 TLA+ 验新后端的核心流程

状态:10-24 设计验证,不改产品代码。规格按 10-24 用户定的方向写(交接 U55,同日实现于 b785b8ece;发现与待拍点见文末,拍定后记进 handoff):

1. 账本是唯一的事实,按时间顺序一条一条记、有序号;
2. agent 跑着时用户再发的话就是一条普通用户消息,模型每一步请求前读账本,记下「读到第几条」(读点);
3. 模型这一步说做完了、且这条分支上没有读点之后的同来源用户消息,这一轮才收场,有就再走一步;
4. 别的来源的话(别的会话推来的、微信来的)排队,这一轮收场后单独起一轮;
5. 「一轮结束」对外可见的那一刻,这条分支已经空闲:放槽与记 `run/end` 是同一步;
6. 一条会话的每条分支同时最多一轮在跑。

其余规矩以 `request-composition.md`、`project.md`、`spaces.md`、`packages/contract/session.ts` 与 `packages/backend-next/` 现在的代码为准。

## 先说三个词

- **状态**:某一刻所有变量的取值(账本里有哪些记录、每条分支在跑哪一轮……)。TLC 从初始状态出发,把每一步所有可能的下一步都试一遍,直到走遍所有走得到的状态。
- **不变式**:每一个走得到的状态都必须成立的条件(「每条分支最多一轮在跑」)。TLC 找到一个不成立的状态,就打印从开头走到它的一串步骤,叫**反例**。
- **活性**:「最终会发生」的性质(「每条消息最终有一轮回答它」)。要加**公平性假设**:一件事只要一直能做,就不会永远不做(比如模型请求发出去了,最终会回话)。活性的反例是一串步骤加一个永远转下去的圈。

规模都取得很小(2 条分支、3–4 条用户消息、每轮至多 1 次调工具……)。小规模下走遍全部状态,能抓住的是「几步之内就会出错」的那类设计漏洞;这类漏洞在实际里最常见。

## 怎么跑

TLC 在 VS Code 的 TLA+ 插件里,要 Java 17。在这个目录里跑(反例会写进当前目录的 `*_TTrace_*.tla`,加 `-noGenerateSpecTE` 不写):

```bash
cd docs/design/rewrite-2026-10/tla
java -XX:+UseParallelGC -cp ~/.vscode/extensions/tlaplus.vscode-ide-2026.10.211530/tools/tla2tools.jar \
  tlc2.TLC -workers auto -deadlock -noGenerateSpecTE -config SessionTurns_core.cfg SessionTurns
```

`-config` 换成下面表里的任何一份,最后一个参数是模块名(`SessionTurns` / `ProjectThreads` / `WechatChannel`)。`-deadlock` 是不检查「走到一个哪步都做不了的状态」—— 消息发完、轮都收场就是这种状态,它是正常结局。要最短的反例把 `-workers auto` 换成 `-workers 1`(广度优先只在单线程时保证最短)。

## 模块一 `SessionTurns.tla`:一条会话里的轮

**模型了什么**:一条会话、两条分支(`b0` 主分支,`b1` 由重试或开分支开出来)、两种来源(`me` 这条会话自己的用户,`ext` 别的会话或渠道)。动作:发话(空闲就起一轮;同来源并进在跑那一轮;别的来源排队)、模型请求(读账本、记读点)、模型回话(做完 / 要调工具 / 失败)、工具结果、中止、一轮里的自动压缩(第一次读账本挑落点 → 摘要在飞 → 摘要回来落账 → 重读账本发请求)、手动压缩(开始时查一次没轮在跑、写账前再查一次)、重试、开分支、删除(受理 → 中止在跑的、排队的作废 → 都收场后记 `session/deleted`),以及「换工作目录 / 手动压缩被答正在跑」这一类回答。一轮收场后起哪一轮照代码:被中止的,读点之后才到的同来源话不再自动起一轮(等下一句话起的轮一并看到);失败的(含压缩失败、落点过期),为读点之后的同来源话接着起一轮;否则起排队的下一轮。

**抽象掉了什么**:消息内容(只有编号与来源);附件、环境块、系统提示;服务商与编码(每次请求的历史只记成一串账本序号);工具执行是一步(一次回复里的一批工具调用合成一条结果记录);压缩摘要是一步(只记它覆盖了哪些记录);权限卡;`turnSetup` 拒发;后端重启。

**「按账本顺序」的精确含义**:每次请求的历史 = 这条分支在读点为止的账本内容排好序,有压缩时落点之前换成一条摘要。排序用一个键,模型里留了两个开关,正式配置用的是:

- 一步的输出(模型回复与工具结果)排在**它发请求那一刻**(`StepOrder = "atRequest"`),在这一步进行中到达的话排在这一步之后;
- 排队的话(别的来源)排在**回答它的那一轮开始处**(`QueuedOrder = "atRunStart"`),那一轮开始之前谁都看不见它。

照字面「按记录落账的位置」排,TLC 找得出反例,见下面「结果」里的 NaiveStepOrder / NaiveQueuedOrder。

**性质**(不变式,除注明的外):

| 性质 | 一句话保证什么 |
| --- | --- |
| `OneRunPerBranch` | 每条分支同时最多一轮在跑,槽里记的轮就在这条分支上 |
| `NoStaleBusy` | 换工作目录 / 手动压缩被答「正在跑」时,那一轮的 `run/end` 一定还没落账(不会因为一轮已经结束了还被拒) |
| `NoJoinEnded` | 发的话被并进的那一轮,一定还没落 `run/end`(看到 `run/end` 立刻发的话不会被塞进已结束的那一轮) |
| `NoDupRequest` | 同一轮里,模型说「做完了」之后再发的请求一定带着新的用户消息(同一批输入不会请求两次) |
| `NoMissedMessage` | 一轮正常收场时,这条分支上同来源的每条用户消息都真的进过它某一次请求的历史(模型从不漏看一条被算作「读过」的话) |
| `CachePrefix` | 同一条分支上,每次请求的历史都以「上一次请求的历史 + 上一次请求的输出」开头(历史只追加;中间落过压缩的那一次除外) |
| `ToolPairing` | 每次请求的历史里,要调工具的回复后面紧跟着它的工具结果,中间不夹别的消息 |
| `CompactNoLoss` | 有压缩时,被摘要替换掉的每一条内容,都真的在那份摘要请求的转录里(压缩不丢消息) |
| `CompactLanding` | 每次压缩的落点:那一轮已收场、在这条分支链上、在本轮之前、比这条链上一次压的晚;不合法只可能是「落点过期」(`COMPACT_STALE`,这一轮失败或命令被拒),不会是程序错 |
| `ForkFrozen` | 新分支从父分支继承的那一段,开出来之后再也不变(新分支的历史 = 父分支链到分叉点为止,父分支之后的动静进不来) |
| `NoAppendAfterDelete` | `session/deleted` 之后账本不再追加任何记录(中止收尾的 `run/end` 都在它之前) |
| `NoRunAfterDelete` | 删除之后没有在跑或排队的轮 |
| `EveryMessageAnswered`(活性) | 每条用户消息,只要没在中止时被扔下(中止那一刻它还没被读到)、会话没删,最终有一轮读到它并收场 |

几条是构造保证的,不单列为不变式:父分支不受新分支影响(`b0` 的历史只取 `b0` 上的记录);每次请求的历史就是「这条分支在读点为止的账本按键排好序、落点之前换成摘要」(`History` 就是这么定义的,上表检查的是这样排出来的东西有没有毛病);模型说做完时「判读点之后有没有同来源的话」与「收场」是同一步,所以一轮不会在还有读点之后的同来源话时收场(`NoMissedMessage` 检查读点本身记得对不对,活性 `EveryMessageAnswered` 检查最终后果)。正式配置里读账本与写配方是同一步(读点就是读账本那一刻的账本长度);`LateRecipe` 打开时拆成两步。

**配置**:

| 配置 | 内容 |
| --- | --- |
| `SessionTurns_core.cfg` | 正式:发话、并进、排队、逐步请求、工具、失败、中止;一条分支 |
| `SessionTurns_compact.cfg` | 正式:加自动与手动压缩(摘要在飞时有人发话、压缩失败) |
| `SessionTurns_delete.cfg` | 正式:加删除(在跑的被中止、排队的作废、手动压缩在飞时被拒) |
| `SessionTurns_fork.cfg` | 照设计:加重试与开分支,照契约现在的写法(`session.branch` 不查分叉点);两条分支同时跑时状态涨得快,这份不带工具、中止、失败(三样在单分支配置里验过) |
| `SessionTurns_forkguard.cfg` | 同上,加候选修法:开分支时分叉点不许在一轮没收场的回答里 |
| `SessionTurns_forktools.cfg` | 同上(带修法),一种来源、每轮可调一次工具、两条用户消息 |
| `SessionTurns_forkcompact.cfg` | 分支与压缩一起(共同前缀上各压各的、落点过期),带修法 |
| `SessionTurns_live.cfg` | 活性 `EveryMessageAnswered`,带公平性 |
| `SessionTurns_OldEndOrder.cfg` / `_OldEndOrder_busy.cfg` | 校验:旧收场顺序,必须找出反例 |
| `SessionTurns_OldSteerMark.cfg` | 校验:旧插话标记,必须找出反例 |
| `SessionTurns_NaiveStepOrder.cfg` / `_NaiveQueuedOrder.cfg` | 照字面「按落账位置」排历史,看会出什么事 |
| `SessionTurns_LateRecipe.cfg` | 配方晚一步才落账、读点取配方的位置而不是读账本那一刻(今天代码里配方是在 `view` 变换之后才写的),看会出什么事 |

## 模块二 `ProjectThreads.tla`:项目与线程

**模型了什么**:项目会话 `P`、线程 `T1`、一个渠道会话 `C`(比如一个微信联系人)。项目那一轮调 `thread_open`(建线程,来源照抄这一轮的,立刻把指令发进去)、`thread_send`;渠道那一轮调 `project_send` 把话转进项目;线程那一轮调 `thread_done` / `thread_blocked`(记声明,给建线程时的来源推一条状态通知;卡住且开了叫醒设置就往项目发一句话);每一轮收场时来源不是自己就把最终回复作为通知推回来源;通知先在内存里,下一步落进目标账本(目标已删就丢);删除(项目还有没删的线程就拒;在跑的以 aborted 收场、照常推通知;等自己发出去的通知都落了账才记删除)。看板状态从事实推:在跑 > 声明(新消息作废)> 上一轮失败 > 空闲。

**抽象掉了什么**:一轮内部的步骤(模块一验过);每个会话只有一条分支;权限卡(看板的「等人同意」一档);目录压缩;历史工具;后端重启只在 crash 配置里出现,至多一次。

| 性质 | 一句话保证什么 |
| --- | --- |
| `ThreadParentLive` | 线程活着(或在删)时,它的项目一定活着 |
| `NoNoticeToDeleted` | 不会有通知落在已经记了 `session/deleted` 的会话里 |
| `NoticeAtMostOnce` | 还在路上的通知一定还没落进目标账本(同一条通知最多送达一次) |
| `NoticeNeverStartsRun` | 每个会话起过的轮数不超过它收到的用户消息数(通知从不让会话跑一轮) |
| `NoRunInDeleted` | 删除受理后这个会话没有在跑的轮 |
| `BoardSound` | 看板说「在跑」当且仅当真有一轮在跑 |
| `ProjectHearsItsThreads`(活性) | 来源是项目的线程轮收场后,项目最终收到那条回复通知(项目没删时) |
| `ProjectHearsEveryThreadRun`(活性) | 按任务原话:任何线程轮收场,项目都最终收到通知 |

| 配置 | 内容 |
| --- | --- |
| `ProjectThreads.cfg` | 正式 |
| `ProjectThreads_everyrun.cfg` | 检查任务原话那条活性(用户不直接在线程里打字) |
| `ProjectThreads_split.cfg` | 照现在代码的通知投递:先查目标没删,隔着 `await` 再落账 |
| `ProjectThreads_crash.cfg` | 后端可能在 `run/end` 落账之后、通知落账之前重启 |

## 模块三 `WechatChannel.tla`:微信渠道

**模型了什么**:一个联系人发来的消息先进收件账本,处理器一条一条处理:在落点空间(设置 `wechat.space` 指的空间还开着就用它,否则缺省空间)里找他最新建的、没删的会话,没有就新建(建在正在删的空间会被拒、回落缺省空间),再把话发进去。渠道会话里每一轮收场,最终回复先进发件箱(按轮去重、落盘),再发回微信;失败与中止发一句失败说明。桌面上的人可以往渠道会话打字、中止、删会话、点重试;可以换 `wechat.space`、删空间(标在删 → 软删它的会话 → 稍后关掉扩展作用域)。

**抽象掉了什么**:一轮内部的步骤;白名单与限流(只建模过了白名单的);`context_token`(假定总拿得到);发文件;授权卡的数字回复;「新会话」口令;iLink 的发送失败与重试(发件箱最终发得出去)。换空间、删空间、删会话合计至多 2 次(模型上限,保证处理器总能再建一个会话,免得因为会话数用完卡住而报假反例)。

| 性质 | 一句话保证什么 |
| --- | --- |
| `AtMostOneReply` | 每条进来的微信消息最多对应一条发回去的回复 |
| `RoutedToSetting` | 消息只落在设置的那个空间里的会话;只有挑会话那一刻设置的空间不可用时才落缺省空间 |
| `NeverIntoDeleted` | 删掉的会话里没有在跑或排队的轮 |
| `EveryMessageReplied`(活性) | 每条进来的消息,只要它进的那个会话没被删,最终有一条回复发回微信 |

| 配置 | 内容 |
| --- | --- |
| `WechatChannel.cfg` | 正式(微信是自己的来源;挑会话与发进去是一步;不含空文字收场与桌面重试) |
| `WechatChannel_samesource.cfg` | 照代码:微信的话来源就是渠道会话自己,与桌面打字同来源 |
| `WechatChannel_pickrace.cfg` | 照代码:挑会话与发进去之间隔着 `await` |
| `WechatChannel_empty.cfg` | 模型可能以空文字收场(代码此时什么都不发) |
| `WechatChannel_retry.cfg` | 桌面上对渠道会话里的消息点重试 |

## 可达性探针

三个模块末尾的 `Probe*` 不是性质,是反着写的「这种情形永远不会出现」。每条都应当被 TLC 打破,证明对应的情形在模型里真的走得到,上面的性质不是因为走不到才「过了」(例如:模型说做完后因为新消息再走一步、排队的轮真的起来并收场、摘要在飞时有人发话、落点过期、两条分支同时在跑、删除时中止了在跑的轮;线程的回复真的落进项目、叫醒主 agent 真的起了一轮;微信消息真的排过队、真的回落过缺省空间)。跑法:把某份正式配置的 `INVARIANTS` 换成一条探针,TLC 应当报那条被打破。

## 结果

10-24 在 12 核的开发机上跑(`-workers auto`;要最短反例的那几份用 `-workers 1`)。

| 配置 | 期望 | 结果 | 不同状态数 | 搜索深度 | 耗时 |
| --- | --- | --- | --- | --- | --- |
| `SessionTurns_core.cfg` | 全部通过 | 全部通过 | 5,198,825 | 25 | 170 秒 |
| `SessionTurns_compact.cfg` | 全部通过 | 全部通过 | 2,986,765 | 24 | 124 秒 |
| `SessionTurns_delete.cfg` | 全部通过 | 全部通过 | 1,225,767 | 23 | 45 秒 |
| `SessionTurns_live.cfg` | 通过 | 全部通过 | 1,415,997 | 23 | 206 秒 |
| `SessionTurns_fork.cfg` | 照契约现在的写法 | 反例:`ForkFrozen` | 852 | 6 | 0 秒 |
| `SessionTurns_forkguard.cfg` | 全部通过 | 全部通过 | 205,518 | 13 | 7 秒 |
| `SessionTurns_forktools.cfg` | 全部通过 | 全部通过 | 188,878 | 19 | 7 秒 |
| `SessionTurns_forkcompact.cfg` | 全部通过 | 全部通过 | 418,234 | 19 | 15 秒 |
| `SessionTurns_OldEndOrder.cfg` | 必须有反例 | 反例:`NoJoinEnded` | 50 | 5 | 1 秒 |
| `SessionTurns_OldEndOrder_busy.cfg` | 必须有反例 | 反例:`NoStaleBusy` | 53 | 5 | 0 秒 |
| `SessionTurns_OldSteerMark.cfg` | 必须有反例 | 反例:`NoDupRequest` | 2,529 | 11 | 1 秒 |
| `SessionTurns_NaiveStepOrder.cfg` | 看后果 | 反例:`CachePrefix` | 113 | 6 | 0 秒 |
| `SessionTurns_NaiveQueuedOrder.cfg` | 看后果 | 反例:`CachePrefix` | 103 | 6 | 1 秒 |
| `SessionTurns_LateRecipe.cfg` | 看后果 | 反例:`NoMissedMessage` | 88 | 6 | 0 秒 |
| `ProjectThreads.cfg` | 全部通过 | 全部通过 | 984,795 | 24 | 151 秒 |
| `ProjectThreads_everyrun.cfg` | 看后果 | 反例:`ProjectHearsEveryThreadRun` | 686,565 | 24 | 62 秒 |
| `ProjectThreads_split.cfg` | 看后果 | 反例:`NoNoticeToDeleted` | 19,852 | 8 | 4 秒 |
| `ProjectThreads_crash.cfg` | 看后果 | 反例:`ProjectHearsItsThreads` | 57,127 | 11 | 4 秒 |
| `WechatChannel.cfg` | 全部通过 | 全部通过 | 763,869 | 19 | 61 秒 |
| `WechatChannel_samesource.cfg` | 全部通过 | 全部通过 | 767,968 | 19 | 66 秒 |
| `WechatChannel_pickrace.cfg` | 看后果 | 反例:`EveryMessageReplied` | 19,473 | 12 | 3 秒 |
| `WechatChannel_empty.cfg` | 看后果 | 反例:`EveryMessageReplied` | 20,088 | 11 | 3 秒 |
| `WechatChannel_retry.cfg` | 看后果 | 反例:`AtMostOneReply` | 52 | 5 | 0 秒 |

规模(完整的在各 `.cfg` 的 `CONSTANTS` 一段):core 两种来源、4 条用户消息、每轮至多 1 次调工具、带中止与失败;compact 3 条消息、至多 2 条压缩记录;delete 3 条消息、带手动压缩;live 3 条消息、带自动压缩、中止、失败、删除;fork / forkguard 两条分支、3 条消息、不调工具、不中止不失败;forktools 一种来源、2 条消息、每轮 1 次工具;forkcompact 一种来源、3 条消息、自动与手动压缩;ProjectThreads 一个项目、一个线程、一个渠道会话、4 条消息;WechatChannel 3 条微信消息、1 条桌面消息、至多 3 个渠道会话、两个空间。

可达性探针 24 条全部被打破(都走得到):core 的「做完后因新消息再走一步」「排队的轮起来并收场」「调过工具」「中止时扔下没读到的话」;compact 的「自动压缩落账」「摘要在飞时有人发话」「手动压缩落账」;delete 的「删除时中止了在跑的轮」;forkguard 的「重试那一轮收场」「两条分支同时在跑」;forkcompact 的「落点过期」「在分支上压缩」「手动压缩落点过期」;ProjectThreads 的六条;WechatChannel 的五条。

## 发现(给设计拍板用)

TLC 找出来的、规格与设计对照时发现的,按「要不要改设计」排:

1. **「按账本顺序」要说清一步的输出排在哪。** 照字面按记录落账的位置排,插话恰好在一步请求在飞时到达,下一次请求里插话会排在模型上一步回复之前(模型看起来像看了插话才答的,缓存从那里全丢);插话落在「要调工具的回复」与「工具结果」之间时,历史里工具调用与结果中间夹了一条用户消息,服务商会拒(NaiveStepOrder)。按「一步的输出排在它发请求那一刻」排,全部性质通过。读点已经记在请求那条记录上,所以这不需要推断,也不再需要 `steeredInto`。
2. **排队的话在历史里排在回答它的那一轮开头。** 照到达位置排,它会落在上一轮回复之前,而上一轮根本没看到它(NaiveQueuedOrder)。
3. **读点要在读账本那一刻记成一个数,不能拿配方记录的位置代替。** 今天配方是在 `view` 变换、附件解析之后才落账的;如果拿配方的位置当读点,读账本之后、写配方之前到的话会被算成「读过」,模型没看到它,这一轮却照常收场,这句话就再也没人答(LateRecipe)。backlog B33 提的 `request/recipe.historySeq` 正是这个数。
4. **`session.branch` 要和重试用同一条检查。** 契约只要求分叉点存在、没删;从一轮还没收场的回答里开分支(比如从刚插的那句话开),新分支继承的那一段会在开出来之后继续变(Fork)。加上「分叉点在一轮没收场的回答里就答 `SESSION_RUNNING`」,分支的全部性质通过(forkguard / forktools / forkcompact)。
5. **线程的通知推给来源链的根,不是项目。** 项目那一轮的来源是微信联系人时,它开的线程跑完,回复与状态通知都推给那位联系人,项目一条都收不到(ProjectThreads_everyrun)。来源是项目自己时,项目一定收得到(正式配置通过)。
6. **通知只在内存里。** `run/end` 落账之后、通知落账之前后端重启,这条通知就没了,重启也不补(ProjectThreads_crash);微信的发件箱是先落盘再发的,通知没有。
7. **通知投递先查后写,中间隔着 `await`。** 目标会话在中间删完,通知会落在 `session/deleted` 之后(ProjectThreads_split)。
8. **微信:挑会话与发进去之间会话被删,这条消息只记一行日志。** 收件账本的处理点照样前进,对方收不到任何回复(WechatChannel_pickrace)。
9. **微信:模型以空文字收场时什么都不发**(WechatChannel_empty);**桌面上对渠道会话里的消息点重试,第二条回复也发回微信**(WechatChannel_retry)。
10. 微信的话算哪个来源两种都对:按方向(自己的来源,排在桌面那一轮后面)与按代码(就是渠道会话自己,并进桌面那一轮),微信的三条性质都通过。

旧顺序两份都找出了已知 bug(OldEndOrder / OldEndOrder_busy / OldSteerMark),说明规格够细。
