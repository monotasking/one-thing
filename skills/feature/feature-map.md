# 新后端功能地图

生成物,别手改:`bun run next:feature-map` 重生成,`bun run next:gate` 里的 `feature-map --check` 过期就红。
每个功能一行:是什么(核心功能读 `feature-descriptions.json`,扩展读清单)、入口交出哪些名字、哪些不变量有测试守着。
改落点先查这张表,再看 `SKILL.md` 的「挂在哪」。

## 核心功能(`packages/backend-next/<功能>/<功能>.ts`)

| 功能 | 是什么 | 入口交出 | 不变量(测试名) |
| --- | --- | --- | --- |
| `logging` | 日志接口与两只实现(noop、stderr JSON 行);谁构造由装配定,import 不做事。 | `LogFields` `Logger` `createStderrLogger` `noopLogger` |  |
| `session` | 一个会话一本账:会话账本壳(大字段进 blob、按记录类型定缺省 fsync、追加后通知索引)与会话列表的派生索引。命令面、Run、ModelView、会话环境在 S0-2 / S0-3。 | `SessionAppended` `SessionIndex` `SessionIndexRow` `SessionLedger` `SessionLedgerOptions` | 追加 → 关闭 → 重开 → 重折,与关闭前相等;超过 64KB 的正文进 blob,记录里只留引用,引用能读回原文;每条追加后更新一行;删掉索引后 reconcile 重建一致;append 之后、写索引之前被杀:重启 reconcile 只重扫对不上的那一本 |
| `storage` | store 根目录与它下面每个文件的唯一入口:布局表、原子写、通用账本 Ledger<R>(三本账共用)、blob 库;Storage 按根构造一步步传下去,没有全局 getter。 | `AppendOptions` `BlobStore` `LayoutPath` `LayoutRow` `Ledger` `LedgerCorruptError` `LedgerForeignWriteError` `LedgerOpenedRecord` `LedgerRecordShape` `STORE_LAYOUT` `Sealed` `Storage` `StorageOptions` `StoreKind` `parseLedgerText` | 写整份、覆盖整份、不留临时文件、建缺的目录;内容寻址:同一内容只存一份,读回逐字节相等;新建:第一条是 ledger/opened,seq 从 1 起连续,长度等于文件长度;重开:lastSeq 与长度照旧,继续追加 seq 连续;尾行不完整:重开时截掉、记一条日志,下一条 seq 仍连续;外来写者:别的进程写过之后追加抛 LedgerForeignWriteError;第一条不是 ledger/opened 算损坏;追加串行:并发 append 的 seq 不重不漏;parseLedgerText:只认完整的行,goodLength 落在最后一条完整记录之后 |

## 扩展(`packages/backend-next/extensions/<id>/<id>-extension.ts`)

还没有。第一只在 S0-3(`deepseek`)。

## 契约(`packages/contract/<文件>.ts`)

| 文件 | 是什么 | 交出 |
| --- | --- | --- |
| `session-fold` | 折账:唯一的归约器 fold(state, record),全量 = reduce、增量 = 调一次;折出 meta / branches / messages / permissions / compacted / ext;不负责模型看到的历史(ModelView)。 | `AssistantStatus` `ExtFold` `FoldOptions` `FoldedAssistantMessage` `FoldedBranch` `FoldedMessage` `FoldedMeta` `FoldedPart` `FoldedPermission` `FoldedSession` `FoldedUserMessage` `emptyFold` `fold` `foldAll` `foldMeta` |
| `session-records` | 会话账本的 24 种核心记录类型 + ext/<id>/*;每条自足、只加不改;一轮只有一条收场记录 run/end;流式块不落账。 | `BranchCreated` `ContextTurnUpdate` `ExtRecord` `LedgerOpened` `MessageDeleted` `MessageUser` `PartEnd` `PartKind` `PermissionAnswered` `PermissionAsked` `PermissionDecision` `ROOT_BRANCH_ID` `RequestError` `RequestRecipe` `RequestResponse` `RunEnd` `RunOutcome` `RunRejected` `RunStageChanged` `RunStart` `SESSION_LEDGER_VERSION` `SESSION_RECORD_TYPES` `SealedSessionRecord` `SessionArchived` `SessionCompacted` `SessionCreated` `SessionDeleted` `SessionKind` `SessionModelChanged` `SessionRecord` `SessionRenamed` `SessionWorkdirChanged` `ToolCallCall` `ToolCallResult` `ToolResult` `Usage` `extIdOf` |
| `shapes` | 线上统一形状:Ref(大内容引用)、Inline(64KB 以上只放引用)。Card / Detail / Page 在 S0-4。 | `INLINE_LIMIT_BYTES` `Inline` `Ref` `inlineText` `isRef` |

会话账本记录类型:`ledger/opened` `session/created` `session/renamed` `session/archived` `session/deleted` `session/workdir-changed` `session/model-changed` `session/compacted` `branch/created` `message/user` `message/deleted` `run/start` `run/rejected` `run/end` `run/stage-changed` `request/recipe` `request/response` `request/error` `part/end` `toolCall/call` `toolCall/result` `permission/asked` `permission/answered` `context/turn-update`

契约测试守着的不变量:每种核心记录类型至少出现在一份夹具里;增量折一条 = 全量折到那一条:同一个函数,顺手证一下;未知类型跳过只更新 lastSeq;ext 记录没登记折法就原样堆成数组;不改输入:冻结的旧状态折一条不抛,旧状态原样

## 怎么验证

门(`bun run next:gate`,说明在 `docs/design/rewrite-2026-10/gates.md`):`core-gate` `stage-gate` `name-gate` `entry-gate` `extension-gate` `old-import-gate` `assembly-gate` + `feature-map --check`。
冒烟与演练:`bun run next:ledger-smoke`、`bun run next:drill`。类型与单测:`bun run typecheck:next`、`bun run test:next`。
CLI 命令一列等 S0-4 有了契约生成的子命令再长出来。
