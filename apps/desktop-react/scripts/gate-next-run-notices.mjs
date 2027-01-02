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
const RESUME_TEXT = readFileSync(path.join(appRoot, '../../packages/backend-next/extensions/run-resume/run-resume.md'), 'utf-8').split('\n')[1]
const QUOTA = 'opencode 返回 429:OpenCode Go usage limit reached (5-hour, resets in 1h 59m). To keep going now, turn on Use balance'
const says = (text, key) => words(key).some((word) => (text ?? '').includes(word.split('{')[0] || word.split('}').at(-1)))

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

const press = (page, selector, key) =>
  page.evaluate(([sel, labels]) => {
    const el = [...document.querySelectorAll(`${sel} button`)].find((one) => !one.closest('[inert]') && labels.includes(one.textContent.trim()))
    if (!el) throw new Error(`没有按钮 ${labels.join('/')}`)
    el.click()
  }, [selector, words(key)])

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
    await seeder.stop()
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir: await run.tempDir('next-notices-udd-') })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    const connected = () => waitFor('渲染层连上新后端', () => page.evaluate(() => (window.__d0?.rpcOk ? true : undefined)), 40_000)
    await connected()
    const record = await waitFor('发现文件', () => readNextDiscovery(nextStore))
    const say = (text) => nextCall(record, 'session', 'send', { sessionId: project, text })
    await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('onething.stage') ?? '{"state":{}}')
      localStorage.setItem('onething.stage', JSON.stringify({ ...saved, state: { ...saved.state, locale: 'zh' } }))
    })
    const reload = async () => {
      await page.reload()
      await connected()
    }
    await reload()
    await ensureOverview(page, `session-row-${project}`)
    await clickTestId(page, `session-row-${project}`)

    process.stdout.write('\n① 没开成再重开:同一张卡\n')
    await page.evaluate(() => {
      window.__cards = []
      const seen = new WeakMap()
      const note = () => {
        const el = [...document.querySelectorAll('[data-testid^="thread-ref-"][data-status]')].find((one) => !one.closest('[inert]')) ?? null
        if (el && !seen.has(el)) seen.set(el, seen.size)
        const at = `${el === null ? 'none' : 'card'}:${el?.dataset.status ?? ''}`
        if (window.__cards.at(-1)?.at !== at) window.__cards.push({ at, el })
      }
      new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-status'] })
    })
    await say([openThread('方案 A', '画八个图标', 'nope'), openThread('方案 A', '画八个图标,只用直线和圆弧。\n\n1. 每个最多三笔\n2. 16px 看得清')].join('\n'))
    const opened = await until(page, 'A 做完', (now) => now.cards.length === 1 && now.cards[0].status === 'completed' && now.rows.at(-1).text.includes('echo(2)'))
    const trail = await page.evaluate(() => {
      const from = window.__cards.findIndex(({ el }) => el !== null)
      const kept = window.__cards.slice(from)
      return { steps: kept.map(({ at }) => at), same: new Set(kept.map(({ el }) => el)).size }
    })
    check(!trail.steps.includes('none:') && trail.same === 1, '从第一次出现到做完一直是同一张卡,没闪没', trail.steps.join(' → '))
    check(!opened.cards[0].text.includes('echo(') && opened.sent === 0, '做完只写做完,回话不上卡也不另起一块', opened.cards[0].text)
    const calm = opened.cards[0].line
    await delay(900)
    const cardBox = (await read(page)).cards[0].box
    const faces = () => page.evaluate((id) => {
      const row = [...document.querySelectorAll(`[data-testid="thread-ref-${id}"]`)].find((el) => !el.closest('[inert]'))
      const tail = row.querySelector('[data-testid^="thread-ref-open-"]')
      return { fill: getComputedStyle(row).backgroundColor, button: tail.textContent, seen: Number(getComputedStyle(tail.parentElement).opacity), model: Number(getComputedStyle(tail.parentElement.nextElementSibling).opacity) }
    }, opened.cards[0].id)
    await page.mouse.move(5, 400)
    await delay(400)
    const rest = await faces()
    await shot(page, '01-card')
    const at = { x: cardBox.right - 40, y: (cardBox.top + cardBox.bottom) / 2 }
    await page.mouse.move(at.x, at.y)
    await delay(400)
    const over = await faces()
    check(rest.seen === 0 && rest.model === 1 && over.seen === 1 && over.model === 0 && over.fill === rest.fill, '平时是模型名,悬停换成按钮,卡片底色不变', JSON.stringify({ rest, over }))
    await shot(page, '01-card-hover')
    await page.mouse.click(at.x, at.y)
    await until(page, '线程开在旁边', (now) => now.beside === 1)
    await delay(500)
    await shot(page, '01-card-open')
    const second = (await read(page)).cards[0].box
    await page.mouse.move(second.right - 40, (second.top + second.bottom) / 2)
    await delay(400)
    check((await faces()).button !== over.button, '开着的时候按钮换成收起', (await faces()).button)
    await shot(page, '01-card-open-hover')
    await page.mouse.click(second.right - 40, (second.top + second.bottom) / 2)
    await until(page, '再点一下关掉', (now) => now.beside === 0)
    await delay(500)
    check((await read(page)).cards[0].box.right === cardBox.right, '再点一下线程关掉,对话回到原来的宽度')
    await shot(page, '01-card-closed')
    await page.mouse.move(5, 400)
    await axe(page, '[data-pane-on] [data-testid="thread-refs"]', '线程卡')

    process.stdout.write('\n② 线程停下:只写在线程卡上\n')
    await say([openThread('方案 B', `!fail ${QUOTA}`), openThread('旧图标', '!fail fetch failed')].join('\n'))
    await until(page, '两张停下的卡', (now) => now.cards.filter((card) => card.status === 'failed').length === 2 && now.rows.at(-1).role === 'assistant')
    await page.evaluate(() => [...document.querySelectorAll('[data-testid="chat-follow-pill"]')].filter((el) => !el.closest('[inert]')).at(-1)?.click())
    await delay(900)
    const now2 = await read(page)
    check(now2.notices.length === 0 && now2.card === null, '输入框上方没有线程的报错')
    check(says(now2.cards.find((card) => card.text.includes('方案 B')).text, 'runFault.quota') && says(now2.cards.find((card) => card.text.includes('旧图标')).text, 'runFault.network'), '停下的原因写在各自的线程卡上')
    check(now2.red === 0 && now2.sent === 0, '对话里没有红框,也没有「出错停下了」')
    check(now2.cards.every((card) => card.line === calm), '线程卡的高度不随状态变', now2.cards.map((card) => card.line).join('/'))
    const stoppedCard = now2.cards.find((card) => card.closable)
    const closeSeen = () => page.evaluate((id) => Number(getComputedStyle([...document.querySelectorAll(`[data-testid="thread-ref-close-${id}"]`)].find((el) => !el.closest('[inert]')).parentElement).opacity), stoppedCard.id)
    await page.mouse.move(5, 400)
    await delay(400)
    const closeAtRest = await closeSeen()
    await page.mouse.move(stoppedCard.box.left + 60, (stoppedCard.box.top + stoppedCard.box.bottom) / 2)
    await delay(400)
    check(closeAtRest === 0 && (await closeSeen()) === 1, '停下的卡片:关闭钮悬停才出现')
    await page.mouse.move(5, 400)
    await shot(page, '02-threads-stopped')
    await clickTestId(page, `thread-ref-open-${now2.cards.find((card) => card.text.includes('方案 B')).id}`)
    const inThread = await until(page, '线程自己的横条', (now) => now.beside === 1 && now.notices.length === 1)
    check(inThread.notices[0].kind === 'quota', '打开那个线程,它的报错在它自己的输入框上方')
    await delay(500)
    const cut = await page.evaluate(() => [...document.querySelectorAll('[data-testid="run-notice-quota"] span')].filter((el) => !el.closest('[inert]') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === 'ellipsis').map((el) => el.textContent))
    check(cut.length === 0, '窄的线程栏里,原因和恢复时间都写全', cut.join(' / '))
    await shot(page, '02-thread-own')
    await clickTestId(page, `thread-ref-open-${now2.cards.find((card) => card.text.includes('方案 B')).id}`)
    await until(page, '线程收起', (now) => now.beside === 0)

    process.stdout.write('\n③ 自己停下:一条横条;恢复后继续约上、重开还在、能取消\n')
    await say(`!fail ${QUOTA}`)
    await until(page, '自己的报错', (now) => now.notices.length === 1 && now.notices[0].kind === 'quota')
    await delay(700)
    const own1 = await read(page)
    check(own1.notices[0].buttons.some((b) => words('runNotice.book').includes(b)), '主按钮是恢复后继续', own1.notices[0].text)
    check(own1.card.height <= 44, `横条只有一行高(${own1.card.height}px)`)
    check(own1.card.bottom <= own1.composer.top && own1.composer.top - own1.card.bottom <= 10, `贴在输入框上方(${own1.composer.top - own1.card.bottom}px)`)
    check(own1.rows.at(-1).box.bottom <= own1.card.top, '最后一条消息没有被横条盖住', `${own1.rows.at(-1).box.bottom} / ${own1.card.top} ${JSON.stringify(own1.scroll)}`)
    await shot(page, '03-bar')
    await axe(page, '[data-testid="run-notices"]', '报错横条')
    await press(page, '[data-testid="run-notice-quota"]', 'runNotice.detail')
    await until(page, '详情摊开', (now) => now.notices.some((notice) => notice.text.includes('To keep going now')))
    await shot(page, '03-detail')
    await press(page, '[data-testid="run-notice-quota"]', 'runNotice.detail')
    await press(page, '[data-testid="run-notice-quota"]', 'runNotice.book')
    const booked = await until(page, '约上了', (now) => now.booking !== null && now.notices.length === 0)
    check(/\d\d:\d\d/.test(booked.booking), '输入框下面写着时刻', booked.booking)
    await shot(page, '04-booked')
    await reload()
    await until(page, '重开之后还约着', (now) => now.booking !== null)
    await press(page, '[data-testid="run-booking"]', 'runNotice.cancel')
    await until(page, '取消之后报错回来', (now) => now.booking === null && now.notices.some((notice) => notice.kind === 'quota'))
    check(true, '约好的落了盘;取消之后回到可以选的样子')

    process.stdout.write('\n④ 关掉\n')
    await page.evaluate(() => [...document.querySelectorAll('[data-testid="run-notice-quota"] [data-testid="run-notice-close"]')].find((el) => !el.closest('[inert]')).click())
    await until(page, '横条没了', (now) => now.notices.length === 0)
    const network = (await read(page)).cards.find((card) => card.text.includes('旧图标'))
    await clickTestId(page, `thread-ref-close-${network.id}`)
    await until(page, '那张卡没了', (now) => !now.cards.some((card) => card.id === network.id))
    await reload()
    await until(page, '重开之后对话回来', (now) => now.cards.length > 0)
    await delay(1200)
    const again = await read(page)
    check(again.notices.length === 0 && again.cards.length === 2, '关掉的重开也不回来')

    process.stdout.write('\n⑤ 重试:发给 AI 的那句话画成你的消息\n')
    await say('!fail claude 返回 0:Connection error.')
    const own = await until(page, '主会话的报错', (now) => now.notices.some((notice) => notice.kind === 'network'))
    check(own.red === 0 && own.rows.at(-1).role === 'user', '没写出字的那一轮不留空行', own.notices[0].text)
    await delay(700)
    const pinned = await read(page)
    check(pinned.rows.at(-1).box.bottom <= pinned.card.top, '跟着底的时候横条冒出来,最后一条也不被盖住', `${pinned.rows.at(-1).box.bottom} / ${pinned.card.top}`)
    await shot(page, '05-own')
    await press(page, '[data-testid="run-notice-network"]', 'runNotice.retry')
    const resumed = await until(page, '接着做完了', (now) => now.notices.length === 0 && now.rows.at(-1).role === 'assistant' && now.rows.at(-1).text.includes('echo('))
    const spoken = resumed.rows.filter((row) => row.role === 'user').at(-1).text
    check(spoken.includes(RESUME_TEXT), '「继续」那句原样画成用户消息', spoken)
    await delay(500)
    await shot(page, '05-resumed')

    process.stdout.write('\n⑥ 换模型继续\n')
    await say('!fail opencode 返回 402:402 Insufficient Balance')
    await until(page, '余额用完', (now) => now.notices.some((notice) => notice.kind === 'balance'))
    await delay(700)
    const beforePick = (await read(page)).rows.at(-1).box.bottom
    await press(page, '[data-testid="run-notice-balance"]', 'runNotice.swapAndGo')
    await waitFor('模型面板打开', () => page.evaluate(() => Boolean([...document.querySelectorAll('[data-model-picker]')].find((el) => !el.closest('[inert]')))), 5000)
    await delay(500)
    const picking = await page.evaluate(() => getComputedStyle([...document.querySelectorAll('[data-composer-above]')].find((el) => !el.closest('[inert]'))).visibility)
    check(picking === 'hidden' && (await read(page)).rows.at(-1).box.bottom === beforePick, '模型面板占横条的位置,对话一像素不动')
    await shot(page, '06-swap')
    await page.keyboard.press('Escape')
    await until(page, '没选就还在', (now) => now.notices.length === 1)
    await say('先不管了')
    await until(page, '说了新的话,报错消失', (now) => now.notices.length === 0)
    check(true, '没选模型报错还在;说了别的话它就走')

    process.stdout.write('\n⑦ 窄窗与深色\n')
    await say('!fail opencode 返回 429:usage limit reached (5-hour, resets in 1h 59m)')
    await until(page, '横条', (now) => now.notices.length === 1)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await shot(page, '07-dark')
    await axe(page, '[data-testid="run-notices"]', '深色的报错横条')
    await cdp.send('Emulation.setEmulatedMedia', { features: [] })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 800))
    await delay(500)
    check((await read(page)).overflow <= 0, '900 宽不横向溢出')
    await shot(page, '08-narrow')
    check(pageErrors.length === 0, '页面没有未捕获的异常', pageErrors.slice(0, 2).join(' | '))
  } finally {
    await run.closeAll()
  }
  process.stdout.write(`\n[gate:next-run-notices] 绿 —— ${passed} 条全过\n`)
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-run-notices] 红 —— ${error?.stack ?? error}\n`)
  process.exit(1)
})
