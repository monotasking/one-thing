#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickTestId,
  createGateRun,
  ensureOverview,
  gateArgs,
  hasTestId,
  nextGateEnv,
  prepareArtifacts,
  rowsShown,
  waitFor,
} from './lib/next-desktop-harness.mjs'
import { describeFrameEnvironment, ENVIRONMENT_UNQUALIFIED_EXIT, readFrameEnvironment } from './lib/gate-frame-environment.mjs'

const args = gateArgs()
const PROD = args.has('prod')
const LANE = PROD ? 'prod' : 'dev'
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, `node_modules/.cache/gate-next-reading-${LANE}`))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null
const DEV_PORT = Number(process.env.ONETHING_GATE_VITE_PORT ?? 5197)
const FIXTURE = path.join(appRoot, 'scripts/lib/seed-large-ledger-next.mjs')
const DRAG_FRAMES = 60
const LONG_FRAME_MS = 50
const BUDGET = { dragLongFrames: 0 }

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

const near = (a, b, tolerance = 0.51) => Math.abs(a - b) <= tolerance

function seedFixture(store) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', FIXTURE, `--store=${store}`], { cwd: appRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`夹具没造出来:\n${(result.stderr ?? '').slice(-3000)}`)
  return JSON.parse(result.stdout.trim().split('\n').pop())
}

async function shot(page, name) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${LANE}-${name}.png`) })
}

const rootVar = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
const previewVar = (page, name) =>
  page.evaluate((n) => document.querySelector('[data-testid="reading-sample"]').style.getPropertyValue(n), name)
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('onething.reading')).state)
const readout = (page, testId) => page.evaluate((id) => document.querySelector(`[data-testid="${id}"]`).nextElementSibling.textContent, testId)
const pushed = () => new Promise((resolve) => setTimeout(resolve, 60))

const sampleGaps = (page) =>
  page.evaluate(() => {
    const rect = (el) => el.getBoundingClientRect()
    const row = document.querySelector('[data-testid="reading-sample"] .typeset')
    const kids = [...row.children]
    const at = kids.findIndex((el) => el.tagName === 'H2')
    return {
      above: rect(kids[at]).top - rect(kids[at - 1]).bottom,
      below: rect(kids[at + 1]).top - rect(kids[at]).bottom,
      fontSize: Number.parseFloat(getComputedStyle(kids[at + 1]).fontSize),
    }
  })

async function press(page, testId, fraction) {
  return page.evaluate(
    ({ id, at }) => {
      const bar = document.querySelector(`[data-testid="${id}"]`)
      const box = bar.getBoundingClientRect()
      window.__readingDrag = { bar, box, y: box.top + box.height / 2 }
      bar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: box.left + box.width * at, clientY: window.__readingDrag.y }))
    },
    { id: testId, at: fraction },
  )
}

async function sweep(page, cdp, fromFraction, toFraction) {
  const before = await metrics(cdp)
  const frames = await page.evaluate(
    async ({ from, to, count, long }) => {
      const { box, y } = window.__readingDrag
      const gaps = []
      const loaf = []
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) loaf.push(Math.round(entry.duration))
      })
      try {
        observer.observe({ type: 'long-animation-frame' })
      } catch {
        return { gaps, loaf, unsupported: true }
      }
      let last = performance.now()
      for (let i = 1; i <= count; i += 1) {
        await new Promise(requestAnimationFrame)
        const now = performance.now()
        gaps.push(now - last)
        last = now
        const at = from + ((to - from) * i) / count
        window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 1, clientX: box.left + box.width * at, clientY: y }))
      }
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      observer.disconnect()
      return { gaps: gaps.slice(1), loaf, longFrames: gaps.slice(1).filter((gap) => gap >= long).length, maxGap: Math.round(Math.max(...gaps.slice(1))) }
    },
    { from: fromFraction, to: toFraction, count: DRAG_FRAMES, long: LONG_FRAME_MS },
  )
  const after = await metrics(cdp)
  return {
    ...frames,
    recalcMs: Math.round((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000),
    recalcCount: after.RecalcStyleCount - before.RecalcStyleCount,
    layoutMs: Math.round((after.LayoutDuration - before.LayoutDuration) * 1000),
    layoutCount: after.LayoutCount - before.LayoutCount,
  }
}

async function metrics(cdp) {
  const { metrics: list } = await cdp.send('Performance.getMetrics')
  return Object.fromEntries(list.map((metric) => [metric.name, metric.value]))
}

async function release(page) {
  return page.evaluate(async () => {
    const { bar, y, box } = window.__readingDrag
    const startedAt = performance.now()
    bar.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: box.right, clientY: y }))
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    return Math.round(performance.now() - startedAt)
  })
}

async function mountAllMessages(page) {
  return page.evaluate(async () => {
    const countRows = () => document.querySelectorAll('[data-pane-on] [data-message-id]').length
    let steady = 0
    let last = countRows()
    const deadline = performance.now() + 60_000
    while (steady < 6 && performance.now() < deadline) {
      let scroller = document.querySelector('[data-pane-on] [data-message-id]')
      while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
      if (scroller) scroller.scrollTop = 0
      await new Promise((resolve) => setTimeout(resolve, 400))
      const now = countRows()
      steady = now === last ? steady + 1 : 0
      last = now
    }
    return { rows: last, elements: document.querySelectorAll('*').length }
  })
}

async function openAppearance(page) {
  if (!(await hasTestId(page, 'settings-panel'))) {
    await waitFor('Dock 上的「设置」瓦就位', () => hasTestId(page, 'entry-settings'), 20_000)
    await clickTestId(page, 'entry-settings')
    await waitFor('设置开了', () => hasTestId(page, 'settings-panel'), 10_000)
  }
  await clickTestId(page, 'settings-nav-appearance')
  await waitFor('外观页上屏', () => hasTestId(page, 'reading-sample'), 10_000)
  if (!(await hasTestId(page, 'reading-font-size'))) {
    await clickTestId(page, 'reading-advanced')
    await waitFor('「高级」展开', () => hasTestId(page, 'reading-font-size'), 10_000)
  }
}

async function measureDrag(page, cdp, label) {
  const yBefore = await page.evaluate(() => document.querySelector('[data-testid="reading-font-size"]').getBoundingClientRect().top)
  await press(page, 'reading-font-size', 0.3)
  const drag = await sweep(page, cdp, 0.3, 1)
  const yAfter = await page.evaluate(() => document.querySelector('[data-testid="reading-font-size"]').getBoundingClientRect().top)
  const duringRoot = await rootVar(page, '--pr-fs')
  const commitMs = await release(page)
  check((await rootVar(page, '--pr-fs')) === '22px', `${label}:松手后全局是 22px`)
  process.stdout.write(
    `  ${label}:拖动 ${DRAG_FRAMES} 帧,最长帧 ${drag.maxGap}ms,≥${LONG_FRAME_MS}ms 的帧 ${drag.longFrames} 个;样式重算 ${drag.recalcCount} 次共 ${drag.recalcMs}ms,布局 ${drag.layoutCount} 次共 ${drag.layoutMs}ms;松手到上屏 ${commitMs}ms\n`,
  )
  return { drag, commitMs, yBefore, yAfter, duringRoot }
}

async function main() {
  const run = createGateRun()
  const pageErrors = []
  try {
    process.stdout.write(`\n[gate:next-reading] 渲染层档位:${LANE}\n`)
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build'), renderer: PROD })
    const nextStore = await run.tempDir('next-reading-next-store-')
    const shellStore = await run.tempDir('next-reading-shell-store-')
    const userDataDir = await run.tempDir('next-reading-udd-')
    const { seeded } = seedFixture(nextStore)
    const { large } = seeded
    check(large.bytes >= 50 * 1024 * 1024 && large.messages === 400, `夹具是真店规模:${(large.bytes / 1024 / 1024).toFixed(1)}MB / ${large.messages} 条消息`)

    let devServerUrl
    if (!PROD) ({ url: devServerUrl } = await run.startViteDev({ port: DEV_PORT, cacheDir: path.join(buildDir, 'vite-cache') }))
    const { app, page, cdp } = await run.launchDesktop({
      mainEntry: artifacts.mainEntry,
      env: nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir, devServerUrl }),
      userDataDir,
    })
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 90_000)
    await cdp.send('Performance.enable')
    await waitFor('Dock 就位', () => page.evaluate(() => Boolean(document.querySelector('[data-testid^="entry-"]'))), 30_000)
    if (!(await rowsShown(page, [large.sessionId]))) await ensureOverview(page, `session-row-${large.sessionId}`)
    await waitFor('大会话那一行画出来', () => rowsShown(page, [large.sessionId]), 30_000)
    await delay500()
    const environment = await readFrameEnvironment(app, page)
    process.stdout.write(`  帧环境:${describeFrameEnvironment(environment)}\n`)
    if (!environment.qualified) {
      process.stdout.write('[gate:next-reading] 帧环境不合格,毫秒不判\n')
      process.exitCode = ENVIRONMENT_UNQUALIFIED_EXIT
      return
    }

    await clickTestId(page, `session-row-${large.sessionId}`)
    await waitFor('大会话的消息上屏', () => page.evaluate(() => document.querySelectorAll('[data-pane-on] [data-message-id]').length > 0), 30_000)
    await openAppearance(page)
    await page.evaluate(() => document.querySelector('[data-testid="settings-page-appearance"]').scrollTo(0, 0))
    await shot(page, '01-default')

    process.stdout.write('\n① 预览与滑杆同屏:宽档并排,窄档预览贴顶\n')
    const seen = (width) => page.evaluate(async (panelWidth) => {
      const host = document.querySelector('[data-testid="settings-panel"]').parentElement
      const scroller = document.querySelector('[data-testid="settings-page-appearance"]')
      const sample = document.querySelector('[data-testid="reading-sample"]')
      const box = (el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect()
        return { left, top, right, bottom }
      }
      host.style.width = `${panelWidth}px`
      await new Promise(requestAnimationFrame)
      const last = document.querySelector('[data-testid="reading-measure"]')
      last.scrollIntoView({ block: 'end' })
      await new Promise(requestAnimationFrame)
      const read = { scrollTop: scroller.scrollTop, scroller: box(scroller), sample: box(sample), first: box(document.querySelector('[data-testid="reading-font-size"]')), last: box(last) }
      scroller.scrollTop = 0
      host.style.removeProperty('width')
      return read
    }, width)
    const wideView = await seen(1000)
    check(wideView.sample.left >= wideView.last.right && wideView.sample.top <= wideView.first.top && wideView.sample.bottom >= wideView.last.bottom, '1000 宽:预览在滑杆右边,五根滑杆都与它同高同屏', JSON.stringify(wideView))
    const narrowView = await seen(600)
    check(narrowView.scrollTop > 0, `600 宽:外观页确实滚动了(${Math.round(narrowView.scrollTop)}px)`)
    check(near(narrowView.sample.top, narrowView.scroller.top, 1.5) && narrowView.last.top >= narrowView.sample.bottom && narrowView.last.bottom <= narrowView.scroller.bottom + 1, '600 宽:滚到最后一根滑杆,预览仍贴在顶上、不盖住它', JSON.stringify(narrowView))
    await shot(page, '02-scrolled')

    await shot(page, '02-scrolled-top')
    if (shotsDir) {
      await page.evaluate(() => {
        const scroller = document.querySelector('[data-testid="settings-page-appearance"]')
        const sample = document.querySelector('[data-testid="reading-sample"]')
        scroller.scrollTop = sample.parentElement.parentElement.offsetTop
      })
      await pushed()
      await shot(page, '03-sliders')
      await press(page, 'reading-font-size', 0.8)
      await pushed()
      await shot(page, '04-dragging')
      await release(page)
      await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => /恢复默认|Restore defaults/.test(el.textContent ?? ''))?.click())
      await pushed()
      await page.emulateMedia({ colorScheme: 'dark' })
      await pushed()
      await shot(page, '05-dark')
      await page.emulateMedia({ colorScheme: 'light' })
      await pushed()
      await page.evaluate(() => document.querySelector('[data-testid="settings-page-appearance"]').scrollTo(0, 0))
    }

    process.stdout.write('\n② 标题上下的距离\n')
    const start = await sampleGaps(page)
    check(near(start.below, 18), `缺省时标题下方 18px(量到 ${start.below})`)
    check(near(start.above, 26), `缺省时标题上方 26px(量到 ${start.above})`)
    await press(page, 'reading-heading-gap', 1)
    await pushed()
    const wide = await sampleGaps(page)
    check(near(wide.below, 37, 1.01) && near(wide.above, start.above), `标题下方拖到 2 倍:下方 ${wide.below}px,上方不动`)
    await release(page)
    await press(page, 'reading-flow', 1)
    await pushed()
    const airy = await sampleGaps(page)
    check(near(airy.above, 63) && airy.below > wide.below, `段距拖到 3 倍:上方 ${airy.above}px,下方跟着放大到 ${airy.below}px`)
    await release(page)
    await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => /恢复默认|Restore defaults/.test(el.textContent ?? ''))?.click())
    await pushed()

    process.stdout.write('\n③ 拖动中只改预览,松手才应用到所有会话\n')
    await press(page, 'reading-font-size', 0.3)
    await pushed()
    const mid = await page.evaluate(() => {
      const row = document.querySelector('[data-pane-on] .typeset')
      return row ? getComputedStyle(row).getPropertyValue('--pr-fs').trim() : null
    })
    check((await previewVar(page, '--pr-fs')) === '15px', '按下 30% 的位置,预览是 15px')
    await page.evaluate(() => {
      const { box, y } = window.__readingDrag
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: box.right, clientY: y }))
    })
    await pushed()
    check((await previewVar(page, '--pr-fs')) === '22px', '拖到最右,预览 22px')
    check(/22/.test(await readout(page, 'reading-font-size')), `读数跟着变:${await readout(page, 'reading-font-size')}`)
    check((await rootVar(page, '--pr-fs')) === '15px', '全局仍是 15px')
    check((await stored(page)).fontSize === 15, '存盘仍是 15')
    process.stdout.write(`  会话列上的字号:${mid ?? '(会话叶不在屏上)'}\n`)
    await release(page)
    await waitFor('松手后全局变成 22px', async () => (await rootVar(page, '--pr-fs')) === '22px', 2000, 20)
    check((await stored(page)).fontSize === 22, '松手后存盘是 22')
    check(typeof (await stored(page)).fontSize === 'number', '存的是数字')

    process.stdout.write('\n④ 取消、行宽最右、恢复默认\n')
    await press(page, 'reading-font-size', 0)
    await pushed()
    check((await previewVar(page, '--pr-fs')) === '12px', '按到最左,预览 12px')
    await page.keyboard.press('Escape')
    await pushed()
    check((await previewVar(page, '--pr-fs')) === '22px', 'Esc 取消,预览回到 22px')
    check((await stored(page)).fontSize === 22, 'Esc 之后存盘没动')
    await page.evaluate(() => document.querySelector('[data-testid="reading-measure"]').focus())
    await page.keyboard.press('End')
    await pushed()
    check((await stored(page)).measure === 100, '行宽按 End 到最右,存的是 100')
    check((await rootVar(page, '--pr-measure')) === '100%', '行宽 100% 落到全局')
    await page.keyboard.press('ArrowLeft')
    await pushed()
    check((await stored(page)).measure === 99, '往左一格是 99')
    await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => /恢复默认|Restore defaults/.test(el.textContent ?? ''))?.click())
    await pushed()
    check((await rootVar(page, '--pr-fs')) === '15px' && (await rootVar(page, '--pr-heading-gap-k')) === '1', '恢复默认后全局回到缺省')

    process.stdout.write('\n⑤ 控件对齐与窄窗口\n')
    const aligned = await page.evaluate(() => {
      const ids = ['reading-font-size', 'reading-leading', 'reading-flow', 'reading-heading-gap', 'reading-measure']
      return ids.map((id) => {
        const box = document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect()
        return { left: box.left, width: box.width }
      })
    })
    check(aligned.every((box) => near(box.left, aligned[0].left) && near(box.width, aligned[0].width)), `五根滑杆左缘与宽度对齐(${aligned.map((box) => Math.round(box.width)).join(' / ')})`)
    const narrow = await page.evaluate(async () => {
      const panel = document.querySelector('[data-testid="settings-panel"]')
      panel.parentElement.style.width = '561px'
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const rows = [...document.querySelectorAll('[role="slider"]')].map((bar) => bar.closest('[class*="axisRow"]'))
      const reading = rows.map((row) => ({ scroll: row.scrollWidth, client: row.clientWidth, bar: row.querySelector('[role="slider"]').getBoundingClientRect().width }))
      panel.parentElement.style.removeProperty('width')
      return reading
    })
    check(narrow.every((row) => row.client > 0 && row.scroll <= row.client), `561 宽时滑杆那几行不溢出(${narrow.map((row) => `${row.scroll}/${row.client}`).join(' ')})`)
    check(narrow.every((row) => row.bar >= 40), `561 宽时滑杆还能拖(最窄 ${Math.round(Math.min(...narrow.map((row) => row.bar)))}px)`)

    const dropdown = await page.evaluate(async () => {
      const trigger = [...document.querySelectorAll('[data-testid="settings-page-appearance"] [role="combobox"]')].find((el) => /Schibsted/.test(el.textContent ?? ''))
      trigger.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      const panel = document.querySelector('[role="listbox"], [role="menu"]')
      const a = trigger.getBoundingClientRect()
      const b = panel?.getBoundingClientRect()
      const inBody = panel ? !panel.closest('[data-testid="settings-page-appearance"]') : false
      return { gap: b ? b.top - a.bottom : null, left: b ? b.left - a.left : null, inBody }
    })
    await page.keyboard.press('Escape')
    await pushed()
    check(dropdown.inBody && dropdown.gap !== null && Math.abs(dropdown.gap) < 24 && Math.abs(dropdown.left) < 24, `字体下拉不被滚动区裁剪,开在触发器旁边(差 ${dropdown.gap?.toFixed(0)} / ${dropdown.left?.toFixed(0)}px)`)

    process.stdout.write('\n⑥ axe\n')
    const axe = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-testid="settings-page-appearance"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).disableRules(['color-contrast']).analyze()
    check(axe.violations.length === 0, '外观页零违例', axe.violations.map((v) => v.id).join(','))

    process.stdout.write('\n⑦ 真店规模上的读数\n')
    const tail = await measureDrag(page, cdp, '尾部挂着')
    check(tail.drag.longFrames <= BUDGET.dragLongFrames, `尾部挂着:拖动中零 ≥${LONG_FRAME_MS}ms 长帧(${tail.drag.longFrames})`)
    check(tail.yBefore === tail.yAfter, '字号拖大时,控件的位置一个像素不动')
    check(tail.duringRoot === '15px', '尾部挂着:拖动全程全局没动')
    await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => /恢复默认|Restore defaults/.test(el.textContent ?? ''))?.click())
    await pushed()
    const mounted = await mountAllMessages(page)
    process.stdout.write(`  往上翻到头:${mounted.rows} 条消息挂着,全文档 ${mounted.elements} 个元素\n`)
    const full = await measureDrag(page, cdp, '全部挂着')
    check(full.drag.longFrames <= BUDGET.dragLongFrames, `全部挂着:拖动中零 ≥${LONG_FRAME_MS}ms 长帧(${full.drag.longFrames})`)
    check(full.duringRoot === '15px', '全部挂着:拖动全程全局没动')
    await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => /恢复默认|Restore defaults/.test(el.textContent ?? ''))?.click())
    await pushed()

    process.stdout.write('\n⑧ 存盘:重开还在,旧版存盘换算成数字\n')
    await page.evaluate(() => {
      localStorage.setItem('onething.reading', JSON.stringify({ state: { fontSize: '18', leading: 'loose', flow: 'airy', measure: '90', bodyFont: 'lora', motion: 'standard', motionChosen: false }, version: 3 }))
    })
    await page.reload()
    await waitFor('重开后阅读设置贴上', () => page.evaluate(() => Boolean(window.__reading?.applied)), 30_000)
    check((await rootVar(page, '--pr-fs')) === '18px', 'v3 的字号 18 → 18px')
    check((await rootVar(page, '--pr-lh')) === '1.9', 'v3 的松 → 1.9')
    check((await rootVar(page, '--pr-flow-k')) === '2', 'v3 的舒展 → 2')
    check((await rootVar(page, '--pr-measure')) === '87%', 'v3 的字数行宽换不成百分比,落到出厂 87%')
    check((await rootVar(page, '--pr-heading-gap-k')) === '1', '标题下方是缺省 1')
    await page.evaluate(() => {
      window.localStorage.setItem('onething.reading', JSON.stringify({ state: { fontSize: 15, leading: 1.75, flow: 1.25, headingGap: 1, measure: 87 }, version: 5 }))
    })

    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-reading] ok(${LANE})—— ${results.length} 条断言\n`)
  } finally {
    await run.closeAll()
  }
}

function delay500() {
  return new Promise((resolve) => setTimeout(resolve, 500))
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-reading] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
