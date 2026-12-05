# Handoff:前端零注释(apps/desktop-react,2026-10-29)

状态:待接手。写这份的会话只做了摸底和量数，**一行代码没改**。

## 0. 一句话

在 `apps/desktop-react` 立一条规矩：代码里不写注释。先立门挡住新注释，再分批清掉已有的注释。注释里有用的知识，清之前搬到名字、测试、门的报错或文档里，不能直接删掉。

## 1. 来历(为什么做)

- 10-28 新界面重写草案 `docs/design/rewrite-2026-10/frontend.md` 把「代码零注释」定为 F7(§5 写了知识放哪,§11 写了 `no-comment` 门)。10-29 重写叫停、回到 `apps/desktop-react`,**用户要求把零注释这条规矩搬到旧壳上**。
- 新后端已经这样做了:U19(`docs/design/rewrite-2026-10/handoff.md` 第 40 行)。原因原话:「注释会被下一个读者(尤其 agent)当成事实，锁死架构选择」。
- 旧壳自己吃过这个亏:`apps/desktop-react/CLAUDE.md` 第 57 行,`SearchPanel.tsx` 文件头那张表和代码对不上，活了两个月，是 09-05 报障的一半原因。

## 2. 现状(10-29 实测，用 TypeScript 扫描器数的，不是正则)

| 范围 | 文件数 | 总行数 | 注释行 |
| --- | --- | --- | --- |
| `src` 非测试 `.ts/.tsx` | 970 | 192,839 | 58,827 |
| `src` 测试 | 554 | 131,934 | 11,119 |
| `src` `.css` | 194 | 34,508 | 9,289 |
| `electron` 非测试 | 40 | 8,213 | 2,665 |
| `electron` 测试 | 21 | 4,409 | 262 |
| `vite/` | 1 | 162 | 49 |
| `scripts/`(门与构建脚本,`.mjs`) | 102 | 78,879 | 6,586 |

注释最多的目录:`src/content` 2.1 万行、`src/data` 1.2 万行、`src/workbench`、`src/ui`、`src/expose` 各 3–5 千行。
1,586 个 ts/tsx 文件里有 1,538 个带注释,JSDoc 块 9,344 个。

**结论：没法一笔清完。只能先立棘轮门，再按目录分批清。**

## 3. 规矩正文(建议，见 §7 待定)

写进 `apps/desktop-react/CLAUDE.md`,和验收五轴放在同一层:

> **代码零注释**(10-29 立，来历见 `docs/handoff-no-comments-2026-10.md`):`src/`、`electron/`、`vite/` 里的 `.ts`、`.tsx`、`.css` 不写注释，测试也一样，JSDoc 也算。知识的去处:「是什么」写进名字和类型;「为什么」写成一条会红的测试或一道门，门红时的报错写明规矩和改法;「当初怎么来的」写进提交信息和 `docs/` 里的设计文档;「别这么用」要么在结构上写不出来，要么由 lint 或门拦住。只放行几种工具指令(见下)。执法:`npm run comments:gate`。

**放行名单**(只有工具非读不可的才放行，理由一律写在同一行):

| 指令 | 条件 | 现存 |
| --- | --- | --- |
| `// eslint-disable-next-line <规则> -- <一行理由>` 及 JSX 里的 `{/* … */}` 写法 | 必须带 `--` 理由，理由不许换行 | 约 30 处，很多理由写了多行，要压成一行 |
| `// @ts-expect-error <理由>` | 带理由 | 待数 |
| `/// <reference types="…" />` | 只放行 `.d.ts` | `src/vite-env.d.ts` 一处 |
| `/* @vite-ignore */` | 只放行写在动态 `import()` 实参里的 | `src/data/next/session-pages.test.ts` 一处 |

**不放行**:块级 `/* eslint-disable … */`(`src/ui/Splitter.tsx:172`、`src/content/music/ProgrammeSheet.tsx:271` 两处，要改成逐行的 `-next-line`)、`@ts-ignore`、`prettier-ignore`、`@license`。

## 4. 门:`comments:gate`

**复用，不要重写**:`scripts/next-gate/lib/next-structure.mjs` 里已经有 `blankComments`,用的是 TypeScript 扫描器(`SingleLineCommentTrivia` / `MultiLineCommentTrivia`)。不过 `old-import:gate` 禁止旧世界和 next 互相 import,所以**不能直接从 desktop-react 的脚本里 import 它**。做法是照着它的写法，在 `apps/desktop-react/scripts/lib/` 写一份(接手方先确认 old-import 门管不管 `scripts/` 之间的引用;如果不管，就直接引用)。

- **ts/tsx**:必须用 TS 扫描器，按 JSX 和非 JSX 两种语法分别扫。字符串、模板字符串、正则里的 `//` 都不是注释，不许用正则扫。
- **css**:扫 `/* … */`。要先跳过字符串，`url("…//…")` 和 `content: "/*"` 不算注释。
- **棘轮体例照抄 `scripts/ui-consume-gate.mjs`**:基线文件放 `docs/audit/comments-baseline-2026-10-29.txt`,键是「文件 + 注释行数」;
  - 新文件有注释，红;
  - 老文件的注释行数比基线多，红;
  - 比基线少，绿，并提示把基线改小(只许减不许增);
  - 基线清到零以后，删掉基线文件，这道门就成了零基线硬闸。
- 必须有 `--self-test`,夹具覆盖：字符串里的 `//`、模板字符串、JSX 注释、放行名单里每种写法各一条、不带理由的 `eslint-disable-next-line`(应该红)、块级 `eslint-disable`(应该红)。
- 挂进 `apps/desktop-react/package.json` 的 `comments:gate`;并检查根 `CLAUDE.md` 第 5 节的门表要不要加一行。

## 5. 清理分批

每批一个目录(或者一组相关文件)。每条注释按下表处理，**先搬知识再删**:

| 注释在说什么 | 怎么处理 |
| --- | --- |
| 复述代码(「设置状态」「渲染列表」) | 直接删 |
| 是什么 / 这个参数什么意思 | 改名(函数、变量、类型、字面量联合)让名字说清楚，然后删 |
| 为什么是这个数 / 这个顺序(例如「对齐红绿灯中心 22px」) | 提成一个说人话的常量名，补一条断言它的测试，然后删 |
| 不变量 / 「别这么用」 | 写成测试或门，门的报错写明规矩;实在写不成的，进对应的 `docs/*.md` |
| 事故来历、判例、提交号 | 进对应的设计文档(`apps/desktop-react/docs/` 里大多已经有正本，先查有没有重复) |
| 文件头的状态表 / 键盘表 / 规格表 | 对照正本文档核一遍，正本缺的补进去，再删 |
| 「临时手写」标记 | 见 §7 待定 2 |
| 注释掉的代码 | 直接删 |

建议顺序：先清 `electron/` 和 `vite/`(量小，先把流程跑通)→ `src/ui` → 其余 `src/*` 按目录 → `src/content`、`src/data` 最后(量最大)。每批都要:
- 只删注释，不改行为。如果为了让名字说清楚而改了名，这批单独一个提交，提交信息写「机械替换」;
- 跑 `npm run typecheck`、`npm run lint`、本目录相关的 vitest、`comments:gate`,并把基线改小;
- 测试文件里给用例分段的注释，改成 `describe` 块，或者写进用例名(用例名用一句完整的人话说行为)。

**注意：有些测试和门会读源码文本**。仓库里有不少测试先剥掉注释再断言(`src/ui/__tests__/*-css.test.ts`、`composer-css.test.ts`、`backend-kind.test.ts` 等,grep `strip.*[Cc]omment|剥注释` 能找到 20 多个)。删注释不会让它们变红，但如果有测试**断言某条注释存在**,会红。每批跑相关测试就能发现。

## 6. 要同步改的文档(规矩之间有冲突)

- `apps/desktop-react/CLAUDE.md` 第 9 行:「落地前的手写异步须注释标『临时手写』」,和零注释冲突(现在 `CredentialPool.tsx`、`CodingDirDialog.tsx` 两处在用)。
- 同一文件第 8 行:a11y 门的豁免理由「逐字写在两只门的文件头」(`scripts/gate-a11y.mjs` 一类)。只有 `scripts/` 也在范围内时才冲突，见 §7 待定 1。
- 同一文件第 57 行:「别照 `SearchPanel.tsx` 的注释猜」。清完以后这句可以改成更一般的说法。
- 根 `CLAUDE.md` 的 R3「入口即说明书」(第 151 行)只管后端，不管前端;不用改，但规矩正文里别引用它。

## 7. 待定(需要用户拍板，接手方先问再动手)

1. **范围包不包括 `scripts/`(门和构建脚本,6.6k 注释行)?** 草案 F7 只说「代码」;新后端 U19 把 `scripts/next-gate` 也算进去了。旧壳的门脚本把规矩和豁免理由写在文件头,CLAUDE.md 也在引用这些文件头。建议：先不包括，等 `src` 清完再议。
2. **「临时手写」怎么标?** 建议改成命名约定(例如函数或 hook 名带 `Handwritten` 后缀),或者在 `docs/` 里记一张清单，再由门核对清单和代码是否一致。
3. **测试算不算?** 草案和 U19 都算。建议算，但放在最后一批清。
4. **`.css` 算不算?** 草案算(`tokens.css` 里注释占 58%,这份文件的分节标题现在全靠注释)。建议算;`tokens.css` 的分节说明搬到 `docs/` 里的 token 文档(`docs/typography-tokens.md` 一类已经有)。
5. **`apps/mobile` 算不算?** 它也是前端(15 个文件,12 个带注释)。建议不算，这次只管 `apps/desktop-react`。

## 8. 验收

- `npm run comments:gate --self-test` 和 `npm run comments:gate` 都绿;
- 基线文件只减不增，每批交卷时报一次剩余注释行数(用 §2 那张表的口径);
- 每批 `typecheck`、`lint`、相关 vitest 都绿，报告里写实际跑了哪些命令、结果是什么;
- 不改行为：涉及界面的批次，跑一遍对应的真机门(`gate:*`)。

## 9. 量数脚本(复现 §2)

用 `typescript` 的 `createScanner` 逐个 token 扫，数 `SingleLineCommentTrivia` / `MultiLineCommentTrivia` 占的行;css 用 `/\/\*[\s\S]*?\*\//g` 粗数。脚本要放在 `apps/desktop-react/` 下面跑(`/tmp` 下面解析不到 `typescript`)。
