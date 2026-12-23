#!/usr/bin/env node
/**
 * `gate:next-files` —— 「目录」瓦(文件树)接新后端(S4-d;后端正本 `docs/design/rewrite-2026-10/workspace.md` §11,
 * 数据层接缝 `src/data/files-backend.ts`)的离屏真机门。开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商)。
 *
 * 预建:临时工作目录里一棵小树(`src/main.ts`、`notes.md`、`b.txt`、一张真 png),一条编程会话指着它,一条聊天会话
 * (没有工作目录);后端与桌面的 `HOME` 指到门自己的临时目录(「会话没有工作目录」那一形开的是家目录,门不读用户真的家目录)。然后:
 *  ① 新后端下 Dock 上画得出「目录」瓦;进编程会话、点瓦 → 面包屑就是那条会话的工作目录,第一层与 `fs.readdir` 逐条相等;
 *  ② 展开 `src` → 第二层画出来;
 *  ③ 打开文本 → 查看器里逐行是磁盘上那份原文;打开图片 → `<img>` 的地址是后端读出来的 `data:image/png`,而且解得出来(2×2);
 *  ④ 改名:行尾 ⋯ →「重命名…」→ 那一行原地变成输入框(初值原名、焦点在框里)→ 换名 ↵ → 盘上改了、树上那一行就地换了;
 *    再改成同层已有的名字 → 一条「没能改名」的错误通知(正文说清是哪个名字),盘上两边原样不动,树上那一行翻回原名;
 *    改名框开着时 axe 扫一遍文件面板;
 *  ⑤ 在磁盘上另建文件(工作目录一层、展开着的 `src` 一层)→ 不点「重新读取」,树里自己出现(`workspace.dirChanged`),报用时;
 *  ⑥ `kill -9` 后端(先核对:发现文件在门的临时 store 里、pid 是门拉起的那扇窗的子进程)→ 监督件重拉(新端口、新 token)→
 *    界面连到新端口 → 再在磁盘上建一个文件 → 树里照样自己出现(订阅重订了),报用时;
 *  ⑦ 进聊天会话(没有工作目录)、点瓦 → 开的是家目录,告知条「这条会话没有工作目录」在,而且**没有**「绑定…」
 *    (新后端下聊天会话不许后补工作目录,`CHAT_WITH_WORKDIR`);
 *  全程页面零报错。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(不碰 `dist/` 与 `dist-electron/`)、屏外档、临时 `--user-data-dir`、
 * 新旧 store 全是临时目录、`file` 档钥匙、假服务商;输入走 `page.evaluate`(不动真光标);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-files [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickTestId,
  createGateRun,
  delay,
  ensureOverview,
  gateArgs,
  nextCall,
  nextGateEnv,
  pidAlive,
  prepareArtifacts,
  readNextDiscovery,
  waitFor,
} from './lib/next-desktop-harness.mjs'
import { openSidebar } from './lib/shell-entries.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null

/* ── 判据这一头(从字典里读,不抄)──────────────────────────────────────────── */

const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
function msg(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const values = DICTS.map((src) => new RegExp(`'${escaped}':\\s*['"]((?:[^'"\\\\]|\\\\.)*)['"]`).exec(src)?.[1]).filter(Boolean)
  if (values.length !== 2) throw new Error(`字典里读不到 ${key}`)
  return values
}

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

async function shot(page, name) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')

/** 一张 2×2 的真 png(四个像素四种颜色):门自己造,不读仓里的图。 */
function tinyPng() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(2, 0)
  header.writeUInt32BE(2, 4)
  header[8] = 8
  header[9] = 2
  const rows = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 0])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

const FILE_TEXT = 'export const answer = 42\nexport function greet(name: string): string {\n  return `hi ${name}`\n}\n'

function insideTmp(dir) {
  const root = realpathSync(tmpdir())
  return realpathSync(dir).startsWith(`${root}${path.sep}`)
}

/** 某个进程的直接子进程(`pgrep -l -P`:只打 pid 与进程名)。 */
function childrenOf(pid) {
  const out = spawnSync('pgrep', ['-l', '-P', String(pid)], { encoding: 'utf8' }).stdout ?? ''
  return out.split('\n').filter(Boolean).map((line) => {
    const [childPid, ...name] = line.trim().split(/\s+/)
    return { pid: Number(childPid), name: name.join(' ') }
  })
}

/**
 * 看得见的那一块文件面板(左架子里可能叠着几格目录 tab,只认在场的那一格)。装进页面一次(`window.__gateFilesPanel`),
 * 之后每一发 evaluate 都问它。
 */
const installPanelFinder = (page) => page.evaluate(() => {
  window.__gateFilesPanel = () => [...document.querySelectorAll('[data-testid="files-panel"]')].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0) ?? null
})

const visibleRoot = (page) => page.evaluate(() => window.__gateFilesPanel()?.querySelector('[data-testid="files-root"]')?.getAttribute('data-root') ?? null)

/** 看得见的那块面板里某一层的名字(按 DOM 序)。 */
const namesAtDepth = (page, depth) => page.evaluate((want) => [...(window.__gateFilesPanel()?.querySelectorAll(`[data-file-depth="${want}"]`) ?? [])].map((el) => el.getAttribute('data-file-path').split('/').pop()), depth)

const rowShown = (page, file) => page.evaluate((target) => Boolean(window.__gateFilesPanel()?.querySelector(`[data-file-path="${CSS.escape(target)}"]`)), file)

async function clickRow(page, file) {
  const ok = await page.evaluate((target) => {
    const row = window.__gateFilesPanel()?.querySelector(`[data-file-path="${CSS.escape(target)}"]`)
    if (!(row instanceof HTMLElement)) return false
    row.click()
    return true
  }, file)
  if (!ok) throw new Error(`点不到树上那一行:${file}`)
}

/** 点一个菜单项(按字典里那两句认)。 */
async function clickMenuItem(page, key) {
  const labels = msg(key)
  const ok = await page.evaluate((texts) => {
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((el) => texts.includes((el.textContent ?? '').trim()))
    if (!(item instanceof HTMLElement)) return false
    item.click()
    return true
  }, labels)
  if (!ok) throw new Error(`菜单里找不到「${labels.join(' / ')}」`)
}

/** 行尾 ⋯ → 「重命名…」→ 等那只输入框;答它的初值与焦点在不在它身上。 */
async function startRename(page, file) {
  await clickTestId(page, `files-more:${file}`)
  await waitFor('行菜单开出来', () => page.evaluate(() => document.querySelectorAll('[role="menuitem"]').length > 0), 5000, 20)
  await clickMenuItem(page, 'files.menuRename')
  return waitFor('那一行原地变成输入框、焦点进了框里', () => page.evaluate(() => {
    const input = document.querySelector('[data-testid="files-rename-input"]')
    return input instanceof HTMLInputElement && document.activeElement === input ? { value: input.value, focused: true } : undefined
  }), 5000, 20)
}

/** 在改名框里换一个名字并 ↵(原生 setter + input 事件 + keydown,不动真键盘)。 */
async function commitRename(page, name) {
  const ok = await page.evaluate((value) => {
    const input = document.querySelector('[data-testid="files-rename-input"]')
    if (!(input instanceof HTMLInputElement)) return false
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    return true
  }, name)
  if (!ok) throw new Error('改名框不在')
}

/**
 * 打开这条会话(新会话列表里点它那一行)。目录面板开在左架子上之后,会话总览成了同一格架子里一格没在前面的 tab
 * (它的节点不在场或在 inert 层里):这时先点 Dock 上的「会话总览」把它叫到前面,再找那一行。
 */
async function enterSession(page, id) {
  const overviewShown = await page.evaluate(() => [...document.querySelectorAll('[data-testid="expose-nav"]')].some((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0))
  if (!overviewShown) {
    await openSidebar(page)
    await waitFor('会话总览叫到前面', () => page.evaluate(() => [...document.querySelectorAll('[data-testid="expose-nav"]')].some((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)), 10_000, 20)
  }
  await ensureOverview(page, `session-row-${id}`)
  const ok = await page.evaluate((testId) => {
    const row = [...document.querySelectorAll(`[data-testid="${testId}"]`)].find((el) => !el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])'))
    if (!(row instanceof HTMLElement)) return false
    row.click()
    return true
  }, `session-row-${id}`)
  if (!ok) throw new Error(`点不到会话 ${id}`)
  await waitFor(`会话列表里 ${id} 那一行选中`, () => page.evaluate((testId) => [...document.querySelectorAll(`[data-testid="${testId}"]`)].some((el) => !el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])') && el.getAttribute('aria-selected') === 'true'), `session-row-${id}`), 10_000, 20)
  await waitFor('那一条的输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))), 10_000, 20)
}

/** 等一行出现在看得见的那块面板里,答用了多少毫秒(从 `since` 起算)。 */
async function rowAppears(page, file, since, label, timeoutMs = 10_000) {
  await waitFor(label, () => rowShown(page, file), timeoutMs, 10)
  return Date.now() - since
}

async function main() {
  const run = createGateRun()
  const timings = {}
  try {
    process.stdout.write('\n[1/9] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-files-gate-next-store-')
    const shellStore = await run.tempDir('next-files-gate-shell-store-')
    const userDataDir = await run.tempDir('next-files-gate-udd-')
    const workdir = realpathSync(await run.tempDir('next-files-gate-work-'))
    const fakeHome = realpathSync(await run.tempDir('next-files-gate-home-'))
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), HOME: fakeHome }

    mkdirSync(path.join(workdir, 'src'))
    writeFileSync(path.join(workdir, 'src', 'main.ts'), FILE_TEXT)
    writeFileSync(path.join(workdir, 'notes.md'), '# 笔记\n')
    writeFileSync(path.join(workdir, 'b.txt'), 'B\n')
    writeFileSync(path.join(workdir, 'pic.png'), tinyPng())
    writeFileSync(path.join(fakeHome, 'home-note.txt'), 'home\n')

    process.stdout.write('\n[2/9] 预建(独立起一台新后端):一条编程会话指着那棵树,一条聊天会话\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const coding = (await nextCall(seeder.record, 'session', 'create', { title: '目录门 · 编程', workdir })).id
    const chat = (await nextCall(seeder.record, 'session', 'create', { title: '目录门 · 聊天' })).id
    await seeder.stop()

    process.stdout.write('\n[3/9] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1 · HOME 指临时目录)\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await installPanelFinder(page)
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())
      win.setSize(1440, 900)
    })

    process.stdout.write('\n[4/9] ① 新后端下「目录」瓦画得出;进编程会话、点瓦 → 根是工作目录,第一层与磁盘逐条相等\n')
    await waitFor('Dock 上的「目录」瓦就位', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="entry-files"]'))), 20_000)
    check(true, '新后端下 Dock 上有「目录」瓦')
    await enterSession(page, coding)
    await clickTestId(page, 'entry-files')
    const root = await waitFor('文件面板画出根', async () => {
      const value = await visibleRoot(page)
      return value && value.startsWith('/') ? value : undefined
    }, 15_000)
    check(root === workdir, '面包屑说的就是那条编程会话的工作目录', root)
    const level0 = readdirSync(workdir).sort()
    const shown0 = await waitFor('第一层画出来', async () => {
      const names = await namesAtDepth(page, 0)
      return names.length === level0.length ? names : undefined
    }, 10_000)
    check(JSON.stringify([...shown0].sort()) === JSON.stringify(level0), '第一层与 fs.readdir 逐条相等', shown0.join(', '))
    check(shown0[0] === 'src', '目录排在前面', shown0.join(', '))
    await shot(page, '01-tree')

    process.stdout.write('\n[5/9] ② 展开 src\n')
    const mainTs = path.join(workdir, 'src', 'main.ts')
    await clickRow(page, path.join(workdir, 'src'))
    await waitFor('第二层画出来', () => rowShown(page, mainTs), 10_000)
    check(JSON.stringify(await namesAtDepth(page, 1)) === JSON.stringify(['main.ts']), '第二层只有 main.ts')

    process.stdout.write('\n[6/9] ③ 打开文本与图片进查看器\n')
    await clickRow(page, mainTs)
    const viewerText = await waitFor('查看器画出原文', async () => {
      const text = await page.evaluate(() => document.querySelector('[data-testid="viewer-body"]')?.textContent ?? null)
      return text && text.includes('export const answer') ? text : undefined
    }, 10_000)
    for (const line of FILE_TEXT.trim().split('\n')) check(viewerText.includes(line), `查看器里对得上:${line}`)
    check((await page.evaluate(() => document.querySelector('[data-testid="file-viewer"]')?.getAttribute('data-viewer-path'))) === mainTs, '查看器在看的就是那个文件')
    await shot(page, '02-viewer-text')
    const pic = path.join(workdir, 'pic.png')
    await clickRow(page, pic)
    const image = await waitFor('图片解出来', () => page.evaluate(() => {
      const img = document.querySelector('[data-testid="viewer-image"] img')
      if (!(img instanceof HTMLImageElement) || !img.complete || img.naturalWidth === 0) return undefined
      return { src: img.src.slice(0, 40), width: img.naturalWidth, height: img.naturalHeight }
    }), 10_000)
    check(image.src.startsWith('data:image/png;base64,'), '图的地址是后端读出来的 data:image/png(不是 file://)', image.src)
    check(image.width === 2 && image.height === 2, '图解得出来,2×2', `${image.width}×${image.height}`)
    await shot(page, '03-viewer-image')

    process.stdout.write('\n[7/9] ④ 改名:成功 / 撞名报错\n')
    const notes = path.join(workdir, 'notes.md')
    const renamed = path.join(workdir, 'renamed.md')
    const opened = await startRename(page, notes)
    check(opened.value === 'notes.md' && opened.focused, '那一行原地变成输入框:初值是原名、焦点在框里', JSON.stringify(opened))
    const axe = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-testid="files-panel"]').withTags(axeTags).analyze()
    check(axe.violations.length === 0, 'axe:改名框开着时文件面板零违例', axeDetail(axe))
    await shot(page, '04-rename-input')
    await commitRename(page, 'renamed.md')
    await waitFor('盘上改了、树上那一行换了名', async () => existsSync(renamed) && !existsSync(notes) && (await rowShown(page, renamed)) && !(await rowShown(page, notes)), 10_000)
    check(true, '改名成功:盘上 notes.md → renamed.md,树上那一行跟着换了')
    check(!(await page.evaluate(() => Boolean(document.querySelector('[data-testid="files-rename-input"]')))), '改名框收起')

    await startRename(page, renamed)
    await commitRename(page, 'b.txt')
    const titles = msg('files.renameFailed')
    const toast = await waitFor('撞名:一条「没能改名」的错误通知', () => page.evaluate((texts) => {
      const row = [...document.querySelectorAll('[data-testid="toast-row"]')].find((el) => texts.some((text) => (el.textContent ?? '').includes(text)))
      return row ? row.textContent : undefined
    }, titles), 10_000)
    check(toast.includes('b.txt'), '通知正文说清是哪个名字撞了', toast)
    check(existsSync(renamed) && readFileSync(path.join(workdir, 'b.txt'), 'utf8') === 'B\n', '撞名时盘上两边原样不动(不覆盖)')
    await waitFor('树上那一行翻回原名', async () => (await rowShown(page, renamed)), 5000)
    check(true, '撞名之后树上那一行仍是 renamed.md')
    await shot(page, '05-rename-collision')

    process.stdout.write('\n[8/9] ⑤ 磁盘上另建文件 → 树里自己出现(dirChanged,不点「重新读取」)\n')
    const later = path.join(workdir, 'created-later.txt')
    let since = Date.now()
    writeFileSync(later, 'later\n')
    timings.topLevel = await rowAppears(page, later, since, '工作目录那一层自己长出 created-later.txt')
    check(true, `工作目录那一层:另建的文件 ${timings.topLevel}ms 后出现在树里`)
    const nested = path.join(workdir, 'src', 'added.ts')
    since = Date.now()
    writeFileSync(nested, 'export {}\n')
    timings.nested = await rowAppears(page, nested, since, '展开着的 src 那一层自己长出 added.ts')
    check(true, `展开着的 src 那一层:${timings.nested}ms 后出现`)
    await shot(page, '06-dir-changed')

    process.stdout.write('\n[9/9] ⑥ kill -9 后端 → 重拉 → 订阅重订:再建一个文件照样自己出现;⑦ 没有工作目录的会话\n')
    const victim = readNextDiscovery(nextStore)
    check(insideTmp(nextStore) && path.basename(nextStore).startsWith('next-files-gate-next-store-'), '发现文件在门自己的临时 store 里')
    const appChildren = childrenOf(app.process().pid)
    check(Boolean(victim?.pid) && appChildren.some((child) => child.pid === victim.pid), `pid ${victim?.pid} 是门拉起的那扇窗的子进程`, appChildren.map((child) => `${child.pid} ${child.name}`).join(' / '))
    const killedAt = Date.now()
    process.kill(victim.pid, 'SIGKILL')
    const respawned = await waitFor('监督件重拉:临时 store 的发现文件换成一个活着的新 pid', () => {
      const found = readNextDiscovery(nextStore)
      return found && found.pid !== victim.pid && pidAlive(found.pid) ? found : undefined
    }, 30_000, 10)
    check(respawned.port !== victim.port && respawned.token !== victim.token, `重拉的后端换了端口与 token(端口 ${victim.port} → ${respawned.port})`)
    await waitFor('界面连到新端口(流 live)', async () => {
      const probe = await page.evaluate(() => window.__d0 ?? null)
      return probe?.baseUrl?.endsWith(`:${respawned.port}`) && probe.status === 'live'
    }, 30_000, 10)
    timings.reconnect = Date.now() - killedAt
    // 重订是接上之后的一发往返;等它落定,再建文件 —— 这一行要靠新后端上的订阅推过来,不是靠接上那一下的补读。
    await delay(1500)
    const afterRestart = path.join(workdir, 'after-restart.txt')
    since = Date.now()
    writeFileSync(afterRestart, 'again\n')
    timings.afterRestart = await rowAppears(page, afterRestart, since, '重拉之后另建的文件自己出现(订阅还在)')
    check(true, `后端重拉之后订阅还在:另建的文件 ${timings.afterRestart}ms 后出现(kill → 界面接上 ${timings.reconnect}ms)`)
    check(record.pid !== respawned.pid, '确实是新的那台后端在答')
    await shot(page, '07-after-restart')

    await enterSession(page, chat)
    await clickTestId(page, 'entry-files')
    const homeRoot = await waitFor('没有工作目录的会话:开的是家目录', async () => {
      const value = await visibleRoot(page)
      return value === fakeHome ? value : undefined
    }, 15_000)
    check(homeRoot === fakeHome, '根是(门的)家目录', homeRoot)
    const notice = await waitFor('告知条在', () => page.evaluate(() => {
      const bar = window.__gateFilesPanel()?.querySelector('[data-testid="files-no-workdir"]')
      return bar ? { text: bar.textContent ?? '', buttons: [...bar.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim()) } : undefined
    }), 10_000)
    check(msg('files.rootFallback').some((text) => notice.text.includes(text)), '告知条说「这条会话没有工作目录,显示的是主目录」', notice.text)
    check(!notice.buttons.some((text) => msg('files.bind').includes(text)), '新后端下聊天会话不画「绑定…」(契约不许后补工作目录)', JSON.stringify(notice.buttons))
    await waitFor('家目录那一层画出来', () => rowShown(page, path.join(fakeHome, 'home-note.txt')), 10_000)
    check(true, '家目录那一层画得出(home-note.txt)')
    await shot(page, '08-no-workdir')

    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n  读数:另建文件上屏 一层 ${timings.topLevel}ms / 展开的子层 ${timings.nested}ms / 重拉之后 ${timings.afterRestart}ms;kill → 界面接上 ${timings.reconnect}ms\n`)
    process.stdout.write(`\n[gate:next-files] ok —— ${results.length} 条断言:目录瓦、展开、文本与图片、改名与撞名、目录变了自己跟上、后端重拉后订阅还在、没有工作目录的那一形都走新后端\n`)
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-files] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
