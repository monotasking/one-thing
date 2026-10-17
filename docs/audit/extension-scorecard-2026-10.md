# 扩展性试车成绩表(S1)

由 `bun run next:scorecard` 从提交历史生成(标题带 `[Tn]` 的提交算题目,标题以「(S1-x 原语)」收尾的提交算为试车补的原语);`--check` 由 `next:gate` 跑,与历史不一致就红。每题记三个数:功能目录外动了哪些文件、核心改了几行、加了什么原语(原语单独一表)。审的规矩(排期 S1-e):题目要改核心且不是「加原语」,回 S0 改骨架。

## 题目

| 题 | 提交 | 扩展目录内 | 功能目录外动了 | 核心改了 |
| --- | --- | --- | --- | --- |
| T3 | `350da493e` 花费读数扩展 | `cost` `fake-provider` +141/−1 | `apps/cli-next/src/cli-next-generated.ts` +3/−3<br>`extensions/builtin-extensions.ts` +2/−0<br>`contract/__tests__/contract-define.test.ts` +3/−3<br>`contract/contract-roster.ts` +5/−0<br>`contract/cost.ts` +36/−0<br>`skills/feature/feature-descriptions.json` +3/−2<br>`skills/feature/feature-map.md` +4/−2 | 0 行 |
| T4 | `0283129f4` 自动标题扩展 | `auto-title` +105/−0 | `extensions/builtin-extensions.ts` +2/−0<br>`session/__tests__/session-world.ts` +3/−1<br>`skills/feature/feature-map.md` +1/−0 | 0 行 |
| T1 | `96abdd858` 自动翻译扩展 | `translate` +120/−0 | `extensions/builtin-extensions.ts` +2/−0<br>`contract/contract-roster.ts` +2/−1<br>`contract/translate.ts` +30/−0<br>`skills/feature/feature-descriptions.json` +3/−2<br>`skills/feature/feature-map.md` +3/−1 | 0 行 |
| T2 | `f4f88bf84` 工具前审查扩展 | `tool-review` +128/−0 | `extensions/builtin-extensions.ts` +2/−0<br>`skills/feature/feature-map.md` +1/−0 | 0 行 |
| T5 | `ae45411a4` 上下文压缩扩展 history-compact | `history-compact` +153/−0 | `extensions/builtin-extensions.ts` +2/−0<br>`session/__tests__/session-run.test.ts` +27/−0<br>`session/session-model-view.ts` +31/−5<br>`skills/feature/feature-map.md` +2/−1 | +31/−5:`session/session-model-view.ts` |
| T7 | `f80a5f349` agent 定义扩展 | `agent` +222/−0 | `extensions/builtin-extensions.ts` +2/−0<br>`contract/agent.ts` +41/−0<br>`contract/contract-roster.ts` +2/−1<br>`skills/feature/feature-descriptions.json` +3/−2<br>`skills/feature/feature-map.md` +3/−1 | 0 行 |
| T12 | `768e66c91` Anthropic Messages 协议类进核心 | (核心笔) | `extension/extension.ts` +2/−2<br>`provider/__tests__/provider-anthropic-messages.test.ts` +95/−0<br>`provider/provider-anthropic-messages.ts` +162/−0<br>`provider/provider.ts` +2/−0<br>`skills/feature/feature-map.md` +2/−2 | +166/−2:`extension/extension.ts`、`provider/provider-anthropic-messages.ts`、`provider/provider.ts` |
| T12 | `8ff0e3246` Claude 服务商扩展 | `claude` +60/−0 | `extensions/builtin-extensions.ts` +2/−0<br>`skills/feature/feature-map.md` +1/−0 | 0 行 |
| T13 | `01958e53e` stdio 子进程演练扩展 stdio-probe | `stdio-probe` +58/−0 | `skills/feature/feature-map.md` +3/−0 | 0 行 |
| T14 | `9a28b21b1` Worker + derived 存储演练扩展 word-index | `word-index` +93/−0 | `__tests__/backend-next-import-side-effect-free.test.ts` +1/−1<br>`scripts/next-gate/extension-gate.mjs` +2/−2<br>`scripts/next-gate/lib/next-structure.mjs` +1/−1 | 0 行 |
| T15 | `324fe0c46` requires 宿主能力演练扩展 speech-probe | `speech-probe` +41/−0 | 无 | 0 行 |
| T5 | `20a038b7f` 请求拼装第 4 笔 压缩重写 | `history-compact` +227/−75 | `docs/design/rewrite-2026-10/handoff.md` +1/−0<br>`docs/design/rewrite-2026-10/request-composition.md` +2/−2<br>`docs/design/rewrite-2026-10/schedule.md` +1/−1<br>`extension/__tests__/extension-host.test.ts` +17/−0<br>`extension/extension-host.ts` +2/−0<br>`skills/feature/feature-map.md` +2/−2 | +2/−0:`extension/extension-host.ts` |

题目提交 12 笔,核心改动合计 +199/−7。

## 为试车补的原语(核心改动,单独审)

| 提交 | 动了 |
| --- | --- |
| `4847b4658` 入门层原语 | `__tests__/backend-next-extension-api.test.ts` +44/−0<br>`backend.ts` +4/−1<br>`extension/extension-api.ts` +99/−7<br>`extension/extension.ts` +1/−1<br>`provider-call/provider-call-registry.ts` +5/−1<br>`session/session-commands.ts` +5/−1<br>`session/session-sessions.ts` +24/−2 |
| `411579277` 子进程与 Worker 原语 | `backend.ts` +6/−2<br>`extension/extension-api.ts` +37/−0<br>`extension/extension.ts` +2/−1<br>`package.json` +1/−0<br>`process/__tests__/process.test.ts` +35/−0<br>`process/process.ts` +139/−0<br>`scripts/next-gate/extension-gate.mjs` +2/−2<br>`skills/feature/feature-descriptions.json` +2/−1<br>`skills/feature/feature-map.md` +2/−1 |
