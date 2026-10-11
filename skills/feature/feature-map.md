# 新后端功能地图

生成物,别手改:`bun run next:feature-map` 重生成,`bun run next:gate` 里的 `feature-map --check` 过期就红。
每个功能一行:是什么(核心功能读 `feature-descriptions.json`,扩展读清单)、入口交出哪些名字、哪些不变量有测试守着。
改落点先查这张表,再看 `SKILL.md` 的「挂在哪」。

## 核心功能(`packages/backend-next/<功能>/<功能>.ts`)

| 功能 | 是什么 | 入口交出 | 不变量(测试名) |
| --- | --- | --- | --- |
| `clock` | 时钟接口:now 与 setTimeout;systemClock 用真时间,createManualClock 给测试手动推进。装配注入,预算与定时都读它。 | `Clock` `ManualClock` `createManualClock` `systemClock` | 到点才跑,按到点顺序跑,取消了就不跑 |
| `extension` | 扩展宿主:装载清单(id 校验、依赖与阶段先后拓扑排序)、按序激活、transform / transformSync / observe 分发(预算、出错保持、toolCall.before 失败即否决、同字段双写抛)、exports 与 onDispose。只 builtin 档。 | `BudgetExceededError` `ExtensionApi` `ExtensionApiError` `ExtensionCollections` `ExtensionConflictError` `ExtensionDefinition` `ExtensionExports` `ExtensionHost` `ExtensionHostOptions` `ExtensionLoadError` `ExtensionOrderError` `ExtensionPatchError` `ExtensionStagesApi` `ExtensionStatus` `ModelInfo` `ObserveFn` `OpenAIChatProvider` `OpenAIChatProviderOptions` `Provider` `ProviderCapabilities` `ProviderCollection` `ProviderHttpError` `ProviderSink` `ProviderStreamRequest` `ProviderStreamResult` `ProviderToolCall` `StageContext` `TransformFn` `defineExtension` | id 不合法、重复、声明了不存在的阶段都在 load 时抛;按依赖先后激活;exports 经 api.extensions.use 拿到;deactivate 逆序跑 onDispose 并撤销登记;observe-only 的阶段不许 transform,登记时就抛;按阶段顺序合并补丁;追加拼接;改了什么记进 recordStageChange;两只扩展写同一个标量:整次分发抛 ExtensionConflictError;一只扩展抛错或超时:保持上一只的值,别的扩展照常;toolCall.before 的扩展超时或抛错 = 否决,否决不会被丢掉;补丁里有类型上没开放的字段:这只扩展的补丁整只作废,不抛;同步变换生效;返回 Promise 的不算;超预算的不算;不阻塞调用方;每只扩展自己的队列保序;一只抛错不影响别的;追加字段拼接、标量字段覆盖一次、记录字段按键合并;同一标量被第二只扩展再写就抛;同一只扩展再写不算冲突;记录字段同一个键被两只扩展写就抛;类型上没开放的字段、追加字段不给数组,都算补丁非法;undefined 的字段当没写;空数组不算改;被依赖的先激活;缺依赖与成环都抛;按清单的 before / after 排,没声明的按名册序殿后;先后声明成环就抛;指向没装载的扩展就忽略 |
| `logging` | 日志接口与两只实现(noop、stderr JSON 行);谁构造由装配定,import 不做事。 | `LogFields` `Logger` `createStderrLogger` `noopLogger` |  |
| `permission` | 权限桌:按效果判要不要问人(fs_read 免问),问就落账、等用户或到点按拒绝处理,respond 答卡;待答询问的唯一来源。 | `PermissionAnsweredBy` `PermissionDesk` `PermissionDeskOptions` `PermissionOutcome` `PermissionRecorder` `PermissionRequest` | 只读效果直接放行不落账;要问的落账、等用户、答完落账;等待有限且没人答:到点按拒绝处理 |
| `provider` | 服务商协议类(核心原语):Provider 基类(模型元数据三格:上下文窗口、输出上限、单价)与 OpenAIChatProvider(chat/completions 流式、SSE 解析、工具调用拼装、用量);具体哪几家来自扩展集合。 | `ModelInfo` `OpenAIChatProvider` `OpenAIChatProviderOptions` `Provider` `ProviderCapabilities` `ProviderHttpError` `ProviderSink` `ProviderStreamRequest` `ProviderStreamResult` `ProviderToolCall` `ToolCallAssembler` `sseDataLines` | 思考块与文本块分开成两个 part;工具调用的参数跨多个 delta 拼起来;用量从最后一帧读;非 2xx 抛 ProviderHttpError,带状态码 |
| `provider-call` | 用服务商干活:ProviderRegistry(扩展登记的集合)与 ModelCalls —— stream 发 request.before / part.chunk(信号)/ part.end / request.after 四个相位并记账,中止时把半截块写成 truncated;complete 是辅助请求,只发 request.after 带 purpose。 | `CompleteInput` `ModelCalls` `ModelCallsOptions` `ModelStreamInput` `ModelStreamOutcome` `ModelStreamRecorder` `PART_CHUNK_SIGNAL` `PartChunkSignal` `ProviderRegistry` `UnknownProviderError` |  |
| `session` | 一个会话一本账与围着它的一切:会话账本壳、派生索引、会话环境、命令面(send / abort / steer / respondPermission;send 在返回前跑完 TurnSetup,忙时并入当前轮)、Run(drive 的 try/finally 保证 settle 与 run/end)、默认执行体 local(每次请求前都过 View)、ModelView(分支、压缩切片、hide / replace、按请求分组成协议消息、上下文更新尾块)、执行体表(封顶 2)。 | `CreateSessionInput` `ENVIRONMENT_CHANGED_SIGNAL` `EXECUTOR_LIMIT` `EnvironmentInputs` `ExecutorRegistry` `ExecutorUse` `LOCAL_LOOP_REQUEST_LIMIT` `ModelView` `Run` `RunExecutor` `RunHandle` `RunRejectedError` `RunResult` `SendInput` `SendResult` `Session` `SessionAppended` `SessionDeps` `SessionEnvironmentState` `SessionEnvironmentStateOptions` `SessionIndex` `SessionIndexRow` `SessionLedger` `SessionLedgerOptions` `SessionRecorder` `Sessions` `SetupTurnInput` `Steering` `TurnSetupResult` `hashInputs` `localExecutor` `messagesOnBranch` `setupTurn` | 输入没变不重算;变了才重算并通知;缺省来自设置;扩展能改模型;账本里用户选的模型永远赢;同样的输入换顺序给,hash 相同;追加 → 关闭 → 重开 → 重折,与关闭前相等;超过 64KB 的正文进 blob,记录里只留引用,引用能读回原文;每条追加后更新一行;删掉索引后 reconcile 重建一致;append 之后、写索引之前被杀:重启 reconcile 只重扫对不上的那一本;两次模型请求 + 一次自动放行的工具:账本、折账、环境指纹、第二次请求带工具结果;要授权的工具:权限卡落账、用户放行后文件写出;拒绝则结果不 ok;流中中止:块结束成 truncated、收场是 run/end aborted、账本里没有不带 end 的块;发送时会话正忙:消息落账、并入当前轮(steer),模型下一次请求看到它;重启:同一个会话接着聊,回显带上历史;① TurnSetup 在 send() 里跑完:扩展拒发,send 当场抛,账本只有 run/start + run/rejected,没有请求;② 执行体抛错:仍然发 settle、写 run/end failed;③ 审查扩展超时 = 否决:工具没跑,结果不 ok;④ 辅助请求只发 request.after 带 purpose,不过 request.before 变换 |
| `signal` | 信号总线:瞬时通知的发布订阅(流式块、环境变化),不带序号、不回放;S0-4 接到 SSE 上。 | `SignalBus` `SignalListener` | 按名字投递;退订后不再收;onAny 收全部 |
| `storage` | store 根目录与它下面每个文件的唯一入口:布局表、原子写、通用账本 Ledger<R>(三本账共用)、blob 库;Storage 按根构造一步步传下去,没有全局 getter。 | `AppendOptions` `BlobStore` `LayoutPath` `LayoutRow` `Ledger` `LedgerCorruptError` `LedgerForeignWriteError` `LedgerOpenedRecord` `LedgerRecordShape` `STORE_LAYOUT` `Sealed` `Storage` `StorageOptions` `StoreKind` `parseLedgerText` | 写整份、覆盖整份、不留临时文件、建缺的目录;内容寻址:同一内容只存一份,读回逐字节相等;新建:第一条是 ledger/opened,seq 从 1 起连续,长度等于文件长度;重开:lastSeq 与长度照旧,继续追加 seq 连续;尾行不完整:重开时截掉、记一条日志,下一条 seq 仍连续;外来写者:别的进程写过之后追加抛 LedgerForeignWriteError;第一条不是 ledger/opened 算损坏;追加串行:并发 append 的 seq 不重不漏;parseLedgerText:只认完整的行,goodLength 落在最后一条完整记录之后 |
| `toolkit` | 工具系统:Tool 接口(效果声明、validate、apply)、三个核心工具 read / write / bash(只在工作目录里)、Toolkit 管线 toolCall.before(可否决)→ validate → 按效果授权 → apply → toolCall.after,每步记账。 | `CORE_TOOLS` `Tool` `ToolArgsError` `ToolCallInput` `ToolContext` `ToolRunContext` `ToolRunOutcome` `Toolkit` `ToolkitOptions` `ToolkitRecorder` `bashTool` `readTool` `requireString` `toolSpec` `writeTool` | read / write 只在工作目录里;出界的路径拒绝;参数不对抛 ToolArgsError;bash 在工作目录里跑,带退出码;中止信号杀掉子进程 |

## 扩展(`packages/backend-next/extensions/<id>/<id>-extension.ts`)

| id | 名字 | 是什么 |
| --- | --- | --- |
| `deepseek` | DeepSeek | DeepSeek 服务商:OpenAI Chat 协议,deepseek-chat 与 deepseek-reasoner 两个模型,思考块走 reasoning_content,缓存命中的输入按 prompt_cache_hit_tokens 记。钥匙读环境变量 ONETHING_NEXT_DEEPSEEK_KEY(凭证池在 S3-1)。 |
| `fake-provider` | 假服务商 | 测试与门用的服务商:按脚本吐块与工具调用,没脚本时回显最后一句;能挂起等中止、能按指令抛错。 |

## 契约(`packages/contract/<文件>.ts`)

| 文件 | 是什么 | 交出 |
| --- | --- | --- |
| `extension-manifest` | 扩展清单的形状:id、名字、版本、一句话说明、依赖、各阶段的先后声明、要求的宿主能力。 | `EXTENSION_ID_PATTERN` `ExtensionManifest` `StageOrder` |
| `session-fold` | 折账:唯一的归约器 fold(state, record),全量 = reduce、增量 = 调一次;折出 meta / branches / messages / permissions / compacted / ext;不负责模型看到的历史(ModelView)。 | `AssistantStatus` `ExtFold` `FoldOptions` `FoldedAssistantMessage` `FoldedBranch` `FoldedMessage` `FoldedMeta` `FoldedPart` `FoldedPermission` `FoldedSession` `FoldedUserMessage` `emptyFold` `fold` `foldAll` `foldMeta` |
| `session-records` | 会话账本的 24 种核心记录类型 + ext/<id>/*;每条自足、只加不改;一轮只有一条收场记录 run/end;流式块不落账。 | `BranchCreated` `ContextTurnUpdate` `ExtRecord` `LedgerOpened` `MessageDeleted` `MessageUser` `PartEnd` `PartKind` `PermissionAnswered` `PermissionAsked` `PermissionDecision` `ROOT_BRANCH_ID` `RequestError` `RequestRecipe` `RequestResponse` `RunEnd` `RunOutcome` `RunRejected` `RunStageChanged` `RunStart` `SESSION_LEDGER_VERSION` `SESSION_RECORD_TYPES` `SealedSessionRecord` `SessionArchived` `SessionCompacted` `SessionCreated` `SessionDeleted` `SessionKind` `SessionModelChanged` `SessionRecord` `SessionRenamed` `SessionWorkdirChanged` `ToolCallCall` `ToolCallResult` `ToolResult` `Usage` `extIdOf` |
| `shapes` | 线上统一形状:Ref(大内容引用)、Inline(64KB 以上只放引用)。Card / Detail / Page 在 S0-4。 | `INLINE_LIMIT_BYTES` `Inline` `Ref` `inlineText` `isRef` |
| `stages` | 七个阶段相位的数据类型(environment / setup / view / request / part / toolCall / settle)、Patch 类型、STAGES 表(预算、出错处置、同步与否)与 MUTABLE_FIELDS 运行期对照。说明在 docs/design/rewrite-2026-10/stages.md。 | `APPENDABLE_FIELDS` `Appendable` `AskPolicy` `MUTABLE_FIELDS` `ModelContentPart` `ModelMessage` `MutableKeys` `PartChunk` `PartEnd` `PartKind` `Patch` `RECORD_FIELDS` `RequestAfter` `RequestBefore` `RequestParams` `STAGES` `STAGE_NAMES` `SessionEnvironment` `Settle` `Stage` `StageData` `StageMode` `StageOnFail` `StageSpec` `SystemPromptMode` `SystemSegment` `ThinkingLevel` `ToolCallAfter` `ToolCallBefore` `ToolResultData` `ToolSpec` `TransformStage` `TurnBlock` `TurnOverride` `TurnSetup` `View` `appendable` |

会话账本记录类型:`ledger/opened` `session/created` `session/renamed` `session/archived` `session/deleted` `session/workdir-changed` `session/model-changed` `session/compacted` `branch/created` `message/user` `message/deleted` `run/start` `run/rejected` `run/end` `run/stage-changed` `request/recipe` `request/response` `request/error` `part/end` `toolCall/call` `toolCall/result` `permission/asked` `permission/answered` `context/turn-update`

契约测试守着的不变量:每种核心记录类型至少出现在一份夹具里;增量折一条 = 全量折到那一条:同一个函数,顺手证一下;未知类型跳过只更新 lastSeq;ext 记录没登记折法就原样堆成数组;不改输入:冻结的旧状态折一条不抛,旧状态原样;只 observe 的阶段没有可改字段,transform 在类型上就挂不上;STAGES 表、MUTABLE_FIELDS 表与阶段名一一对应;observe-only 的阶段可改字段为空;TurnSetup 的本轮覆盖三格与 askPolicy、reject、promptEphemeral 是它全部的可改字段

## 怎么验证

门(`bun run next:gate`,说明在 `docs/design/rewrite-2026-10/gates.md`):`core-gate` `stage-gate` `name-gate` `entry-gate` `extension-gate` `old-import-gate` `assembly-gate` + `feature-map --check`。
冒烟与演练:`bun run next:ledger-smoke`、`bun run next:drill`。类型与单测:`bun run typecheck:next`、`bun run test:next`。
CLI 命令一列等 S0-4 有了契约生成的子命令再长出来。
