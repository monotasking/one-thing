# 架构与数据流:目标设计 v2(2026-10-09,设计稿,未开工)

> **已被 v3 取代,保留作参考**(2026-10-09):用户拍定内置功能与第三方插件用同一套扩展 API 之后,骨架改成「小核心 + 扩展」,正本是 `docs/design/rewrite-2026-10/architecture-v3.md`。本篇的 §A 服务商类结构、§C 契约、§D 事件、§E Store、§F 装配、§7.4 审查清单、§0.3b 提交切法与附录证据仍被 v3 原样引用;§B 一轮对话与 §0.3 分期以 v3 为准。
>
> 起因:`docs/design/rewrite-2026-10/data-flow.md`(v1)被用户否决 —— 它是一张「在现有结构上哪里不对补哪里」的清单,没有说目标结构里有哪些对象、各自负责什么、数据按什么顺序在它们之间流过;服务商一节照抄旧文档「不为每家造子类」的结论,没有回答「一家服务商的全部能力应该住在哪」。
> 用户 10-09 已确认的方向:**基类 + 协议中间类 + 每家一个子类,一家的全部能力写在它自己的类上**。
>
> 这一版是设计。六块(服务商、会话与一轮对话、前后端协议、事件与订阅、前端数据层、后端装配)每一块都有五样东西:对象模型、代码草图、时序图、文件布局、今天 → 目标的搬家表。摸底证据(逐跳表、file:line)不重复抄,统一放在文末附录并指向 v1 的附录与 `scratchpad/s53/` 的六份摸底。
>
> 读法:每一节开头两三句就是结论;行话第一次出现就地解释;全文一个东西只有一个名字(名字表在 §0.4)。代码草图是能照着写的 TypeScript,不是速记。文中路径都相对仓库根。

## §0 一页总览

### §0.1 一张图

六块之间的关系:界面上的 **Store**(每个业务一个数据对象)经 **契约**(Contract,一份文件同时定义命令、查询、事件三样)调后端;后端的 **HttpServer** 把命令与查询分发给各功能的 **Api** 处理函数,处理函数直接调 **Session** 这类业务对象的方法并等到真实结果;Session 把每个事实写进 **Ledger**(账本),账本每写一条就推给 **LedgerFeed**,不落盘的瞬时消息走 **SignalBus**;两者经同一条 SSE 回到界面的 **EventHub**,再由 Store 折成屏幕状态。一轮对话由 **Run** 对象跑,它从 **ProviderRegistry** 拿到某家 **Provider** 的实例调 `streamTurn`。所有这些对象由 **Backend** 根对象在构造时一步传一步地建好,没有「先装后用」的槽。

```mermaid
flowchart LR
  subgraph 界面 apps/desktop-react
    UI[组件] --> ST[Store<br/>ChatStore / SettingsStore …]
    ST --> CC[ContractClient<br/>client.of(sessionContract)]
    EH[EventHub] --> ST
  end
  subgraph 契约 packages/shared/contract
    K[Contract<br/>commands / queries / events]
  end
  CC -. 类型来自 .-> K
  CC -->|POST /api/rpc| HS
  HS -->|GET /api/events| EH
  subgraph 后端 packages/backend
    HS[HttpServer<br/>Dispatcher + EventStream] --> API[各功能的 Api<br/>implementContract(sessionContract, …)]
    API --> S[Session]
    S --> L[Ledger]
    L --> LF[LedgerFeed]
    S --> R[Run]
    R --> PR[ProviderRegistry]
    PR --> P[Provider 子类<br/>DeepSeekProvider …]
    R --> TK[Toolkit → PermissionDesk]
    TK --> SB[SignalBus]
    LF --> HS
    SB --> HS
    B[Backend 根对象<br/>构造时建好一切] -. 持有 .-> S
    B -. 持有 .-> PR
    B -. 持有 .-> HS
  end
```

### §0.2 改完以后读代码是什么体验

拿「发一条消息」说:在 `ChatStore.send()` 上按 F12,跳到 `sessionContract.commands.send` 的类型;对这个契约按「查找引用」只有两个实现者 —— 界面的 `ChatStore` 和后端的 `session-api.ts`;打开后端那一只,`send` 处理函数的第一行是 `sessions.get(sessionId).send(input)`,再按 F12 进 `Session.send()`:它先 `ledger.append(userMessage(...))`,再 `new Run(...)`,`run.start()` 返回 `{ messageId, runId }`,这就是 RPC 应答里的东西。想看模型收到了什么,打开 `Run.start()`,它调 `ModelView.build()` 得到历史与上下文更新两样,再调 `provider.streamTurn(turn)`;想看 DeepSeek 怎么发思考参数,打开 `vendors/deepseek/deepseek-provider.ts`,这一家所有的覆盖都在这一个类里,按 `override` 关键字扫一遍就知道它与协议默认行为差在哪几处。

拿「加一家服务商」说:新建一个目录,写一个 `class XxxProvider extends OpenAIChatProvider`,把 id、名字、鉴权、目录来源、型号规则写成字段,把需要改的行为写成 `override` 方法;在 `providers.ts` 名册加一行;壳的两份 i18n 各加一行名字。没有 manifest 表、runtime 表、dialect 配方、registerDialect、五处扫表。

拿「读后端装配」说:`assembleBackend()` 是一个一百多行的函数,从上到下是 `new Storage()`、`new Settings(storage)`、`new Credentials(storage, host.keyring)`、`new ProviderRegistry(PROVIDERS, { fetch, credentials, settings })`……每个对象要什么,就在它的构造函数签名上;没有 `configure*`、没有 `getCurrentBackend()`、没有「装到一半才有」的东西。

### §0.3 分期表

| 期 | 做什么 | 对应块 | 依赖 | 能否单独回退 | 用户能感觉到什么 |
| --- | --- | --- | --- | --- | --- |
| P1 契约 | `defineContract` 一份文件三样;错误码必填;SDK 由契约生成类型;壳零裸字符串事件名 | C | 无 | 能(旧 `defineRouter` 保留到最后一个域迁完) | 没有 |
| P2 事件 | `LedgerFeed` + `SignalBus` 两种来源、一条 SSE;序号只用账本 seq;断线恢复只有「resync 一次 + 各 Store 自查」一套;出进程名单 = 契约里的 `events` | D | P1 | 能 | 没有 |
| P3 会话命令 | `Session` 类;11 条命令变具名方法并返回真实结果;命令不再上事件总线 | B 前半 | P1 | 能 | 发送被拒当场在气泡上看到(D1) |
| P4 一轮对话 | `Run` + `ModelView` + `ContextUpdate`;「账」与「模型眼睛」同源;trace 折 `context/turn-update`;eval 走同一只 Run | B 后半 | P3 | 能 | 轨迹面板多一行「上下文更新」(D2) |
| P5 服务商 | `Provider` 基类 + 四只协议中间类 + 14 只子类;名册一张;删 manifest / runtime / dialect / registerDialect / factory switch | A | 无(可最先做) | 能(一家一家迁,旧工厂保留到最后) | 没有 |
| P6 壳数据层 | 每个业务一只 `XxxStore` 类;删 port 层与 composer 的 sink;测试缝只剩假传输 | E | P1、P2 | 能 | 没有 |
| P7 装配 | `assembleBackend()` 构造图;删 `configure*/reset*`(86 / 72 只)、`backend-current.ts`、宿主端口表;宿主差异收成 `HostProfile` 一个对象 | F | P5(服务商先成类) | 分功能回退 | 没有 |

P1 → P2 → P3 → P4 一条线;P5 可最先独立做;P6 等 P1、P2;P7 最后。每期的「能否单独回退」靠的是旧路保留到该期末尾才删。

### §0.3b 提交切法:每笔一件事(10-09 用户定的评判标准:一笔改动 review 起来有多容易)

1. **每笔只做一类改动,能单独看懂**。一笔是下面四类之一,不混:① 新增(新文件 + 名册一行);② 搬家(纯搬,行为不变);③ 机械替换(同一种改法批量落到 N 处);④ 行为改动(逻辑真变了)。一笔的标题写明是哪一类。
2. **机械替换单独成笔、只替换不夹带逻辑**。例子:`backend-current.ts` 那 65 处 `getStreamEngine()` 改构造参数;`GenericEventBus → LedgerFeed` 改名;47 只 `defineClientApi → implementContract`;壳 22 处 `events.on('…')` 改契约句柄。每笔附一条**让审的人 10 秒确认「全是同一种替换」的证明**,写进提交信息:
   - 改名 / 换调用:`git diff --stat` 之外附 `git diff -U0 | grep '^[-+]' | grep -v '^[-+][-+]' | sed 's/^[-+]//' | sort | uniq -c | sort -rn | head` —— 删行与加行应当只在**一对**模式上计数相等(例如 `-getStreamEngine()` 与 `+this.deps.sessions` 各 65 行,别的模式零);
   - 纯搬家:`bun run split:prove <拆前文件> <拆后文件…>`(已有门,断言每条顶层声明的源文本拆前拆后多重集相等);
   - 批量正则替换:提交信息里给出那条 `rg … | xargs sed` 命令,审的人在父提交上重跑一遍、`git diff` 为空即证明。
3. **搬家与行为改动绝不同笔**:先一笔纯搬(`split:prove` 绿),下一笔改逻辑;审行为改动那一笔时 diff 里只有逻辑。
4. **新增一家 / 一个功能 / 一种事件一笔**:diff 只在它自己的目录 + 名册一行(+ 壳的 Store / i18n),§7.4 写了审的人该看什么。
5. **删旧路单独成笔,放在该期末尾**:删除笔的 diff 只有减号;审的人只需确认「删的东西在这一期之前已经没有调用者」(附 `rg <旧名> packages apps --glob '!**/__tests__/**'` 零命中)。
6. **一笔不超过一个人半小时能审完**:机械替换 N 大时按目录切成几笔,每笔同一条证明。

### §0.4 名字表(全文只用这些名字)

| 名字 | 是什么 | 不是什么 |
| --- | --- | --- |
| 契约 Contract | `packages/shared/contract/<域>.ts` 里一份文件定义的命令、查询、事件三样 | 不是「路由」「通道」 |
| 命令 / 查询 / 事件 | 请你做 / 请你答 / 告诉你发生了 | 命令不是事件;事件没有应答 |
| 账本事件 ledger record | `events.jsonl` 的一行,带 `seq` | 信号没有 seq |
| 信号 signal | 不落盘的推送(待答卡、设置变了、终端输出……),契约 `events` 里声明 | 不回放 |
| Store(壳) | 界面上一个业务的数据对象(`ChatStore`、`SettingsStore`) | 不是 `<store>` 目录(那个全文写「store 目录」) |
| Provider(后端) | 一家服务商的类 | 不是「型号家族」 |
| 协议类 | `OpenAIChatProvider` 这四只中间类 | 从前叫 wire / dialect,本篇不用这两个词 |
| Run | 一轮对话(一条用户消息引起的一次模型调用 + 工具循环)的对象 | 不是「回合」turn(turn 是 Run 里的一次模型请求) |
| ModelView | 「模型这一轮看到什么」的唯一计算者 | 不是投影 Projection(那是屏幕看到什么) |
| Backend | 后端根对象 | 不是「宿主」(宿主是桌面 / CLI / server 三种进程) |

---

## §A 服务商

### A.1 结论

一家服务商 = 一个类,它的全部能力(鉴权、模型目录、型号规则、思考参数、用量换算、错误映射、额度、OAuth、原生工具、附件处理)要么是这个类的字段,要么是这个类的方法;协议层(今天的四条 wire)是四只抽象中间类,把「一次请求怎么发、流怎么解」写死在模板方法里,子类只覆盖协议留出的钩子;一家的「变体」(claude-code 之于 claude)是子类的子类。名册是一张类的数组,`ProviderRegistry` 负责把类变成实例并回答「有哪些家 / 某家在哪」。读者的心智模型只剩一句:**`Provider` 说一家能做什么,协议类说这类接口怎么说话,每家的类说这一家与协议默认差在哪几处**。

### A.2 对象模型

| 对象 | 负责 | 不负责 | 持有 / 调用 |
| --- | --- | --- | --- |
| `Provider`(抽象基类) | 定义一家服务商对外的全部能力:身份字段、`models()`、`modelRules()`、`quota()`、`oauth`、`nativeTools()`、`streamTurn()` | 不知道任何线协议;不读设置、不读凭证文件 | 由 `ProviderRegistry` 构造,构造时拿到 `ProviderDeps`(fetch、logger、凭证读取器、设置读取器) |
| `HttpProvider`(抽象,extends Provider) | `streamTurn` 的模板方法:组请求 → 鉴权头 → 发 → 解流 → 收尾;请求转储;超时;错误归类 | 不知道任何一家 | 调用自己的受保护钩子 `buildBody` / `parseStream` / `authHeaders` / `mapError` / `readUsage` |
| 四只协议类 `OpenAIChatProvider` / `OpenAIResponsesProvider` / `AnthropicMessagesProvider` / `GeminiProvider`(抽象,extends HttpProvider) | 实现这类接口的消息编码、流解析、工具调用编码,以及思考参数、用量换算、错误映射的标准写法(都是普通 protected 方法) | 不知道任何一家;不读名册 | 被各家子类继承;子类覆盖或一行调用父类方法 |
| 每家的类(`DeepSeekProvider` 等 14 只) | 这一家的事实(字段)与差异(`override` 方法) | 不写别家的名字(变体除外,只许 extends 自己的父家) | extends 某只协议类;OAuth 的家持有一份 `OAuthFlow` 纯数据(住同目录);别的能力都是方法体 |
| `CustomOpenAIChatProvider` 等四只 | 用户自定义服务商:从设置里的一条记录构造,协议由记录指定 | 没有 OAuth、额度、原生工具 | extends 对应协议类;由 `ProviderRegistry` 按设置实例化 |
| `ExternalAgentProvider`(extends Provider) | ACP 外部 agent 当作一家服务商 | 没有 HTTP 管线 | 调 `AcpManager.streamPrompt` |
| `ModelFamily`(`ClaudeModels` / `GeminiModels` / `OpenAIModels` 三只对象) | 一个型号家族的知识:认 id、展示名、上下文长度、缺省思考风格 | 不是服务商;不发请求 | 被「自家」的 Provider 当字段持有(`ClaudeProvider.family = ClaudeModels`),被转售家(openrouter、copilot)经 `MODEL_FAMILIES.describe(id)` 查 |
| `ProviderRegistry` | 从名册构造实例(一家一只,进程内长命);按 id 取;列出;按设置实例化自定义家;回答「哪两家是一家」(读 `family` 字段) | 不认识任何一家 | 持有 `Map<string, Provider>`;被 `Run`、`providers` Api、`QuotaService`、`OAuthService`、`ModelCatalog` 调 |
| `ProviderDeps` | 构造时递进类里的依赖:`fetch`(受管 fetch)、`logger`、`credentials`(按家取密钥 / token)、`settings`(按家取用户选项) | — | 由 `assembleBackend` 组一次 |
| `Turn` | 一次模型请求的输入:消息、工具面、思考意图、采样、`ProviderConfig`(baseUrl、模型、这个空间的凭证句柄) | — | 由 `Run` 组,传给 `provider.streamTurn(turn)` |

谁持有谁:`Backend` → `ProviderRegistry` → 各家实例 → 协议类的方法。凭证与设置不在实例里缓存:`HttpProvider.authHeaders(turn)` 每次经 `deps.credentials.resolve(this.id, turn.config.space)` 现取(今天凭证池就是这么轮换的),设置经 `deps.settings.providerOptions(this.id)` 现读。

### A.3 代码草图

**基类**(`packages/backend/provider/provider-base.ts`):

```ts
/** 一家服务商是什么、能做什么,全在这个类上。字段是事实,方法是能力。 */
export abstract class Provider {
  abstract readonly id: string                       // 'deepseek'
  abstract readonly name: string                     // 'DeepSeek'(壳的 i18n 另有一份,这里是后备)
  abstract readonly auth: AuthSpec                   // { kind: 'apiKey', envVars: ['DEEPSEEK_API_KEY'] } | { kind: 'oauth', flow: OAuthFlow };设置页按它画表单
  abstract readonly defaultBaseUrl: string
  abstract readonly defaultModel: string
  readonly billing: 'api' | 'subscription' = 'api'
  /** 变体(订阅那一半)填它:parent 是 API 那一半的 id,tag 是合并卡片上的小标签。 */
  readonly family?: { parent: string; tag: string }
  readonly supportsCustomBaseUrl: boolean = true
  readonly icon: string = this.id

  constructor(protected readonly deps: ProviderDeps) {}

  /** 这一家的模型列表。每家自己写一行:`deps.catalog.fromModelsDev('deepseek')` / `fromEndpoint(this, '/models')` / 静态数组。 */
  abstract models(): Promise<ModelInfo[]>
  /** 目录里没有这个型号时的兜底行;缺省没有。 */
  fallbackModel(modelId: string): ModelInfo | undefined { return undefined }
  /** 型号规则表:哪些型号能思考、档位有哪些、走哪种思考风格。 */
  abstract modelRules(): readonly ModelRule[]
  /** 额度 / 用量查询。缺省「这家不提供」。 */
  async quota(): Promise<ProviderQuota | undefined> { return undefined }
  /** 这一轮要挂的原生工具名(如订阅登录下的原生出图)。缺省没有。 */
  async nativeTools(ctx: NativeToolsContext): Promise<readonly string[]> { return [] }
  /** 这家接口的错误码 → 人话;缺省空表。 */
  errorDescriptions(): Readonly<Record<string, string>> { return {} }
  /** 一次模型请求。协议类实现;每家不覆盖它,覆盖它调用的钩子。 */
  abstract streamTurn(turn: Turn): AsyncIterable<TurnEvent>
}
```

**HTTP 模板方法**(`provider-http.ts`),顺序写死,子类不可覆盖 `streamTurn`:

```ts
export abstract class HttpProvider extends Provider {
  async *streamTurn(turn: Turn): AsyncIterable<TurnEvent> {
    const body = new RequestBody()
    await this.buildBody(turn, body)                  // 协议类:消息、工具、采样、思考 —— 内部调下面几只钩子
    const headers = { ...(await this.authHeaders(turn)), ...this.extraHeaders(turn) }
    const response = await this.send(turn, this.endpointUrl(turn), headers, body)   // 统一的超时、转储、重试
    const quota = this.quotaFromHeaders(response.headers)
    if (quota) yield { type: 'provider-data', data: { type: 'quota', quota } }
    for await (const chunk of this.parseStream(response, turn)) yield* this.decode(chunk, turn)
    yield this.finishEvent(turn)
  }
  // ---- 每家可覆盖的钩子(都有协议默认)----
  protected async authHeaders(turn: Turn): Promise<Record<string, string>> {
    const material = await this.deps.credentials.resolve(this.id, turn.config)      // apiKey 或 OAuth token,池里轮换
    return this.auth.kind === 'oauth' ? { authorization: `Bearer ${material.token}` } : this.apiKeyHeader(material.apiKey)
  }
  protected extraHeaders(turn: Turn): Record<string, string> { return {} }
  protected endpointUrl(turn: Turn): string { return joinUrl(turn.config.baseUrl ?? this.defaultBaseUrl, this.endpointPath) }
  protected sampling(turn: Turn, body: RequestBody): void { /* 协议默认:temperature / top_p 原样 */ }
  protected extraBody(turn: Turn): Record<string, unknown> { return {} }
  protected prepareAttachments(messages: AgentMessage[], turn: Turn): Promise<AgentMessage[]> { return Promise.resolve(messages) }
  protected quotaFromHeaders(headers: Headers): ProviderQuota | null { return null }
  // ---- 协议类必须实现的(每家可再覆盖)----
  protected abstract readonly endpointPath: string
  protected abstract buildBody(turn: Turn, body: RequestBody): Promise<void>
  protected abstract parseStream(response: Response, turn: Turn): AsyncIterable<unknown>
  protected abstract decode(chunk: unknown, turn: Turn): Iterable<TurnEvent>
  /** 思考强度怎么写进请求体。协议类给这类接口的标准写法;自家不一样的在自己类上直接写。 */
  protected abstract thinkingParams(turn: Turn, body: RequestBody): void
  /** 从流块里认出思考增量;认不出返回 undefined。 */
  protected abstract readReasoningDelta(chunk: unknown): string | undefined
  /** 多轮回传:这家要把思维链原样送回去时,产出它的线上形状;缺省不回传。 */
  protected replayReasoning(message: AgentMessage): unknown { return undefined }
  /** 用量换算:把这家的 usage 字段读成统一的 Usage。 */
  protected abstract readUsage(raw: unknown): Usage
  /** 错误映射:状态码 + 响应体 → 统一的 ProviderError。 */
  protected abstract mapError(status: number, body: unknown): ProviderError
}
```

这里没有 `ThinkingStyle` / `UsageNormalizer` / `ErrorMapper` 这类策略对象:思考参数、用量换算、错误映射各是一只方法,协议类写标准写法,每家不一样的在自己类上直接写方法体。读者在 `DeepSeekProvider` 里看到 `thinkingParams` 就是 DeepSeek 发的字段,不用再跳到某个常量对象里看。

**协议类**(`protocols/openai-chat/openai-chat-provider.ts`),只写协议、不写任何一家:

```ts
export abstract class OpenAIChatProvider extends HttpProvider {
  protected readonly endpointPath = '/chat/completions'
  protected async buildBody(turn: Turn, body: RequestBody): Promise<void> {
    const messages = await this.prepareAttachments(turn.messages, turn)
    body.set('model', turn.config.model)
    body.set('messages', encodeOpenAIChatMessages(messages, this.messageOptions(turn)))
    if (turn.tools.length) body.set('tools', encodeOpenAIChatTools(turn.tools))
    this.thinkingParams(turn, body)
    this.sampling(turn, body)
    body.merge(this.extraBody(turn))
  }
  /** OpenAI 兼容接口的标准写法:`reasoning_effort`。不思考就一个字段都不发。 */
  protected thinkingParams(turn: Turn, body: RequestBody): void {
    if (turn.thinking.enabled) body.set('reasoning_effort', turn.thinking.effort)
  }
  /** 不少兼容家用 `thinking: { type: 'enabled' | 'disabled' }`(kimi、zhipu、qwen 的一部分型号)—— 写成父类里的普通方法,子类一行调用。 */
  protected thinkingTypeParams(turn: Turn, body: RequestBody): void {
    body.set('thinking', { type: turn.thinking.enabled ? 'enabled' : 'disabled' })
  }
  protected readReasoningDelta(chunk: OpenAIChatChunk): string | undefined { return chunk.choices?.[0]?.delta?.reasoning_content ?? undefined }
  /** 标准 usage:`prompt_tokens` / `completion_tokens` / `prompt_tokens_details.cached_tokens`。 */
  protected readUsage(raw: OpenAIChatUsage): Usage {
    const cached = raw.prompt_tokens_details?.cached_tokens ?? 0
    return { uncachedInput: raw.prompt_tokens - cached, cacheRead: cached, output: raw.completion_tokens, reasoning: raw.completion_tokens_details?.reasoning_tokens ?? 0 }
  }
  protected mapError(status: number, body: unknown): ProviderError { return mapOpenAIChatError(status, body) }   // 同目录 openai-chat-errors.ts 的一只普通函数
  protected parseStream(response: Response, turn: Turn) { return parseSseJson<OpenAIChatChunk>(response) }
  protected *decode(chunk: OpenAIChatChunk, turn: Turn): Iterable<TurnEvent> { /* text / tool_calls / this.readReasoningDelta / this.readUsage / finish */ }
  /** 协议内可调的小开关,子类按需覆盖。 */
  protected messageOptions(turn: Turn): OpenAIChatMessageOptions { return { includeAssistantReasoning: false } }
}
```

**一家**(`vendors/deepseek/deepseek-provider.ts`),这一家的一切在这一个文件里;读者照着它能写第二家:

```ts
export class DeepSeekProvider extends OpenAIChatProvider {
  readonly id = 'deepseek'
  readonly name = 'DeepSeek'
  readonly auth: AuthSpec = { kind: 'apiKey', envVars: ['DEEPSEEK_API_KEY'] }
  readonly defaultBaseUrl = 'https://api.deepseek.com'
  readonly defaultModel = 'deepseek-chat'
  readonly modelIdentity = { brands: ['deepseek', 'deepseek-ai'] }

  /** 模型目录:models.dev 的 `deepseek` 键。 */
  override models(): Promise<ModelInfo[]> { return this.deps.catalog.fromModelsDev('deepseek') }

  /** 型号规则:vision 实验族收图;v4 / flash / pro 可开关思考,只收 high / max 两档;reasoner 恒思考无旋钮。 */
  modelRules(): readonly ModelRule[] {
    return [
      { test: /vision/, caps: { vision: true } },
      { test: /(^|[^a-z])v4|^deepseek-(flash|pro)\b/, caps: { reasoning: true }, profile: { toggleable: true, defaultOn: true, efforts: ['high', 'max'], defaultEffort: 'high' } },
      { test: /reasoner/, caps: { reasoning: true }, profile: { toggleable: false, defaultOn: true, efforts: [] } },
      { test: /(?:)/, caps: { reasoning: false } },
    ]
  }

  /** 余额:`GET /user/balance`。 */
  override async quota(): Promise<ProviderQuota> {
    const res = await this.deps.fetch(`${this.defaultBaseUrl}/user/balance`, { headers: await this.authHeaders(this.deps.turnForQuota(this.id)) })
    const body = await res.json() as { balance_infos: { total_balance: string; currency: string }[] }
    return { kind: 'balance', amount: Number(body.balance_infos[0].total_balance), currency: body.balance_infos[0].currency }
  }

  /** 思考是推断出来的:调用方不说话时 reasoner 类型号自己开;开着就发 `thinking: { type: 'enabled' }`,关着就发 disabled,reasoner 一个字段都不发。 */
  protected override thinkingParams(turn: Turn, body: RequestBody): void {
    if (/reasoner/.test(turn.config.model)) return
    this.thinkingTypeParams(turn, body)                                   // 与 kimi / zhipu 同一种写法,父类里的普通方法
  }
  private thinkingEnabled(turn: Turn): boolean { return /reasoner/.test(turn.config.model) || turn.thinking.enabled }

  /** 思考开着就不发 temperature —— 按推断后的状态判。 */
  protected override sampling(turn: Turn, body: RequestBody): void {
    if (turn.request.temperature === undefined) return
    if (this.thinkingEnabled(turn)) { turn.warn('setting-dropped', 'temperature is not sent while thinking is enabled'); return }
    body.set('temperature', turn.request.temperature)
  }

  /** usage:DeepSeek 直接报缓存命中 / 未命中,reasoning 在 `completion_tokens_details`。 */
  protected override readUsage(raw: DeepSeekUsage): Usage {
    return {
      uncachedInput: raw.prompt_cache_miss_tokens ?? raw.prompt_tokens - (raw.prompt_cache_hit_tokens ?? 0),
      cacheRead: raw.prompt_cache_hit_tokens ?? 0,
      output: raw.completion_tokens,
      reasoning: raw.completion_tokens_details?.reasoning_tokens ?? 0,
    }
  }

  /** 带 tools 的多轮不回传 reasoning_content 会 400。 */
  protected override messageOptions(): OpenAIChatMessageOptions { return { includeAssistantReasoning: true, imageDetailValues: DEEPSEEK_IMAGE_DETAIL_VALUES } }
}
```

**变体**(`vendors/claude-code/claude-code-provider.ts`):claude-code 是 claude 的 OAuth 版,差异只有登录方式、几个头、计费与额度 —— 子类的子类正好只写这几行:

```ts
export class ClaudeCodeProvider extends ClaudeProvider {
  override readonly id = 'claude-code'
  override readonly name = 'Claude Code'
  override readonly auth: AuthSpec = { kind: 'oauth', flow: CLAUDE_CODE_OAUTH }     // flow 对象住同目录 claude-code-oauth.ts
  override readonly billing = 'subscription' as const
  override readonly family = { parent: 'claude', tag: 'Claude Code' }
  override readonly supportsCustomBaseUrl = false
  /** OAuth 通路:凭据在 authorization 头,不发 x-api-key,外加四个 beta 头与固定的 system 首块。 */
  protected override extraHeaders(): Record<string, string> { return { 'anthropic-beta': CLAUDE_CODE_OAUTH_BETA_HEADERS } }
  protected override systemHeader(): string { return 'You are Claude Code, Anthropic\'s official CLI for Claude.' }
  /** 订阅额度在响应头上,零额外请求。 */
  protected override quotaFromHeaders(headers: Headers): ProviderQuota | null { return readAnthropicRateLimitHeaders(headers) }
}
```

同理 `GrokOAuthProvider extends GrokProvider`(只改 `auth` 与 `billing`)、`KimiCodeProvider extends KimiProvider`、`CodexProvider extends OpenAIProvider`(多 `oauth`、`quota`、`nativeTools`、`models()` 覆盖、`mapError` 覆盖 —— codex 是最重的一家,它的 oauth / quota / native-tools 三个小对象各住一个兄弟文件,类只引用它们)。

**名册与登记表**(`providers.ts` / `provider-registry.ts`):

```ts
/** 名册:一家一行,顺序 = 设置页顺序。这是全包唯一列出所有家的地方。 */
export const PROVIDERS = [
  DeepSeekProvider, ClaudeProvider, ClaudeCodeProvider, OpenAIProvider, CodexProvider, GeminiProvider,
  GrokProvider, GrokOAuthProvider, KimiProvider, KimiCodeProvider, ZhipuProvider, QwenProvider,
  OpenRouterProvider, GithubCopilotProvider,
] as const satisfies readonly (new (deps: ProviderDeps) => Provider)[]

export class ProviderRegistry {
  private readonly builtin: ReadonlyMap<string, Provider>
  constructor(private readonly deps: ProviderDeps, roster: typeof PROVIDERS = PROVIDERS) {
    this.builtin = new Map(roster.map(Ctor => { const p = new Ctor(deps); return [p.id, p] }))
  }
  /** 内置家 + 设置里的自定义家(`CustomOpenAIChatProvider` 等四只按记录的协议构造,每次现读设置)。 */
  list(): Provider[] { return [...this.builtin.values(), ...this.customFromSettings()] }
  get(id: string): Provider { return this.find(id) ?? throwUnknownProvider(id) }
  /** 哪两家是一家:读变体的 `family.parent`,不另有表。 */
  familyOf(id: string): { api: Provider; subscription?: Provider }
  /** 给界面的投影(`providers.list` 查询用):只取字段,不带方法。 */
  describe(id: string): ProviderInfo
}
```

名册是一张**类**的数组而不是实例数组,是因为实例要 `ProviderDeps` 才能构造,而名册文件不该知道 deps 从哪来。全文只剩一种「小对象」:`OAuthFlow`(`auth.flow`)—— 它是给 `OAuthService` 跑登录流程用的一张纯数据(URL、scopes、client id),不是策略;思考参数、用量、错误、额度、目录都是方法。`thinkingWires` 全局登记表、`registerDialect` / `getDialect`、`auth-registry` 扫表、`quota-registry` 扫表全部删掉。

### A.4 时序图:一次模型请求

```mermaid
sequenceDiagram
  participant Run
  participant Reg as ProviderRegistry
  participant P as DeepSeekProvider
  participant H as HttpProvider(模板方法)
  participant C as Credentials
  participant Net as 受管 fetch
  Run->>Reg: get('deepseek')
  Reg-->>Run: provider
  Run->>P: streamTurn(turn)
  Note over P,H: streamTurn 定义在 HttpProvider,DeepSeekProvider 不覆盖
  H->>P: buildBody(turn, body)  [OpenAIChatProvider 实现]
  P->>P: prepareAttachments(messages)  [协议默认]
  P->>P: thinkingParams(turn, body)  [DeepSeek 覆盖,内部一行调父类 thinkingTypeParams]
  P->>P: sampling(turn, body)  [DeepSeek 覆盖]
  H->>P: authHeaders(turn)
  P->>C: resolve('deepseek', turn.config)
  C-->>P: { apiKey }
  H->>Net: POST baseUrl + endpointPath
  Net-->>H: Response(SSE)
  H->>P: quotaFromHeaders(headers)  [协议默认 null]
  loop 每个 chunk
    H->>P: parseStream / decode(chunk)  [OpenAIChatProvider 实现]
    P->>P: readUsage(raw)  [DeepSeek 覆盖]
    H-->>Run: TurnEvent(text-delta / tool-call / usage …)
  end
  H-->>Run: TurnEvent(finish)
```

每一步都是一个具名方法:F12 从 `Run` 里的 `provider.streamTurn` 跳到 `HttpProvider.streamTurn`,再从每只 `this.xxx()` 跳到 `OpenAIChatProvider` 或 `DeepSeekProvider` 的实现(编辑器按 `override` 链给出全部实现者)。唯一的动态点是 `ProviderRegistry.get(id)` 按 id 取实例 —— 它是一张由名册构造的 `Map`,F12 到 `PROVIDERS` 数组就能看到全部候选。

### A.5 文件布局

```
packages/backend/provider/
  provider.ts                         入口:export { Provider, HttpProvider, ProviderRegistry, PROVIDERS, type Turn, type TurnEvent … }
  provider-base.ts                    abstract class Provider + AuthSpec / ModelRule 类型
  provider-http.ts                    abstract class HttpProvider(模板方法、超时、转储、错误归类)
  provider-registry.ts                class ProviderRegistry
  providers.ts                        名册 PROVIDERS(全包唯一列出各家的地方)
  provider-turn.ts                    Turn / TurnEvent / RequestBody / Usage 类型
  provider-catalog.ts                 class ModelCatalog(fromModelsDev(key) / fromEndpoint(provider, path) 两只方法;各家 models() 一行调)
  protocols/
    openai-chat/
      openai-chat-provider.ts         abstract class OpenAIChatProvider
      openai-chat-messages.ts         消息 / 工具编码
      openai-chat-errors.ts           错误表
      openai-chat-usage.ts            默认 usage 路径
    openai-responses/ …               同上四件
    anthropic-messages/ …
    gemini/ …
  families/
    model-families.ts                 MODEL_FAMILIES.describe(id)(读下面三只)
    claude-models.ts / gemini-models.ts / openai-models.ts
  vendors/
    deepseek/
      deepseek-provider.ts            class DeepSeekProvider(读者从这里进)
      deepseek-thinking.ts            DEEPSEEK_INFERRED_THINKING(只因为它超过一屏才单独成文件)
      deepseek-quota.ts
      __tests__/deepseek-provider.test.ts
    claude/claude-provider.ts
    claude-code/claude-code-provider.ts, claude-code-oauth.ts
    codex/codex-provider.ts, codex-oauth.ts, codex-quota.ts, codex-native-tools.ts, codex-models.ts
    … 14 家
  custom/
    custom-openai-chat-provider.ts    class CustomOpenAIChatProvider extends OpenAIChatProvider(从设置记录构造)
    custom-openai-responses-provider.ts / custom-anthropic-provider.ts / custom-gemini-provider.ts
  external/
    external-agent-provider.ts        class ExternalAgentProvider extends Provider
```

读者从哪进:想知道「一家是什么」打开 `vendors/<id>/<id>-provider.ts`;想知道「这类接口怎么说话」打开 `protocols/<协议>/<协议>-provider.ts`;想知道「所有家」打开 `providers.ts`;想知道「一家能做什么」打开 `provider-base.ts`。

### A.6 今天 → 目标的搬家表

| 今天 | 目标 | 处置 |
| --- | --- | --- |
| `vendors/<id>/<id>-manifest.ts`(`ProviderManifest` 纯数据:id / name / dialect / auth / models / billing / quotaSource / family / dials / modelRules / modelRuleTable / envVars / modelIdentity / catalogAliases / errorDescriptions / seed / reasoningWires) | `<id>-provider.ts` 的 readonly 字段:`id` `name` `auth` `modelIdentity`(catalogAliases 并入) `billing` `family` `dials` `modelIdentity` `seed`;`modelRules()` 方法(表仍可放 `<id>-model-rules.ts`);`errorDescriptions()` 方法;`dialect` 字符串**删**(由 extends 表达);`quotaSource` 字符串**删**(由 `quota()` 表达);`reasoningWires` **删**(思考覆盖的合法值 = 协议类里思考方法的名字,由 `ProviderRegistry.describe()` 列出) | 搬 + 删 |
| `vendors/<id>/<id>-runtime.ts`(`VendorRuntime` 钩子:thinkingWires / quotaSources / oauth / createModelsFetcher / fallbackModels / nativeTools / createProvider) | `thinkingParams()` / `quota()` / `auth.flow` / `models()` / `fallbackModel()` / `nativeTools()`;`createProvider` **删**(构造由 `ProviderRegistry` 做) | 搬 + 删 |
| `vendors/<id>/<id>-dialect.ts`(`defineXxxDialect({...})` 配方:usage / sampling / parts / attachments / extraBody / thinkingIntent / quotaFromHeaders / providerOptions) | 同名方法的 `override`:`readUsage` / `sampling` / `messageOptions` / `prepareAttachments` / `extraBody` / `thinkingIntent` / `quotaFromHeaders` | 搬 |
| `vendors/{claude,gemini,deepseek,codex}/<id>-agent-provider.ts`(只有测试在引) | — | 删 |
| `vendors/provider-vendor-manifests.ts` + `provider-vendor-runtimes.ts` + `VENDOR_FAMILIES` | `providers.ts` 一张名册;家族由变体的 `family.parent` 字段表达,`ProviderRegistry.familyOf()` 算 | 合并 |
| `base/provider-base-agent.ts` `BaseAgentProvider`、`base/provider-base-http-agent.ts` `HttpAgentProvider` | `provider-base.ts` `Provider`、`provider-http.ts` `HttpProvider`(模板方法原样搬,`dialect` 参数删:策略由 `this.xxx()` 钩子给) | 改名 + 搬 |
| `base/provider-base-dialect.ts` `Dialect` 接口 + `registerDialect` / `getDialect` / `listDialects` | **删**:Dialect 的每一格变成 `HttpProvider` 的一只受保护钩子;自定义服务商的「接口类型下拉」改读四只 `Custom*Provider` 的静态 `label` | 删 |
| `base/` 里的策略接口 `AuthStrategy` / `UsageNormalizer` / `ErrorMapper` / `SamplingPolicy` / `CachePolicy` / `ToolChoicePolicy` / `PartCodec` / `AttachmentChannel` / `ToolCallCodec` | `AuthStrategy` → `authHeaders()` 方法;`UsageNormalizer` → `readUsage()`;`ErrorMapper` → `mapError()`;`SamplingPolicy` → `sampling()`;`CachePolicy` → `cache()`;`ToolChoicePolicy` → `toolChoice()`;`PartCodec` / `ToolCallCodec` → 协议目录里的编码函数;`AttachmentChannel` → `prepareAttachments()` | 接口变方法 |
| `wires/provider-openai-chat-wire.ts` 等 4 只 Wire 类 + `wires/provider-wires-*-{messages,errors,usage,options,tool-schema}.ts` | `protocols/<协议>/<协议>-provider.ts` + 同目录的 messages / errors / usage / thinking | 搬 + 改名 |
| `dialects/provider-dialects-*-recipe.ts`(四份 `define*Dialect` + `create*Provider`)、`provider-dialects-custom-*.ts`、`provider-dialects-runtime-transport.ts` | 配方函数**删**(类就是配方);`custom-*` → `custom/` 四只类;`runtime-transport` 的能力推导 → `HttpProvider.transportCapabilities(turn)` | 删 + 搬 |
| `thinking/` 17 只 `ThinkingWire` 类 + `thinkingWires` 全局登记表 | 协议级的变成协议类上的普通 protected 方法(`thinkingParams` 标准写法 + 几家共用的 `thinkingTypeParams` 等具名方法);自家的变成自家类上的 `override thinkingParams` / `readReasoningDelta` / `replayReasoning` 方法体;登记表与 17 只类**删** | 方法化 |
| `provider-factory.ts` 的 `switch (dialect.wire)` 与 `agentProviderRuntimeFactories` 表 | **删**:协议由类的继承决定 | 删 |
| `auth/auth-registry.ts`、`quota/provider-quota-registry.ts`、`provider-native-tools.ts`、`settings-model-registry-service.ts`、`provider-client-api-models.ts` 五处各自扫 `VENDOR_RUNTIMES` | 五处改调 `registry.get(id).auth` / `.quota()` / `.nativeTools()` / `.models()` | 改读 |
| `provider-manifest.ts` 的 `ProviderManifestRegistry`(内置 + 自定义) | `ProviderRegistry` | 合并 |
| `model-families/` 5 文件 | `families/`(不变,改名去 `provider-` 前缀是因为目录已经说明了) | 搬 |
| `provider-call/`(`generateChatResponse`、`createAgentProviderFromRuntime`、辅助模型) | 留在 `provider-call/`,但只剩「拿 registry.get(id) 调 streamTurn」与辅助模型的便民函数;`createAgentProviderFromRuntime` **删** | 瘦 |
| `provider:gate`(某家 id 不出现在自己目录外) | 保留;加一条例外:变体目录只许 import 父家的 `<parent>-provider.ts` | 改门 |
| `provider:drill`(断言名册外只动两份名册 + 两份 i18n) | 改断言:名册外只动 `providers.ts` 一行 + 两份 i18n | 改门 |

### A.7 两个设计取舍的理由

**变体用继承,不用组合**:claude-code 与 claude 的差只有「登录方式、几个头、计费、额度来源」,而共同的是「协议、型号规则、思考风格、用量、错误表」—— 差的那部分正好是子类里五个 `override`。用组合要么把 claude 的一切导出来再在 claude-code 里逐个引用(今天 `grok-oauth` 复用 `GROK_DIALECT_SPEC` 就是这样,读者得翻两个目录),要么造一个「变体描述对象」再让某处按它拼 —— 那又回到了表 + 配方。继承的代价是 `provider:gate` 要放一条例外(变体 import 父家),这条例外本身就是文档:看到 `extends ClaudeProvider` 就知道它是谁的变体。

**型号家族不是服务商**:claude 系型号可以从 claude、claude-code、openrouter、github-copilot 四家买到;「这个 id 叫什么、上下文多长、缺省会不会思考」是型号的事,不是卖家的事。所以 `ModelFamily` 是三只纯数据对象,自家的 Provider 把它当字段(`ClaudeProvider.family = ClaudeModels`,用来生成自己的型号规则),转售家在 `modelRules()` 里经 `MODEL_FAMILIES.describe(id)` 查。家族不进名册、不是类。

**显式优于聪明 —— 哪些抽象留、哪些删(10-09 用户定的评判标准:一笔改动 review 起来有多容易)**:

| 抽象 | 处置 | 理由 |
| --- | --- | --- |
| `ThinkingWire` 策略对象 + 全局登记表(17 只类) | **删**,改成协议类与各家类上的方法(`thinkingParams` / `readReasoningDelta` / `replayReasoning`) | 审 DeepSeek 的思考改动时只看 `deepseek-provider.ts` 一只文件的一个方法;从前要看 `deepseek-thinking.ts` 的类、`runtime.ts` 的登记、`manifest.ts` 的 `reasoningWires`、型号规则表的 `wire` 字段四处 |
| 几家写法完全相同的思考字段(`thinking.type` 三家、`reasoning_effort` 多家) | 抽成**协议父类里的普通 protected 方法**(`thinkingTypeParams`),子类一行调用 | 省重复且不多跳:F12 从子类那一行直接到父类方法体;不是表、不是注册 |
| `UsageNormalizer` + `UsagePathTable`(路径表驱动) | **删**,改成 `readUsage(raw)` 方法里直接读字段 | 表驱动要读者先懂「路径表怎么解释」;直接写 `raw.prompt_cache_hit_tokens ?? 0` 谁都看得懂,行数相当 |
| `ErrorMapper` 策略对象 | **删**,改成 `mapError(status, body)` 方法;协议级错误表仍是同目录一只普通函数 `mapOpenAIChatError` | 一家特殊的错误(codex)在自己类里 override,审的人看一处 |
| `SamplingPolicy` / `CachePolicy` / `ToolChoicePolicy` / `AttachmentChannel` 接口 | **删**,改成 `sampling()` / `cache()` / `toolChoice()` / `prepareAttachments()` 方法 | 同上 |
| `CatalogSpec` 字段 + `deps.catalog.fetch(this, spec)` 按 kind 分派 | **删**,`models()` 改为抽象方法,每家一行 `deps.catalog.fromModelsDev('deepseek')` | 「按 kind 分派」是读者要多跳一次的地方;一行直接调用更直白 |
| `ModelRule[]` 型号规则表(`test: RegExp, caps, profile`) | **保留**,写在 `modelRules()` 方法体里 | 这是「十几个型号 id 各有什么能力」的事实,写成 if 链比表更长且更难对照;审的人看一张表每行一个型号族 |
| `AuthSpec` 字段(`{ kind: 'apiKey' } \| { kind: 'oauth', flow }`) | **保留**为字段 | 设置页要按它画表单,是事实不是策略;鉴权**行为**(`authHeaders`)仍是方法 |
| `OAuthFlow` 纯数据 | **保留**(同目录 `<id>-oauth.ts`) | 它是 URL / scopes / clientId 一张表,给 `OAuthService` 跑流程;没有行为 |
| `ProviderRegistry.get(id)` 的 Map | **保留** | 按 id 取实例是唯一的动态点;候选集就是名册数组,F12 可达 |

**空子类的顾虑**:14 家里 6 家只有字段、没有一个 `override`。这不是空类 —— 字段就是这一家的事实,从前它们是一张 manifest 表,现在是一个类的字段,行数一样,但读者不必再去另两个文件拼它的行为。

---

## §B 会话与一轮对话

### B.1 结论

一个会话是一个 `Session` 对象:它收命令(`send` / `edit` / `abort` / `respondPermission` …,每条是一个方法、返回真实结果)、把每个事实写进自己的 `Ledger`、从账本折出 `Projection`。一轮对话是一个 `Run` 对象:由 `Session.send()` 造出来,负责「算模型看什么 → 调服务商 → 跑工具 → 记账」,直到 `run/end`。「模型这一轮看到什么」只有 `ModelView` 一个计算者:历史重建、上下文更新的去重账、trace 的指纹都从它取,所以「账」与「模型眼睛」不可能分叉 —— 这不是补丁,是结构:上下文更新先落账,请求正文再从落账的那条记录渲染出来。命令不再经事件总线,RPC 应答等的是 `Session` 方法的返回值,所以「追踪不到底」与「应答早于引擎」两件事同时消失。

### B.2 对象模型

| 对象 | 负责 | 不负责 | 持有 / 调用 |
| --- | --- | --- | --- |
| `Sessions` | 会话的登记表:`get(id)` / `create()` / `list()` / `delete(id)`;活会话的 LRU;会话元数据索引(`index.json`) | 不跑模型 | 持有 `Map<string, Session>`;被 `session-api.ts`、`resources`、调度器调 |
| `Session` | 一个会话的命令面与读面:`send` / `editAndResend` / `retry` / `abort` / `compact` / `steer` / `retractSteer` / `followUp` / `respondPermission` / `respondInteraction` / `resumeAfterConfirm`(11 条,与今天 `SESSION_COMMAND_TYPES` 一一对应);`projection()` / `page()` / `trace()` | 不知道 HTTP、不知道壳;不直接调服务商 | 持有 `Ledger`、`Projection`、当前 `Run?`、`steering` / `followUp` 两个队列;造 `Run` 时把 `RunDeps` 递进去 |
| `Ledger` | `<store>/sessions/<id>/events.jsonl` 的唯一写者与读者:`append(record) → seq`(同步分号、排队落盘)、`read(after)`、`flush()`;写失败抛;检测外来写者抛 | 不折投影 | 每 `append` 后同步调 `LedgerFeed.publish(sessionId, record)` |
| `Projection` | 从账本折出来的内存状态(`packages/shared/session/projection/` 的 reducer,壳折同一份);`messages`、`activeRun`、`compactedThrough`(压缩锚点,**只在这里算**) | 不写盘 | 被 `Session`、`ModelView`、`page()` 读 |
| `Run` | 一轮:`start()` 返回 `{ messageId, runId }` 后在后台继续;内部顺序 `ModelView.build → ContextUpdate.diff → ledger.append(context/turn-update) → provider.streamTurn → ToolLoop → run/end` | 不决定权限(问 `Toolkit`);不知道壳 | 持有 `ModelView`、`Recorder`、`AbortController`;调 `ProviderRegistry.get()`、`Toolkit.run()` |
| `ModelView` | 「模型这一轮看到什么」:`history()`(从 `Projection` 按 `compactedThrough` 切片、goal drive 折叠、剥流式空消息)与 `visibleContextBlocks()`(历史上每条 user 消息的 `turnContext` 折成 `Map<blockId, content>`,只数 `history()` 里还在的消息) | 不渲染请求体 | 读 `Projection`;被 `Run`、`ContextUpdate`、`Recorder`(指纹)、eval 调 |
| `ContextUpdate` | 本轮要附在最新 user 消息上的上下文块:`collect()` 从 `PromptComposer` 的 turn 通道取块;`diff(view)` 与 `view.visibleContextBlocks()` 比出 `{ set, removed }`;`render(delta)` 生成 `<context-update>` 字节 | 不决定块从哪来(那是 `PromptSource`) | 被 `Run` 调;delta 落账后由 `Recorder.rendered()` 渲染 —— 请求里的字节来自账本记录,不来自内存变量 |
| `Recorder` | 把 `Run` 的每一步写成账本记录:`run/start`、`request/recipe`(指纹盖**渲染后**的正文)、`assistant/chunks`(16ms 攒批)、`tool/call` `tool/result`、`run/end` | 不判业务 | 调 `Ledger.append` |
| `ToolLoop` | 模型要调工具时的循环:每个 `tool_call` → `Toolkit.run(invocation)` → 结果回模型 | 不授权 | 调 `Toolkit`(`validate → plan → authorize → apply → budget` 管线不变) |
| `PermissionDesk` | 待答询问:`ask(request) → Promise<Decision>`;`respond(sessionId, toolCallId, decision) → RespondResult`(`settled` / `ignored:{reason}`,**真实结果**);`pending(sessionId)`;降级桥(无人值守 60s / 系统回合 120s)在这里按 `Run.principal` 挑,`mcp_consent` 也走这里 | 不知道工具 | 发信号 `permission.asked / settled`(经 `SignalBus`);被 `Toolkit` 的 `Authorizer` 与 `Session.respondPermission` 调 |

`SessionDeps` 里的可选字段(`collab?` / `steering?`)是这一块唯一的「缺席 = 没这能力」写法,沿用今天引擎六端口的语义;替代方案是 noop 实现,但 noop 会让审的人看不出这台宿主到底有没有协作 —— 可选字段在 `assembleBackend` 那一行就能看出来。

谁持有谁:`Backend` → `Sessions` → `Session` → `Ledger` / `Projection` / `Run`;`Run` → `ModelView` / `ContextUpdate` / `Recorder` / `ToolLoop`;`Session` 构造时拿到 `SessionDeps { providers, toolkit, permissions, prompts, feed, logger }`,再原样递给 `Run`。今天 `ProductStreamEngine` / `CoreStreamEngine` / `engine-stream-executor` / `engine-agent-loop-executor` / `agent-loop-runner` 五层的职责按上表收进 `Session`、`Run`、`ToolLoop` 三个对象;跨会话的「活动流表」(`getActiveSessionIds`、`abortAll`)归 `Sessions`。

### B.3 代码草图

```ts
/** packages/backend/session/session.ts —— 一个会话。命令是方法,返回真实结果;读面只读投影。 */
export class Session {
  readonly id: string
  private run: Run | undefined
  constructor(id: string, private readonly ledger: Ledger, private readonly projection: Projection, private readonly deps: SessionDeps) {}

  /** 发一条消息。落账用户消息、起一轮;返回时账本里已有 user/message 与 run/start。忙时抛 SessionBusyError(RPC 映射成 code 'busy')。 */
  async send(input: SendInput): Promise<{ messageId: string; runId: string }> {
    this.assertIdleOrSteerable(input)                       // 忙且纯文本 → 转 steering,仍返回真实结果
    const message = this.ledger.append(userMessage(input))  // seq 分好、同步进 feed;落盘排队,失败抛
    this.run = new Run(this, message, this.deps)
    return this.run.start()                                 // run/start 落账后返回;流在后台继续
  }
  abort(reason = 'user'): { aborted: boolean } { return { aborted: this.run?.abort(reason) ?? false } }
  async editAndResend(input: EditInput): Promise<{ messageId: string; runId: string }>
  async retry(messageId: string): Promise<{ runId: string }>
  async compact(): Promise<{ compactedThrough: string }>
  steer(content: string): { messageId: string }
  respondPermission(toolCallId: string, decision: Decision): RespondResult { return this.deps.permissions.respond(this.id, toolCallId, decision) }
  // 读面
  projection(): Readonly<ProjectionState> { return this.projection.state }
  page(request: PageRequest): TailPage                      // 尾页 + watermark(= 账本 seq)
  trace(): TraceView                                        // 只读查询面,折 context/turn-update 等全部事件类型
}

/** packages/backend/session/session-run.ts —— 一轮。 */
export class Run {
  readonly id = createRunId()
  private readonly view: ModelView
  private readonly recorder: Recorder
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
    const prompt = await this.deps.prompts.compose(this.session, this.view)        // system 前缀 + turn 通道的块
    const update = new ContextUpdate(prompt.turnBlocks)
    const delta = update.diff(this.view.visibleContextBlocks())
    if (delta) this.recorder.contextUpdate(this.userMessage.id, delta)             // 先落账
    const turn = this.buildTurn(prompt.system, this.view.history(), this.recorder.renderedTail(this.userMessage.id))  // 再从账本记录渲染
    this.recorder.recipe(turn)                                                      // 指纹盖渲染后的正文
    const provider = this.deps.providers.get(turn.config.providerId)
    await new ToolLoop(provider, turn, this.recorder, this.deps.toolkit).drive()    // 流、工具、回模型,直到 finish
    this.recorder.runEnd('completed')
  }
  abort(reason: string): boolean
}

/** packages/backend/session/session-model-view.ts —— 模型眼睛。历史与去重账都从这里取。 */
export class ModelView {
  constructor(private readonly state: Readonly<ProjectionState>) {}
  history(): readonly ChatMessage[] {
    const after = sliceAfterCompaction(this.state.messages, this.state.compactedThrough)   // 锚点只在投影里
    return collapseSupersededGoalDrives(dropStreamingEmpties(after))
  }
  visibleContextBlocks(): ReadonlyMap<string, string> { return foldTurnContexts(this.history()) }  // 只数模型还看得见的消息
}
```

上下文更新的六病在这个结构里各落到哪:B1(去重账与模型眼睛不同源)—— 两者都读 `ModelView.history()`,没有第二条路;B2(trace 看不到、指纹不盖尾块)—— `Session.trace()` 折全部事件类型,`Recorder.recipe()` 用 `renderedTail()` 的字节;B3(`decided` 集合与编辑重发撞键)—— 没有进程内集合,幂等判据是「账本上这条 user 消息在**这个 runId** 下有没有 `context/turn-update`」,编辑重发是新 Run;B4(草稿纸第二套尾块)—— 草稿纸变成一只 `PromptSource`,块带 `persist: false`,`ContextUpdate.render` 仍渲染它、`Recorder.contextUpdate` 只记它的 hash(D3 待拍);B5(eval 只认字符串)—— eval 用 `new Run(session, message, depsWithFakeProvider)`,没有第二个渲染器;B6(压缩锚点三抄)—— `compactedThrough` 只在 `Projection` 里折。

### B.4 时序图:发一条消息

```mermaid
sequenceDiagram
  participant UI as ChatStore(壳)
  participant API as session-api.ts
  participant S as Session
  participant L as Ledger
  participant F as LedgerFeed
  participant R as Run
  participant V as ModelView
  participant P as Provider
  participant TK as Toolkit
  UI->>API: send({sessionId, text, messageId})  [POST /api/rpc]
  API->>S: sessions.get(id).send(input)
  S->>L: append(user/message)
  L->>F: publish(record seq=n)
  S->>R: new Run(...).start()
  R->>L: append(run/start)
  R-->>S: {messageId, runId}
  S-->>API: {messageId, runId}
  API-->>UI: {ok:true, data:{messageId, runId}}
  Note over R: 后台继续
  R->>V: history() / visibleContextBlocks()
  R->>R: ContextUpdate.diff → delta
  R->>L: append(context/turn-update)
  R->>R: buildTurn(system, history, renderedTail)
  R->>L: append(request/recipe)
  R->>P: streamTurn(turn)
  loop 流
    P-->>R: text-delta / tool-call
    R->>L: append(assistant/chunks)  [16ms 攒批]
  end
  R->>TK: run(invocation)  [工具调用时]
  TK-->>R: Outcome
  R->>L: append(tool/call, tool/result)
  R->>P: streamTurn(下一回合)
  R->>L: append(run/end)
  L->>F: publish(…)
  F-->>UI: SSE ledger 帧(见 §D)
```

命令拿到真实结果:`send` 的应答是 `Session.send()` 的返回值,它在 `user/message` 与 `run/start` 落账之后才返回;引擎忙、带附件被拒、会话不存在都在方法里抛具名错误,由 RPC 层映射成 `code`(§C)。`respondPermission` 同理:`PermissionDesk.respond()` 返回 `{ kind: 'settled' } | { kind: 'ignored', reason: 'no-pending' | 'not-grantable' | 'queued' }`,壳不再停在「已答等确认」。

### B.5 文件布局

```
packages/backend/session/
  session.ts                     入口:export { Sessions, Session, Ledger, type SessionDeps … }
  sessions.ts                    class Sessions(登记表、LRU、index.json)
  session-session.ts             class Session   ← N2 要求功能名打头;读者从这里进
  session-run.ts                 class Run
  session-model-view.ts          class ModelView
  session-context-update.ts      class ContextUpdate(diff / render;从 agent-loop-turn-context.ts 搬)
  session-recorder.ts            class Recorder(从 engine-stream-session-event-recorder.ts 搬)
  session-tool-loop.ts           class ToolLoop(从 engine-stream-tool-orchestrator / tool-execution 搬)
  session-ledger.ts              class Ledger(从 session-event-log.ts / session-event-writer.ts 搬)
  session-projection.ts          class Projection(壳同一份 reducer 的后端持有者)
  session-page.ts                尾页 / watermark 读法
  session-trace.ts               trace 查询面(今天 trace/ 子目录)
  session-api.ts                 第二入口:implementContract(sessionContract, …)(§C)
  __tests__/
packages/backend/permission/
  permission.ts                  入口:export { PermissionDesk }
  permission-desk.ts             class PermissionDesk(从 permission-asks.ts + permission-enforcement.ts 的桥合并)
  permission-policy.ts           evaluate(effects, grants) 纯逻辑(不变)
  permission-grants.ts           grant 存储(不变)
packages/backend/engine/、packages/backend/agent-loop/   → 退役(见搬家表)
```

### B.6 今天 → 目标的搬家表

| 今天 | 目标 | 处置 |
| --- | --- | --- |
| `session/session-client-api-commands.ts` 的 `emit` 处理函数(剥 `presented`、忙时带附件预判、`emitToBus`)+ `event/event-ipc-operations.ts` `emitCoreSessionCommandForIpc` | `session-api.ts` 的 11 个具名处理函数,每个一行 `sessions.get(id).<方法>(input)` | 改写 + 删总线那一跳 |
| `agent-loop/agent-loop-stream-engine.ts` `CoreStreamEngine`(1358 行:命令订阅表、`handleSendMessage` / `handleEditAndResend` / `handleRetryMessage` / `handleCompactContext` / `handleResumeAfterConfirm`、steering / followUp 队列、controller 表) | 命令处理 → `Session` 的方法;队列 → `Session` 字段;controller 表 → `Run.abort()` + `Sessions.abortAll()`;`subscribeToCommands` / `buildCommandHandlers` / `onAnySession('command:*')` **删** | 拆 + 删 |
| `engine/engine-stream-dispatcher.ts` `ProductStreamEngine`(`trackSessionExecution`、产品层 override) | `Session.assertIdleOrSteerable` 与 `Run` | 并 |
| `engine/stream/engine-stream-executor.ts`(`executeMessageStream` / `ensureSessionRun` / `endSessionRun`)、`session/session-runs.ts`(`run/start` `run/end`) | `Run.start()` / `Recorder.runStart` / `runEnd` | 并 |
| `engine/stream/engine-agent-loop-executor.ts`(1242 行)+ `agent-loop/agent-loop-runner.ts`(897 行)+ `agent-loop-executor-*.ts` 五只 | `Run.execute()` + `ToolLoop.drive()`;流块处理 → `Recorder` | 拆 |
| `engine/stream/engine-stream-session-event-recorder.ts`(`assistant/chunks` 攒批、`request/recipe`、`offerDeltaStamp`) | `Recorder`;`offerDeltaStamp` / `claimDeltaStamp`(`event/event-delta-stamp.ts`)**删**(流式正文只走账本小批,§D) | 搬 + 删 |
| `engine/engine-session-turn-context.ts` `SessionTurnContext`(`decided` 集合、字段闸)+ `agent-loop/agent-loop-turn-context.ts` `TurnContextLedger` | `ContextUpdate`(diff / render);`decided` 集合**删**;幂等看账本 | 搬 + 删 |
| `engine/stream/engine-stream-message-helpers.ts`(`collapseSupersededGoalDrives`、`prepareHistoryInputForModel`、`applyTurnContextToBuiltContent`)+ `agent-loop/agent-loop-history.ts`(`summaryUpToMessageId` 切片)+ `session/projection/session-projection-model-history.ts` | `ModelView.history()` 一处 | 合三为一 |
| `prompt/prompt-turn-delivery.ts`(eval 自己那份贴块) | **删**;eval 调 `Run` | 删 |
| `scratchpad/scratchpad-service-bound.ts` 的瞬态尾块 + `agent-loop/agent-loop-runtime-turn.ts` `applyAgentLoopEphemeralTail` | `ScratchpadPromptSource`(`channel: 'turn', persist: false`) | 改写 |
| `session/trace/session-trace-assemble.ts`(switch 缺 `context/turn-update`) | `session-trace.ts`,折全部事件类型(用 reducer 的 exhaustive switch 保证不漏) | 搬 + 补 |
| `permission/permission-asks.ts` `Permission`(`ask` / `respond` / `getPendingPrompts`、`targetChannel` 比对)+ `permission-enforcement.ts` 五只桥 + `mcp/mcp-elicitation.ts` 直调 `ask` | `PermissionDesk`:`targetChannel` **删**(应答经 RPC 已认证,无跨通道冒充面);降级桥按 `Run.principal` 挑,`mcp_consent` 同路 | 并 |
| `http-server-routes.ts` 的 `POST /api/permissions/:id/respond` + `permission-client-api-pending.ts` 自维护的 pending Map | **删**(只剩 `session.respondPermission` 一条路) | 删 |
| `session/session-commands.ts` `sessionCommands`(写面)/ `session-reads.ts` `sessionReads`(读面)/ `session-event-log.ts` / `session-event-writer.ts` / `session-event-broadcast.ts` | 写面 → `Ledger.append` + `Projection`;读面 → `Session.projection()` / `page()`;`broadcast` → `LedgerFeed` | 并 |
| `session/session-repository.ts`、`session-store.ts`(`index.json`、`meta.json`) | `Sessions`(index)+ `Session`(meta) | 搬 |
| `backend-current.ts` 的 `getStreamEngine()`(11 处) | 调用者改为构造时拿到 `Sessions` | 删 |
| `SESSION_COMMAND_TYPES` 11 条、`SessionCommand` 联合、`SessionBusMessage = SessionEvent \| SessionCommand` | 11 条变 `sessionContract.commands` 的 11 个键;`SessionBusMessage` **删** | 改契约 |

---

## §C 前后端协议

### C.1 结论

线上只有三种东西:**命令**(请你做)、**查询**(请你答)、**事件**(告诉你发生了)。命令与查询走同一个 RPC 信封 `POST /api/rpc`,事件走同一条 SSE `GET /api/events`。一个域的三样东西写在**一份契约文件**里(`packages/shared/contract/<域>.ts`),后端用 `implementContract(契约, 处理函数)` 实现,界面用 `client.of(契约)` 调用,两端的类型都从这一份推出来;错误是 `{ code, message, details? }` 且 `code` 必填;调用者身份(`Caller`)由 HTTP 边界铸一次,处理函数以参数收到,永不读信封。F12 路径:壳的 `ChatStore.send` → 契约的 `commands.send` → 后端 `session-api.ts` 的 `send` —— 契约是铰链,对它按「查找引用」恰好只有一边一个实现者。

### C.2 对象模型

| 对象 | 负责 | 不负责 | 持有 / 调用 |
| --- | --- | --- | --- |
| `Contract`(每域一只,`defineContract` 的返回值) | 声明域名、命令表、查询表、事件表,每格只有类型与访问声明(`access: { session: 'write' }`);冻结的纯数据 | 不含实现 | 被两端 import |
| `ContractClient<C>`(SDK,`client.of(contract)`) | 按契约生成 `commands.*` / `queries.*` 方法(调用 `Transport.invoke`)与 `events.*` 订阅句柄(交给 `EventHub`) | 不缓存、不重试 | 持有 `Transport` |
| `Transport`(SDK,不变) | `invoke(request)`、`events()`、`capabilities()`;HTTP 与假传输两种实现 | — | — |
| `Dispatcher`(后端 `http-server/`) | `POST /api/rpc`:解析信封 → 查 `Map<域, Implementation>` → 校验方法在契约里 → 按契约的 `access` 做会话授权 → 调处理函数 → 把抛出的错误映射成 `code` → 应答 | 不认识任何域 | 持有各域的 `Implementation`(来自名册) |
| `Implementation<C>`(`implementContract` 的返回值,每域一只,住 `<功能>/<功能>-api.ts`) | 命令与查询的处理函数,签名 `(input, caller) => Promise<output>`;要发事件就调 `signals.emit(contract.events.x, payload)` | 不解析 HTTP | 持有它需要的业务对象(构造时拿到) |
| `Caller` | 一次调用的身份:`principal`(user / system:<组件>)、`shellId`、`trust`(本机可信与否)、`workspaceId`、`signal`(客户端断开) | 不含业务 | 由 `http-server-identity.ts` 在 Bearer 校验后铸;处理函数收到的第二个参数 |
| `RpcFailure` | 处理函数用来说「结构化失败」的错误类:`new RpcFailure('busy', '引擎正忙')`;`Dispatcher` 把它映射成 `{ ok:false, error:{ code, message, details } }`;别的异常一律 `internal` | — | — |
| `EventStream`(后端,每条 SSE 连接一只)/ `EventHub`(SDK) | 见 §D | — | — |

**为什么是三种不是两种**:命令与查询在线上同形(都是请求 / 应答),分开写是因为授权不同(查询多数只要 `read`)、壳侧处理不同(查询进 `Query` 缓存、命令进 `Mutation`)、文档不同(查询答「现状」,命令答「受理结果」)。事件单列是因为它没有应答、可能一对多、有自己的恢复办法。

### C.3 代码草图

**契约**(`packages/shared/contract/session.ts`):

```ts
export const sessionContract = defineContract('session', {
  commands: {
    send:              command<SendInput, { messageId: string; runId: string }>({ session: 'write' }),
    editAndResend:     command<EditInput, { messageId: string; runId: string }>({ session: 'write' }),
    abort:             command<{ sessionId: string; reason?: string }, { aborted: boolean }>({ session: 'write' }),
    respondPermission: command<{ sessionId: string; toolCallId: string; decision: Decision }, RespondResult>({ session: 'write' }),
    compact:           command<{ sessionId: string }, { compactedThrough: string }>({ session: 'write' }),
    // … 共 11 条,与 Session 的方法一一同名
  },
  queries: {
    page:   query<PageRequest, TailPage>({ session: 'read' }),
    trace:  query<{ sessionId: string }, TraceView>({ session: 'read' }),
    pendingPermissions: query<{ sessionId: string }, PendingAsk[]>({ session: 'read' }),
  },
  events: {
    ledger: ledgerEvent<LedgerRecord>(),                       // 账本事件:带 seq、能从账本补
    permissionAsked:   signal<PermissionAsk>({ recover: 'queries.pendingPermissions' }),
    permissionSettled: signal<{ sessionId: string; toolCallIds: string[]; decision: 'allowed' | 'rejected' }>({ recover: 'queries.pendingPermissions' }),
  },
})
```

`command<I, O>(access)` / `query<I, O>(access)` / `signal<T>({ recover })` / `ledgerEvent<T>()` 只是带类型参数的标记函数,运行期返回 `{ access }` 或 `{ recover }`(保留它们而不是裸对象字面量,只为了让 `I` / `O` 能写成类型参数 —— TypeScript 没有别的办法在值里带类型;审的人看到 `command<SendInput, …>({ session: 'write' })` 一行就知道输入、输出、授权三样);`recover` 必填 —— 每种信号都要写明断线后靠哪个查询恢复(§D)。错误码是固定的六个:`'busy' | 'not-found' | 'denied' | 'invalid' | 'locked' | 'internal'`,类型 `RpcErrorCode` 在 `contract/rpc.ts`。

**后端实现**(`packages/backend/session/session-api.ts`,第二入口):

```ts
export function sessionApi(sessions: Sessions, signals: SignalBus) {
  return implementContract(sessionContract, {
    commands: {
      send: async (input, caller) => sessions.get(input.sessionId).send({ ...input, principal: caller.principal }),
      abort: async (input) => sessions.get(input.sessionId).abort(input.reason),
      respondPermission: async (input) => sessions.get(input.sessionId).respondPermission(input.toolCallId, input.decision),
      // …
    },
    queries: {
      page: async (input) => sessions.get(input.sessionId).page(input),
      pendingPermissions: async (input) => sessions.get(input.sessionId).pendingPermissions(),
    },
  })
}
```

`implementContract` 的类型参数让 `commands` 少一个键、多一个键、输入输出对不上都在 `tsc` 红。错误不走映射表:功能自己的错误类直接继承 `RpcFailure` 并在构造里写死 code —— `class SessionBusyError extends RpcFailure { constructor(id: string) { super('busy', `会话 ${id} 正在生成`) } }`;`Dispatcher` 只认 `err instanceof RpcFailure ? err.code : 'internal'`。审的人在抛错的那一行就看到 code,不用去查表。

**界面调用**(`apps/desktop-react/src/data/chat-store.ts`):

```ts
const api = client.of(sessionContract)
const result = await api.commands.send({ sessionId, text, messageId })   // Promise<{ messageId; runId }>;失败 throw RpcError{ code }
api.events.ledger.on(record => this.fold(record))
```

**Dispatcher**(`packages/backend/http-server/http-server-dispatcher.ts`):

```ts
export class Dispatcher {
  constructor(private readonly implementations: readonly Implementation<any>[], private readonly sessions: Pick<Sessions, 'authorize'>) {}
  async dispatch(request: RpcRequest, caller: Caller): Promise<RpcResponse> {
    const impl = this.byDomain.get(request.domain)            // 名册构造的 Map;F12 到名册文件
    const route = impl?.contract.commands[request.method] ?? impl?.contract.queries[request.method]
    if (!impl || !route) return failure('not-found', `${request.domain}.${request.method}`)
    if (route.access.session) await this.sessions.authorize(caller, request.payload, route.access.session)
    try { return { ok: true, data: await impl.handle(request.method, request.payload, caller) } }
    catch (err) { return err instanceof RpcFailure ? failure(err.code, err.message, err.details) : failure('internal', messageOf(err)) }
  }
}
```

### C.4 时序图:一次命令从界面到处理函数

```mermaid
sequenceDiagram
  participant ST as ChatStore
  participant CC as ContractClient(sessionContract)
  participant T as HttpTransport
  participant ID as http-server-identity
  participant D as Dispatcher
  participant API as session-api.ts
  participant S as Session
  ST->>CC: commands.send(input)
  CC->>T: invoke({domain:'session', method:'send', payload})
  T->>ID: POST /api/rpc (Bearer, X-Onething-Shell-Id)
  ID->>ID: 铸 Caller{principal, shellId, trust, signal}
  ID->>D: dispatch(request, caller)
  D->>D: 查契约:commands.send.access = {session:'write'} → sessions.authorize
  D->>API: handle('send', payload, caller)
  API->>S: sessions.get(id).send(input)
  S-->>API: {messageId, runId}
  API-->>D: data
  D-->>T: {ok:true, data}
  T-->>CC: RpcResponse
  CC-->>ST: {messageId, runId}(ok:false 则 throw RpcError{code})
```

F12 可达性说明:`api.commands.send` 是 `ContractClient` 按契约键生成的方法,F12 落在 `sessionContract.commands.send` 的声明;`Dispatcher` 里 `impl.handle(method, …)` 是按字符串取处理函数的唯一一处,它查的是 `implementContract` 收到的那个对象字面量,而那个对象的键在类型上**必须**与契约键相等 —— 所以从契约键出发按「查找引用」就到 `session-api.ts` 的同名键。整条链上没有第二个字符串表、没有可替换持有器。

### C.5 文件布局

```
packages/shared/contract/
  contract.ts                 defineContract / command / query / signal / ledgerEvent / Contract 类型
  rpc.ts                      RpcRequest / RpcResponse / RpcErrorCode(六个)/ RpcError
  caller.ts                   Caller 类型(两端都认得,壳只读 shellId)
  session.ts settings.ts providers.ts permission.ts … 每域一只(从 packages/shared/ipc/<域>.ts 搬,47 只)
packages/backend-client/
  client.ts                   createClient({ transport }) → { of(contract), events: EventHub }
  contract-client.ts          class ContractClient<C>
  event-hub.ts                class EventHub(§D)
  transport/http.ts、transport/fake.ts
packages/backend/http-server/
  http-server.ts              入口
  http-server-dispatcher.ts   class Dispatcher
  http-server-identity.ts     Bearer 校验 + 铸 Caller(从 http-server-rpc-context.ts + http-server-principal.ts 合并)
  http-server-roster.ts       名册:[sessionApi, settingsApi, providersApi, …] 的构造顺序(从 http-server-client-api-roster.ts 改)
  http-server-event-stream.ts class EventStream(§D)
packages/backend/<功能>/<功能>-api.ts   每域一只 implementContract(第二入口规则不变)
```

### C.6 今天 → 目标的搬家表

| 今天 | 目标 | 处置 |
| --- | --- | --- |
| `packages/shared/ipc/router.ts` `defineRouter(domain, methods, session)`(只有方法名与会话授权,无事件) | `contract/contract.ts` `defineContract(domain, { commands, queries, events })` | 改写 |
| `packages/shared/ipc/<域>.ts` 47 只 + `ipc/index.ts` 桶 + `ipc/channels.ts` `IPC_CHANNELS` 40 条 | `contract/<域>.ts` 47 只;桶与 `IPC_CHANNELS` **删** | 搬 + 删 |
| `packages/shared/events/global-events.ts` 的 `GLOBAL_EVENT_LEAVES_PROCESS` 名单(21 条) | **删**:在契约 `events` 里的就出进程,不在的就是进程内观察者(§D) | 删 |
| `packages/shared/ipc/rpc.ts` `RpcResponse.error.code?`(可选,只有三个派发器码) | `code` 必填,六个固定值;`RpcFailure` 类 | 改 |
| `packages/shared/ipc/rpc.ts` `RpcDispatchContext { transport: 'ipc' \| 'http', ownerUid, workspaceId, callerId, sandboxRoot, signal, bridgeCredential }` | `Caller { principal, shellId, trust, workspaceId, signal }`;`transport` **删**(无 ipc 宿主);`sandboxRoot` 改由功能从 `Storage` 拿;`bridgeCredential` 归 ACP 自己的 `serveBeforeIdentity` | 改 |
| `http-server/http-server-dispatch-table.ts`(`registerRouterHandlers` 全局 `Map`、`defineClientApi`、`dispatchRpc`) | `Dispatcher` 类(实例持有 Map,不是模块级);`defineClientApi` → `implementContract` | 改写 |
| `http-server/http-server-client-api-roster.ts`(`CLIENT_API_ROSTER` 47 行,联合类型 `ClientApiRow \| FeatureDefinition`) | `http-server-roster.ts`:一个函数按构造顺序 `new` 各域的 `Implementation`;cordis `FeatureDefinition` 从名册联合类型里拆出(去留 D5) | 改写 |
| `http-server/http-server-rpc-context.ts` + `http-server-principal.ts`(主体铸两次) | `http-server-identity.ts` 一处铸 `Caller`;`agent-loop-turn-principal.ts` 读 `Caller.principal` | 合并 |
| `packages/backend-client/rpc/router-client.ts`(`api[method]` 动态属性 + WeakMap 缓存) | `ContractClient`(按契约键生成,无缓存) | 改写 |
| 47 只 `<功能>-client-api*.ts`(`defineClientApi({ id, router, handlers })`) | 47 只 `<功能>-api.ts`(`implementContract(契约, { commands, queries, errors })`);文件名改 `-api` 是因为它不再只服务「客户端」 | 改写(一域一域迁) |
| `http-server-routes.ts` 的八条 REST(`/api/sessions`、`/api/streams/abort`、`/api/permissions/:id/respond` …)与七条旧 SSE 路由 | **删**;手机端迁到契约后删 REST(手机端迁移单独排期) | 删 |
| `client-api:gate`(第二入口只被允许的人引;≥ 40 只) | 改判 `-api.ts`;计数不变 | 改门 |
| `transport:gate` 的「手写通道常量」棘轮 | 归零后变零基线硬闸:`packages/shared` 之外零 `'<域>:<方法>'` 字面量 | 改门 |

---

## §D 事件与订阅

### D.1 结论

事件只有两种来源、一种信封、一套序号、一种恢复办法。来源一是 **`LedgerFeed`**:账本每写一条就发一条,带账本 `seq`;来源二是 **`SignalBus`**:不落盘的瞬时消息(待答卡、设置变了、终端输出、额度、OAuth、凭证锁……),没有序号。两者进同一只 `EventStream`(每条 SSE 连接一只)编成 SSE 帧:账本帧 `id: <seq>`,信号帧不带 id。界面只有一只 `EventHub`,按契约的 `events` 句柄分发。断线恢复只有一种做法:`EventHub` 重连成功后发一次 `resync`,每个 Store 按自己订的信号在契约里写的 `recover` 查询各查一次,账本按 `page` 的 watermark 续折 —— 不再有「`?after=` 回放 + 查询对账」两套,也不再有进程内环形缓冲。全局状态变化(设置、凭证锁、额度)就是某个域契约里的一条信号,收到的人调该域的查询重拉。多客户端:每条连接自己订;信号带 `origin.shellId` 时,发起那扇壳的 Store 用它识别回声。

### D.2 对象模型

| 对象 | 负责 | 不负责 | 持有 / 调用 |
| --- | --- | --- | --- |
| `LedgerFeed`(后端,进程一只) | `publish(sessionId, record)`(由 `Ledger.append` 同步调)与 `subscribe(listener)`;进程内观察者(检索索引、会话列表预览、协作)也从这里订 | 不缓冲、不回放(账本就在盘上,要补读账本) | 被每只 `Ledger` 调;被 `EventStream`、`SearchIndexer`、`Sessions`(预览)订 |
| `SignalBus`(后端,进程一只) | `emit(handle, payload, origin?)` / `subscribe(handle, listener)`;`handle` 是契约 `events` 里的 `signal` 句柄(类型化);按 `scope`(global / session)与 `audience` 过滤 | 不序列化、不持久 | 被 `PermissionDesk`、`Settings`、`Terminal`、`Credentials` 等调;被 `EventStream` 与进程内订阅者订 |
| `EventStream`(后端,每连接一只) | 订 `LedgerFeed` 与 `SignalBus`,按 `Caller` 的授权过滤,编 SSE 帧,背压(1MB 上限,溢出发 `resync-required` 信号后断);对 `assistant/chunks` 做 16ms 合批后再发(合批只影响这一类帧的粒度,不改形状) | 不知道事件语义 | 持有 `ServerResponse`;由 `GET /api/events` 建 |
| `EventHub`(SDK,每客户端一只) | 一条 SSE 连接复用;解析帧;按帧名分发到 `on(handle)` 的订阅者;重连(退避);重连成功发 `resync`;检测后端 `epoch` 变化(后端重拉)也发 `resync` | 不折业务 | 持有 `Transport.events()`;被各 Store 订 |
| 契约 `events` 里的 `ledgerEvent` / `signal` 句柄 | 事件的名字与载荷类型;`signal` 带 `recover`(恢复查询);`scope` | — | 两端 import |

**出进程的名单在哪**:契约里的 `events` 就是名单。进程内才用的事件(`SettingsChanged { changedKeys }` 给检索 Worker 换配置用)不经 `SignalBus`,由 `Settings` 自己的 `onChanged(listener)` 给;要出进程就在契约里登记成信号。这样 `GLOBAL_EVENT_LEAVES_PROCESS`、`IPC_CHANNELS`、SDK 的 `TransportEvents` 三份名单都不存在了,「同名两形」(`settings:changed` 总线上带 `changedKeys`、SSE 上带整份设置)在结构上也不可能:一个名字只对应契约里一格类型。

### D.3 代码草图

```ts
/** packages/shared/contract/settings.ts */
export const settingsContract = defineContract('settings', {
  commands: { save: command<SettingsPatch, { changedKeys: SettingsKey[] }>({}) },
  queries: { get: query<{}, AppSettingsView>({}) },
  events: { changed: signal<{ changedKeys: SettingsKey[]; origin?: { shellId: string } }>({ recover: 'queries.get' }) },
})

/** packages/backend/event/event-signal-bus.ts */
export class SignalBus {
  emit<T>(handle: SignalHandle<T>, payload: T, origin?: SignalOrigin): void
  subscribe<T>(handle: SignalHandle<T>, listener: (payload: T, origin?: SignalOrigin) => void): () => void
  /** EventStream 用:订全部,带句柄,按 scope / audience 过滤。 */
  subscribeAll(listener: (handle: SignalHandle<unknown>, payload: unknown, origin?: SignalOrigin) => void): () => void
}

/** packages/backend/settings/settings-api.ts 里发信号 */
commands: { save: async (patch, caller) => {
  const changedKeys = await settings.save(patch)
  signals.emit(settingsContract.events.changed, { changedKeys, origin: { shellId: caller.shellId } })
  return { changedKeys }
} }

/** packages/backend/http-server/http-server-event-stream.ts */
export class EventStream {
  constructor(response: ServerResponse, caller: Caller, feed: LedgerFeed, signals: SignalBus, epoch: string) {
    this.writeFrame({ event: 'hello', data: { epoch } })                               // 后端代次,重拉后变
    this.own(feed.subscribe((sessionId, record) => caller.canRead(sessionId) && this.writeLedger(sessionId, record)))
    this.own(signals.subscribeAll((handle, payload, origin) => this.audienceOf(handle, payload).covers(caller) && this.writeSignal(handle, payload, origin)))
  }
  private writeLedger(sessionId: string, record: LedgerRecord) {                       // id: <seq> event: ledger
    if (record.type === 'assistant/chunks') return this.coalescer.push(sessionId, record)  // 16ms 攒批
    this.writeFrame({ id: record.seq, event: 'ledger', data: { sessionId, record } })
  }
  private writeSignal(handle, payload, origin) { this.writeFrame({ event: handle.name, data: { payload, origin } }) }  // 不带 id
}

/** packages/backend-client/event-hub.ts */
export class EventHub {
  on<T>(handle: LedgerHandle<T> | SignalHandle<T>, listener: (data: T, meta: { seq?: number; origin? }) => void): () => void
  onResync(listener: () => void): () => void       // 重连成功 / epoch 变化时发一次
  status(): 'idle' | 'live' | 'reconnecting'
}
```

### D.4 时序图:一条账本事件从产生到屏幕,以及断线恢复

```mermaid
sequenceDiagram
  participant L as Ledger
  participant F as LedgerFeed
  participant ES as EventStream(每连接)
  participant EH as EventHub(壳)
  participant ST as ChatStore
  L->>F: publish(sessionId, record{seq:n})
  F->>ES: listener(sessionId, record)
  ES->>ES: caller.canRead(sessionId)? assistant/chunks → coalescer
  ES-->>EH: SSE  id:n  event:ledger  data:{sessionId, record}
  EH->>ST: on(sessionContract.events.ledger)(record, {seq:n})
  ST->>ST: seq === lastSeq+1 ? fold : refetch page(watermark)
  Note over EH,ST: 断线
  EH->>EH: 退避重连;收到 hello{epoch}
  EH->>ST: onResync()
  ST->>ST: queries.page({sessionId}) → 重折尾页、lastSeq = watermark
  ST->>ST: queries.pendingPermissions → 整份替换待答卡(契约 recover 所指)
```

信号的路相同,只是 `ES` 从 `SignalBus.subscribeAll` 收、帧不带 `id`、壳侧不做序号判断。多客户端:每条连接一只 `EventStream`,`Caller` 不同过滤不同;两扇壳同时在线各收一份。

### D.5 文件布局

```
packages/backend/event/
  event.ts                    入口:export { LedgerFeed, SignalBus, type SignalHandle … }
  event-ledger-feed.ts        class LedgerFeed
  event-signal-bus.ts         class SignalBus
  event-chunk-coalescer.ts    class ChunkCoalescer(16ms,只攒 assistant/chunks;从 event-stream-coalescer.ts 瘦身)
packages/backend/http-server/
  http-server-event-stream.ts class EventStream
packages/backend-client/
  event-hub.ts                class EventHub
  transport/sse.ts            帧解析(不变)
```

### D.6 今天 → 目标的搬家表

| 今天 | 目标 | 处置 |
| --- | --- | --- |
| `event/event-bus.ts` `GenericEventBus`(每会话序号、1000 格环形缓冲、`replay`、拦截器、`executionContext` 不可枚举挂载)+ `event-session-bus.ts` `EventBus` | `LedgerFeed`(无序号、无缓冲、无拦截);会话序号 = 账本 seq;`replay` **删**;`executionContext` 随命令离开总线而**删** | 改写 + 删 |
| `event/event-stream-channel.ts` `GenericStreamChannel` / `StreamChannel`、`event-ring-buffer.ts`、`event-delta-stamp.ts`、`event-ui-stream.ts`(`ONETHING_UI_STREAM` 开关)、壳 `stream-water.ts`(`STREAM_R2`) | **删**:流式正文只走账本 `assistant/chunks` 小批(已建好的 `events` 档转正) | 删 |
| `event/event-stream-coalescer.ts` `SessionStreamCoalescer`(攒三种裸 delta、盖 messageId、flush-before-event) | `ChunkCoalescer`(只攒 `assistant/chunks` 记录;messageId 在记录里本来就有) | 瘦 |
| `session/session-client-api-live-delivery.ts`(`runtime.events / streams` 门面、audience)、`http-server-runtime-roster.ts` 的装法 | `EventStream` 直接订 `LedgerFeed` / `SignalBus`,audience 判断在 `EventStream` | 并 |
| `http-server-routes.ts` `handleEvents`(`sessionId='*'`、`?after=`、`Last-Event-ID`)+ `http-server-global-events.ts` + `http-server-sse.ts` | `GET /api/events` → `new EventStream(...)`;`?after=` / `sessionId` 参数**删**;帧编码留在 `http-server-sse.ts` | 改写 |
| `packages/shared/events/global-events.ts`(`GlobalEvent` 联合 21 种 + 出网名单)、`settings/settings-events.ts`(模块级 `let broadcaster` 串链)、`settings-client-api-change-events.ts` | 每种全局事件变成所属域契约的一条 `signal`;`SettingsService.onChanged` 给进程内订阅者,`settings-api.ts` 发信号;串链**删** | 改写 + 删 |
| `packages/backend-client/events/subscriptions.ts` `createEventHub`(`on(name)` 字符串、`onAny`)+ `transport/types.ts` `TransportEvents` 三条 | `EventHub.on(handle)`;`onAny` **删** | 改写 |
| 壳 17 只文件 22 处 `client.events.on('…')` / `onAny` + 裸字符串帧名 12 处 + 两张派生事件表 | 各 Store 里 `hub.on(<契约>.events.<名>)`;裸字符串归零(新门 `event-names:gate`,零基线) | 改写 |
| `sessions-source.ts` 的 `MESSAGE_EVENTS` 判「会话动了」整份重拉 | `SessionsStore` 订 `ledger`,按 `record.type` 对单条打补丁(reducer 已有) | 改写 |
| 壳 `chat-source.ts` 的 `onReconnect → scheduleRefold`、`reconcilePermissions`、`permissionRev` 闸 | `ChatStore.onResync()` 一处做两件事(重折尾页、重拉待答卡) | 并 |
| `transport:resync-required` 帧(没人处理) | `EventHub` 收到即触发 `onResync` | 接上 |
| 后端重拉后序号从 0 重计、`after` 失效 | 帧 `hello{epoch}`;epoch 变 → `onResync` | 新增 |
| 终端 `terminal:data {seq}` 自带序号 + `terminal.attach` 回放 | 不变:终端输出是信号,`seq` 是它载荷里的字段,恢复经 `recover: 'queries.attach'` | 保留 |
| `GLOBAL_EVENT_LEAVES_PROCESS` 里 `session:created / deleted / switched` 三条全局事件 | **删**;会话生命周期只有账本 `session/created` 与 `Sessions.delete` 发的 `sessions.events.removed` 信号 | 删 |

---

## §E 前端数据层

### E.1 结论

界面上每个业务是一个 **Store 类**:它持有这个业务的屏幕状态(一个不可变快照)、暴露动作方法(`send` / `set` …)与 `subscribe`,构造时拿到 `client`(契约客户端 + `EventHub`)。调协议就是 `this.api.commands.x()`;订事件就是 `hub.on(契约.events.x, …)`;乐观更新与对账写在**动作方法自己里面**(插影子 → 调命令 → 事件回声到了按 id 认领 → 失败回滚),没有第二个地方。组件用 `useStore(store, selector)`(`useSyncExternalStore`)。今天的 port(接口)/ source(状态)/ kernel(`createQuery` / `createMutation`)三层里,port 整个删掉(测试缝只剩假传输),`createQuery` / `createMutation` 留作 Store 内部的两件原语。

### E.2 对象模型

| 对象 | 负责 | 不负责 | 持有 / 调用 |
| --- | --- | --- | --- |
| `Client`(SDK,`createClient({ transport })`) | `of(contract)` 给契约客户端;`events` 是 `EventHub` | — | 壳进程一只,`platform/connection.ts` 建 |
| `XxxStore`(每业务一只类;按会话的用 `XxxStores.for(id)` 一族) | 状态快照、动作方法、订阅;乐观更新与对账;`onResync` 恢复 | 不渲染;不认识别的 Store 的内部(要别的 Store 的数据就订它) | 持有 `api = client.of(契约)`、`hub`、内部 `Query` / `Mutation` | 
| `Query<T>`(kernel 原语,不变) | 取数的加载 / 错误 / 旧值共存四律;`patch()` 返回撤销函数 | — | 由 Store 构造并持有,不再是模块级导出 |
| `createMutation`(kernel 原语) | **退役**:它是「乐观 / run / settle / onError 四个回调注入」,读写顺序散在四个闭包里;改成 Store 方法里顺序写 `patch → await 命令 → refetch / undo`,多三行但一眼读完 | — | — |
| `useStore(store, selector)` | React 订阅 | — | 组件调 |
| `FakeTransport`(SDK) | 测试替身:`invoke` 按契约回假数据、`events()` 由测试推帧 | — | 测试里 `createClient({ transport: new FakeTransport() })` |

谁调谁:组件 → Store 方法 → `api.commands.x` / `api.queries.x` → `Transport`;`EventHub` → Store 的订阅回调 → `setState`。按会话的 `ChatStores`(`for(sessionId)`、`release`、停靠池 LRU 8)是今天 `chat-source.ts` 的 `acquire / release` 原样搬来,只是从闭包工厂变成类。

### E.3 代码草图

**聊天**(`apps/desktop-react/src/data/chat-store.ts`):

```ts
export class ChatStore {
  private state: ChatState = { messages: [], overlay: [], permissions: {}, activeMessageId: undefined, lastSeq: 0, hydrated: false }
  private readonly api = this.client.of(sessionContract)
  private readonly listeners = new Set<() => void>()
  constructor(readonly sessionId: string, private readonly client: Client) {
    this.own(client.events.on(sessionContract.events.ledger, (record, { seq }) => this.onLedger(record, seq)))
    this.own(client.events.on(sessionContract.events.permissionAsked, ask => this.patch(s => ({ permissions: { ...s.permissions, [ask.toolCallId]: ask } }))))
    this.own(client.events.on(sessionContract.events.permissionSettled, e => this.patch(s => ({ permissions: omit(s.permissions, e.toolCallIds) }))))
    this.own(client.events.onResync(() => void this.hydrate()))
  }
  /** 起底:尾页 + watermark。幂等。 */
  async hydrate(): Promise<void> {
    const page = await this.api.queries.page({ sessionId: this.sessionId, limit: 24 })
    const pending = await this.api.queries.pendingPermissions({ sessionId: this.sessionId })
    this.patch(() => ({ messages: page.messages, lastSeq: page.watermark, hydrated: true, permissions: byToolCallId(pending) }))
  }
  /** 发一条:影子先上屏,命令回来后影子等账本回声;被拒当场标红。乐观与对账都在这一个方法里。 */
  async send(text: string, files: File[] = []): Promise<void> {
    const messageId = crypto.randomUUID()
    this.patch(s => ({ overlay: [...s.overlay, { messageId, text, status: 'sending' }] }))
    try {
      await this.api.commands.send({ sessionId: this.sessionId, text, messageId, files: await materialize(files) })
      this.patch(s => ({ overlay: markSent(s.overlay, messageId) }))          // 等 user/message 到账本再摘
    } catch (err) {
      this.patch(s => ({ overlay: markFailed(s.overlay, messageId, codeOf(err)) }))   // 'busy' 等 code 定文案
    }
  }
  abort() { return this.api.commands.abort({ sessionId: this.sessionId }) }
  respondPermission(toolCallId: string, decision: Decision) {
    this.patch(s => ({ permissions: answering(s.permissions, toolCallId, decision) }))
    return this.api.commands.respondPermission({ sessionId: this.sessionId, toolCallId, decision })
      .then(r => { if (r.kind === 'ignored') this.patch(s => ({ permissions: unanswer(s.permissions, toolCallId, r.reason) })) })
  }
  private onLedger(record: LedgerRecord, seq: number) {
    if (record.sessionId !== this.sessionId || !this.state.hydrated) return
    if (seq <= this.state.lastSeq) return
    if (seq !== this.state.lastSeq + 1) return void this.hydrate()           // 断号整页重折
    this.patch(s => ({ ...reduceLedger(s, record), lastSeq: seq, overlay: record.type === 'user/message' ? dropEchoed(s.overlay, record.data.message.id) : s.overlay }))
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  snapshot() { return this.state }
}

/** 一族:按会话取,停靠池 LRU 8(从今天 chat-source.ts 的 acquire/release 搬)。 */
export class ChatStores {
  constructor(private readonly client: Client) {}
  for(sessionId: string): ChatStore
  release(sessionId: string): void
}
```

**设置**(`apps/desktop-react/src/data/settings-store.ts`):

```ts
export class SettingsStore {
  private readonly api = this.client.of(settingsContract)
  private readonly query = createQuery('settings.get', () => this.api.queries.get({}))
  constructor(private readonly client: Client) {
    this.own(client.events.on(settingsContract.events.changed, (e, { origin }) => {
      if (origin?.shellId === client.shellId) return          // 自己的回声:乐观补丁已经是终态,settle 时对账
      void this.query.refetch()                               // 别扇壳改的:按 recover 重拉
    }))
    this.own(client.events.onResync(() => void this.query.refetch()))
  }
  /** 改一格:乐观补丁 → 命令 → 成功对账、失败回滚。顺序写在方法里,不经回调注入。补丁只发变化的键,不整份写回。 */
  async set(patch: SettingsPatch): Promise<void> {
    const undo = this.query.patch(prev => prev && applyPatch(prev, patch))     // 乐观:先上屏
    try {
      await this.api.commands.save(patch)
      await this.query.refetch()                                               // 对账:以后端归一化后的为准
    } catch (err) {
      undo()
      notify({ level: 'error', message: messageOf(err) })
      throw err
    }
  }
  get semanticSearchEnabled() { return this.query.snapshot().data?.search.semantic.enabled ?? false }
  setSemanticSearchEnabled(enabled: boolean) { return this.set({ search: { semantic: { enabled } } }) }
  subscribe = this.query.subscribe
  snapshot = this.query.snapshot
}
```

**组件**:

```tsx
function SearchSettings() {
  const enabled = useStore(settingsStore, s => s.semanticSearchEnabled)
  return <Switch checked={enabled} onChange={next => void settingsStore.setSemanticSearchEnabled(next)} />
}
function ChatStream({ sessionId }: { sessionId: string }) {
  const store = chatStores.for(sessionId)
  const messages = useStore(store, s => s.messages)
  const activeId = useStore(store, s => s.activeMessageId)
  return <>{messages.map(m => <MessageRow key={m.id} message={m} streaming={m.id === activeId} />)}</>
}
```

### E.4 时序图:改语义召回开关,另一扇壳同步看到

```mermaid
sequenceDiagram
  participant C1 as SearchSettings(壳 A)
  participant S1 as SettingsStore(壳 A)
  participant API as settings-api.ts
  participant SV as Settings(后端)
  participant SB as SignalBus
  participant S2 as SettingsStore(壳 B)
  C1->>S1: setSemanticSearchEnabled(true)
  S1->>S1: set.run(patch):乐观补丁上屏
  S1->>API: commands.save({search:{semantic:{enabled:true}}})
  API->>SV: save(patch) → changedKeys
  SV->>SV: onChanged 进程内订阅者(检索 Worker 热换)
  API->>SB: emit(settingsContract.events.changed, {changedKeys, origin:{shellId:A}})
  API-->>S1: {changedKeys}
  S1->>S1: settle → queries.get 对账
  SB-->>S1: changed(origin A) → 回声,忽略
  SB-->>S2: changed(origin A) → queries.get 重拉
  S2-->>S2: 开关翻过来
```

今天「另一扇壳里的语义开关不会刷新」(摸底 ② 第 8 条)在这里不可能发生:订 `settingsContract.events.changed` 的是 `SettingsStore` 本身,而不是某个页面自己的 source。

### E.5 文件布局

```
apps/desktop-react/src/data/
  client.ts                   壳进程的一只 Client(从 platform/connection.ts 搬连接逻辑)
  use-store.ts                useStore(store, selector)
  kernel/query.ts kernel/mutation.ts   不变
  chat-store.ts               class ChatStore + ChatStores(从 chat-source.ts 2762 行 + chat-port.ts + chat-fold.ts 的 overlay 对账搬)
  chat-fold.ts                reduceLedger / materialize(纯函数,不变)
  sessions-store.ts           class SessionsStore(列表、增量按账本打补丁)
  settings-store.ts           class SettingsStore
  providers-store.ts / models-store.ts / terminal-store.ts / permission 并进 chat-store …   每业务一只
  __tests__/                  用 FakeTransport
apps/desktop-react/src/composer/
  composer-store.ts           草稿与附件的 UI 态;send() 直接调 chatStores.for(id).send()(sink 持有器删)
```

### E.6 今天 → 目标的搬家表

| 今天 | 目标 | 处置 |
| --- | --- | --- |
| 约 30 只 `*-port.ts`(每只一份契约子集接口 + `configureXxxPort` 换假 + `xxxPort()` 惰性持有器) | **删**;Store 直接 `client.of(契约)`;测试缝 = `FakeTransport` | 删 |
| `chat-source.ts`(`createChatSource` 闭包工厂、`sourceFor` 表、`acquire / release`、`feedLedger`、`onStream`、`reconcileOverlay`、`foldPermissionEvent`、`reconcilePermissions`、`STREAM_R2`) | `ChatStore` 类 + `ChatStores` 族;`onStream` / `StreamWater` **删**(正文只走账本小批);`reconcilePermissions` → `hydrate()` 的一部分 | 改写 |
| `chat-port.ts`(`sendMessage` 物化附件、`emit({command:{type}})` 五处、`onSessionEvent` / `onSessionStream`) | `ChatStore.send` 里物化;五处 `emit` → `api.commands.send / abort / retry / respondPermission / compact` | 改写 |
| `composer/store.ts` `send → composerSink().send → sendChatMessage → sourceFor(id).send → dispatch → port` | `composerStore.send → chatStores.for(id).send`(2 跳) | 改写;`composer/sink.ts` **删** |
| `sessions-source.ts`(`sessionsQuery` 整份重拉 + 1s 节流 + `MESSAGE_EVENTS` 表) | `SessionsStore`:订 `ledger`,按 `session/created` / `session/*-changed` 打单条补丁;`removed` 信号删一条 | 改写 |
| `search-settings-source.ts` + `search-settings-port.ts`(整份 `saveSettings` 写回、零订阅) | `SettingsStore.set(patch)`;订 `changed` | 并 |
| `theme-port.ts` / `theme-settings-port.ts` / `notes-port.ts` 三处各自订 `settings:changed` 重拉 | 读 `SettingsStore` | 并 |
| `provider-settings-port.ts` / `meter-port.ts` / `credentials-port.ts` 的 `xxxPushOfFrame(frame.name)` 判形函数 | `ProvidersStore` 订 `providersContract.events.quota`、`oauthFlow`;`CredentialsStore` 订 `credentialsContract.events.locked` | 改写 |
| `terminal-port.ts`、`browser-port.ts`、`resource-port.ts`、`acp-*-source.ts`、`agent-notices-source.ts` 的 `onAny` + 裸字符串 | 各自 Store 订契约句柄 | 改写 |
| 22 处 `listeners = new Set<() => void>()` 手写外部存储 | 保留做法,收进各 Store 的 `subscribe`(这是 React 订阅,不是数据链路) | 保留 |
| `kernel/query.ts` 四律 | 不变;只是从模块级导出改为 Store 字段 | 保留 |
| `kernel/mutation.ts` `createMutation`(optimistic / run / settle / onError 四个回调) | **删**;顺序写进 Store 方法(E.3 `SettingsStore.set`) | 删 |

---

## §F 后端装配

### F.1 结论

后端根对象 `Backend` 由一个普通函数 `assembleBackend(host)` 构造:从上到下一行一个 `new`,每个对象要什么就在它的构造函数签名上、构造时就拿到;没有「先装后用的槽」(`configure*` / `reset*` 158 只)、没有进程槽(`backend-current.ts` 的 `getXxx()`)、没有宿主端口表加散装 configure、没有装配钩子。一个功能怎么声明自己要什么:写一个 `XxxDeps` 接口当构造参数。宿主(桌面 / CLI / server)的差异是**一个数据对象** `HostProfile` 加几件宿主独有的服务(`HostServices`,每格必填、没有写 `null`),装配函数按它决定建不建某个子系统。测试怎么替换依赖:`new Sessions(fakeStorage, feed, deps)` —— 只构造要测的那一段,不需要 `resetForTests`。拆除:每个持有子对象的类实现 `dispose()`,`Backend.dispose()` 逆构造序调一遍。

### F.2 对象模型

| 对象 | 负责 | 不负责 | 持有 / 调用 |
| --- | --- | --- | --- |
| `assembleBackend(host: HostProfile): Promise<Backend>` | 唯一的装配配方:按依赖顺序 `new` 一切;顺序约束(设置先于凭证、凭证先于服务商、服务商先于会话……)只体现为「上一行的变量是下一行的参数」 | 不含业务 | 返回 `Backend` |
| `Backend` | 根对象:持有全部顶层子系统的 `readonly` 字段;`dispose()`;`shutdown()`(SIGTERM / `backend.shutdown` 同一条路) | 不做事,只持有 | 由 `assembleBackend` 构造 |
| `HostProfile` | 宿主的事实:`launcher: 'desktop' \| 'cli' \| 'server'`、`storePath`、`resourcesPath?`、`keyring: 'keychain' \| 'file' \| 'none'`、`toolRegistry: 'full' \| 'headless' \| 'readonly'`、`attendance: { unansweredAskDeadlineMs? }`、`services: HostServices` | 不含行为 | 由进程入口(`backend-standalone-main.ts`)按环境变量组一次 |
| `HostServices` | 宿主独有的能力对象:`speechOutput`、`dialogs`、`terminalPty`、`mcpClientFactory`、`gatewayLifecycle`、`pluginsExec` …(今天端口表 16 格里真是「宿主才有」的那几格);每格必填,没有的宿主写 `null`,`null` = 对应子系统不建或结构化降级 | — | 直接作为构造参数递给要它的功能 |
| 各功能的 `XxxDeps` 接口 | 这个功能要什么:只列它真用的对象,用 `Pick<>` 收窄 | — | 功能自己声明,`assembleBackend` 满足它 |
| `Lazy<T>` | 「首次用到时才建」的持有器(今天 `const` 持有器那种),给确实要惰性的东西(models.dev 目录、检索 Worker) | — | 功能内部用 |

留下的两件小抽象与理由:`own(x)` 只是「把 x 推进拆除数组再原样返回」三行代码,写在 `assembleBackend` 顶部,不是类、不是注册表 —— 替代方案是每行 `new` 后面手写一行 `owned.push(x)`,更长且容易漏;`Lazy<T>` 只给确实不能在装配时建的两样东西(models.dev 目录要联网、检索 Worker 要起线程),其余一律构造时建,审的人看到 `new Lazy(` 就该问「为什么不能现在建」。

去掉的概念与去处:`configureAppRuntimeAdapters` 的幂等闩 → 构造函数;宿主端口表 `OnethingHostPorts` + `applyHostPorts` + 16 对 `configure*/reset*` → `HostServices` 直接传参;`backend-current.ts`(65 只文件 import)→ 调用者改为构造时拿到所引用的对象(`getStreamEngine()` → `sessions`,`getEventBus()` → `feed` / `signals`,`getSettings()` → `settings`);`hooks.after*` → 删;引擎六端口 `StreamEnginePorts`(router / roomIngress / pluginIntercept / agentBinding / steeringDelivery / collabDrive)→ `SessionDeps` 的可选字段(缺席 = 没这能力,语义不变);`backend-launcher.ts` 的档位 → `HostProfile.launcher` 与 `assembleBackend` 里的几个 `if (host.launcher !== 'server')`;名册 / 登记表 / cordis 三个词 → 名册(静态数组)与登记表(运行期 Map)两个词,cordis 去留 D5;`own(disposer, label, phase)` 七阶段 → 每个类自己的 `dispose()` + 根对象逆序,阶段表删(今天多数调用用默认阶段)。

### F.3 代码草图

```ts
/** packages/backend/backend-host.ts */
export interface HostProfile {
  launcher: 'desktop' | 'cli' | 'server'
  storePath: string
  resourcesPath: string | null
  keyring: 'keychain' | 'file' | 'none'
  toolRegistry: 'full' | 'headless' | 'readonly'
  attendance: { unansweredAskDeadlineMs: number | null }
  services: HostServices
}
export interface HostServices {
  speechOutput: SpeechOutput | null
  terminalPty: PtyFactory | null
  mcpClientFactory: McpClientFactory | null
  gatewayLifecycle: GatewayLifecycle | null
  pluginsExec: PluginExec | null
  localTrust: 'loopback' | null
}

/** packages/backend/session/session.ts 入口里声明 */
export interface SessionDeps {
  providers: Pick<ProviderRegistry, 'get'>
  toolkit: Toolkit
  permissions: PermissionDesk
  prompts: PromptComposer
  feed: LedgerFeed
  logger: Logger
  collab?: CollabDrive            // 缺席 = 没有协作能力(从前的引擎可选端口)
  steering?: SteeringDelivery
}

/** packages/backend/backend.ts */
export class Backend {
  constructor(
    readonly host: HostProfile,
    readonly storage: Storage, readonly settings: Settings, readonly credentials: Credentials,
    readonly network: Network, readonly providers: ProviderRegistry,
    readonly feed: LedgerFeed, readonly signals: SignalBus,
    readonly permissions: PermissionDesk, readonly toolkit: Toolkit, readonly prompts: PromptComposer,
    readonly sessions: Sessions, readonly search: SearchService,
    readonly mcp: McpSubsystem | null, readonly acp: AcpSubsystem | null,
    readonly plugins: PluginManager | null, readonly gateway: GatewayHost | null,
    readonly http: HttpServer,
    private readonly disposables: readonly Disposable[],      // 构造序
  ) {}
  async dispose(): Promise<void> { for (const d of [...this.disposables].reverse()) await d.dispose().catch(log) }
}

export async function assembleBackend(host: HostProfile): Promise<Backend> {
  const owned: Disposable[] = []
  const own = <T extends Disposable>(x: T) => (owned.push(x), x)
  configureLogging(host)                                                   // 日志比后端活得久,唯一的例外,在最前面
  const storage     = own(new Storage(host.storePath))
  const settings    = own(await Settings.open(storage))
  const credentials = own(await Credentials.open(storage, { keyring: host.keyring }))
  const network     = new Network(settings)                                // 受管 fetch、代理
  const signals     = new SignalBus()
  const feed        = new LedgerFeed()
  const providers   = new ProviderRegistry({ fetch: network.fetch, logger, credentials, settings, catalog: new ModelCatalog(network, storage) })
  const permissions = new PermissionDesk(signals, storage, { attendance: host.attendance })
  const toolkit     = own(new Toolkit({ registry: host.toolRegistry, permissions, storage, pty: host.services.terminalPty }))
  const prompts     = new PromptComposer([builtinPromptSource(settings), toolkit.promptSource(), scratchpadPromptSource(storage)])
  const sessions    = own(new Sessions(storage, { providers, toolkit, permissions, prompts, feed, logger }))
  const search      = own(new SearchService(storage, feed, settings, network))
  const mcp         = host.services.mcpClientFactory ? own(new McpSubsystem(settings, toolkit, host.services.mcpClientFactory)) : null
  const acp         = own(new AcpSubsystem(sessions, toolkit, permissions))
  const plugins     = host.launcher !== 'server' && host.services.pluginsExec ? own(new PluginManager(storage, settings, host.services.pluginsExec)) : null
  const gateway     = host.launcher !== 'server' && host.services.gatewayLifecycle ? own(new GatewayHost(settings, sessions, host.services.gatewayLifecycle)) : null
  const http        = own(new HttpServer({
    implementations: roster({ sessions, settings, providers, permissions, search, mcp, acp, plugins, gateway, credentials }),   // http-server-roster.ts
    feed, signals, trust: host.services.localTrust, storage,
  }))
  await http.listen()                                                      // 写发现文件 run/http.json
  return new Backend(host, storage, settings, credentials, network, providers, feed, signals, permissions, toolkit, prompts, sessions, search, mcp, acp, plugins, gateway, http, owned)
}
```

三个宿主只差 `HostProfile`:桌面档由 Electron 主进程经环境变量递给 `backend-standalone-main.ts`,它组 `{ launcher: 'desktop', keyring: 'keychain', toolRegistry: 'full', services: { speechOutput: new AfplaySpeech(), terminalPty: nodePty, … } }`;CLI 档 `{ launcher: 'cli', toolRegistry: 'headless', attendance: { unansweredAskDeadlineMs: 60_000 }, services: { speechOutput: null, … } }`;server 档 `{ launcher: 'server', toolRegistry: env.readonly ? 'readonly' : 'full', services: 全 null }`。测试:

```ts
const sessions = new Sessions(new MemoryStorage(), { providers: fakeProviders, toolkit, permissions, prompts, feed: new LedgerFeed(), logger })
const session = sessions.create()
const { runId } = await session.send({ text: 'hi' })
```

### F.4 时序图:进程起来

```mermaid
sequenceDiagram
  participant M as backend-standalone-main.ts
  participant A as assembleBackend
  participant S as Settings/Credentials/Storage
  participant PR as ProviderRegistry
  participant SS as Sessions
  participant H as HttpServer
  M->>M: HostProfile ← 环境变量(ONETHING_BACKEND_LAUNCHER, STORE_PATH, KEYRING …)
  M->>A: assembleBackend(host)
  A->>S: new Storage / Settings.open / Credentials.open
  A->>PR: new ProviderRegistry({fetch, credentials, settings, catalog})
  A->>SS: new Sessions(storage, {providers, toolkit, permissions, prompts, feed, logger})
  A->>H: new HttpServer({implementations: roster(...), feed, signals})
  H->>H: listen() → 写 run/http.json
  A-->>M: Backend
  M->>M: process.on('SIGTERM', () => backend.dispose())
```

### F.5 文件布局

```
packages/backend/
  backend.ts                   assembleBackend + class Backend(从 1421 行降到约 150 行)
  backend-host.ts              HostProfile / HostServices 类型
  backend-standalone-main.ts   进程入口:环境变量 → HostProfile → assembleBackend(不变的角色)
  http-server/http-server-roster.ts   各域 Implementation 的构造顺序
  <功能>/<功能>.ts             入口里导出 class + XxxDeps
```

删掉的文件:`backend-current.ts`、`backend-host-ports.ts`、`backend-assemble-engine.ts`、`backend-launcher.ts`(内容并进 `backend-standalone-main.ts` 的 HostProfile 组装)、`backend-shutdown.ts`、`feature-registry/`(若 D5 选退役)。

### F.6 今天 → 目标的搬家表

| 今天 | 目标 | 处置 |
| --- | --- | --- |
| `backend.ts` `OnethingBackend.assemble`(1421 行:`parts` 字段、31 步、`own(disposer, label, phase)`、`activeTasks`、`runTask`) | `assembleBackend()` 约 150 行 + `Backend` 类只持有字段 | 改写 |
| `backend-current.ts`(进程槽,65 只文件 `getXxx()`;`BackendNotAssembledError` / `BackendAlreadyAssembledError`) | **删**;65 处改为构造参数 | 删(P7 最大的一笔,按功能分批) |
| `backend-host-ports.ts` `OnethingHostPorts` 16 格 + `applyHostPorts` 还原函数 | `HostServices`(只留宿主独有的 6 格:speechOutput / terminalPty / mcpClientFactory / gatewayLifecycle / pluginsExec / localTrust);`storePath` / `sandbox` / `skillsEnvironment` / `evals` / `logging` 几格是「打包态路径」,并进 `HostProfile.resourcesPath`;`auth.authFetch` → `Network`;`todoPlan` / `scratchpad` 广播 → 信号 | 改写 |
| 86 只 `configure*` / 72 只 `reset*`(含 39 只 `*ForTests`) | **删**:装配期注入 → 构造参数;测试 → 直接构造 | 删(每只对应一个类的构造参数) |
| `configureAppRuntimeAdapters()`(14 只幂等闩) | 对应类的构造函数 | 删 |
| `hooks.afterSettings / afterEngine / afterTools` | **删** | 删 |
| `backend-assemble-engine.ts`(`createBoundStreamEngine` 填六端口) | `SessionDeps` 的可选字段,在 `assembleBackend` 里按宿主填 | 并 |
| `backend-launcher.ts`(`readBackendLauncher`、`backendLaunchProfile`、`launchHostPorts`、`declareLaunchAttendance`、`startLaunchServices`) | `HostProfile` 组装(进程入口)+ `assembleBackend` 里三个 `if` | 并 |
| `backend-shutdown.ts` 七阶段表 | **删**;逆构造序 | 删 |
| `apps/desktop-react/electron/host-ports.ts`、`http-server/http-server-standalone-backend.ts`、`headless/`(已退役)三处宿主表 | 只剩 `backend-standalone-main.ts` 一处组 `HostProfile`(桌面不装配,只递环境变量;已是现状) | 并 |
| `memory/memory-registry.ts` `registerHolder` | 保留,改为 `MemorySubsystem` 构造时收 `holders: MemoryHolder[]` | 改 |
| `lifecycle/` 的 `configureProcessShutdownRequest` | `Backend.shutdown()` | 并 |
| `assembly:gate`(模块级 `let` 棘轮) | 归零后变零基线硬闸;新门 `configure:gate`:`export function configure` / `reset` 在 `packages/backend` 零命中(`configureLogging` 一只例外) | 改门 |
| `feature:drill` 第 3 步「真要在装配时建、要 own() 拆的东西只能写进 backend.ts」 | 改成「在 `assembleBackend` 加一行 `const x = own(new X(deps))` 并传给要它的人」—— 仍是一行 | 改门 |

---

## §7 陌生能力演练

按 CLAUDE.md 第 3 行的立法,拿三个设计时没想过的能力各走一遍,答案必须是「它自己的类 / 目录 + 名册一行」。

### 7.1 加一家服务商:「Mistral」(openai-chat 协议,API key,models.dev 目录,自家的 usage 字段名)

| 文件 | 改什么 |
| --- | --- |
| `packages/backend/provider/vendors/mistral/mistral-provider.ts` | 新:`class MistralProvider extends OpenAIChatProvider`,字段 `id / name / auth / catalog / defaultBaseUrl / defaultModel`,`modelRules()`,一只 `override readUsage()` |
| `packages/backend/provider/vendors/mistral/__tests__/mistral-provider.test.ts` | 新 |
| `packages/backend/provider/providers.ts` | 名册加一行 `MistralProvider` |
| `apps/desktop-react/src/i18n/zh.ts`、`en.ts` | 各一行名字 |

没有 manifest、runtime、dialect、`registerDialect`、`thinkingWires.register`、五处扫表。`provider:drill` 改成断言这四处。

### 7.2 加一个开给界面的功能:「消息书签」(打星 / 取消 / 列出 / 星变了推给别的客户端 / 落盘)

| 文件 | 改什么 |
| --- | --- |
| `packages/shared/contract/bookmark.ts` | 新:`defineContract('bookmark', { commands: { star, unstar }, queries: { list }, events: { changed: signal<…>({ recover: 'queries.list' }) } })` |
| `packages/backend/bookmark/bookmark.ts` | 新:入口,`export { Bookmarks, type BookmarkDeps }` |
| `packages/backend/bookmark/bookmark-bookmarks.ts` | 新:`class Bookmarks`,构造参数 `(storage: Pick<Storage, 'dir'>, signals: SignalBus)`,状态落 `<store>/bookmark/` |
| `packages/backend/bookmark/bookmark-api.ts` | 新:`implementContract(bookmarkContract, …)`,`star` 处理完 `signals.emit(bookmarkContract.events.changed, …)` |
| `packages/backend/bookmark/__tests__/` | 新 |
| `packages/backend/backend.ts` | `assembleBackend` 加一行 `const bookmarks = own(new Bookmarks(storage, signals))` 并传给 `roster` |
| `packages/backend/http-server/http-server-roster.ts` | 一行 `bookmarkApi(bookmarks)` |
| `packages/backend/package.json` | 一把 exports 键 |
| `docs/audit/feature-layers-2026-10.json` | 一行 |
| `apps/desktop-react/src/data/bookmark-store.ts` | 新:`class BookmarkStore`,`createQuery(() => api.queries.list())`、`async star(id) { const undo = q.patch(…); try { await api.commands.star({id}) } catch { undo(); throw } }`、`hub.on(bookmarkContract.events.changed, q.refetch)` |
| `apps/desktop-react/src/content/message/StarButton.tsx` | 新:组件 |

功能目录之外:契约一只、装配一行、名册一行、exports 一键、层次表一行、壳的 Store 与组件。比今天的 `feature:drill` 多了「装配一行」(因为这个功能有状态要 `own`)—— 这一行是显式的,比今天「首次用到时经 `const` 持有器建」更好读;没有碰 `GLOBAL_EVENT_LEAVES_PROCESS`、`IPC_CHANNELS`、SDK 事件表、壳裸字符串(它们不存在了)。

### 7.3 加一种全局事件:「磁盘空间不足」(后端定时检查,所有客户端顶部横幅)

| 文件 | 改什么 |
| --- | --- |
| `packages/shared/contract/storage.ts` | `events` 加一格 `lowDiskSpace: signal<{ freeBytes: number }>({ recover: 'queries.diskStatus' })`;`queries` 加 `diskStatus` |
| `packages/backend/storage/storage-disk-watch.ts` | 新:`class DiskWatch`,构造参数 `(storage, signals)`,定时 `signals.emit(storageContract.events.lowDiskSpace, …)` |
| `packages/backend/storage/storage-api.ts` | `queries.diskStatus` 一个处理函数 |
| `packages/backend/backend.ts` | 一行 `own(new DiskWatch(storage, signals))` |
| `apps/desktop-react/src/data/storage-store.ts` | 订 `storageContract.events.lowDiskSpace`;`onResync` 时查 `diskStatus` |
| `apps/desktop-react/src/shell/Banners.tsx` | 画横幅 |

事件进了契约就自动出进程、自动有类型、自动有恢复查询;`EventStream` / `EventHub` / 名单文件一个都不用改。

### 7.4 审的人看到什么

用户 10-09 说:目的是可读性,后续任何功能开发都会 review。所以下面按五类典型改动写:这笔 diff 碰哪几个文件(新结构的真实路径)、审的人看哪几处、哪些不用看(由哪道门守)、什么样的 diff 一看就是越界。

**① 加一家服务商(例:Mistral)**

| | |
| --- | --- |
| diff 碰的文件 | `packages/backend/provider/vendors/mistral/mistral-provider.ts`(新)、`…/mistral/__tests__/mistral-provider.test.ts`(新)、`packages/backend/provider/providers.ts`(+1 行)、`apps/desktop-react/src/i18n/zh.ts` / `en.ts`(各 +1 行) |
| 该看 | ① 类上的字段:`id` 唯一、`auth` 的 `envVars` 名字对、`defaultBaseUrl` 对;② 每个 `override`:它改的是协议默认的哪一步,为什么(方法上的一句注释要说明);③ `modelRules()` 每行一个型号族,兜底行在最后;④ 测试打的是 `new MistralProvider(fakeDeps).streamTurn(turn)` 发出的请求体字节 |
| 不用看 | 名册那一行(`provider:drill` 证明名册外只动了这几处);协议层(`protocols/` 零 diff 由 `provider:gate` 守:这家的 id 不出现在自己目录外);模板方法顺序(`HttpProvider.streamTurn` 零 diff) |
| 一看就越界 | diff 里出现 `protocols/**` 或 `provider-http.ts`(为了一家改协议 —— 应当在自己类里 override);出现别家目录(`vendors/openai/**`,除非 `extends` 的是父家);出现 `ProviderRegistry`(为一家加特判);新文件名不以 `mistral-` 打头(`name:gate`) |

**② 加一个开给界面的功能(例:消息书签)**

| | |
| --- | --- |
| diff 碰的文件 | `packages/shared/contract/bookmark.ts`(新)、`packages/backend/bookmark/{bookmark.ts, bookmark-bookmarks.ts, bookmark-api.ts, __tests__/}`(新)、`packages/backend/backend.ts`(+1 行 `own(new Bookmarks(storage, signals))` 与 `roster(...)` 参数 +1)、`packages/backend/http-server/http-server-roster.ts`(+1 行)、`packages/backend/package.json`(+1 键)、`docs/audit/feature-layers-2026-10.json`(+1 行)、`apps/desktop-react/src/data/bookmark-store.ts`(新)、`apps/desktop-react/src/content/message/StarButton.tsx`(新) |
| 该看 | ① 契约:命令 / 查询 / 事件各几条、`access` 对不对(`star` 要 `session: 'write'`)、信号的 `recover` 指向哪个查询;② `Bookmarks` 类的构造参数(它要什么)与落盘路径(经 `storage.dir('bookmark')`,不是手拼);③ `bookmark-api.ts` 每个处理函数是不是一行转调 + 发信号;④ `BookmarkStore.star()` 里乐观 / 命令 / 对账的顺序;⑤ 层次表那一行的 `why` |
| 不用看 | `backend.ts` 与名册的两行(`feature:drill` 证明功能外只动这几处);`Dispatcher` / `EventStream` / `EventHub`(零 diff,由 `boundary:gate` 与 `entry:gate` 守);exports 键(`typecheck` 守);别的功能(`entry:gate`:功能外只引入口) |
| 一看就越界 | diff 里出现别的功能目录(为了书签去改 `session/`);出现 `http-server/` 里除名册以外的文件;壳里出现裸字符串事件名(`event-names:gate`);`bookmark-api.ts` 里出现业务逻辑(应当在 `Bookmarks` 类);`Bookmarks` 的构造函数里读 `process.env` 或 `getXxx()` |

**③ 加一种事件(例:磁盘空间不足)**

| | |
| --- | --- |
| diff 碰的文件 | `packages/shared/contract/storage.ts`(`events` +1 格、`queries` +1 格)、`packages/backend/storage/storage-disk-watch.ts`(新)、`packages/backend/storage/storage-api.ts`(+1 查询处理函数)、`packages/backend/backend.ts`(+1 行)、`apps/desktop-react/src/data/storage-store.ts`(+订阅 +resync 查询)、`apps/desktop-react/src/shell/Banners.tsx` |
| 该看 | ① 契约格:载荷类型、`recover` 必填且指向真存在的查询;② 发信号的那一行在哪个对象的哪个方法里、频率;③ Store 的 `onResync` 有没有按 `recover` 查一次 |
| 不用看 | SSE 编码、`EventHub` 分发(零 diff);出进程名单(不存在) |
| 一看就越界 | diff 里出现 `event/`、`http-server-event-stream.ts`、`event-hub.ts`(为一种事件改管道);壳里 `hub.on('low-disk-space')` 裸字符串;后端里 `signals.emit` 的句柄不是从契约 import 的 |

**④ 改一段流程(例:发消息时「忙时纯文本转 steering」的判据)**

| | |
| --- | --- |
| diff 碰的文件 | `packages/backend/session/session-session.ts`(`assertIdleOrSteerable` 一个方法)、`packages/backend/session/__tests__/session-session.test.ts` |
| 该看 | 方法体本身;测试新增的用例是不是正好覆盖改的分支;`send()` 的返回值形状没变(契约零 diff) |
| 不用看 | `session-api.ts`(零 diff)、契约(零 diff)、壳(零 diff)、`Run`(零 diff)—— 这四处零 diff 本身就是「这笔只改了一段流程」的证明 |
| 一看就越界 | 同一笔里契约变了(那是行为改动 + 协议改动两笔);`Run` 或 `Recorder` 也动了(账本形状变了要单独一笔并带 `sessions:verify`);壳为了这个改动加了判断 |

**⑤ 加一个宿主差异(例:只有桌面档有「系统通知」能力)**

| | |
| --- | --- |
| diff 碰的文件 | `packages/backend/backend-host.ts`(`HostServices` +1 格 `notifications: Notifications \| null`)、`packages/backend/backend-standalone-main.ts`(三档各填一格,桌面填实现、CLI / server 填 `null`)、要用它的功能的 `XxxDeps` +1 字段与 `backend.ts` 传参那一行、`apps/desktop-react/electron/backend-process.ts`(若桌面要经环境变量递什么) |
| 该看 | ① `HostServices` 新格的类型是不是「宿主独有能力」(不是的话应当是普通依赖,不进这张表);② 三档都填了(漏填是 `tsc` 错);③ `null` 时用它的功能怎么降级(那一行要看) |
| 不用看 | 别的功能(零 diff);`GET /api/capabilities` 从同一判据推导(若界面要按它画,只加一格推导) |
| 一看就越界 | 新增 `configure*` / `reset*` 函数(`configure:gate` 零基线);新增 `if (host.launcher === 'desktop')` 散在功能里(档位只在 `assembleBackend` 里判);功能里 `process.env.ONETHING_BACKEND_LAUNCHER`(唯一读处是进程入口) |

## §8 决策点表

只列用户可感知的行为变化与产品取舍;技术取舍(继承 vs 组合、三种协议形状、删回放、删 port 层、命令错误码必填、流式正文只走账本小批、`settings.changed` 只带 `changedKeys`、`targetChannel` 删)已在正文给出理由,施工按正文做。

| # | 要定什么 | 选项 | 推荐与理由 |
| --- | --- | --- | --- |
| D1 | 发送被拒何时上屏 | a. 保持今天:RPC 先答成功,拒绝靠流报错,气泡转一会才红;b. RPC 等 `Session.send()` 受理,拒绝当场让气泡标红并按 `code` 给文案 | **b**。这是 §B 的自然结果;用户感知:忙时发送立刻看到「引擎正忙」 |
| D2 | 轨迹面板显示上下文更新 | a. 不显示(今天);b. 轨迹面板每轮多一行「上下文更新 · 变量 1 · 待办 1」 | **b**。§B 让 trace 折全部事件类型,这一行是副产品;不想看可以折叠 |
| D3 | 草稿纸尾块并进上下文更新后落不落账 | a. 不落正文,账本只记 hash(壳看不到内容,与今天行为一致);b. 落正文,折痕行多一块「草稿纸」 | **a**(缺省保持旧行为)。b 让每轮折痕行多一块,用户没要过 |
| D4 | `mcp_consent` 卡走同一条降级路 | a. 维持无超时(CLI 档 / 无人值守下永远挂着);b. 与普通卡同路,无人值守 60 秒 / 系统回合 120 秒后自动拒 | **b**。§B 的 `PermissionDesk` 只有一条路;用户感知:无人值守时 MCP 的询问 60 秒后自动拒 |
| D5 | cordis 与「自进化」功能(`feature_mount / unmount / inspect` 三只工具) | a. 保留,cordis 从名册联合类型拆出去单独活;b. 退役自进化与 cordis | 没有推荐 —— 自进化是不是核心卖点是产品问题 |
| D6 | 手机端(`apps/mobile`)八条 REST 与 `/api/sessions/:id/events?after=` | a. 迁到契约 + 统一 SSE,然后删 REST;b. 暂不动,REST 保留到手机端下次迭代 | **b**。手机端不是 workspace 成员、无人在改;§C 的删除先豁免它那几条路由 |
| D7 | 会话列表增量 | a. 维持整份重拉 + 1 秒节流;b. 按账本事件打单条补丁 | **b**(§E 已按此写)。用户感知:新会话出现在列表里更快(< 1 秒 → 即时);风险是补丁与 `index.json` 不一致时要靠 `onResync` 兜 |

## §9 自审

逐块对照「五样」(对象模型 / 代码草图 / 时序图 / 文件布局 / 搬家表)与「只读对象模型和代码草图能不能知道东西在哪、怎么加一个新的」:

| 块 | 五样 | 只读对象模型 + 草图能否定位与新增 | 最不放心 |
| --- | --- | --- | --- |
| A 服务商 | 全 | 能:`vendors/<id>/<id>-provider.ts` 一只类;新增 = 新类 + 名册一行(§7.1) | 14 家的思考 / 用量 / 错误全部写成方法体后,协议类会多出若干「几家共用的具名方法」(`thinkingTypeParams` 这类);它们是不是真的被 ≥ 2 家一行调用、有没有悄悄长成第二套策略表,要靠 review 盯,没有门守 |
| B 会话 | 全 | 能:`Session` 的方法 = 命令表;`Run.execute()` 是一轮的全部顺序;新增一条命令 = `Session` 一个方法 + 契约一格 + `session-api.ts` 一行 | 今天 `engine/` + `agent-loop/` 共约 100 只文件、`CoreStreamEngine` 1358 行,收进 `Session` / `Run` / `ToolLoop` 三个类的拆法只写到方法级,施工时类会很大;需要按 `cohesion:gate` 的判据再切兄弟文件 |
| C 协议 | 全 | 能:契约文件是铰链,两端各一个实现者 | `Dispatcher.handle(method, …)` 仍是一处字符串取键;靠类型保证键集相等,但运行期 F12 要经契约中转一次 |
| D 事件 | 全 | 能:契约 `events` 就是名单;新增 = 契约一格 + 发信号的一行 | 删了进程内环形缓冲与 `?after=` 回放,全靠「resync 一次 + 各 Store 自查」;断线频繁时每次都重拉尾页,代价是请求数不是正确性 |
| E 壳 | 全 | 能:`data/<业务>-store.ts` 一只类;新增 = 新类 | `ChatStore` 把 `chat-source.ts` 2762 行 + overlay 对账 + 权限车道收在一个类里,行数不会少;好处是只有一个入口,代价是类大 |
| F 装配 | 全 | 能:`assembleBackend` 从上到下读;新增有状态功能 = 一行 `own(new X(deps))` | `backend-current.ts` 有 65 只文件在用,改成构造参数是全包最大的一笔机械改动;分批时两种写法会并存一段时间 |

## 附录:证据

本篇的摸底证据与 v1 相同,不重抄;下面只列每一块的病根在哪里被证实(file:line 为 2026-10-09 工作树)。

- **A**:一家的信息分在五处 —— `provider/vendors/<id>/<id>-manifest.ts`(纯数据)、`<id>-runtime.ts`(钩子)、`<id>-dialect.ts`(配方)、名册 `provider/vendors/provider-vendor-manifests.ts:25` 与 `provider-vendor-runtimes.ts:138`、三张登记表 `provider/provider-manifest.ts:273`、`provider/base/provider-base-dialect.ts:145`(`registerDialect`,`manifest.dialect` 是字符串经 `getDialect` 运行期查,`provider-factory.ts:381,406`)、`provider-factory.ts:170`;`switch (dialect.wire)` 在 `provider-factory.ts:276-297`;四只只被测试引的 `<id>-agent-provider.ts`;`thinkingWires` 全局登记表 `provider/base/provider-base-thinking-wire.ts:62`、`provider-vendor-runtimes.ts:156-158` 循环注册。详见 `scratchpad/s53/concepts-provider.md` §B。
- **B**:命令上总线 `event/event-ipc-operations.ts:63-83` → `event/event-bus.ts:99-143` → `agent-loop/agent-loop-stream-engine.ts:338-345`(`onAnySession('command:*')`,fire-and-forget,RPC 应答早于引擎);上下文更新六病 `engine/engine-session-turn-context.ts:102,117-125`(`decided` 集合、读原始消息)、`engine/stream/engine-stream-message-helpers.ts:543-549`(goal drive 清字段)、`session/trace/session-trace-assemble.ts:474-482`(无 `context/turn-update` 分支)、`prompt/prompt-turn-delivery.ts:35`(eval 只认字符串)、压缩锚点三处 `agent-loop/agent-loop-turn-context.ts:60-69` / `agent-loop-history.ts:769-774` / `session/projection/session-projection-model-history.ts:128`;`permission-asks.ts:565-700` `respond` 返回 `false` 但 RPC 仍答成功;`mcp/mcp-elicitation.ts:100-121` 绕过降级桥。详见 `scratchpad/s53/j1-send-message.md`、`j3-context-update.md`、`j4-permission.md`。
- **C**:13 种线上形状与 9 组「同一件事两种形状」在 `scratchpad/s53/protocol-emit-events.md` §A;`RpcResponse.error.code` 可选 `packages/shared/ipc/rpc.ts:147-178`;主体铸两次 `http-server/http-server-principal.ts:4-13`;`dispatch-table.ts:164-224` 字符串键分发与模块级 `Map`。
- **D**:两套序号 `event/event-bus.ts:118` vs `session/session-event-log.ts:680`;`?after=` 对桌面壳从未生效 `http-server-routes.ts:467` + `session/session-client-api-live-delivery.ts:47-51`;`settings:changed` 一名两形 `packages/shared/events/global-events.ts:28-31, 412`;`settings-events.ts:39` 模块级 `let broadcaster` 串链;事件名清单四份正本 + SDK 三条 + 壳 12 处裸字符串,表在 `protocol-emit-events.md` §C.5;`transport:resync-required` 无人处理 `http-server-sse.ts:61-73`。
- **E**:发一条消息壳内 10 跳 6 个断点(`composerSink()` `sink.ts:109`、`sourceFor` `chat-source.ts:2707`、`chatPort()` `chat-port.ts:302-306` …)在 `j1-send-message.md` 段 1 与追丢点表;`search-settings-source.ts` 零订阅 `settings:changed` 在 `j2-settings-j5-sessions.md` 追丢点 8;列表整份重拉 `sessions-source.ts:920`。
- **F**:`configure*` 86 / `reset*` 72(`ForTests` 39)、只有 16 只经端口表,四条注入路,`hooks.after*` 生产零使用,`backend-current.ts` 65 只文件 import,在 `concepts-provider.md` §A。


