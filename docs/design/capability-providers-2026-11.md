# 可替换能力 provider（工具型能力）与 DeepSeek 请求内能力（2026-11-16，v2）

> 状态：设计对齐中，未实施。
> 起因（11-16）：用户看到 DeepSeek 开放了「App 的能力」—— 搜索、文件、URL 读取、安全审查、ASR、TTS，
> 提出「除了文件之外，这些都可以替换，能不能做成可替换的模块：当前工作空间有 DeepSeek 的 key 时，
> 可以选择网络搜索等工具用哪一家，也支持别家」。
> 用户拍定的前提：
> ① **工具型能力（网络搜索 / ASR / TTS 等）具备模型独立性**，在非 DeepSeek 的聊天模型下使用 DeepSeek 的网络搜索是 OK 的；
> ② **请求内能力只针对 DeepSeek 做增强**，不做通用能力注册表；
> ③ 选择粒度 **每空间独立**（11-16 拍）；
> ④ **P1 带上 OCR**（11-16 拍）。**12-23 用户改定：去掉 OCR** —— 看得了图的模型由 `read` 直接带图，看不了的收到一句说明；下文凡写 OCR 的都按这条读。
>
> **v2（11-16 审查后）修正**：拆清 Files 的 A/B 两半；价格从能力移到 provider；补落地登记清单
> （层次表 / exports / 集合目录 / 门白名单 / client-api 名册 / toolkit 接线 / 设置迁移）；
> 补上传权限与 `web_open` 映射；`safety_check` / `title` 标为不做；订正“装配期单例”的表述；
> 订正新线落位（实现进 `extensions/`，不进核心目录）。
>
> 本文是对齐稿，不是施工令。§10 还剩几件事待拍。

>
> **12-24 用户改定:web_fetch 先在本机抓**(下文写「抓页 = DeepSeek」「没凭证就用不了」的都按这条读)。
> - 起因:账本里 60 次 web_fetch,DeepSeek 失败 19 次,而同一批网址本机直接请求能取到其中一部分;两家合起来比任何一家都高。
> - `auto` = 按优先级逐家试:`local`(100,不要凭证)→ `deepseek`(30,有钥匙才在)。指定了一家就只用那一家。
> - 换下一家:HTTP 401 / 403 / 429 / 5xx 等、超时、连不上、正文要跑脚本、页面没有正文。不换:网址不合法、内网地址、查不到主机、404 / 410、太大、类型不支持、PDF 打不开或没有文字。
> - 只读公网:每一跳都查;直连时检查与连接用同一次 DNS 解析;走代理时先在本机解析一遍。网址发给第三方之前,由那一家自己调 `ports.requirePublic`,查不到的主机也不发。
> - 已知的缺口:代理软件用替身地址(198.18.0.0/15)接管 DNS 时,本机看不到真实地址,只能按名字认内网。
> - 正文按 28KB 分段,`part` 接着读,会话内留 15 分钟;整份包成外部内容。
> - 第二期(未做):网址来源询问、读 localhost / 内网单独询问。

---

## 0. 一页结论

**一张表管“工具型能力”，DeepSeek 自己的请求内能力另有归属。**

| 件 | 是什么 | 不变量 |
| --- | --- | --- |
| **能力（capability）** | 网络搜索、抓页、OCR、TTS、ASR、文档解析 —— 有输入输出契约、可以换 provider 的**一件事** | 能力 ≠ LLM 工具；它还有 `ui`（用户触发）与 `pipeline`（附件处理）两个出口 |
| **能力 provider** | 某一家对某个能力的实现（brave / deepseek / 今后 tavily …） | 加一家 = 一个 provider 目录 + 注册表一行；通用代码里不出现 provider 名 |
| **选择** | 每个空间每个能力选一家或 `auto` | 选择存在空间设置里；pin 了没凭证就报错，不静默回落 |
| **DeepSeek 请求内能力（B 类）** | `deepseek_web_search` / `deepseek_read_url` / `file_id` 引用 | 只住在 `vendors/deepseek/`，只对 `deepseek-flash` 生效，不进能力注册表 |

---

## 1. 两类能力，两种形态

### 1.1 工具型能力（A 类）：模型独立

DeepSeek 的独立工具 API，裸 HTTP，Bearer 鉴权，不涉及模型：

| 能力 | 端点 | 说明 |
| --- | --- | --- |
| 网络搜索 | `POST /v1/tools/search` | `query`、`count`、`need_content`；返回 `results[]`（title/url/snippet/summary/content/site_name/site_icon/date/authority/rerank_score） |
| 抓页 | `POST /v1/tools/fetch` | `url` → `{title, content(Markdown)}` |
| OCR | `POST /v1/tools/ocr` | multipart `file` + `purpose`，逐页返回；**跨模型解析文本走这一条** |
| TTS | `POST /v1/tools/tts` / `wss://…/v1/tools/tts` | 整段或流式 |
| ASR | `POST /v1/tools/asr` | multipart `file` |
| 文件存取 | `POST/GET/DELETE /files` | 上传、列表、删除；文档上传时服务端完成解析，但**解析结果不可下载**，只给 `file_id` |

这些能力与聊天模型无关：Claude 会话里调 `/v1/tools/search` 完全成立。

**search 与 fetch 是两件事**：`web_search` 给查询词、返回结果列表（标题 / URL / 摘要）；`web_fetch` 给一个 URL、返回那一页的正文。今天 Brave 只提供 search，抓页是我们本地的抽取（`web_open`）；DeepSeek 两样都有。所以这两个能力可以各选各的供应商（混用），代价是两份凭证、两条计费口径。

**独立 Search 没有深搜、没有自带引用，也不支持图片搜索**（官方文档明说；图片搜索只在请求内的 `deepseek_web_search` 里有）。深搜与引用是请求内形态的能力，见 §1.2 / §1.3。

**Files 必须拆成两半**：

- **A**：上传 / 列表 / 删除（存文件、拿 `file_id`、看元数据）；文本解析只认 OCR（`/v1/tools/ocr` 把文本拿回来）。
- **B**：把 `file_id` 放进 DeepSeek 请求的 `file` / `document` 内容块 —— 只有 `deepseek-flash` 认。

### 1.2 请求内能力（B 类）：只在 `deepseek-flash` 的 chat completion 里

```json
POST https://api.deepseek.com/chat/completions
{
  "model": "deepseek-flash",
  "thinking": {"type": "enabled"},
  "tools": [
    {"type": "deepseek_web_search"},
    {"type": "deepseek_read_url"}
  ],
  "messages": [{"role": "user", "content": "What is new in DeepSeek V4.1?"}],
  "stream": true
}
```

- 工具在**服务端执行**，客户端不执行任何工具。
- 结果是扩展块：`message.server_tool_calls`（每步 `search` / `open_page` / `find_in_page`，带 `sources` / `page` / `signature`）、
  `message.annotations`（`url_citation`）；流式里是 `server_tool_event`。
- 只在 `api.deepseek.com` 的 `deepseek-flash` 上有；别家转售的 DeepSeek 不保证认这套字段。
- 本期**不做** `safety_check`（与“可替换能力”需求无关）与 `title`（我们已有 `agent-loop/agent-loop-title.ts`，重复）。

### 1.3 两者不等价，不能互相顶替

| | 请求内（chat completion） | 独立 API |
| --- | --- | --- |
| 谁发起搜索 | DeepSeek 的模型自己决定；深度搜索时多步 `search`/`open_page`/`find_in_page`（最多约 20 次调用） | 我们（模型或用户）决定，一次调用一次结果 |
| 读页 | 服务端读，页面以加密 `signature` 回传，供下一轮还原 | 我们调 `/v1/tools/fetch` 拿明文 Markdown，自己塞进上下文 |
| 引用 | 服务端给 `url_citation` / `citations` | 没有；来源标记由我们自己做（结果里有 title/url/site_name/date/authority） |
| 计费 | 按 search / fetch / 图片搜索次数 | 按成功请求数，Search/Fetch 各 $0.75 / 1k 次；OCR $0.225 / 1k 页 |
| 能用在哪 | 只在 `deepseek-flash` 的请求体里 | 任何地方 |

**结论**：能力注册表里接的 DeepSeek，只能走独立 API；请求内形态永远属于 B，不做成 provider。

### 1.4 两个产品后果

1. 在非 DeepSeek 模型下用 DeepSeek 搜索，得到的是「检索结果列表 / 页面 Markdown」，**没有**请求内那套多步深搜和自带引用。
2. `deepseek-flash` 会话里若 B 的联网开着，就不再挂我们的 `web_search` 工具 —— 否则同一次提问可能付两遍搜索费，还会给模型两份互相矛盾的来源。

---

## 2. 现状（证据）

### 2.1 已经是“自述 + 名册”的地方（可抄）

- `packages/backend/provider/provider-manifest.ts` + `vendors/provider-vendor-manifests.ts`：每家一个 manifest，名册一家一行，`provider:gate` 守“别处读字段、不点名”。
- `packages/backend-next/extension/extension-api.ts`：`api.providers.registerWithApiKey({ providerId, envVar, create })`、`credentials.forProvider(spaceId, providerId)`、`settingsSections`、`ToolRegistrations`。
- 凭证池按 `(spaceId, providerId)` 存（`workspaces/<id>/credentials.json`），所以“这个空间有 DeepSeek key”已经是一等事实，能力 provider 可直接复用；纯工具家（Brave）的 key 不属于任何模型服务商，见 §10。
- `packages/backend/toolkit/builtin/toolkit-builtin-web-search.ts` 的 `getConfiguredProvider(providers)` 已经是“遍历表，挑第一个配好的”，工具本体已经 provider-无关。

### 2.2 还是枚举的地方（这次要拆的）

1. `packages/backend/toolkit/toolkit-web-adapters.ts`：表里只有一家，key 直接读 `settings.tools.webSearch.braveApiKey`：
   ```ts
   const providers = { brave: createBraveSearchProvider(...) }
   ```
   `toolkit-builtin-web-search.ts` 的报错文案还写死了 `Please add a Brave Search API key`。
2. `packages/shared/ipc/tools.ts`：`defaultProvider?: 'brave' // (extensible)` —— 注释说可扩展，类型是字面量；`WebSearchSettings` 的这个字段全仓无人读。
3. `packages/backend/voice/voice-providers.ts` 的 `OnethingVoiceSettingsLike`：把能力枚举进了设置类型 ——
   `asr: { provider, openai, openrouter, funasr }`、`tts: { provider, openai, openrouter, qwen }`、`doubao` 在顶层。
   加一家要改类型 + 默认值（`packages/backend/settings/defaults/settings-factory-defaults.ts`）+ 设置页 + voice service。

### 2.3 模型侧接缝（B 类要用的）

- `Dialect.extraBody`（`packages/backend/provider/dialects/provider-dialects-recipe.ts` 的 `promptCacheKeyExtraBody` 是样板）—— 可写请求体扩展字段。
- `dialect.attachments.prepare(turn)`（`provider-openai-chat-wire.ts` 的 `buildBody` 里调用）—— 文件上传 + 解析 + 附件替换的现成缝（Kimi 的文件旁路就在用）。
- `Dialect.decodeExtras` / `PartCodec.decodeExtras` —— 解流式里多出来的块（OpenRouter 的 `images[]` 在用）。
- `AgentMessage.providerData` —— 家私有的不透明块载体（加密推理在用），可存 `server_tool_calls` / `signature`。
- openai-chat 线**没有** `nativeTools` 钩子（只有 responses 线有）—— B 要补一格，见 §5。

### 2.4 目录与适配器的生命周期（空间独立的前提）

- `buildToolkitCatalog`（`packages/backend/toolkit/toolkit-wiring.ts`）进程内只建一次目录并缓存（`built` 变量），`createDesktopCatalog` 里 `webSearchAdapters()` 也只跑这一次 —— **provider 表在目录建好时就定死了**。
- 但 `webSearchAdapters()` 里 `getApiKey: () => getSettings()...` 是闭包，**key 是每次现读的**。所以今天改 key 能生效，换一家不能。
- 结论：空间独立要改的是“表”——把固定的 `providers` 换成按空间解析的 resolver；不是“key 的读法”。

---

## 3. 骨架

### 3.1 三层

```
能力自述（纯数据，壳可 import）
  CapabilityManifest {
    id: string                     // 'web_search' … 不是枚举
    surface: 'tool' | 'ui' | 'pipeline'
    input / output schema          // 工具层、设置页、presenter 共用这一份
    stream?: boolean               // TTS 有 WS 流
    effects: string[]              // net_fetch …（上传类见 §3.6）
    usageUnit: 'request' | 'page' | 'char' | 'second'   // 这个能力按什么单位计数
    settingsSchema                 // 能力自己的参数（count/freshness/format…）
  }

provider 自述（一家一个目录）
  CapabilityProvider {
    capabilityId, providerId
    credential: { kind: 'provider', providerId: 'deepseek' }   // 复用模型 key
              | { kind: 'secret', name: 'brave' }              // 纯工具家的 key
    priority
    billing: { pricePerUnitUSD: number; note?: string }        // 订阅制可写 0 / 含在订阅内
    create(ports)                  // ports: secret / fetch(policy) / logger / signal / usage
  }

每空间一格选择（已拍：空间独立；通用 record，不是具名结构）
  spaceSettings.capabilities: Record<capabilityId, { provider: string | 'auto' }>
```

**价格属于 provider，不属于能力**：Brave 是订阅（每请求 0），DeepSeek 是按次 —— 能力只声明“按什么单位计数”，每个 provider 自己声明单价。

空间独立的含义：每个空间各自选、各自算 `auto`、各自看自己空间里的凭证；空间 A 用 Brave、空间 B 用 DeepSeek 互不影响。**provider 选择、凭证、错误都按空间**——不跨空间共享，也不跨空间回落。实现上的硬约束见 §3.5。

### 3.2 出口与 surface

“能力”不等于“LLM 工具”，注册表要带 `surface`：

| surface | 谁触发 | 例子 |
| --- | --- | --- |
| `tool` | 模型调用 | web_search、web_fetch、ocr |
| `ui` | 用户触发 | tts（朗读回答）、asr（语音输入） |
| `pipeline` | 附件/文档管线 | 文档解析出文本 |

**现有工具与能力的对应**（不能漏）：

| 今天的工具 | 能力 |
| --- | --- |
| `web_search`（`toolkit-builtin-web-search.ts`，id `web_search`） | `web_search`；它的 `fetchPages` 组合调用 `web_fetch`，不许自己再留一套抓页实现 |
| `web_open`（`toolkit-builtin-web-open.ts`，id `web_open`） | `web_fetch` |
| 附件拖入 / 文档问答 | `pipeline` 走 `ocr` |
| 朗读 / 语音输入 | `ui` 走 `tts` / `asr` |

### 3.3 代码落位（backend-next）

```
packages/backend-next/extensions/capability/
  capability-extension.ts                入口：manifest + activate（注册工具）
  capability-types.ts                    Manifest / Provider / Ports / Selection
  capability-registry.ts                 注册表 + 按空间解析（async）
  capability-web-search.ts               能力自述 + 规范结果
  capability-web-fetch.ts
  capability-ocr.ts
  capability-providers.ts                provider 唯一登记处
  capability-settings.ts                 每空间的 provider 选择（webSearch / webFetch / ocr）
  capability-tools.ts                    web_search / web_fetch 两只工具
  providers/deepseek/capability-deepseek-web-search.ts
  providers/deepseek/capability-deepseek-web-fetch.ts
```

- 工具经 `api.tools.register` 进 toolkit，不碰核心；`ctx.spaceId` 决定用哪个空间的选择与凭证。
- 凭证：`kind: 'provider'` 走 `api.credentials.in(spaceId).forProvider(providerId)`；`kind: 'secret'` 走 `api.secrets.get(name)`。
- 设置：manifest 声明 `scope: 'space'`，工具里 `api.settings.in(spaceId).get<CapabilitySettings>()`。
- 新线不再有旧的 `packages/backend/capability/`：那一版已撤掉。

### 3.4 规范输出形状

| 能力 | 规范形状 | provider 私有字段 |
| --- | --- | --- |
| web_search | `SearchResult[]`（title/url/snippet/publishedAt/siteName） | `providerData`（rerankScore、authority、summary、content、siteIcon） |
| web_fetch | `FetchedPage`（url/title/markdown/publishedAt） | — |
| ocr | `OcrPage[]`（index/text/finishReason）+ `OcrLayout`（坐标块，给 UI） | 原始 `<｜ref｜>` / `<｜box｜>` token 串 |
| tts | 音频字节 + mime（流式：chunk 流） | voices、format |
| asr | `Transcript`（text/durationMs/requestId） | — |

UI 只按规范形状渲染；有私有字段就多显示一点，没有就不显示。OCR 的 `text` 是**去掉标记**的文本（给模型），`layout` 是坐标（给 UI），同一份结果两种投影。

### 3.5 空间解析（空间独立的三个硬约束）

1. **spaceId 要在引擎边界铸成一等字段**。`RunContext.invocation` 今天只有 `sessionId`，没有 spaceId。照 `workingDirectoryRoots` 那次的做法：调用坐标在引擎边界一次算好，往下只读 —— 不要让每个工具自己从 session 反查空间。
2. **provider 表要按空间现解析**。`buildToolkitCatalog` 进程内只建一次目录，`webSearchAdapters()` 的 `providers` 表因此定死；要改成“每次调用按这次会话的空间取实现”（key 的闭包读法可以保留）。
3. **server / CLI 也要有 per-owner 入口**。桌面读 `getSettings()`，server 是按 owner 现装（先例：`search/search-client-api-owner.ts` 的 `createSearchAdaptersForContext`）。能力解析要有同样的入口。
4. **voice 的重构是真实工作量**。`voice-service.ts` 今天 10+ 处直接 `getSettings().voice`（全局），P3 迁到按空间是逐处改读口，不是改个类型。

### 3.6 上传与跨模型边界

- **跨模型解析只走 `/v1/tools/ocr`**。`POST /files` 的解析结果不可下载；把 `file_id` 给别的模型会 400。
- **图片路由按模型能力判定**（`provider-model-capability.ts` 的 ledger）：模型有 vision 就直传图片，没有才 OCR；**不能两份都发**。
- **上传本地文件到第三方要单独的权限语义**。`packages/shared/toolkit/effects.ts` 里 `net_fetch` 是 **silent**（匿名取读、不动本机）；“把用户文件发出去”不是这个语义。P1 做 OCR 前必须定：
  - 方案 a：新增效果类（表里一行，例如 `net_upload`，policy `ask`，权限卡说明“上传文件到第三方”）；
  - 方案 b：pipeline 里一次性知情同意 + 记入审计。
  这条是待拍项（§10-3）。

---

## 4. 不变量（骨架对不对的判据）

1. 通用代码里不出现 provider 名（`if (providerId === 'deepseek')` 一律不写）；唯一点名处是各家目录与 `capability-providers.ts`，且注册表要登记进门。
2. 输出是规范形状；provider 特有字段进 `providerData`。
3. 加一家 provider = 一个 `providers/<id>/` 目录 + 注册表一行；加一个能力 = 一个自述文件 + 各 provider 一个实现 + 注册表几行 + 壳一个 presenter。
4. `auto` = 按 priority → 只留本空间凭证可用 → 跳过健康度失败 → 取第一个；结果不能全局缓存。
5. pin 了但没有凭证 → **这次工具调用返回错误**（`isError`，说明缺哪家的凭证），不静默回落、不换家。
6. 同一能力只跑一份：当前模型声明了原生能力并开启时，抑制我们的同名工具（见 §5）。
7. 价格读 provider 的 `billing`，用量单位读能力的 `usageUnit`；通用代码不按 provider 分支算钱。

---

## 5. 与 B 类的边界

- B 全部住在 `packages/backend/provider/vendors/deepseek/`（新线 `packages/backend-next/extensions/deepseek/`）：
  | B 能力 | 落点 |
  | --- | --- |
  | `deepseek_web_search` / `deepseek_read_url` | 新 `deepseek-web-tools.ts`：tools 条目、覆盖能力声明 `covers`、解码 `server_tool_calls` / `annotations` / `server_tool_event` |
  | 请求内 `file` 块引用（`file_id`） | `deepseek-file-blocks.ts`：序列化 `file` / `document` 内容块（codec）；需要先上传时走 `dialect.attachments.prepare` |
  | 历史回传 `server_tool_calls` / `signature` | `AgentMessage.providerData`（`provider: 'deepseek'`） |
  | 计费 `server_tool_use` | deepseek 自己的 usage 表；账本不加按家分支 |
- 通用层只加一格缝：openai-chat 线补 `nativeTools?(turn): { name, covers?: string }[]`（responses 线已有同义物）。
- 抑制规则：工具面装配时读当前模型原生工具的 `covers`，同一能力不再挂我们的工具。判定读 `covers`，不读 providerId。
- **不做**：
  - `safety_check`：它是 DeepSeek chat 请求里的内容安全审查开关（`low`/`high`，缺省 = `low` = API 基础检查，**没有 off 档**），与“可替换能力”需求无关；
  - `title`：我们已有 `agent-loop/agent-loop-title.ts`，接它的 `title` 是重复功能；
  - `file_id` 跨家外泄；把 safety 做成“可换家的安全 provider”。
- 待拍：`signature` 是否第一版就回传。不回传不会报错，但下一轮被读过的页面不在上下文里（官方明说请求仍成功）。

---

## 6. 陌生能力演练

**首次落 `capability/` 是骨架层的一次性改动**，不在“加能力”的演练范围内（见 §7 登记清单）。

之后加一个**全新的能力**（假设明天加“地图 POI 搜索”）：

| 要改 | 数量 |
| --- | --- |
| `capability/capability-map-search.ts` | 1 |
| `capability/providers/<provider>/<provider>-map-search.ts`（每家一个） | N |
| `capability/capability-providers.ts` 注册行 | N |
| 壳 `content/tools/presenters/map.tsx` + 该 presenter 的注册 | 1～2 |
| 通用代码 / 设置页 / 其它能力 | 0 |

给已有能力**加一家** provider（给 web_search 加 DeepSeek）：`providers/deepseek/` + 注册表一行，通用代码零改动。

给 kimi 加自带搜索（B 类的“陌生家”演练）：`vendors/kimi/` 里声明 + 它自己的方言，通用代码零改动。

判据：如果需要动 `web_search` 工具本体、`ToolSettings` 类型，或在通用代码里写 provider 名，骨架没抽到位，打回。演练脚本复用 `bun run feature:drill` / `bun run provider:drill` 的写法；能力维度的最小演练可在骨架落地后补一只 `capability:drill`（断言“只动能力自述 + provider 目录 + 注册表 + presenter”）。

---

## 7. 落地登记清单（backend-next）

**当前后端是 `packages/backend-next`（小核心 + 扩展）。** 能力注册表落成一只扩展，不碰核心：

| # | 登记点 | 文件 | 改什么 |
| --- | --- | --- | --- |
| 1 | 扩展入口 | `packages/backend-next/extensions/capability/capability-extension.ts` | `defineExtension`，manifest 里声明 `settings: { scope: 'space' }` |
| 2 | 名册 | `packages/backend-next/extensions/builtin-extensions.ts` | import 一行 + 数组一行 |
| 3 | 工具登记 | `capability-extension.ts` 的 `activate` | `api.tools.register(...)`，卸载时 dispose |
| 4 | 功能地图 | `.agents/skills/feature/feature-map.md` | `bun run next:feature-map` 重生成 |
| 5 | 门 | — | `bun run next:gate typecheck:next test:next` |

扩展里**不许** import 核心功能（`extension:gate`），凭证与设置只经 `api.credentials` / `api.secrets` / `api.settings`；工具拿 `ctx.spaceId` 做按空间解析。加一家 provider = `providers/<providerId>/` + `capability-providers.ts` 一行；加一个能力 = 一个自述文件 + 各 provider 实现 + 登记行 + 壳 presenter。

---

## 8. 分期与验收

| 期 | 内容 | 验收 |
| --- | --- | --- |
| P1 | 骨架 + `web_search` + `web_fetch` + **OCR**；brave、deepseek 两家搜索；每空间选择；凭证复用；client-api 与设置页 | §7 的登记清单全部落地、既有结构门全绿；Claude 会话下用 DeepSeek 搜索实测通；同一份 PDF 在 Claude 会话下走 OCR 能答；空间 A 用 Brave、空间 B 用 DeepSeek 互不影响 |
| P2 | 附件管线接 OCR：上传权限、图片路由、大小/页数/超时、错误映射 | 拖入 PDF/图片 → 解析 → 任意模型可答；超限与失败有明确提示，不静默截断 |
| P3 | TTS / ASR 迁到通用表（含设置迁移：`voice.asr.provider` → `capabilities.asr.provider`），doubao/openai/qwen/deepseek 各一行 | 旧设置能读、能写回；朗读与语音输入行为不变 |
| B1 | 请求内 web 工具（`deepseek_web_search` / `deepseek_read_url`）+ `covers` 抑制 | deepseek-flash 会话只搜一次；Claude 会话仍走 A |
| B2 | `signature` / `server_tool_calls` 经 `providerData` 回传 | 连续两轮引用同一页面，第二轮还能答 |
| B3 | 请求内 `file` 块引用（只 deepseek；复用 A 的上传） | 文档问答；非 deepseek 模型引用同一文件明确报错 |

门：`capability:gate` 只在骨架落地后补（判据同 `provider:gate`：通用代码里不得出现能力名 / provider 名）；在此之前靠 §7 的登记与既有门。

---

## 9. 坑

### 9.1 会改骨架的（P1 之前必须定）

1. **计费放不进今天的用量账本**。`usage/usage-types.ts` 的记录只有 `input/output/cacheRead/cacheWrite`，`unitPrice` 是「每 1M token」；Search 按次、OCR 按页、TTS 按字符、ASR 按秒 —— **折成 token 就是假账**。要么给账本加通用 `units: [{ unit, count, unitPriceUSD }]`（append-only，旧行缺省），要么能力单独一本账；改的地方包括 `usage-recorder.ts` 的计价与 `usage-summary.ts` 的聚合。`workspaceId` 已在账本里，按空间出账不用新维度。
2. **空间解析不是“把设置改成 record”**。见 §3.5 四条：spaceId 铸字段；provider 表按空间现解析（目录是进程单例）；server 有 per-owner 入口；voice 有 10+ 处全局读。
3. **OCR 必须走 `/v1/tools/ocr`，不能走 Files API**。`/files` 只返回 `file_id`，解析结果不可下载，`file_id` 又只能给 `deepseek-flash` 引用。
4. **OCR 的 `200` 也可能是错误**。识别开始后状态已是 200，失败时 body 是 `{"error": {...}}`；成功判定必须读 body。断连不取消、完成照常计费；15 并发是**账号级**；100 MiB / 1000 页 / 180 秒。
5. **OCR 输出要给模型的是去标记文本**。原始结果是 `<｜ref｜>标题<｜/ref｜><｜box｜>[[52,40,948,96]]<｜/box｜>`，直接进上下文浪费 token 还可能被误读；规范形状拆 `text` 与 `layout`。
6. **图片路由按模型能力**，不按 provider 名；有 vision 就直传，没有才 OCR；不能两份都发。
7. **上传本地文件到第三方不是 `net_fetch` 语义**（它是 silent 的匿名取读）。要么新增效果类，要么 pipeline 里知情同意（§3.6、§10-3）。
8. **错误语义与重试按 provider 各自映射**。Search/Fetch 的 403/404 不要重试（重试会重复计费），只有 408/429/5xx 退避；TTS 断流视为失败；ASR 8 MiB / 120 秒。
9. **账号级限流 ≠ 空间级**。同一个 DeepSeek key 同时服务 A 与 B，429/余额不足两边一起挂；OCR 的 15 并发也是账号级。要按凭证（providerId + key）做健康与并发闸；A 的 429 不能当成“这家坏了”自动切家。

### 9.2 实现口径（不改骨架）

1. **safety 不是 provider**：`safety_check` 是 DeepSeek chat 请求里的审查开关（`low`/`high`，缺省 = `low` = 基础检查，没有 off 档）；没有独立端点、没有等价厂商。本期不做。
2. **vision 不是能力**：它是模型能力事实（`provider-model-capability.ts` 的 ledger）；只有“图片转文字”（OCR）才是可替换能力。
3. **`file_id` 不跨家**：只能给 `deepseek-flash` 引用，跨家 400；解析出的文本可以给别人。
4. **schema 只有一份**：能力 manifest 的 input/output 是唯一产地，工具层（模型看的 JSON schema）、设置页、presenter 都读它。
5. **surface 混用要共用闸门**：OCR 既是 `pipeline` 又是 `tool`，两个出口共用限流、计费与健康度。
6. **数据留存是产品决定**：OCR 明确不入 Files、不传给模型；Files API 会存（上限 25 GiB / 10000 个文件，可设 1 小时～30 天过期）。pipeline 默认走 OCR。
7. **空间的生与死**：空间删除要失效选择、断 TTS 的 WS、清 provider 缓存；新建空间默认 `auto`，不要继承别的空间的 pin。
8. **`auto` 不能全局缓存**：按空间 + 按凭证算；空结果不是失败（DeepSeek 的空搜索不计费）。
9. **“缺凭证”的文案由 provider 的 `name` 生成**：今天写死 Brave，搬进注册表后读数据，否则用户设了 DeepSeek 却被告知去填 Brave 的 key。
10. **日志与 request dump**：现有 `requestDumper` 是模型服务商的；能力请求要不要落 dump、用户文档内容怎么脱敏，要单独定。

---

## 10. 已拍与待拍

**已拍**

1. 选择粒度：**每空间独立**（11-16）。provider 选择、凭证、错误都按空间，不跨空间共享/回落。不做到会话级临时覆盖；结构用 `Record<capabilityId, …>`，以后加会话覆盖不用改 provider 契约。
2. P1 范围：**`web_search` + `web_fetch` + OCR**（11-16）。TTS/ASR 在 P3。
3. B 类只做 DeepSeek 的**请求内联网**（及其历史回传 / 计费）；`safety_check`、`title` 不做。
4. **缺凭证 / 没有可用 provider**：这次工具调用直接返回错误（`isError`），不静默回落（11-16）。运行中 429/5xx 同样以工具错误返回，不自动换家。
5. **`signature` 回传**（11-16）：第一版就做，见 §11.4。
6. **`toolCallModel` 按空间**（11-16）：深搜子循环的模型也每个空间一套，与能力 provider、凭证同一粒度。

**待拍**

1. **纯工具家的 key 放哪**：Brave 这类 key 不属于任何模型服务商。倾向新线用 `credentials.secret('ext:capability', name)`；旧线先在 `capability` 自己的加密存储里放，不复用模型凭证池。
2. **上传权限语义**：新增效果类（`net_upload`，`ask`）还是 pipeline 知情同意。

---

## 11. 深搜：独立 agent loop（11-16 修正）

**不是“模型驱动的现状增强”，也不是“我们固定编排”，而是一个独立的 agent loop，作为一次普通工具调用的内部实现。**

**11-16 修正（用户指出）**：工具**不产出答案**。深搜的结果是**材料**（来源 + 摘录），答案由**主模型**写；所以没有“研究卡”，也没有“深搜自己的 answer”。之前那版把工具结果当答案、又画一张卡，是错的。

```
父会话（任意模型）
  └─ 工具调用 deep_search({ question })
       └─ 深搜循环（复用同一个 agent-loop，只换提示词 / 工具集 / 预算）
            web_search  → 能力注册表按【当前会话所属空间】解析 provider
            web_fetch   → 同上
            finish_research({ reason })  ← terminate，不带答案
       └─ 返回证据包 { sources[], excerpts[], queries[], stats }，作为普通工具结果交给主模型
  └─ 主模型读证据包，写最终答案（唯一答案作者）
```

### 11.1 已定

| 项 | 决定 |
| --- | --- |
| 循环本体 | **复用现有 loop**：同一个 `agent-loop` 内核（`runAgentLoop`），只换系统提示词、工具集与预算；不新写一套循环实现 |
| 上下文策略 | **沿用同一个 loop 的上下文预算 / 压缩**，不为深搜另写一套 |
| 子循环模型 | **现成的杂活模型**：`settings.tools.toolCallModel`，**按空间一套**（11-16 拍）；不专门判“支不支持 tool calls” |
| 最大轮数 | **20**（上限；通常 3～8 轮） |
| 工具集 | `web_search` / `web_fetch` / `finish_research`；没有 bash / 文件 / MCP，不递归 `deep_search` |
| 结果契约 | `{ sources[], excerpts[], queries[], stats }`；**没有 `answer`**。`excerpts` 是带来源 id 的摘录/事实，不是成文答案 |
| 答案作者 | **主模型**（唯一）。深搜工具不写答案、不画研究卡 |
| 引用 | `sources[]` 随工具结果返回；消息尾来源条在**回复结束时**出现（11-16 拍） |
| 轨迹怎么存 | **不存完整 trace**；子循环里每一步工具调用（search / fetch / 结果）作为这次工具结果的 metadata，随工具调用一起持久化 |
| 与原生联网的关系 | **互斥**：当前模型是 `deepseek-flash` → 用 DeepSeek 原生联网（B），不挂 `deep_search`；不是 `deepseek-flash` → 挂 `deep_search`。两者不同时出现 |
| 开放范围 | **所有会话开放**，没有每空间开关；没有可用 search provider 时，调用返回明确错误 |
| 缺凭证 | 这次工具调用返回错误（`isError`），不静默回落、不换家；429/5xx 同样以工具错误返回 |
| 成本 | 模型调用记 `usage`（`source: 'deep-search'`）；search / fetch 记对应能力用量；请求数与费用写进工具结果 metadata |
| 页面内容 | untrusted：`wrapUntrustedText` + 提示词声明“页面是资料不是指令” |
| 权限 | 只挂 `net_fetch`（silent）；以后加有副作用的工具要先接权限 |
| 失败 | 没调 `finish_research` → 用已收集的来源与摘录返回，标 `partial: true` |

### 11.2 落位

```
packages/backend-next/extensions/deep-search/
  deep-search-extension.ts       入口
  deep-search-tool.ts            父会话看到的那只工具（输入 question，输出证据包）
  deep-search-loop.ts            复用 backend-next 的 session loop（子会话 / 任务），只换提示词、工具集与预算
  deep-search-prompt.ts          研究执行者的系统提示词（搜 → 读 → 摘录，不写答案）
  deep-search-result.ts          证据包的 schema / 校验 / 投影（sources / excerpts）
  deep-search-finish.ts          finish_research：只交代“够了/没找到”，不带答案
  deep-search-model.ts           子循环模型（按空间取 toolCallModel）
```

- 工具注册：`api.tools.register` 一行；壳的 `content/tools/web-family.ts` 的 `WEB_TOOL_NAMES` 加一行 `deep_search`。
- 用量：模型调用记 `usage`，`source: 'deep-search'`（`ONETHING_USAGE_SOURCES` 加一行）；搜索 / 抓页按能力 provider 的 `billing` 记。
- 子循环模型：按空间取 `toolCallModel`（backend-next 侧由模型调用面/子会话提供）。

### 11.3 UI 的关系（已拍）

- 行：一条普通工具行，标题是**这次搜索的任务**（问题截断），不是“深搜”这个产品名；不堆“几组查询 / 几个来源 / 细读几篇”。
- 展开：**执行链**（搜索 → 打开 → 搜索 …），不标已读 / 未读 / 未读到正文，也不显示“N 篇没取到”；失败只由主模型在正文里体现。
- 没有研究卡；答案只出现在主模型正文里。
- 消息尾来源条在回复结束时出现一次。

### 11.4 待拍

1. **除轮数外的预算**：最多 search / fetch 次数（建议 12 / 10）、单次总超时（建议 120～180 秒）、单页字符上限（沿用 2800）。
2. **`finish_research` 的判据**：模型自己说“够了”的提示词、`reason` 取值（enough / no_results / blocked），以及没调用时的兜底。
3. **`excerpts` 的选法**：每页几条、每条多长、要不要带原文位置；这决定主模型的答案质量与上下文占用。
4. **search / fetch 混用**：允许之后，默认优先级与凭证/计费口径要定（同家优先，还是各能力各自独立选）。
5. **UI 样例选型**：三套/流式样例已按 §11.3 重画（标题即进度、执行链、站点图标），等你选。

### 11.5 `signature`（已拍：回传）

DeepSeek 请求内能力里，`deepseek_read_url`（以及深搜开页）返回的页面**不在响应里放明文**：`web_fetch_tool_result` 的 `content.source.data` 是空串，页面正文被加密进 `signature` 字段。

- **怎么用**：下一轮请求把上一轮的 assistant 内容块（含 `server_tool_use` 与带 `signature` 的 `web_fetch_tool_result`）**原样传回**，服务端从 `signature` 还原页面，模型才能继续引用那一页。
- **不回传会怎样**：请求仍然成功（官方明说），但那一页不在后续上下文里。
- **已拍（11-16）**：第一版就回传。实现：`signature` 放 `AgentMessage.providerData`（`provider: 'deepseek'`），历史重建与上下文压缩时不能丢。属于 B2。


---

## 12. 落地记录（2026-11-16，backend-next）

**已落**：`packages/backend-next/extensions/capability/`

- 能力自述：`web_search` / `web_fetch` / `ocr`；
- provider：DeepSeek 独立 API（`/v1/tools/search`、`/v1/tools/fetch`、`/v1/tools/ocr`）；Brave Search（`braveApiKey` 走本空间设置）；
- 注册表：`auto` 按 priority 挑第一家常驻可用的；pin 不可用报 `credential-missing`，不回落；
- 工具：`web_search` / `web_fetch`，按 `ctx.spaceId` 读设置选 provider；缺凭证 = 这次工具调用失败；
- 设置：`capability` 扩展声明 `scope: 'space'`，`webSearch / webFetch / ocr` 缺省 `auto`，`braveApiKey` 缺省空；纯工具家的钥匙就放在这里（配置文件），不进模型服务商凭证池；
- 权限：`net_fetch` 进 `autoAllowEffects` 与 `readOnlyEffects`（联网读不弹卡、按只读调度）。

**验证**：20 条单测（注册表 7 + DeepSeek 三家 7 + Brave 3 + 工具 3）通过；`typecheck:next` 通过；`next:gate` 里
`core-gate` / `stage-gate` / `name-gate` / `entry-gate` / `extension-gate` / `trust-gate` / `assembly-gate` /
`feature-map` / `scorecard` 通过。`old-import-gate` 与 `core-size` 红是工作区里已有的改动（2 处旧壳引新契约、
核心行数早已超基线），这次没有新增核心目录。

- `deep_search` 扩展：`extensions/deep-search/`。工具建一个 `chat` 子会话，`send` 后等 `run/end`；
  `environment` 阶段把子会话工具限成 `web_search` / `web_fetch`、systemPrompt 换成研究提示；
  子会话模型取 `tool-call` 扩展按空间配的那个；最多 24 次工具调用 / 180 秒，超了在 `toolCall.before` 里 veto；
  结果只收集工具结果里的来源与摘录，**不返回答案**。代价：会多一条可见会话（扩展 API 没有 archive/delete）。

**验证**：24 条单测（能力 20 + 深搜证据 2 + 深搜预算 2）通过；`typecheck:next` 通过；`next:gate` 里
`core-gate` / `stage-gate` / `name-gate` / `entry-gate` / `extension-gate` / `trust-gate` / `assembly-gate` /
`feature-map` / `scorecard` 通过。`old-import-gate` 与 `core-size` 红是工作区里已有的改动（2 处旧壳引新契约、
核心行数早已超基线），这次没有新增核心目录。

**没做**：壳的 UI 重构、`capability:gate`、子会话的隐藏/归档（要核心原语）。

### 12.1 `deep_search` 的落法（已拍：子会话）

backend-next 的 agent loop 住在会话里，扩展没有「无会话跑一轮」的原语。三种：

11-16 拍：**子会话**。`api.sessions.create({ kind:'chat', title:'深搜 · …' })` + `send` + 等 `run/end`；
用 `environment` 阶段把子会话的 tools 限制成 `web_search/web_fetch`、systemPrompt 换成研究提示。
代价是列表里多一条可见会话；等壳能隐藏“深搜子会话”再收口（或以后加核心的 `runHidden`）。
