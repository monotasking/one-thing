# 前端零注释:交接(2026-10-29)

写给接手这件事的 agent。读完再动手;回报一律用中文。

## 0. 这一批做什么

在 `apps/desktop-react` 里,**新写的和改动的代码不写注释**。`.ts`、`.tsx`、`.mts`、`.mjs`、`.cjs`、`.js`、`.css` 都算,
JSDoc 也算。这一批只做三件事:

1. 立一道门 `comments:gate`,让新注释一条都进不来。今天已有的注释记在一份基线里,只许减不许增(仓里管这种门叫「棘轮」)。
2. 把这条规矩写进壳的 `apps/desktop-react/CLAUDE.md`,并改掉那里与它冲突的两句。
3. 把门接进 `npm run verify` 和 CI。

**今天已有的 27,864 条注释这一批不删。** 要整片删是另一批,做之前必须先问用户(见第 7 节)。

## 1. 来历

- 10-11 用户给新后端定了零注释,原话「不要在代码里写注释」,记为交接 U19(`docs/design/rewrite-2026-10/handoff.md` 第 40 行)。
  理由是注释会被下一个读者(尤其是 agent)当成事实,只在它上面接着写,不再回头审这个设计。本仓有一个现成的例子:
  `electron-builder.yml` 里一句「better-sqlite3 已按 Electron ABI 编好」的注释是假的,却活了两个月(根 `CLAUDE.md` 第 4 行)。
  当时用 TypeScript 解析器删掉了新后端两个包与门脚本里的全部 245 条注释。
- 10-29 用户叫停前端重写,回到 `apps/desktop-react`,并说「给新前端定的规矩也是给当前前端定的」。随后又澄清:
  「我说的规矩是,不要代码注释等,和颜色主题无关,颜色主题保持」。
  所以新前端正本 `docs/design/rewrite-2026-10/frontend.md` 的 §5(零注释)和 §6 第 3–4 条、§7 第 3–5 条的代码规矩适用于当前前端。
  §6 第 3 条只取「一种事只有一种写法」这条原则,那张表里的 Tailwind、Zustand 这些是新界面的技术栈,不搬;
  §8 的视觉规矩(中性色、Geist 字体)也**不**适用,当前前端的配色与字体照旧。
- 新前端的分支 `ui-next/lab` 已经写过这道门,可以照着搬(第 3 节)。这个分支和它的 worktree `.claude/worktrees/ui-next-lab`
  **只读,不许改**。

## 2. 规矩本身(要写进壳 CLAUDE.md 的内容)

**范围。** `apps/desktop-react` 下所有受版本管理的代码文件,包括 `src/`、`electron/`、`scripts/`、`vite/` 和根上的配置文件,测试也算。
新写的文件零注释;改旧文件时,新加的行零注释。

**想写注释时,问它要说的是什么,然后放到对应的地方:**

| 想在注释里说的 | 放到哪里 |
| --- | --- |
| 这个东西是什么 | 名字本身:文件名、函数名、字段名、字面量联合 |
| 不许怎样用 | 一条会红的测试,或一道门;门的报错直接写出规矩和改法 |
| 为什么这样做(比如侧栏对齐到红绿灯中心 22px) | 一个说人话的常量名,加一条断言它的测试 |
| 这条规矩当初是怎么来的 | 提交信息,以及 `apps/desktop-react/docs/` 或 `docs/design/` 里的设计文档 |
| 每个状态长什么样 | 交卷时的三张状态表(壳 CLAUDE.md「状态先行」),以及 `src/dev/Gallery.tsx` 里的样例 |

**测试名用完整的人话句子说出行为**,比如「鼠标划过不改键盘选中位」「收起之后再展开,树身还是同一个 DOM 节点」。
读一个文件的测试名列表,就该知道这个件承诺了什么。

**只放行工具要求的几种指令写法**(格式本身是工具定的,不算注释):

- `// @ts-expect-error <理由>`
- `// eslint-disable-next-line <规则> -- <理由>`
- `ui-consume-allow: <规则> — <理由>`:这是 `ui:consume` 门的豁免口,写在命中处上方 8 行内(`scripts/ui-consume-check.mjs` 的 `WAIVER`)
- `/* @vite-ignore */`
- `/// <reference ... />`
- 文件头的 `@vitest-environment <环境>`

理由不许省。`eslint-disable` / `eslint-disable-line` 这类整块或行尾的写法新代码不许用,今天存量里有一些,它们留在基线里。

**改到带注释的旧代码时。** 如果你的改动让一条旧注释说错了,或者它描述的那段代码被你重写了,就把整条注释删掉,
把里面还有用的知识按上表搬走。**不要改注释的文字**:改过的注释在门看来就是一条新注释,会红。你没碰到的旧注释留着。

**「照周围代码的注释密度写」这条通用习惯在本目录不适用。** 周围注释再多,新代码也是零。

**同样适用的代码规矩(frontend.md §6、§7):** 一种事只有一种写法(壳 CLAUDE.md 的「基础件先行」已经是这条);
界面状态写成可辨识联合,`switch` 漏一种 `tsc` 会报;一只文件一件事;改样子与改行为分开提交;完成标志是一条命令。

## 3. 门怎么做

**文件与命令。** 照 `ui:consume` 的体例,检查与判定分两只:

- `apps/desktop-react/scripts/comments-check.mjs`:找出全部注释,打出全表;
- `apps/desktop-react/scripts/comments-gate.mjs`:拿全表对基线判红绿;
- `package.json` 加 `comments:check` 和 `comments:gate` 两条;
- 基线 `docs/audit/comments-baseline-2026-10-29.txt`,放在仓库根的 `docs/audit/`,与 `ui-consume-baseline-2026-09-01.txt` 同处。

**扫哪些文件。** 用 `git ls-files --cached --others --exclude-standard`,只取上面那几种扩展名:既包括已提交的文件,
也包括还没 `git add` 的新文件。`ds-bundle/`、`dist-strict/` 这类构建产物被 `.gitignore` 忽略,这样自然就排除了
(10-29 实测:这条命令在 `apps/desktop-react` 下列不出任何未跟踪的代码文件)。

**怎么找注释:必须用解析器,不许用正则扫源码。** 字符串、模板字符串、正则字面量和 JSX 文本里的 `//`、`/*` 都不是注释,
正则分不清。新前端已经写好了两只函数,在 `ui-next/lab` 分支上,用下面这条命令读:

```bash
git show ui-next/lab:apps/desktop-next/scripts/gate/gate-source.ts
```

- `findCodeComments`:用 TypeScript 建语法树,对每个节点取前后的注释区间(`getLeadingCommentRanges` / `getTrailingCommentRanges`),
  按起点去重,跳过落在 JSX 文本里的那些。`.tsx` 用 `ScriptKind.TSX`,`.ts` / `.mts` 用 `TS`,`.mjs` / `.cjs` / `.js` 用 `JS`。
  那边写的是 `import ts from 'ts-api'`(新前端的别名),这里改成直接引 `typescript`。
- `findCssComments`:CSS 用一只认得引号的扫描器,引号里的 `/*` 不算。

同一分支上还有它的判定(`scripts/gate/gate-comments.ts`)和自检夹具(`scripts/gate/gate-fixtures.ts`),一并参考。
那边是 bun 跑的 `.ts`,这里的脚本是 node 跑的 `.mjs`,搬过来要改成 `.mjs`。

**基线记什么。** 每条注释先把文字里的空白压成一个空格,再取 sha1 的前 12 位当指纹。基线是整个应用的「指纹 → 条数」表,
每行 `<指纹> <条数>`,按指纹排序。**不按文件路径记**:这样 `git mv` 一只带注释的文件不会红,
而把一条已有注释复制到别处会让条数变多,照样红。

**判定。**

- 某个指纹今天的条数比基线多,就是红。把这个指纹今天的每一处都打出来:`文件:行`、注释开头 80 个字,再加一句规矩:
  「代码里不写注释:是什么写进名字,不许怎样写成会红的测试,为什么写进 apps/desktop-react/docs/ 或提交信息(apps/desktop-react/CLAUDE.md「代码零注释」)」。
  红时退出码 1。
- 比基线少,是绿,同时提示「存量少了 N 条,跑 `comments:gate -- --write-baseline` 收紧」。
- `--write-baseline` 对每个指纹写 `min(今天, 基线)`,所以它只会让基线变小,不可能把新注释写进去。
  基线文件不存在时,只有 `--init` 能建它,而且只建这一次。
- 第 2 节放行的那几种指令写法根本不进统计。写法不对的指令(比如没写理由的 `@ts-expect-error`)当普通注释算。

**先自检再判。** 照 `next:gate` 的体例:门开跑先过一遍夹具,夹具结果不对就退出码 2,不判正文。夹具至少要有这些:

| 输入 | 应当 |
| --- | --- |
| `const a = 1 // why` | 红 |
| JSX 里的 `{/* x */}` | 红 |
| `a { color: red; } /* x */`(`.css`) | 红 |
| `.mjs` 里的 `/** jsdoc */` | 红 |
| `'https://example.com'`、`` `a // b` ``、`/\/\//`、JSX 文本 `<p>// 不是注释</p>` | 放行 |
| CSS 的 `content: "/* 不是注释 */"` | 放行 |
| `// @ts-expect-error 第三方类型缺这一格` | 放行 |
| `// @ts-expect-error`(没写理由) | 红 |
| `// eslint-disable-next-line no-console -- 打给 CI 看的` | 放行 |
| `// ui-consume-allow: spinner-placement — 在按钮内` | 放行 |
| 同一条已有注释复制成两份 | 红 |
| 带注释的文件换了路径 | 放行 |

**门自己的代码也零注释。** 门是怎么判的、为什么这样判,写进门的报错和本文;不要写在脚本文件头里。

## 4. 要改的地方

- `apps/desktop-react/CLAUDE.md`:
  - 新加一节「代码零注释」,内容就是第 2 节,末尾写门的名字 `npm run comments:gate`。
  - 验收五轴第 3 条里「落地前的手写异步须注释标「临时手写」」这一句和新规矩冲突,改成:新代码不许手写异步,走 `src/data/kernel/` 的原语。
    今天标着「临时手写」的那 2 处是存量,留在基线里。
  - 「执法」那段提到的 `ui-consume-allow` 写法不用改,它在放行名单里。
- 根 `CLAUDE.md` §5:「CI 另外还跑根与壳的单测和壳的 `ui:consume`」改成同时提到 `comments:gate`;同一节的「界面门」那一段加一句壳的零注释由它守。
- `apps/desktop-react/scripts/verify.mjs`:在第 173–174 行 `squeeze-gate` / `motion-gate` 两行旁边,照样加 `run('comments:gate', 'npm', ['run', '--silent', 'comments:gate'])`。
- `.github/workflows/test.yml`:第 207–208 行 `Renderer UI boundary gate`(`ui:consume`)之后,加一步 `npm --prefix apps/desktop-react run comments:gate`。

## 5. 完成标志(都是命令)

1. `npm --prefix apps/desktop-react run comments:gate` 退出码 0,打出一行 `comments:gate ok:<文件数> 个文件,存量 <条数> 条`。
2. 反证:往任意一只 `src/` 文件加一行 `// x`,门红,退出码 1,报出那一处的 `文件:行`;把那只文件 `git mv` 到别处(不加注释),门绿;
   两步做完都还原。还原用事先备份的文件,不用 `git checkout`(壳 CLAUDE.md「反证纪律」)。
3. 把任意一条夹具的期望改反,门退出码 2,打出是哪条夹具没过。
4. `npm --prefix apps/desktop-react run lint`、`typecheck`、`test`、`ui:consume` 照旧全绿。
5. `npm --prefix apps/desktop-react run verify` 里能看到 `comments:gate` 那一步;`grep -n "comments:gate" .github/workflows/test.yml` 有一行。
6. 门在整个应用上跑完的耗时打在 ok 那一行里;超过 15 秒就先查慢在哪,不要带着慢门交卷。

## 6. 施工须知

- **在新的 worktree 里做,不在主检出上改。** 主检出上常有别的会话没提交的文件,一个字都不要碰。
  worktree 里的 `node_modules` 要建成一个真目录:里面链接到主检出 `node_modules` 的各项,`@onething/*` 那几项改成指向
  worktree 自己的 `packages/`。否则新文件会解析到主检出去。门脚本只用到 `typescript`,影响不大,但 lint 和 typecheck 要用到全套。
- **基线在合入之前现生成。** 别的会话一直在往 main 提交。合入前先把分支 rebase 到最新的 main,删掉旧基线,用 `--init` 在 rebase 之后的代码上重建,再快进合入。
  合入之后,别的会话手里还没合的、带新注释的分支会红,这正是要的效果,不是事故,回报时说一句即可。
- **提交一笔只做一件事**,标题以「新增 / 搬家 / 机械替换 / 改行为」之一开头,信息里写为什么和判据(哪条命令证明它对):
  1. 新增:注释门(`comments-check.mjs`、`comments-gate.mjs`、夹具、`package.json` 两条命令);
  2. 新增:基线(只有基线文件一个文件,好审);
  3. 新增:壳 CLAUDE.md 立「代码零注释」,并改掉「临时手写」那一句;根 CLAUDE.md 跟着改;
  4. 新增:`verify` 与 CI 接上这道门。
- 提交前看一遍 `git diff --cached --stat`,只按路径 `git add`,不用 `-A`。不用裸的 `git stash`。`rm -rf` 只写字面路径。
- 不推送;合不合进 main、什么时候合,等用户说。
- 不碰用户的真数据(`~/.onething`、`~/.onething-next`)。这一批不需要起桌面,也不要连用户开着的 5175 窗口。

## 7. 不在这一批:存量注释

下面这些数是 10-29 在 main(`4f588ed03`)上用解析器量的,只算受版本管理的文件:

| | 数 |
| --- | --- |
| 代码文件 | 1,934 只,其中 1,882 只有注释 |
| 注释 | 27,864 条,共 118,640 行;其中 JSDoc 12,895 条 |
| 最多的几块(注释行数) | `src/content` 23,697;`scripts` 18,222;`src/data` 13,967;`src/ui` 5,847;`src/content` 的测试 5,420;`src/workbench` 5,374 |

**整片删之前必须先问用户。** 用户 10-29 说过,存量注释不在顺手的范围里。问的时候带上下面这几件:

- 很多存量注释里写着规矩和事故的来历,壳 CLAUDE.md 里也有不少句子指向它们(比如「判词整段在 `content/terminal/key-courtesy.ts`」
  「理由逐字写在两只门的文件头」)。直接删会让这些指向落空。所以删一块之前,先把那块注释里的规矩搬进测试、门或文档,再删。
- 删要用解析器按区间删,不许用正则。`ui-next/lab` 上有现成的 `apps/desktop-next/scripts/strip-comments.ts`,可以照着搬。
- 每块删完要证明只删了注释:对删前和删后的文件各用同一个工具再剥一遍注释,两边的文本逐字相同;再跑 `lint`、`typecheck`、`test`。
- 一块一笔提交,标题用「机械替换」;每笔之后跑 `comments:gate -- --write-baseline` 收紧基线。
