# 留账:S1.5 / S2 做完还没做的事

状态:10-18 从各提交信息的「留账」与排期状态行汇总;每条做完就从这里删,新留账往这里加(提交信息里仍写一份)。分三组:**现在修**、**等对应批次**、**接受的现状**。

## 一、现在修

(10-18 第一组 A1–A7 全部入库:e4d2968f2 进程组表 + touches 带上下文、1309b5fa0 去重键 / thread 格校验 / tracker 吞错 / 只看根分支、A7 三只扩展只看当前分支。)

S3-1 做到一半新进的(下一批修):

| # | 事 | 修法 | 动哪里 |
| --- | --- | --- | --- |
| B2 | 凭证池锁定成 `key-missing`(store 拷到别的机器、钥匙串条目被删)后没有换钥匙的路,只能手删 `credentials.json` | 导入口令包时允许 `rekey: true`:用新主密钥重封,老后端叫 `allowRekey` | `credentials/` |
| B3 | 凭证池不监听 `credentials.json` 被外面改(settings 是监听的) | 照 settings-file 的做法监听并重读 | `credentials/` |
| B5 | 用量重建(`usage.json` 删了经 `api.sessions.list()` 重折)不列删了的会话,而边走边记时删了的会话的花费留在汇总里:一删一建数字会变 | 删除命令落地时定:`list()` 加一格含删了的让重建一致,或汇总按会话删除事件减掉 | `extensions/cost/`、`session/` |
| B6 | `ModelInfo.pricePerMillionTokens` 必填:openai-compatible 没写单价只能记 0,花费记成 0 而不是 unpriced | 改可选,cost 扩展没单价记 unpriced,models 卡片跟着改 | `provider/`、`extensions/cost/`、`contract/models.ts`、`extensions/openai-compatible/` |
| B7 | `registerWithApiKey` 只认钥匙变;设置变了要重建得扩展自己注销再登(kimi / qwen / zhipu 各 11 行一样),且每次登记往停用清单压一条注销函数、手动注销后不移除 | 加「这些设置键变了也重建」的选项,或登记表原子替换;注销时从停用清单摘掉 | `extension/extension-api.ts` |
| B8 | `Tool.run` 表达不了「结果不 ok 但不是异常」,MCP 的 isError 只能靠抛,结果文本带「工具执行失败:」前缀 | `ToolResultData` 加 `ok?: false` 或 run 答 `{ text, ok }` | `toolkit/` |
| B9 | `ExtensionProcessApi` 没有「登记外来子进程」的口,MCP SDK 起的 stdio 子进程不在 `process list`、不在残留进程组表里 | 加 `api.process.adopt(pid)` | `process/`、`extension/` |
| B10 | `backend-next/package.json` 没声明 `/client`(从根解析到的) | 加一行并更新两份锁文件 | `packages/backend-next/package.json` |
| B11 | OpenRouter 多轮工具调用时有的上游要 `reasoning_details[]` 原样回传,`reasoningReplay` 发的是 `reasoning_content`,不是它要的 | Chat 协议类加一个读 / 回传结构化推理的钩子 | `provider/provider-openai-chat.ts`、`extensions/openrouter/` |
| B12 | 扩展登记的服务商 id 靠装载顺序防撞:openai-compatible 排最后才抓得到与内置重名 | 清单自述占用的服务商 id、装载前保留;或 api 开 `providers.originOf` | `extension/` |
| B13 | `session.create` 不校验服务商在不在(没有 PROVIDER_NOT_FOUND),聊一句才 UnknownProviderError | 建会话时查登记表,答 PROVIDER_NOT_FOUND | `session/` |
| B14 | 一家服务商登了多个 OAuth 账号时只取第一条可用的,不能挑、不轮换 | 凭证池给 oauth 条目一个「在用」标记,或会话级选凭证;与 apiKey 的多钥轮换一起设计 | `credentials/credentials-oauth-access.ts` |
| B15 | OAuth 两处边角:没有刷新令牌又被 401 时一直用旧令牌到真过期;刷新成功但写回池子失败(已锁定)时轮换出去的新刷新令牌会丢 | 401 且刷新不了就标成要重登;刷新结果先留在内存里、池子解锁后补写 | `credentials/credentials-oauth-access.ts` |
| B16 | Anthropic 与 Gemini 两只协议类的钥匙还只收字符串,接 OAuth 来源要补 | 照 Chat / Responses 的写法收 `string \| ApiKeySource`、每次请求带头 | `provider/provider-anthropic-messages.ts`、`provider/provider-gemini.ts` |
| B17 | chatgpt 登录没勾订阅额度时不保留签发的 client id,下次会再登记一个新应用;撤销遇网络错不退避重试;未知 4xx 刷新错当暂时失败 | 照官方文档:留住登录、标成订阅额度关,用 prompt=consent 重新开启;撤销按退避重试;未知 4xx 刷新错按 dead 处理要先在真号上看错误体 | `extensions/chatgpt/chatgpt-sign-in.ts`、核心登录 |
| B37 | 模型列表现拉(扩展 model-list,10-25)有几家没在真号上验过接口通不通:智谱(`open.bigmodel.cn/api/paas/v4/models` 与编程套餐那一档)、千问 Coding Plan(`coding.dashscope.aliyuncs.com/v1/models`)、Kimi Code(`api.kimi.com/coding/v1/models`)、ChatGPT 订阅的登录令牌能不能读 `api.openai.com/v1/models`;拉不到时退回资料表、状态写原因,不报错 | 真号验收时逐家看 `modelList.status`,通不了的那一家声明「没有列表接口」(listModels 答 null) | `extensions/<那一家>/` |
| B38 | 自定义端点没有钥匙就既不拉列表也发不出请求(本机 Ollama 这类不认钥匙的要随便填一个),壳的对话框把钥匙做成必填并写了这一句 | 端点自述「不要钥匙」时钥匙为空也照常带空头发请求、照常拉列表 | `extensions/openai-compatible/`、`provider/` |
| B19 | 测试直接用的 `jose` 没在 backend-next 显式声明(随 openid-client 与 MCP client 进来,两份锁文件里根上的版本不同) | 与 B10 一起在 `package.json` 加声明并更新两份锁文件 | `packages/backend-next/package.json` |
| B20 | 第三方扩展读得到对话正文:`sessions.get` / `messagesOnBranch`、账本读、阶段数据(`request.before` 的 messages、`part.*`、`toolCall.*` 的 args 与 result、`turnSetup.userMessage`、`settle.lastAssistantText`)都带正文;user 档还有 `process.spawn` / `worker`、任意路径 `files.readText`、花钱的 `models.complete` | 在 `createExtensionApi(tier)` 一处做「去正文投影」(核心记录的 text / content / result / args 换成 `{ redacted, bytes }`),读正文改成清单声明的权限、安装时用户点头;spawn / worker / files 同样走权限。④-b 第三方装载之前定 | `extension/extension-api.ts`、核心阶段原语 |
| B21 | 第三方装载前要补的宿主缺口:`HttpServer.mount` 开始监听后拒绝再挂路由(熔断后 `extensions.enable` 重新激活带路由的扩展会失败,dev 热重载同样);`activateAll` / `load` 一只失败整批失败;第三方清单的 settings 没登记;被停用扩展的依赖者不跟着停;内置扩展的 environment 变换短路恢复后环境缓存不失效 | 每只扩展一个可替换的挂载槽;user / dev 档单只失败只标 inactive;装载时登记 settings;停用沿依赖传播;恢复时 `environment.invalidate()` | `http-server/`、`extension/extension-host.ts`、`backend.ts` |
| B22 | 扩展记录整串进环境:没声明折法的 `ext/<id>/*` 记录原样累积进 `state.ext[<id>]`(契约 `foldRecord` 的 `extFolds` 选项没有任何调用方传),`Session` 又把整个 `state.ext` 当环境输入;于是花费扩展每次请求一条、工具审查每次判一条,都让环境重算、发一次带全量 `ext` 的 `session.environment-changed`(10-19 真号测试里一轮 5 次,载荷随会话变长而变大) | 环境只收扩展声明要进环境的那几格(清单声明 ext 折法或「进环境的键」),其余 ext 记录不进环境输入;花费这类只记账的扩展不进环境 | `session/session-commands.ts`、`packages/contract/session-fold.ts`、扩展清单 |
| B23 | 微信几处边角:-14 现在是停轮询要重登,官方插件当「会话超时」暂停 1 小时后自动重试;二维码 5 分钟过期不自动换新码;机房跳转(`scaned_but_redirect`)只在生产路径走、测不到;配对码验证(`need_verifycode`)不支持;限流计数在内存里、重启清零;发送队列全局串行,一位联系人退避会拖慢别人;`handled.json` 丢了时那一刻没处理完的消息会跳过;群聊、图片 / 语音 / 文件、「正在输入」没做 | 照官方插件改 -14 的处理;按联系人分发送队列;其余按需 | `extensions/wechat/` |
| B24 | `noTools` 会话里仍然挂着 MCP 等扩展的环境块(列着工具名),面上却没有工具,模型可能困惑 | 列工具的环境块在 `noTools` 时不挂(或由核心在 noTools 时丢掉标了「工具相关」的块) | `extensions/mcp/`、`session/session-environment.ts` |
| B25 | 通知与排队的几处缺口:关机时会话一个个关,先关的渠道会话收不到后关的会话推来的通知(核心根本没写进账本);排队的轮只在那个会话下次打开时恢复,后端启动时不扫;通知正文内联进账本、不转 blob;发通知会刷新目标会话的 updatedAt | 关机时通知照样写进目标会话的账本(按需打开账本写一条);启动时按会话索引找有 queuedFor 未起轮的会话恢复;超过 64 KB 的通知正文进 blob | `session/session-commands.ts`、`session/session-sessions.ts`、`session/session-notices.ts` |
| B26 | 微信真号上要先验的:扫码人的 ilink_user_id 是否就是他发消息时的 from_user_id(否则自动进白名单没用);aes_key 写成「十六进制串的 base64」、不带缩略图时手机能否打开图片与文件;真服务器给 upload_full_url 还是只给 upload_param、CDN 地址对不对;固定 client_id 会不会被去重或拒收;sendmessage 除 0 / -2 / -14 外的 ret 一律当永久失败;sendmessage 答 -14 时按会话超时暂停是假设;不压平的 Markdown 在微信里的样子 | 真号验收时逐条看 | `extensions/wechat/` |
| B30 | `sessions-index.json` 每追加一条会话记录就原子重写并刷两次盘(60 次工具调用的一轮里 505 次刷盘有 496 次是它);索引能从会话记录重建,刷盘买不到什么,macOS 上 node 的刷盘又是整机排队的全量刷 | 索引写不刷盘,或攒一下再写 | `session/session-index.ts` |
| B31 | macOS 上 fs.watch 刚建好、或进程里正在加别的 watcher 时,文件改动可能收不到,要等下一次改动才生效(B28 时压力脚本 25 次丢 1 次)。12-04 核心的 `api.files.watch` / `watchDir` 已补(加减监听后约 100ms 重读全部、变了照样回调,`environment.md` §3),扩展经它监听的(agent 文件、AGENTS.md、texts、skills)都已覆盖;剩设置文件自己那只 | 照核心的做法补 | `settings/settings-file.ts` |
| B36 | 笔 11 后端之后仍有几处整本读账:`translate.get`、压缩目录策略的 `priorSummary`、Job fanout 收尾、启动补推通知(`session-relays.ts`)、收件账本打开仍读两遍;`cost.usage` 在派生账缺失时第一次查询会把列出的会话全打开并常驻;首次打开大会话还剩约 300ms 在读与 JSON 解析 | 加一个「不打开会话就读账本尾巴 / 折账检查点」的核心原语,逐处换掉;大会话首开要再降就做折账检查点 | `translate`、`history-compact`、`job`、`session/session-relays.ts`、`extensions/cost/` |
| B29 | bash 伪终端的留账:① macOS 上 `node-pty` 每次只交几个字节,吞吐约 2MB/s(`yes \| head -c 50000000` 34 秒、`seq 1 2000000` 3.5 秒),输出很多的命令明显变慢;② 临时目录根 `<系统临时目录>/onething` 在 Linux 多人共用 `/tmp` 时能被别人抢先建,只有会话那一层是 0700;③ `node-pty` 能在 Linux CI 上加载后,旧后端那几条从没在 Linux 真跑过的伪终端测试会第一次真跑,可能红 | ① 遇到慢命令时;② 上 Linux 前;③ CI 第一次跑时看 | `toolkit/tools/toolkit-tool-bash-terminal.ts`、旧后端终端测试 |


## 二、等对应批次

- **S3-1**:按需加载 `tools_load`(随 MCP,`tool-surface.md` §6 只定了形状);兜底分词器(o200k)与 DeepSeek 精确分词;DeepSeek 思考内容在工具循环里的回传;`api.host.*`(T15 只证了「缺能力不激活」那一半)。
- **S3 其他**:Files API(上传一次复用 `file_id`)与 PDF / Office 转文本;手动压缩命令;`api.files` 目录监听(agent 新加定义文件今天要 `agent.reload`);助手产的图每轮读 blob 转 base64 再被两家丢掉(等有出图的服务商再按角色跳过);>64KB 的思考段与环境块外置文本仍是 `[blob]`;`thread_read` 与 `history_read { thread }` 重叠待合;`session.delete` 命令(「删项目先删线程」等它);文件改过后 mime 不重嗅、体积不重查;Anthropic 的 base64 document 只认 PDF、金样里没有 PDF。
- **S4-a**(桌面拉起新后端时):新后端今天不拒绝同一个 store 上起第二台(老后端靠发现文件让位);两台并存时第二台启动清理会杀第一台正在跑的 shell 进程组、进程组表互相覆盖 —— 要么照老后端让位,要么进程组表按 pid 分文件 `run/process-groups-<pid>.json`;另,进程组号被无关进程复用时重启清理会误杀(概率极低,记着)。
- **S4**:Job 的 SSE 帧按 Job 过滤与 `?after=` 回放(今天全推、不回放);`resume` 中断的 fanout 在新位置开新分支、半截分支留着;重启后首个项目第一次算环境可能缺看板块一轮。
- **S4-e**:老 `goal` / `task` / `scheduler` / `collab` 随旧包一起删。

## 三、接受的现状(记着,不改)

Job 列表比单个状态慢一拍(索引在账本之后更新);解释器 509 行;封板门对小目录(signal 19 行)余量很小,修 bug 碰到先回排期再 `--write-baseline`;定时器起 Job 失败只记 warn 不重试、卡片看不到;重启补处理用的是现在设置里的 workflow;`wait` 节点恰在 `woke` 与 `node-ended` 之间崩溃时输出为空;收件归档游标偏保守(曾等过收件、现在在跑的 Job 也卡住归档);旧格式目录在下次压缩会被当成摘要折成一行、不带 payload 的旧 missed 不参与去重(只影响开发机 store);`currentCronAt` 抄了没用到;2 月 29 的 cron 被报成一年内不会到点(与老代码同);带 HTTP 路由的扩展停用后不能再激活(原有限制);`http-server` 与 `job` 类型层互引;假服务商每会话只认第一条 `!tool` 且带附件的消息里指令不触发;provider 两条测试把 view 金样当 `ModelMessage` 喂编码器;agent 的 unknown 日志不去重;thread 格的工具校验只在激活时做(之后改定义文件删掉 thread 工具不会被拦);auto-title 在「第一轮失败后从第一句开分支重问」时配的是分支第一句与重问的回答;两个用户 agent 文件同 name 后者静默覆盖;`[附件 名字]` 标签在两只扩展各一份;`canRead` 只看常驻面不看单轮。
