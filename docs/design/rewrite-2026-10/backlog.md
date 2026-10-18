# 留账:S1.5 / S2 做完还没做的事

状态:10-18 从各提交信息的「留账」与排期状态行汇总;每条做完就从这里删,新留账往这里加(提交信息里仍写一份)。分三组:**现在修**、**等对应批次**、**接受的现状**。

## 一、现在修(10-18 用户按推荐拍定,一笔派工)

| # | 事 | 修法 | 动哪里 |
| --- | --- | --- | --- |
| A1 | `kill -9` 后工具的子进程成孤儿(bash 的命令自成进程组,后端强杀后没人管) | 进程组表落盘 `run/process-groups.json`,起一组记一条、正常收场删一条;后端启动时读表,还活着的组整组 SIGKILL 再清表 | `process/`、`toolkit/toolkit-process-tool.ts`、`ToolContext` |
| A2 | 定时器起 Job 与写游标之间断电会多起一次 | `api.jobs.start` 加可选 `dedupeKey`,`job/created` 记它,索引存键,同键已有(不论状态)就答那个;timer 用 `timerId@scheduledAt` | `job/`、`contract/job-records.ts`、`extensions/timer/` |
| A3 | 用户把不带 `thread` 集合的定义激活到 `thread` 格,线程调不到 `thread_done` / `thread_blocked`,看板只能人手标完成 | `agent.activate` 对 `thread` 格校验展开后的工具含 `thread_done` 与 `thread_blocked`,否则 `AGENT_THREAD_TOOLS_MISSING` | `extensions/agent/` |
| A4 | `threads-tracker.ts` 的 `placeOf` 里 `.catch(() => null)` 吞掉真错误且不记日志 | 记一行 warn 带错误 | `extensions/threads/` |
| A5 | 线程工具的 `touches` 拿不到当前会话 id,同一批里对同一线程一次写短号、一次写会话 id 不会被串起 | `Tool.touches(args, ctx)` 多拿 `{ workdir, sessionId }`;线程工具把短号解析成会话 id 再答 `session:<id>` | `toolkit/toolkit-tool.ts`、`toolkit-runner.ts`、`FileTool`、线程工具 |
| A6 | `history_search` / `history_read` 会搜到被放弃的分支 | 扩展 api 加 `sessions.messagesOnBranch(sessionId, branchId?)`(核心已有同名纯函数),历史工具与 `thread_read` 只看根分支 | `extension-api.ts`、`extensions/threads/` |

## 二、等对应批次

- **S3-1**:按需加载 `tools.load`(随 MCP,`tool-surface.md` §6 只定了形状);兜底分词器(o200k)与 DeepSeek 精确分词;DeepSeek 思考内容在工具循环里的回传;`api.host.*`(T15 只证了「缺能力不激活」那一半)。
- **S3 其他**:Files API(上传一次复用 `file_id`)与 PDF / Office 转文本;手动压缩命令;`api.files` 目录监听(agent 新加定义文件今天要 `agent.reload`);助手产的图每轮读 blob 转 base64 再被两家丢掉(等有出图的服务商再按角色跳过);>64KB 的思考段与环境块外置文本仍是 `[blob]`;`thread_read` 与 `history_read { thread }` 重叠待合;`session.delete` 命令(「删项目先删线程」等它);文件改过后 mime 不重嗅、体积不重查;Anthropic 的 base64 document 只认 PDF、金样里没有 PDF。
- **S4-a**(桌面拉起新后端时):新后端今天不拒绝同一个 store 上起第二台(老后端靠发现文件让位);两台并存时第二台启动清理会杀第一台正在跑的 shell 进程组、进程组表互相覆盖 —— 要么照老后端让位,要么进程组表按 pid 分文件 `run/process-groups-<pid>.json`;另,进程组号被无关进程复用时重启清理会误杀(概率极低,记着)。
- **S4**:Job 的 SSE 帧按 Job 过滤与 `?after=` 回放(今天全推、不回放);`resume` 中断的 fanout 在新位置开新分支、半截分支留着;重启后首个项目第一次算环境可能缺看板块一轮。
- **S4-e**:老 `goal` / `task` / `scheduler` / `collab` 随旧包一起删。

## 三、接受的现状(记着,不改)

Job 列表比单个状态慢一拍(索引在账本之后更新);解释器 509 行;封板门对小目录(signal 19 行)余量很小,修 bug 碰到先回排期再 `--write-baseline`;定时器起 Job 失败只记 warn 不重试、卡片看不到;重启补处理用的是现在设置里的 workflow;`wait` 节点恰在 `woke` 与 `node-ended` 之间崩溃时输出为空;收件归档游标偏保守(曾等过收件、现在在跑的 Job 也卡住归档);旧格式目录在下次压缩会被当成摘要折成一行、不带 payload 的旧 missed 不参与去重(只影响开发机 store);`currentCronAt` 抄了没用到;2 月 29 的 cron 被报成一年内不会到点(与老代码同);带 HTTP 路由的扩展停用后不能再激活(原有限制);`http-server` 与 `job` 类型层互引;假服务商每会话只认第一条 `!tool` 且带附件的消息里指令不触发;provider 两条测试把 view 金样当 `ModelMessage` 喂编码器;agent 的 unknown 日志不去重;两个用户 agent 文件同 name 后者静默覆盖;`[附件 名字]` 标签在两只扩展各一份;`canRead` 只看常驻面不看单轮。
