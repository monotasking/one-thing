#!/usr/bin/env node
import { pressEntry } from './lib/shell-entries.mjs'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import { appRoot, clickTestId, createGateRun, delay, ensureOverview, gateArgs, nextCall, nextGateEnv, prepareArtifacts, waitFor } from './lib/next-desktop-harness.mjs'
import { git, seedGitHistory } from './lib/seed-git-history.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null
const OLDER = 1500
const zh = readFileSync(path.join(appRoot, 'src/i18n/zh.ts'), 'utf8')
const COMPARED = 'src/repo-watch.ts'
const said = (key) => new RegExp(`'${key.replaceAll('.', '\\.')}': '([^']*)'`).exec(zh)?.[1] ?? key

function check(ok, label, detail = '') {
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail === '' ? '' : ` —— ${detail}`}\n`)
  if (!ok) throw new Error(label)
}

function seedComparedFile(repo) {
  const file = path.join(repo, COMPARED)
  const before = readFileSync(path.join(appRoot, 'src/data/git-source.ts'), 'utf8')
  writeFileSync(file, before)
  git(repo, ['add', COMPARED])
  git(repo, ['commit', '-q', '-m', '新增:看着仓库的变化'])
  const lines = before.split('\n')
  lines.splice(200, 6)
  lines.splice(150, 2, 'const WATCHED = 400', 'const LIMIT = 20', "const label = 'watch'", 'export const limitOf = (count: number): number => Math.min(count, LIMIT)')
  lines.splice(90, 0, 'export interface Watched {', '  readonly root: string', '  readonly at: number', '}', '')
  lines[60] = lines[60].replace(/\w+/, 'renamed')
  lines[20] = `${lines[20]} // 改过`
  writeFileSync(file, lines.join('\n'))
}

async function main() {
  const run = createGateRun()
  try {
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    const nextStore = await run.tempDir('next-git-gate-store-')
    const shellStore = await run.tempDir('next-git-gate-shell-')
    const userDataDir = await run.tempDir('next-git-gate-udd-')
    const home = realpathSync(await run.tempDir('next-git-gate-home-'))
    const repo = realpathSync(await run.tempDir('next-git-gate-repo-'))
    const beside = path.join(realpathSync(await run.tempDir('next-git-gate-beside-')), 'menu')
    const seeded = seedGitHistory(repo, { older: OLDER, worktree: beside })
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), HOME: home }

    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const session = (await nextCall(seeder.record, 'session', 'create', { title: '提交历史', workdir: repo })).id
    await seeder.stop()

    const { app, page, cdp } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    const size = (width, height) => app.evaluate(({ BrowserWindow }, box) => BrowserWindow.getAllWindows().find((one) => !one.isDestroyed()).setSize(...box), [width, height])
    const shot = async (name) => {
      if (!shotsDir) return
      mkdirSync(shotsDir, { recursive: true })
      await delay(250)
      await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
    }
    const connected = () => waitFor('连上新后端', () => page.evaluate(() => window.__d0?.rpcOk), 40_000)
    const axe = async (selector, label) => {
      const found = await new AxeBuilder({ page }).setLegacyMode(true).include(selector).exclude('pre').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      check(found.violations.length === 0, `无障碍扫描:${label}`, found.violations.map((one) => `${one.id}:${one.nodes.map((node) => `${node.target} ${node.failureSummary}`).join('|')}`).join(', '))
    }
    const click = async (selector, options = {}) => {
      const box = await waitFor(`找到 ${selector}`, () => page.evaluate((wanted) => {
        const target = [...document.querySelectorAll(wanted)].find((one) => one.getBoundingClientRect().width > 0 && !one.closest('[inert]'))
        if (!target) return undefined
        const { x, y, width, height } = target.getBoundingClientRect()
        return { x: x + Math.min(width / 2, 120), y: y + height / 2 }
      }, selector))
      await page.mouse.click(box.x, box.y, options)
    }
    const clickText = async (role, text) => {
      await waitFor(`点「${text}」`, () => page.evaluate(([wantedRole, wanted]) => {
        const target = [...document.querySelectorAll(`[role="${wantedRole}"], ${wantedRole}`)].find((one) => one.textContent.trim().startsWith(wanted))
        target?.click()
        return Boolean(target)
      }, [role, text]))
    }
    const textOf = (selector) => page.evaluate((wanted) => document.querySelector(wanted)?.textContent ?? '', selector)
    const branchNow = () => git(repo, ['branch', '--show-current'])

    await connected()
    await page.addInitScript(() => {
      const saved = JSON.parse(localStorage.getItem('onething.stage') ?? '{"state":{},"version":0}')
      saved.state.locale = 'zh'
      localStorage.setItem('onething.stage', JSON.stringify(saved))
    })
    await page.reload()
    await connected()
    await size(1440, 900)

    process.stdout.write('\n[1] 输入框下方的分支按钮与提交历史面板\n')
    await ensureOverview(page, `session-row-${session}`)
    await clickTestId(page, `session-row-${session}`)
    await waitFor('输入框下方写着当前分支', async () => (await textOf('[data-testid="branch-button"]')) === 'main')
    check(true, '输入框下方写着 main')
    const foot = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="sidebar-foot"]')).borderBlockStartWidth)
    check(foot === '0px', '左栏底部那一条与会话列表之间没有线', foot)
    const heights = await page.evaluate(() => {
      const button = document.querySelector('[data-testid="branch-button"]')
      const holder = button.closest('[data-testid="branch-switcher"]')
      const rowHeight = () => holder.parentElement.parentElement.getBoundingClientRect().height
      const shown = rowHeight()
      holder.style.display = 'none'
      const without = rowHeight()
      holder.style.display = ''
      return { shown, without }
    })
    check(heights.shown === heights.without, '多了分支,输入框下方那一排不变高', `${heights.shown} / ${heights.without}`)
    check(await page.evaluate(() => document.querySelector('[data-testid="composer-panel"] [data-testid="branch-button"]') !== null && document.querySelector('[data-testid="topbar"] [data-testid="branch-button"]') === null), '分支在输入框那一排,标题栏里没有')
    const opened = Date.now()
    await pressEntry(page, 'git')
    await waitFor('提交列表画出来', () => page.evaluate(() => document.querySelectorAll('[data-git-commit]').length > 5))
    check(true, '面板打开到看见提交', `${Date.now() - opened}ms`)
    const rows = await page.evaluate(() => document.querySelectorAll('[data-git-commit]').length)
    check(rows < 120, '一千五百多笔只画看得见的那一段', `${rows} 行`)
    const top = await textOf('[data-git-commit]')
    check(top === said('git.uncommitted'), '最上面一行是没提交的改动', top)
    const authorShown = await page.evaluate(() => [...document.querySelectorAll('[data-git-commit]')].slice(1).every((one) => /林一|Morgan Lee|周二/.test(one.textContent)))
    check(authorShown, '每一行都有作者')
    await shot('01-panel')
    await axe('[data-testid="git-panel"]', '提交历史面板')

    process.stdout.write('\n[2] 选提交、看文件、看改动\n')
    await click(`[data-git-commit="${seeded.themes}"]`)
    await waitFor('详情换成那一笔', async () => (await textOf('[data-testid="git-commit-words"]')).includes('颜色从系统设置里读'))
    await waitFor('列出两个文件', () => page.evaluate(() => document.querySelectorAll('[data-git-file]').length === 2))
    await shot('02-commit')
    await click('[data-git-file="src/theme/deep/ink.ts"]')
    await waitFor('改动标签画出那个文件的新行', async () => (await textOf('[data-compare-file="src/theme/deep/ink.ts"]')).includes('export const ink = 1'))
    const tab = await page.evaluate(() => [...document.querySelectorAll('[data-testid="topbar"] [role="tab"]')].map((one) => one.textContent))
    check(tab.some((text) => text.includes('ink.ts')), '改动标签在标题栏里,写着文件名', tab.join(' / '))
    await shot('03-changes')
    await axe('[data-testid="compare-view"]', '看改动')

    process.stdout.write('\n[3] 搜索、作者、翻到底\n')
    await click('[data-testid="git-search"]')
    await page.keyboard.type('重试次数')
    await waitFor('只剩一笔', () => page.evaluate(() => document.querySelectorAll('[data-git-commit]').length === 1))
    await shot('04-search')
    await page.keyboard.press('Meta+a')
    await page.keyboard.press('Backspace')
    await waitFor('搜索清空后回来', () => page.evaluate(() => document.querySelectorAll('[data-git-commit]').length > 5))
    const scrolled = Date.now()
    await waitFor('一直滚到第一笔', () => page.evaluate(() => {
      const list = document.querySelector('[data-testid="git-commits"]')
      list.scrollTop = list.scrollHeight
      return [...document.querySelectorAll('[data-git-commit]')].some((one) => one.textContent.includes('第 1 次小改'))
    }), 20_000)
    check(true, '翻到最早一笔', `${Date.now() - scrolled}ms`)
    const spent = await page.evaluate(async () => {
      const list = document.querySelector('[data-testid="git-commits"]')
      const gaps = []
      let last = performance.now()
      for (let step = 0; step < 60; step += 1) {
        list.scrollTop = Math.max(0, list.scrollHeight - step * 700)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const now = performance.now()
        gaps.push(now - last)
        last = now
      }
      return gaps.sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)]
    })
    check(spent < 60, '快滚时每一帧', `95 分位 ${spent.toFixed(1)}ms`)
    await page.evaluate(() => void (document.querySelector('[data-testid="git-commits"]').scrollTop = 0))

    process.stdout.write('\n[4] 右键新建分支\n')
    await click(`[data-git-commit="${seeded.themes}"]`, { button: 'right' })
    await waitFor('提交菜单', () => page.evaluate(() => document.querySelectorAll('[role="menuitem"]').length >= 4))
    await shot('05-commit-menu')
    await clickText('menuitem', said('git.newBranchHere'))
    await waitFor('新建框里名字拿到焦点', () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'git-new-branch-name'))
    await page.keyboard.type('main')
    await waitFor('重名当场说', async () => (await textOf('[data-testid="git-new-branch"]')).includes('已经有「main」'))
    await shot('06-new-branch')
    await axe('[role="dialog"]', '新建分支')
    await page.keyboard.press('Meta+a')
    await page.keyboard.type('try/dark')
    await page.keyboard.press('Enter')
    await waitFor('真仓库切到了新分支', () => branchNow() === 'try/dark', 10_000)
    await waitFor('输入框下方跟着换', async () => (await textOf('[data-testid="branch-button"]')) === 'try/dark')
    check(git(repo, ['rev-parse', 'try/dark']) === seeded.themes, '新分支从选中的那一笔开始,没提交的改动还在', git(repo, ['status', '--short']))
    await shot('07-switched')

    process.stdout.write('\n[5] 输入框下方切换分支\n')
    await clickTestId(page, `session-row-${session}`)
    await waitFor('回到会话,分支按钮看得见', () => page.evaluate(() => (document.querySelector('[data-testid="branch-button"]')?.getBoundingClientRect().width ?? 0) > 0))
    await clickTestId(page, 'branch-button')
    await waitFor('分支菜单', () => page.evaluate(() => document.querySelectorAll('[role="menuitemradio"], [role="menuitem"]').length >= 4))
    await shot('08-switch-menu')
    await axe('[role="menu"]', '切换分支菜单')
    await clickText('menuitemradio', 'main')
    await waitFor('真仓库切回 main', () => branchNow() === 'main', 10_000)
    await waitFor('输入框下方写回 main', async () => (await textOf('[data-testid="branch-button"]')) === 'main')
    check(true, '切回 main')

    process.stdout.write('\n[6] 切换会盖掉没提交的改动时不动文件\n')
    writeFileSync(path.join(repo, 'src/pages/login.ts'), 'export const mine = true\n')
    await clickTestId(page, 'branch-button')
    await clickText('menuitemradio', 'try/dark')
    await waitFor('说清是哪个文件', () => page.evaluate(() => document.body.textContent.includes('src/pages/login.ts') && document.body.textContent.includes('没能切换到')))
    check(branchNow() === 'main' && readFileSync(path.join(repo, 'src/pages/login.ts'), 'utf8') === 'export const mine = true\n', '分支没动,文件没动')
    await shot('09-refused')
    git(repo, ['checkout', '-q', '--', 'src/pages/login.ts'])

    process.stdout.write('\n[7] 引用到对话\n')
    await click(`[data-git-commit="${seeded.head}"]`)
    await waitFor('详情换成最新一笔', async () => (await textOf('[data-testid="git-commit-words"]')).includes('重试次数'))
    await clickText('button', said('git.quote'))
    const chip = await waitFor('对话回到前面,输入框里看得见那一笔', () => page.evaluate(() => [...document.querySelectorAll('[data-pane-on] [data-testid="composer-input"] [data-ref-kind="gitRef"]')].find((one) => one.getBoundingClientRect().width > 0)?.textContent))
    check(chip.includes('重试次数'), '对话回到前面,输入框里看得见那一笔', chip)
    await shot('10-quoted')

    process.stdout.write('\n[8] 窄面板与深色\n')
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await delay(600)
    await shot('11-dark')
    await axe('[data-testid="git-panel"]', '深色下的面板')
    await size(900, 820)
    await shot('12-narrow')
    rmSync(path.join(repo, 'README.md'))

    process.stdout.write('\n[9] 没提交的改动:并排、连线、一处一处走、去文件里打字\n')
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    await size(1440, 900)
    seedComparedFile(repo)
    await page.evaluate(() => [...document.querySelectorAll('[role="alert"] button, [role="status"] button')].at(-1)?.click())
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await waitFor('列表里有刚提交的那一笔', () => page.evaluate(() => [...document.querySelectorAll('[data-git-commit]')].some((one) => one.textContent.includes('看着仓库的变化'))))
    await delay(500)
    await click('[data-git-commit]')
    await waitFor('没提交的改动里有那个文件', () => page.evaluate((file) => Boolean(document.querySelector(`[data-git-file="${file}"]`)), COMPARED))
    await click(`[data-git-file="${COMPARED}"]`)
    const compared = `[data-compare-file="${COMPARED}"]`
    const clickRadio = (text) => page.evaluate(([view, wanted]) => [...document.querySelectorAll(`${view} [role="radio"]`)].find((one) => one.textContent === wanted).click(), [compared, text])
    await waitFor('左右两栏都画出来', () => page.evaluate((view) => document.querySelectorAll(`${view} [data-compare-pane]`).length === 2 && document.querySelectorAll(`${view} path[data-change]`).length > 0, compared))
    await delay(800)
    await shot('13-compare')
    await axe('[data-testid="compare-view"]', '并排看改动')
    const colors = await page.evaluate((view) => new Set([...document.querySelectorAll(`${view} [data-row-line] span`)].map((one) => getComputedStyle(one).color)).size, compared)
    check(colors >= 4, '两边的代码都有颜色', `${colors} 种`)
    const pairGap = await page.evaluate((view) => {
      const topOf = (side) => document.querySelector(`${view} [data-row-line][data-side="${side}"][data-on]`)?.getBoundingClientRect().top
      return Math.abs(topOf('before') - topOf('after'))
    }, compared)
    check(pairGap <= 1, '当前这一处,左右开头在同一高度', `差 ${pairGap}px`)
    await page.focus(`${compared} [data-testid="compare-scroll"]`)
    const landed = []
    for (let step = 0; step < 3; step += 1) {
      await page.keyboard.press('F7')
      await delay(120)
      landed.push(await page.evaluate((view) => document.querySelector(`${view} path[data-on]`)?.getAttribute('data-change'), compared))
    }
    check(landed.join() === '1,2,3', 'F7 一处一处走', landed.join(' → '))
    await shot('14-compare-next')
    const frames = await page.evaluate(async (view) => {
      const scroller = document.querySelector(`${view} [data-testid="compare-scroll"]`)
      const costs = []
      for (let top = 0; top < scroller.scrollHeight - scroller.clientHeight; top += 90) {
        const started = performance.now()
        scroller.scrollTop = top
        scroller.dispatchEvent(new Event('scroll'))
        costs.push(performance.now() - started)
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
      return costs.sort((a, b) => a - b)[Math.floor(costs.length * 0.95)]
    }, compared)
    check(frames < 12, '滚动时每一下的计算', `95 分位 ${frames.toFixed(1)}ms`)
    await click(`${compared} [data-testid="compare-fold"]`)
    await waitFor('没改动的行收起来', () => page.evaluate((view) => document.querySelectorAll(`${view} [data-compare-unfold]`).length > 0, compared))
    await shot('15-compare-folded')
    await click(`${compared} [data-testid="compare-fold"]`)
    await clickRadio(said('compare.merged'))
    await waitFor('合并成一栏', () => page.evaluate((view) => document.querySelectorAll(`${view} [data-compare-pane]`).length === 1, compared))
    await shot('16-compare-merged')
    await clickRadio(said('compare.split'))
    await page.focus(`${compared} [data-testid="compare-scroll"]`)
    await page.keyboard.press('F4')
    await waitFor('F4 到了文件里', () => page.evaluate(() => Boolean([...document.querySelectorAll('[data-testid="viewer-editor"]')].find((one) => one.getBoundingClientRect().width > 0))))
    await delay(500)
    await shot('17-file')
    await axe('[data-testid="file-viewer"]', '看文件')
    await page.keyboard.type('typedRightHere()')
    await delay(400)
    await shot('18-typing')
    await page.keyboard.press('F4')
    await waitFor('刚打的字出现在改动里', () => page.evaluate((view) => {
      const shown = document.querySelector(view)
      return shown.checkVisibility({ visibilityProperty: true }) && shown.getBoundingClientRect().width > 0 && !shown.closest('[inert]') && shown.textContent.includes('typedRightHere()')
    }, compared))
    check(true, '没保存的字也出现在改动里')
    await shot('19-typed-compare')
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await delay(700)
    await shot('20-compare-dark')
    await axe('[data-testid="compare-view"]', '深色下并排看改动')
    check(pageErrors.length === 0, '页面没有报错', pageErrors.join('\n'))
    process.stdout.write('\n[gate:next-git] ok\n')
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-git] FAILED: ${error?.stack ?? error}\n`)
  process.exitCode = 1
})
