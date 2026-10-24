# 工作区:列文件、@文件挑选、读文本与图片、附件预览(10-23)

状态:用户 10-23 拍定范围(交接 U47 A-3),**已落地,未提交**。扩展是原来的 `workspace`(它本来管环境块里的 workdir / permissions / background / date),这一笔给它加了一份契约 `workspace`;核心只长了扩展文件接口的四个只读原语(§6)与一个敏感区判断(`api.permissions.sensitiveAreas`,U53)。10-24 加编程模式的目录清单(U58,§10),核心零改动。

## 1. 契约 `workspace`(`packages/contract/workspace.ts`)

工作目录一律按会话定(会话账本里记的 `workdir`;线程是项目的;换了工作目录就是新目录)。空间不影响工作目录(U49)。chat 会话没有工作目录,`files` / `read` / `image` 答 `NO_WORKDIR`;没有这个会话答 `SESSION_NOT_FOUND`;会话记着的目录不在了答 `WORKDIR_NOT_FOUND`。CLI 由契约生成:`onething-next workspace files sessionId=… query=wjgl`。

| 查询 | 入参 | 答 |
| --- | --- | --- |
| `files` | `sessionId`、`query?`、`limit?`(缺省 50、上限 200)、`refresh?` | `items`(`{ path, match? }`,路径相对工作目录、用 `/`)、`files`(文件表一共几个)、`truncated`、`sensitiveWorkdir`(工作目录本身在敏感区里)、`scannedAt` |
| `read` | `sessionId`、`path` | `{ path, bytes, text, truncated }` |
| `image` | `sessionId`、`path` | `{ path, mime, bytes, data }`(base64) |
| `attachment` | `sessionId`、`messageId`、`index` | `{ name, mime, bytes, kind, text, data, truncated, changed }` |

## 2. 列文件

**规矩**:和 `git ls-files --cached --others --exclude-standard` 一样,外加一张永远跳过的名单与权限表的敏感区。

- 每一层的 `.gitignore` 都认:深的说了算,`!` 能放回来;被排除的目录不往里走,它里面的 `.gitignore` 也放不回来(git 的规矩)。工作目录在 git 仓库里时,仓库根到工作目录之间各层的 `.gitignore` 与仓库的 `.git/info/exclude` 也算。不是 git 仓库的目录照样认它自己里面的 `.gitignore`(外面的不算)。大小写:macOS 与 Windows 上不分(和这两个平台上 git 的缺省一样),Linux 上分。
- **已经进了 git 的文件照列**,哪怕 `.gitignore` 写到它(git 本来就这样:忽略规则只管没跟踪的文件)。做法是纯 JS 读仓库的索引文件 `.git/index`(v2 / v3 / v4 三种格式,v4 的路径前缀压缩按字节算),把已跟踪、在盘上、在工作目录里的补进来;标了 skip-worktree(sparse checkout)的、子模块、冲突中的不算。读不懂的索引当没有。
- 永远跳过:名字是 `.git`、`.hg`、`.svn`、`node_modules`、`__pycache__`、`.venv`、`.DS_Store` 的目录或文件(不是 git 仓库也跳过,`node_modules` 进了 git 也跳过)。
- 符号链接:指向工作目录里普通文件的照列;指到工作目录外面的、指向目录的不列(不往里走,也就不会绕圈)。
- **敏感区不列**(U53,10-24):权限表的敏感区(`~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.config/gcloud`、`~/.kube`、`~/.docker/config.json`、`~/.netrc`、`~/.git-credentials`、钥匙串与浏览器资料、本后端的 store 与任何 `~/.onething*`)里的文件不出现在文件表里,免得在家目录这类工作目录里打「id」挑出私钥、一点就当附件发给模型。名单和 AI 的读权限是同一张(核心 `permission/permission-table.ts`,扩展经 `api.permissions.sensitiveAreas()` 拿一个判断函数,扩展里不另抄名单)。敏感区里的目录整个不进去(连目录都不读);符号链接指进敏感区的、已跟踪的敏感文件也不列。**工作目录本身就在敏感区里**(比如就是 `~/.ssh`)时一个文件都不列、不往里走,`files` 答 0、`sensitiveWorkdir` 为真,界面据此说明为什么是空的 —— 名单说的是「这些地方的文件不进挑选」,工作目录选在那里不改变这一点;要用这些文件就按完整路径读。**只管挑选**:`read` / `image` 照样按完整路径读得到(权限只管 AI,不管人)。
- 列到十万个文件就停,`truncated` 为真(工作目录设成 `~` 这类时)。
- 按层读目录、每层并发读 16 个目录,结果按路径字典序排,截断时也是确定的那一批。

**为什么纯 JS,不调 `git ls-files`**:git 是外部二进制,后端不带它;macOS 上没装命令行工具时 `/usr/bin/git` 会弹「安装开发者工具」的对话框 —— 打一个 `@` 就弹框不可接受。忽略规则用 npm 包 `ignore`(MIT,纯 JS,零依赖,ESLint 也用它;仓库里本来就装着 5.3.2,两份锁文件各多一行);已跟踪文件靠读索引文件,不调 git。代价:不认 git 的全局忽略文件(`core.excludesFile`,在用户家目录的配置里)与仓库配置里的 `core.ignorecase`(按平台缺省)。

**和 git 对过**(10-23,本机的真仓库,`git ls-files -co --exclude-standard` 对比):start-electron 6243 个、hermes-agent 8419、AI-For-Beginners 12366、openclaw 17657、codex 5395 —— 逐条一致;deepseek-harness 差 1 条(`.claude/skills` 是指向目录的符号链接,我们有意不列);raycast-extensions 用了 sparse checkout,索引里 9 万条不在盘上,我们只列盘上的 25 个。

## 3. 挑选(@文件)

`query` 给了就走列表挑选(`picking.md`,经 `api.pick.match`):**文件名挑得中的排在只有整条路径挑得中的前面**(VS Code 快速打开的做法:打 `main` 先出 `src/main.ts`,再出 `main/src/foo.ts`);两组里各按命中档、匹配分、命中靠前、短、字典序排。命中位置 `match.ranges` 一律是整条路径里的(文件名命中的加上目录那一段的长度)。查询里带 `/` 时文件名不可能命中,直接挑整条路径。不给 `query` 按路径字典序给前 `limit` 个。

## 4. 缓存与失效

文件表按会话记着的工作目录缓存,同时最多 8 个目录:

- **5 秒内复用**(`WORKSPACE_FILES_TTL_MS`):打字挑文件时每个键都是同一张表,不重扫;外面(编辑器、终端)新建删除的文件最多 5 秒后出现。
- **这个工作目录上任何一个会话的一轮结束就作废**(扩展 observe `settle`):AI 刚写的文件下一次挑就有。
- **`refresh: true` 当场重扫**。
- 同一个目录同时只扫一遍,后来的请求等同一次。

不监听文件:macOS 上 `fs.watch` 刚建好时会丢事件(backlog B31),大目录还要一大把句柄;按时间与按事重扫简单可靠,和 A-5 git 的「每轮结束与手动刷新」同一个思路。

## 5. 读文本、图片、附件

- **路径规矩**:`path` 相对工作目录或是绝对路径;先按字面看不出工作目录(`../`、外面的绝对路径直接 `OUTSIDE_WORKDIR`,不管存不存在),再解开符号链接看真路径还在工作目录里(链到外面的也是 `OUTSIDE_WORKDIR`);目录答 `NOT_A_FILE`,没有答 `FILE_NOT_FOUND`。`.gitignore` 里的文件照样读得到(读是用户在界面上点的,不是 AI)。
- **文本**:前 8KB 里有 0 字节就算二进制(和 `read` 工具同一条规矩;认得出的图片也算),答 `NOT_TEXT`;按 UTF-8 解,最多给前 256KB(`truncated`,`bytes` 是总字节数),截在半个字上时去掉那半个字。
- **图片**:按文件头认 png / jpeg / gif / webp(扩展名不算数,和附件同一张表),别的答 `NOT_AN_IMAGE`(svg 是文本,用 `read`);超过 32MB(和附件上限一样)答 `TOO_LARGE`。
- **附件预览**:和模型看附件时(`session/session-attachment-resolve.ts`)同一条路径规矩 —— 按附件记录里的绝对路径读,不要求在工作目录里(用户当时选的路径、或存进会话 `files/` 的那份),所以 chat 会话也能预览。按记录的 mime 分:图片与 PDF 答 `data`,别的是文本;`changed` 是发送之后改过(字节数或 sha256 对不上,模型那边同样会说「在发送后被改过」);文件没了答 `ATTACHMENT_FILE_GONE`。只认用户消息的附件,删了的消息与模型的回答答 `MESSAGE_NOT_FOUND`。

## 6. 核心改了什么

扩展不许 import `node:fs`(`extension-gate`),所以扩展文件接口 `api.files` 补了四个通用的只读原语(`extension/extension-files.ts`):`readHead(file, limit)`(只读前几个字节并答总字节数)、`list(dir)`(一层目录:名字与 file / directory / symlink / other)、`stat(file)`(跟着链接答种类、字节数、修改时间)、`realpath(file)`。读不到一律答 `null`。笔记(`notes.md` N-1)要的「列目录」就是这一个。核心别处没动:契约名册一行、扩展入口转交四个类型。

10-24(U53)再加一个:`api.permissions.sensitiveAreas()` 答一个判断函数 `covers(真路径)`,背后是权限桌那张表(`PermissionDesk.tableFor` + `canRead`,和 AI 的读权限同一张名单、同一份判断),核心交出判断、扩展不抄名单;装配处把权限桌作为一项集合交给扩展宿主。以后笔记库、别的挑选要藏敏感区也用它。

## 7. 性能(10-23,本机,node 24)

`bun run next:workspace-bench`(`scripts/next-gate/workspace-bench.ts`,合成仓库;给目录参数就量真仓库):

| 仓库 | 文件 | 扫一遍 | 首次挑 | 之后每次挑(中位) |
| --- | --- | --- | --- | --- |
| 合成 | 2 万(另有 4 千个被挡掉) | 213ms | 16ms | 1.6–3.9ms |
| 合成 | 10 万(到上限) | 895ms | 51ms | 16ms;文件名与整条路径都挑不中时 126ms |
| start-electron | 6243 | 84ms | 9ms | 0.6–1.2ms |
| openclaw | 17657 | 229ms | 23ms | 1.9–3.4ms |
| AI-For-Beginners | 12366 | 491ms | 15ms | 1.8–4.1ms |

AI-For-Beginners 扫得慢是因为它的 `.gitignore` 是几百条的 Visual Studio 模板,每个文件都要过一遍这些规则(`ignore` 包逐条试正则)。10 万个文件时文件名与整条路径两张表一共 20 万条,超过列表挑选的候选缓存(10 万条,满了整份清),两张表都要用到的查询每次都重新准备候选,所以是 126ms;只用到文件名那张表的查询仍是 16ms。

## 8. 档位严格先于分数,在英文为主的仓库里是什么样(P-1 第 1 点的真数据)

start-electron(6244 个文件,只有一个中文文件名 `docs/一事系统—流程图与架构图.tldraw`)里打这个文件的拼音:

| 查询 | 命中 | 这个文件排第几 | 如果只看整条路径的分数 |
| --- | --- | --- | --- |
| `ysxt`(一事系统) | 58(原字 57) | 5 | 1 |
| `yslct` | 23 | 4 | 3 |
| `jgt`(架构图) | 30 | 17 | 11 |
| `lct`(流程图) | 1543 | 938 | 517 |
| `lctyjgt` | 1 | 1 | 1 |
| `jiagoutu`(全拼) | 1 | 1 | 1 |

看得出两件事:① 「文件名挑中的排前」把它从路径里东一个西一个的原字命中里捞了出来(`ysxt` 排第 5:前 4 个是文件名里原字命中的,后面 53 个只在整条路径里命中);② 三个字母的首字母在英文仓库里本来就满地都是,就算不分档只看分数,`lct` 也排到 517 —— 埋住它的主要是命中太多,不是分档。多打几个字母(`lctyjgt`)或打全拼(`jiagoutu`)立刻只剩它一个。所以建议仍保持严格分档(P-1 §8 第 1 条),不为它改排序。

## 9. 我定的、要用户拍的

1. **永远跳过的名单**:`.git`、`.hg`、`.svn`、`node_modules`、`__pycache__`、`.venv`、`.DS_Store`。`dist` / `build` 这类不在名单里(它们通常已经写进 `.gitignore`;有的仓库里它们是源码)。**推荐保持**。
2. **已跟踪的文件照列**(读 git 索引):和 git 一致。代价是多一个读索引的小模块(约 80 行)。**推荐保持**。
3. **不认 git 的全局忽略文件与仓库配置里的 `core.ignorecase`**:前者在用户家目录的 git 配置里,后者按平台缺省。**推荐保持**,真遇到再加。
4. **文件名挑中的排在只有路径挑中的前面**(VS Code 的做法,§3)。**推荐保持**。
5. **缓存 5 秒 + 每轮结束作废 + `refresh`**,不监听文件:编辑器里新建的文件最多 5 秒后才挑得到。**推荐保持**;嫌慢就把 5 秒调小(扫一遍 6 千个文件约 80ms)。
6. **读文本超过 256KB 截断给前面,图片超过 32MB 直接拒**(截一半的图片没用)。**推荐保持**。
7. ~~`.gitignore` 里的文件照样读得到;工作目录设成家目录时 `~/.ssh` 这类也列得出、读得到~~ —— 10-24 用户拍定(U53):挑选不列敏感区,按路径照样读得到,见 §2 的「敏感区不列」;`.gitignore` 里的文件仍然读得到。
8. **附件预览只认用户消息的附件**,通知(`send_file` 发回来的文件)里的附件不在这一笔。**推荐等界面做通知卡时再加**(同一个接口多认一种 id)。
9. **svg 不算图片**(它是文本,可能带脚本),用 `read` 读。**推荐保持**。

## 10. 编程目录清单(10-24,U58)

新会话列表的编程模式按工作目录分组(一个目录一组);用户可以手动加一个目录(没有会话也显示)、从列表移除一个目录(只是不显示,不删会话)。这份清单记在后端、按空间分。CLI 由契约生成:`onething-next workspace codingDirs spaceId=default`、`workspace addCodingDir path=/abs/dir`、`workspace removeCodingDir path=/abs/dir`。

| 契约 | 入参 | 答 |
| --- | --- | --- |
| 查询 `codingDirs` | `spaceId?`(缺省 `default`) | `items`:`{ path, addedAt, sessions, activeAt }` |
| 命令 `addCodingDir` | `spaceId?`、`path` | 加完的整份 `items` |
| 命令 `removeCodingDir` | `spaceId?`、`path` | 移除后的整份 `items` |

**清单怎么算**:用户手动加的目录 + 这个空间里有会话的工作目录 − 移除时记成隐藏的。算数的会话是没删、没归档的 coding 与 project 会话;项目里的线程(跟项目同一个目录)与 chat 会话不算。路径按绝对路径归一(`path.resolve`:去掉结尾的 `/` 与中间的 `.` / `..`,不解符号链接),所以 `/a/b` 与 `/a/b/` 是同一个目录,一个会话的工作目录写成哪种都归到同一组。每项带 `addedAt`(手动加的时刻,不是手动加的为 `null`)、`sessions`(这个目录里算数的会话个数)、`activeAt`(这些会话最近一次更新与 `addedAt` 里大的);按 `activeAt` 新的在前、同时的按路径排 —— 这是缺省次序,界面要别的排法自己排。

**加**:必须是存在的目录的绝对路径(`DIR_NOT_ABSOLUTE` / `DIR_NOT_FOUND`,`~` 与相对路径由客户端解析);解开符号链接后落在权限表敏感区里的拒(`DIR_SENSITIVE`,和 §2 挑选不列、AI 的读权限同一张表,经 `api.permissions.sensitiveAreas()`,本后端的 store 也在里面);同一个目录加两次只算一次(`addedAt` 记第一次的);之前记成隐藏的加回来就不再隐藏。

**移除**:手动加的拿掉;这个目录里还有算数的会话时,记成隐藏并**记下此刻这个目录里有哪几个会话**。隐藏只管这几个:之后这个目录里出现不在这几个里的会话 —— 新建的、`setWorkdir` 换进来的、取消归档的 —— 这个目录就又出现了,不用谁去「取消隐藏」(没有观察账本的监听、没有先后竞态:隐不隐藏是每次查询时从清单文件与会话卡片算出来的)。目录在磁盘上没了也能移除;不在清单里的移除照样答,不报错。

**存在哪**:空间自己的扩展文件 `spaces/<id>/ext/workspace/truth/coding-dirs.json`(`api.storage.in(spaceId)`,形状 `{ added: [{ path, addedAt }], hidden: [{ path, sessions }] }`),不用 `scope: 'space'` 的设置节。理由:① 它是用户在列表上一下下点出来的数据,不是一个有缺省值、在设置页里调的偏好;设置节会被设置页列出来、每次改都发 `settings.changed`,还要写迁移;② 扩展文件按空间的规矩正合用:删空间随 `spaces/<id>/` 一起删,复制空间不拷(新空间从空清单起,和它的会话一样是空的),空间没开或正在删时读写答 `SPACE_NOT_FOUND`。同一个空间的加与移除在扩展里排队一个一个做(读 → 改 → 写),不会两次写互相盖掉;没变就不写。

**为什么放在 `workspace` 扩展**:它已经是「会话工作目录」这件事的家(列文件、读文件、环境块的 workdir)和界面用的那份契约,也已经拿着敏感区判断;核心封板(`gates.md` 的 core-size),新能力不进核心;另立一只扩展要多一份契约、名册一行,而它的全部知识(工作目录、敏感区)都和这只重复。

**我定的**(用户可感知,按保守的来,可改):① 归档的会话不让目录出现(编程模式缺省不列归档会话,只有归档会话的目录会是一个空组);② 换工作目录换进来的、取消归档的会话也让隐藏的目录重新出现(不只「新建」),免得一个会话挪进隐藏的目录后在侧栏里找不到;③ 路径只做字面归一,不解符号链接(会话的工作目录也是字面存的,解了反而对不上);④ 缺省次序按 `activeAt`。
