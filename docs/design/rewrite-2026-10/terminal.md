# 终端:用户自己用的终端(10-23)

状态:用户 10-23 拍定范围(交接 U47 A-4),**已落地,未提交**。终端是一只新扩展 `terminal`(`packages/backend-next/extensions/terminal/`),带一份契约 `terminal`;核心只长了一个伪终端原语(§6)。界面接它在 S4-d。

**判据**:这是人自己用的终端,不是 AI 的工具 —— 跑用户自己的登录 shell 和环境,不出权限卡,不按空间分,不跟会话走;关掉或后端退出才结束,窗口关了不结束;后端退出时把它起的进程收干净。

## 1. 契约 `terminal`(`packages/contract/terminal.ts`)

CLI 由契约生成:`onething-next terminal open cwd=/abs/dir`、`onething-next terminal write --input '{"terminalId":"…","data":"ls\r"}'`、`onething-next terminal replay terminalId=… afterSeq=12`。

| | 入参 | 答 |
| --- | --- | --- |
| 命令 `open` | `cwd?`(绝对路径,缺省用户的家目录)、`cols?`、`rows?`(缺省 80 × 24,最大 1000) | 这个终端的一行 |
| 命令 `write` | `terminalId`、`data`(键盘输入原样,回车是 `\r`,Ctrl-C 是 `\u0003`) | `{ ok: true }` |
| 命令 `resize` | `terminalId`、`cols`、`rows` | 改后的一行 |
| 命令 `close` | `terminalId` | 最后那一行(`status: exited`) |
| 查询 `list` | 无 | `items`:开着的终端(含 shell 已经退出、还没 close 的),按开的先后 |
| 查询 `replay` | `terminalId`、`afterSeq?`(缺省 0) | `chunks [{ seq, text }]`、`lastSeq`、`dropped { fromSeq, toSeq } \| null` |

一行 = `{ terminalId, shell, cwd, pid, cols, rows, startedAt, status: running | exited, exitCode, signal }`。`terminalId` 是 UUID(后端重启后旧界面手里的 id 不会撞上新开的终端)。被信号杀掉时 `exitCode` 是 `null`、`signal` 是信号名。

信号:`terminal.output { terminalId, seq, text }`(recover `replay`)、`terminal.opened`(整行)、`terminal.exited { terminalId, exitCode, signal }`、`terminal.closed { terminalId }`(这三个 recover `list`)。

错误码:`TERMINAL_NOT_FOUND`(关掉了或后端重启过)、`TERMINAL_EXITED`(shell 已经退出,不能再写、改尺寸;还能 `replay`,不要了 `close`)、`CWD_NOT_FOUND`(`cwd` 不是一个存在的目录的绝对路径;相对路径、不存在、是文件都算)。

**工作目录由开的人给,不给会话 id**:终端不属于任何会话(会话删了、换了工作目录,终端照旧;chat 会话没有工作目录,也一样能开终端),界面手里本来就有会话的工作目录,开的时候传进来。给会话 id 由后端去查,等于把终端的寿命和会话绑在一起,还要回答「线程用项目的目录」「会话删了终端怎么办」这类本不该有的问题。

## 2. 跑什么:登录 shell 与环境

- **程序**:后端环境里的 `SHELL`;没设或是空串时 macOS 用 `/bin/zsh`、别处 `/bin/bash`(和旧终端一样)。参数只有一个 `-l`,伪终端里它同时是交互 shell,所以 `.zprofile` / `.zshrc`(或 `.bash_profile`)都会读,**PATH 由用户自己的登录配置定**(macOS 上 `/etc/zprofile` 的 `path_helper` 再加用户自己加的)。桌面从访达拉起时后端环境里的 PATH 很短,登录 shell 自己会补齐,不用后端去猜。
- **环境**:后端进程的环境,去掉拉起后端时为后端自己加的两类变量 —— `ELECTRON_RUN_AS_NODE`(桌面用 Electron 二进制跑后端时加的;留着的话在终端里起任何 Electron 应用,比如 VS Code 的 `code`,都会被当成纯 node 跑)与 `ONETHING_NEXT_*`(store 路径、钥匙串档位这些后端配置);再把 `TERM` 设成 `xterm-256color`、`COLORTERM` 设成 `truecolor`(界面用 xterm 渲染)。用户自己设的 `PAGER`、`LANG` 这些原样留着。
- **不带 bash 工具的变量**:bash 工具给模型设的 `PAGER=cat`、`GIT_PAGER=cat`(免得 `git log` 卡在翻页器里)只加在 bash 工具起的那条命令上,不在后端进程的环境里,终端也就没有 —— 人在终端里敲 `git log` 照常进 `less`。两边用的是同一个伪终端原语(§6),环境各自拼好了整份交进去,原语不往里加任何东西。
- 尺寸缺省 80 × 24(旧终端的缺省),界面开的时候按窗口传。

## 3. 输出:信号、序号、回放

- 伪终端的原始输出(带颜色与光标控制,原样)经核心的 `SignalBatch` 约 16ms 合一批,发 `terminal.output`,每个终端的 `seq` 从 1 数、连续;和 bash 的 `tool.output` 同一个合批件(转到后台的调用也照旧发 `tool.output`,第 6 期起没有单独的 `background.output`)。不落账。
- 同一批同时记进这个终端的**回放环**:最近约 1M 个字符(按 UTF-16 计,`TERMINAL_REPLAY_MAX_CHARS`,旧终端同一个数),超了整批丢最旧的;最新一批总留着(一批是 16ms 的输出,哪怕它自己超了上限)。
- `replay(afterSeq)` 先把攒着没发的那一批发出去,再答 `afterSeq` 之后还留着的各批与此刻的 `lastSeq`;要的那一段里有丢掉的,`dropped` 答丢的是第几批到第几批(`fromSeq` = `afterSeq + 1`,`toSeq` = 最后丢掉的那一批),界面据此在屏上标一行「更早的输出已丢」再画留下的。
- **界面接法**(断线重连、新开一扇窗口都一样):先订 `/api/stream`,再 `replay`(新窗口给 0,重连给自己看到的最后一个 `seq`),画完 `chunks` 之后只认 `seq` 大于 `lastSeq` 的 `terminal.output`。先订流后回放,两边之间的那几批两头都有,按 `seq` 去重。
- `terminal.exited` 之前先把攒着的输出发完,所以退出事件不会跑到最后一批输出前面。
- **流控先不做**(U47):界面跟不上时输出照发,回放环兜底;旧终端的「按代确认 + 高水位暂停」等真遇到再加。

## 4. 生命周期:什么时候结束、怎么收干净

- **只有两种结束**:`close`,或后端退出。界面断开、窗口关掉、事件流断了都不结束(扩展里没有任何东西看连接);下次连上 `list` + `replay` 接着用。shell 自己 `exit` 了,这一行留在列表里(`status: exited`,输出还能 `replay`),直到 `close`。后端重启后列表从空开始。
- **`close`**:shell 还在跑,先给它的**进程组**发 `SIGHUP`(关终端的惯例信号);交互 shell 开着作业控制,`&` 出去的作业各在自己的进程组里,光杀 shell 那一组杀不到它们,靠的是 shell 收到 `SIGHUP` 时把它转给自己的每个作业(bash、zsh、macOS 的 `/bin/sh` 都这样,10-23 试过)。宽限 3 秒(核心 `Processes` 的 `killGraceMs`)还没退,整组 `SIGKILL`。等它真退出、攒着的输出发完,发 `terminal.exited`,再从列表拿掉、发 `terminal.closed`。
- **后端退出**:扩展停用时对每个终端走同一个 `close`(宿主按主人 `ext:terminal` 也会再收一遍),在后端 8 秒的收尾期限之内。
- **后端崩了**(`kill -9`):shell 的进程组号开的时候就记进了核心的进程组表 `run/process-groups.json`,下一台后端启动时整组收掉;同时操作系统关掉伪终端的主端,shell 收到挂断照样会转给作业。
- shell 自己退出时,它那一组里剩下的(没有作业控制时 `&` 出去的那些)整组 `SIGKILL`,和 bash 工具「命令结束后组里剩下的整组杀掉」同一条规矩;作业控制下的作业已经由 shell 自己处理。
- **管不到的**:`nohup` / `setsid` / 守护进程化出去的,和关掉任何终端窗口一样留着(§8 第 2 条)。

## 5. 和会话、空间、权限的关系

- **不按空间分**:工作目录本来就不受空间影响(U49 / U51),终端没有 `spaceId`,`list` 列出全部;CLI 的 `--space` 对它不起作用。
- **不跟会话走**:见 §1。
- **不出权限卡**:这是人在自己的机器上敲命令,和在系统终端里一样;权限表(`permission.md`)只防 AI 自己犯错,AI 的命令只走 bash 工具。终端的契约路由和别的契约一样要 Bearer token。

## 6. 核心改了什么:伪终端原语

`process/process-pty.ts`(核心不点名「终端」):

- `openPty(程序, 参数, { cwd, env, cols, rows })`:用 `node-pty` 开一个伪终端,**`env` 是整份环境,由调用方自己拼**,原语不往里加东西;交回 `pid`、`onData`(输出回调,返回退订函数)、`write`、`resize` 与 `exited`(退出码与信号名)。`node-pty` 第一次用到时才加载(原来 bash 工具里的那只持有器搬到这里)。程序是会话首进程,进程组号 = 它的 pid。
- `Processes.pty(主人, …)`:在它上面加记账 —— `list` 里一行 `kind: 'pty'`、进程组记进进程组表、`close()` = `SIGHUP` 整组 → 宽限 → `SIGKILL` 整组 → 等退出;首进程退出时组里剩下的整组 `SIGKILL`、从进程组表删掉;按主人收尾与 `dispose` 走同一个 `close`。扩展经 `api.process.pty` 用,停用时宿主整只收干净。
- bash 工具改用 `openPty`(它的环境照旧是后端环境加 `TERM` / `PAGER` / `GIT_PAGER`,生命周期照旧由工具自己管:超时与中止立刻整组 `SIGKILL`),`node-pty` 只有这一条路。
- `SignalBatch` 的第一个参数从「信号总线」放宽成「有 `emit(名字, 载荷)` 的东西」,扩展入口转交它:终端包一层,同一批先记进回放环再经 `api.signals.emit` 发。

核心体量(`core-size`,非空行):`process` 290 → 355、`toolkit` 1462 → 1451(懒加载搬走)、`signal` 46 → 50、`extension` 1793 → 1802(`api.process.pty` 与入口转交)、核心契约 2074 → 2075(名册一行),总数 13753 → 13821;`extension` 的入口多转交一只 class `SignalBatch`。`process` 超了单项 1.2 倍,其余门全绿之后重写了基线。

还有哪两个今天不存在的功能会用这个原语:ACP 的 `terminal/create`(外部 agent 要一个能看能接管的终端)、让用户往 bash 工具正在跑的命令里打字回答提示(`bash.md` §2 说的「以后」)。

## 7. 保证(写成测试)

- `extensions/terminal/__tests__/terminal-extension.test.ts`(真进程,串行组):开 → 写 → 带序号的 `terminal.output` 经事件流到界面 → `replay` 与信号逐批相等、按 `afterSeq` 补齐 → 改尺寸后 `stty size` 看得到 → `exit 3` 发 `terminal.exited { exitCode: 3 }` 且紧跟在最后一批输出之后 → 退出后写与改尺寸答 `TERMINAL_EXITED` → `close` 发 `terminal.closed`、列表空;登录 shell 读了 `~/.bash_profile`(PATH 由它定)、用户自己的 `PAGER` 照旧、没有 `ELECTRON_RUN_AS_NODE` 与 `ONETHING_NEXT_*`、没有 `PAGER=cat` / `GIT_PAGER=cat`,同一个后端里 bash 工具照旧是 `cat`;`close` 时作业控制下另一个进程组里的 `sleep 300 &` 也没了、进程组表登记过又删掉;事件流断开终端还在、重连后从断开前的 `seq` 补齐;后端收尾时两个终端连同作业整组收干净;输出 1.3M 个字符后 `replay` 答 `dropped`、留下的连续且不超上限;`cwd` 三种不合法、缺省家目录与 80 × 24、尺寸越界、没有的终端。
- `extensions/terminal/__tests__/terminal-replay.test.ts`、`terminal-shell.test.ts`(纯函数):回放环的序号与丢弃区间、最新一批总留着;登录 shell 的程序与参数、环境里去掉的与加上的。
- `process/__tests__/process-pty.test.ts`(真进程,串行组):`openPty` 在伪终端里、尺寸与环境是给的那份(不混进后端自己的)、`write` / `resize` / 退出码与信号名;`Processes.pty` 记账、首进程退出后组里剩下的(连不理 `SIGHUP` 的)整组杀掉、`close` 的 `SIGHUP` 让交互 shell 收掉另一个进程组里的作业、不理 `SIGHUP` 的宽限后 `SIGKILL`、按主人收尾。
- 关键规则删掉看测试变红(10-23 逐条试过):把 `SIGHUP` 换成 `SIGKILL`、去掉首进程退出后的整组 `SIGKILL`、环境里加上 bash 的 `PAGER` / `GIT_PAGER`、不去掉拉起后端的变量、去掉 `-l`、退出前不先发完攒着的输出、`close` 不杀进程 —— 各至少一条红。
- 冒烟 `next:smoke` ⑤:CLI `terminal open` → `write` → `replay` 读回 → `afterSeq` 补齐 → `close` → `list` 空 → 再写答 `TERMINAL_NOT_FOUND`(冒烟钉 `SHELL=/bin/sh`)。
- 真进程门 `gate:backend-next-process` ⑨:打包出来的 `backend-next.cjs` 在 Electron(`ELECTRON_RUN_AS_NODE=1`)与系统 Node 下各开一个终端、写一行、`replay` 读回输出与终端设备名、`close` 后进程没了。

测试里的 shell 一律钉成可控的:单测与扩展测试用 `/bin/bash` 加临时 `HOME`(登录配置是测试自己写的 `.bash_profile`),冒烟与门用 `/bin/sh`。

## 8. 我定的、要用户拍的

1. **开终端给目录,不给会话 id**(§1)。**推荐保持**。
2. **收干净的范围是「shell 的进程组 + shell 转发 `SIGHUP` 收掉的作业」**,`nohup` / `setsid` 出去的不管 —— 和关掉任何终端窗口、和旧终端一样。要「后端退出时这个终端起过的一切都死」,可以在宽限之后再按会话号(`pgrep -s <shell pid>`,macOS 与 Linux 都有)把同一会话里剩下的全杀掉,约 15 行,代价是用户有意 `nohup` 出去的也会被杀。**推荐保持现状**。
3. **环境里去掉 `ELECTRON_RUN_AS_NODE` 与 `ONETHING_NEXT_*`**(旧终端一个都没去,`ELECTRON_RUN_AS_NODE` 会让终端里起的 Electron 应用跑不起来)。**推荐保持**。顺带发现:bash 工具起的命令今天也带着 `ELECTRON_RUN_AS_NODE=1`(桌面拉起后端时),这一笔没动它。
4. **shell 自己 `exit` 之后这一行留着**,直到 `close`(旧终端也是):界面可以显示「进程已退出」并留着最后的输出。**推荐保持**。
5. **退出后写、改尺寸答 `TERMINAL_EXITED`**(旧终端是悄悄不做)。界面可以直接忽略这个错。**推荐保持**。
6. **回放环 1M 个字符、按整批丢**(旧终端同一个数,旧的还会把单批超大的截成尾巴;这里一批是 16ms 的输出,整批留着)。**推荐保持**。
7. **`close` 的宽限是核心 `Processes` 的 3 秒**(旧终端 1 秒);shell 收到 `SIGHUP` 通常立刻退,只有不理 `SIGHUP` 的才等满。**推荐保持**。
8. **个数不设上限**,开多少都行。**推荐保持**,真被滥用再加。
