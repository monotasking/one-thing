# 新后端的门(`scripts/next-gate/`)

代码里没有注释(U19),所以每道门判什么、为什么、怎么用,写在这里。`bun run next:gate` 先跑每道门的 `--self-test`
(门在脏夹具上会红、在干净夹具上会绿),再真判;任何一步非零整体红。`bun run next:check` 透传 `--list` 打全表不判。
门红时打出的最后一行「规矩」就是修法,agent 照它改,不加豁免。

| 门 | 判什么 | 为什么 |
| --- | --- | --- |
| `core-gate` | 核心(`packages/backend-next` 里 `extensions/` 之外的非测试文件)不 import `extensions/**`(相对路径、包说明符、只引类型都算);字符串字面量里不出现任何已登记扩展的 id(id 从 `extensions/` 子目录名现读),含 `ext/<id>/`、`ext:<id>`;注释不算。进程入口 `*-standalone-main.ts` 除外:它按路径接线,把名册交给 `assembleBackend` | 核心零功能名(v3 §2.5);没有豁免名单,重写从空白开始 |
| `stage-gate` | `stages.transform('<阶段>')` / `stages.observe('<阶段>')` 只许出现在那个阶段的原语文件里(表在脚本顶部 `STAGE_HOME`:settings / memory → `session/session-task.ts`,setup / settle → `session/session-run.ts`,view → `session/session-model-view.ts`,request.* / part.* → `provider-call/provider-call-stream.ts`,toolCall.* → `toolkit/toolkit-runner.ts`);阶段名必须是字面量(`extension/` 目录除外,宿主自己实现这两只方法);执行体文件(`*-executor.ts`、`session/session-local-loop.ts`)零 `stages.` | 阶段由原语发,不由循环发(U6);换执行体不影响挂在阶段上的功能 |
| `name-gate` | 四个新包(后端、契约、客户端 SDK、CLI)N1 包内文件名唯一(含 `.d.ts`);N3 没有 `index.ts`;N4 泛名(index / types / utils / helpers / service / manager / runtime / registry / store / core / common / misc)不单用;N2 功能名打头只判后端包:功能目录里是功能名、包根是 `backend`、`http-server/` 是 `http-server`、`extensions/<id>/` 是 `<id>`、名册是 `builtin-*`;契约包不判 N2(一只扩展一份契约,文件名就是 id) | 一发即中(U12):按文件名搜只出一个结果 |
| `entry-gate` | 核心非测试文件:相对 import 不出包;功能内只引兄弟、不引自家入口;包根与 `http-server/` 引功能只许 `<功能>/<功能>.ts`;包说明符 `@onething/backend-next/<子路径>` 必须是 exports 精确键且指向功能入口或包根文件;进程入口(`*-standalone-main.ts`,S1-d 起也包括 Worker 入口 `*-worker.ts`)不被任何文件 import。功能之间**必须**走包说明符,相对路径跨功能目录就红 | R5 一个功能能单独读懂;只经入口 |
| `extension-gate` | `extensions/<id>/` 的非测试文件:相对路径不出自己的目录(例外:`import type` 别的扩展的入口 `../<other>/<other>-extension.js`);`@onething/backend-next/*` 只许 `@onething/backend-next/extension`(搬到扩展协议上的引 `@onething/extension-sdk`);`@onething/contract/*` 与 npm 包放行;每只扩展目录必须有入口 `<id>-extension.ts`。S0-2 加:零 `node:child_process`、零 `node:fs` 写调用;S1-d 加:零 `node:worker_threads`(子进程经 `api.process.spawn`、Worker 经 `api.process.worker`),例外是扩展自己的 Worker 入口 `*-worker.ts`,它就是跑在 Worker 里的那份代码 | 扩展只经 api 碰核心(v3 §2.5) |
| `old-import-gate` | 新世界(`packages/backend-next`、`packages/contract`、`packages/client-next`、`apps/cli-next`)全部文件零引旧世界(`@onething/backend`、`@shared/*`、相对路径进 `packages/backend/` 或 `packages/shared/`);契约包非测试文件只引自己 + `@onething/contract/*` + `zod`;后端包不引 `@onething/backend-client`;客户端 SDK、扩展 SDK(`packages/extension-sdk`)与新 CLI 不引 `@onething/backend-next`(只经契约说话);旧世界(`packages/backend`、`packages/shared`、`apps/cli`、`apps/desktop-react`)零引 `@onething/backend-next` / `@onething/contract` | S4 之前两边互不认识;契约包是线上名字与形状的家 |
| `retired-name-gate` | 新世界四个包与 `apps/desktop-react/src` 里(测试也算)不再出现已经去掉的名字,表是脚本顶部的 `RETIRED`,每条写着改用什么。第 6 期删的:契约 `background` 与 `backgroundContract`、信号 `background.output`、`BackgroundCommands` / `BackgroundCommandFact`、`BASH_DEFAULT_TIMEOUT_SECONDS`、bash 参数里的 `timeout` / `background`(改用进程表的 call 行、`read #号`、`wait`;只认 `args: { command: … }` 这种写法,shell 的 `&` 叫 background 不算)。第 5 期删的:工具 `history_read`(读主聊天改用 `read #0`,读线程用 `thread_read`)。第 4 期删的:契约命令 `session.setModel` / `setYolo` / `setWorkdir`(改用 `session.configure`;桌面自己的接口叫 `setWorkdir` 的不算),以及非测试代码里再写旧记录 `session/model-changed` / `yolo-changed` / `workdir-changed`。第 3 期删的会话环境那一组:`SessionEnvironment`、`session-environment`、`environment-changed`、`environmentSources`、`session.queries.environment`、`api.environment`、阶段 `environment`。账本里的 `environmentHash`、`run/start.environment` 不算:旧账本要一直读得懂 | 一次换干净,不同时留两套(`task-model.md` §9);以后每期删掉的名字加进表里 |
| `sys-gate` | 继承 `Tool` / `FileTool` 的类(隔几层都算)所在的文件,加上它们经相对路径引到的非纯类型文件:不许引 `node:fs`、`node:child_process`、`node:net`、`node-pty`、`@onething/backend-next/process`,不许直接调全局 `fetch`;工具类里不许有 `effects` 成员。一只工具都没找到也红。只引类型不算;经包说明符引到的别的功能不往里追;扩展自己的后台工作(不是工具用到的文件)不在此列 | 工具只经 `ctx.sys` 碰外面,准不准才能在动手那一刻判(`task-model.md` §6.1) |
| `extension-api-gate` | 扩展的接口文档 `extensions/external/external-api*.md` 和代码一致。① `ExtensionDefinition` 与 `ExtensionApi` 的每一格都归了块,或在 `extension-api-topics.json` 的 `notPublic` 里;每块单独编译得过;写出来的类型倒过来和真接口逐格比(有没有、能不能不给、收什么、返回什么);不许有 `any`。② 每一格都在手写的 `external-api-notes.md` 里有一句说明,或列在那一节的 `plain`(看名字就懂)里;说明里有而接口没有的也红;每块、每个时机都要有规则。③ 重新生成和提交的逐字相同。④ 接口文档与造扩展的说明里每段 `ts` 例子都是一整只扩展、类型都对(真启动那一半在 `extensions/external/__tests__`)。红了:归块改 `extension-api-topics.json`,缺说明改 `external-api-notes.md`,然后跑 `bun run next:extension-api` | AI 写扩展只看这份文档,漏一格它就只能猜或去翻源码(`extension-api-doc.md`) |
| `assembly-gate` | 两个新包的非测试文件里零顶格 `let` / `export let` | 没有全局当前实例(v3 §7.5);状态在首次用到时经 `const` 持有器建,或挂在 `Backend` 实例上 `own()` |


## 核心封板 `core-size`

`bun run core:size`(`core-size.mjs`,也在 `next:gate` 里):S2-d 起核心封板 —— 此后 S3 的每一笔都在 `extensions/<id>/`(加一只扩展 = 它的目录 + 一份契约 + 名册一行),核心不再长新名词。这道门把封板点的核心尺寸记成基线 `docs/audit/core-size-baseline-2026-10.json`(形状 `{ features: { <目录>: { lines, classes } }, rootLines, contractLines, totalLines }`),之后每次对着它判。初值量的是 S2-c 第一段(`af1a0397c`)那个 HEAD。

量什么:

- **核心的范围**:`packages/backend-next/` 下 `extensions/`、`__tests__/` 之外的每个目录(`http-server/` 也算一个);包根的散文件(`backend.ts` 这些)算一块「包根文件」;`packages/contract/` 里的核心契约算一块,文件名是某个扩展 id 的 `<id>.ts` 不算(一只扩展一份契约,它属于扩展,S3 每加一只扩展都会多一份)。测试、`__fixtures__`、`.d.ts` 都不算。
- **class**:每个核心目录的入口 `<功能>/<功能>.ts` 导出的、解析下来是 class 的名字。用 TypeScript 程序加类型检查器跟别名,不用正则:`export class`、`export { A, B as C } from`、多级转出、先 import 再 `export { A }`、只引类型的 `export type { A }` 都认;经包说明符转出别的功能的 class 也记在这个入口名下 —— `extension` 入口转交给扩展的 `Provider` / `Tool` 一族,就是扩展能碰到、能继承的核心类,那份清单变了也该被看见。
- **行数**:非测试源码的非空行。

红的三条:

1. 有一个核心目录不在基线里 → 「核心多了一个功能目录 X:S2-d 之后核心封板,新能力进 extensions/,要加核心功能先回排期改表」。
2. 某个入口导出的 class 名不在基线那一行里 → 「X 的入口多导出了 class Y:」加同样的话。
3. 行数:某个核心目录(包根文件、核心契约这两块同样)超过基线的 1.2 倍,或核心总行数(全部目录 + 包根 + 核心契约)超过基线的 1.1 倍 → 打出是哪一块、现在几行、上限几行、超了几行、比基线涨了百分之几。

不红的:class 少了、目录没了、行数减少,只打一行 `[core-size] ok — 比基线小:…` 提示可以收紧。

为什么:class 是核心名词的单位(`Session`、`Run`、`Provider`、`Tool` ……),多一只就是核心多了一个概念,这正是封板要拦的;目录同理。行数是兜底:不加 class 也能往核心里塞一个功能(一只大函数、一张表),每块 1.2 倍、总数 1.1 倍给修 bug 与小原语留了余量,超了说明长出来的已经不是修补。

收紧:`bun run core:size --write-baseline` 按当前代码重写基线,和让核心变小的那一笔一起提交。`--list`(`next:check` 也会透传)打全表不判:每块行数 / 基线、每个入口的 class 清单。`--self-test` 在夹具上自证:与基线相同 0 处、多一只 class 1 处、多一个目录 1 处、一块超 1.2 倍 1 处、各块都没超但总数超 1.1 倍 1 处、少了 class 加行数减少 0 处且 4 条可收紧。

红了怎么办:门里没有豁免名单,也不加。先按交接 §8 与 `.agents/skills/feature/SKILL.md` §2b 那张表判它能不能是扩展;能,就挪进 `extensions/<id>/`。真要核心的一笔(通用原语或阶段字段,交接 §12.5 的边界之内),回排期 `schedule.md` 改表、写明为什么,批了之后再 `--write-baseline`,与那一笔一起提交。不许为了过门把基线手改大。

**功能地图** `bun run next:feature-map`(`feature-map.mjs`):从代码现读生成 `.agents/skills/feature/feature-map.md`(核心功能的入口导出名与测试名、扩展清单的 description、契约文件与记录类型、门与命令);`--check` 由 `next:gate` 跑,与代码不一致就红;`feature-descriptions.json` 缺某个核心功能或契约文件的一句话也红。

**成绩表** `bun run next:scorecard`(`scorecard.mjs`):从提交历史生成 `docs/audit/extension-scorecard-2026-10.md` —— 标题带 `[Tn]` 的提交算题目,每题记扩展目录内外各动了什么、核心改了几行;标题以「(S1-x 原语)」收尾的提交算为试车补的原语,单独一表;`--check` 由 `next:gate` 跑,与历史不一致就红(S1-e)。

**演练** `bun run next:drill`(`extension-drill.mjs`):在当前 HEAD 开临时 worktree,把主检出里新世界路径下未提交的改动镜像进去并打一个基底提交(不碰主分支),放进 `extensions/drill-noop/`(模板在 `extension-drill/drill-noop/*.txt`)并在名册加一行,断言:动到的文件恰好是扩展目录与名册、`tsc -p tsconfig.next.json` 零错、`next:gate` 的门全绿(封板基线 `docs/audit/core-size-baseline-2026-10.json` 未提交时也一并镜像)。worktree 的 `node_modules` 逐项软链主检出的,`@onething/backend-next` 与 `@onething/contract` 指回 worktree 自己的目录。

**挑选基准** `bun run next:pick-bench`(`pick-bench.ts`,node + tsx 跑,不在 `next:gate` 里、不判):合成 2 万、5 万条路径(8% 的路径段是中文)与 5 千条会话标题,用真拼音读法包跑十个查询,打出首次(准备全部候选)与之后每次挑的中位 / 最慢毫秒数、带 `limit 50` 的毫秒数、命中条数,以及一路挑下来向读法包要了几个字(同一个字只要一次)。只看数字不判,免得机器忙时偶发红;规则与数字的来历在 `picking.md` §6。

**工作区基准** `bun run next:workspace-bench`(`workspace-bench.ts`,node + tsx 跑,不在 `next:gate` 里、不判):在临时目录造 2 万、10 万个文件的合成仓库(另有被 `.gitignore` 与 `node_modules` 挡掉的),打出扫一遍的中位毫秒数、首次挑与七个查询每次挑的中位毫秒数和前 3 条;给目录参数就改量那几个真目录(只读)。数字与来历在 `workspace.md` §7。

**冒烟** `bun run next:ledger-smoke`(`ledger-smoke.ts`,node + tsx 跑,和后端进程同一个运行时,U43):子进程写两万条记录后被 `SIGKILL`,重开后 seq / 长度 / 消息数对、打出读加折耗时;子进程边写边被 `SIGKILL`,重开后 seq 连续、还能追加。

**共用库** `lib/next-structure.mjs`:列文件、认归属(功能 / 扩展 / 包根 / `http-server`)、读 import(TypeScript 扫描器抹掉注释后正则,`import type` 单独标记,动态 `import()` 也算)、相对说明符解析、字符串字面量枚举、`report` 统一出口、`withFixture` / `expectHits` 自检夹具。不建类型检查器:新包从第一天按「只经入口、只写字面量阶段名」写,正则够用。`core-size` 是唯一的例外:判「导出的是不是 class」要跟着转出找到声明,它自己建一个只装本仓文件的 TypeScript 程序(npm 包与 lib 不装,一次不到半秒)。目录不叫 `scripts/gate-*/`,旧 entry 门把那一类当被测产物进程入口。

## 桌面拉起新后端 `gate:backend-next-process`(S4-a)

`bun run gate:backend-next-process`(`scripts/gate-backend-next-process.mjs`,与旧的 `gate:backend-process` 同一套做法,不在 `next:gate` 里):判开关 `ONETHING_BACKEND_NEXT=1` 时桌面拉起的那一份产物能不能独当一面。跑的是 `electron:build` 打出来的 `apps/desktop-react/dist-electron/backend-next.cjs` 与它旁边的两只 wasm;`--build` 改用桌面构建配方导出的同一组函数(`backendNextEsbuildOptions` + `copyBackendNextAssets`)打进门自己的缓存目录,不碰 `dist-electron/`。两个运行时各跑一遍同一份产物:Electron 二进制 + `ELECTRON_RUN_AS_NODE=1`(桌面拉起它的方式)与系统 Node(新 CLI 拉起它的方式,U43);`--runtimes=node` 只跑后一半。

产物与运行时的约定(代码里没有注释,写在这里):

- **打包**:`build-electron.mjs` 的第六个入口,与旧 `backend.cjs` 同一份 esbuild 选项(CJS、`import.meta.url` 替身、`node-pty` external —— 它随旧终端已在 `asarUnpack` 里,运行时 `import('node-pty')` 从 `dist-electron/` 往上找到同一份),运行时不要 tsx。不能进包的只有命令解析的两只 wasm:解析器模块 `toolkit/tools/toolkit-tool-bash-grammar.ts` 交出 `BASH_PARSER_WASM`(包说明符表),构建配方经 tsx 读这张表、按说明符解析出真文件拷到 `backend-next.cjs` 旁边;解析器运行时按同一张表找文件,先找「自己旁边」(打包后就是拷的那份),没有再按包解析(源码里跑时的 node_modules)—— 文件清单只有一处。`dist-electron/**` 整个在 `asarUnpack` 里,打包态旁边那份是真文件。新后端今天没有独立线程入口(唯一的 Worker 在只给测试用的 `word-index` 扩展里,不进内置名册,也就不进包)。
- **`--exit-with-parent`**:进程入口 `backend-standalone-main.ts` 认这个旗子,在描述符 3(`PARENT_LIFELINE_FD`,紧接 stdin / stdout / stderr 的第一格)上开一根父进程交给它的管道,只读、不撑事件循环;读到关闭(父进程怎么退的都一样,被 `kill -9` 也是操作系统关掉那一头)就走与 SIGTERM 同一条收尾路(`shutdown` → `backend.dispose()` → 删发现文件 → 退出码 0)。零轮询、不受进程号复用影响。带了旗子却没有管道(描述符 3 不是管道)不装配,记一行 `parent lifeline is not open`、退出码 1。父进程那一侧的约定:node 与 Electron 都用 `spawn` 的 `stdio[3] = 'pipe'`,拿到的那一头 `unref()`、不读不写、一直留着;桌面那一侧在 `apps/desktop-react/electron/backend-process.ts`(`PARENT_LIFELINE_FD` 同一个号,两个世界不互相 import,对不对得上由这道门跑出来)。SIGTERM / SIGINT 的处理在装配之前就挂上(装配到一半收到也等装配完再走同一条收尾路,不再被缺省动作直接杀掉);收尾结束记一行 `shut down`(带 `ms`)。
- **运行时旗子**:`--use-env-proxy` 放在入口之前,Electron 41 内嵌的 Node 24.14 认它而且生效(这道门 ⓪ 跑出来的),不用换成环境变量 `NODE_USE_ENV_PROXY`。

逐项(每个运行时一遍):

| 项 | 判什么 |
| --- | --- |
| ⓪ | 带 `--use-env-proxy` 的 `fetch https://…` 在门开的假代理上留下 `CONNECT 主机:443`;对照:不带旗子的一条都不留 |
| ① | 门自己当父进程拉起(带两个旗子、管道接在第 3 格):发现文件活着、pid 对得上、拿里面的 token 打得通 `backend.status`(store 是临时目录)、日志 `log/backend.log` 的 `backend ready` 记着 `exitWithParent: true`、进程名 `onething-backend-next` |
| ② | 假服务商发 `bash test -d .`:权限卡带「…以后不问」(`alwaysLabel` 不为 null —— 只有解析器的 wasm 读到了、命令归了类才有);答 always 后结果是 `[exit 0]`;同一工作目录的新会话再跑同一类不出卡。伪终端由 ⑨ 判。门里的后端用临时家目录,不读用户自己的技能 |
| ⑨ | 紧跟 ② 跑(U47 A-4,`terminal.md`):`terminal.open` 在工作目录里起登录 shell(门给后端钉 `SHELL=/bin/sh`)→ 写一行 `echo gate-$((6*7)) $(tty)` → `replay` 读回 `gate-42` 与终端设备名 → `close` 后 shell 进程没了、`list` 空。证的是终端扩展经核心伪终端原语起的 shell 在打包产物、这个运行时下能用 |
| ⑩ | 配一台真的 stdio MCP 服务器,模型在 bash 里跑 `mcp-call`(`task-model.md` §7):启动器、通行证、权限卡在打包后的产物里都通 |
| ③ | SIGTERM:桌面给的宽限(11 秒)内退出、退出码 0、发现文件删掉;细节里打出后端自己记的收尾毫秒数 |
| ④ | 门把自己那一头管道关掉:同一条收尾路退出、退出码 0、发现文件删掉、日志记 `parent lifeline closed` |
| ⑤ | 桌面真用的 `BackendProcess` 拿新后端的自述(`backend-next-profile.ts`)驱动:拉起(不是借来的)→ `kill -9` 重拉(新 pid、新 token,新地址进后端状态、拿它打得通)→「重启」→ `stop()`;每次拉起都接了管道 |
| ⑥ | 驱动被 `kill -9`(模拟桌面被强杀):后端靠管道自己收尾退出、发现文件删掉 |
| ⑦ | 「退出后继续运行」在拉起那一刻开着:不接管道,`leave()` 后驱动退出、后端留着 |
| ⑧ | 进来时已经活着(门先起一台,当作新 CLI 起的):借它、不归这里停、不许「重启」,驱动 `stop()` 之后它还活着 |

纪律:临时 store 与工作目录、`ONETHING_NEXT_CREDENTIALS_KEYRING=file`、假服务商,不开窗,不碰 `~/.onething*`;子进程跑完全部收掉。门里所有子进程的环境摘掉用户的代理变量(⓪ 自己设)与 `NODE_USE_SYSTEM_CA`:后者开着时进程第一次建 TLS 上下文就起一条线程读 macOS 系统证书,Electron 内嵌的 Node 在 trustd 没缓存时要读 3–6 秒,而 `process.exit` 要等这条线程(10-22 用 `sample` 抓到 `CleanupCachedRootCertificates` → `uv_thread_join`),只活几秒的后端量到的就成了 trustd 的时间;产品里的后端活得久,那条线程早读完了。

CI:gates-next 跑 `--build --runtimes=node`(约 15 秒);Electron 那一半在本机跑(Linux 上 Electron 二进制起不起得来没人证过)。本机两半一起约 20 秒。

## MCP 叫法的实测 `scripts/mcp-bench`(不是门,手跑)

一个假的 issue 系统(16 个操作)、12 个任务,用真模型跑,看做对几题、花多少 token。改了 `mcp-call` 的说明或报错之后跑一遍。要花钱。

```bash
DEEPSEEK_API_KEY=… node scripts/mcp-bench/mcp-bench.mjs --repeats 3
```

- 两份代码比着跑:`--code old=<目录> --code new=<目录>`。只跑几题:`--only checklist,triage`。
- 长对话:`--long`,先垫约 2.3 万 token 的日志,统计不算垫的那一轮。没命中缓存的 token 主要看这一档。
- 不花钱地试脚本通不通:`--provider fake --model fake-1 --only list-filter`,任务会判错,这是对的。
- 服务商说余额不足就马上停。

## AI 造工具的实测 `scripts/tool-creator-bench`(不是门,手跑)

真模型造 3 种工具,造完在新会话里用平常的话问,看不用人改能不能跑通(判法见 `tool-skill.md` §9.4)。改了 `skills-tool-creator.md` 或登记的诊断之后跑一遍。要花钱。

```bash
DEEPSEEK_API_KEY=… node scripts/tool-creator-bench/tool-creator-bench.mjs --repeats 5
```

- 不到 13/15 退出码 1。先省着跑:不带 `--repeats` 就是每种 1 遍;只跑一种:`--only tickets`。
- 起后端、发一轮的公用部分在 `scripts/bench/bench-backend.mjs`,`mcp-bench` 也用它。
