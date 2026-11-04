#!/usr/bin/env node
/**
 * `npm run verify` —— 这个应用的**总口**。一处红即非零退出,后面的步骤不再跑。
 *
 * 顺序不是随手排的,是**从便宜到贵**:
 *   typecheck → lint → test        几秒级,不需要构建产物,先把低级错拦掉;
 *   build(app:build = vite build + electron:build)  产出四道门要用的东西;
 *   offline-fonts                  构建产物的离线性检查(见下);
 *   gate:connect → data → theme → chat   真机门,每条都要拉起 Electron + core,最贵。
 *
 * ── offline-fonts 这一步在验什么 ─────────────────────────────────────────
 * 字体本地化(工程卫生批 ④)的验收标准是「构建产物离线可用」。光看 index.html
 * 没有 <link> 是不够的 —— CSS 里一条 @import、某个组件里一句 new FontFace(url)
 * 都会把外网请求带回来。所以这里 grep 的是**整棵 dist/**:只要出现
 * fonts.googleapis / fonts.gstatic 就红。这是「产物里不许有外部字体请求」的机器化。
 * ──────────────────────────────────────────────────────────────────────
 *
 * ── 为什么 gate:perf 仍然不在这里(08-30 复议过一次) ─────────────────────
 * 场景②(架子 tab 切换)这一批已经从记录模式转成断言并且是绿的,所以「有一格没断言」
 * 这条旧理由没了。不并进来的是另外两条,都还站得住:
 *
 *  1. **余量太薄**:场景② 修完实测 p95 72–80ms,预算 100ms —— 只剩两三成余量。
 *     verify 会在装着构建、跑着别的门的机器上跑,这点余量扛不住负载抖动。
 *     一条会随机器状况随机变红的门,进了 verify 只会被人加 `|| true`。
 *  2. **场景① 现在是红的**:种子从 120 抬到 400 之后,冷开总览要一次画 400 张卡,
 *     那一段主线程任务 53–61ms > 50ms 的长帧线。这是被新种子量**暴露**出来的旧病
 *     (与 tab 切换同源:400 张卡一次全画),修法牵动卡片的 containment,
 *     而那会剪掉焦点柔光环 —— 是一次要拍板的改动,不在本批。
 *
 * 它照旧单独跑:`npm run gate:perf`。上面两条各消一条,再谈并进来。
 * ──────────────────────────────────────────────────────────────────────
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(appRoot, '../..')
const distDir = path.join(appRoot, 'dist')

/** 外部字体主机。产物里出现任何一个都算「还在问网要字体」。 */
const FORBIDDEN_FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com']

function run(label, command, args) {
  process.stdout.write(`\n── ${label} ──\n`)
  const result = spawnSync(command, args, { cwd: appRoot, stdio: 'inherit', shell: false })
  if (result.status !== 0) {
    process.stdout.write(`\n[verify] FAILED at: ${label}\n`)
    process.exit(result.status ?? 1)
  }
}

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

/** 文本类产物才扫 —— woff2 是二进制,拿它当 utf-8 读只会读出噪音。 */
const TEXT_EXT = new Set(['.html', '.js', '.mjs', '.cjs', '.css', '.json', '.map'])

function checkOfflineFonts() {
  process.stdout.write('\n── offline-fonts(产物里不许有外部字体请求)──\n')
  if (!existsSync(distDir)) {
    process.stdout.write('[verify] FAILED: 没有 dist/ —— build 那一步应该产出它\n')
    process.exit(1)
  }
  const hits = []
  for (const file of walk(distDir)) {
    if (!TEXT_EXT.has(path.extname(file))) continue
    const text = readFileSync(file, 'utf-8')
    for (const host of FORBIDDEN_FONT_HOSTS) {
      if (text.includes(host)) hits.push(`${path.relative(appRoot, file)} → ${host}`)
    }
  }
  if (hits.length) {
    process.stdout.write(`[verify] FAILED: 产物里还有外部字体请求\n  ${hits.join('\n  ')}\n`)
    process.exit(1)
  }
  // 反向也要断言:woff2 真的进了产物。只查「没有远程」的话,把 fonts.css 整个删掉
  // 同样能过 —— 那是「离线可用」的反面。
  const woff2 = walk(distDir).filter((f) => f.endsWith('.woff2'))
  if (woff2.length === 0) {
    process.stdout.write('[verify] FAILED: 产物里一个 woff2 都没有 —— 字体没被打进去\n')
    process.exit(1)
  }
  const mb = woff2.reduce((sum, f) => sum + statSync(f).size, 0) / 1048576
  process.stdout.write(`  ✓ 零外部字体请求;本地 woff2 ${woff2.length} 个,共 ${mb.toFixed(2)} MB\n`)
}

/**
 * ── buttonbase-css 这一步在验什么(09-02 立,批 3.6)────────────────────────
 * `ui/ButtonBase` 是全仓每一个结构性交互件(瓦 / 卡 / 行 / 琴键 / 选项,以及
 * `ui/IconButton` 的底座)的 UA 清除层。它的规则**整份没进过生产产物**:那时它
 * 叫 `ButtonBase.module.css`、零本地类名、只被「为副作用」import 一次,于是
 * `vite build` 把那个没有任何导出被消费的模块摇掉,CSS 跟着一起消失。
 *
 * 这个病的可怕之处在于**它只在生产里存在**:dev 不做 tree-shaking,屏幕上一切
 * 正常;typecheck / lint / 单测 / 真机门(都跑在装了 global.css 兜底的页面上)
 * 一个都看不见它 —— 只有拿构建产物本身去问,才问得出来。
 * 所以它与 offline-fonts 同一个体例:**grep 整棵 dist/**,三个探针缺一即红。
 *
 * 探针挑的是「只有基座给、global.css 的 `button {}` 兜不住」的那几条:
 *  · `data-ui-base`   —— 选择器本身在不在(整份文件在不在的直接判据);
 *  · `appearance`     —— UA 外观清除,兜底那条一个字都没说;
 *  · `text-align:inherit` —— UA 的 `text-align: center` 清除,同上。
 * 反证:把 ButtonBase.tsx 里那句 import 改回 `.module.css` 形态(或删掉),
 * 这一步当场红。
 */
const BUTTON_BASE_PROBES = ['data-ui-base', 'appearance', 'text-align:inherit']

function checkButtonBaseCss() {
  process.stdout.write('\n── buttonbase-css(基座的 UA 清除必须真的在产物里)──\n')
  if (!existsSync(distDir)) {
    process.stdout.write('[verify] FAILED: 没有 dist/ —— build 那一步应该产出它\n')
    process.exit(1)
  }
  const css = walk(distDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => readFileSync(f, 'utf-8'))
    .join('\n')
  const missing = BUTTON_BASE_PROBES.filter((probe) => !css.includes(probe))
  if (missing.length) {
    process.stdout.write(
      '[verify] FAILED: 产物 CSS 里找不到 ui/ButtonBase 的 UA 清除规则\n'
        + `  缺的探针:${missing.join(' / ')}\n`
        + '  多半是那份样式表又变回了「只为副作用 import 的 .module.css」——\n'
        + '  那种模块没有任何导出被消费,vite build 会连同它的 CSS 一起摇掉。\n'
        + '  病历与修法写在 src/ui/ButtonBase.css 文件头。\n',
    )
    process.exit(1)
  }
  process.stdout.write(`  ✓ 三个探针都在产物里:${BUTTON_BASE_PROBES.join(' / ')}\n`)
}

/*
 * `node scripts/verify.mjs --only <name>` —— 只跑那一步产物检查,不碰整条链。
 * 立这个口子只有一个理由:**反证纪律**要求每条守卫断言至少真跑一次「拆掉即红」,
 * 而这两步是内联在 verify 里的,没有这口子就只能陪跑十分钟的全链才验得到它们。
 * 它只接受这两个名字,不是通用的分步执行器。
 */
const ONLY_CHECKS = { 'offline-fonts': checkOfflineFonts, 'buttonbase-css': checkButtonBaseCss }
const onlyIndex = process.argv.indexOf('--only')
if (onlyIndex !== -1) {
  const name = process.argv[onlyIndex + 1]
  const check = ONLY_CHECKS[name]
  if (!check) {
    process.stdout.write(`[verify] --only 只认:${Object.keys(ONLY_CHECKS).join(' / ')}\n`)
    process.exit(2)
  }
  check()
  process.exit(0)
}

const serverEntry = path.join(repoRoot, 'dist/server/main.js')
if (!existsSync(serverEntry)) {
  process.stdout.write(
    `[verify] 找不到 ${path.relative(repoRoot, serverEntry)}\n`
      + '  四道真机门都要一台 core。先在仓根跑 `bun run server:build`。\n',
  )
  process.exit(1)
}

run('typecheck', 'npm', ['run', '--silent', 'typecheck'])
run('lint', 'npm', ['run', '--silent', 'lint'])
// squeeze-gate / motion-gate 都是纯静态棘轮(扫 CSS 文本,不起进程、不要构建
// 产物),与 lint 同一个价位,所以排在这里而不是和真机门作伴。
run('squeeze-gate', 'npm', ['run', '--silent', 'squeeze-gate'])
run('motion-gate', 'npm', ['run', '--silent', 'motion-gate'])
run('control-rules:gate', 'npm', ['run', '--silent', 'control-rules:gate'])
run('test', 'npm', ['run', '--silent', 'test'])
run('build', 'npm', ['run', '--silent', 'app:build'])
checkOfflineFonts()
checkButtonBaseCss()
/*
 * 构建链冒烟(A1-a):壳的 main 侧现在 inline 着整棵 core/runtime/backend,而那棵树
 * 里有四处东西 esbuild 默认处理不了(`?raw` / `import.meta.url` / 三个原生模块 /
 * `@shared`)。任何一处配漏都是**模块求值期**炸,而 typecheck 与单测都看不见它 ——
 * 只有真跑一遍产物看得见。排在真机门**之前**:它 3 秒、不开窗,坏了要一眼看出是
 * 构建链坏了,而不是在一条要拉起 Electron 窗口的门里去猜。
 */
run('smoke:core', 'npm', ['run', '--silent', 'smoke:core'])
run('gate:connect', 'npm', ['run', '--silent', 'gate:connect'])
run('gate:data', 'npm', ['run', '--silent', 'gate:data'])
run('gate:theme', 'npm', ['run', '--silent', 'gate:theme'])
run('gate:chat', 'npm', ['run', '--silent', 'gate:chat'])
run('gate:files', 'npm', ['run', '--silent', 'gate:files'])
/*
 * gate:search 与 gate:files 同一个价位、同一条理由进得来:它断言的是**排版与条数**
 * (空词浏览态的行数 / 读数字面 / 徽的几何),同一份代码同一个视口跑一百遍是同一个
 * 答案,没有余量一说,不看机器状况。
 */
run('gate:search', 'npm', ['run', '--silent', 'gate:search'])
/*
 * gate:workspace 同一条理由进得来:它断言的是**盘上那几个文件与屏幕上那几行字
 * 对不对得上**(会话按空间过滤 / 新会话的归属 / 两套 provider 设置与凭证互不串 /
 * 换世界时那块面两头都在场、切换那一拍最长帧在第五轴预算内 —— 09-12 起,「同一个
 * DOM 节点」那句随 W4 把瓦搬进按空间隔离的拼贴树而作废,判词在 gate-workspace.mjs
 * 文件头 ⑤ 第三次口径更正),全是确定的答案,不看机器状况、没有余量。
 * 它是「切换是假的」那条报障的机器化 —— 拆掉哪一格都当场红。
 */
run('gate:workspace', 'npm', ['run', '--silent', 'gate:workspace'])
// 流式正文单调门:假慢流跨过 2s 打包闸,rAF 逐帧断言正文 textContent 不回缩
// (真机病「打包行一到正文整段消失」的机器化,见 gate-stream-monotone.mjs 文件头)。
run('gate:monotone', 'npm', ['run', '--silent', 'gate:monotone'])
/*
 * 流式**块结构**门:同一条假慢流,素材换成推理↔正文交替 + 一张逐行长出来的表,
 * 逐帧断言「思考块只增不减 / 不搬家 / 表格成形后不降级」。
 *
 * 它与上面那条单调门是两件事,两条都要跑:单调门量的是正文**总长**,而 09-01
 * 那条报障(「think、table 出现再消失再出现」)恰恰在它盖不到的地方 —— 一整块
 * 思考消失时后面的正文还在长,总长曲线可以是单调的。判据同样是确定的:同一份
 * 素材同一条流跑一百遍是同一个答案,不看机器状况。
 */
run('gate:stream-structure', 'npm', ['run', '--silent', 'gate:stream-structure'])
/*
 * gate:squeeze 进 verify,gate:perf 仍然不进(理由见文件顶部那一节)。
 * 两者的差别就在**读数会不会随机器状况抖**:squeeze 门断言的是「有没有两个盒子
 * 压在一起」—— 排版是确定的,同一份 CSS 同一个视口跑一百遍是同一个答案,
 * 没有余量一说;perf 门断言的是毫秒,余量只剩两三成。
 */
run('gate:squeeze', 'npm', ['run', '--silent', 'gate:squeeze'])
/*
 * gate:providers-squeeze 紧跟着它(09-11):同一条律四,另一块面。
 * `gate:squeeze` 量的是会话总览钉在右架子上的那一形,量不到模型服务面 ——
 * 那块面有自己的两栏骨架、自己的七列表和自己的四级列退场,一把尺够不着两块地。
 * 判据同样是排版(六档各自的列数、左栏宽、零溢出、动作钮在不在),不是毫秒读数,
 * 所以它与 squeeze / motion 同一个价位进得来。
 */
run('gate:providers-squeeze', 'npm', ['run', '--silent', 'gate:providers-squeeze'])
/*
 * Provider 整改(09-26,docs/design/provider-settings-rework-2026-09.md)四道真机门同一条理由进得来:
 * 每一步断言的都是**账本与屏幕上的事实**(登录流相位出网、配额归一到 5h/7d、适配表回验、
 * 候选序列选了哪一条),不看机器状况。四道都在 dist/server + 临时 store + 本地假站上跑,
 * 不连真服务商、不碰 ~/.onething。
 */
run('gate:providers-auth', 'npm', ['run', '--silent', 'gate:providers-auth'])
run('gate:quota', 'npm', ['run', '--silent', 'gate:quota'])
run('gate:custom-adapter', 'npm', ['run', '--silent', 'gate:custom-adapter'])
run('gate:route', 'npm', ['run', '--silent', 'gate:route'])
/*
 * gate:motion 与 gate:squeeze 同一个理由进得来:它断言的是**计算样式**
 * (切到「无」档之后 transition/animation 的时长是不是 0),不是毫秒读数 ——
 * 同一份 CSS 同一个档跑一百遍是同一个答案,没有余量一说。
 */
run('gate:motion', 'npm', ['run', '--silent', 'gate:motion'])
/*
 * gate:a11y 与上面两条同一个理由进得来:它断言的是**无障碍树与焦点落点**——
 * 同一份代码同一个视口跑一百遍是同一个答案,没有余量、不看机器状况
 * (axe 是静态分析一棵已经排好的树;键盘走查是逐下按键读 document.activeElement,
 * 两样都不是毫秒读数)。它比另外两条贵一点:要拉两屏(外壳 + ?gallery)。
 */
run('gate:a11y', 'npm', ['run', '--silent', 'gate:a11y'])
/*
 * gate:focus 与 gate:a11y **同一条理由、同一个价位**进得来(响应链 R3,09-03)。
 * 它断言的是**焦点落点与 Esc 归属**:每一步按完键去问 `document.activeElement`
 * 在哪个 `data-focus-scope` 里、那扇浮层收没收掉 —— 同一份代码同一个视口跑一百遍
 * 是同一个答案,没有余量一说,不看机器状况(与 gate:perf 那种毫秒读数正相反)。
 * gate:a11y 的键盘走查本来就是这一形(逐下按键读 activeElement),这道门只是把
 * 同一种读法铺到十二个场景上。
 *
 * 它比 gate:a11y 贵一点:要在真 store 上建一条会话、摆一棵工作目录树,并且中途
 * 整页重载好几次。这是**排在最后**的理由,不是不进来的理由 —— 用户报的
 * 「⌘F → Esc → ⌘F 失灵」正是这道门场景 1 量的那条,而那条病 typecheck / lint /
 * 单测**一个都看不见**(jsdom 的绿不算数,08-30 判例)。
 */
run('gate:focus', 'npm', ['run', '--silent', 'gate:focus'])
/*
 * gate:layout 与 gate:focus **同一条理由、同一个价位**进得来(W7-p,09-06)。
 * 它断言的是**排版与落盘**:关窗再起之后那三块家具还在不在、四条边与中央区分完地
 * 之后中央区还剩多少、三档窗口尺寸下有没有元素出视口、四扇浮窗的矩形两两同不同 ——
 * 同一份代码同一个视口跑一百遍是同一个答案,没有余量一说,不看机器状况
 * (与 gate:perf 那种毫秒读数正相反)。
 *
 * 它守的病 typecheck / lint / 单测**一个都看不见**:A1 那条(重启丢布局)的病根是
 * 模块图的求值次序,jsdom 里一个文件一份模块图,单测能证「水合那一遍不问种类」,
 * 证不了「关窗再起之后屏幕上还是那三块」;A3/A4/A6 那三条要真排版才量得到
 * (jsdom 的 `getBoundingClientRect` 一律答零)。
 *
 * 它比 gate:focus 贵一点:要起五次窗(其中两次是同 store 同 user-data-dir 的接力,
 * 那正是 A1 的判据)。这是**排在最后**的理由,不是不进来的理由。
 */
run('gate:layout', 'npm', ['run', '--silent', 'gate:layout'])
/*
 * ── gate:sessions(会话侧栏 A1,09-12;正本 `docs/sessions-sidebar-2026-09.md` §6)──
 *
 * 与 gate:layout **同一条理由、同一个价位**进得来:它断言的是**几何与命中测试**,
 * 同一份代码同一个视口跑一百遍是同一个答案 ——
 *  · 「所有元素的左缘对着红灯中心,没有一个越过它」是两个矩形之差(拍板 2);
 *  · 「标题净宽占行宽 ≥ 60%」是一个比值(报障读数 83px / 35%);
 *  · 「悬停那颗 ⋯ 真点得到」判的是 `elementFromPoint` —— 那次报障里钮一直在
 *    DOM 里、opacity 也是 1,盖在它上面的是一块 `opacity: 0` 的时间 span
 *    (独立层叠上下文 + DOM 顺序在后):眼睛看得见、鼠标点不到,而
 *    **只有命中测试说得出这件事**,typecheck / lint / 单测一个都看不见。
 *
 * 它自己那一步 ⑧ 是**读数**(24 条会话的冷开毫秒),判据仍是
 * `src/perf-budget.ts` 的那两格;400 行那一档归 gate:perf 场景①,两道门各量
 * 自己那一档 —— 这一格与「gate:perf 不进 verify」那条裁定不冲突:它量的是
 * 一个有一个数量级余量的小夹具,不是那道八场景的重门。
 */
run('gate:sessions', 'npm', ['run', '--silent', 'gate:sessions'])
/*
 * ── 会话加载体验那三道门(第 6 单,09-10)────────────────────────────────────
 *
 * 它们进得来的理由与 `gate:perf` 进不来的理由**不冲突**,判据仍旧是那一条:
 * 「余量够不够,会不会随机器状况随机变红」。
 *
 *  · `gate:chat-follow` / `gate:continuity` 压根不是毫秒读数 —— 前者判丸的三张
 *    脸、贴底跟不跟、上翻动不动(位移与文字,同一份代码跑一百遍同一个答案),
 *    后者判**请求次数**、锚点行与焦点落点。它们与 gate:focus / gate:layout 同族。
 *  · `gate:chat-layout` 是**这里唯一一条毫秒门**,而它进得来是因为第五轴把那五个
 *    数立成了法(壳 `CLAUDE.md` 验收第五轴,09-10 用户令:「不重载 / 不卡 / 已治」
 *    类结论必须附端到端毫秒数)。余量够不够这个问题没有被绕过,而是被**分档**
 *    回答了:prod 走第五轴原数(实测 ①14/16、③176/300,余量充足),dev 上今天
 *    达不到的那两格走 `DEV_TRANSITIONAL` 的过渡值(实测上限 + 余量,退场判据写
 *    在那张表旁边)。**唯独没有走的那条路是把它红着放进来** —— 一条恒红的门只会
 *    被人加 `|| true`,那时它连红都不会再红一次(这正是本文件顶部对 gate:perf
 *    那两条理由里的第二条)。
 *
 * **两档都跑**:第五轴写死了「dev 与 prod 两种渲染层都要出数 —— 用户跑的是
 * `electron:dev`,生产构建上量出的数对它不成立」。prod 那一趟复用 `dist/`(上面
 * 那步 build 已经产出),所以它比 dev 那一趟便宜,排在后面。
 */
run('gate:chat-follow', 'npm', ['run', '--silent', 'gate:chat-follow'])
/*
 * `gate:composer-leaf`(W5-c-3)与 `gate:chat-follow` **同一条理由、同一个价位**:
 * 它判的不是毫秒,是**哪一格上有输入框、它盖没盖住谁、两块之间串不串味** ——
 * 三样都要真排版与真的两条会话才说得出来,jsdom 里 `getBoundingClientRect` 一律
 * 答零。正本 `apps/desktop-react/docs/composer-in-leaf-2026-09.md`。
 */
run('gate:composer-leaf', 'npm', ['run', '--silent', 'gate:composer-leaf'])
run('gate:continuity', 'npm', ['run', '--silent', 'gate:continuity'])
/*
 * `gate:next-chat`(S4-b 笔 2,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6):开关
 * `ONETHING_BACKEND_NEXT=1` 时桌面那条「第一条路」—— 列表第一页、打开、发一句、流式、新建、停止。
 * 与 `gate:continuity` 同族:判的是**有没有、对不对、几条**(行在不在、正文与账本逐字相等、发送键翻没翻、
 * 账本里那一轮的结局),唯一一格毫秒判据是流式期间 ≥50ms 长帧个数判 0(余量一个数量级);首屏毫秒只报不判
 * (预算是笔 3 的 `gate:next-chat-layout`)。它自己打一份产物进 `node_modules/.cache/gate-next-desktop`
 * (不覆盖 `dist/` 与 `dist-electron/`),屏外档、临时 store 与 user-data-dir、假服务商,自己收尸。
 */
run('gate:next-chat', 'npm', ['run', '--silent', 'gate:next-chat'])
/*
 * `gate:next-sessions`(S4-b 笔 5,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §5):新后端档的新会话列表 ——
 * 两种模式、聊天按日期分节、编程按目录分组、加目录 / 在目录下新建、改名 / 置顶 / 归档 / 删、项目行亮点、对齐红灯中心、
 * axe。与 `gate:next-chat` 同族(判的是有没有、对不对、几何),一格毫秒判据都没有;复用 `gate:next-chat` 刚打好的那份
 * 产物(`--no-build`),屏外档、临时 store 与 user-data-dir、假服务商,自己收尸。
 */
run('gate:next-sessions', 'npm', ['run', '--silent', 'gate:next-sessions', '--', '--no-build'])
/*
 * `gate:next-files`(S4-d,后端正本 `docs/design/rewrite-2026-10/workspace.md` §11):新后端档的「目录」瓦 —— 瓦在、展开、
 * 文本与图片进查看器、改名与撞名、目录变了树自己跟上、后端重拉后订阅还在、没有工作目录的那一形、改名框开着时的 axe。
 * 同族同理由:判的是有没有、对不对;另建文件上屏的毫秒数只报不判。复用同一份产物(`--no-build`)。
 */
run('gate:next-files', 'npm', ['run', '--silent', 'gate:next-files', '--', '--no-build'])
/*
 * `gate:next-settings`(S4-c):新后端档设置页的「扩展」「连接器」「已授权」三页 —— 扩展页列得出且没有任何服务商行、行上开关、
 * 详情按说明画的表单写回、连接器增删与「调用前先问我」、放过的命令删一条 / 改回先问 / 新会话开关,各页一屏 axe。同族同理由:
 * 判的是有没有、对不对,一格毫秒判据都没有。复用同一份产物(`--no-build`)。
 */
run('gate:next-settings', 'npm', ['run', '--silent', 'gate:next-settings', '--', '--no-build'])
run('gate:next-reading', 'npm', ['run', '--silent', 'gate:next-reading'])
/*
 * `gate:next-permission-switch`(10-26):新后端档输入框那颗权限药丸 —— 草稿态读设置的缺省、切过的那一档建会话时兑现、
 * 普通会话点切与键盘切、切了之后 bash 问不问、别处切了跟着变、线程跟着项目点不动、axe。同族同理由:判的是有没有、对不对,
 * 一格毫秒判据都没有。复用同一份产物(`--no-build`)。
 */
run('gate:next-permission-switch', 'npm', ['run', '--silent', 'gate:next-permission-switch', '--', '--no-build'])
/*
 * ── 终端与浏览器那两道门(T2,2026-09-12)────────────────────────────────────
 *
 * 进得来的理由与上面那几条同源,判据仍旧是「余量够不够、会不会随机器状况随机
 * 变红」:
 *  · 两道门的绝大多数断言**不是毫秒读数** —— 能力位真不真、召唤键开不开得出叶、
 *    `printf` 的输出到没到屏幕上、查找读数写的是不是「第几 / 共几」、`resources`
 *    自述列不列得出 `browser`、遮挡时占位格换没换图、`/json/list` 列不列得出
 *    tab 页、axe 零违例:同一份代码跑一百遍是同一个答案。
 *  · 真是毫秒的那三格余量都在一个数量级上:终端 `seq 1 20000` 期间的 ≥50ms 长帧
 *    实测**恒 0**;浏览器热轮 activate 实测 1–6ms 对 50ms;遮挡回路实测 148–239ms
 *    对过渡值 300 / 320ms(那一行连同退场判据写在 `gate-browser.mjs` 的
 *    `TRANSITIONAL` 上)。
 *
 * **两档都跑**(第 5 轴写死的那一句:用户跑的是 `electron:dev`,生产构建上量出来
 * 的数对它不成立)。prod 那一趟复用上面 build 出来的 `dist/`,所以它比 dev 便宜。
 * 两道门都自己起窗、自己收尸,不连 5175、不碰 `~/.onething`。
 */
run('gate:terminal(dev)', 'npm', ['run', '--silent', 'gate:terminal'])
run('gate:terminal(prod)', 'npm', ['run', '--silent', 'gate:terminal', '--', '--prod'])
run('gate:browser(dev)', 'npm', ['run', '--silent', 'gate:browser'])
run('gate:browser(prod)', 'npm', ['run', '--silent', 'gate:browser', '--', '--prod'])
run('gate:todo(dev)', 'npm', ['run', '--silent', 'gate:todo'])
run('gate:todo(prod)', 'npm', ['run', '--silent', 'gate:todo', '--', '--prod'])
/*
 * gate:changes(改动面,2026-09-13,方案 `docs/changes-panel-2026-09.md` §4)与终端 / 浏览器
 * 两道门同一个价位、同一条理由进得来:自己起壳自己收尸、临时仓零残留,两档各量第五轴
 * 两格(首帧 / 两千行列上屏),`TRANSITIONAL` 里挂的两行各带退场判据。
 */
run('gate:changes(dev)', 'npm', ['run', '--silent', 'gate:changes'])
run('gate:changes(prod)', 'npm', ['run', '--silent', 'gate:changes', '--', '--prod'])
run('gate:chat-layout(dev)', 'npm', ['run', '--silent', 'gate:chat-layout'])
run('gate:chat-layout(prod)', 'npm', ['run', '--silent', 'gate:chat-layout', '--', '--prod'])
/*
 * `gate:next-chat-layout`(S4-b 笔 3,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6):`gate:chat-layout`
 * 的新后端档 —— 同一张第五轴的表,在新格式的真店规模夹具(≥50MB / 400 条 / 900 次工具 / 600 多张卡)上量,两档都跑。
 * 进得来的理由与旧档同一条「分档」:达标的格硬判(prod 的 ②④⑤、dev 的 ②),今天达不到的格写在门里的 `TRANSITIONAL`
 * —— 这一笔派工单写死**过渡格只报不判**,每行带读数与退场判据(大多是「笔 11 落地后删行」)。产物复用上面
 * `gate:next-chat` 刚打进 `node_modules/.cache/gate-next-desktop` 的那一份(`--no-build`),dev 档的 vite 另挑端口、
 * 缓存目录也在那个构建目录下,不碰用户那台 dev server。
 */
run('gate:next-chat-layout(dev)', 'npm', ['run', '--silent', 'gate:next-chat-layout', '--', '--no-build'])
run('gate:next-chat-layout(prod)', 'npm', ['run', '--silent', 'gate:next-chat-layout', '--', '--prod', '--no-build'])
/*
 * ── 发送 · 等待 · 生成 · 收尾 · 重试那一条座位(单 C,2026-09-15)──────────────
 * 正本 `apps/desktop-react/docs/send-flow-2026-09.md`(§2 七条规矩 / §9 落地记)。
 *
 * **它凭什么进得来**:判据是**像素位置与结构**,不是毫秒读数 ——
 *  · ① 发送到首字滚动**几段**(段数,不是耗时);
 *  · ② / ②b 自己那条气泡的**位移**(0.0px / 最远 ≤ 1px);
 *  · ③ 读数行与折痕 / 思考段**相交的帧数**(0);④ 读数行方向**反转次数**(0);
 *  · [收尾锚定] 收尾那 300ms 里视口内第一块在读的东西的**位移**(≤ 1px),外加
 *    「收摊后 6s 那条助手行**增删几个节点**」(0)与「折叠中 `scrollTop` 有没有余量」;
 *  · ⑥ 重试:折痕与上折**多少毫秒内开始**(≤100ms,而实测 8–18ms,余量一个数量级)、
 *    用户行**是不是同一个 DOM 节点**。
 * 同一份代码跑一百遍是同一个答案,与 `gate:chat-follow` / `gate:continuity` 同族,
 * 与本文件顶部「gate:perf 不进来」那条裁定**不冲突**(那条说的是薄余量的毫秒门)。
 *
 * **唯一一格毫秒读数是长帧**:常态 / 长回 / 重试三档判 0(实测最长 dev 25 / prod
 * 17ms,离 50ms 那条线一个身位),超量那一档**只报不判** —— 20 万字思考的首屏与
 * 收尾重排今天就是一秒多的帧,把它判红等于把一条已知的旧病钉成恒红,而恒红的门
 * 只会被人加 `|| true`(文件顶部对 gate:perf 的第二条理由)。
 *
 * **超量那一档不能为省时间摘掉**:它是 [收尾锚定] **唯一量得出差别**的一档 ——
 * 反证实测(§9.3)把 `ThinkingSegment` 的高度过渡与 `fold-intent` 整个拆掉重跑,
 * 常态 / 长回 / 重试三档仍是 0.0px(那三档折两三千像素,浏览器自己的滚动锚定接得住),
 * **超量当场 1459.8px**。摘了它,④ 这一条就退回成三条恒绿的断言。
 *
 * **两档都跑**(第 5 轴那句话:用户跑的是 `electron:dev`)。它自己起窗、自己收尸,
 * 走屏外档、不连 5175、不碰 `~/.onething`;超量那一档的夹具是 50.9MB / 400 条,
 * 每一趟自己建一份临时 store。它是这份 verify 里**最贵的一条**(dev 与 prod 各 ~4 分钟,
 * 其中超量档约占一半),所以排在真机门的最后。
 */
run('gate:send-flow(dev)', 'npm', ['run', '--silent', 'gate:send-flow'])
run('gate:send-flow(prod)', 'npm', ['run', '--silent', 'gate:send-flow', '--', '--prod'])
/*
 * ── 流式几何(G 线 P1,2026-09-20)──────────────────────────────────────────
 * 正本 `apps/desktop-react/docs/stream-geometry-2026-09.md`(§1 五条不变式 /
 * §5.3 预算表 / §7 施工账)。
 *
 * **它凭什么进得来**:七格判据里六格是**像素位置与结构** ——
 *  · ① 首字那一帧列尾那一格的**位移**(≤1px);
 *  · ② 整轮贴底期间同一格的**位移**与**方向反转次数**(≤1px / 0);
 *  · ③ 收尾那 300ms 里视口内第一块在读的东西的**位移**(≤1px);
 *  · ④ 思考段 live 期间与落定那一帧的**高度变化**(0);
 *  · ⑤ 非用户动作造成的 `scrollHeight` **回缩次数**(0);
 *  · ⑥ 上拨之后用户锚点的**位移**与「它还在不在 DOM 里」。
 * 同一份代码跑一百遍是同一个答案,与 `gate:send-flow` / `gate:chat-follow` 同族。
 * **唯一一格毫秒读数是长帧**(⑦,判 0),口径与 `gate:send-flow` ⑤ 逐字相同。
 *
 * **两档场景都不能摘**:正本 §0 末尾那句「`gate:send-flow` 为什么一直绿」说的就是
 * 这件事 —— 那道门的超量夹具上面压着 400 条消息,`scrollTop` 钳不到,①(收尾自动折
 * 把视口拉走)量不出来;**短会话里才全额暴露**。反过来超量那一档是长帧与回缩唯一
 * 量得出差别的一档。
 *
 * **两档渲染层都跑**(第 5 轴那句话:用户跑的是 `electron:dev`)。它自己起窗、自己
 * 收尸(结尾还有一段 `ps` 自查),走屏外档、不连 5175、不碰 `~/.onething`;
 * 超量那一档的夹具是 50MB / 400 条,每一趟自己建一份临时 store。
 */
run('gate:stream-geometry(dev)', 'npm', ['run', '--silent', 'gate:stream-geometry'])
run('gate:stream-geometry(prod)', 'npm', ['run', '--silent', 'gate:stream-geometry', '--', '--prod'])
/*
 * ── 「正在生成」那一格不许抖(G 线 P1e,2026-09-21)────────────────────────
 * 正本同上,§10.2。它与上面那道门量的是同一件东西的**同一句话**,但**取样口不同**,
 * 所以是两道门不是一道:`gate:stream-geometry` 整只读 `requestAnimationFrame`,而
 * rAF 跑在「动画推进之后、布局与 ResizeObserver 之前」—— 产品的 `stick()` /
 * `snapTail()` 都住在 RO 的回调里,所以 rAF 读到的是**这一帧的半成品**(P1d 证过:
 * 据此读出的 2.5px「慢摆」从来没被画出去过)。这一道只认**画出来的那一份** ——
 * `requestAnimationFrame` 里 `postMessage` 出去的宏任务,跑在这一帧绘制之后。
 *
 * **它凭什么进得来**:三格判据全是**像素位置**,零毫秒读数 ——
 *  · ① 贴底跟随期间尾槽与停止钮画出来的 top 只占 **1 个设备像素行**(两把尺:
 *    按格取整的行数 + 峰峰设备像素,理由写在门的 BUDGET 上);
 *  · ③ 两处切换(座位期→跟随期、上翻再点丸回底)前后的位移 ≤ 1 设备像素;
 *  · ②(`.rowLate` 那一段)今天**只报不判**,原因量在门里、写在判据旁。
 * 反证真跑过:拆掉 `content/tail-snap.ts` 的 `snapTail`(备份文件法),同一档从
 * 「1 个原始取值 / 0 设备像素」变成「19 个取值 / 0.484 设备像素」,停止钮翻成
 * 2 个设备像素行 → 红。
 *
 * **两档 × 两种渲染层都跑**:短会话与 50.9MB / 400 条的真店夹具(P1c 的病史就是
 * 「小会话上量不出来」),dev 与 prod(第 5 轴那句话:用户跑的是 `electron:dev`)。
 * 场景是 `burst`(定种 LCG 的不规则节拍,20–250ms / 1–6 行 / 夹一段思考与一张工具卡
 * / 8% 概率停 1 秒)—— 匀速假 provider 复现不了真 provider 的分片边界。
 * 自己起窗、自己收尸(结尾 `ps` 自查),屏外档、不连 5175、不碰 `~/.onething`。
 */
run('gate:tail-jitter(dev)', 'npm', ['run', '--silent', 'gate:tail-jitter'])
run('gate:tail-jitter(dev·short)', 'npm', ['run', '--silent', 'gate:tail-jitter', '--', '--short'])
run('gate:tail-jitter(prod)', 'npm', ['run', '--silent', 'gate:tail-jitter', '--', '--prod'])
run('gate:tail-jitter(prod·short)', 'npm', ['run', '--silent', 'gate:tail-jitter', '--', '--prod', '--short'])
/*
 * **手动收起 / 展开一块东西**(G 线 P2-b,正本 `docs/stream-geometry-2026-09.md` §15/§16)。
 * 落点 = `max(收起前的顶边, 视口上缘 + 上内衬)`、垫块吸收回缩、展开钉住顶边且不贴底。
 *
 * 进来的是 **dev 与 prod 的短会话档**:正本 §0 末尾那句话在这道门上同样成立 ——
 * 短会话里 `scrollTop` 钳得到,病才全额暴露;真店档是对照组。
 * **真店档(`--big`)从 G 线 P4-a 起进来了(dev 一档)**。它从前不在这儿,理由是
 * `think60k` 那一格的展开恒红(留账 §16.5 第 2 条 → §19.8 第 1 条)。P4-0 量清了那
 * 11,454px 的产地(正本 §21.3 Q2):浏览器滚动锚定推的、同一帧被 `ViewportAnchor.onResize`
 * 写回、**从没画出来过** —— 红的是取样器自己逼出来的那一次排版,不是屏幕。P4-a 把
 * 取样口从「rAF 里 `postMessage` 出去的宏任务」挪到「这一帧的 RO 阶段」(判词在
 * `gate-fold-collapse.mjs` 文件头「取样口」一节)之后三趟全绿,拆掉产品的展开钉位
 * 当场读回 37,297 / 3,110px 红(§21.6),于是它照「证得了自己的判据就进门」进来。
 * 它贵(50–62MB 夹具 × 四条会话),所以只进 dev —— 用户跑的是 `electron:dev`。
 * 动效档「无」(`--motion-none`)仍然不在:它是一条按需跑的档,判的与标准档逐格相同。
 */
run('gate:fold-collapse(dev)', 'npm', ['run', '--silent', 'gate:fold-collapse'])
run('gate:fold-collapse(prod)', 'npm', ['run', '--silent', 'gate:fold-collapse', '--', '--prod'])
run('gate:fold-collapse(dev·真店)', 'npm', ['run', '--silent', 'gate:fold-collapse', '--', '--big'])
/*
 * **工具卡换挡 + markdown 落定不许闪**(R 线 F1,正本 `docs/stream-render-2026-09.md` §8)。
 *
 * **它凭什么进得来**:九格判据全是**结构与像素位置**,零毫秒读数 ——
 *  · A①②「卡 / 行的 DOM 节点身份号一趟里只有一个」是两个整数;
 *  · A③「在屏段中途被按回透明」数的是**次数**(不是「透明度对不对」);
 *  · A④⑤「行高 / 卡高一帧内往返」同样是次数;
 *  · B⑥⑨「换节点 / 就地改型」是零基线的两个计数;
 *  · B⑦「一条公式一生用几个节点、几种 padding」是两个整数;
 *  · B⑧「下文位移与公式自己的高度差相差几像素」是一个减法。
 * 同一份代码同一个视口跑一百遍是同一个答案,与 `gate:stream-geometry` /
 * `gate:send-flow` 同族,与本文件顶部「gate:perf 不进来」那条裁定**不冲突**
 * (那条说的是薄余量的毫秒门)。长帧与像素层在这道门里**只报不判** —— dev 档首屏与
 * shiki 会留下 100–200ms 的帧,把它判红等于把一条已知的旧病钉成恒红。
 *
 * **只进 dev 一档**(与 `gate:fold-collapse` 的短会话档同一条理由):三条病全是
 * 渲染层的时序,而用户跑的是 `electron:dev`;它自己起窗、自己收尸(结尾 `ps` 自查),
 * 屏外档、vite 5311、不连 5175、不碰 `~/.onething`。真店那一格(50.9MB / 400 条)
 * 在它自己的 `--lane` 里跑,是这道门里最贵的一段。
 */
run('gate:tool-md-flicker(dev)', 'npm', ['run', '--silent', 'gate:tool-md-flicker'])
/*
 * **生成的图上屏**(G 线 P5-a,正本 `docs/stream-geometry-2026-09.md` §23)。生图流写进账本的
 * `![…|mediaId:<id>](media://<id><ext>)` 经 `media.readFile` 取字节上屏;关掉再打开按尺寸表
 * (按 `ref.url` 记)占 sized、行高零位移;反证在门自己那台 vite 上摘掉白名单那一格。
 *
 * **它凭什么进得来**:判据全是结构与像素位置 —— `data-state` / `naturalWidth` / alt 与檐的字 /
 * 「sized 出现过没有」/ 行高差几像素,零毫秒读数,同一份代码跑一百遍是同一个答案。
 * **只进 dev 一档**:⑤ 反证要门自己起的 vite 出一份改过的模块,prod 档没有 vite
 * (`--prod` 照样能跑 ①–④);用户跑的也是 `electron:dev`。屏外档、vite 5313、
 * 不连 5175、不碰 `~/.onething`,自己收尸。
 */
run('gate:media-image(dev)', 'npm', ['run', '--silent', 'gate:media-image'])
/*
 * gate:credentials 不在这里,理由与 gate:perf 不同:它**读的是这台机器上真实的
 * 生产 store**(要一份真的 safeStorage 密文才有得比),而 verify 必须在任何一台
 * checkout 上都能跑。它自己跑:`npm run gate:credentials`。
 */

process.stdout.write(
  '\n[verify] ok —— typecheck / lint(含 jsx-a11y)/ squeeze-gate / motion-gate / test / build'
    + ' / offline-fonts / buttonbase-css'
    + ' / 真机门(connect·data·theme·chat·files·search·monotone·squeeze·motion·a11y·focus·layout·fold-collapse[短 dev+prod · 真店 dev]'
    + '·chat-follow·continuity·terminal[dev+prod]·browser[dev+prod]·chat-layout[dev+prod]·next-chat-layout[dev+prod]'
    + '·send-flow[dev+prod]·stream-geometry[dev+prod]·tail-jitter[dev+prod × 短/真店]'
    + '·tool-md-flicker[dev]·media-image[dev])全绿\n',
)
