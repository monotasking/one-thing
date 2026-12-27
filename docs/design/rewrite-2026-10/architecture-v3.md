# 架构设计 v3:小核心 + 扩展(2026-10-09,设计稿,未开工)

> 起因:v1(`data-flow.md`)是修补清单,被否决;v2(`architecture-v2.md`)把六块各自画成了对象模型,方向被接受,但骨架仍是「六块各改各的」。用户 10-09 的裁定把重心挪到了**扩展性**,并拍定**内置功能(标题、goal、协作、压缩、记忆、音乐、笔记、宠物……)与第三方插件用同一套扩展 API**,内置只是信任等级更高、随产品发布。
>
> 本篇第一稿(10-09 上午)的扩展面是「盘点今天 27 个功能,倒推出 19 个时机 + 19 种贡献」的一张大表,狗粮证明过程中补了 26 处缺口。用户否决了这个方法:「根据现有功能反推插件功能,真要做一个功能就会发现不能用插件实现,只能补一补再去做,这很荒谬」。架构顾问的判断(10-09 下午,用户「可以」):一功能一缺口的基率说明那张表是过去需求的并集,不是生成式的;Koa 式「任何一层都能包住后面一切」的中间件链虽然原语少,但审的人无法从类型上回答「它改不了什么」,与可读性目标相反。**这一稿的扩展面是从少数数据类型推出来的**:一轮对话固定走六个阶段,每个阶段是一只有类型的数据对象;功能只有两种挂法 —— 对阶段数据做纯变换(同类型进出、只改类型上允许改的字段、不改流程),或只读观察。扩展面 = 六个阶段 × 两种挂法 + 四个开放集合 + 自己的账本记录。先例:Kubernetes admission(对象先过 mutating 再过 validating 再落 etcd,控制面不认识任何策略名)、Pandoc / Babel 的 AST 变换(插件改不了遍历本身)、Vercel AI SDK 的三点 middleware、Claude Code hooks(点少、JSON 进出)。
>
> 判据只有一条(用户 10-09):**一笔改动 review 起来有多容易**。所以全文显式优于聪明:阶段是六只类型,不是一组约定;每个阶段「能改什么」写在类型上,不写在文档里;顺序在清单里声明,不是注册先后;信任档是三个字面量,不是能力位图。v2 里站得住的部分原样沿用(§A 服务商类结构、§C 契约、§D 事件、§E Store、§F 装配、§7.4「审的人看到什么」、§0.3b 提交切法),改写成「扩展怎么用它们」。
>
> 读法:每节开头两三句就是结论;对象模型 / 代码草图 / 时序图 / 文件布局 / 搬家表五样每节都有;同一个东西全文只有一个名字(§0.4);证据(file:line)进附录。文中路径相对仓库根。

## §0 一页总览

### §0.1 一张图

小核心有十来个对象,扩展宿主是其中一个;每个功能(内置或第三方)是一只 **Extension**,由一份**清单**(manifest,静态自述)和一个 **activate(api)** 函数(动态登记)组成。扩展只能经三种东西碰核心:**阶段**(stage:一轮对话固定走 `Plan → View → Request → Part → ToolCall → Settle` 六步,每步一只有类型的数据对象,扩展对它 `transform`(纯变换)或 `observe`(只读))、**集合**(collection:工具、服务商、资源 scheme、契约与壳视图四张登记表)、**账本记录**(`ext/<id>/*`,扩展自己的事实)。内置扩展与第三方插件走同一只 `ExtensionApi`,差别只在**信任档**(`builtin` / `user` / `dev`)裁掉哪些字段与集合。

```mermaid
flowchart TB
  subgraph 界面 apps/desktop-react
    SH[壳核心<br/>聊天流 · composer · 会话列表 · 设置框架 · 权限卡]
    SEH[ShellExtensionHost<br/>锚点表 + 内置壳扩展名册]
    SX1[title-shell.tsx]
    SX2[todo-shell.tsx]
    SX3[第三方:描述树]
    SEH --> SX1 & SX2 & SX3
    SH --> SEH
  end
  subgraph 契约 packages/shared/contract
    K[每只扩展一份契约<br/>commands / queries / events]
  end
  subgraph 后端核心 packages/backend
    B[Backend 根对象<br/>assembleBackend 一步传一步]
    EH[ExtensionHost<br/>装载 · 激活 · 按阶段分发 · 隔离 · 预算]
    S[Sessions / Session / Ledger / Projection<br/>原语:steer · branch · compact · kinds]
    R[Run 小循环<br/>六个阶段:Plan View Request Part ToolCall Settle]
    TK[Toolkit → PermissionDesk]
    PR[ProviderRegistry + 四只协议类]
    PC[PromptComposer]
    RS[Resources]
    EV[LedgerFeed + SignalBus → EventStream]
    D[Dispatcher]
    B --> EH & S & TK & PR & PC & RS & EV & D
    S --> R
    R -. 每个阶段 transform / observe .-> EH
    TK -. ToolCall 阶段 .-> EH
    PR & PC & RS & D -. 读集合 .-> EH
  end
  subgraph 扩展 packages/backend/extensions/*
    X1[title]
    X2[goal]
    X3[collab]
    X4[compaction]
    X5[music · pet · note · todo · search …]
    X6[第三方插件<br/>同一只 ExtensionApi,user 档]
  end
  EH -->|activate(api)| X1 & X2 & X3 & X4 & X5 & X6
  SX1 -. 用契约 .-> K
  X1 -. 实现契约 .-> K
  SH -->|POST /api/rpc| D
  EV -->|GET /api/events| SH
```

### §0.2 改完以后加功能 / 审功能是什么体验

**加一个功能**(拿「每轮回复自动翻译成英文」说,§4.3 有逐文件清单):新建 `packages/backend/extensions/translate/`,写一份契约 `packages/shared/contract/translate.ts`(命令 / 查询 / 事件三样),写 `translate-extension.ts`:`manifest` 里填 id、版本、设置 schema;`activate(api)` 里 `api.stages.observe('settle', …)`(拿最终回复 → `api.models.complete({ purpose: 'translate' })` → `api.ledger.append(sessionId, { type: 'ext/translate/result', … })`)、`api.rpc.implement(translateContract, …)`;在 `extensions/builtin-extensions.ts` 名册加一行。界面那一半新建 `apps/desktop-react/src/extensions/translate/translate-shell.tsx`,`defineShellExtension` 里声明一条折痕行(消息下方画译文)与一只 `TranslateStore`,在壳名册加一行。**核心零 diff**:`session/`、`toolkit/`、`http-server/`、`event/`、`prompt/` 一个字不动,门 `core:gate` 守着。

**审一个功能**:diff 只在 `extensions/<id>/`、`shared/contract/<id>.ts`、`src/extensions/<id>/` 三个目录加三行名册。审的人看三件事:清单(它要什么设置、挂在哪几个阶段、声明了什么顺序)、`activate` 里每只 transform / observe 的函数体(transform 是纯函数,输入输出类型就是审查清单 —— 它改不了类型上没开放的字段)、界面半边订了哪些事件。diff 里一旦出现 `packages/backend/session/`,就是越界 —— 要么它需要一个还不存在的原语或阶段字段(那是另一笔,按 §8 ②审),要么它在走捷径。

**改一轮对话的循环**(今天最痛的一类):`Run.execute()` 是几十行的一只方法,六个阶段按顺序写在里面;改循环 = 改这一只方法,所有扩展零 diff;给某个阶段加一个字段 = `session-stages.ts` 的类型加一格 + 本篇 §3.3 表加一行。

### §0.3 分期表

| 期 | 做什么 | 依赖 | 能否单独回退 | 用户能感觉到什么 |
| --- | --- | --- | --- | --- |
| P0 录像 | `behavior:record` 脚本:假服务商上跑固定场景,录**模型请求字节 / 账本每条事件 / 推给界面的每帧**三份;存成基线;`behavior:replay` 逐字节比对 + 白名单 | 无 | 不用回退(只加脚本) | 没有 |
| P1 阶段 + 宿主 | `session/session-stages.ts` 六只阶段类型 + `extension/` 目录(`ExtensionHost`、`ExtensionApi`、`transform / observe` 两种挂法、三档信任、熔断从 `plugin-contract` 搬)。**第一笔只插阶段,不换循环**:在今天的引擎里六个位置各插一行 `transform / observe`(run 入口 → `Plan`;`prepareHistoryInputForModel` → `View`;服务商调用前后 → `Request`;流块结束 → `Part`;`toolkit-runner` 的 `beforePlan / afterApply` → `ToolCall`;run 收尾 → `Settle`),空名册,录像逐字节相同。第二笔起**证明模型成立**:搬标题生成(observe settle)、用量记账(observe request.after)、压缩策略(transform view 的 `compact`)三只成扩展,再写自动翻译做检验(§4.3 ①),四笔 diff 都过 §4.2 判据、核心零功能名。**最后一笔才换 `Run`**(`session-run.ts` + `session-local-loop.ts` 取代 `CoreStreamEngine` + `ProductStreamEngine` + executor 五层,阶段调用从旧引擎的六处搬进原语文件),旧引擎留开关 `ONETHING_RUN_LEGACY=1` 到本期末;`branch` 原语(新账本结构)也在本期 | P0 | 能(每笔各自可 revert;最后一笔开关切回) | 发送被拒当场上屏(D1);轨迹面板多「上下文更新」一行(D2) |
| P2 简单内置成扩展 | 只用集合与账本记录的一批:scratchpad、todo、practice、project-dir、search(工具体搬回)、pet、music、note、scheduler 任务、skills、quota、toc、turn-evaluation、variable 板 | P1 | 能(一只一笔,录像比对) | 没有 |
| P3 难的内置成扩展 | 要阶段 transform 或核心原语的:goal(Settle.continue + View 补丁)、voice(Plan.flags + Part.annotations)、image(协议类能力位 + Part 内容)、agents(Plan 绑定)、mcp(动态工具)、acp(执行体原语)、collab(会话种类原语 + Plan.systemPrompt.replace) | P2 | 能(一只一笔) | 没有 |
| P4 服务商 | v2 §A 的类结构;**名册变集合**:每家服务商是一只扩展(或几家一只),`api.providers.register(XxxProvider)` | P1(可与 P2 并行) | 能(一家一家迁) | 没有 |
| P5 契约 / 事件 / Store | v2 §C / §D / §E:`defineContract` 一份三样、`LedgerFeed` + `SignalBus`、壳每业务一只 Store;扩展的 `api.rpc` / `api.signals` 与壳扩展的 `client.of` 全部落到这套上 | P1 | 能(一域一域迁) | 列表更新更快(D7) |
| P6 装配 | v2 §F:`assembleBackend()` 构造图;删 `configure*` / `reset*`、`backend-current.ts`、宿主端口表(宿主独有能力进 `api.host.*`) | P2–P5 | 分功能回退 | 没有 |
| P7 并入第三方 | `PluginManager` 退成 `ExtensionHost` 的一种装载器(`user` / `dev` 档);`CorePluginAPI` 三十来个成员按 §3.9 映射表改成 `ExtensionApi`;删 `PLUGIN_DEFERRED_REGISTRIES`;React 壳开始渲染描述树 | P1、P5 | 能(旧 API 以适配层留到本期末) | 插件设置页出现在 React 壳 |

P0 → P1 → P2 → P3 一条线;P4、P5 可在 P1 之后并行;P6 最后;P7 在 P5 之后。每期能回退靠的是「旧路保留到该期末尾才删」;每一笔的完成判据是 P0 录像重放逐字节相同(§9)。与第一稿的差别:阶段先于循环 —— 阶段由原语发、不由循环发(§3.3),所以可以先插进今天的引擎、空名册录像不变,功能一只只搬出去,`Run` 留到最后换;这样 P1 的每一笔都小,也不会出现「零扩展的 `Run` 里塞着功能胶水」的过渡期。

### §0.3b 提交切法

沿用 v2 §0.3b 六条(每笔只做一类:新增 / 搬家 / 机械替换 / 行为改动;机械替换附 10 秒证明;搬家用 `split:prove`;删旧路单独成笔放期末;一笔半小时审完)。本篇加一条:

7. **搬一只内置功能成扩展 = 两笔**:第一笔纯搬(文件进 `extensions/<id>/`,import 改路径,`split:prove` 绿,录像比对相同);第二笔改挂法(把 `backend.ts` / 触发器表 / 端口里的那几行改成 `activate(api)` 里的 transform / observe / 集合登记,录像比对相同,`core:gate` 对这只扩展的 id 从「豁免名单」里去掉)。审第二笔只看 `activate` 函数与被删的那几行。

### §0.4 名字表(全文只用这些名字)

| 名字 | 是什么 | 不是什么 |
| --- | --- | --- |
| 核心 core | `packages/backend/` 里 `extensions/` 之外的全部目录 + 壳里 `src/extensions/` 之外的全部 | 不是「内核」「引擎」「runtime」(本篇不用这三个词) |
| 扩展 Extension | 一份清单 + 一个 `activate(api)`;住 `packages/backend/extensions/<id>/`(内置)或 npm 包(第三方) | 不是「插件」—— 「插件」在本篇只指第三方装的那一种扩展 |
| 清单 manifest | 扩展的静态自述(id、版本、依赖、激活规则、设置 schema、契约域名、阶段顺序声明、壳半边入口) | 不含代码;不自报信任档 |
| 扩展宿主 ExtensionHost | 后端里装载 / 激活 / 分发 / 隔离扩展的那个对象;壳里对应 `ShellExtensionHost` | 不做业务 |
| 阶段 stage | 一轮对话固定走的六步之一:`Plan` / `View` / `Request` / `Part` / `ToolCall` / `Settle`,每步一只有类型的数据对象;全表在 §3.3,代码里是 `session/session-stages.ts` 六只类型 | 不是「时机」「钩子」「扩展点」「端口」(本篇不再用这四个词) |
| 挂法 attachment | 扩展碰阶段数据的两种方式:**transform**(纯函数,同类型进出,只改类型上开放的字段,不改流程)/ **observe**(只读,不阻塞,返回值忽略) | 没有第三种;没有「裁决」,没有 `next()` |
| 核心原语 primitive | 核心自己提供、扩展只能调用不能替换的能力:`steer` / `followUp`、上下文更新、`compact`、`branch`、会话种类、执行体、权限裁决(§3.5) | 不是扩展面;加一个原语是核心的一笔 |
| 执行体 executor | 替 `Run` 跑一轮的那段把原语串起来的代码:`local`(默认 ReAct 循环,核心自带,`session/session-local-loop.ts`)/ `acp`(ACP 扩展登记);登记表是核心原语,只 builtin 档、封顶 3 只(第三只留给将来的「先规划再执行」);它的函数体里零阶段调用 | 不是服务商;不开放给第三方;「循环可换」指的就是它,不是「循环是第三方扩展」 |
| 入门层 / 进阶层 | 扩展 API 的两层:观察 / 登记 / 契约 / 自己的存储与设置 vs 变换 / 原语 / 执行体 / 宿主能力(§7b.6);类型上是同一只 `ExtensionApi` | 不是两种扩展 |
| 集合 collection | 扩展登记给核心读的四张表:工具、服务商、资源 scheme、契约与壳视图 | 不是「贡献」 |
| 账本记录 ledger record | `ext/<id>/<name>` 类型的记录,扩展自己的事实;投影存不透明节点 | — |
| 信任档 tier | `builtin`(随产品发布)/ `user`(用户装的)/ `dev`(file: 软链、可热重载);由**装载来源**决定 | 不由清单自报 |
| `Patch<S>` / `Appendable<T>` / `ctx` | `Patch<S>` = 只含该阶段可改字段的部分对象(transform 的返回类型);`Appendable<T>` = 只有 `push` 的数组视图(`Plan.prompt.*`、`View.hide`),后来者只能追加;`ctx` = `{ sessionId, runId, signal, log }`,每个挂法的第二个参数(§3.3) | 不是三种新对象,是三只类型别名 |
| 一轮 Run / 一次请求 turn | 沿 v2:Run = 一条用户消息引起的模型调用 + 工具循环;turn = Run 里的一次模型请求(`Request` 阶段跑一次) | — |
| 契约 Contract / 信号 signal / Store / Provider / 协议类 / ModelView / Backend | 沿 v2 §0.4 | — |
| 卡片 Card / 详情 Detail | 一个实体在线上的两种形状:列表一行要的 / 详情页要的(§7b.5) | 卡片不含正文、子列表、二进制 |
| 引用 Ref / `Inline<T>` / 页 Page | 线上统一形状(`shared/contract/shapes.ts`):大内容的引用、可能超阈值的正文字段、游标分页的信封 | 不是 `BlobRef`(它改名成 `Ref` 并推广到全部契约) |
| 布局表 / 五类 | `storage/storage-layout.ts`:store 里每个顶层目录或文件一行 `{ path, owner, kind, version, retention }`;`kind` 是 truth / derived / blob / temp / log(外加 run、backup 两个固定行)(§7c) | 不是 `storage-paths.ts` 的 getter 列表(它退役) |

---
## §2 核心是什么、不是什么

### §2.1 结论

核心是**跑一轮对话、记账、把账推给界面、把扩展挂上来**这四件事所必需的对象,一共十四个,每个一句话能说清;核心里没有任何功能的名字 —— 这不是一条约定,是一道零基线硬闸 `core:gate`(§2.5)。今天住在 `agent-loop/` + `engine/` 里的 3 万行中,约一半是功能(标题、goal、压缩策略、生图路由、语音旗标、MCP 工具解析……)穿层进来的胶水;它们全部搬出去成扩展之后,循环本身剩 `Run` 一只类。

### §2.2 对象模型:核心的十四个对象

| 对象 | 一句话 | 住哪 | 读哪些集合 / 跑哪些阶段 |
| --- | --- | --- | --- |
| `Backend` | 根对象,`assembleBackend(host)` 构造,持有下面一切,`dispose()` 逆序拆 | `backend.ts`(v2 §F) | 装配末尾 `activateAll`;`dispose()` 时 `deactivate` 全部 |
| `ExtensionHost` | 装载清单、按档造 `api`、激活 / 停用扩展、按清单声明的顺序跑阶段、隔离错误、计预算 | `extension/`(§3) | — |
| `Storage` / `Settings` / `Credentials` / `Network` / `Logger` | L0 基础件,原样;扩展经 `api.storage` / `api.settings` / `api.credentials`(只有凭证**句柄**,见 §3.7)/ `api.fetch` / `api.log` 用 | 各自目录 | — |
| `Sessions` / `Session` | 会话登记表与一个会话的命令面(`send / editAndResend / retry / abort / respondPermission …`,v2 §B)+ 核心原语 `steer / compact / branch`(§3.6) | `session/` | 会话建 / 删是账本记录,扩展经 `api.ledger.observe` 看到 |
| `Ledger` / `Projection` | 账本唯一写者 + 从账本折出的内存状态;**扩展的账本记录**是 `ext/<id>/<name>` 类型,投影存成不透明节点 `session.ext[id]` | `session/` | 每条记录追加后交 `api.ledger.observe` 的队列 |
| `Run` | 一轮:`start()` 发 `Plan` → 把 `RunHandle`(原语清单)交给登记的执行体 → `end()` 发 `Settle`;`View / Request / Part / ToolCall` 四个阶段**不是它发的**,由对应原语发(§3.3) | `session/session-run.ts`(§6) | 只发 `Plan` / `Settle`;若 `plan.executor !== 'local'` 交给登记的执行体 |
| `ModelView` / `ContextUpdate` / `Recorder` / `local` 执行体 | 模型眼睛 / 上下文更新 / 记账(v2 §B);v2 的 `ToolLoop` 改名为默认执行体 `local`,住核心 `session/session-local-loop.ts`,只串原语、零阶段调用 | `session/` | `ModelView.history()` 发 `View`;`Recorder` 记 `run/stage-changed` |
| `Toolkit` | 工具目录 + 管线 `transform(ToolCall.before) → validate → plan → 越权 → authorize → apply → transform(ToolCall.after) → budget` | `toolkit/` | 读集合「工具」;在管线里跑 `ToolCall` 阶段 |
| `PermissionDesk` | 待答询问与裁决(v2 §B);等待策略**不再枚举功能**,读 `Plan.askPolicy` | `permission/` | 发问 / 结案是账本记录 |
| `ProviderRegistry` + 四只协议类 | 按 id 给出一家 `Provider` 实例(v2 §A);`OpenAIChatProvider` 等四只协议类是核心原语,**具体哪几家**来自集合 | `provider/`(协议类)、`provider-call/` | 读集合「服务商」 |
| `PromptComposer` | 过滤 → 排序 → 渲染,不点名任何片段 | `prompt/` | 读 `Plan.prompt` 三桶 |
| `Resources` | scheme 登记表 + `read / plan / apply` 授权管线 + shell dispatch | `resource/` | 读集合「资源 scheme」;`session:` 是唯一的核心 scheme |
| `Scheduler` | 一只带 cron / interval / at 的时钟,登记 → 到点跑 → 记运行史 | `scheduler/`(只剩 cron runner 与运行史;**用户定时任务**那个功能搬成扩展) | 经 `api.schedule.register` 登记 |
| `Dispatcher` / `EventStream` / `LedgerFeed` / `SignalBus` | `POST /api/rpc` 分发、`GET /api/events` 编帧(v2 §C / §D) | `http-server/`、`event/` | 读集合「契约」;`SignalBus` 由 `api.signals` 发 |
| 壳核心 | 聊天流、composer、会话列表、设置框架、权限卡、锚点渲染器、`ShellExtensionHost` | `apps/desktop-react/src/` 除 `extensions/` | 读集合「壳视图」(壳名册,§7.4) |

核心里刻意不做成扩展的东西(steer、上下文更新、`compact`、`branch`、会话种类、执行体、权限裁决、协议类)单列在 §3.6「核心原语」,每条写了为什么。

### §2.3 今天在核心里、以后搬出去成扩展的功能清单

按「搬出去要用到什么」分三档;每只功能今天挂在核心的哪一行(file:line)在附录 A 的 b-features 盘点里,这里不重抄;每只功能用哪些阶段 / 集合 / 原语在 §4.4 逐只验证。

| 档 | 功能 | 搬成扩展后用什么 |
| --- | --- | --- |
| 甲:只要集合 + 账本记录 + observe(P2) | scratchpad | transform(Plan):`prompt.ephemeral` 加一块;契约;存储 |
| | todo / practice / project-dir / deeplink | transform(Plan):`prompt.system / turn` 加段;集合:工具、资源、契约;observe(账本 `session/deleted`) |
| | search / pet / music / ambient / note | 集合:工具、资源、契约、壳视图;observe(账本记录做索引投影);`api.sessions.send(..., { source })`;沙箱根与检索器经扩展间 exports |
| | scheduler 用户任务 / skills / usage / quota / toc / turn-evaluation / eval / title / variable 板 | observe(Request.after 的用量 / Settle 的最终回复 / 账本记录);`api.models.complete`;`api.sessions.rename`;transform(Plan) 加段;集合:工具、契约 |
| 乙:要阶段 transform(P3) | goal | transform(Settle):`continue`;transform(View):折叠被取代的 drive 写成 `hide` 补丁(今天 `collapseSupersededGoalDrives` 住在核心投影 `session/projection/session-projection-model-history.ts`,搬法是核心投影不再认识 goal);transform(Plan):`askPolicy`;observe(Request.after)→ 超预算 `api.sessions.steer`;工具 `visibleIn` 读 `scene.ext.goal` |
| | compaction(策略) | transform(View):判窗口(读 Request.after 记下的用量)→ 到阈值调 `api.models.complete` 摘要 → 返回 `compact: { throughMessageId, summary }`,核心写 `session/compacted` 并切片 —— **同步、在下一次请求之前**,与今天 `beforeTurn` 同一落点;transform(Plan):`maxTokens` 按窗口剩余夹 |
| | voice | transform(Plan):`flags.voice` + `prompt.system` 的 voice 段;transform(Part):`annotations.speak`;`api.host.speechOutput` |
| | image(生图路由) | 协议类能力位 `capabilities.imageOutput`(核心只问能力位);transform(Part):data URL → blob 引用;契约;存储 |
| | agents | transform(Plan):`providerId / modelId / thinking / askPolicy` + `prompt.system` 的 persona 段;账本 `ext/agents/*` 记会话缺省 agent |
| | mcp | 集合:工具(动态登记 / 撤销 + `aliases`)、资源 `mcp:<server>`;`api.permissions.ask`(elicitation) |
| 丙:要核心原语(P3) | acp / external-agent | 原语:执行体登记 `api.runs.registerExecutor`;transform(Plan):`executor: 'acp'`;`steering.take()` 在执行体里 |
| | collab | 原语:会话种类 `room / work / agent`;**每位发言一个 Run**:transform(Plan) 按本轮发言人写 `providerId / modelId / principal`(验 drive token)、`systemPrompt: { mode: 'replace' }`、`askPolicy: { wait: 'forever' }`;transform(View):房间投影;transform(Settle):协调器点下一位 → `continue: { source: 'ext:collab' }`。不需要自己的执行体 |

搬完之后 `agent-loop/` 与 `engine/` 两个目录退役(文件按 v2 §B.6 搬家表进 `session/`),`backend-assemble-engine.ts`、`agent-loop-engine-ports.ts`、`engine-agent-loop-runtime-adapters.ts`、`agent-loop-message-sources.ts`、`agent-loop-triggers.ts`、`toolkit-tier-catalogs.ts` 的硬编码行、`resource.ts:223-280` 的硬挂、`prompt-builder.ts` 的段落表、`permission-enforcement.ts` 里按功能挑桥的 `if` 全部删除。

### §2.4 文件布局

```
packages/backend/
  backend.ts                      assembleBackend + class Backend(v2 §F)
  backend-host.ts                 HostProfile / HostServices
  backend-standalone-main.ts      进程入口(不变)
  extension/                      核心:扩展宿主(§3.6)
  extensions/                     全部内置扩展,一只一目录(§3.6)
    builtin-extensions.ts         名册:一行一只;同阶段的先后由各清单的 stages 声明,名册序只是缺省
  session/  toolkit/  permission/  provider/  provider-call/  prompt/  resource/
  scheduler/  event/  http-server/  storage/  settings/  credentials/  network/
  logging/  lifecycle/  memory/  process-env/  http/  perf/  space/
packages/shared/
  contract/<id>.ts                每只扩展一份契约(v2 §C)
  extension/manifest.ts           清单形状(后端与壳共用)
apps/desktop-react/src/
  extensions/                     壳半边(§7.4)
    builtin-shell-extensions.ts   名册
    <id>/<id>-shell.tsx
```

### §2.5 门:核心里不出现任何功能的名字

| 门 | 判什么 | 类型 |
| --- | --- | --- |
| `core:gate` | ① `packages/backend/` 里 `extensions/` 之外的非测试文件不 import `extensions/**`;② 这些文件里不出现任何已登记扩展 id 的字面量(id 列表从 `builtin-extensions.ts` 现读,所以加一只扩展自动纳入);③ `apps/desktop-react/src/` 里 `extensions/` 之外同样两条 | 零基线硬闸;迁移期有一份**豁免名单**(每只还没搬完的功能一行,只许减) |
| `extension:gate` | 扩展目录里的非测试文件只许 import:自己目录的兄弟、`@onething/backend/extension`(类型与 `defineExtension`)、`@shared/**`、清单 `dependencies` 里列出的扩展的 `exports` 类型;**不许** import 任何核心功能目录(`session/`、`toolkit/` ……)—— 核心能力一律经 `api` | 零基线硬闸 |
| `stage:gate` | ① `session/session-stages.ts` 六只类型的可改字段表与 §3.3 的 markdown 表一致(脚本从类型生成 md 片段比对);② 核心里 `stages.transform / observe` 的调用只出现在对应原语文件里,各一处:`plan` / `settle` 在 `session-run.ts`,`view` 在 `session-model-view.ts`,`request` / `part` 在 `provider-call-stream.ts`,`toolCall` 在 `toolkit-runner.ts`(`request` / `part` / `toolCall` 各两处 before / after);任何执行体文件(`extensions/*/…-executor.ts`)里零出现;④ 每只执行体清单的 `uses` 与 `drive` 真调的原语一致(假 handle 记录);③ `SystemSegment.render()` 的签名不收 `sessionId` | 零基线硬闸 |
| `trust:gate` | `user` 档的 `ExtensionApi` 类型里不含 `View` 阶段、不含 `Plan.systemPrompt / executor / principal`、不含 `api.host`(类型级测试,`backend-host-ports.type.test.ts` 同一做法) | 类型测试 |

今天的 `entry:gate` / `cycle:gate` / `layer:gate` / `name:gate` 照旧;层次表里 `extensions/<id>` 统一记 L3(它们引核心,核心不引它们)。

---
## §3 `Extension` 模型(全篇重心)

### §3.1 结论

一只扩展 = **一份清单**(`manifest`,静态、可序列化、不含代码:id、版本、依赖、激活规则、设置 schema、契约域名、阶段顺序声明、壳半边入口)**+ 一个 `activate(api)`**(动态:在 `api` 上登记集合、挂阶段,返回的 `exports` 给依赖它的扩展用)。内置扩展与第三方插件是**同一种东西**:同一份类型 `ExtensionDefinition`、同一只 `ExtensionApi`、同一组阶段类型;区别只有信任档 —— 由**装载来源**决定(名册里的是 `builtin`,npm 账本里的是 `user`,file: 软链的是 `dev`),清单不能自报。

扩展面是从六只数据类型推出来的,不是从功能清单攒出来的:一轮对话固定走 `Plan → View → Request → Part → ToolCall → Settle` 六个阶段(§3.3),每个阶段的数据对象在类型上分成**只读字段**与**可改字段**;扩展对它只有两种挂法(§3.4)—— `transform`(纯函数,同类型进出,只能改可改字段,不能改流程、不能跳过后面的步骤、没有 `next()`)与 `observe`(只读、不阻塞)。此外是四个开放集合(§3.5:工具、服务商、资源 scheme、契约与壳视图)与扩展自己的账本记录。核心自己提供、扩展只能调用不能替换的东西单列为核心原语(§3.6)。**加功能不加阶段**:一个功能写不出来时,治法是给某个阶段类型加一个可改字段或加一个原语(都是核心的一笔,diff 里不出现功能名),不是加一个点。

### §3.2 对象模型

| 对象 | 负责 | 不负责 | 持有 / 调用 |
| --- | --- | --- | --- |
| `ExtensionDefinition` | `{ manifest, activate }`;内置的用 `defineExtension(...)` 写成一只 `const`,第三方的由装载器从 `plugin.json` + 入口文件拼出同一形状 | 不知道自己是哪档 | 被 `ExtensionHost` 持有 |
| `ExtensionManifest` | 静态自述:`id`、`name`、`version`、`description`、`dependencies: string[]`、`activation: ActivationRule[]`、`settings?`、`contracts?: string[]`、`storage?: { dir, kinds: ('truth' \| 'derived' \| 'blob' \| 'temp')[] }`(§7c.2,`api.storage` 按 `kinds` 给子目录)、`workers?: string[]`、`shell?: boolean`、`requires?: HostServiceName[]`、**`stages?: Record<Stage, { before?: string[]; after?: string[] }>`**(本扩展在某阶段上相对别的扩展的顺序声明) | 不含行为 | 两边共用的类型在 `packages/shared/extension/manifest.ts` |
| `ExtensionApi` | 扩展能碰到的全部:`stages.transform(stage, fn)` / `stages.observe(stage, fn)`、四个集合 `tools / providers / resources / rpc`(壳视图在壳半边登记)、`ledger.append / ledger.observe`、`signals.emit / signals.observe`(只能发、只能订契约里声明的信号,参数是句柄)、工具性成员 `settings / storage / log / fetch / models.complete / sessions.* / permissions.ask / schedule / host / extensions.use / onDispose`;按档裁剪(类型级,§3.7) | 不暴露核心对象本身(拿不到 `Session` 实例、`Ledger` 实例) | 由 `createExtensionApi(ext, core, tier)` 造,一只扩展一只;登记全部进这只扩展的 `Registrations` |
| `Registrations` | 一只扩展登记过的一切(集合 + 挂法),LIFO 撤销 | — | `deactivate` 时整份撤销 |
| `ExtensionHost` | `load(defs)`(清单校验、依赖解析、分档、按 `stages` 声明做每阶段的拓扑排序)、`activate(id)` / `deactivate(id)`、`transform(stage, data)` / `observe(stage, data)`(按排好的序跑,隔离 + 预算 + 熔断)、`exportsOf(id)`、`list()` | 不知道任何阶段的业务含义;不知道任何扩展 id 的含义 | 持有 `Map<id, LoadedExtension>`;被 `Run` / `Toolkit` 调 `transform / observe`;被 `ProviderRegistry` / `PromptComposer` / `Resources` / `Dispatcher` 读集合 |
| `StageSpec`(每阶段一行) | `{ stage, budgetMs, onFail: 'keep' \| 'veto', tiers: Tier[] }`;`keep` = 这只扩展炸了就保持上一只的值,`veto` = 这一步按最保守结果处理(只有 `ToolCall.before`) | — | `session/session-stages.ts` 的 `STAGES` 常量,`transform` 只读它 |
| `StageOutcome` | 一次阶段分发的结果:每只扩展的 `{ id, status: 'ok' \| 'skipped' \| 'timeout' \| 'error', ms, changed: (keyof Data)[] }`;`changed` 非空时记一条账本 `run/stage-changed`,写进日志与 `extension:health` 信号 | — | — |
| `ShellExtensionHost`(壳) | 读壳名册,把每只壳扩展的 `panels / tiles / seams / cards / settingsPage / anchors` 登记到锚点表;第三方的描述树经同一张锚点表渲染 | 不做业务 | §7.4 |

谁持有谁:`Backend` → `ExtensionHost` → `LoadedExtension{ definition, tier, api, registrations, state }`;核心对象经 `ExtensionHost` 读集合、跑阶段;扩展经 `api` 碰核心;扩展之间经 `api.extensions.use('<id>')` 拿对方 `exports`(清单 `dependencies` 里必须列出,宿主按依赖先后激活、不成环)。

### §3.3 六个阶段类型

读法:每个阶段一只 TypeScript 类型(有 before / after 或 chunk / end 两个相位的阶段是两只,各自的可改字段不互通),`readonly` 的字段扩展看得见改不了,没有 `readonly` 的是它能改的全部;`transform` 的返回类型是 `Patch<该阶段>`(只含可改字段的部分对象)。「改不了什么」有两道:类型(`tsc` 判)与运行期(`pickMutable` 只合可改字段,输入对象冻结,越界赋值当场抛)—— 类型是审的人看的,运行期是防 `as any` 的。预算是单只扩展单次的上限;出错处置写在每张表的末行。签名里的 `ctx`(`{ sessionId, runId, signal, log }`)省略不写。

```ts
/** packages/backend/session/session-stages.ts —— 六个阶段的数据类型。全文件只有类型与 STAGES 表,没有逻辑。 */
export type Stage = 'plan' | 'view' | 'request' | 'part' | 'toolCall' | 'settle'

/** 阶段 1 Plan:这一轮怎么跑。Run 构造后、算模型眼睛前,跑一次。 */
export interface Plan {
  readonly runId: string
  readonly sessionId: string
  readonly kind: SessionKind                      // 会话种类(核心原语登记的:chat / room / work / agent)
  readonly userMessage: ChatMessage               // 账本里那条,原文不可改(模型看什么改 View)
  readonly source: MessageSource                  // 'user' | 'ext:<id>'(谁发起;send 时带的)
  readonly continuationOf?: string                // 由 Settle.continue 起的,指上一轮
  readonly isFirstInSession: boolean
  readonly isFirstInBranch: boolean
  readonly scene: Scene                           // 工具面场景(读会话投影含 ext 节点)
  providerId: string                              // 可改:agents 绑定
  modelId: string
  thinking?: ThinkingLevel
  maxTokens?: number                              // 可改:compaction 按窗口剩余夹
  principal: Principal                            // 可改:'user' | 'system:<id>';只能降不能升(类型:Principal 的偏序由 core 判)
  askPolicy: { wait: number | 'forever'; unanswered: 'reject' | 'ask-again' }   // 可改:goal / collab / music 各自声明
  systemPrompt: { mode: 'compose' } | { mode: 'replace'; text: string }          // 可改(builtin 档):collab 整份替换
  executor: 'local' | string                      // 可改(builtin 档):'acp';必须是登记过的执行体 id;第二只扩展再写就抛(§3.4)
  flags: Record<string, boolean>                  // 可改:给 prompt 段落的 when(ctx) 读(voice)
  reject?: { reason: string }                     // 可改(builtin 档,E10):这一轮不跑,核心写 run/rejected 并抛具名错误;§4.3 ⑥ 验证时加的一格
  prompt: {                                       // 可改,只许 push(类型是 Appendable<Segment>):提示词来源在这里贡献
    system: Appendable<SystemSegment>             //   静态前缀;SystemSegment.render() 不收 session(同一 agent 所有会话逐字相同,测试守)
    turn: Appendable<TurnBlock>                   //   会话级 / 轮级,进 <context-update> 尾块,按块去重并落账
    ephemeral: Appendable<TurnBlock>              //   进请求不落账,只记 hash(scratchpad)
  }
}

/** 阶段 2 View:模型看到的历史。ModelView.history() 之后、算去重账之前,每轮一次。 */
export interface View {
  readonly runId: string
  readonly messages: readonly ModelMessage[]      // 账本投影折出来的,带 id
  hide: MessageId[]                               // 可改:这些消息不给模型看(goal 折叠被取代的 drive)
  replace: Record<MessageId, ModelContent>        // 可改:换这条消息的内容(collab 房间投影;脱敏)
  compact?: { throughMessageId: MessageId; summary: string }   // 可改(builtin):压缩闸的落点 —— 核心写 session/compacted 并按它切片,只能切得比上一次更晚、比本轮用户消息更早;同步,在下一次请求之前(今天 beforeTurn 的位置)
  // 不能:插入新消息、改 role、改顺序 —— 类型上没有这些字段
}

/** 阶段 3 Request:一次模型请求。before / after 是两只类型,不共享可改字段。 */
export interface RequestBefore {
  readonly runId: string
  readonly index: number                          // 本 Run 第几次请求
  readonly providerId: string
  readonly system: string                         // 渲染后的 system 正文
  readonly messages: readonly ModelMessage[]      // View 补丁后 + 尾块 + 瞬态块,已渲染
  readonly tools: readonly ToolSpec[]             // 工具面(由 Plan.scene 与集合定)
  params: { temperature?: number; maxTokens?: number; thinking?: ThinkingLevel; extra?: Record<string, JsonValue> }   // 可改:只有参数
}
export interface RequestAfter extends Readonly<Omit<RequestBefore, 'params'>> {   // 只 observe,没有可改字段
  readonly params: RequestBefore['params']
  readonly usage: Usage; readonly responseHeaders: Record<string, string>; readonly finish: 'stop' | 'tool_calls' | 'length' | 'error'; readonly error?: ProviderError
}

/** 阶段 4 Part:模型回复里的一个内容块。chunk 只 observe;end 可 transform。 */
export interface PartChunk {                       // 流式块到达时,只 observe;没有可改字段
  readonly runId: string; readonly requestIndex: number; readonly partIndex: number
  readonly kind: 'text' | 'reasoning' | 'image' | 'tool_input'
  readonly chunk: { text: string; seq: number }
}
export interface PartEnd {                         // 块结束、落账前
  readonly runId: string; readonly requestIndex: number; readonly partIndex: number
  readonly kind: 'text' | 'reasoning' | 'image' | 'tool_input'
  readonly raw: PartContent                       // 模型给的原样
  content: PartContent                            // 可改:image data URL → blob 引用;脱敏还原
  annotations: Record<string, JsonValue>          // 可改:随块落账、推给壳的标注(voice 的 speak 文本)
}

/** 阶段 5 ToolCall:一次工具调用。Toolkit 管线:transform(before) → validate → plan → authorize → apply → transform(after) → budget。 */
export interface ToolCallBefore {
  readonly runId: string; readonly id: string; readonly toolId: string
  readonly args: JsonValue                        // 参数不可改(改参数 = 伪造模型意图;要改就 veto 让模型重来)
  veto?: { reason: string }                       // 可改:只能否决,不能放行 —— 放行权在 PermissionDesk
}
export interface ToolCallAfter {
  readonly runId: string; readonly id: string; readonly toolId: string
  readonly args: JsonValue; readonly intent: Intent; readonly decision: Decision
  result: ToolResult                              // 可改:改结果内容 / 加标注(今天的 interceptToolResult);预算在它之后
}

/** 阶段 6 Settle:一轮收场。模型给出最终回复、没有待跑工具、run/end 落账前,跑一次。 */
export interface Settle {
  readonly runId: string
  readonly outcome: 'completed' | 'failed' | 'aborted'
  readonly lastAssistant: ChatMessage | null
  readonly usage: Usage                           // 本 Run 累计
  readonly requests: readonly RequestAfter[]      // 每次请求的用量 / 响应头
  readonly continuationCount: number              // 本链已续推几次
  readonly suppress: readonly string[]            // send 时带的 suppress(['ext:title'])
  continue?: { text: string; source: `ext:${string}`; meta?: JsonValue }   // 可改:要求再起一轮(goal 续推、collab 下一位);核心封顶 50 次 / 链(E8)
}

/** 挂法的签名按「阶段 × 相位」取类型;没有相位的阶段只有一只。 */
export type StageData = {
  plan: Plan; view: View; settle: Settle
  'request.before': RequestBefore; 'request.after': RequestAfter
  'part.chunk': PartChunk; 'part.end': PartEnd
  'toolCall.before': ToolCallBefore; 'toolCall.after': ToolCallAfter
}
export type Stage = keyof StageData
export type Patch<S extends Stage> = Partial<Pick<StageData[S], MutableKeys<StageData[S]>>>   // transform 的返回类型:只含可改字段;observe-only 的相位 MutableKeys 为 never,transform 在类型上就挂不上
export type StageCtx = { sessionId: string; runId: string; signal: AbortSignal; log: Logger }
export const STAGES = {
  plan:              { budgetMs: 2_000,  onFail: 'keep', tiers: ['builtin', 'user', 'dev'] },   // user 档拿到的 Plan 类型里没有 systemPrompt / executor / principal / reject 四格
  view:              { budgetMs: 30_000, onFail: 'keep', tiers: ['builtin'] },                   // 30 s 是给压缩闸调辅助模型的;别的 View 变换该在 50 ms 内返回
  'request.before':  { budgetMs: 50,     onFail: 'keep', tiers: ['builtin', 'user', 'dev'] },
  'request.after':   { budgetMs: 5_000,  onFail: 'keep', tiers: ['builtin', 'user', 'dev'] },   // 只 observe
  'part.chunk':      { budgetMs: 5_000,  onFail: 'keep', tiers: ['builtin', 'user', 'dev'] },   // 只 observe
  'part.end':        { budgetMs: 2_000,  onFail: 'keep', tiers: ['builtin', 'user', 'dev'] },   // image 存 blob 要 I/O
  'toolCall.before': { budgetMs: 30_000, onFail: 'veto', tiers: ['builtin', 'user', 'dev'] },   // 审一遍可以调模型;不答 = 不放行
  'toolCall.after':  { budgetMs: 2_000,  onFail: 'keep', tiers: ['builtin', 'user', 'dev'] },
  settle:            { budgetMs: 5_000,  onFail: 'keep', tiers: ['builtin', 'user', 'dev'] },
} as const satisfies Record<Stage, StageSpec>
```

每个阶段「允许改什么」一句话,以及**由哪个原语发**(10-09 用户问「循环也是扩展?」之后立的约定:阶段由原语发,不由循环发 —— 循环的函数体里零阶段调用,所以换任何执行体,挂在阶段上的功能都照样生效,生效与否只取决于那只执行体用了哪些原语):

| 阶段 | 由哪个原语发 | 跑几次 | 可改字段 | 改不了(类型上没有) | 出错 / 超时 |
| --- | --- | --- | --- | --- | --- |
| `Plan` | `Run.start()`,选执行体之前 | 一轮一次 | `providerId / modelId / thinking / maxTokens`、`principal`(只降)、`askPolicy`、`flags`、`prompt.*`(只 push);builtin 另有 `systemPrompt`、`executor`、`reject`(只能拒,不能放行) | 用户消息原文、会话种类、来源、场景 | 保持上一只的值 |
| `View` | `ModelView.history()`,把账本投影折成模型消息 | 每次调这只原语 | `hide`、`replace`;builtin 另有 `compact`(压缩闸,只能切得更晚) | 插入、改 role、改顺序 | 保持上一只的值 |
| `Request` | `models.stream(request)`,调一次模型 | 每次调模型:`request.before` transform / `request.after` observe | before:`params`;after:无(只 observe,类型上 `MutableKeys` 为 never) | system、messages、tools(它们来自 Plan 与 View) | before:保持;after:— |
| `Part` | 同上(`models.stream` 的 sink) | 每块:`part.chunk` observe / `part.end` transform | end:`content`、`annotations`;chunk:无 | `raw`、`kind`、流式 chunk | 保持上一只的值 |
| `ToolCall` | `Toolkit.run(call)`,执行一次工具含授权 | 每次调用:`toolCall.before` / `toolCall.after` 各一只类型 | before:`veto`;after:`result` | `args`、`decision`(放行权在 PermissionDesk) | before:**当作 veto**(安全面 fail-closed);after:保持 |
| `Settle` | `Run.end()`,执行体 `drive()` 返回后 | 一轮一次 | `continue` | 用量、结果、续推计数 | 保持上一只的值 |

没有一个阶段「只属于默认循环」:`Plan` 里 `systemPrompt / flags / prompt.*` 这几格是给用 `View` + `models.stream` 的执行体读的,不用这两只原语的执行体(ACP)就不读它们,不需要标「只对默认循环有效」—— 哪个功能在哪种执行体下生效由 §4.5 的矩阵生成出来。

账与模型眼睛同源(v2 §B 的结论)在这里的落点:`View` 变换后的历史**同时**喂去重账 `visibleContextBlocks()`,`Request` 的 `messages` 是渲染后的最终正文,`Recorder.recipe` 的指纹盖它;所以 goal 折叠、房间投影这类改写不会让账与眼睛分叉。

### §3.4 两种挂法:transform 与 observe

**transform**:`api.stages.transform('<stage>', (data, ctx) => Patch | Promise<Patch> | undefined)`。纯函数:输入是该阶段的数据对象(冻结),输出是只含可改字段的补丁,返回 `undefined` = 不改。宿主按顺序把上一只的补丁合进数据再交给下一只;同一字段后者覆盖前者,`prompt.*` 与 `hide` 这类 `Appendable` 只追加不覆盖;**例外是 `Plan.executor` 与 `Plan.systemPrompt`**:第二只扩展再写就抛(整轮失败并记日志),因为「谁跑这一轮」与「整份 system 是谁的」不能靠顺序静默决定。transform 里可以 `await`(调 `api.models.complete`、读存储),但有预算;**不能**发起会话命令(`api.sessions.send / steer` 在 transform 的 `api` 视图上不存在,类型级裁掉),因为一轮跑到一半再起一轮是流程改动。

**observe**:`api.stages.observe('<stage>', (data, ctx) => void | Promise<void>)` 与 `api.ledger.observe((record) => …)`。只读、返回值忽略、不阻塞 `Run`(宿主 fire-and-forget,每只扩展自己一条队列保序);里面可以调一切 `api`(含 `sessions.send / rename / steer / compact`)—— 标题生成、翻译、花费统计、索引投影全是 observe + 原语(压缩策略不是:它要在下一次请求之前同步切片,所以挂在 `View` 上,§3.3)。账本是唯一真相,所以进程与会话生命周期(后端就绪 / 关机、会话建 / 删、权限发问 / 结案、设置变更)**不是阶段**,它们是账本记录或信号,扩展经 `api.ledger.observe` / `api.settings.onChange` / `activate` 与 `api.onDispose` 看到。

**顺序**:同一阶段上多只扩展的先后由清单 `stages.<stage>.before / after` 声明,宿主在 `load` 时做拓扑排序,成环 = 装载失败;没声明的按名册序排在声明者之后。审的人看清单就知道「goal 的 View 变换在 collab 之后」,不用读注册代码。**不提供** `order` 整数。

**隔离与预算**:每只处理函数各自 try/catch + `AbortSignal`,超时或抛错按 `STAGES[stage].onFail` 处理 —— `keep` = 当这只没挂,`veto` = 这一步按最保守结果处理(只有 `ToolCall.before`);失败计入这只扩展的熔断账(§3.7),一只扩展炸了**不**拖垮一轮。transform 改了字段时 `StageOutcome.changed` 非空,核心记一条 `run/stage-changed { stage, by, fields }` 账本记录 —— 轨迹面板能回放「谁在哪一步把什么从 A 改成 B」,这是可审性的运行期那一半。

**为什么没有第三种挂法**(第一稿有「裁决 decide」,中间件方案有 `next()`):裁决 = 第一个答非 `undefined` 的赢,是隐式短路;`next()` = 每层对后续全部步骤的否决权。两者都让审的人无法从类型上回答「这个扩展改不了什么」。本篇里能短路的只有 `ToolCall.veto`(只许否决)与 `Plan.executor`(整轮交给登记的执行体,builtin 档),两者都是显式字段。

### §3.5 四个开放集合与账本记录

集合是「扩展登记一行、核心读表」的东西,每张表的冲突规则写在它的 `register` 上;登记返回撤销函数,停用扩展时整份撤销。

| 集合 | 登记 | 核心谁读 | 冲突 / 规矩 | 档 |
| --- | --- | --- | --- | --- |
| 工具 | `api.tools.register(tool: Tool): Unregister`;`tool.spec.aliases` 给模型看短名;`visibleIn(scene)` 自己决定在哪些场景出现 | `Toolkit.surface(scene)` | id 撞 = 登记抛错;`user` 档的工具效果固定 `plugin_exec`;真核心工具(`bash / edit / read / write / time / ask_user`)不是集合里的,在核心 | BU |
| 服务商 | `api.providers.register(ProviderClass)`;类必须 `extends` 四只协议类之一(类型上 `register` 的参数是 `typeof HttpProvider` 的子类) | `ProviderRegistry.get(id)`,只在新 Run 解析 | id 撞 = 抛错;凭证经句柄,原文不出核心 | BU(E3) |
| 资源 scheme | `api.resources.register(provider: ResourceProvider)`;`todo:` / `music:` / `pet:` / `mcp:<server>` …;`home: 'shell'` 的做法照旧 | `Resources` 内核的 `read / plan / apply` 管线 | scheme 撞 = 抛错;`session:` 是唯一的核心 scheme | BU |
| 契约与壳视图 | 后端 `api.rpc.implement(contract, handlers)`(契约文件 `packages/shared/contract/<id>.ts`,命令 / 查询 / 事件三样);壳 `defineShellExtension({ stores, tiles, panels, seams, cards, settingsPage, anchors, fold })`(§7.4) | `Dispatcher` 域表;`ShellExtensionHost` 锚点表 | 域名撞 = 抛错;信号只能发契约里声明的;第三方壳视图是描述树 | BU |

**账本记录**:`api.ledger.append(sessionId, { type: 'ext/<id>/<name>', data })`;投影存不透明节点 `session.ext[id]`,`LedgerFeed` 原样推,壳半边自己折(`fold`);`Scene` 带 `session.ext`,所以 goal 工具的 `visibleIn` 读 `scene.session.ext.goal?.status === 'active'`,核心不认识 goal。核心 reducer 的 exhaustive switch 对 `ext/` 前缀只有一个分支,加记录类型不动 reducer。`api.ledger.observe(fn)` 看账本记录(与 `LedgerFeed` 同源,每只扩展自己的队列;**`user` 档只收自己的 `ext/<id>/*` 与去掉正文字段的核心记录** —— 第三方看全部会话正文 + `api.fetch` 出网就是整库外泄面,§3.7)—— 索引投影、宠物时刻、用量账本都从这里来。

**不是扩展面的 api 成员**(工具性,给扩展用核心能力,不改变核心行为):`settings.get / patch / onChange`(清单 `settings` 声明 schema)、`storage.dir / readJson / writeJson / blobs`、`log`、`fetch`(受管,走代理规则,不替你填钥匙)、`models.complete({ providerId?, modelId?, messages, purpose, sessionId? })`(辅助模型调用并记用量)、`sessions.create / rename / delete / list / peek / send / steer / followUp / abort / compact / branch`(核心原语的调用面,`send` 可带 `source / suppress / principal / meta / continuationOf / branchOf`;**`principal` 的类型由扩展 id 推导为 `` `system:${自己的 id}` ``,`user` / `builtin` 档同样,没有一只扩展能以别的身份发消息**;`abort(sessionId, { reason })` 中止正在跑的一轮,记 `run/aborted { by: 'ext:<id>', reason }`,给「流中检测敏感词当场中止」这类功能用)、`permissions.ask(request)`(扩展发起权限询问,画成权限卡)、`schedule.register(task)`、`host.<name>?`(宿主独有能力,缺席即 `undefined`)、`extensions.use<T>(id)`(拿别的扩展的 `exports`)、`credentials.strategy.register`、`onDispose`。

### §3.6 核心原语

核心自己提供、扩展只能调用不能替换的能力。每条写为什么是原语而不是扩展:因为别的扩展都要依赖它,或者它是一条结构保证的落点,或者它是安全面。加一个原语是核心的一笔(§8 ②),diff 里不出现功能名。

| 原语 | 在哪 | 扩展怎么用 | 为什么是原语 |
| --- | --- | --- | --- |
| `steer` / `followUp` | `Session.steer()` 入队,执行体经 `RunHandle.steering.drain()`(默认循环每次工具循环后)或 `take()`(ACP 就地投递)取走 | `api.sessions.steer(sessionId, text)` | 「一轮跑着的时候往里塞一条消息」被 goal 预算提醒、插件回投、ACP 投递共用;做成扩展,别的扩展就得依赖它 |
| 续推(Run 链) | `Run.end()` 读 `Settle.continue` → `Session.send({ text, source, continuationOf })` 起**下一个 Run**;链封顶 50(E8)、`continuationCount` 记在账本 | `transform('settle')` 返回 `{ continue }` | 续推**包在执行体外面**,不是循环的一部分:goal 续推对 ACP 轮、房间轮同样能续(`Settle` 由 `Run.end()` 发,任何执行体都过);做成执行体就只对自己那种循环有效 |
| 上下文更新 | `ContextUpdate`:`Plan.prompt.turn` 的块按块去重、落账 `context/turn-update`、从账本记录渲染进请求;`ephemeral` 只记 hash | 往 `Plan.prompt.turn / ephemeral` push | 「账与模型眼睛同源」这条结构保证的落点;块从哪来是扩展的,怎么去重、落账、渲染是核心的 |
| `compact` | `Session.compact({ throughMessageId, summary })` 写 `session/compacted`,`ModelView` 按它切片 | `api.sessions.compact(...)`;**策略**(何时压、摘要怎么生成)在扩展(observe Request.after 的用量 → `api.models.complete` → `compact`) | 切片改变所有后续 Run 的 View,是账本语义不是功能 |
| `branch` | **新账本结构(P1 一笔,不是开命令面)**:记录 `branch/created { branchId, fromMessageId }`,消息记录带 `branchId`,投影按分支折、`ModelView.history()` 只看当前分支,壳的消息流按分支显示并可切换(12-27 起分「当前对话」与「旧版本」,正本 `request-composition.md` §5.1)。今天的「分支」是另开一个子会话(`SessionMeta.parentSessionId / branchFromMessageId`,`shared/ipc/chat.ts:640-657`;`agent-loop-stream-engine.ts:673` 的 `isBranchFirstMessage` 读的就是 `parentSessionId`),账本里没有 `branch` 一个字 | `api.sessions.branch({ sessionId, fromMessageId })` → `api.sessions.send(..., { branchOf })` | 分支是账本结构;A/B 对比、重试、编辑重发都用它;子会话做法让「同一条消息的两种回答」散在两个账本里,列表、检索、标题都要各认一次 |
| 会话种类 | `session-kinds.ts` 登记表:`{ id, allowEdit, allowRetry, stop(session) }`;`chat` 是核心的,`room / work / agent` 由 collab 扩展登记 | `api.sessions.kinds.register(kind)`(builtin 档) | `editAndResend / retry / abort` 的语义按种类分叉,这是 `Session` 命令面的事 |
| 文字文件(12-04) | 清单 `texts: [...]` 列出扩展目录里的 md(给模型看的提示词原文);宿主在激活前把它们读进内存、逐个监听,改了重读并让全部会话的环境重算,读不到就装配失败、报出是哪个文件;根目录依次是环境变量 `ONETHING_NEXT_TEXTS_DIR`(开发泳道 `dev-app.mjs` 指回仓库源文件)、包旁边构建拷来的 `backend-next-texts/`、源码里的包根(`extension/extension-texts.ts`) | `api.texts.get(名字, 占位值?)`,同步;正文里的 `{{名字}}` 按名字填,文件要的值没给或给了文件里没有的值都抛 | 改提示词的字不该要重新打包、重启后端(12-04 用户口径);找文件要分开发、打包、源码三种形态,每只扩展各写一遍就写散了。今天之外会用它的:扩展自带的 skill 正文、渠道回复的固定话术 |
| 权限裁决 | `PermissionDesk`:`Toolkit` 管线里按 `Intent.effects` 授权、发卡、记 grant、等待策略读 `Plan.askPolicy` | 扩展只能 `ToolCall.veto`(否决)或 `api.permissions.ask`(发问) | 安全面;放行权不开放 |
| 协议类 | `Provider` 基类 + `OpenAIChat / OpenAIResponses / AnthropicMessages / Gemini` 四只;能力位 `capabilities.imageOutput` 等由协议类自述,`Run` 只问能力位 | 服务商集合里的类 `extends` 它 | 线格式与流解析是核心库;生图路由靠能力位而不是功能名 |

#### §3.6b 执行体:`RunHandle` 就是原语清单

执行体是替 `Run` 跑一轮的那段代码,登记表 `session/session-run.ts` 的 `RunExecutor { manifest: { id, uses }, drive(handle: RunHandle) }`。它拿到的 `RunHandle` 成员**就是原语清单,一格不多**:

| 成员 | 发哪个阶段 | 备注 |
| --- | --- | --- |
| `plan: Plan` | — | 只读 |
| `view.history()` | `View` | 应用 `hide / replace / compact`,去重账读同一份 |
| `models.stream(request)` | `Request` / `Part` | 记 `request/recipe`,生图按能力位分叉 |
| `toolkit.run(call)` | `ToolCall` | 校验、授权、执行、预算 |
| `recorder` | — | 写账本:`part / toolCall / external`(ACP 记外部执行) |
| `steering.drain() / take()` | — | 原语 steer |
| `ask(request)` | — | 发问,画权限卡 |

拿不到 `Session` / `Ledger` / `Providers` 实例,所以绕不过阶段。清单 `uses: ('view' | 'models.stream' | 'toolkit.run' | 'ask')[]` 是生效矩阵(§4.5)的输入;它与 `drive` 真调了什么是否一致由门 `stage:gate` ④ 用假 handle 记录核对(装载期跑不了 `drive`,所以不是装载失败)。

**只 builtin 档,不开放给第三方**:执行体拿到的是核心对象的集合,开给 `user` 档等于开第二个核心。**封顶 3 只**:`local`(默认 ReAct 循环,核心自带,`session/session-local-loop.ts`)、`acp`(ACP 扩展登记)、将来一只「先规划再执行」;超过先回到本表改设计。协作房间**不是**执行体(每位发言一个 Run,经 `Settle.continue` 串起来,§4.4),goal 续推也不是(包在执行体外,§3.6「续推」行)。「循环可换」在这里兑现:循环是一段把原语串起来的代码,函数体里零阶段调用,换循环不影响任何挂在阶段上的功能;`local` 住核心是因为 `core:gate` 禁止核心 import `extensions/**`,而 `Run` 必须拿得到缺省那只。


### §3.7 生命周期、信任与罚则

五个状态,转移只有六条边;没有「半激活」:`discovered`(名册 / npm 账本 / file: 软链里有它:读清单、校验、定档)→ `loaded`(清单合法、依赖都在、`requires` 的宿主能力都在、没被用户禁用:把 `settings.schema` 交给 `Settings`,契约域名进 `Dispatcher` 惰性表)→ `active`(激活规则命中:`onStartup`(内置缺省)/ `onContract:<域>` / `onScheme:<scheme>` / `onSessionKind:<kind>` / `onTool:<id>` / `onSetting:<key>=true`;`activate(api)` 跑完,10 s 预算)→ `degraded`(熔断账到阈值)/ `inactive`(用户禁用 / 停用 / 热重载前:`registrations` LIFO 撤销 → `onDispose`)。热重载只给 `dev` 档;内置扩展不热重载(改了就 `electron:build` + 「重启后端」)。

三档,由装载来源决定,清单不能自报:

| 档 | 来源 | 拿到什么 | 拿不到什么 | 失败罚则 |
| --- | --- | --- | --- | --- |
| `builtin` | `extensions/builtin-extensions.ts` 名册 | 六个阶段全部字段、四个集合、全部原语 | 核心对象本身(没有 `getSessions()` 这种后门;`extension:gate` 守) | 记 `extension:health` 信号 + 日志;**不自动停用**(内置坏了是产品 bug);连续 3 次同阶段失败后该阶段对这只扩展短路 60 s 再半开 |
| `user` | `<store>/plugins/` 的 npm 账本 | `ExtensionApi<'user'>`:`Plan` 类型里**没有** `systemPrompt / executor / principal / reject` 四格,没有 `View` 阶段;四个集合;原语里没有会话种类与执行体;`sessions.send` 的 `principal` 只能是 `system:<自己的 id>`;`ledger.observe` 只收自己的 `ext/<id>/*` 与去掉正文字段(`text / content / result / args`)的核心记录;`api.host` 不在 | 上述;React 组件 | 沿今天 `PLUGIN_SEVERITY_TABLE`:每轮都跑的挂法(Plan / Request / Part / Settle)三振 → 整只禁用并落盘;用户主动触发的面(契约、壳视图、ToolCall)三振 → 只短路那个面,60 s 半开 |
| `dev` | 设置页 file: 软链 | 同 `user` + 热重载 + 日志到壳 | 同 `user` | 同 `user`,但罚则**不落盘** |

**插件 API 不暴露凭证原文**(今天的规矩不变):`api.models.complete` 替你调模型;`api.fetch` 不替你填钥匙;需要带凭证的第三方请求走 `api.credentials.strategy.register(...)`,策略拿到句柄 `{ provider, apply(request) }`。**一个扩展炸了不拖垮一轮**的机制只有一处:`ExtensionHost.transform / observe` 对每只处理函数 `withBudget(STAGES[stage].budgetMs, signal)` + try/catch,结果进 `StageOutcome`;`Run` 读到的是合并后的数据,永远不会看到异常。

### §3.8 文件布局与代码草图

```
packages/backend/extension/                 核心:扩展宿主
  extension.ts                              入口:export { ExtensionHost, defineExtension, type ExtensionApi, type ExtensionDefinition, type ExtensionManifest, type Tier }
  extension-host.ts                         class ExtensionHost:load / activate / deactivate / transform / observe / exportsOf / list
  extension-api.ts                          createExtensionApi(ext, core, tier):把核心对象包成 api 的各区
  extension-order.ts                        按清单 stages.before/after 做每阶段的拓扑排序
  extension-trust.ts                        档位裁剪规则(类型 + 运行期)
  extension-health.ts                       熔断账(从 plugin-contract-runtime-guard / plugin-contract-health 搬)
  extension-loader-builtin.ts               读内置名册
  extension-loader-package.ts               npm 账本 / file: 软链(从 plugin-loader / plugin-disk-loader 搬)
  extension-client-api.ts                   第二入口:`extensions` RPC 域(列表 / 启停 / 安装 / 健康)
packages/backend/session/session-stages.ts  六个阶段类型 + STAGES 表(§3.3;只有类型与一张表)
packages/backend/extensions/
  builtin-extensions.ts                     名册
  <id>/<id>-extension.ts                    defineExtension({ manifest, activate })
  <id>/<id>-*.ts                            扩展内部文件,只引兄弟与 api
  <id>/__tests__/
packages/shared/extension/manifest.ts       ExtensionManifest 类型(两边共用)
```

```ts
/** packages/backend/extension/extension-host.ts —— 分发(摘 transform;observe 同形但不等结果)。 */
export class ExtensionHost {
  async transform<S extends Stage>(stage: S, data: StageData<S>, ctx: StageCtx): Promise<StageData<S>> {
    let current = freeze(data)
    for (const { ext, fn } of this.ordered(stage)) {                     // 清单 stages 声明的拓扑序,未声明者按名册序殿后
      const outcome = await this.runOne(ext, stage, () => fn(current, ctx))
      if (outcome.status !== 'ok' || outcome.value === undefined) continue  // keep:保持上一只的值
      const patch = pickMutable(stage, outcome.value)                    // 运行期再筛一次:只合可改字段(类型之外的第二道)
      current = freeze(merge(stage, current, patch))                     // Appendable 字段追加,其余覆盖
      this.recorder?.stageChanged(ctx.runId, stage, ext.id, Object.keys(patch))
    }
    return current
  }
  observe<S extends Stage>(stage: S, data: StageData<S>, ctx: StageCtx): void {
    for (const { ext, fn } of this.ordered(stage)) ext.queue.push(() => this.runOne(ext, stage, () => fn(data, ctx)))   // 每只扩展一条队列,不阻塞 Run
  }
  private async runOne(ext, stage, fn): Promise<StageOutcome> {
    const spec = STAGES[stage]
    if (this.health.isShorted(ext.id, stage)) return { id: ext.id, status: 'skipped', ms: 0 }
    const t0 = performance.now()
    try {
      const value = await withBudget(spec.budgetMs, fn)
      this.health.ok(ext.id, stage)
      return { id: ext.id, status: 'ok', value, ms: performance.now() - t0 }
    } catch (err) {
      this.health.fail(ext.id, stage, err)                                // §3.7 罚则在这里判
      if (spec.onFail === 'veto') return { id: ext.id, status: 'error', value: VETO(err), ms: performance.now() - t0 }   // 只有 toolCall.before
      this.log.warn('extension stage failed', { ext: ext.id, stage, err })
      return { id: ext.id, status: err instanceof BudgetExceeded ? 'timeout' : 'error', ms: performance.now() - t0 }
    }
  }
}

/** packages/backend/extensions/builtin-extensions.ts —— 名册;同阶段的先后由各清单的 stages 声明,名册序只是缺省。 */
export const BUILTIN_EXTENSIONS: readonly ExtensionDefinition[] = [
  usageExtension, quotaExtension, agentsExtension, variableExtension, skillsExtension, projectDirExtension, todoExtension, scratchpadExtension,
  goalExtension, compactionExtension, voiceExtension, imageExtension, mcpExtension, acpExtension, collabExtension,
  searchExtension, noteExtension, musicExtension, petExtension, ambientExtension, practiceExtension, schedulerTasksExtension,
  tocExtension, turnEvaluationExtension, evalExtension, titleExtension, translateExtension, gatewayExtension,
]
```

### §3.9 与今天插件系统的关系

拍定是「合并成一套」,所以今天的插件系统不是被删掉,是**降成宿主的一种装载器 + 一张 API 映射表**:

| 今天 `CorePluginAPI` 成员(`plugin-api-types.ts`) | `ExtensionApi` 对应 | 备注 |
| --- | --- | --- |
| `registerTool` | 工具集合 `api.tools.register(new PluginTool(def))` | 效果固定 `plugin_exec`,与今天同 |
| `on(eventType, handler)` | `api.ledger.observe` + 契约信号 | 今天订的是总线事件;账本记录是超集 |
| `steer / followUp / sendMessage / sessions.peek / list / isIdle` | `api.sessions.*`(原语调用面) | 三态投递矩阵不变 |
| `llm.complete` | `api.models.complete` | 30 s / 60 s 限速不变 |
| `resources.read / do` | `api.resources.read / do` | 30 s 不变 |
| `registerCommand` | 壳视图集合的 `commands` | 壳渲染命令面板 |
| `registerPromptContextProvider` | `transform('plan')` 往 `prompt.turn` push,预算就是 `STAGES.plan` 的 2 s(今天的 5 s 特例取消:它是每轮首字时延的一部分,第三方段落要么在 2 s 内算出来,要么先算好放 `api.storage` 再 push) | 熔断车道并入 §3.7 |
| `beforeContextCompact` / `afterAssistantResponse` | `api.ledger.observe`(`session/compacted` 前后各一条记录)/ `observe('settle')` | — |
| `interceptInput` | 删:用户消息原文不可改;要让模型看到不同的文本用 `transform('view').replace`(builtin);要「自己答、不走模型」用 `Plan.executor`(builtin) | 第三方今天的 `interceptInput` 零生产用户 |
| `interceptToolCall / interceptToolResult` | `transform('toolCall.before')`(`veto`)/ `transform('toolCall.after')`(`result`) | 预算与 fail-closed 逐字沿用 |
| `registerSkillRoot` / `registerIMConnector` / `registerSearchProvider` / `registerDeepLinkAction` | `api.extensions.use('<id>')` 的 exports(skills / gateway / search / deeplink 都是扩展,exports 标 `public`) | — |
| `registerRequestHandler / registerWorkspacePanel / registerUiSlot` | 壳视图集合(描述树)+ `plugins.request` 域 | React 壳在 P7 开始渲染 |
| `events.emit` | `api.signals.emit`(信号必须在契约里声明) | 裸字符串事件名归零 |
| `settings.get / onChange`、`store / storage`、`scheduler`、`onDispose` | 同名工具性成员 | — |
| `theme.updateBackground` | `api.extensions.use('theme')` | theme 成扩展 |
| `ui.notify / toggleSidebar / openWorkbench`、`status.show / clear` | `api.shell.notify / layout / status`(经信号到壳核心) | — |
| `registerCredentialStrategy` | `api.credentials.strategy.register` | 原文不出核心 |

`PLUGIN_DEFERRED_REGISTRIES` 五条的归宿:`ai-provider` → 服务商集合对 `user` 开放(登记只影响新 Run);`variable-provider` → `Plan.prompt`(有撤销);`permission-capability` → **仍不开**(效果表是安全面);`post-trigger` → `observe('settle')` 对 `user` 开放(observe 不阻塞,坏触发器拖不垮回合);`background-job` → `api.schedule`(已开)。表删掉。18 个 `PLUGIN_SCOPE_FAMILIES` 与罚则表保留为 `extension-health.ts` 里 `user` 档的罚则。

### §3.10 今天 → 目标的搬家表

| 今天 | 目标 | 处置 |
| --- | --- | --- |
| `plugin/plugin-manager*.ts`、`plugin-loader.ts`、`plugin-disk-loader.ts` | `extension/extension-loader-package.ts` + `ExtensionHost.load/activate` | 搬 + 改写 |
| `plugin-contract/plugin-contract-policy.ts`(scope 家族、罚则)、`plugin-contract-runtime-guard.ts`、`plugin-contract-health.ts`、`plugin-prompt-context-breaker.ts` | `extension/extension-health.ts` | 并 |
| `plugin/plugin-api.ts`、`plugin-api-builder.ts`、`plugin-api-types.ts` | `extension/extension-api.ts`(按 §3.9 表映射;旧 `CorePluginAPI` 以适配层保留到 P7 末) | 改写 |
| `plugin-contract-policy.ts` `PLUGIN_DEFERRED_REGISTRIES` | 删 | 删 |
| `agent-loop/agent-loop-triggers.ts`、`agent-loop-trigger-manager.ts`、`backend-assemble-engine.ts:304-320` `registerBuiltinTriggers` | 三只触发器各进自己的扩展的 `observe('settle')` / `transform('settle')` | 删 + 搬 |
| `agent-loop/agent-loop-engine-ports.ts` 六端口 + `backend-assemble-engine.ts:227-277` 填端口 | `Plan` 的可改字段(router / agentBinding / pluginIntercept.input)、原语(会话种类、执行体、steer) | 删 |
| `engine/engine-agent-loop-runtime-adapters.ts`(goal / scratchpad 适配器)+ `agent-loop-runtime-turn.ts:87-290` 瞬态尾块 | `Plan.prompt.ephemeral` + `Settle.continue` | 删 |
| `engine/prompt/engine-system-prompt.ts:253-259` 五源硬接、`prompt/prompt-builder.ts` 段落表、`prompt/prompt-fragments.ts` 登记表 | `Plan.prompt.system / turn`;`PromptComposer` 只读 `Plan.prompt`;段落各回自己的扩展 | 改写 + 搬 |
| `toolkit/toolkit-tier-catalogs.ts:131-195` 硬编码表、`toolkit/builtin/toolkit-builtin-{goal,search,variable,practice}.ts` | 工具集合;分档目录只剩六只真核心工具的 tier 表 | 搬 + 改写 |
| `toolkit-runner.ts` 的 `interceptor` 端口(`beforePlan` / `afterApply`) | `transform('toolCall.before')` / `transform('toolCall.after')` | 改写 |
| `resource/resource.ts:223-280` 硬挂、`resource-{todo,music,pet,ambient,mcp}-provider.ts` | 资源集合;provider 各回自己的扩展 | 搬 |
| `http-server/http-server-client-api-roster.ts`(约 47 个域,387 行) | 契约集合;核心自己的域(`session`、`settings`、`extensions`、`logs`、`memory`、`backend`)留一张小名册 | 改写 |
| `agent-loop/agent-loop-message-sources.ts`、`agent-loop-turn-principal.ts:55` | `send` 的 `source: 'ext:<id>'` + `Plan.principal` | 删 |
| `permission/permission-enforcement.ts:185-233` 按功能挑桥、`permission-sandbox-roots.ts:21` | `Plan.askPolicy` + 沙箱根经 note 扩展的 exports | 改写 |
| `backend-host-ports.ts` 15 格 + 三处宿主表 | `api.host.*`(读 v2 §F 的 `HostServices`) | 改写(P6) |
| `backend.ts` 里每只功能的子系统构造与 `own()` | 各扩展的 `activate` + `api.onDispose` | 搬(P2 / P3) |
| `scheduler/scheduler-user-task-service.ts` | `extensions/scheduler-tasks/` | 搬 |
| 插件 `contributes.panels / uiSlots` + `UI_ANCHORS` 七锚点 | 壳视图集合的锚点表(七锚点 + 五类) | 扩 |

---
## §4 验证:陌生功能与现有功能

### §4.1 结论

扩展面不是从功能清单推导的,所以本节只做**验证**:先拿六个今天完全没有的功能写一遍(§4.3),再拿今天的 27 个功能逐只对照(§4.4),最后把功能 × 执行体的生效关系列成矩阵(§4.5)。验证的判据是 **diff 形状**(§4.2),不是「写不写得出来」—— 写不出来的治法固定为「给某个阶段加一个可改字段」或「加一个核心原语」,两者都是核心的一笔、diff 里不出现功能名;**不允许**的治法是加一个以功能命名的点。六个陌生功能里四个核心零改,两个要动核心:`branch` 是**新账本结构**(P1 级的一笔,不是开命令面),`reject` 是 `Plan` 加一格。审稿人另提的三个陌生功能(流中中止、换家重试、发送前确认)的归属写在 §4.3 末。

### §4.2 判据:diff 形状

一个功能「用扩展写出来了」当且仅当它的 diff 同时满足:

| # | 判据 | 门 |
| --- | --- | --- |
| ① | 功能目录(`extensions/<id>/`、`src/extensions/<id>/`、`shared/contract/<id>.ts`)之外只有:后端名册 +1、壳名册 +1、层次表 +1 | `extension:drill`(临时 worktree 里加一只虚构扩展,断言目录外只动这几处) |
| ② | 核心零 diff;若非零,改动只落在 `session/session-stages.ts`(阶段类型加一个可改字段 + `STAGES` 表)或原语文件(`session/session-*.ts` 加一个方法)+ 本篇 §3.3 / §3.6 表 +1 行,且改动里不出现任何扩展 id 或功能名 | `core:gate`;②的笔单独成笔(§8 ②) |
| ③ | `activate` 里每只 transform 的返回类型是 `Patch<该阶段>`,通不过 `tsc` 就是它想改类型上没开放的字段 | `typecheck` |
| ④ | 录像重放逐字节相同,或差异在白名单里说明 | `behavior:replay` |

### §4.3 六个陌生功能

每个写:用了哪些阶段 / 集合 / 原语、diff 落在哪、核心要不要改。

| # | 功能 | 怎么写 | 核心 |
| --- | --- | --- | --- |
| ① | **每轮回复自动翻译成英文** | `observe('settle')`:拿 `lastAssistant` → `api.models.complete({ purpose: 'translate' })` → `api.ledger.append(sessionId, { type: 'ext/translate/result', data: { messageId, text } })`;契约 `translate`(`queries.get`、`commands.toggle`、`events.changed`);壳 `seams: [{ when: r => r.type === 'ext/translate/result', render: TranslationSeam }]`;设置 `translate.target`。原文不动 | **零改** |
| ② | **调用工具前让另一个模型审一遍** | `transform('toolCall.before')`:把 `toolId + args + 最近几条 View` 交 `api.models.complete({ purpose: 'tool-review' })`,答「危险」就返回 `{ veto: { reason } }`,否则 `undefined`;30 s 预算,超时 = veto(fail-closed);审的结论记 `ext/tool-review/verdict`。参数改不了(类型上没有),放行权仍在 `PermissionDesk`。ACP 下只能审到回到 onething 的那部分调用(§4.5「部分」) | **零改** |
| ③ | **对话中实时统计花费** | `observe('request.after')`:`usage` × 扩展自带价格表(设置 `cost.prices`)→ `api.ledger.append({ type: 'ext/cost/request', data: { usd } })` + 信号 `cost.updated`;壳 `panels.header` 一行读数、`fold` 累加;`api.models.complete` 的用量从 `ext/…` 记录的 `auxiliary-model/result` 观察到 | **零改** |
| ④ | **会话自动分叉对比两个模型** | `api.ledger.observe` 看到 `user/message` 且设置 `compare.enabled` → `api.sessions.branch({ sessionId, fromMessageId })` → `api.sessions.send(sessionId, { text, branchOf, providerId: B, modelId: B, suppress: ['ext:title', 'ext:compare'] })`;壳 `tiles` 一只并排视图读两条分支。**要**原语 `branch`,而它今天不存在(今天的「分支」是另开一个子会话,`SessionMeta.parentSessionId`),所以是账本新记录类型 + 投影按分支折 + 壳消息流认分支的一笔(§3.6) | **加原语**:`branch/created` 记录 + 消息带 `branchId` + 投影 + 壳;P1 级 |
| ⑤ | **发给模型前脱敏、回复里还原**(API key / 手机号换占位) | `transform('view')`:对 `messages` 里命中正则的内容写 `replace[id]`;`transform('part.end')`:把回复里的占位换回原文;映射表存 `api.storage`(不落账本);`View` 是 builtin 档,所以第三方做不了「改模型看到的历史」—— 这是刻意的 | **零改** |
| ⑥ | **按会话预算封顶,超了拒发** | `transform('plan')`:读 `ext/cost/*` 投影,超了 → `{ reject: { reason: 'budget' } }`;核心 `Run` 看到 `reject` 就写 `run/rejected` 并以具名错误结束,壳在气泡上画。**要** `Plan` 加一格可改字段 `reject?: { reason }`。注意它拒的是「这一轮」:用户消息已经入账(`Plan` 在 `user/message` 落账之后才跑),拒发后那条消息留在账本里、标成被拒 | **加字段**:`Plan.reject` + §3.3 表 +1 行 |

两处核心改动都通过了判据 ②:`branch` 是账本结构,`reject` 是 Plan 阶段的一个通用结果,两者的 diff 里都没有「compare」「budget」。**⑥ 暴露了一条规律**:凡「拒绝继续」的能力(拒发、拒工具)在类型上都是「只能否决、不能放行」的字段(`Plan.reject`、`ToolCall.veto`),这与 §3.4「能短路的只有显式字段」一致。

**审稿人另提的三个陌生功能**(10-10):⑦ 「流中检测敏感词当场中止回复」—— `observe('part.chunk')` 命中 → `api.sessions.abort(sessionId, { reason })`(原语调用面新加的一格,§3.5;BU 档都能用,记 `run/aborted { by: 'ext:<id>' }`),核心加一个方法。⑧ 「请求失败自动换一家服务商重试」—— 这是**执行体的职责**,不是扩展面:`Plan` 加一格 `fallbackProviders?: string[]`(可改,agents / 用户设置都能填),`local` 执行体在 `models.stream` 抛服务商错误时按它换家重发同一请求并记 `request/retried`;第三方只能填这一格,不能自己重试。⑨ 「发送前确认框 / 展开 `@file` 后让用户看一眼」—— **不支持,明文写死**:扩展面从 `user/message` 入账之后开始(`Plan` 是第一个阶段),入账前的交互归壳(composer 是壳核心,壳扩展可以在 `composer.actions` 锚点加按钮,但发送动作本身不开钩子)。

### §4.4 现有功能逐只验证

列「今天的挂法」摘自附录 A(b-features 盘点)。「核心」一列只有三种答案:零改 / 原语(§3.6 已列)/ 字段(§3.3 已列)。

| 功能 | 用什么 | 核心 |
| --- | --- | --- |
| 标题生成 | `observe('settle')`(`isFirstInSession ∥ isFirstInBranch` 且 `suppress` 不含 `'ext:title'`)→ `api.models.complete({ purpose: 'title' })` → `api.sessions.rename`;契约 `title.generate` 给界面手点 | 零改 |
| goal / 续推 | `transform('settle')` 返回 `{ continue }`;`observe('request.after')` 读 usage → 超预算 `api.sessions.steer`;`transform('view')` 折叠被取代的 drive;`transform('plan')` 对 `source: 'ext:goal'` 写 `askPolicy`;`goal` 工具 `visibleIn` 读 `scene.session.ext.goal`;账本 `ext/goal/*` | 原语:steer、上下文更新 |
| 协作 / 房间 | 会话种类 `room / work / agent`(改 `editAndResend / retry / abort` 语义、禁 `executor: 'acp'` 与 `branch`);**每位发言一个 Run**:`transform('plan')` 按本轮发言人写 `providerId / modelId / principal`(验 drive token)、`systemPrompt: { mode: 'replace' }`、`askPolicy: { wait: 'forever' }`;`transform('view')` 房间投影;`transform('settle')` 协调器点下一位 → `continue: { source: 'ext:collab', meta: { speaker } }`;四只工具自登记;信号 `collab:*`、记录 `ext/collab/*`。不需要自己的执行体:`Plan` 是单模型形状,一轮一位正好 | 原语:会话种类、续推 |
| 上下文压缩 | `transform('view')`(builtin,30 s 预算):读上一次 `request.after` 记下的用量 / 窗口 → 到阈值调 `api.models.complete` 摘要 → 返回 `compact: { throughMessageId, summary }`,核心写 `session/compacted` 并切片 —— 与今天 `beforeTurn`(`engine/engine-agent-loop-stream-runtime.ts:657`)同一落点,同步、在下一次请求之前,不会先发一次超窗请求;`transform('plan')` 写 `maxTokens`;手动压缩命令走 `api.sessions.compact`;设置 `chat.contextCompact*` | 原语:compact(字段 `View.compact` 已列) |
| steer / follow-up | 原语本身 | — |
| 笔记 | 资源集合;`api.extensions.use('search').registerRetriever(notesRetriever)`;沙箱根经 exports `noteRoots()` 由核心 `PermissionDesk` 读(note 扩展的 exports 标 `public`,核心读的是「登记过的根提供者」不是 note) | 零改(沙箱根提供者登记是 `permissions` 的一个工具性成员 `api.permissions.registerRoots`) |
| 音乐 / 电台 / 环境 | 资源集合 `music:` / `ambient:`;`api.sessions.send(..., { source: 'ext:music', suppress: ['ext:title'], principal: 'system:music' })`;`transform('plan')` 对 `source: 'ext:music'` 写 `askPolicy: { unanswered: 'reject' }`;`api.extensions.use('pet').createHostVoice()`;`api.host.speechOutput`;壳视图(播放在壳) | 零改 |
| 宠物 | 资源 `pet:`;`api.ledger.observe` 取时刻;`api.models.complete({ purpose: 'pet-moment' })`;契约 `pets`;壳视图 | 零改 |
| 检索 | `search` 工具;`api.ledger.observe` 做索引投影;清单 `workers: ['search-index-worker.ts']`(构建配方读清单打包);exports `registerRetriever` 标 `public`;设置热换 Worker 在 `api.settings.onChange` 里 | 零改 |
| 待办 / 草稿纸 / 练习 / 项目目录 / deeplink / 技能 / 变量板 / agents | `transform('plan')` 往 `prompt.system / turn / ephemeral` push;工具集合;资源集合;契约;`api.ledger.observe`(`session/deleted`);agents 另写 `providerId / modelId / thinking / askPolicy` | 零改 |
| ACP / 外部 agent | 执行体 `api.runs.registerExecutor('acp', …)`(`drive()` 里经 `RunHandle` 记 `external/execution`、把 agent 的工具调用交 `toolkit`、`steering.take()`);`transform('plan')` 对 acp 会话写 `executor: 'acp'`;契约两域(host-mcp 命令标 `auth: 'bridge'`);`api.permissions.ask` 带 `choices` | 原语:执行体、steer |
| MCP | 工具集合动态登记 / 撤销 + `aliases`;资源 `mcp:<server>`;`api.permissions.ask`(elicitation 自动进降级桥);已知服务器表在扩展里 | 零改 |
| 权限卡 / 交互 | 原语;功能各自经 `Plan.askPolicy` 声明等待策略 | — |
| 生图 | 协议类能力位 `capabilities.imageOutput` + `override streamImage()`;`transform('part.end')`:data URL → `api.storage.blobs`;契约 `media` | 原语:协议类 |
| 触发器 / 定时任务 | `api.schedule.register`;`api.sessions.send(..., { principal: 'system:scheduler' })` | 零改 |
| 语音 | `transform('plan')`:`flags.voice` + voice 段(`when: ctx.flags.voice`);`transform('part.end')`:`annotations.speak`;`api.host.speechOutput`;契约 `voice`。流式 chunk 不可改,所以「边流边说」靠壳按 `annotations.speak` 分句,不再在合批器里合并 `voiceSpeakText` | 零改(行为差异进白名单:合批器不再碰语音字段) |
| 额度 / 用量账本 | `observe('request.after')`(usage、responseHeaders);`api.ledger.observe` 读 `auxiliary-model/result`;信号 `provider.quota` | 零改 |
| TOC / 回合评估 / eval | `observe('settle')`;`observe('request.before')` 拿请求快照(取代 `promptCapture`);eval 回放 = 用 `fakeProviders` 的 `assembleBackend` 跑真 `Run` | 零改 |
| gateway | `api.ledger.observe`(渠道消息经 `api.sessions.send` 进门)、远程审批经 `api.permissions` 的信号、契约 `channels`、清单 `requires: ['gatewayLifecycle']`、exports `registerConnector` | 零改 |
| 插件管理器(安装 / 市场) | **不是扩展**:它是 `ExtensionHost` 的装载器那一半 + `extensions` RPC 域 | — |

27 只里 3 只是原语本身(steer、上下文更新、权限卡),其余 24 只全部只用 §3.3 的六个阶段、§3.5 的四个集合与 §3.6 的原语写出来,没有一只需要新字段。与第一稿的差别:第一稿为这 27 只补了 26 个点;这一稿 27 只零补,陌生功能六只补两条,两条都不是功能名。

---

### §4.5 生效矩阵:功能 × 执行体

阶段由原语发(§3.3),所以「功能 X 在执行体 Y 下生效吗」不用读循环:X 的清单说它挂了哪些阶段,Y 的清单说它 `uses` 哪些原语,两者相交就是答案。三档:**生效** / **部分**(执行体只把一部分调用交给那只原语)/ **不适用**(执行体不用那只原语)。这张表由脚本 `bun run stage-matrix` 从两份清单生成到 `docs/architecture/stage-matrix.md`(「部分」由执行体清单的 `uses` 条目标 `partial: true` 自述),`stage-matrix:check` 守它与代码一致;壳按它决定显示「外部」「部分审查」这类字样。下面是手算的一份,施工时以生成的为准。

| 功能(挂的阶段) | `local`(view · models.stream · toolkit.run) | `acp`(toolkit.run 为 `partial`:Claude Code 自己跑 Bash,回到 onething 的只有 fs / terminal / permission 请求,`acp-integration-2026-09.md`) | 「先规划再执行」(同 local,多调几次 models.stream) |
| --- | --- | --- | --- |
| ① 自动翻译(Settle) | 生效 | 生效 | 生效 |
| ② 工具调用前审一遍(ToolCall) | 生效 | **部分**:只审 fs / terminal 那部分;壳显示「部分审查」 | 生效 |
| ③ 实时花费(Request.after) | 生效 | 不适用:模型在外部进程调 —— 壳显示「外部」 | 生效(规划那几次也计) |
| ④ 分叉对比(账本 observe + branch) | 生效 | 生效 | 生效 |
| ⑤ 脱敏 / 还原(View + Part) | 生效 | 不适用:历史与回复都在外部 —— ACP 的安全边界要单独讲 | 生效 |
| ⑥ 预算拒发(Plan.reject) | 生效 | 生效 | 生效 |
| ⑦ 流中中止(part.chunk + abort) | 生效 | 不适用(没有我们的流) | 生效 |
| ⑧ 换家重试(Plan.fallbackProviders) | 生效 | 不适用 | 生效 |
| 协作房间(每位一个 Run,Plan / View / Settle) | 生效 | 不适用:房间会话种类不允许 `executor: 'acp'` | 生效 |
| goal 续推(Settle.continue) | 生效 | **生效**(续推在执行体外) | 生效 |

「不适用」不是缺口:它们都是那只执行体**没有用对应原语**的直接结果。「部分」是执行体自述的,矩阵与壳都照它显示。矩阵里若出现「应生效而没生效」,那是执行体绕过了原语,`RunHandle` 之外拿不到核心对象(§3.6b),所以在类型上做不到。

---
## §5 服务商、工具、提示词来源怎么交给扩展

### §5.1 结论

三样东西今天都已经有「核心读表」的形状(服务商两张名册、工具目录、五只 `PromptSource`),差的只是「谁往表里写」:今天是核心自己写死,目标是服务商与工具由扩展经集合登记、提示词段落由扩展在 `Plan` 阶段 push。服务商沿用 v2 §A 的类结构(基类 → 四只协议类 → 每家一个子类,一家的全部能力在它的类上),**名册变成集合**:一只扩展登记一家或几家。

### §5.2 服务商

- 核心里留:`provider/provider.ts`(`Provider` 基类、`HttpProvider` 模板方法)、`provider/protocols/{openai-chat,openai-responses,anthropic-messages,gemini}-provider.ts` 四只协议类、`ProviderRegistry`(`register(cls)` / `get(id)` / `list()`,只在新 Run 解析时读)、`provider-call/`(跑一次对话、辅助模型)。**核心里没有任何一家的名字**(`provider:gate` 从「某家 id 不出自己目录」改成「某家 id 不出 `extensions/provider-<id>/`」)。
- 扩展:`extensions/provider-openai/provider-openai-extension.ts`:

```ts
export const providerOpenAiExtension = defineExtension({
  manifest: { id: 'provider-openai', version: '1.0.0', settings: { key: 'ai.providers.openai', schema: OPENAI_SETTINGS_SCHEMA } },
  activate(api) {
    api.providers.register(OpenAIProvider)          // class OpenAIProvider extends OpenAIResponsesProvider { … }
  },
})
```

  一家一只扩展还是几家一只(`provider-openai-family` 登记 openai + codex)由目录决定,审的人看名册就知道;壳的 i18n 名字进壳半边(`provider-openai-shell.ts` 只有两行名字,没有组件)。
- `provider:drill` 改成断言:新加一家 = `extensions/provider-<id>/` 一个目录 + 名册一行 + 壳名册一行。
- 第三方服务商(`user` 档):同一个 `register`,但类必须 `extends` 四只协议类之一(类型上 `register` 的参数是 `typeof HttpProvider` 的子类),不能自带网络层;凭证经 `Credentials` 句柄,原文不出核心。

### §5.3 工具

- 核心里留:`toolkit/` 的管线、`Tool` 抽象类与家族基类、`Catalog`、`resolveScene`,以及**真核心工具**(`bash / edit / read / write / time / ask_user`;它们在三档目录表里按 tier 取舍,表只剩这六行)。
- 其余工具(`goal`、`search`、`variable`、`practice`、`task`、`web_*`、协作四只、MCP 工具、插件工具)各回自己的扩展,经工具集合登记;工具面 = 全部 `visibleIn(scene)` 为真的;`Scene` 带 `session.ext`(扩展账本记录的投影)所以 goal 工具的 `visibleIn` 读 `scene.session.ext.goal?.status === 'active'`,核心不认识 goal。
- 工具的 `prompt`(随工具面进出的说明)不变;`aliases` 给模型看短名。

### §5.4 提示词来源

- 核心里留:`PromptComposer`(读 `Plan.prompt` 三桶:过滤 → 排序 → 渲染;`system` 静态前缀、`turn` 落账尾块、`ephemeral` 只记 hash)、`ContextUpdate`(去重账)、固定的 `context-update-convention` 说明段、`toolkitPromptSource`(它读工具面,是核心的)、`workspace-rules`(`agents-md`)。
- 五只来源拆成 `transform('plan')` 里的 `prompt.*.push(...)`:`builtinPromptSource` 的段落表按段落归属各回扩展(`voice` → voice、`todo` → todo、`skills` → skills、`active-project / known-projects` → project-dir);`variableBoardSource` → variable 扩展;`pluginPromptSource` → 第三方同样在 `Plan` 阶段 push(`user` 档单独 5 s 预算);`promptFragments` 登记表删(零登记者)。
- 段落顺序:`Appendable` 按 push 顺序,push 顺序 = 清单 `stages.plan` 声明的扩展顺序;工具段落固定在扩展段落之后、第三方段落最后(核心排,不用 `order` 整数)。`system` 通道同一 agent 的所有会话逐字相同这条规矩由类型守:`SystemSegment.render()` 不收 session(`stage:gate` ③)。

---
## §6 一轮对话的新形状

### §6.1 结论

一轮是 `Run.execute()` 一只方法:选执行体、把原语句柄交给它、收场;六个阶段里 `Plan / Settle` 由它发,`View / Request / Part / ToolCall` 由对应的原语发,**执行体(循环)的函数体里零阶段调用** —— 所以循环是可换的内置件(默认 ReAct、ACP),换循环不影响任何挂在阶段上的功能;协作房间不是循环,是每位发言一个 Run。今天 `CoreStreamEngine`(`agent-loop/agent-loop-stream-engine.ts`,1358 行)+ `ProductStreamEngine`(`engine/engine-stream-dispatcher.ts`)+ `engine/stream/engine-stream-executor.ts` + `engine/stream/engine-agent-loop-executor.ts`(1242 行)+ `agent-loop/agent-loop-runner.ts`(897 行)五层里的功能胶水(标题、goal、压缩、生图、语音、MCP、技能、agent、用量、额度)全部变成扩展在各自阶段上做的事,循环里只剩**顺序**。命令拿到真实结果(v2 §B 的 `Session.send()` 返回 `{ messageId, runId }`,忙时 / 被拒当场抛具名错误);上下文更新由 `Plan.prompt.turn` 贡献、核心的 `ContextUpdate` 去重落账、请求正文从落账的那条记录渲染 —— 账与模型眼睛同源这条结论沿用 v2,**并且** `View` 变换过的历史同时喂 `visibleContextBlocks()`,所以 goal 折叠这类改写也不会让账与眼睛分叉。

### §6.2 对象模型

沿 v2 §B.2(`Sessions` / `Session` / `Ledger` / `Projection` / `Run` / `ModelView` / `ContextUpdate` / `Recorder` / `PermissionDesk`;v2 的 `ToolLoop` 成了内置执行体 `local`),变化只有三处:

| 对象 | 变化 |
| --- | --- |
| `Session` | `kind` 的合法值与 `editAndResend / retry / abort` 的语义读会话种类登记表;`compact(summary)`、`branch({ fromMessageId })`、`steer` 是核心原语,策略在扩展 |
| `Run` | 构造后先 `transform('plan')` 得到 `Plan`;按 `plan.executor` 取登记的执行体(`local` 是核心自带的那只)并把 `RunHandle`(原语清单)交给它;`Plan / Settle` 两个阶段由 `Run` 自己发,其余四个由原语发,执行体的函数体里零阶段调用;`Settle.continue` 要求续推时经 `Session.send({ source, continuationOf })` 起新 Run(包在执行体外,对任何执行体都能续),封顶 50 次 / 链 |
| `ModelView` | `history()` 里发 `transform('view')` 得到 `hide / replace` 补丁并应用,`visibleContextBlocks()` 读补丁后的历史;执行体经 `RunHandle.view` 调它 |

### §6.3 代码草图:小循环

```ts
/** packages/backend/session/session-run.ts —— 一轮。六个阶段按固定顺序出现,别的地方不跑阶段。 */
export class Run {
  constructor(private readonly session: Session, private readonly userMessage: ChatMessage, private readonly deps: SessionDeps) {
    this.view = new ModelView(session.projection())
    this.recorder = new Recorder(session.ledger, this.id)
  }

  async start(): Promise<{ messageId: string; runId: string }> {
    this.recorder.runStart(this.userMessage.id)
    void this.execute().catch(err => this.recorder.runError(err))
    return { messageId: this.userMessage.id, runId: this.id }
  }

  private async execute(): Promise<void> {
    const { stages } = this.deps
    const plan = await stages.transform('plan', this.basePlan(), this.ctx())                               // 阶段 1:由 Run.start 发
    if (plan.reject) { this.recorder.runRejected(plan.reject); throw new RunRejectedError(plan.reject) }
    const executor = this.deps.executors.get(plan.executor)                                               // 原语:执行体('local' 也是登记的一只)
    await executor.drive(this.handle(plan))                                                                // 循环在这里面;它的函数体里零阶段调用
    const settle = await stages.transform('settle', this.baseSettle(plan), this.ctx())                     // 阶段 6:由 Run.end 发,任何执行体都过
    this.recorder.runEnd(settle.outcome)                                                                   // run/end 落账 → api.ledger.observe 的人看到
    stages.observe('settle', settle, this.ctx())
    if (settle.continue && settle.continuationCount < MAX_CONTINUATIONS)                                   // 续推包在执行体外:起下一个 Run,对 ACP / 房间同样能续
      await this.session.send({ text: settle.continue.text, source: settle.continue.source, meta: settle.continue.meta, continuationOf: this.id })
  }

  /** 交给执行体的句柄:成员 = 原语清单,一格不多;拿不到 Session / Ledger / Providers。 */
  private handle(plan: Plan): RunHandle {
    return {
      plan,
      view: this.view,                       // ModelView:history() 发 View
      models: this.deps.models.forRun(this), // models.stream():发 Request / Part,记 recipe
      toolkit: this.deps.toolkit.forRun(this),   // Toolkit.run():发 ToolCall
      recorder: this.recorder,               // 写账本
      steering: this.session.steering(this.id),
      ask: this.deps.permissions.askFor(this),
    }
  }
}

/** packages/backend/session/session-local-loop.ts —— 默认循环(核心自带的执行体 'local'):只串原语,零阶段调用。 */
export const localExecutor: RunExecutor = {
  manifest: { id: 'local', uses: ['view', 'models.stream', 'toolkit.run'] },
  drive: async (h) => {
    const history = await h.view.history()                                                                 // 原语:折历史(里面发 View,应用 hide / replace;去重账读同一份)
    const prompt = h.view.compose(h.plan, history)                                                         // system 桶 / turn 桶(落账 context/turn-update)/ ephemeral 桶(只记 hash)
    for (let i = 0; ; i++) {
      const response = await h.models.stream(buildRequest({ index: i, plan: h.plan, prompt, history, tools: h.toolkit.surface(h.plan.scene) }))   // 原语:调一次模型(里面发 Request before/after 与 Part,生图按能力位分叉)
      if (response.finish !== 'tool_calls') break
      for (const call of response.toolCalls) history.push(toolResultMessage(call, await h.toolkit.run(call)))   // 原语:执行一次工具含授权(里面发 ToolCall)
      for (const steer of h.steering.drain()) history.push(userMessage(steer))                              // 原语:steer
    }
  },
}

/** packages/backend/provider-call/provider-call-stream.ts —— 原语 models.stream(RunHandle.models.stream 就是它)。Request / Part 两个阶段只在这里发。 */
export async function stream(base: RequestBefore, run: RunCtx): Promise<StreamResponse> {
  const request = await run.stages.transform('request.before', base, run.ctx)                             // 阶段 3(before):只有 params 可改
  run.recorder.recipe(request)                                                                            // 指纹盖渲染后的正文
  const sink: StreamSink = {
    chunk: (part, chunk) => { run.recorder.chunk(part, chunk); run.stages.observe('part.chunk', { ...part, chunk }, run.ctx) },
    end: async (part) => { const final = await run.stages.transform('part.end', part, run.ctx); run.recorder.part(final) },   // 阶段 4(end):content / annotations
  }
  const provider = run.providers.get(request.providerId)
  const response = provider.capabilities.imageOutput && wantsImage(request) ? await provider.streamImage(request, sink) : await provider.streamTurn(request, sink)
  run.stages.observe('request.after', { ...request, usage: response.usage, responseHeaders: response.headers, finish: response.finish }, run.ctx)   // 阶段 3(after)
  return response
}
```

读法:`execute()` 十行,`handle()` 七行,默认循环 `drive` 八行且**没有一行 `stages.*`**,`models.stream` 十行;六个阶段各在哪只原语文件里一目了然(`Plan / Settle` 在 `session-run.ts`,`View` 在 `session-model-view.ts`,`Request / Part` 在 `provider-call-stream.ts`,`ToolCall` 在 `toolkit-runner.ts`)。换执行体 = 换 `drive` 这八行的串法,阶段不动。扩展对这些的全部影响力就是六只阶段类型上没有 `readonly` 的那些字段;循环不认识 goal、压缩、语音、生图。`MAX_CONTINUATIONS = 50`(E8)。

### §6.4 时序图:发一条消息(标出每个阶段谁在用)

```mermaid
sequenceDiagram
  participant UI as ChatStore(壳)
  participant API as session-api
  participant S as Session
  participant EH as ExtensionHost
  participant L as Ledger
  participant R as Run
  participant X as 执行体(local / acp)
  participant V as ModelView(原语)
  participant M as models.stream(原语)
  participant P as Provider(服务商集合)
  participant TK as Toolkit(原语)
  UI->>API: commands.send({sessionId, text, messageId})
  API->>S: sessions.get(id).send(input)
  S->>L: append(user/message)
  L-->>EH: ledger.observe  [search 索引 · pet · compare 分叉 · gateway,每只自己的队列]
  S->>R: new Run().start()
  R->>L: append(run/start)
  R-->>UI: {messageId, runId}  [RPC 应答在此返回]
  R->>EH: transform('plan')  [agents 绑模型 · voice 旗标 · collab 本轮发言人的模型 / 主体 / system · goal askPolicy · compaction maxTokens · 各扩展 push prompt 段 · budget 拒发]
  R->>X: executor.drive(handle)  [local / acp;函数体里零阶段调用]
  X->>V: view.history()
  V->>EH: transform('view')  [goal 折叠 · collab 房间投影 · 脱敏 · compaction 闸(同步切片)]
  V->>L: append(context/turn-update)
  loop 每次模型请求(执行体决定几次)
    X->>M: models.stream(request)
    M->>EH: transform('request.before')  [params]
    M->>L: append(request/recipe)
    M->>P: streamTurn(request)
    P-->>M: 流块
    M->>EH: observe('part.chunk')  [trace · 敏感词中止]
    M->>EH: transform('part.end')  [image 存 blob · voice speak 标注 · 脱敏还原]
    M->>L: append(assistant/part)
    M->>EH: observe('request.after')  [usage · quota · goal 预算 · 花费]
    X->>TK: toolkit.run(call)
    TK->>EH: transform('toolCall.before')  [tool-review veto]
    TK->>TK: validate · plan · authorize(PermissionDesk) · apply
    TK->>EH: transform('toolCall.after')  [result 标注]
    TK->>L: append(tool/call, tool/result)
    X->>X: steering.drain()  [原语]
  end
  X-->>R: drive 返回
  R->>EH: transform('settle')  [goal 续推 · collab 下一位发言人]
  R->>L: append(run/end)
  R->>EH: observe('settle')  [title · translate · toc · turn-evaluation · pet]
  R->>S: send(续推消息)  [若 settle.continue;包在执行体外,ACP 轮也能续]
```

### §6.5 上下文更新由谁贡献、怎么保证账与模型眼睛同源

- **谁贡献**:只有 `Plan.prompt.turn` 与 `Plan.prompt.ephemeral` 两桶(todo、skills、variables、goal 目标、agents persona 的会话级部分、第三方)。`turn` 的进 `ContextUpdate.diff`,落账 `context/turn-update`,从账本记录渲染进请求;`ephemeral`(草稿纸)进瞬态桶,直接渲染进请求,`Recorder.contextUpdate` 只记它的 hash(v2 D3 缺省 a)。
- **同源**:去重账 `visibleContextBlocks(history)` 读的 `history` 就是 `View` 补丁应用后、将要发给模型的那份;`Recorder.recipe` 的指纹盖 `Request` 阶段之后的正文(含尾块与瞬态桶)。trace 折全部记录类型(exhaustive switch);eval 用假服务商跑真 `Run`,没有第二个渲染器。
- **门**:`sessions:verify` 加一查 —— 每个 `request/recipe` 的 `messages[].contentHash` 必须能由同一 runId 的账本记录(user/message + context/turn-update + 瞬态 hash)重算出来。

### §6.6 文件布局与搬家表

沿 v2 §B.5 / §B.6,外加:`session-stages.ts`(六只阶段类型 + `STAGES` 表,§3.3);`session-run.ts` 增 `RunHandle` / `RunExecutor` 类型(执行体接口);`session-kinds.ts`(会话种类登记表);`session-branch.ts`(`branch` 原语)。`agent-loop/` 与 `engine/` 整体退役,搬家表见 v2 §B.6 加 §3.10。

---

## §7 前后端协议、事件、前端 Store、后端装配:扩展怎么用它们

### §7.1 结论

四样全部沿用 v2(§C 契约 / §D 事件 / §E Store / §F 装配),本节只写「扩展从哪个 `api` 成员碰到它们」。核心原则一条:**扩展声明的一切经契约**(命令、查询、信号都在 `packages/shared/contract/<id>.ts` 一份文件里),所以壳半边与后端半边的类型来自同一份、F12 两头都到得了。

### §7.2 契约与 RPC

- 扩展写 `packages/shared/contract/<id>.ts` 的 `defineContract(<id>, { commands, queries, events })`,命令格可标 `access: { session: 'write' }`(v2)与 `auth: 'user' | 'bridge'`(本篇 §3.5 契约集合);后端 `api.rpc.implement(contract, handlers)`;壳 `client.of(contract)`。
- `Dispatcher` 的域表 = 核心小名册(`session / settings / extensions / logs / memory / backend`)+ 契约集合;清单 `contracts` 列出的域在扩展激活前就占位(惰性激活)。
- 调用者身份 `Caller` 由 HTTP 边界铸,处理函数以参数收到(v2 §C);扩展**拿不到** `context.transport` —— 「这台宿主能不能」问 `api.host.*` 在不在,「这个来访者能不能」看 `caller.locallyTrusted`。

### §7.3 事件

- 信号:契约 `events` 里 `signal<T>({ recover })` 一格;后端 `api.signals.emit(contract.events.x, payload)`;壳 `hub.on(contract.events.x, …)`;断线恢复按 `recover` 查询(v2 §D)。扩展**不能**发契约外的信号(类型上 `emit` 的第一个参数是句柄)。
- 账本记录:`api.ledger.append(sessionId, { type: 'ext/<id>/<name>', data })`;投影存不透明节点 `session.ext[id]`,`LedgerFeed` 原样推;壳半边自己折(`defineShellExtension` 的 `fold?(state, record)`)。核心 reducer 的 exhaustive switch 对 `ext/` 前缀只有一个分支,所以加记录类型不动 reducer。
- 进程内观察:`api.ledger.observe(fn)`(账本记录,含 `session/created`、`session/deleted`、`permission/asked`、`permission/settled`;`user` 档按 §3.7 裁)、`api.signals.observe(handle, fn)`(别的扩展契约里声明的信号,参数是句柄)与 `api.settings.onChange`,都是只读 observe,不是事件总线;`api.on('<裸字符串>')` 不存在。

### §7.4 壳半边与 Store

```ts
/** apps/desktop-react/src/extensions/todo/todo-shell.tsx */
export default defineShellExtension({
  id: 'todo',
  stores: { todo: (client) => new TodoStore(client) },                 // v2 §E 的 Store 类;壳核心按需构造、按 id 持有
  tiles: [{ id: 'todo', title: t => t('todo.title'), icon: TodoIcon, render: () => <TodoPanel /> }],  // 取代 STAGE_ITEMS / RENDERERS 两张写死表
  panels: { header: TodoStripHeader },                                 // 取代 PANEL_HEADERS
  seams: [{ when: r => r.type === 'ext/todo/changed', render: TodoSeam }],  // 消息流里的折痕行
  settingsPage: TodoSettings,                                          // 没给就按清单 schema 自动画
  anchors: { 'composer.actions': TodoQuickAdd },                       // 今天的七个锚点
  fold: (state, record) => …,                                          // 可选:折自己的账本记录
})
```

- `ShellExtensionHost` 读 `builtin-shell-extensions.ts` 名册,把每只的五类登记进锚点表;壳核心的 `ContentKind` 登记表(`workbench/kinds.ts`)与 `STAGE_ITEMS` / `RENDERERS` / `PANEL_HEADERS` 三张写死表退役成锚点表的三类。
- 第三方:描述树(今天的形状)投到同一张锚点表;壳核心的渲染器画它;action 走 `plugins.request` 域。
- 边界:`src/extensions/<id>/` 只许 import `@shared/contract/<id>`、`@shared/**`、`src/ui/**`、`src/extension-api`(壳给扩展的那只 api:`useStore`、`client`、`hub`、`t`);不许 import 别的壳扩展或壳核心的业务目录。门 `shell-extension:gate`。

### §7.5 装配

```ts
/** packages/backend/backend.ts —— assembleBackend 里与扩展有关的几行(其余见 v2 §F.3)。 */
const host = own(new ExtensionHost({ storage, settings, logger, health: new ExtensionHealth(storage) }))
await host.load([
  ...BUILTIN_EXTENSIONS.map(def => ({ def, tier: 'builtin' as const })),
  ...(profile.plugins ? await loadPackageExtensions(storage, { tier: 'user' }) : []),
  ...(profile.plugins ? await loadLinkedExtensions(storage, { tier: 'dev' }) : []),
])
const providers = new ProviderRegistry(host.collections.providers, { fetch: network.fetch, credentials, settings, catalog })
const toolkit   = own(new Toolkit({ core: CORE_TOOLS, collected: host.collections.tools, permissions, storage, stages: host }))
const prompts   = new PromptComposer({ core: [workspaceRulesSource(storage), toolkitPromptSource(toolkit)] })   // 其余段落从 Plan.prompt 来
const resources = own(new Resources({ core: [sessionResourceProvider], collected: host.collections.resourceSchemes }))
const sessions  = own(new Sessions(storage, { providers, toolkit, permissions, prompts, feed, stages: host, executors: host.primitives.executors, kinds: host.primitives.sessionKinds, logger }))
host.bindCore({ sessions, providers, toolkit, prompts, resources, permissions, scheduler, signals, feed, hostServices: profile.services })   // api 的各区从这里拿
await host.activateAll('onStartup')
const http = own(new HttpServer({ dispatcher: new Dispatcher([...CORE_APIS(sessions, settings, host), ...host.collections.contracts]), … }))
```

- 没有 `configure*` 槽:扩展要的核心能力全在 `api` 上,`api` 在 `bindCore` 之后、`activate` 之前就齐了;`own()` 的东西在 `activate` 里由 `api.onDispose` 登记,`deactivate` 撤销。「后端就绪」没有专门的阶段:要在就绪后起长活东西的扩展(music、gateway、mcp 连接、search worker)在 `activate` 里起,`activateAll` 在 HTTP 面开放前跑完。
- 宿主差异:`profile.plugins` 决定装不装第三方;`profile.services` 决定 `api.host.*` 哪格在;扩展清单的 `requires` 缺席就不激活 —— 「缺省档不起 gateway / plugins」从 `backend-launcher.ts` 的三个 `if` 变成 gateway 扩展清单上的 `requires: ['gatewayLifecycle']`。
- 顺序约束(变量先于工具、引擎先于权限……)在这里变成两条:集合在 `activateAll` 结束后才被读(`ProviderRegistry.get` / `Toolkit.surface` 都是运行期读),所以扩展之间登记顺序无关;扩展之间的依赖(note → search)由清单 `dependencies` 定激活顺序。

---
## §7b 数据建模规范:事件、流通、建模、渐进式披露

### §7b.1 结论

用户 10-09 问了两件事:「事件驱动、前后端数据流通、开发时的数据建模规范会改变吗」「数据考虑了渐进式披露吗」。答案:**会改,而且改成一句话能说清的几条规矩**。事件只剩两种(账本记录、信号),命令不再是事件;一个功能一份契约,推送只有一条 SSE、两种东西;一个事实一个家、能算出来的不存、线上形状只定义一次。渐进式披露**只做 API 层与线上 / 界面层**(模型侧按用户裁定先不考虑):线上每个实体分「卡片」与「详情」,大内容一律引用、长列表一律游标分页,壳的 Store 分三态;扩展 API 分「入门层」与「进阶层」,三五行写出一个功能。每条都写成门能守的规则。

### §7b.2 事件:只有两种东西

| | 命令 command | 账本记录 ledger record | 信号 signal |
| --- | --- | --- | --- |
| 是什么 | 界面要后端做一件事 | 一个**持久**的事实 | 一个**瞬时**的通知 |
| 走哪 | `POST /api/rpc`,直接方法调用,**等真实结果**,错误带固定错误码 | `Ledger.append` → `LedgerFeed` → `GET /api/events`,带账本序号,可回放(`?after=`) | `SignalBus` → 同一条 SSE,不带序号、不回放 |
| 谁能发 | 契约 `commands` 的实现者 | 核心(自己的记录类型)与扩展(`api.ledger.append`,只能是 `ext/<id>/*`) | 核心与扩展(`api.signals.emit(contract.events.x, payload)`,第一个参数是**句柄**,不是字符串) |
| 谁能收 | 调用者(应答) | 壳(SSE)、扩展(`api.ledger.observe`)、投影 | 壳(`hub.on(contract.events.x)`)、扩展(`api.signals.observe(handle)`) |
| 必带 | 错误码(`defineContract` 的 `errors` 一格) | `type`、`seq`、`sessionId`、`time` | 契约里声明 + `recover: 'queries.<name>'`(断线后用哪个查询补回) |

规矩:① **命令不再是事件** —— 今天 `session-command` 域把命令发上事件总线再由引擎收的那条路(`command:*`)退役,`Session.send()` 直接返回 `{ messageId, runId }` 或抛具名错误(v2 §B,D1);② **进程内没有全局事件总线** —— `EventBus` 的「谁都能 `emit('<字符串>')`」退役,扩展只能 `observe` 账本与设置、只能 `emit` 自己契约里声明的信号;③ **账本是唯一真相,信号不是** —— 信号丢了只会晚一会儿(`recover` 补),账本丢了是 bug;所以「能不能从信号恢复状态」这个问题不存在,状态永远从查询恢复;④ 一条信号的载荷**只带 id 与卡片级字段**(§7b.5 的规则 S1)。

门:`contract:gate` —— ① 壳与后端源码里零裸字符串事件名(`hub.on('…')` / `emit('…')` 的参数必须是契约句柄);② 每个 `events` 格有 `recover`;③ 每个 `commands` 格有 `errors`;④ `@shared/ipc/session-command.ts` 的 `emit` 路退役后不许复活(`checkCommandBusStaysRetired`)。

### §7b.3 数据流通:一个功能一份契约

- **一个功能 = 一份契约文件** `packages/shared/contract/<id>.ts`:`defineContract(id, { commands, queries, events, errors })`;后端 `api.rpc.implement(contract, handlers)`;壳 `client.of(contract)`。类型从这一份派生到两头,F12 两边都到得了(v2 §C)。
- **推送只有一条 SSE、两种东西**:账本记录(`LedgerFeed`,按会话 16 ms 合批)与信号(`SignalBus`,不合批);没有第三种帧。扩展的壳半边订的也是这两种。
- **断线恢复只有一套**:重连 → 壳发一次 `resync`(带每个会话最后见到的 `seq`)→ 账本记录按 `?after=` 回放;信号不回放,各 Store 按自己订的信号的 `recover` 查询自查一次。没有「快照帧」,没有「全量重拉」。
- **壳每业务一只 Store 类**(v2 §E):`XxxStore` 持有卡片表、详情表、乐观写、对账;组件只读 Store;Store 之间不互相引用,共享的东西(当前会话 id、当前空间)在壳核心的 `ShellContext`。

### §7b.4 建模规范

编号 M1–M7,每条一句规矩、一个门。

| # | 规矩 | 门 |
| --- | --- | --- |
| M1 **一个事实一个家** | 会话相关的事实写账本(核心类型或 `ext/<id>/*`);会话无关的应用状态(电台节目单、待办清单、插件开关、模型目录缓存)存扩展自己的 `api.storage`,变了发信号(E12,推荐 b)。同一事实不许两处都写 | `session:gate` 现有(消息字段只在 reducer 赋值)+ 审 |
| M2 **能算出来的不存** | 投影由账本折(核心 reducer + 扩展 `fold`);计数、最后更新时间、预览文本都是折出来的,不另存。例外只有派生索引(`search.v1.sqlite`),它可删可重建 | 审:`storage.writeJson` 写的东西能否由账本重算,能就打回 |
| M3 **线上形状只定义一次** | 命令 / 查询 / 信号的入参出参类型只在契约文件里写;后端处理函数的签名由 `implement` 推导,壳由 `client.of` 推导;两端各写一份再 `as` 是红(Vue 壳时代 `ipc-hub` 的 29 处 `as any` 就是这么来的;React 壳今天的 `as` 计数由 `contract:gate` ⑤ 立门时量出基线) | `contract:gate` ⑤:`apps/desktop-react/src/**` 与 `extensions/**` 里对契约类型零 `as` |
| M4 **设置由清单 schema 声明,改设置是 patch** | 清单 `settings.schema` 是唯一定义;`api.settings.patch(partial)` 改一项,不整份写回;设置页按 schema 自画 | `settings:gate`:`writeSettings(whole)` 只许 `Settings` 自己调 |
| M5 **错误码固定、构造时写死** | 契约 `errors: { SESSION_BUSY: '…', … }`;错误类 `new ContractError('SESSION_BUSY')`,码是字面量联合,拼错 typecheck 红;壳按码分支,不按 message | `contract:gate` ③ |
| M6 **账本记录向前兼容** | 记录类型只加不改:字段只加可选,改语义就加新类型并在 reducer 里两种都认;扩展记录由扩展自己的 `fold` 负责 | `sessions:verify` 的重折一致 |
| M7 **id 由写者铸,时间由写者盖** | 命令入参带客户端铸的 id(今天 `messageId` 已这样),后端不改;`time` 只在 `Ledger.append` 盖一次 | 审 |

### §7b.5 渐进式披露 · 线上 / 界面层

**卡片与详情**:契约里每个**列表类**实体两种形状 —— `XxxCard`(列表一行要的:id、名字、时间、状态、一段 `preview`,**不含**正文、不含子列表、不含二进制)与 `XxxDetail extends XxxCard`(详情页要的全部,大字段仍是引用)。列表查询只回卡片,详情单独查。

**引用**:沿今天的 `BlobRef`,改名并推广为线上统一形状,阈值三条线各管各的:

```ts
/** packages/shared/contract/shapes.ts —— 线上统一形状,全部契约只用这几只。 */
export interface Ref { kind: 'blob'; hash: string; bytes: number; mime?: string; preview?: string }   // 今天 BlobRef{hash,bytes,mime} + 一段预览
export type Inline<T extends string> = { inline: T } | { ref: Ref }     // 可能超过阈值的正文字段一律这个类型;壳按 ref 走 queries.readBlob
export interface Page<T> { items: T[]; next: string | null; prev: string | null; watermark: number }   // 今天会话消息页的 nextCursor / backwardsCursor / watermark 推广
export interface PageRequest { cursor?: string; direction?: 'older' | 'newer'; limit?: number }        // limit 上限由契约格声明,缺省 50
```

| 线 | 阈值 | 量的是什么 | 今天在哪 |
| --- | --- | --- | --- |
| 账本行 | 64 KB | 一条记录装得下多少;超了正文落 `blobs/`、行里留 `Ref` | `SESSION_EVENT_BLOB_THRESHOLD_BYTES`(`shared/session/events/types.ts:84`) |
| 线上字段 | **16 KB** | 一个契约字段内联到多少;超了 `Inline<T>` 走 `{ ref }`,带 `preview` 前 512 字 | 工具结果侧表 `SESSION_PAGE_INLINE_RESULT_BYTES`(`session/session-page-results.ts`),推广到全部契约 |
| 正文内嵌 data URL | 1 KB | 正文里的 `data:` 换成 `onething-blob://<hash>` 占位 | `INLINE_DATA_URL_BLOB_THRESHOLD`(`session/session-assistant-parts.ts:47`) |

二进制(图片、音频、附件)**永远**是 `Ref`,没有内联档;壳经 `queries.readBlob({ owner, hash })` 取(`owner` 是布局表里持有这份引用的归属方,§7c.7),取回的是 base64,按 `mime` 决定解不解回文本(今天 `blobRefWantsBase64` 的规则不变)。

**分页**:列表查询的返回类型必须是 `Page<XxxCard>`,入参必须含 `PageRequest`;游标是不透明字符串(今天会话消息页是账本序号的字符串形式,照旧);`watermark` 是这一页对应的账本序号,与页同一个快照取(今天会话尾页的做法),壳拿它当 `resync` 的起点。没有 `offset`,没有「全部」。

**Store 三态**:每只 Store 持两张表 —— `cards: Map<id, XxxCard>`(列表页拉到的)与 `details: Map<id, { status: 'absent' | 'loading' | 'ready' | 'stale'; value?: XxxDetail }>`;组件渲染列表只读 `cards`,打开详情时 `ensureDetail(id)`:`absent` → `loading` → `ready`;收到这条实体的信号时 `ready` → `stale`(若详情正在屏幕上就立刻重取,否则等下次打开)。`stale` 期间照旧显示旧详情,不闪空。

**信号的规则 S1**:信号载荷 = `{ id }` + **卡片级**变化的字段(名字、状态、`updatedAt`),永远不带详情字段、不带正文。Store 收到后:更新 `cards[id]`(局部 patch,不重拉列表)、把 `details[id]` 标 `stale`。为什么不带详情:详情可能 16 KB,一条信号会推给所有订阅的壳;为什么带卡片字段:列表行要立刻变,重拉整页列表是今天「列表更新慢」(D7)的病根。`recover` 查询指向列表查询(卡片),所以断线后列表自愈、详情按需重取。

**例子:会话列表 vs 会话详情**(今天 `sessions.list` 已经只回元数据,`SessionsListRequest` 只有 `workspaceId`、不分页;消息页已是游标 + watermark;下面是按规范补齐后的形状):

```ts
/** packages/shared/contract/session.ts(摘) */
export interface SessionCard { id: string; name: string; updatedAt: number; kind: SessionKind; preview: string; isPinned: boolean; isArchived: boolean; branchOf?: string }
export interface SessionDetail extends SessionCard { createdAt: number; agentId?: string; lastModel?: string; permissionMode: PermissionMode; ext: Record<string, unknown>; messagesTail: Page<MessageCard> }
export interface MessageCard { id: string; role: Role; time: number; preview: string; parts: Array<{ kind: PartKind; text?: Inline<string>; ref?: Ref }>; toolCalls?: ToolCallCard[] }
export interface ToolCallCard { id: string; toolId: string; status: ToolCallStatus; result: Inline<string> }   // 今天 16KB 侧表的做法
export const sessionContract = defineContract('session', {
  queries: {
    list:    { input: PageRequest & { workspaceId?: string; archived?: boolean }, output: Page<SessionCard> },
    get:     { input: { id: string }, output: SessionDetail },                       // messagesTail 是最后一页,watermark 同快照
    messages:{ input: { id: string } & PageRequest, output: Page<MessageCard> },
    readBlob:{ input: { owner: string; hash: string }, output: { base64: string; mime?: string } },
  },
  events: {
    changed: signal<{ id: string; name?: string; updatedAt: number; preview?: string }>({ recover: 'queries.list' }),   // S1:只带卡片字段
  },
  …
})
```

**消息流是例外**:`MessageCard` 的 `parts[].text` 可到 16 KB × N 块,它不是卡片 —— 聊天流本来就要正文,消息是「详情流」,卡片规则只管列表类实体(会话、agent、插件、媒体库),`contract:gate` ⑥ 对 `messages` 查询只查 `Page` 信封不查卡片尺寸。另外 `Page.watermark` 对存在 `api.storage` 的应用状态列表(E12 b)没有账本序号可填,契约格声明 `watermark: 'none'` 时 Store 跳过 `resync` 起点、只靠 `recover`。壳里 `SessionsStore.cards` 画侧栏,`ensureDetail(id)` 在打开会话时拉 `get`(含最后一页),滚动时 `messages` 翻页;一条 `changed` 来了只 patch 那一行并把详情标 `stale`。工具卡展开时按 `result.ref` 取正文。

**门 `contract:gate` 的披露三条**:⑥ 名字以 `list` 开头的查询,出参类型必须是 `Page<…Card>` 且入参含 `PageRequest`;⑦ 契约里任何 `string` 字段若在 JSDoc 标了 `@large`(正文、输出、日志)必须是 `Inline<string>`,`Uint8Array` / base64 字段不许出现(只许 `Ref`);⑧ `events` 的载荷类型不许含 `Inline` / `Ref` / 数组字段。

### §7b.6 渐进式披露 · API 层

扩展 API 分两层,**类型上是同一只 `ExtensionApi`**(`EntryApi & AdvancedApi`),文档与示例按层组织:入门层三五行写出一个功能,进阶层才碰流程。

**入门层 `EntryApi` 完整成员清单**(观察、登记、契约、自己的存储与设置;全部 observe 语义或登记语义,没有一个能改一轮的流程):

| 成员 | 签名 | 做什么 |
| --- | --- | --- |
| `stages.observe` | `(stage, (data, ctx) => void \| Promise<void>) => Unregister` | 看一个阶段(六个都能看,只读) |
| `ledger.observe` | `((record) => void \| Promise<void>) => Unregister` | 看任何会话任何一条账本记录 |
| `ledger.append` | `(sessionId, { type: 'ext/<id>/…', data }) => Promise<void>` | 写自己的事实 |
| `tools.register` | `(tool: Tool) => Unregister` | 登记一个工具 |
| `rpc.implement` | `(contract, handlers) => Unregister` | 实现自己的契约 |
| `signals.emit` / `signals.observe` | `(handle, payload) => void` / `(handle, fn) => Unregister` | 发自己契约里的信号 / 订别的扩展契约里声明的信号 |
| `settings.get / patch / onChange` | 清单 schema 推导的类型 | 自己的设置 |
| `storage.dir / readJson / writeJson / blobs` | — | 自己的目录与 blob |
| `models.complete` | `({ messages, purpose, providerId?, modelId? }) => Promise<{ text, usage }>` | 调一次辅助模型(记用量) |
| `fetch` | 受管 fetch | 出网 |
| `log` | `getLogger` 的那只 | 日志 |
| `onDispose` | `(fn) => void` | 收尾 |

**只用入门层写「自动翻译」**(§4.3 ①的最小版,壳半边略):

```ts
/** packages/backend/extensions/translate/translate-extension.ts */
export const translateExtension = defineExtension({
  manifest: { id: 'translate', version: '1.0.0', settings: { key: 'translate', schema: { target: { type: 'string', default: 'en' } } }, contracts: ['translate'] },
  activate(api) {
    api.stages.observe('settle', async (settle, ctx) => {
      if (!settle.lastAssistant) return
      const { text } = await api.models.complete({ purpose: 'translate', messages: [{ role: 'user', content: `Translate to ${api.settings.get().target}:\n\n${settle.lastAssistant.text}` }] })
      await api.ledger.append(ctx.sessionId, { type: 'ext/translate/result', data: { messageId: settle.lastAssistant.id, text } })
    })
    api.rpc.implement(translateContract, { queries: { get: async ({ sessionId, messageId }) => readResult(api, sessionId, messageId) } })
  },
})
```

十二行,一个 observe、一次辅助模型、一条账本记录、一份契约;没有 transform、没有原语、没有宿主能力。

**进阶层 `AdvancedApi`**:`stages.transform`(改阶段数据)、`providers.register` / `resources.register`(服务商、资源集合)、`sessions.*`(原语调用面:`send / steer / followUp / compact / branch / rename / kinds.register`)、`runs.registerExecutor`(builtin)、`permissions.ask / registerRoots`、`host.*`、`extensions.use`、`credentials.strategy.register`。每个成员的文档开头一句写「它能改什么」。

**文档组织**(`docs/guides/extension-authoring.md`,取代今天的 `plugin-authoring.md`):① 十二行的自动翻译 → ② 入门层成员表 → ③ 六个阶段的类型表(§3.3)→ ④ 进阶层逐成员 → ⑤ 生效矩阵怎么读。新人读到 ② 就能写出第一个功能。

### §7b.7 现状对照

**已经这样做的**:`sessions.list` 只回元数据,不含消息(`shared/ipc/sessions.ts:113-120`);消息页是游标 + `hasMoreBefore / After`(`session/session-client-api-server-projection.ts:433-467`),尾页带 `watermark` 且 blob 只带引用(`session/session-reads.ts:245-257`);账本行 64 KB 落 blob(`shared/session/events/types.ts:84`)、工具结果 16 KB 侧表 + 展开时 `toolResult` 单独取(`session/session-page-results.ts:36-60`)、正文 data URL 1 KB 换占位(`session/session-assistant-parts.ts:47`);`BlobRef { hash, bytes, mime? }`(`shared/session/events/types.ts:68-72`)就是 `Ref` 的前身;`messageId` 由客户端铸(M7)。

**没有这样做的**(典型,file:line 进附录 B):会话列表不分页(`SessionsListRequest` 只有 `workspaceId`,真店 469 会话一次全回);`media.listAssets` 回 `MediaAsset[]` 且条目带 `base64? / dataUrl`(大内容内联在列表里);`agents.list` 回整份 `AgentDefinition[]`(含 prompt 正文,列表只要名字);`plugins.list` 回整份目录条目外加背景描述符(搭车);`notes.list` 回整份名册;`scheduler.listRuns` 只有 `limit` 没有游标;`success: boolean + error?: string` 信封(`agents.ts:125-129`)而不是错误码;`EventBus.emit('<字符串>')` 在进程内仍是全局总线。这些在 P5(契约 / 事件 / Store)一域一笔按 §7b.5 改,`contract:gate` ⑥–⑧ 对迁完的域零基线、未迁的域在豁免名单里只许减。

---
## §7c 磁盘资源:store 里的文件归谁、活多久、谁来收

### §7c.1 结论

用户 10-09:「凡是会输出到文件上的,怎么管理这些资源,也要考虑进去」。今天 `<store>` 下有三十来个目录与文件,路径由 `storage/storage-paths.ts` 的 49 只 getter(23 只 `getOnething*Path` + 26 只 `getOnething*Dir`)+ `storage-store-layout.ts` 的另一套同名表 + 十几处功能自己 `path.join(getOnethingStorePath(), '…')` 三种办法拼出来;有清道夫的只有 `log/`(`LogDirJanitor`)与会话 blob(`sessions:blob-gc` 手跑、只归档不删);`cache/`、`tool-outputs/`、`backups/`、`media/`、`index/`、`models/` 没有任何人回收;有版本号的文件只有凭证池、备份清单与账本记录。规范就五条:**每个文件归一个主、归五类之一、写法只有一种、每类一条回收规则、占用由主上报**。核心只提供一张**布局表**(`storage/storage-layout.ts`,每行 `{ path, owner, kind, version, retention }`)与几只原语(原子写、租约、GC 扫描、占用统计);扩展只能在清单里声明 `storage: { dir, kinds }`,拿到的 `api.storage` 根就是它的目录,手拼 store 路径一处就红。

### §7c.2 归属:一个文件一个主

| 规矩 | 内容 | 门 |
| --- | --- | --- |
| 布局表是唯一定义 | `packages/backend/storage/storage-layout.ts`:`STORE_LAYOUT` 常量,一行一个顶层目录或文件 `{ path, owner: 'core:<对象>' \| 'ext:<id>', kind, version, retention }`;核心对象的行写死在表里,扩展的行从名册的清单 `storage` 生成(宿主 `load` 时合并,路径撞 = 装载失败) | `storage:gate` ①:表与真实目录名一致(脚本在临时 store 上起后端跑一遍 29 个录像场景,列出所有出现过的顶层名,每个都在表里) |
| 路径只经 `Storage` 原语 | 核心对象经 `storage.pathOf('<表里的 path>')`;扩展经 `api.storage.dir()`(= `<store>/ext/<id>/`)、`api.storage.file(name)`、`api.storage.blobs`;`storage-paths.ts` 的 49 只 getter 与 `storage-store-layout.ts` 整只退役成这张表的读法 | `storage:gate` ②:`storage/` 之外零出现 `getOnethingStorePath()` 与 `os.homedir()`;`extensions/**` 零出现 `node:fs` 的写调用(`extension:gate` 已禁核心目录,这里加 `fs`) |
| 扩展只能写自己的目录 | 清单 `storage: { dir: '<id>', kinds: ('truth' \| 'derived' \| 'blob' \| 'temp')[] }`;`api.storage` 按 `kinds` 给子目录(`ext/<id>/truth/`、`derived/`、`blobs/`、`tmp/`),没声明的 kind 没有对应方法(类型级) | `trust:gate`:`api.storage` 的类型由清单推导 |
| 会话目录归核心 | `sessions/<id>/` 整个归 `core:Ledger`;扩展的会话相关事实走 `ext/<id>/*` 账本记录(§7b.4 M1),**不**在会话目录里开自己的文件(今天 `collab/<roomSessionId>/` 是反例,搬进账本或 `ext/collab/`) | `storage:gate` ③:`sessions/<id>/` 下只允许布局表列出的文件名 |

### §7c.3 分类与生命周期

| 类 | 是什么 | 今天的例子 | 谁创建 | 什么时候可以删 | 谁来删 | 删前确认 |
| --- | --- | --- | --- | --- | --- | --- |
| **truth 真相** | 删了就丢用户数据 | `sessions/<id>/events.jsonl` + `meta.json`、`settings.json`、`credentials/`(池 + `credentials-master.key`)、`agents/`、`workspaces/`、`user-profile/`、`scheduler/tasks.json`、`project-dirs/`、`pets/<id>/ledger.jsonl`、`plugin-settings.json`、**`media/index.json`(它持有 media blob 的引用,所以是真相不是派生 —— 归 derived 会让 GC 把整个媒体库归档)**、**`models/embeddings/<id>/manifest.json`(下载完成后写的清单,`search-embedding-model-store.ts:103-110`,是模型 blob 的引用者)**、`ext/<id>/truth/` | 归属方 | **只有用户动作**(删会话、删扩展并选「删数据」、重置、删模型) | 归属方,经命令 | 不是确认,是用户动作本身 |
| **derived 派生** | 由 truth 重算得出 | `index/search.v1.sqlite`、投影缓存、`mcp-tools-catalog.md`、`cache/`(模型目录、ACP registry)、`ext/<id>/derived/` | 归属方,首次用到时建 | 任何时候;缺了下次用到重建 | ① 归属方自己按 `retention`(容量 / 时间)滚;② 用户在「存储」页点「清理派生数据」整类删;③ 版本号不匹配时归属方启动即删重建 | 不用 |
| **blob 大内容** | 内容寻址、被 truth 引用 | `sessions/<id>/blobs/<hash>`、`media/files/`、`media/images/`、`ext/<id>/blobs/`、`models/embeddings/<id>/`(模型文件;引用者是同目录的下载 manifest,**不是**语义召回开关 —— 开关与下载是两件事,关掉开关模型留着) | 写引用的那一方,**先写 blob 再写引用** | 没有任何 truth 引用它(可达性)且年龄 > 24 h | 核心 GC 原语 `storage.gc(kind: 'blob')`:每个归属方登记一只 `refs(): AsyncIterable<hash>`(今天 `collectSessionBlobRefHashes` 就是会话的那只),GC 扫目录减引用集;缺省**归档**到 `<dir>/orphan/` 30 天后硬删(沿 `sessions:blob-gc` 的做法,E15) | 要:引用扫描与 `sessions:verify` 同一函数,扫描失败整轮放弃 |
| **temp 临时** | 过程产物,不被引用 | `tool-outputs/`(溢出的工具输出)、`file-mutations/`、`screenshots/`、`debug/`、下载中的 `*.part`、`.tmp`、`ext/<id>/tmp/` | 归属方 | 年龄 > 7 天,或启动时发现上一程留下的 `.tmp` / `*.part` | 核心 GC 原语按 `retention: { days }` 滚;启动时核心扫 `.tmp` / `*.part` 直接删(§7c.4) | 不用 |
| **log 日志** | 给排障看 | `log/app.jsonl` 与归档、`log/dumps/provider-requests/`、`session-shadow.jsonl`、`ext/<id>/` 不许有自己的日志(走 `api.log`) | `configureLogging` | 按保留期 / 归档数 / 转储总量 | `LogDirJanitor`(不变:只删归档与转储,从不碰产品数据) | 不用 |
| **run 运行期** | 进程活着才有意义 | `run/http.json`、`run/*.lock`、`store-restore.pending` | 进程 | 进程退出;启动时 pid 对不上 | 写它的进程;核心启动时清 pid 死掉的 | 不用 |
| **backup 备份** | 迁移前留底 | `backups/`、`backup/collab-v2-*`、`*.safestorage-backup`、`.migrating` | 做迁移的归属方 | 迁移完成后 30 天 | 归属方按 `retention` 滚;「存储」页可整类删 | 不用(它本身就是副本) |

规则一句话:**truth 只有用户能删,derived 随时可删,blob 按可达性收,temp / log / backup 按时间与容量滚,run 跟进程走。**

### §7c.4 一致性

- **原子写只有一只原语**:`storage.writeAtomic(path, bytes)` = 写 `<dir>/.<name>.<pid>.<随机>.tmp` → `fsync` → `rename`(今天 `storage-json-file.ts:206-215` 与 `storage-durable-json.ts:23-25` 两套并成一套;`writeDurableJson` 的「连目录一起 fsync」做成参数)。JSONL 追加(账本、日志)不走它,走 `appendLine` + 行尾校验。
- **半截文件**:启动时核心扫全 store 的 `.*.tmp` 与 `*.part`,年龄 > 1 h 直接删(写者要么已 rename 要么已死);JSONL 最后一行不完整 → 截到上一个换行并记一条 `storage:truncated-tail` 日志(今天账本已这样做,推广到所有 JSONL)。
- **并发写者**:一个 store 一个后端,靠发现文件 `run/http.json` 让位(§9,不加锁的裁定不变);CLI 离线命令(`store` / `trace`)只读;`store backup / restore` 用 `run/*.lock` 租约(今天 `storage-store-lock.ts`),是唯一的锁。
- **格式版本**:每类文件带版本 —— JSON 文件顶层 `version: number`(今天凭证池、备份清单已有),JSONL 文件**不加头行**(账本只追加,改写每个会话第一行等于一次全量 truth 迁移,录像也会全红)—— 账本的版本记在旁边的 `meta.json` 的 `ledgerVersion` 一格(今天 `meta.json` 已经是唯一经存储驱动写的文件),别的 JSONL(用量账本、宠物账本)同样用旁边的 JSON 文件记版本,SQLite 用 `PRAGMA user_version`,目录用 `<dir>/VERSION` 文件。布局表的 `version` 列是当前值;**迁移由归属方负责**:启动时归属方读到旧版本 → truth 先复制到 `backups/<path>-v<n>-<时间>/` 再原地迁(今天凭证迁移的 `.migrating` → 逐条校验 → 改名备份那套做法推广),derived 直接删重建,blob 不迁(内容寻址无版本)。门:`storage:gate` ④ 临时 store 上每个 truth 文件读得出 `version`。

### §7c.5 容量与上限

| 类 | 预算(缺省) | 超了怎么办 |
| --- | --- | --- |
| truth | 无上限 | 「存储」页显示;会话按大小排序让用户自己删 |
| derived | 单目录 512 MB | 归属方按 LRU 滚;超 2 倍时启动即整删重建 |
| blob | 会话 blob 无上限;`media/` 2 GB;`models/` 按模型清单 | 到 80 % 发信号 `storage.pressure`,「存储」页横幅;不自动删 truth 引用着的东西 |
| temp | 总 256 MB / 7 天 | 核心 GC 先按时间再按容量滚 |
| log | 沿 `LogDirJanitor`(归档 30 份 / 14 天,转储 100 MiB / 7 天) | 同今天 |
| backup | 1 GB / 30 天 | 最旧先删 |

**界面**:设置里的「存储」页由各归属方上报占用 —— `storage.usage()` 原语按布局表逐行 `du`,核心对象与扩展各自的行由各自上报(扩展经 `api.storage.usage()`,核心汇总);页面按 §7b.5 的卡片 / 详情:列表每行 `{ owner, kind, bytes, files, lastWrite }`,详情列到子目录;每类一个「清理」按钮只对 derived / temp / backup 可用,truth / blob 的按钮是「打开目录」。占用统计是 derived(缓存 10 分钟),不实时 `du`。

### §7c.6 卸载 / 禁用、备份与导出

- **禁用扩展**:文件原样留着(它可能明天就开回来);`derived` 照常被核心 GC 滚。
- **卸载扩展**:**询问**,缺省保留(E14):对话框列出 `ext/<id>/` 的占用(卡片),两个按钮「保留数据」(缺省)/「连同数据删除」;选删时 truth / blob / derived / tmp 整目录删,它写进会话账本的 `ext/<id>/*` 记录**不删**(账本只追加;投影遇到无主的 `ext/` 节点照旧存成不透明节点)。重装时目录还在就直接用,版本号由它自己迁。
- **备份 / 导出**(`onething store backup`,沿今天 `storage-store-backup.ts`):包含 truth、blob、backup 三类;排除 derived、temp、log、run(今天只排除 `run` 与 `store-restore.pending`,所以备份带着索引、缓存、工具溢出与日志 —— 改成按布局表的 `kind` 排除)。导出单个会话 = 账本 + 它引用的 blob(按 `refs()` 收集),不带别的。

### §7c.7 与「大内容以引用传」的关系

线上 `Ref { kind: 'blob', hash, bytes, mime?, preview? }`(§7b.5)与磁盘 blob 是同一个东西的两面:**谁写引用谁持有** —— 账本记录里的 `Ref` 由 `Ledger` 持有(会话 blob),`media/index.json` 里的由 media 扩展持有,`ext/<id>/truth/` 里的由那只扩展持有。GC 的引用集就是「所有 truth 文件里出现的 hash」,每个归属方登记一只 `refs()`,核心不认识任何一只的格式。blob 目录按归属分开(`sessions/<id>/blobs/`、`media/files/`、`ext/<id>/blobs/`),所以一只扩展的 `refs()` 只扫自己的 truth、只收自己的 blob;跨归属引用(会话消息引用 media 库的图)**复制一份**进会话 blob,不跨目录引用 —— 删会话或卸载扩展时不用做跨目录可达性。壳取 blob 一律经 `queries.readBlob({ owner, hash })`,核心按布局表路由到目录。

### §7c.8 现状对照

**已经这样做的**:`LogDirJanitor` 只删归档与转储、按保留期与总量滚(`logging/logging-janitor.ts:44-53, 133`);会话 blob 内容寻址、`sessions:blob-gc` 按引用扫描、缺省 dry-run、孤儿归档不硬删、判据与 `sessions:verify` 共用一函数(`scripts/session-blob-gc.ts:1-16`、`session/session-blob-gc.ts`);检索索引可删重建(`index/search.v1.sqlite`);`cache/` 的注释写明「删了只是多打一发网络」(`storage/storage-paths.ts:318-322`);原子写用 pid + 时间 + 计数的临时名并清理残留(`storage/storage-json-file.ts:200-217`);凭证池带 `version: 2` 与三种 `encryption` 档(`credentials/credentials-pool.ts:273-275`);备份排除 `run/` 并带 `version: 1` 清单(`storage/storage-store-backup.ts:23, 207`);凭证迁移先 `.migrating` 再逐条校验再改名备份(`credentials/credentials-locked-state.ts:108`)。

**没有这样做的**(file:line 进附录 C):三套路径表并存(`storage-paths.ts` 49 只 getter、`storage-store-layout.ts` 一整套同名函数、功能自己拼的 15 处:`collab/` 4 处、`oauth-tokens.json` 4 处、`backups` 2 处、`themes` / `ui-state` / `project-dirs` / `scheduler/state.json` / `index` / `models/embeddings` / `acp` / `external-agents` / `channel-identity.json` 各 1 处);`tool-outputs/`、`file-mutations/`、`screenshots/`、`debug/`、`backups/`、`backup/`、`cache/`、`media/`、`models/` 无人回收;`tool-background-jobs.ts` 把后台日志写进 `os.tmpdir()` 而不是 store;两套原子写(`writeDurableJson` 与 `writeJsonAtomic`);账本没有版本号(`meta.json` 里没有 `ledgerVersion`);`collab/<roomSessionId>/` 在会话目录外另开会话相关的真相且删房间时 `fs.rmSync` 硬删;`plugin-data/` 与 `ext/<id>/` 的关系未定(P7 并入时 `plugin-data/<id>` 改名为 `ext/<id>/truth`)。

---
## §8 审的人看到什么

用户 10-09:目的是可读性,后续每个功能的开发都要亲自 review。按五类典型改动写:diff 碰哪几个文件、看什么、不用看什么(由哪道门守)、什么一看就越界。

**① 加一个内置功能(写成扩展;例:自动翻译,§4.3 ①)**

| | |
| --- | --- |
| diff 碰的文件 | `packages/shared/contract/translate.ts`(新)、`packages/backend/extensions/translate/**`(新)、`extensions/builtin-extensions.ts`(+1)、`docs/audit/feature-layers-2026-10.json`(+1)、`apps/desktop-react/src/extensions/translate/**`(新)、`src/extensions/builtin-shell-extensions.ts`(+1) |
| 该看 | ① 清单:`settings.key` 不撞、`storage.dir` 不撞、`contracts` 与契约文件域名一致、`requires` 是否真需要、`stages` 的顺序声明有没有理由;② `activate` 里挂了哪几个阶段 —— 每只 transform 的函数体就是审查对象:它读了什么、返回的补丁改了哪几格(类型已经保证改不了别的),一只 observe 里调了哪些 `api.sessions.*`(这些是会产生新一轮或改账本的);挂了 `View` 或 `Plan.systemPrompt / executor / principal` 这类 builtin 档字段要问为什么;②′ 看生效矩阵(§4.5,生成的 `docs/architecture/stage-matrix.md`)里这只功能那一行:在 ACP / 房间下是「生效」还是「不适用」,与功能的意图是否一致,「不适用」的格子壳半边有没有对应的显示;③ 契约三样各几条、`recover` 指向真存在的查询;④ 壳半边订了哪些信号、Store 的乐观 / 命令 / 对账顺序;⑤ 测试是不是经 `ExtensionHost.load` + `transform / observe` 打到它(不是直接 new 内部类) |
| 不用看 | 名册两行(`core:gate` + `extension:drill` 证明功能外只动这几处);核心全部零 diff(`core:gate`);别的扩展零 diff(`extension:gate`:扩展只引 api);transform 有没有改越界字段(`tsc`) |
| 一看就越界 | diff 里出现 `packages/backend/session/`、`toolkit/`、`http-server/` 任何文件(要么它需要新字段 / 新原语 —— 那是②的一笔 —— 要么在走捷径);`extensions/translate/` 里 `import` 了 `@onething/backend/session`(`extension:gate`);transform 里出现 `as any` 或对输入对象赋值(输入是冻结的,运行期也抛);observe 里 `await` 了会影响本轮的东西(observe 不阻塞 Run,所以这种代码是竞态);壳半边出现裸字符串事件名 |

**② 给阶段加一个可改字段,或加一个核心原语(例:`Plan.reject`,§4.3 ⑥;`Session.branch`,§4.3 ④)**

| | |
| --- | --- |
| diff 碰的文件 | 字段:`packages/backend/session/session-stages.ts`(类型 +1 格)、`session-run.ts`(核心读这一格的那一两行)、本篇 §3.3 表(+1 行)、`session/__tests__/session-stages.test.ts`(+1 用例:没人改这一格时行为不变)。原语:`session/session.ts`(+1 方法)、`extension/extension-api.ts`(`api.sessions` +1 签名)、本篇 §3.6 表(+1 行)、测试 |
| 该看 | ① 这一格 / 这个方法有没有功能名(`core:gate`);② 它是不是真的通用 —— 问「还有哪两个今天不存在的功能会用它」,答不出两个就不该加;③ 字段是「只能否决」还是「能放行」(放行类字段要单独说理由);④ 预算与 `onFail` 没变(变了是另一笔) |
| 不用看 | 任何扩展(零 diff);`ExtensionHost`(零 diff,它只读 `STAGES` 表与类型) |
| 一看就越界 | 同一笔里有扩展开始用这个字段(那是两笔);核心里为某只扩展加了 `if`;字段类型里出现 `Session` / `Ledger` 实例;新加了一个阶段(六个是固定的 —— 加阶段要先回到 §3.1 改设计) |

**③ 改核心循环(例:工具结果回模型前的截断策略)**

| | |
| --- | --- |
| diff 碰的文件 | `packages/backend/session/session-local-loop.ts`(默认循环的一两行)或某只原语文件(`provider-call-stream.ts` / `toolkit-runner.ts`)、对应测试 |
| 该看 | 方法体;六个阶段的固定顺序没变(§6.3 与 `execute()` 的行序一致);录像重放的差异是不是只在白名单里说明过的那一类(§9.2) |
| 不用看 | 全部扩展(零 diff —— 这就是改循环不穿层的证明);契约、壳、账本形状(零 diff) |
| 一看就越界 | 同一笔里扩展也动了;`execute()` 里出现扩展 id 或功能名(`core:gate`);新加了 `stages.transform / observe` 调用但 `Stage` 联合类型没加(那不是改循环,是改设计) |

**④ 加一家服务商(例:Mistral)**

| | |
| --- | --- |
| diff 碰的文件 | `packages/backend/extensions/provider-mistral/provider-mistral-extension.ts`(清单 + `api.providers.register(MistralProvider)`)、`…/mistral-provider.ts`(`class MistralProvider extends OpenAIChatProvider`)、`…/__tests__/`、`extensions/builtin-extensions.ts`(+1)、`apps/desktop-react/src/extensions/provider-mistral/provider-mistral-shell.ts`(两行名字)、壳名册(+1) |
| 该看 | v2 §7.4 ①的四条(字段、每个 `override` 的理由、`modelRules()`、测试打请求体字节);外加清单 `settings.key` 是 `ai.providers.mistral` |
| 不用看 | `provider/protocols/**`(零 diff,`provider:gate`);`ProviderRegistry`(零 diff);名册(`provider:drill`) |
| 一看就越界 | diff 出现 `provider/**`(为一家改协议);出现别家目录;`register` 的类不 `extends` 四只协议类 |

**⑤ 第三方插件作者写一个插件(例:一个「每轮结束发飞书通知」的插件)**

| | |
| --- | --- |
| 作者写什么 | `plugin.json`(清单,同一份 `ExtensionManifest` 形状,多 `name / version` 两格给 npm)、`plugin-entry.ts`:`export default (api: ExtensionApi<'user'>) => { api.stages.observe('settle', async (settle, ctx) => { await api.fetch(webhook, …) }) }`、可选描述树 |
| 作者看到什么 | `ExtensionApi<'user'>` 的类型里**没有** `View` 阶段、没有 `Plan.systemPrompt / executor / principal`、没有 `api.host`、没有 React 组件,所以写不出越权的代码;每个阶段的预算与罚则在 §3.3 / §3.7,超时就是 `skipped`;`docs/guides/plugin-authoring.md` 改成按六个阶段写 |
| 审的人(市场审核或用户自己)看什么 | 清单的 `dependencies` / `requires` / `stages`;挂了哪几个阶段(每轮都跑的 Plan / Request / Part 要留意预算);有没有 `api.fetch` 到外网(安装时列出) |
| 一看就越界 | 入口 import 了 `@onething/backend/**`(打包时 `extension:gate` 的第三方版:bundle 里不许出现核心包的说明符);清单自报 `tier` |

---

## §9 迁移与自证

### §9.1 结论

用户迁移期间不看代码,只审最终结构,所以每一笔的完成判据不能是「测试绿」,必须是**行为录像逐字节相同**:动手前用假服务商把一组固定场景录三份(发给模型的请求字节、账本每条事件、推给界面的每一帧),之后每笔重放比对;允许的差异写进白名单并说明。分期先做扩展宿主与一两只最简单的内置功能,证明模型成立,再搬难的。

### §9.2 行为录像

**基座**:今天的 `scripts/shadow-battery.mjs` 已经有真 `dist/server` + 假 OpenAI 兼容服务商 + 29 个场景(`plain-text / tool-loop / permission-denied / abort-* / steering / edit-and-resend / compact / agent-switch …`)+ 冷起底泳道,但它**不记请求字节**(假服务商按标记回放脚本,不落请求),账本只做「重折一致」断言。P0 在它上面加三样:

| 录什么 | 从哪取 | 归一化(录与放两边同一函数) |
| --- | --- | --- |
| 请求字节 | 假服务商收到的每个请求的 body + 头(去 `Authorization`);**每家协议一份夹具**:OpenAI chat / OpenAI responses / Anthropic messages / Gemini 四只协议类各一台假服务商,P4 一家一家迁时录那一家的请求体字节 | 去 `messageId` / `runId` / 时间戳 / 随机 id(按字段名表替换成 `#1 #2 …` 的序号);**哈希在归一化之后重算**:`contentHash` / blob hash 这类盖在正文上的字段,比对时先归一化正文再重算、与记录里的值一起比,否则正文里一个时间戳就连带哈希全变 |
| 账本事件 | 每个会话 `events.jsonl` 每一行 | 同上;`time` 字段替换为序号;blob 引用按 hash 保留 |
| 推给界面的帧 | `GET /api/events` 上的每一帧(`id / event / data`) | 同上;**比逻辑块序列,不比合批分帧**:把 16 ms 合批后的帧拆回「每条记录 / 每个增量」再比,合批行为本身由 `gate:perf` 单独量(帧数 / 时延),不进录像 —— 按字节比对对计时敏感,CI 上会 flaky |

**场景**:29 个沿用,补 §9.1 点名的几个:`goal-continuation`(目标续推两轮)、`collab-room`(房间一条用户消息 → 协调器点两位发言)、`reconnect`(流中断 SSE 重连)、`send-rejected`(忙时带附件被拒)、`title-generation`、`context-update-diff`(变量变了只发 delta)、`scratchpad-ephemeral`(草稿纸进请求不进账本)、`image-output`(假服务商回图)、`voice-flag`、`mcp-dynamic-tool`(假 stdio MCP 连上 / 断开工具面变化)、`acp-external`(假 ACP agent)。

**存放**:**单份基线** `docs/audit/behavior-recordings/<scenario>/{requests,ledger,frames}.jsonl` + `manifest.json`(场景表、假服务商脚本 hash、录制时的 git-sha);每次白名单改动随那一笔重录并提交(录像是审查材料,不是临时文件;按 git-sha 堆多份会无限膨胀)。

**命令**:`bun run behavior:record`(写新基线)、`bun run behavior:replay`(对当前 HEAD 跑同一组场景,与指定基线逐字节 diff;差异按 `docs/audit/behavior-allowlist.json` 过滤;剩余非零 = 红)。**只用 node、临时 store、`ONETHING_CREDENTIALS_KEYRING=file`、假服务商**,不碰真 `~/.onething`,不起 Electron。

**白名单**(`behavior-allowlist.json`)每条:`{ stream: 'requests' | 'ledger' | 'frames', match: { recordType?: string; field?: string; scenario?: string }, reason, since: <笔号> }` —— **按记录类型 / 字段名跨全部场景生效**,`scenario` 只在真是单场景的差异时才填(每一笔都会产生「账本多一种记录」「某记录多一个字段」这种跨 29 个场景的差异,按 `{ scenario, path }` 列会爆炸)。能预见的四条:① 标题生成从 send 路挪到 `observe('settle')`,`session/renamed` 的**序号位置**后移(`recordType: session/renamed`,内容相同);② `skill/activated` 改名 `ext/skills/activated`(P2);③ `request/recipe` 增 `ephemeralHash` 字段、账本多 `run/stage-changed` 记录(P1);④ 合批器不再合并 `voiceSpeakText`,语音标注在 `assistant/part` 的 `annotations.speak` 上(P3,E11)。此外任何差异都要先问用户。

### §9.3 分期(与 §0.3 对应,写回退与用户感受)

| 期 | 第一笔先做什么(证明模型成立) | 回退办法 | 用户能感觉到什么 |
| --- | --- | --- | --- |
| P0 | 录像脚本 + 基线提交 | 删脚本 | 没有 |
| P1 | 第一笔:`session-stages.ts` + `extension/` + 空名册,阶段插进今天引擎的六个位置 → 全部门绿、录像相同(空名册时六个阶段都是空变换)。第二笔起:**title**(`observe('settle')` + `api.models.complete` + `api.sessions.rename`)、**usage**(`observe('request.after')`)、**compaction 策略**(`transform('view')` 返回 `compact`;`beforeTurn` 那段改成只读 `View.compact`)、**translate**(§4.3 ①);然后 `branch` 原语一笔;**最后**换 `Run` + `session-local-loop.ts`,旧引擎留开关到本期末 | 每笔各自 revert;换 `Run` 那笔开关切回 | D1、D2;白名单① |
| P2 | §2.3 甲档一只一笔,scratchpad 先(最小:`transform('plan')` 一次 push + 契约 + 存储) | 旧挂法保留到该只的第二笔 | 没有 |
| P3 | 乙 / 丙档一只一笔;要原语的(acp 执行体、collab 会话种类)先补原语一笔再搬;collab 最后 | 同 P2 | 没有 |
| P4 | 服务商一家一笔成扩展;旧名册留到最后一家 | 同 | 没有 |
| P5 | 契约一域一笔;`LedgerFeed` / `SignalBus` 一笔;壳 Store 一业务一笔 | 同 | D7 |
| P6 | 删 `configure*` 按功能切笔 | 分功能回退 | 没有 |
| P7 | 第三方装载器 + API 映射适配层;删 `PLUGIN_DEFERRED_REGISTRIES` | 适配层留到末尾 | 插件设置页出现在 React 壳 |

### §9.4 提交切法

沿 v2 §0.3b + 本篇 §0.3b 第 7 条。每笔提交信息末尾一行 `behavior: same` 或 `behavior: allowlist #n`,审的人只认这一行加 CI 里 `behavior:replay` 的绿灯。

---

## §10 决策点表

只列用户可感知的行为与产品取舍;技术取舍(六个阶段而不是点表、两种挂法而不是中间件链、三档信任、清单声明顺序、`veto` 只给 `ToolCall.before`、账本记录不透明节点、`ephemeral` 桶、执行体接口)已在正文给理由,施工按正文做。v2 §8 的 D1 / D2 / D4 / D6 / D7 照旧有效(D3、D5 在下面重写)。

| # | 要定什么 | 选项 | 推荐与理由 |
| --- | --- | --- | --- |
| E1 | 第三方插件跑在哪 | a. 同进程(今天),靠档位裁 API + 熔断;b. 子进程扩展宿主(VS Code 的 Extension Host),进程级隔离 | **a**。b 要把 `api` 全部变成 RPC,六个阶段的数据对象天然可序列化(这是「阶段是数据类型」的一个副产品),但预算全要重定;等有真实的「插件把后端拖死」事故再做,阶段的设计不阻碍它 |
| E2 | 内置扩展能不能被用户禁用 | a. 不能(行为与今天同);b. 能,设置页「扩展」一栏列出全部内置与第三方,统一开关;标 `required` 的几只(session 相关的核心工具不是扩展,所以几乎没有)不能关 | **b**。这是「内置也是扩展」的直接兑现,也是用户排查「哪个功能在拖慢」的办法;禁用落盘在 `extension-settings.json` |
| E3 | 服务商集合开放给第三方 | a. 只内置;b. `user` 档可登记,类必须 extends 协议类 | **b**。原来 deferred 的顾虑(在飞请求、历史重建、能力协商)在「登记只影响新 Run」下不成立;用户感知:市场里可以装第三方服务商 |
| E4 | 内置扩展的设置落点 | a. 保留今天的顶层键(`music` / `voice` …),清单 `settings.key` 指过去,不迁数据;b. 全部迁到 `extensions.<id>`,一次性迁移 `settings.json` | **a**。b 对用户零收益且有迁移风险 |
| E5 | 内置扩展懒激活 | a. 全部 `onStartup`(与今天同);b. music / search Worker / mcp / acp 改按需(开面板 / 开开关 / 第一次调用) | **a 起步,b 逐只拍**。每只改懒激活是一笔,用户感知是「第一次打开某面板多等几百毫秒、启动更快」,要录像外的时序证据 |
| E6 | 草稿纸尾块落账 | 同 v2 D3:a. 只记 hash;b. 落正文 | **a**(缺省保持旧行为) |
| E7 | 设置页「扩展」一栏的形态 | a. 一张列表(名字 / 版本 / 档 / 状态 / 开关 / 健康)+ 每只一页按 schema 自画;b. 仍分散在各功能页(今天) | **a**,且各功能页保留(清单 `settings` 的 `ui` 决定它在哪个分组出现)。用户感知:多一个入口,原入口不变 |
| E8 | `Settle.continue` 续推上限 | a. 无限(今天 goal 自己管);b. 核心封顶 50 次 / Run 链,到顶记日志停 | **b**。用户感知:极端情况下 goal 自动续推最多 50 轮后停,面板显示「已到续推上限」 |
| E9 | `cordis` 与自进化(`feature_mount / unmount / inspect`) | 同 v2 D5;本篇的 `ExtensionHost` 天然能「运行期装一只扩展」,自进化若保留就是 `dev` 档的一种装载来源 | 无推荐(产品问题);技术上 b(退役)最省 |
| E10 | `Plan.reject`(扩展拒发)要不要开给 `user` 档 | a. 只 builtin;b. BU | **a 起步**。第三方能让用户「发不出去」是可感知的行为,先只给内置(预算封顶 §4.3 ⑥);有第三方真实需求再拍 b |
| E11 | 语音「边流边说」的落点 | a. 壳按 `Part.annotations.speak` 分句朗读(块结束才有标注,首句出声晚一个块);b. 给 `Part` 的 chunk 开同步可改的 `annotations`(≤ 1 ms 预算) | **a 起步**,实测首句时延不可接受再拍 b;两者都不加点 |
| E12 | 会话无关的应用状态(电台节目单、待办清单、插件开关、模型目录缓存)住哪 | a. 也进一本「应用级账本」(`<store>/app-ledger/events.jsonl`),与会话账本同一套记录 / 回放 / 投影机制,可追溯、可回放;b. 存扩展自己的 `api.storage`(文件),变了发契约里的信号,断线靠 `recover` 查询补 | **b**。a 的收益(追溯)今天没有一个功能真要,代价是第二本账的投影、合批、`resync` 全要再做一遍;b 与今天 `plugin-settings.json` / `todo` 落盘的做法相同,只是加「变了必发信号」与 `recover` 两条规矩(§7b.4 M1)。用户感知:没有;将来真要追溯某个应用状态时,那只扩展自己改成写 `ext/<id>/*` 进会话账本或开 a |
| E13 | 列表查询的缺省页大小与上限 | a. 缺省 50、上限 200;b. 缺省 24(今天消息页的大小)、上限 100 | **a**。会话列表一行很小,50 够一屏半;消息页照旧由契约格自己声明 24。用户感知:侧栏首屏从「全部 469 条」变成 50 条 + 滚动翻页 |
| E14 | 卸载扩展时它的数据删不删 | a. 一律保留(重装即回);b. 一律删除;c. 询问,缺省保留,对话框列出占用 | **c**。a 让「存储」页永远有无主目录,b 会把用户以为还在的东西删掉;c 的对话框就是 §7c.5 那张卡片。禁用(不是卸载)永远保留。写进会话账本的 `ext/<id>/*` 记录任何选项都不删 |
| E15 | blob 孤儿是硬删还是先归档 | a. 可达性判定无引用即硬删;b. 先移进 `orphan/`,30 天后硬删(今天 `sessions:blob-gc` 的做法) | **b**。判据漏认一处时 a 是把一段正文从唯一账本里抹掉;b 的代价是最多 30 天多占一份。用户感知:「存储」页的 blob 行多一格「待回收」 |
| E16 | 派生数据超预算时自动清理还是只提示 | a. 自动按 LRU 滚、超 2 倍整删重建,不打扰;b. 只横幅提示,用户点「清理」 | **a**。派生数据删了零损失,提示只会让用户学到「这个提示可以无视」;blob / truth 永远只提示(§7c.5) |

---

## §11 自审

逐节对照「对象模型 / 代码草图 / 时序图 / 文件布局 / 搬家表」:

| 节 | 对象模型 | 代码草图 | 时序图 | 文件布局 | 搬家表 | 最不放心 |
| --- | --- | --- | --- | --- | --- | --- |
| §2 核心 | ✓(十四对象) | —(各对象的草图在 §3 / §6 / §7) | — | ✓ | ✓(§2.3 的清单即搬家方向) | 「核心十四个对象」里 `Scheduler` 与 `Resources` 是否该再降成扩展?留在核心是因为它们是被多只扩展共用的**机制**而不是功能,但 `Scheduler` 今天登记者只有两处,边界靠 §2.2 那段文字守 |
| §3 扩展模型 | ✓ | ✓(九只阶段 / 相位类型 / 分发 / 名册) | ✓(生命周期) | ✓ | ✓ | **压缩闸落在 `View`,预算 30 s**:这是六个阶段里唯一一个「可以慢」的变换,别的 `View` 变换(goal 折叠、房间投影)本该 50 ms 内返回;预算按阶段不按扩展,所以一只写坏的 `View` 变换能拖住下一次请求 30 s —— 治法是 `StageOutcome.ms` 进 `extension:health`,连续超过 500 ms 的非压缩变换记警告,不加第二套预算 |
| §4 验证 | — | — | — | — | — | `branch` 是 P1 级的新账本结构(记录、投影、壳三处都要认分支),它是六个陌生功能里最贵的一笔,而需求只有「A/B 对比」一个;若用户觉得不值,退路是 ④ 改用今天的子会话做法(壳并排两个会话),矩阵与判据都不受影响,只是「同一条消息的两种回答」散在两个账本里 |
| §5 服务商 / 工具 / 提示词 | ✓ | ✓ | —(沿 v2 §A.4) | ✓ | ✓ | 服务商作为 `user` 档集合时凭证句柄的形状(`Credentials` 句柄怎么 apply 到请求)本篇只写了一句,施工前要补一页 |
| §6 一轮 | ✓ | ✓ | ✓ | ✓(沿 v2 §B.5) | ✓(沿 v2 §B.6 + §3.10) | `View` 的 `hide / replace` 两只补丁同时来自 goal 与 collab 时顺序由清单 `stages.view.after` 声明;今天 `prepareHistoryInputForModel` 的顺序是「房间投影 → goal 折叠」还是反过来,录像会告诉我们,声明要照录像写 |
| §7 协议 / 事件 / Store / 装配 | ✓(沿 v2) | ✓ | —(沿 v2) | ✓ | —(沿 v2) | 账本记录「不透明节点」让壳半边自己折,意味着 shared reducer 不再是「壳与后端折同一份」的全部 —— 扩展的 `fold` 有两份实现。要么规定后端也不读 `ext/` 节点的内容(今天的写法),要么把 `fold` 放进 shared 的契约文件旁边 |
| §7b 数据建模 | ✓(命令 / 记录 / 信号三栏;Card / Detail / Ref / Page 四只形状) | ✓(形状、契约例子、入门层翻译) | — | —(`shared/contract/shapes.ts` 一只文件) | ✓(§7b.7 现状对照) | `Inline<T>` 把「可能很大的字符串」改成联合类型,壳里每个读它的地方都要分支;`contract:gate` ⑦靠 JSDoc `@large` 标记,漏标的字段门看不见 —— 补救是把 16 KB 当运行期守卫:`Dispatcher` 对任何超 16 KB 的 `string` 字段在 dev 下抛 |
| §7c 磁盘资源 | ✓(布局表一行的形状;五类 + run / backup) | —(原语签名只有一句) | — | ✓(`storage-layout.ts` 取代三套路径表) | ✓(§7c.8) | 可达性 GC 依赖每个归属方的 `refs()` 写对;写漏一处 = 归档一段正文(E15 的 30 天是唯一保险)。补救:`storage:gate` ⑤ 在录像场景结束后跑一次 dry-run GC,孤儿数必须为 0 —— 任何归属方漏登引用,门当场红 |
| §8 审的人 | — | — | — | — | — | ② 的判据「还有哪两个今天不存在的功能会用它」靠人问,没有门;`branch` 与 `reject` 各自都答得出两个,但这条规矩本身只能写在文档里 |
| §9 迁移 | — | — | — | — | — | 录像把合批器的分批也录进去,SSE 帧的字节比对会对计时敏感;若 CI 上不稳,就要把 `frames` 归一化成「合并后的逻辑块序列」,那会漏掉合批行为的改动 |

**用户只读 §0 与 §3,能不能知道加一个新功能该写什么、写在哪?** 能:§0.2 说「写在 `extensions/<id>/` + 契约 + 壳半边,名册各一行」,§3.3 说「六个阶段各能改什么」,§3.5 说「四张表怎么登记」,§4.3 ①给了逐文件清单,§8 ①给了审查清单。读不出来的是「我的功能要不要新字段」—— 这要对着 §3.3 那六只类型看:要改的东西在类型上是 `readonly` 或根本没有,就是 §8 ②的一笔,而且那一笔的 diff 里不许出现这个功能的名字。

**新人只看入门层(§7b.6 的成员表)能不能写出自动翻译?** 能:§7b.6 那十二行只用了 `stages.observe`、`models.complete`、`ledger.append`、`rpc.implement`、`settings.get` 五个入门层成员;他需要知道的阶段只有 `settle` 一个、字段只有 `lastAssistant` 一格。写不出来的是壳半边 —— 折痕行怎么画要读 §7.4 的 `defineShellExtension`;所以 `extension-authoring.md` 的第一个例子要连壳半边那八行一起给,不然「写出一个功能」只写了一半。

## 附录 A:证据

本篇的摸底在两份盘点里,不重抄,file:line 为 2026-10-09 工作树:

- **现有扩展点形状**(插件 API 三十来个成员(`plugin-api-types.ts:215` 起)与 18 个 scope 家族、预算表、触发器单相位、12 格运行时槽、`PromptSource` / `CorePromptFragment`、`ToolSpec` / `Tool` / `Catalog` / 拦截器形状、`ResourceProvider` / `ResourceSpec` 与 10 个 scheme、25 条出进程事件、38 种账本记录、21 个设置顶层键、`SchedulerTaskRegistration`、壳的 `ContentKind` / `RENDERERS` / `STAGE_ITEMS` / `PANEL_HEADERS` / `UI_ANCHORS`、`createQuery / createMutation` 签名、各目录行数、`shadow-battery.mjs` 29 场景与「不记请求字节」):`scratchpad/s55/a-infra.md`。
- **每个内置功能今天怎么挂进核心**(20 个功能逐个的 TOOL / PROMPT / TRIGGER / PORT / RPC / EVENT / LEDGER / SETTINGS / STORAGE / RESOURCE / SCHEDULER / UI / GLUE 表与判决;「核心点名功能」计数:`engine/` 13 只文件点名 agent ×6、usage ×4、media ×4、skill ×4、collab / mcp / plugin ×3 …,`agent-loop/` 也不干净:二十来只非测试文件出现 goal / collab / scratchpad / radio / scheduler 字样(`agent-loop-system-prompt.ts`、`agent-loop-runner.ts`、`agent-loop-tool-orchestration.ts`、`agent-loop-message-sources.ts`、`agent-loop-turn-principal.ts:55`、`agent-loop-runtime-turn.ts:87` …)):`scratchpad/s55/b-features.md`。
- v2 的证据附录(六块的病根 file:line)照旧有效:`docs/design/rewrite-2026-10/architecture-v2.md` 附录与 `scratchpad/s53/*.md`。
- 外部参照:**Kubernetes admission webhook**(对象先过 mutating 再过 validating 再落 etcd;顺序声明、超时即跳过或拒绝(`failurePolicy`)、控制面不认识任何策略名 —— 本篇「阶段数据 + transform(keep / veto)」的直接来源)、**Pandoc filter / Babel / ESLint**(插件是 AST 变换或访问者,改不了遍历本身 —— 「只改数据不改流程」的来源)、**Vercel AI SDK middleware**(只有 `transformParams / wrapGenerate / wrapStream` 三点,挂在模型调用对象上 —— `Request.params` 那一格)、**Claude Code hooks**(`PreToolUse` 的 deny 与 `Stop` 的 `decision: block`;点少、JSON 进出)、VS Code 的 contribution points / activation events / extension host(内置扩展与第三方同一套 `package.json` 清单与 `activate(context)`;懒激活;宿主进程隔离)、pi coding agent 的 extensions(`agent_before_settle` 可要求一次续推 —— `Settle.continue` 的来源)。反面教材:Emacs advice(什么都能包,所以谁也不敢读)、Koa 中间件链(`next()` 让每层拥有对后续全部步骤的否决权,审的人无法从类型上回答「它改不了什么」)。
- 第一稿(10-09 上午,38 点表 + 狗粮证明 26 缺口)的内容在 git 历史里,本篇不再保留;它的狗粮表降级后的版本是 §4.4。

## 附录 B:渐进式披露的现状证据(§7b.7)

file:line 为 2026-10-09 工作树,`packages/` 省略。

| 已经这样做 | 位置 |
| --- | --- |
| 会话列表只回元数据 | `shared/ipc/sessions.ts:113-120`(注释写明 `list` 一直是元数据,旧类型标 `GetSessionsResponse` 是说谎) |
| 消息页游标 + `hasMoreBefore / After` | `shared/ipc/chat.ts:1127-1142`(`SessionMessagesPageAnchor` / `SessionMessagePageCursor`)、`backend/session/session-client-api-server-projection.ts:433-467` |
| 尾页带 `watermark`、blob 只带引用 | `backend/session/session-reads.ts:245-257`、`session-events-reads.ts:404-406` |
| 账本行 64 KB 落 blob;`BlobRef { hash, bytes, mime? }` | `shared/session/events/types.ts:68-72, 84`;`backend/session/session-blob-store.ts:141-150` |
| 工具结果 16 KB 侧表、展开时单独取 | `backend/session/session-page-results.ts:36-63`(常量在 `:63`) |
| 正文 data URL 1 KB 换占位 | `backend/session/session-assistant-parts.ts:43-60` |
| 工具输出预算 4000 行 / 256 KB,溢出落文件 | `backend/toolkit/toolkit-output-budget.ts:39, 103-114` |

| 没有这样做 | 位置 | 按 §7b.5 改成 |
| --- | --- | --- |
| 会话列表不分页(入参只有 `workspaceId`) | `shared/ipc/sessions.ts:108-111` | `list: { input: PageRequest & {…}, output: Page<SessionCard> }` |
| 媒体库列表条目带 `base64? / dataUrl` | `shared/ipc/media.ts:132, 170, 186-193` | `MediaAssetCard { …, thumb: Ref }`,`get` 回 `Ref` |
| agents 列表回整份定义(含 prompt 正文) | `shared/ipc/agents.ts:125-129, 212` | `Page<AgentCard>` + `get` |
| 插件列表回整份目录条目外加背景描述符搭车 | `shared/ipc/plugins.ts:496-502, 538` | `Page<ExtensionCard>`;背景描述符走自己的信号 |
| 笔记名册整份 | `shared/ipc/notes.ts:64-69, 108` | `Page<VaultCard>` |
| 定时任务运行史只有 `limit` 没有游标 | `shared/ipc/scheduler.ts:204-207, 247` | `PageRequest` / `Page<RunCard>` |
| `success: boolean + error?: string` 信封 | `shared/ipc/agents.ts:125-129`(同形状遍布 `plugins.ts` / `scheduler.ts`) | 契约 `errors` 码 + 抛 `ContractError`(M5) |
| 进程内全局事件总线 `EventBus.emit(<字符串>)` | `backend/event/`(`GenericEventBus`),`shared/ipc/session-command.ts:34-40` 的命令上总线 | 账本记录 + 契约信号(§7b.2) |

## 附录 C:磁盘资源的现状证据(§7c.8)

file:line 为 2026-10-09 工作树,`packages/backend/` 省略。

| 已经这样做 | 位置 |
| --- | --- |
| 日志管家只删归档与转储,按份数 / 天数 / 总量滚 | `logging/logging-janitor.ts:44-53`(策略表)、`:133`(`class LogDirJanitor`) |
| 会话 blob 引用扫描 GC,dry-run 缺省、孤儿归档 | `scripts/session-blob-gc.ts:1-16`;判据在 `session/session-blob-gc.ts`,与 `sessions:verify` 共用 `collectSessionBlobRefHashes` |
| 缓存目录自述「删了只是多打一发网络」 | `storage/storage-paths.ts:318-322` |
| 原子写:pid + 时间 + 计数的临时名,清理残留 | `storage/storage-json-file.ts:200-217`;`storage-durable-json.ts:23-25` |
| 带版本号的文件 | 凭证池 `credentials/credentials-pool.ts:273-275`(`version: 2` × 三档 `encryption`);备份清单 `storage/storage-store-backup.ts:207` |
| 迁移先留底再逐条校验 | `credentials/credentials-locked-state.ts:108`(`.migrating` → 校验 → 改名备份) |
| 备份排除运行期文件 | `storage/storage-store-backup.ts:23, 124, 183` |
| 租约只给备份 / 恢复 | `storage/storage-store-lock.ts:121`(`run/*.lock`) |

| 没有这样做 | 位置 | 按 §7c 改成 |
| --- | --- | --- |
| 三套路径表:49 只 getter、一整套同名函数、功能自己拼 | `storage/storage-paths.ts:30-405`;`storage/storage-store-layout.ts:25-164`;`note/note-migration.ts:154,187,196`、`project-dir/project-dir-persistence.ts:40`、`collab/collab-room-folder.ts:44`、`collab/collab-board-store.ts:46`、`collab/collab-room-runtime.ts:189`、`collab/actors/collab-actors-scheduler-log.ts:170`、`collab/actors/collab-actors-migrate.ts:78,88`、`gateway/gateway-channel-identity-store.ts:27`、`theme/theme-catalog.ts:450`、`session/session-client-api-app-state.ts:60`、`search/search-service-setup.ts:96,106`、`toolkit/builtin/toolkit-builtin-feature-runtime.ts:39`、`credentials/credentials-default-space-migration.ts:129,357,504,747`、`auth/auth-token-store.ts:39`、`scheduler/scheduler-bound.ts:35`、`acp/acp-session-links.ts:244` | 一张 `STORE_LAYOUT` 表 + `storage.pathOf()`;`storage:gate` ② |
| 无人回收的目录 | `tool-outputs/`(`storage-paths.ts:215`,溢出由 `toolkit/toolkit-output-budget.ts:156` 写,无删)、`file-mutations/`、`screenshots/`、`debug/`(`storage-store-layout.ts:29,102,138`)、`cache/`、`media/`、`models/embeddings/`、`backups/` | 布局表 `retention` + 核心 GC 原语(§7c.3) |
| 后台工具日志写进系统临时目录 | `tool/tool-background-jobs.ts:36-39`(`os.tmpdir()/headless-core-tool-outputs`) | `temp` 类,进 store |
| 两套原子写 | `storage/storage-durable-json.ts:23`(`writeDurableJson`)与 `storage/storage-json-file.ts:206-215`(`writeJsonAtomic`) | 一只 `storage.writeAtomic` |
| 账本没有版本号 | `sessions/<id>/meta.json` 没有 `ledgerVersion`(`session/session-event-log.ts` 读账本不看版本) | `meta.json` 加 `ledgerVersion`(P1,不动 `events.jsonl`) |
| 会话相关真相在会话目录外、删房间硬删 | `collab/collab-room-folder.ts:44`、`collab-room-runtime.ts:189`(`fs.rmSync(..., { recursive: true, force: true })`) | 进账本 `ext/collab/*` 或 `ext/collab/truth/` |
| 备份带着派生 / 临时 / 日志 | `storage/storage-store-backup.ts:23`(只排除 `run` 与 `store-restore.pending`) | 按 `kind` 排除 derived / temp / log |

