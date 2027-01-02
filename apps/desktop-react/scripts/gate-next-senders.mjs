#!/usr/bin/env node
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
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
  prepareArtifacts,
  readNextDiscovery,
  waitFor,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null
const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
const words = (key) => DICTS.map((src) => new RegExp(`'${key.replace(/\./g, '\\.')}': '((?:[^'\\\\]|\\\\.)*)'`).exec(src)[1])

let passed = 0
function check(ok, label, detail = '') {
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label} ${detail}`)
  passed += 1
}

async function shot(page, name) {
  if (shotsDir === null) return
  mkdirSync(shotsDir, { recursive: true })
  await delay(450)
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

const read = (page) =>
  page.evaluate(() => {
    const shown = (el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0
    const all = (selector) => [...document.querySelectorAll(selector)].filter(shown)
    const box = (el) => {
      const r = el.getBoundingClientRect()
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) }
    }
    return {
      cards: all('[data-testid^="thread-ref-"][data-status]').map((el) => ({ id: el.dataset.testid.slice('thread-ref-'.length), status: el.dataset.status, text: el.textContent, box: box(el), line: box(el.lastElementChild).height, closable: Boolean(el.querySelector('[data-testid^="thread-ref-close-"]')) })),
      notices: all('[data-testid^="run-notice-"]:not(button)').map((el) => ({ kind: el.dataset.testid.slice('run-notice-'.length), text: el.textContent, buttons: [...el.querySelectorAll('button')].map((one) => one.textContent.trim()).filter(Boolean) })),
      card: all('[data-testid="run-notices"]').map(box)[0] ?? null,
      composer: all('[data-composer-rest]').map(box)[0] ?? null,
      booking: all('[data-testid="run-booking"]')[0]?.textContent ?? null,
      beside: all('[data-shelf] [data-testid="chat-stream"]').length,
      sent: all('[data-testid="sent-message"]').length,
      red: all('[data-slot="error"]').length,
      scroll: all('[data-follow]').map((el) => ({ mode: el.dataset.follow, top: Math.round(el.scrollTop), rest: Math.round(el.scrollHeight - el.clientHeight - el.scrollTop), inset: getComputedStyle(el).paddingBlockEnd })),
      rows: all('[data-message-id]').map((el) => ({ role: el.dataset.role, text: el.textContent, box: box(el) })),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })

const until = (page, label, test, ms = 20_000) => waitFor(label, async () => {
  const now = await read(page)
  return now && test(now) ? now : undefined
}, ms, 30)

const openThread = (title, instructions, model) => `!tool thread_open ${JSON.stringify({ title, instructions, ...(model ? { model } : {}) })}`

async function axe(page, selector, label) {
  const result = await new AxeBuilder({ page }).setLegacyMode(true).include(selector).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  check(result.violations.length === 0, `${label} axe 零违例`, result.violations.map((v) => `${v.id}:${v.nodes.map((n) => n.failureSummary).join('|')}`).join(', '))
}

async function main() {
  const run = createGateRun()
  try {
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    const nextStore = await run.tempDir('next-notices-store-')
    const workdir = await run.tempDir('next-notices-work-')
    const env = { ...nextGateEnv({ nextStore, shellStore: await run.tempDir('next-notices-shell-'), distDir: artifacts.distDir }), HOME: await run.tempDir('next-notices-home-') }
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const { id: project } = await nextCall(seeder.record, 'session', 'create', { kind: 'project', title: '菜单图标', workdir })
    const { id: coding } = await nextCall(seeder.record, 'session', 'create', { kind: 'coding', title: '跑命令', workdir })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    await nextCall(seeder.record, 'session', 'configure', { sessionId: coding, set: { yolo: true } })
    await seeder.stop()
    const { page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir: await run.tempDir('next-notices-udd-') })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    const connected = () => waitFor('渲染层连上新后端', () => page.evaluate(() => (window.__d0?.rpcOk ? true : undefined)), 40_000)
    await connected()
    const record = await waitFor('发现文件', () => readNextDiscovery(nextStore))
    const say = (sessionId, text) => nextCall(record, 'session', 'send', { sessionId, text })
    const reload = async () => {
      await page.reload()
      await connected()
    }
    await waitFor('界面换成中文', async () => {
      await page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem('onething.stage') ?? '{"state":{}}')
        localStorage.setItem('onething.stage', JSON.stringify({ ...saved, state: { ...saved.state, locale: 'zh' } }))
      })
      await reload()
      return page.evaluate(() => JSON.parse(localStorage.getItem('onething.stage')).state.locale === 'zh' || undefined)
    }, 30_000, 100)
    const enter = async (id) => {
      await ensureOverview(page, `session-row-${id}`)
      await clickTestId(page, `session-row-${id}`)
    }

    const lineOf = (writer) => page.evaluate((kind) => {
      const row = [...document.querySelectorAll(`[data-testid="sent-message"][data-writer="${kind}"]`)].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)
      if (!row) return undefined
      const head = row.querySelector('[data-testid="sent-message-head"]')
      const tail = head.lastElementChild
      const box = head.getBoundingClientRect()
      return {
        text: head.textContent,
        role: row.closest('article').dataset.role,
        height: Math.round(box.height),
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
        tail: Number(getComputedStyle(tail).opacity),
        face: getComputedStyle(head).backgroundColor,
        open: head.getAttribute('aria-expanded') === 'true',
        whole: row.textContent,
        opens: Boolean(row.querySelector('[data-testid="sent-message-open"]')),
      }
    }, writer)
    const lineUntil = (writer, label, test) => waitFor(label, async () => {
      const now = await lineOf(writer)
      return now && test(now) ? now : undefined
    }, 20_000, 30)

    const clear = (color) => color === 'rgba(0, 0, 0, 0)'
    const provesLine = async (writer, expected) => {
      await page.mouse.move(4, 4)
      const rest = await lineUntil(writer, `${writer} 那一行`, (now) => now.tail === 0)
      check(rest.role === 'session' && expected.every((word) => rest.text.includes(word)), '画成左边一行,写明是谁和结果', rest.text)
      check(rest.height <= 26, '只占一行', `${rest.height}px`)
      await shot(page, `${writer}-rest`)
      await page.mouse.move(rest.x, rest.y)
      const hover = await lineUntil(writer, '悬停后时间和箭头出现', (now) => now.tail === 1)
      check(clear(rest.face) && clear(hover.face), '时间和箭头悬停才出现,整行没有悬停底色')
      await shot(page, `${writer}-hover`)
      await page.mouse.click(hover.x, hover.y)
      const open = await lineUntil(writer, '点开', (now) => now.open)
      check(open.whole.length > open.text.length, '点开看得到全文')
      await shot(page, `${writer}-open`)
      await axe(page, `[data-testid="sent-message"][data-writer="${writer}"]`, `${writer} 点开`)
      await page.mouse.move(4, 4)
      await lineUntil(writer, '鼠标移开后时间和箭头又收起来', (now) => now.tail === 0)
      check(true, '点过之后移开鼠标,时间和箭头也收起来')
      return open
    }

    process.stdout.write('\n① 后台命令结束\n')
    await enter(coding)
    await say(coding, `!tool bash ${JSON.stringify({ desc: '跑命令', command: 'sleep 1; echo 好了', wait: 0 })}`)
    await provesLine('task', [words('chat.sent.task')[0], 'sleep 1'])

    process.stdout.write('\n② 线程自己的会话里,项目派来的活\n')
    await enter(project)
    await say(project, openThread('方案 A', '画八个图标,只用直线和圆弧。\n\n1. 每个最多三笔\n2. 16px 看得清'))
    const ready = await until(page, '线程做完', (now) => now.cards.some((card) => card.status === 'completed'))
    await clickTestId(page, `thread-ref-open-${ready.cards[0].id}`)
    const order = await provesLine('parent', ['菜单图标', '画八个图标'])
    check(order.opens, '点开有「打开会话」')
    check(pageErrors.length === 0, '页面没有未捕获的异常', pageErrors.slice(0, 2).join(' | '))
  } finally {
    await run.closeAll()
  }
  process.stdout.write(`\n[gate:next-senders] 绿 —— ${passed} 条全过\n`)
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-senders] 红 —— ${error?.stack ?? error}\n`)
  process.exit(1)
})
