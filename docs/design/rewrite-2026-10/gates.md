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

**功能地图** `bun run next:feature-map`(`feature-map.mjs`):从代码现读生成 `skills/feature/feature-map.md`(核心功能的入口导出名与测试名、扩展清单的 description、契约文件与记录类型、门与命令);`--check` 由 `next:gate` 跑,与代码不一致就红;`feature-descriptions.json` 缺某个核心功能或契约文件的一句话也红。

**成绩表** `bun run next:scorecard`(`scorecard.mjs`):从提交历史生成 `docs/audit/extension-scorecard-2026-10.md` —— 标题带 `[Tn]` 的提交算题目,每题记扩展目录内外各动了什么、核心改了几行;标题以「(S1-x 原语)」收尾的提交算为试车补的原语,单独一表;`--check` 由 `next:gate` 跑,与历史不一致就红(S1-e)。

**演练** `bun run next:drill`(`extension-drill.mjs`):在当前 HEAD 开临时 worktree,把主检出里新世界路径下未提交的改动镜像进去并打一个基底提交(不碰主分支),放进 `extensions/drill-noop/`(模板在 `extension-drill/drill-noop/*.txt`)并在名册加一行,断言:动到的文件恰好是扩展目录与名册、`tsc -p tsconfig.next.json` 零错、七道门全绿。worktree 的 `node_modules` 逐项软链主检出的,`@onething/backend-next` 与 `@onething/contract` 指回 worktree 自己的目录。

**冒烟** `bun run next:ledger-smoke`(`ledger-smoke.ts`,bun 直接跑):子进程写两万条记录后被 `SIGKILL`,重开后 seq / 长度 / 消息数对、打出读加折耗时;子进程边写边被 `SIGKILL`,重开后 seq 连续、还能追加。

**共用库** `lib/next-structure.mjs`:列文件、认归属(功能 / 扩展 / 包根 / `http-server`)、读 import(TypeScript 扫描器抹掉注释后正则,`import type` 单独标记,动态 `import()` 也算)、相对说明符解析、字符串字面量枚举、`report` 统一出口、`withFixture` / `expectHits` 自检夹具。不建类型检查器:新包从第一天按「只经入口、只写字面量阶段名」写,正则够用。目录不叫 `scripts/gate-*/`,旧 entry 门把那一类当被测产物进程入口。
