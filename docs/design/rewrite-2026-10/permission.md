# 权限:一个 YOLO 开关、一张表、命令先问(10-20 / 10-21)

状态:10-20 用户拍定 YOLO 开关与表(交接 U41),笔 1、笔 3 已落地;10-21 用户拍定**撤掉命令沙箱**,改成「命令先问,用户放过的那类不再问」(交接 U42,推翻 U40),笔 4a、4b 已落地,分笔见 §9。bash 工具本身的补齐(真终端、后台、实时输出)另见 `bash.md`。

起因:用户先要按 IM 的不同用户分权限,讨论中收窄成**只有用户自己一个人用,微信那头也是他**;于是权限只防一件事 —— **AI 自己犯错**,包括它被网页、文件、skill 正文里的内容带偏。

**判据**:规则一句话说得清;行为可以预期(一条命令要么跑、要么问一次,不会「跑了一半被拦」);判断按真实路径,不按字面;解析不了的一律问。

## 0. 一句话规则

**普通模式:工作目录里的读写不问;跑命令先问,用户放过的那类命令以后不问;读敏感目录、写工作目录以外都要问。YOLO:全程不问。**

| 工具 | 普通模式下不问 | 普通模式下问 |
| --- | --- | --- |
| `read` | 敏感区以外的任何地方 | 敏感区 |
| `write` | 工作目录里 | 工作目录以外;工作目录里 `.git` 的钩子与配置 |
| `bash` | 每一段都属于用户放过的那类(§4) | 其余每条 |
| MCP 工具 | 这台服务器设成了自动(§5) | 其余每次 |

问的卡片三个按钮:放行、「以后不问」(bash 与 MCP 才有)、拒绝。微信里只回 1/2。

## 1. YOLO 开关(笔 1,已落地)

- **挂在会话上**:会话一格 `yolo: boolean`。新会话取设置 `permissions.defaultYolo`(缺省 `false`);设置开着时建会话后紧接着记一条 `session/configured { set: { yolo: true }, by: 'creation-default' }`(12-14 起;旧账本里是 `session/yolo-changed`,照旧认得),关着不记,没有这条记录就是关。切换只影响之后的调用;正在等的卡照旧等人答。
- **YOLO 放行本该问的调用**记一条 `permission/waived { by: "yolo" }`,不记 asked + answered 一对(那会往微信推授权提示、让线程看板闪「等授权」);表内的调用不落账。
- **线程跟项目**:线程没有自己的开关,永远读项目当前的;切线程拒(`YOLO_FOLLOWS_PROJECT`)。
- **只在桌面 / CLI 切**:契约命令 `session.configure`,`set: { yolo }`;微信里不加切换命令。渠道会话没有本机工具,开关对它没意义。
- **不告诉模型**(10-26 U61,推翻原来「环境块一行」):权限由系统判、由系统拦,模型不需要知道规则,也不需要知道现在是哪种模式 —— 它照常调工具,该问的系统去问人,人拒了模型从工具结果里看到「用户没有放行」(与 §4「不告诉模型有什么规则」同一条)。核心照旧给 `SessionEnvironment.yolo` 这个事实(界面的开关读它),workspace 扩展不再往环境块里写 `permissions` 那一行。旧账本里记着那一行的轮,回放时照原样。

## 2. 一张表(笔 1 已落地,笔 4a 简化)

| | 范围 |
| --- | --- |
| 能读 | 除敏感区以外的全部 |
| 能写 | 工作目录,减去它 `.git` 下的钩子与配置 |

- **敏感区**(内置一张,按平台各一份,先不开放设置):`~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.azure`、`~/.config/gcloud`、`~/.kube`、`~/.docker/config.json`、`~/.netrc`、`~/.git-credentials`、onething 的 store(按实际 store 路径)与 `~/.onething*`、`~/Library/Keychains`、浏览器资料目录(Chrome / Edge / Arc / Firefox 的 Application Support 目录、Safari 的 `~/Library/Safari` 与 `~/Library/Containers/com.apple.Safari`、`~/Library/Cookies`)、`~/Library/Messages`、`~/Library/Mail`;Linux 换成 `~/.config/google-chrome`、`~/.config/chromium`、`~/.mozilla`、`~/.local/share/keyrings` 等。敏感区压过可写。`~/.npmrc` 不进(npm 读不到会报错退出;里面可能有 token,接受的取舍)。
- **可写里的例外**:工作目录的 `.git` 是目录时,它下面的 `hooks`、`config`、`config.worktree`,以及 worktree 的 git 目录与共同 git 目录下的同名项,写要问,读不受影响。起因:被带偏的模型往 `.git/hooks/pre-commit` 写一段,用户下次提交时它就跑了;`config` 与 `config.worktree` 能设 `core.hooksPath` 把钩子指到别处。只护工作目录这一个仓库。`.git` 不是目录(不是仓库,或 worktree 里的指路文件)时不列它。
- **笔 4a 删掉的**:本会话临时目录、工具缓存、worktree 的 git 目录这三项可写 —— 它们是给沙箱里的命令用的,没有沙箱就只剩文件工具读这张表,文件工具用不上它们(worktree 的 git 目录仍用来算上一条的例外)。
- **判法**:一律按真实路径(解析符号链接;还不存在的文件按最近存在的父目录解析;`fs.realpath.native` 取 macOS 上磁盘的真写法)。零 IO 的部分是纯函数,单独测。

## 3. 文件工具(笔 1,已落地)

- 相对路径从工作目录算,绝对路径原样收;没有工作目录的会话只收绝对路径。
- 工具经 `ctx.sys.open(路径, 读 / 写)` 打开文件的那一刻查表(`toolkit/toolkit-gate.ts`):读查读规则,写查写规则;表内不问。
- `send_file` 只交工作目录里的文件(往外发,和读写不是一回事)。
- 落账记真实路径,`a`、`./a`、`/完整路径/a`、符号链接认成同一个文件。

## 4. bash:命令先问,放过的那类不再问(笔 4b)

普通模式下一条命令要么不问(每一段都属于放过的那类),要么问一次。程序**不**拦、不重跑、不告诉模型有什么规则 —— 模型只会在用户拒绝时看到「用户没有放行」。

**「这类」怎么认**(纯函数,一张样例表测透):

- **把命令拆成段**:按 `&&`、`||`、`;`、`|`、换行拆。每一段的「类」= 命令名,第二个词是子命令时再加上它。子命令 = 不以 `-` 开头、不含 `/`、`.`、`=`、`$` 的小写单词(允许 `-` 与 `:`)。
  - `git push origin main` → `git push`;`npm test` → `npm test`;`bun run build` → `bun run`;`ls -la` → `ls`;`git -c x=y push` → `git`。
- **只认完全相同**:放过 `git push` 不等于放过 `git`;放过 `git` 也不等于放过 `git push`。
- **每一段都放过才不问**。卡上的「以后不问」列全这条命令里还没放过的类:「`git add`、`git commit`、`git push` 这几类以后不问(本项目)」。
- **`cd`**:`cd <字面路径>` 落在工作目录里(真实路径,含子目录)的那一段不用放过,并且改变后面几段的「当前目录」;`cd` 到工作目录外、或路径不是字面量(带变量、`~user`、`-`),整条问且不给「以后不问」。
- **输出重定向**(`>`、`>>`、`&>`):目标按「当前目录」解析成真实路径,按 §2 的写规则判;`/dev/null` 与 `2>&1` 这类文件描述符复制不算写。写到表外的,整条问且不给「以后不问」。输入重定向与 here-doc 不算写。
- **一律问、不给「以后不问」**:
  - 含 `$( )`、反引号、`<( )` / `>( )`、子 shell `( )`、`{ }` 组,或解析器解析不了;
  - 段前带环境变量赋值(`CI=1 npm test`);
  - 永远能执行任意代码的命令:`sudo`、`su`、`doas`、`env`、`xargs`、`eval`、`exec`、`source`、`.`、`nohup`、`setsid`、`timeout`、`time`、`watch`、`bash`、`sh`、`zsh`、`fish`;
  - 解释器只剩命令名时(`python3 x.py`、`python3 -m pytest`、`node x.js`、`bun x.ts`、`deno`、`ruby`、`perl`、`php`、`npx`、`bunx`、`pnpx` 后面不是子命令)。带子命令的照常(`bun run`、`bun test`、`npx tsc`)。
- **解析用现成的库**,不手写 shell 解析器。笔 4b 选了 `web-tree-sitter` 0.27.1 + `tree-sitter-bash` 0.25.1 的 wasm 语法(官方维护,分得清 `$( )`、反引号、进程替换、子 shell、`{ }`、here-doc、`&>`、`2>&1`、段前赋值;用到时才加载,一次解析不到 1 毫秒);没选 sh-syntax(语法树里拿不到命令名)、bash-parser(多年没人维护、here-doc 解析错)、shell-quote(只是分词器)。tree-sitter 表达不准的几处(`echo > f x`、here-doc 后面再接 `|` / `&&`、`<>`、`git commit -F - <<EOF` 丢掉 `-`)一律算解析不了;另加一道检查:源文本里每个非空白字符都要落在某个词上,丢字就算解析不了。打包后端时要把 wasm 文件一起带上(S4)。
- **笔 4b 多定的**:`pushd`、`popd`、`command`、`builtin` 也一律问(能悄悄换目录);当前目录按 `&&`、`||`、`;`、管道、后台的语义推,`cd sub; …` 因为 `cd` 可能失败而一律问,`cd` 按逻辑路径与物理路径都算、两个都得在工作目录里;重定向目标不是字面路径(变量、`~`、通配符)一律问,`/dev/stdout`、`/dev/stderr` 与 `/dev/null` 一样不算写;只有注释或空的命令直接放行;`for`、`if`、`export`、`[ ]` 这类结构一律问;带版本号的解释器(`python3.12`)也算解释器,`/usr/bin/sudo` 按文件名查名单;卡上一类写「这类」、几类写「这几类」。规则每次调用现读,所以答完「以后不问」同一批里的下一条就不再问。已知没堵:后端环境设了 `CDPATH` 时 `cd sub` 可能跳到别处;同一条命令里先 `ln -s` 再往链接写能绕过重定向检查;`git -C ../x` 这类靠参数换目录的属于上面接受的代价;`git -c x=y push` 记成的类是 `git`(只覆盖第二个词是参数的 git 命令)。

**规则存在哪**:设置 `permissions.commandRules: Record<工作目录真实路径, string[]>`,一项是一个类(`"git push"`)。同一工作目录的所有会话共用,项目里的线程自动跟着用;CLI 的 `settings get / patch` 能查、能删。没有工作目录的会话跑不了 bash。

**卡片与落账**:复用笔 3 的通用 `alwaysOption { label, remember() }`:bash 对一次调用给出「这几类以后不问(本项目)」,答 `always` 把这些类写进设置,账本 `permission/answered` 带 `always: true`。卡的标题是命令本身(截到 200 字)。微信只回 1/2。

**代价(接受)**:「这类」只看命令开头不看参数 —— 放过 `cat` 之后 `cat ~/.ssh/id_rsa` 也不问;放过的命令类型里跑的脚本(`npm test` 背后的测试)做什么都拦不住。真不放心的项目就别点「以后不问」。

## 5. MCP(笔 3,已落地)

- 设置 `mcp.servers[i].approval: 'ask' | 'auto'`,缺省 `ask`,每次调用现读;只改它不重连。`auto` 的服务器在普通模式下不问。
- 卡上「这台以后自动」走通用的 `alwaysOption`;卡上没有这一项却答 `always` 拒(`ALWAYS_NOT_OFFERED`);先 `remember()` 再跑。账本决定仍是 allow / deny,`permission/answered` 另加 `always: true`。
- 服务器中途问人(`elicitation/create`,效果 `mcp_consent`)普通模式照旧问、卡上没有「以后自动」,YOLO 自动答应。
- MCP 服务器是独立进程,设成自动 = 完全信任这台服务器能做的一切。界面上还看不到哪台是自动,今天只能改设置。

## 6. skills(随 S3-3 落地,这里只定设计)

- **不做 `skill` 工具**(推翻 `environment.md` §3 原设计):清单每条写名字、说明、`SKILL.md` 的绝对路径,清单前写「skill 里的相对路径都相对 `SKILL.md` 所在的目录」;模型用 `read` 读正文、用 `bash` 跑脚本。清单的格式与位置以 agentskills.io 规范为准(12-04 U63,`environment.md` §3)。
- **人点名算信任**(12-04 U63):用户在输入框里 `@` 一只 skill,当场按指纹记信任,不出首次信任卡;防的是 AI 被没看过的 skill 带偏,人亲手选的不在此列。
- **`allowed-tools` 不认**(12-04 U63):规范里这个实验字段让 skill 预先放行工具,认了就等于 skill 正文给自己开权限;它只在首次信任卡上列给人看。
- **首次信任**:每个 skill 按「目录 + 内容指纹」记一条信任。没信任过的 skill 目录对 `read` 算禁读区,碰到出「第一次用 skill」卡,在正文进模型之前;卡上给名字、位置、全局还是项目、文件清单(标出脚本),加一段 AI 审读摘要(另起一次不带工具的模型调用,只供参考);选项「信任 / 拒绝」。内容一改指纹就变,回到没信任。YOLO 下没信任过的 skill 不进清单。
- **没有沙箱后的缺口**:`bash` 挡不住读没信任的 skill 目录(比如放过了 `cat`)。S3-3 时再定怎么补(没信任的 skill 不进清单,或命令参数里出现没信任的 skill 目录时整条问)。

## 7. 保证(写成测试)

1. 普通模式:工作目录里 `write` 不问,工作目录外问;写工作目录的 `.git/hooks`、`.git/config` 问。
2. 指向工作目录外的符号链接,按真实路径算表外,问。
3. 敏感区 `read` 问;YOLO 下不问。
4. YOLO 下任何工具都不问。
5. 新会话的开关 = 设置里的缺省;切换落账、折得出、只影响之后的调用;线程读项目的开关。
6. 没有工作目录的会话:绝对路径能读,相对路径答具名的话。
7. `auto` 的 MCP 服务器不问;`mcp_consent` 照问;答 `always` 后设置变成 `auto`。
8. bash:没放过的类问;答「以后不问」后同项目的另一个会话、项目的线程都不再问;另一个项目照问。
9. bash 拆段:组合命令每段都放过才不问,卡上列全没放过的类。
10. bash 一律问且不给「以后不问」的:`$( )`、反引号、子 shell、解析不了、段前环境变量、表里那几个命令、只剩命令名的解释器。
11. bash 的 `cd`:进工作目录里不用放过并改变后面几段的当前目录;出工作目录整条问。
12. bash 的输出重定向:写进工作目录不额外问,写到表外整条问,`/dev/null` 与 `2>&1` 不算写。

## 8. 失败语义

| 情况 | 结果 | 影响别人 |
| --- | --- | --- |
| 表内 / 放过的类 | 直接跑 | 否 |
| 人放行(含「以后不问」) | 跑 | 否 |
| 人拒绝或超时 | 结果不 ok,「用户没有放行」 | 否 |
| 「以后不问」写设置失败 | 记 warn,这一次照跑 | 否 |
| 命令解析不了 | 当作没放过,问,不给「以后不问」 | 否 |

## 9. 落地分笔

- **笔 1 开关与表**(6f4c722e7,已做)、**笔 3 MCP 按服务器自动**(7258091a4,已做)。
- **笔 2 bash 进沙箱**(884f3b533)**被 U42 撤销**。
- **笔 4a 撤沙箱**:删 `@anthropic-ai/sandbox-runtime` 依赖(两份锁文件)、`permission/permission-sandbox*.ts`、`toolkit/toolkit-call-sandbox.ts`、bash 的 `outsideSandbox` / `reason`、`ToolContext` 里只为沙箱存在的格(`sandbox`、`allowedBy` 若无他用)、环境里的 `sandbox` 事实、`ONETHING_NEXT_SANDBOX`、真机门 `next:sandbox` 与 `gates.md` 那一节;表按 §2 简化;bash 说明删掉沙箱两行;环境块 `permissions` 一行先改成「普通模式:读文件、写工作目录不问;读敏感目录、写工作目录以外要问;跑命令每条都问。」。留下 B27(会话 id)与 `.git` 钩子的写保护。普通模式 bash 回到每条都问。
- **笔 4b 命令规则**:§4 全部;环境块改成 §1 的逐字;§7 的 8–12。
- bash 的真终端、后台与实时输出在 `bash.md` 的笔 4c-1 / 4c-2。

## 10. 撤掉的命令沙箱(留档,U40 → U42)

10-20 选了 `@anthropic-ai/sandbox-runtime`(srt 0.0.81),笔 2 做成「表编成 srt 规矩、普通模式命令进沙箱不问、模型带 `outsideSandbox` 出沙箱」,真机门在 macOS 上全过。10-21 用户否决:模型要懂沙箱、卡上是模型自己的理由、放行就整条不受限、同一会话反复问、`git push`(SSH)在沙箱里必失败、事先不知道哪条命令会被拦。讨论过的补法(程序发现被拦就弹卡再重跑 / 记授权让模型重试 / 事中问 + SSH 代理)都绕不开「操作系统拦截时不会停下来等人」这一条,只能事后问、要么重跑。市面上(10-21 查官方文档)Claude Code 与 Gemini CLI 的沙箱默认关,Codex CLI、Cursor 默认开,被拦后都是先失败再重跑,`git push` 走 SSH 普遍是痛点(Claude Code 文档让改 HTTPS 或把它列为永远在沙箱外跑的命令)。

以后若要加回(做成可选的沙箱模式),代码在 884f3b533,当时摸清的 srt 实情:违规记录在 `getSandboxViolationStore()` 上;`initialize` 第三个参数 `enableLogMonitor` 要开才收得到 macOS 的违规记录,且后台 `log stream` 有延迟;srt 会强设 `TMPDIR=/tmp/claude`,并总是放开 `/tmp/claude`、`~/.npm/_logs`、`~/.claude/debug` 可写;写规则是「可写名单 + 禁写名单」,敏感区要同时进 `denyRead` 与 `denyWrite`;它自带的 `.git/hooks` 保护按后端进程的当前目录定位;`checkDependencies()` 看不到每条命令单给的可写目录;Linux 未验(bubblewrap 里连本机端口很可能不通,对不存在的禁写路径会临时建只读占位)。
