# 新后端的门(`scripts/next-gate/`)

代码里没有注释(U19),所以每道门判什么、为什么、怎么用,写在这里。`bun run next:gate` 先跑每道门的 `--self-test`
(门在脏夹具上会红、在干净夹具上会绿),再真判;任何一步非零整体红。`bun run next:check` 透传 `--list` 打全表不判。
门红时打出的最后一行「规矩」就是修法,agent 照它改,不加豁免。

| 门 | 判什么 | 为什么 |
| --- | --- | --- |
| `core-gate` | 核心(`packages/backend-next` 里 `extensions/` 之外的非测试文件)不 import `extensions/**`(相对路径、包说明符、只引类型都算);字符串字面量里不出现任何已登记扩展的 id(id 从 `extensions/` 子目录名现读),含 `ext/<id>/`、`ext:<id>`;注释不算。进程入口 `*-standalone-main.ts` 除外:它按路径接线,把名册交给 `assembleBackend` | 核心零功能名(v3 §2.5);没有豁免名单,重写从空白开始 |
| `stage-gate` | `stages.transform('<阶段>')` / `stages.observe('<阶段>')` 只许出现在那个阶段的原语文件里(表在脚本顶部 `STAGE_HOME`:environment → `session/session-environment.ts`,setup / settle → `session/session-run.ts`,view → `session/session-model-view.ts`,request.* / part.* → `provider-call/provider-call-stream.ts`,toolCall.* → `toolkit/toolkit-runner.ts`);阶段名必须是字面量(`extension/` 目录除外,宿主自己实现这两只方法);执行体文件(`*-executor.ts`、`session/session-local-loop.ts`)零 `stages.` | 阶段由原语发,不由循环发(U6);换执行体不影响挂在阶段上的功能 |
| `name-gate` | 四个新包(后端、契约、客户端 SDK、CLI)N1 包内文件名唯一(含 `.d.ts`);N3 没有 `index.ts`;N4 泛名(index / types / utils / helpers / service / manager / runtime / registry / store / core / common / misc)不单用;N2 功能名打头只判后端包:功能目录里是功能名、包根是 `backend`、`http-server/` 是 `http-server`、`extensions/<id>/` 是 `<id>`、名册是 `builtin-*`;契约包不判 N2(一只扩展一份契约,文件名就是 id) | 一发即中(U12):按文件名搜只出一个结果 |
| `entry-gate` | 核心非测试文件:相对 import 不出包;功能内只引兄弟、不引自家入口;包根与 `http-server/` 引功能只许 `<功能>/<功能>.ts`;包说明符 `@onething/backend-next/<子路径>` 必须是 exports 精确键且指向功能入口或包根文件;进程入口(`*-standalone-main.ts`,S1-d 起也包括 Worker 入口 `*-worker.ts`)不被任何文件 import。功能之间**必须**走包说明符,相对路径跨功能目录就红 | R5 一个功能能单独读懂;只经入口 |
| `extension-gate` | `extensions/<id>/` 的非测试文件:相对路径不出自己的目录(例外:`import type` 别的扩展的入口 `../<other>/<other>-extension.js`);`@onething/backend-next/*` 只许 `@onething/backend-next/extension`;`@onething/contract/*` 与 npm 包放行;每只扩展目录必须有入口 `<id>-extension.ts`。S0-2 加:零 `node:child_process`、零 `node:fs` 写调用;S1-d 加:零 `node:worker_threads`(子进程经 `api.process.spawn`、Worker 经 `api.process.worker`),例外是扩展自己的 Worker 入口 `*-worker.ts`,它就是跑在 Worker 里的那份代码 | 扩展只经 api 碰核心(v3 §2.5) |
| `old-import-gate` | 新世界(`packages/backend-next`、`packages/contract`、`packages/client-next`、`apps/cli-next`)全部文件零引旧世界(`@onething/backend`、`@shared/*`、相对路径进 `packages/backend/` 或 `packages/shared/`);契约包非测试文件只引自己 + `@onething/contract/*` + `zod`;后端包不引 `@onething/backend-client`;客户端 SDK 与新 CLI 不引 `@onething/backend-next`(只经契约说话);旧世界(`packages/backend`、`packages/shared`、`apps/cli`、`apps/desktop-react`)零引 `@onething/backend-next` / `@onething/contract` | S4 之前两边互不认识;契约包是线上名字与形状的家 |
| `assembly-gate` | 两个新包的非测试文件里零顶格 `let` / `export let` | 没有全局当前实例(v3 §7.5);状态在首次用到时经 `const` 持有器建,或挂在 `Backend` 实例上 `own()` |
| `trust-gate` | 用 `tsconfig.next.json` 的选项经 TypeScript API 检查夹具 `trust-gate/trust-fixture.ts`:user 档 `transform('view')` / `observe('view')`、environment 写 `executor` / `systemPrompt`、turnSetup 写 `reject` / `override.systemPrompt` 九条都必须报错(`@ts-expect-error` 全中),builtin 同样的写法不报错;自检去掉一条断言要红、把档位类型在内存里放开后九条全部落空 | 第三方扩展的档位裁剪(v3 §3.7)在类型上兑现,不靠作者自觉;运行期另有一层(登记 view 抛错、写不开放的格子整只补丁作废) |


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

红了怎么办:门里没有豁免名单,也不加。先按交接 §8 与 `skills/feature/SKILL.md` §2b 那张表判它能不能是扩展;能,就挪进 `extensions/<id>/`。真要核心的一笔(通用原语或阶段字段,交接 §12.5 的边界之内),回排期 `schedule.md` 改表、写明为什么,批了之后再 `--write-baseline`,与那一笔一起提交。不许为了过门把基线手改大。

**功能地图** `bun run next:feature-map`(`feature-map.mjs`):从代码现读生成 `skills/feature/feature-map.md`(核心功能的入口导出名与测试名、扩展清单的 description、契约文件与记录类型、门与命令);`--check` 由 `next:gate` 跑,与代码不一致就红;`feature-descriptions.json` 缺某个核心功能或契约文件的一句话也红。

**成绩表** `bun run next:scorecard`(`scorecard.mjs`):从提交历史生成 `docs/audit/extension-scorecard-2026-10.md` —— 标题带 `[Tn]` 的提交算题目,每题记扩展目录内外各动了什么、核心改了几行;标题以「(S1-x 原语)」收尾的提交算为试车补的原语,单独一表;`--check` 由 `next:gate` 跑,与历史不一致就红(S1-e)。

**演练** `bun run next:drill`(`extension-drill.mjs`):在当前 HEAD 开临时 worktree,把主检出里新世界路径下未提交的改动镜像进去并打一个基底提交(不碰主分支),放进 `extensions/drill-noop/`(模板在 `extension-drill/drill-noop/*.txt`)并在名册加一行,断言:动到的文件恰好是扩展目录与名册、`tsc -p tsconfig.next.json` 零错、`next:gate` 的门全绿(封板基线 `docs/audit/core-size-baseline-2026-10.json` 未提交时也一并镜像)。worktree 的 `node_modules` 逐项软链主检出的,`@onething/backend-next` 与 `@onething/contract` 指回 worktree 自己的目录。

**冒烟** `bun run next:ledger-smoke`(`ledger-smoke.ts`,bun 直接跑):子进程写两万条记录后被 `SIGKILL`,重开后 seq / 长度 / 消息数对、打出读加折耗时;子进程边写边被 `SIGKILL`,重开后 seq 连续、还能追加。

**命令沙箱真机门** `bun run next:sandbox`(`sandbox-gate.ts`,bun 直接跑;**不在 `next:gate` 里**,macOS 必跑,Linux 有 `bwrap` / `socat` / `rg` 时跑、没有就打一行 skipped 退 0,别的平台 skipped):用产品自己的 `startOsSandbox` 起真的 `@anthropic-ai/sandbox-runtime`,把产品的 `PermissionDesk` 与 `Toolkit` 原样接上,经 `runBatch` 跑真 `bash`,证 `permission.md` §7 第 12 条 —— 普通模式下一张卡也不出;工作目录外的写被拒、违规记录写着那个路径并提示可以带 `outsideSandbox` 重跑;敏感区(`~/.ssh`、`~/.onething*` 前缀)读不到;工作目录里能读写、表外不敏感的文件读得到、`TMPDIR` 指本会话临时目录且写得进;工作目录虽然可写,`.git/hooks` 里写不进钩子;`allowLocalBinding` 下命令连得上门在 `127.0.0.1` 起的服务;违规记录各归各的工具调用(commandId 是 `runId:工具调用 id`)。门里的家目录、store、系统临时目录、工作目录全是它自己建的临时目录,**绝不碰真的 `~/.ssh` 与家目录**;不连外网。开头先跑几条热身命令,等 macOS 的 `log stream` 接上(第一次违规记录带回来才算)。升 srt 版本(`packages/backend-next/package.json` 钉死 `0.0.81`)要重跑这道门。

`test:next` 与 `next:smoke` 在任何机器上结果一样:装配不传 `sandbox`(或传 `'off'`)就没有沙箱,普通模式的 `bash` 每条都问;单测用假沙箱(`permission/__tests__/permission-sandbox-fake.ts`)走同一个接口;进程入口 `backend-standalone-main.ts` 缺省起真沙箱,环境变量 `ONETHING_NEXT_SANDBOX=off` 关掉 —— `next:smoke` 与 CLI 的单测都这样设。

**共用库** `lib/next-structure.mjs`:列文件、认归属(功能 / 扩展 / 包根 / `http-server`)、读 import(TypeScript 扫描器抹掉注释后正则,`import type` 单独标记,动态 `import()` 也算)、相对说明符解析、字符串字面量枚举、`report` 统一出口、`withFixture` / `expectHits` 自检夹具。不建类型检查器:新包从第一天按「只经入口、只写字面量阶段名」写,正则够用。`core-size` 是唯一的例外:判「导出的是不是 class」要跟着转出找到声明,它自己建一个只装本仓文件的 TypeScript 程序(npm 包与 lib 不装,一次不到半秒)。目录不叫 `scripts/gate-*/`,旧 entry 门把那一类当被测产物进程入口。
