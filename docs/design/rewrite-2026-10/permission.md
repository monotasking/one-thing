# 权限与沙箱:一个 YOLO 开关、一张表、命令进操作系统沙箱(10-20)

状态:10-20 用户拍定(交接 U40 / U41),分笔见 §9;笔 1、笔 2、笔 3 已落地(实现与本文的出入就地写在各节,标「笔 1」「笔 2」「笔 3」);skills 一节随 S3-3。起因:用户先要按 IM 的不同用户分权限(成员只能碰授权目录、管理员全部),讨论中收窄成**只有用户自己一个人用,微信那头也是他**;于是权限只防一件事 —— **AI 自己犯错**,包括它被网页、文件、skill 正文里的内容带偏。

**判据**:规则一句话说得清(「表内不问,表外问一次」);同一张表管文件工具与 bash,模型绕不过(read 收紧了它就改用 `cat`);判断按真实路径,不按字面;沙箱没有就退回「每条都问」,不假装有。

## 0. 今天的实现

- 工作目录是会话上的一个绝对路径,建会话时定,`session/workdir-changed` 可改;chat 会话没有。
- 文件工具(`read` / `write` / `send_file`)的 `path`:相对的从工作目录算,绝对的只要落在工作目录里也收,出了工作目录就拒;这道检查只比字符串(`insideWorkdir`),经符号链接能穿出去;没有工作目录的会话整只拒。
- `bash`:每次一个新的 `bash -c`,起点是工作目录,上一次的 `cd` 不留;不查路径,靠每条都问人。
- 权限桌(`permission/permission-desk.ts`):效果 `fs_read`、`session_write` 免问,其余(`fs_write`、`shell_exec`、`mcp_call`、`mcp_consent`)每次问。
- 调度与落账用的 `touches` 已经是真实路径(`canonicalPath`:解析符号链接,还不存在的文件按最近存在的父目录解析)。

## 1. YOLO 开关

| | 关(普通) | 开(YOLO) |
| --- | --- | --- |
| 表内(§2)的读写、命令 | 不问 | 不问 |
| 表外:写工作目录以外、读敏感区、命令要出沙箱 | 问一次 | 不问,直接做 |
| `bash` | 在沙箱里跑(§4) | 不进沙箱 |
| MCP 工具 | 按服务器的设置:问 / 自动(§5) | 不问 |
| MCP 服务器主动问人 | 问 | 自动答应 |

两种模式下都不变:中止键照样停;每条工具调用照样落账。

- **挂在会话上**:会话多一格 `yolo: boolean`。新会话取设置 `permissions.defaultYolo`(缺省 `false`)。切换记一条 `session/yolo-changed { yolo }`,只影响之后的调用;正在等的卡照旧等人答。设置开着时,建会话后紧接着记一条 `{ yolo: true }`;关着不记,没有这条记录就是关。YOLO 放行本该问的调用时记一条 `permission/waived { by: "yolo" }`,不记 asked + answered 一对(那会往微信推授权提示、让线程看板闪「等授权」);表内的调用照旧不落账(笔 1)。
- **线程跟项目**:线程没有自己的开关,永远读项目的;项目一切换,线程的下一个调用就跟着变。
- **只在桌面 / CLI 切**:契约命令 `session.setYolo`;微信里不加切换命令。渠道会话没有本机工具,开关对它没意义;微信转进项目的活按那个项目会话自己的开关跑。
- **环境块写一行**:当前是普通还是 YOLO、本机有没有沙箱,模型据此知道要不要用 `bash` 的出沙箱参数。核心只给 `SessionEnvironment.yolo` 这个事实,`permissions` 那一行由 workspace 扩展写在 `workdir` 下面,所以没有工作目录的会话(含渠道会话)没有这一行(笔 1)。

## 2. 一张表

| | 范围 |
| --- | --- |
| 能读 | 除敏感区以外的全部 |
| 能写 | 工作目录;本会话临时目录;工具缓存;工作目录是 git worktree 时它的共同 git 目录 |

- **敏感区**(内置一张,按平台各一份,先不开放设置):`~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.azure`、`~/.config/gcloud`、`~/.kube`、`~/.docker/config.json`、`~/.netrc`、`~/.git-credentials`、onething 的 store(按实际 store 路径)与 `~/.onething*`、`~/Library/Keychains`、浏览器资料目录(Chrome / Edge / Arc / Firefox 的 Application Support 目录、Safari 的 `~/Library/Safari` 与 `~/Library/Containers/com.apple.Safari`、`~/Library/Cookies`)、`~/Library/Messages`、`~/Library/Mail`;Linux 换成对应的 `~/.config/google-chrome`、`~/.config/chromium`、`~/.mozilla`、钥匙串 `~/.local/share/keyrings` 等。敏感区压过可写:工作目录就是家目录时,`~/.ssh` 照样读写都问(笔 1)。`~/.npmrc` **不进**:npm 读不到配置会报错退出,里面可能有 token,这是接受的取舍。
- **本会话临时目录**:`<系统临时目录>/onething-sandbox/<会话 id>`,命令的 `TMPDIR` 指过去。不放开整个 `/tmp`。
- **工具缓存**:`~/.npm`、`~/.bun/install/cache`、`~/.cache`、`~/Library/Caches`、`~/.cargo/registry`、`~/go/pkg/mod`。不放开的话装依赖会失败。
- **git worktree**:工作目录里的 `.git` 是文件时,它指向主仓库的 `.git/worktrees/<名字>`,提交还要写主仓库的 `.git/objects`;算表时读这个文件找到共同 git 目录,加进可写。
- **可写区域里的例外**(笔 2):工作目录的 `.git` 是目录时,它下面的 `hooks`、`config`、`config.worktree`,以及 worktree 的 git 目录与共同 git 目录下的同名项,写要问(文件工具出卡,沙箱里被拦),读不受影响。起因:被带偏的模型往 `.git/hooks/pre-commit` 写一段,用户下次提交时它在沙箱外跑;`config` 与 `config.worktree` 能设 `core.hooksPath` 把钩子指到别处。srt 自带的这层保护按后端进程的当前目录定位,护不到会话的工作目录,所以由表来管。只护工作目录这一个仓库,嵌在里面的别的仓库不管。
- **判法**:一律按真实路径。解析符号链接;还不存在的文件按最近存在的父目录解析;macOS 的文件系统大小写不敏感,用 `fs.realpath.native` 取磁盘上的真写法再比。
- **住哪**:核心 `permission/` 里一只纯函数文件,输入工作目录、会话 id、store 路径、平台与家目录,输出这张表;另一只按表判「这个真实路径能不能读 / 写」。零 IO 的部分单独测。

## 3. 文件工具

- **路径写法**:相对的从工作目录算;绝对的原样收,不再要求落在工作目录里;没有工作目录的会话只收绝对路径(相对路径答「这个会话没有工作目录,请写绝对路径」)。
- **每次调用自己答在不在表内**:`read` 查读规则,`write` 查写规则;表内不问,表外按 §1。工具基类多一个方法答这件事,权限桌不再只看效果名。
- **`send_file` 不变**:只交工作目录里的文件。它是往外发,和读写不是一回事。
- **说明文字**:从「相对工作目录,出不了工作目录」改成「相对工作目录,或写绝对路径」。
- **落账**照旧记真实路径,所以 `a`、`./a`、`/完整路径/a`、符号链接认成同一个文件。

## 4. bash 与沙箱

用 `@anthropic-ai/sandbox-runtime`(下称 srt,钉 0.0.81;研究预览,API 会变,升版本要重跑 §7 的真机门)。它只是一套访问规则,命令读写的是真实文件,没有副本。macOS 用系统自带的 Seatbelt,Linux 用 bubblewrap(机器上要有 `bwrap` / `socat` / `rg`),Windows 先不接。

- **普通模式**:每条命令先经 `SandboxManager.wrapWithSandbox` 包一层再起,第三个参数按这个会话的表给:`allowWrite` = 表的可写目录,`denyRead` = 敏感区。不问。
- **包不包按放行的来由定,不按此刻沙箱在不在**(笔 2):只有「按表自动放行」且 YOLO 关着的命令才包;人放行、扩展替人答、YOLO 放行的不包。按表放行的命令开跑时沙箱已经停了,就不跑,答「命令沙箱停用了,这条命令没有跑;再调一次会先问用户」—— 不会因为沙箱半路坏了而变成不问也不包。
- **出沙箱**:`bash` 多两个参数 `outsideSandbox: boolean` 与 `reason: string`。带了 `outsideSandbox: true` 就不包、出卡问人,卡上写 `reason`。YOLO 下这个参数没用,一律不包、不问。
- **网络放开**:`SandboxManager.initialize` 的第二个参数(srt 遇到名单没写的域名时问它)一律答允许;`network.allowLocalBinding: true`,本机起的开发服务器连得上。**Unix 套接字不放**:`docker.sock` 等于整台机器,ssh-agent 等于你的 SSH 钥匙;用到它们的命令(docker、git 走 SSH 推送)要出沙箱。
- **被拦下**:用工具调用 id 当 `commandId` 包,跑完用 `getViolationsForCommand` 取这条命令的违规记录,原样附在结果末尾(「[沙箱拦下:写 /x]」),并写一句可以带 `outsideSandbox` 重来。被拦的命令自己的报错常常只是「找不到文件」,所以原因由程序给,不让模型猜。
- **沙箱不可用**(Windows;Linux 缺依赖;初始化失败):普通模式下每条 `bash` 都问(今天的行为),环境块写一句「本机没有沙箱,每条命令都会问」,日志记一次 warn。
- **进程组、超时、中止照旧**:包出来的仍是一条交给 `bash -c` 的命令,我们起的 bash 仍是进程组组长。
- **已知**:在 onething 自己的仓库里干活时,srt 装在工作目录的 `node_modules` 里,工作目录可写,命令能改它。`checkDependencies()` 只看全局配置、看不到我们每条命令单给的可写目录,这条警告它给不出来,所以由我们每次包命令时自己判断、每个可写根记一次 warn(笔 2)。打包的后端把它编进包里,不受影响。
- **srt 的实际行为**(笔 2,对过 0.0.81 的 `.d.ts`):违规记录在 `getSandboxViolationStore()` 上,不在 `SandboxManager` 上;`initialize` 第三个参数 `enableLogMonitor` 要开,否则 macOS 上收不到违规记录,命令失败时等 100ms 再读(后台 `log stream` 有延迟);srt 会在命令前强设 `TMPDIR=/tmp/claude`,所以会话临时目录用命令里的 `export TMPDIR=…` 指过去;srt 总是放开 `/tmp/claude`、`~/.npm/_logs`、`~/.claude/debug` 可写且关不掉,「不放开整个 /tmp」严格说还留着 `/tmp/claude` 这一个共享目录;srt 的写规则是「可写名单 + 禁写名单」,所以敏感区同时进 `denyRead` 与 `denyWrite`(否则工作目录是家目录时 `~/.ssh` 能被写);macOS 每个进程都会报一条 `sysctl-read kern.iossupportversion`,已滤掉;`commandId` 用 `runId:工具调用 id`(违规记录全局存,单用工具调用 id 会跨轮串)。
- **Linux 没验证**:真机门只在这台 macOS 上跑过;bubblewrap 的独立网络空间里「连本机端口」很可能不通,对不存在的禁写路径 srt 会在命令期间临时建只读占位(所以工作目录不是 git 仓库时不列它的 `.git`)。

## 5. MCP

- 设置 `mcp.servers[i].approval: 'ask' | 'auto'`,缺省 `ask`。`auto` 的服务器在普通模式下调用不问。
- 授权卡上多一个「这台以后自动」:`always` 是人能给的第三种回答,只在请求声明了它时可选;答 `always` = 放行这一次,并由 MCP 扩展把这台的 `approval` 写成 `auto`。微信里照旧只回 1/2(放行一次 / 拒绝)。
- 实现(笔 3):核心通用、不点名 MCP —— 工具可对一次调用给出 `alwaysOption { label, remember() }`,执行处把 `label` 写进请求的 `alwaysLabel`,待答卡片查询带它,界面不为 null 时画第三个按钮;卡上没有这一项却答 `always` 整条拒(`ALWAYS_NOT_OFFERED`);先 `remember()` 再跑这一次,记不住记 warn、照跑。账本里决定仍只有 allow / deny,`permission/answered` 另加可选的 `always: true`,只认 allow / deny 的老读者不受影响。`approval` 每次调用现读;只改 `approval` 不算改连接配置,不重连;几台同时答 `always` 排队写设置。工具跑到一半自己问人的卡(含 elicitation)永远没有这一项。界面上还看不到哪台是自动,今天只能改设置。
- 服务器主动问人(`elicitation/create`,效果 `mcp_consent`):不管 `approval`,普通模式照旧问,YOLO 自动答应。
- 先按服务器,不按单个工具;一台服务器里有危险工具时(比如 GitHub 的删仓库)再加「这台自动,但某工具还是问」,结构不用改。
- MCP 服务器是独立进程,**不在沙箱里**:设成自动 = 完全信任这台服务器能做的一切。

## 6. skills(随 S3-3 落地,这里只定设计)

- **不做 `skill` 工具**(推翻 `environment.md` §3 原设计):清单每行写名字、一句说明、skill 目录的绝对路径,清单头写「skill 里的相对路径都相对它自己的目录」;模型用 `read` 读正文、用 `bash` 跑脚本。当初做工具的两个理由在新表下都没了:全局 skill 目录现在 `read` 读得到;`read` 落账带真实路径,用了哪个 skill 查得到。
- **首次信任**:每个 skill 按「目录 + 内容指纹」(目录里全部文件的哈希)记一条信任。没信任过的 skill 目录在表里算禁读区:`read` 碰到出「第一次用 skill」卡,在正文进模型之前;`bash` 碰到被沙箱拦,结果里写「先用 read 读它的 SKILL.md」。卡上给名字、位置、全局还是项目、文件清单(标出脚本),加一段 AI 审读摘要(另起一次不带工具的模型调用,只供参考,因为恶意 skill 也能写话骗审读的 AI);选项「信任 / 拒绝」,桌面能点开目录看原文,微信回 1/2。
- 信任只管能不能用,能做什么仍由表管:信任过的 skill 的脚本在普通模式下照样在沙箱里跑。
- 内容一改指纹就变,回到没信任,下次用再出卡,卡上写改了哪些文件。YOLO 下没信任过的 skill 不进清单。
- 表要给扩展留口子:禁读区能加扩展登记的目录。S3-3 那笔再开。

## 7. 保证(写成测试)

1. 普通模式:工作目录里 `write` 不问,工作目录外问。
2. 指向工作目录外的符号链接,按真实路径算表外,问。
3. 敏感区 `read` 问;YOLO 下不问。
4. YOLO 下任何工具都不问,`bash` 不包。
5. 新会话的开关 = 设置里的缺省;切换落账、折得出、只影响之后的调用。
6. 线程读项目的开关,项目切换后线程的下一个调用跟着变。
7. 没有工作目录的会话:绝对路径能读,相对路径答具名的话。
8. 普通模式 `bash` 包进沙箱、不问;带 `outsideSandbox` 不包、问。
9. 沙箱不可用时普通模式 `bash` 每条都问。
10. 被拦命令的结果末尾带违规记录。
11. `auto` 的 MCP 服务器不问;`mcp_consent` 照问;答 `always` 后设置变成 `auto`。
12. **真机门 `next:sandbox`**(macOS 必跑,Linux 有依赖时跑):真 srt 证明 —— 表外写被拒、敏感区读被拒(门里的敏感区指临时目录,**绝不碰真 `~/.ssh`**)、表内读写成功、`allowLocalBinding` 下能连本机端口、违规记录对得上工具调用 id。不连外网。

## 8. 失败语义

| 情况 | 结果 | 影响别人 |
| --- | --- | --- |
| 表内 | 直接跑 | 否 |
| 表外,人放行 | 跑 | 否 |
| 表外,人拒绝或超时 | 结果不 ok,「用户没有放行」 | 否 |
| 沙箱拦下 | 命令照常结束,结果末尾带违规记录 | 否 |
| 沙箱不可用 | 普通模式每条 `bash` 问 | 否 |
| srt 初始化之后崩了 | 当作不可用,记 warn | 否 |

## 9. 落地分笔

核心改动(权限桌、文件工具、`bash` 都在核心),用户已拍(U40 / U41),每笔重写核心封板基线。

- **笔 1 开关与表**:契约(会话一格 `yolo`、记录 `session/yolo-changed`、命令 `session.setYolo`、设置节 `permissions.defaultYolo`)与 CLI 一条;线程读项目的开关;核心 `permission/` 的表与判法;工具基类答「在不在表内」,权限桌按开关与它决定问不问;文件工具的路径写法与说明;环境块一行。这一笔里普通模式的 `bash` 仍然每条都问(沙箱在笔 2)。§7 的 1–7。
- **笔 2 bash 进沙箱**:依赖 srt 0.0.81(两份锁文件);沙箱的包装与可用性探测;`outsideSandbox` / `reason`;违规记录进结果;不可用时退回每条问;真机门 `next:sandbox` 与 `gates.md` 一节。§7 的 8–10、12。
- **笔 3 MCP 按服务器自动**:`approval` 一格;权限决定 `always`;elicitation 照问。§7 的 11。
- **S3-3 时**:skills 扩展照 §6。
