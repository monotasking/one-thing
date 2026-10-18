# 留账:S1.5 / S2 做完还没做的事

状态:10-18 从各提交信息的「留账」与排期状态行汇总;每条做完就从这里删,新留账往这里加(提交信息里仍写一份)。分三组:**现在修**、**等对应批次**、**接受的现状**。

## 一、现在修

(10-18 第一组 A1–A7 全部入库:e4d2968f2 进程组表 + touches 带上下文、1309b5fa0 去重键 / thread 格校验 / tracker 吞错 / 只看根分支、A7 三只扩展只看当前分支。)

S3-1 做到一半新进的(下一批修):

| # | 事 | 修法 | 动哪里 |
| --- | --- | --- | --- |
| B1 | http-server 遇到抛出的不是 `Error` 的值答空 500、不记日志(bun 的 scrypt 回调 err 是 undefined 时踩到过) | `onError` 对非 Error 也记一行 error 并答 `{ error: { code: 'INTERNAL', message: String(err) } }` | `http-server/http-server.ts` |
| B2 | 凭证池锁定成 `key-missing`(store 拷到别的机器、钥匙串条目被删)后没有换钥匙的路,只能手删 `credentials.json` | 导入口令包时允许 `rekey: true`:用新主密钥重封,老后端叫 `allowRekey` | `credentials/` |
| B3 | 凭证池不监听 `credentials.json` 被外面改(settings 是监听的) | 照 settings-file 的做法监听并重读 | `credentials/` |
| B4 | deepseek / claude 「读池子、回落环境变量、变了重建实例」各 12 行一样 | 第三家服务商扩展来时提成 `provider/` 的通用件(或 `api.providers.registerWithCredentials`) | `extensions/*`、`extension-api.ts` |


## 二、等对应批次

- **S3-1**:按需加载 `tools.load`(随 MCP,`tool-surface.md` §6 只定了形状);兜底分词器(o200k)与 DeepSeek 精确分词;DeepSeek 思考内容在工具循环里的回传;`api.host.*`(T15 只证了「缺能力不激活」那一半)。
- **S3 其他**:Files API(上传一次复用 `file_id`)与 PDF / Office 转文本;手动压缩命令;`api.files` 目录监听(agent 新加定义文件今天要 `agent.reload`);助手产的图每轮读 blob 转 base64 再被两家丢掉(等有出图的服务商再按角色跳过);>64KB 的思考段与环境块外置文本仍是 `[blob]`;`thread_read` 与 `history_read { thread }` 重叠待合;`session.delete` 命令(「删项目先删线程」等它);文件改过后 mime 不重嗅、体积不重查;Anthropic 的 base64 document 只认 PDF、金样里没有 PDF。
- **S4-a**(桌面拉起新后端时):新后端今天不拒绝同一个 store 上起第二台(老后端靠发现文件让位);两台并存时第二台启动清理会杀第一台正在跑的 shell 进程组、进程组表互相覆盖 —— 要么照老后端让位,要么进程组表按 pid 分文件 `run/process-groups-<pid>.json`;另,进程组号被无关进程复用时重启清理会误杀(概率极低,记着)。
- **S4**:Job 的 SSE 帧按 Job 过滤与 `?after=` 回放(今天全推、不回放);`resume` 中断的 fanout 在新位置开新分支、半截分支留着;重启后首个项目第一次算环境可能缺看板块一轮。
- **S4-e**:老 `goal` / `task` / `scheduler` / `collab` 随旧包一起删。

## 三、接受的现状(记着,不改)

Job 列表比单个状态慢一拍(索引在账本之后更新);解释器 509 行;封板门对小目录(signal 19 行)余量很小,修 bug 碰到先回排期再 `--write-baseline`;定时器起 Job 失败只记 warn 不重试、卡片看不到;重启补处理用的是现在设置里的 workflow;`wait` 节点恰在 `woke` 与 `node-ended` 之间崩溃时输出为空;收件归档游标偏保守(曾等过收件、现在在跑的 Job 也卡住归档);旧格式目录在下次压缩会被当成摘要折成一行、不带 payload 的旧 missed 不参与去重(只影响开发机 store);`currentCronAt` 抄了没用到;2 月 29 的 cron 被报成一年内不会到点(与老代码同);带 HTTP 路由的扩展停用后不能再激活(原有限制);`http-server` 与 `job` 类型层互引;假服务商每会话只认第一条 `!tool` 且带附件的消息里指令不触发;provider 两条测试把 view 金样当 `ModelMessage` 喂编码器;agent 的 unknown 日志不去重;thread 格的工具校验只在激活时做(之后改定义文件删掉 thread 工具不会被拦);auto-title 在「第一轮失败后从第一句开分支重问」时配的是分支第一句与重问的回答;两个用户 agent 文件同 name 后者静默覆盖;`[附件 名字]` 标签在两只扩展各一份;`canRead` 只看常驻面不看单轮。
