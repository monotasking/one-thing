# git:status、diff、改动之前的全文(10-23),提交历史、分支、切换与新建分支(12-23)

状态:用户 10-23 拍定范围(交接 U47 A-5:「git 扩展只读(status / diff / 改动前全文;每轮结束与手动刷新,不监听文件)」),**已落地,未提交**。新扩展 `git`(`extensions/git/`)+ 契约 `git`;核心只长了一个通用原语 `api.process.run`(§6)。12-23 用户定了 Git 面板的样子,加提交历史、分支、提交详情,并把「只读」放开两项:切换分支、新建分支(§9)。10-25 status 加两侧的增删行数与合计(§8),顺手修了工作区那一侧的 `diff` 会写回索引的问题(§2),扩展内改动、核心零改动,未提交。

## 1. 契约 `git`(`packages/contract/git.ts`)

工作目录按会话定(线程是项目的),git 从工作目录往上找仓库;路径一律**相对仓库根**、用 `/`(和 `git status --porcelain` 一样;工作目录在仓库子目录里时,`status.workdir` 答它相对仓库根的路径,界面要只看这一块自己筛)。CLI 由契约生成:`onething-next git status sessionId=…`。

| 查询 | 入参 | 答 |
| --- | --- | --- |
| `status` | `sessionId`、`refresh?` | `{ root, workdir, branch, entries, truncated, refreshedAt, lineTotals }`;每个文件一条 `{ path, from, staged, unstaged, conflict, untracked, submodule, stagedLines, unstagedLines }`;`branch { head, oid, upstream, ahead, behind }`;行数见 §8 |
| `diff` | `sessionId`、`path`、`staged?`、`from?` | `{ path, from, staged, untracked, binary, hunks, truncated }`;hunk `{ oldStart, oldLines, newStart, newLines, section, lines }`,行 `{ kind, text, oldLine, newLine, noNewlineAtEnd }` |
| `original` | `sessionId`、`path`、`version?`(`head` 缺省 / `index` / 提交的完整 oid) | `{ path, version, exists, bytes, binary, text, truncated }` |
| `originalBytes` | 同 `original` | `{ path, version, exists, bytes, data }`,`data` 是 base64 |

信号 `git.changed { sessionId, root }`(recover `status`)。错误码:`SESSION_NOT_FOUND`、`NO_WORKDIR`(chat 会话)、`WORKDIR_NOT_FOUND`、`NOT_A_REPO`、`GIT_UNAVAILABLE`、`GIT_FAILED`(git 自己报的第一行,比如仓库属主不对的 dubious ownership、超时)、`INVALID_PATH`(绝对路径、带 `..`)。

- **status** 的 `staged` 是暂存区相对 HEAD 的改动,`unstaged` 是工作区相对暂存区的改动(`modified / added / deleted / renamed / copied / typechange`),冲突的文件只有 `conflict`(`both-modified / both-added / both-deleted / added-by-us / added-by-them / deleted-by-us / deleted-by-them`),没跟踪的 `untracked`;改名、复制带原路径 `from`。最多一万条(`truncated`)。
- **diff**:`staged` 缺省假 = 工作区相对暂存区;没跟踪的文件当成整个新加(和 `git diff --no-index /dev/null 文件` 一样);真 = 暂存区相对 HEAD。改名要带上 status 里那一条的 `from` 才按改名比(git 只给一个路径时认不出改名)。二进制答 `binary`、没有 hunk;输出超过 16MB 只给前面读全了的 hunk(`truncated`)。按当时的文件现算,不缓存。
- **original**:HEAD、暂存区或某个提交里那一版的原样内容(不过 git 的过滤器:换行转换、LFS 之类都不跑),给界面做整文件对照;那一版里没有(新文件、冲突中的暂存区)答 `exists` 假,目录、子模块不算文件;前 8KB 有 0 字节算二进制、只答字节数;文本最多前 256KB。
- **originalBytes**:同一版文件的原样字节,给界面并排看图片的前后两版;超过 32MB 不给内容(`data` 为 null)。后端不认图片格式,界面按文件名判。

## 2. 为什么调系统的 git

两条路比过:纯 JS(isomorphic-git 读对象库与包文件、自己算 diff)对得上 `git status` 要自己实现改名检测、冲突、子模块、忽略规则与 index 的 stat 缓存,对得上 `git diff` 要和 git 的 diff 算法与它的启发式逐字一致 —— 做不到「逐条对齐」,还要多打进去一个大库。系统的 git 两样都是它自己说了算,status 也天然先用 index 里的 stat 信息跳过没动的文件(不逐个算哈希)。代价是要确认 git 能用、而且不会弹框,并且挡住仓库配置里能执行程序的几格:

- **找 git**(`git-locate.ts`):按后端进程的 PATH 找;macOS 上 PATH 后面再找 `/opt/homebrew/bin`、`/usr/local/bin`(从访达拉起的桌面 PATH 很短)。找到的真路径是 `/usr/bin/git` 这个占位程序时**不调它**:先问 `/usr/bin/xcode-select -p`(只打印目录,不弹框),有开发者工具就直接用 `<开发者目录>/usr/bin/git`;没有就接着找,最后答 `GIT_UNAVAILABLE`(说清是「只有占位程序,没装命令行开发者工具」还是「PATH 里找不到」)。找到后跑一次 `git --version` 确认;成功的结果记住,失败的不记(装上之后下一次请求就能用)。
- **只读**:每条 git 命令都带 `GIT_OPTIONAL_LOCKS=0`,`git status` 不顺手刷新并写回索引、不拿锁;另带 `-c diff.autoRefreshIndex=false` —— `git diff`(工作区相对暂存区那一侧)**不认** `GIT_OPTIONAL_LOCKS`,有文件只是修改时间变了时它会刷新 stat 信息并写回 `.git/index`(10-25 在 git 2.52 上实测:`touch` 一个文件后跑 `git diff --numstat` 或 `git diff -- 那个文件`,索引的字节变了;`--cached` 与 `git status` 不变),关掉自动刷新后它只读不写,只改了修改时间的文件也不出现在输出里。这条在 10-23 落地时漏了,`diff` 查询一直会写索引,10-25 随行数一起修、加了会红的测试;`GIT_LITERAL_PATHSPECS=1`,路径按字面(文件名里有 `*`、`:` 不当通配与魔法);`GIT_TERMINAL_PROMPT=0`、`LC_ALL=C`。
- **不跑仓库配置里的程序**:`-c core.fsmonitor=false`(仓库可以把它配成一个脚本,`git status` 会执行它);diff 带 `--no-ext-diff --no-textconv`(`diff.external` 与 `.gitattributes` 的 textconv 驱动);original 用 `git cat-file blob`,不过滤器(LFS 的 smudge 是个外部程序)。另带 `core.quotepath=false`、`color.ui=false`。用户自己的其余 git 配置照用(比如 `diff.algorithm`),所以和他在终端里跑的 `git diff` 一致。
- 命令经核心的 `api.process.run` 跑(§6),stdout 原样收字节、stderr 另收;status 60 秒、其余 30 秒超时(`GIT_FAILED`)。

## 3. 什么时候刷

- **每一轮结束**:扩展 observe `settle`,对这个会话的工作目录在后台刷一次 status(不占这个阶段 5 秒的预算,刷不出来——不是仓库、没有 git——只记一行 debug)。和上一次刷的结果(分支、条目、截断)不一样就发 `git.changed`。
- **手动**:`status { refresh: true }` 当场刷,变了同样发信号。
- `status` 不带 `refresh` 答最近一次刷的结果(还没刷过就当场刷一次);同一个工作目录的刷新排队一个一个来。
- **不监听文件**:macOS 上 `fs.watch` 刚建好时会漏事件(backlog B31);用户在编辑器里改的文件,要等下一轮结束或手动刷才进 status。`diff` 与 `original` 不缓存,永远是当时的文件。

## 4. 和真 git 对过(10-23,本机)

**status**(对 `git status --porcelain=v2 --branch --untracked-files=all` 的逐条比对:类型、XY、路径、原路径):start-electron 17 条、hermes-agent 12 条、openclaw / AI-For-Beginners / codex / raycast-extensions(sparse checkout,索引里 9 万条)各 0 条 —— 全部逐条一致;另在 scratchpad 里 clone 了一份 start-electron,把 `packages`、`docs`、`scripts` 换回 60 个提交以前的版本并只取消暂存一半、`git mv` 改一个名、加没跟踪的文本与二进制、做一个没有末尾换行的文件并暂存了一半:209 条逐条一致。这些都是只读跑的(`GIT_OPTIONAL_LOCKS=0`),没碰任何仓库的状态。

**diff**:上面那份 clone 的 210 份 diff(工作区与暂存区各算、没跟踪的、改名的、二进制的)把我们的 hunk 按 unified 格式写回去,和 `git diff` 输出里的 hunk 部分**逐字一致** 210 份;再拿暂存区那一版(`original index`)加我们的 hunk 拼回工作区文件,和盘上的文件逐字一致 167 份(其余是删除、新加、二进制、改名,不适用);start-electron 自己的 17 份也全部逐字一致。

## 5. 性能(10-23,本机,node 24,git 2.52)

| 仓库 | 跟踪的文件 | 改动 | status(中位,含 `rev-parse`) | 一份 diff | original |
| --- | --- | --- | --- | --- | --- |
| start-electron | 6253 | 18 | 39ms | 15ms | 32ms |
| 上面那份 clone | 6254 | 209 | 47ms | 12ms | 20ms |
| openclaw | 17657 | 0 | 157ms | — | — |
| AI-For-Beginners | 12366 | 0 | 436ms | — | — |
| hermes-agent | 8407 | 12 | 612ms | — | — |
| raycast-extensions | 90984(sparse) | 0 | 28ms | — | — |

hermes-agent 慢在 git 的 `refresh` 一步(`GIT_TRACE2_PERF` 量出来 0.45 秒):它索引里记的 stat 信息过期了,git 要重新算这些文件的哈希;用户自己跑一次 `git status` 会把刷新后的索引写回去,之后就快,而我们为了只读从不写回,所以在用户刷新索引之前每次都要重算。首次请求另有找 git 与 `git --version` 的一次性开销(约 100 毫秒)。

## 6. 核心改了什么

`Processes.run(主人, 命令, 参数, { cwd, env, timeoutMs, maxOutputBytes })`(`process/process.ts`),扩展经 `api.process.run` 用:跑一条命令、收齐输出 —— stdout 原样字节(原来的 `spawn` 按行、按 UTF-8 转码,收不了二进制与原样文本)、stderr 另收最多 64KB、stdin 不接;答退出码、信号、起不来的原因 `startError`(命令不存在时 `spawn` 没有退出事件,原来会一直等)、超时杀掉的 `timedOut`(缺省 30 秒)、输出超过上限(缺省 64MB)只留上限那么多并杀掉的 `overflowed`;跑着时也记在主人名下,扩展停用或后端退出时一起杀。以后谁要跑一条外部命令拿它的输出(比如别的版本控制、`gh`、系统自带的图片工具)都用它。

## 7. 我定的、要用户拍的

1. **调系统的 git,不用纯 JS 库**(§2)。没有能用的 git 时整块答 `GIT_UNAVAILABLE`,界面要说「装 git 或开发者工具」。**推荐保持**。
2. **路径相对仓库根、status 列整个仓库的改动**,不按会话工作目录筛(和 `git status` 一样;`workdir` 一格给界面自己筛)。**推荐保持**。
3. **没跟踪的文件逐个列**(`--untracked-files=all`,和 VS Code 一样;`git status` 缺省会把整个没跟踪的目录收成一行)。没写进 `.gitignore` 的大目录会列很多,封顶一万条。**推荐保持**。
4. **从不写回索引**(只读):代价是索引 stat 信息过期的仓库 status 每次都慢(§5 的 hermes-agent)。**推荐保持**;嫌慢可以在界面上提示用户自己跑一次 `git status`。
5. **original 给仓库里存的原样内容,不过 git 的过滤器**:开了 `core.autocrlf` 的仓库里,工作区是 CRLF、original 是 LF;LFS 文件给的是指针文本。**推荐保持**(过滤器可能是外部程序)。
6. **改名要界面带 `from`**:diff 只给新路径时认不出改名,按新加处理。**推荐保持**(status 那一条里就有 `from`)。
7. **第一次查到的 status 也算「变了」、会发一次 `git.changed`**;之后只有和上一次不一样才发。**推荐保持**。
8. **CRLF 文件的 diff 行里保留行尾的 `\r`**(和 `git diff` 输出一样),界面画的时候自己处理。**推荐保持**。
9. **(10-25)行数两侧各算各的,不给相对 HEAD 的净数**(用户要的是「工作区与暂存区两侧各自的 numstat」);旧后端画的是 `git diff HEAD` 那一份,壳要画单个 ± 时两侧相加会在「暂存后又改回去」的文件上多算。**推荐保持**,真要净数再加一条命令。
10. **(10-25)没跟踪的文件按 git 的习惯整份算新加、一次最多读 32MB、敏感区不打开**(§8)。**推荐保持**。
11. **(10-25)冲突中的文件不给行数、不进合计**。**推荐保持**。

## 8. 增删行数(10-25)

改动面要画每个文件的 ± 与合计。status 每一条另带两侧的行数,外加合计:

- **两侧各算各的**:`stagedLines` 是暂存区相对 HEAD(`git diff --cached --numstat -z`),`unstagedLines` 是工作区相对暂存区(`git diff --numstat -z`),形状 `{ added, deleted, binary }`;git 对二进制答 `- -`,这里是 `binary: true`、`added` / `deleted` 为 0。那一侧没有改动为 `null`;冲突中的文件两侧都是 `null`、不进合计(git 对冲突文件的 numstat 会给两行,说不清是哪一侧)。和 status 同时起这三条命令(都只读),按路径对上;改名、复制的记录 git 用 `-z` 时路径空着、后面两条是原路径与新路径,按新路径记,用的是 git 自己的改名检测与设置(`diff.renames` / `status.renames` 同一条回落链,所以和 status 对得上);同一个路径出现两次(git 对某些情形会给两行)就加起来。不带 pathspec、不按工作目录筛,和 status 一样列整个仓库。
- **没跟踪的文件**:git 不在 diff 里数它们。按 git 对新文件的习惯在 JS 里数,数进 `unstagedLines`(它在工作区那一侧):整个文件算新加 —— 和 `git diff --no-index --numstat /dev/null 文件`、`git add -N` 之后的 `git diff --numstat` 一样 —— 行数 = 换行符个数,最后一行没有换行也算一行,空文件 0 行;前 8000 字节里有 0 字节算二进制(git 的 `buffer_is_binary` 看的就是前 8000 字节,`GIT_NUMSTAT_BINARY_SNIFF_BYTES`;第 8001 个字节才是 0 不算);符号链接算 1 行(git 存的是链接指着的那条路径,不跟进去)。测试里逐个和 `git diff --no-index --numstat` 对过(文本、没有末尾换行、空文件、早的与晚的 0 字节、CRLF、中文、符号链接)。不调 git 是因为每个文件要起一次进程(一万个没跟踪的文件就是一万次),一次 `git add -N` 又要写一份临时索引。代价:不认 `.gitattributes`(标了 `binary` / `-diff` 的文本照数行)与过滤器、`core.bigFileThreshold`。
- **一次最多读 32MB**(`GIT_UNTRACKED_COUNT_BUDGET_BYTES`,和旧后端同一个数):按 entries 的先后记账,剩下的额度放不下的那个不读,后面放得下的照读;先并发拿真路径与大小、按顺序记账、再并发读,所以谁被数是确定的。权限表敏感区里的(文件的真位置或链接指着的地方在里面,比如家目录仓库里没跟踪的 `.ssh/id_rsa`)不打开 —— 只交一个数也要先把整份凭证读进内存,和旧后端「不给看包括不打开」同一条;断了的链接也不数。这些 `unstagedLines` 为 `null`。
- **合计** `lineTotals { staged, unstaged }`:只算 entries 里列出来的(截断时就是前一万条),每侧 `files`(数了的文件个数)、`added`、`deleted`、`binaryFiles`、`uncountedFiles`(那一侧有改动却没数的:没读的没跟踪文件、git 没给 numstat 的);`unstaged` 含没跟踪的。两侧相加**不等于**相对 HEAD 的净改动(同一行先暂存再改回去,两侧都数),旧后端画的是 `git diff HEAD` 的一份;要那个数得另跑一条 `git diff HEAD --numstat`,用户要再加。
- **类型上可缺**:`stagedLines` / `unstagedLines` / `lineTotals` 在 zod 里是 `.optional()`,新后端总是给;可缺只是为了已经手写 `GitStatusEntry` / `GitStatus` 形状的代码(壳的测试夹具)照样编过,壳接上之后可以收紧成必填。
- **也算「变了」**:行数进了 status 的指纹,文件还是 `modified`、只是行数变了,一轮结束时照样发 `git.changed`(改动面的 ± 要跟着变)。
- **性能**(10-25,本机,node 24,git 2.52,机器很忙、load 约 9–11):start-electron 87 条改动(49 个没跟踪),带行数的 `readStatus`(含 `rev-parse`、两次 numstat、读没跟踪的文件)中位 57ms;同一时刻光跑 `git status` 中位 38ms。

## 9. 提交历史与分支(12-23,用户拍定)

Git 面板(左分支、中提交图、右提交详情)与会话输入框下方的分支按钮(12-28 从标题栏搬来)要的数据。用户 12-23 选定三栏的样子,并答「一起做」:切换分支、新建分支也做。**写操作只有这两条**,提交、暂存、拉取、推送、合并、删除分支都没有。

| 查询 | 入参 | 答 |
| --- | --- | --- |
| `refs` | `sessionId` | `{ root, head { branch, oid }, main, refs, truncated }`;每条 `{ ref, name, kind, oid, upstream, ahead, behind, upstreamGone, committedAt, worktree, merged }`,`kind` 是 `branch / remote / tag`,`ahead / behind` 和它的上游比(没有上游为 `null`),`merged` 是已经并进 `main` |
| `log` | `sessionId`、`ref?`、`search?`、`author?`、`since?`、`until?`、`path?`、`skip?`、`limit?` | `{ commits, next }`;每条 `{ oid, parents, subject, author, authoredAt, committedAt }`,`next` 是下一页的 `skip`,没有了为 `null` |
| `authors` | `sessionId` | `{ authors }`,给筛选用 |
| `commit` | `sessionId`、`oid` | 上面那一条加 `message`、`authorEmail`、`committer`、`containedIn`(所在分支的短名) |
| `changes` | `sessionId`、`target`、`from?` | `{ base, target, files, truncated }`;`target` 是提交、分支或 `worktree`(没提交的改动);给 `from` 时从两边分开的地方比 |
| `patch` | `sessionId`、`base`、`target`、`path`、`from?` | 一个文件的 hunk,形状和 `diff` 一样 |

| 命令 | 入参 | 答 |
| --- | --- | --- |
| `switchBranch` | `sessionId`、`ref`(全名) | 新的 `refs`;给远程分支时建一条跟踪它的本地分支再切过去,已经有同名的就切同名的 |
| `createBranch` | `sessionId`、`name`、`from`、`switch?`(缺省真) | 新的 `refs` |

新错误码:`REVISION_NOT_FOUND`、`BRANCH_EXISTS`、`BRANCH_IN_USE`(在另一个 worktree 里检出,`details.worktree`)、`INVALID_BRANCH_NAME`、`LOCAL_CHANGES`(没提交的改动会被盖掉,`details.files`)。

- **`main` 是哪条**:先认 `origin/HEAD` 指着的那条的本地同名分支,没有就按 `main`、`master` 找,都没有答 `null`。
- **不列别的工具的引用**:只读 `refs/heads`、`refs/remotes`、`refs/tags`;`refs/t3/*` 这类存档点不出现,`log` 不给 `ref` 时也只从这三类出发。
- **次序是拓扑序**(`--topo-order`):提交图按这个次序画,子提交一定在父提交前面。
- **提交说明会很长**:列表里的标题截到 300 字(本仓库最长一条 4800 多字),全文在 `commit` 里。
- **写操作不强来**:切换不带 `--force`、不自动存改动。会盖掉没提交的改动时 git 自己拒绝,答 `LOCAL_CHANGES` 与那几个文件;目标分支在另一个 worktree 里检出时答 `BRANCH_IN_USE`,界面改成「打开它所在的目录」。
- **写操作照用户的仓库配置跑**:`post-checkout` 这类钩子照跑,和用户在终端里切换一样;读操作仍然什么都不跑(§2)。
- **`git.changed` 的范围变宽**:分支、标签、HEAD 变了也发;切换与新建成功后当场发。

性能(12-23,本机,start-electron 2102 个提交、100 多条引用):`refs` 29ms,`log` 200 条 22ms、1000 条 33ms,搜索 40ms,按路径 33ms,`authors` 37ms,`commit` 21ms,`changes` 24ms(没提交的 54ms),一份 `patch` 9ms。没有在更大的仓库上量过。

**界面**(`apps/desktop-react`):面板与看改动的标签在 `src/content/git/`,数据在 `src/data/git-source.ts`(接后端的是 `src/data/next/git-next.ts`)。提交图的泳道由 `git-graph.ts` 算,主线占最左一条;有搜索 / 作者 / 时间 / 路径筛选时不画连线,因为中间的提交不在列表里。长列表是 `src/ui/VirtualList.tsx`。真窗口门 `npm run gate:next-git`:离屏窗口、临时仓库(一千五百多笔、三个作者、合并、标签、另一个工作树),走一遍看历史、搜索、右键新建、标题栏切换、切换会盖掉改动时不动文件、引用到对话。
