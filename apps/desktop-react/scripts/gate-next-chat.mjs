#!/usr/bin/env node
/**
 * `gate:next-chat` —— S4-b 笔 2「第一条路」的离屏真机门(正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 2)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商),旧会话列表与聊天区吃新数据层:
 *  ① 预建的两条会话出现在会话列表里(新后端的 `session.list` → `card-summary` → 旧树);
 *  ② 点开一条,看到它的历史(`session.get` → 契约 `fold` → `folded-view`);
 *  ③ 发 `!stream <字数> <毫秒>`:流式期间正文**在长**(逐帧取样,字数单调涨、涨过好几档),收尾时与账本里
 *     `part/end` 的文字逐字相等;同时量这一段的帧(帧数、最长一帧、≥50ms 长帧个数);
 *  ④ 在总览上点「新会话」→ 新后端真的多一条、列表多一行、聊天区是空的 → 发「hi」→ 最后是 `echo(1): hi`;
 *  ⑤ 发 `!hang`(吐两个字就挂起)→ 发送键翻成停止 → 点它 → 收成中止:键翻回发送、账本记 `run/end aborted`、
 *     那两个字留在屏上。
 *
 * 读数(交回里要的那两个数):**首屏**(拉起窗 → 两条预建会话都画出来,与点开会话 → 历史上屏两段)与
 * **流式期间的帧**。这一笔还没有第 5 轴的预算(那是笔 3 的 `gate:next-chat-layout`),这里只报不判,
 * 长帧个数例外:判 0(新数据层在流式期间不该制造长帧,余量一个数量级)。
 *
 * 纪律(`scripts/lib/next-desktop-harness.mjs` 文件头):产物进门自己的构建目录(不覆盖 `dist/` 与
 * `dist-electron/`)、屏外档、临时 `--user-data-dir`、新旧 store 全是临时目录、`file` 档钥匙、假服务商、
 * 不起 vite dev server、输入只走 `page.evaluate` / CDP、`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-chat [-- --build-dir=<目录>] [-- --no-build]`。
 * 构建目录缺省 `node_modules/.cache/gate-next-desktop`;`--no-build` 复用上一趟打好的那份。
 */
import path from 'node:path'
import {
  appRoot,
  clickComposerSend,
  clickTestId,
  composerMode,
  createGateRun,
  gateArgs,
  hasTestId,
  nextCall,
  nextGateEnv,
  prepareArtifacts,
  readNextDiscovery,
  readPaneMessages,
  typeIntoComposer,
  waitFor,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))

const STREAM_CHARS = 160
const STREAM_PACE_MS = 12
const STREAM_TEXT = '0123456789'.repeat(Math.ceil(STREAM_CHARS / 10)).slice(0, STREAM_CHARS)

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

/** 预建一条会话:建、发一句、等这一轮收场。 */
async function seedSession(record, title, text) {
  const { id } = await nextCall(record, 'session', 'create', { title })
  await nextCall(record, 'session', 'send', { sessionId: id, text })
  await waitFor(`预建会话「${title}」那一轮收场`, async () => {
    const fold = await nextCall(record, 'session', 'get', { sessionId: id })
    const reply = fold.messages.filter((m) => m.role === 'assistant').at(-1)
    return reply && reply.status !== 'streaming'
  })
  return id
}

async function lastAssistantOf(record, sessionId) {
  const fold = await nextCall(record, 'session', 'get', { sessionId })
  return fold.messages.filter((m) => m.role === 'assistant').at(-1)
}

async function rowsShown(page, ids) {
  return page.evaluate((list) => list.every((id) => document.querySelector(`[data-testid="session-row-${id}"]`)), ids)
}

/** 会话总览不在屏上就从 Dock 叫出来(在屏上再点一次会把它收起,所以先看)。 */
async function ensureOverview(page, probeTestId) {
  if (await hasTestId(page, probeTestId)) return
  await waitFor('Dock 上的「会话总览」瓦就位', () => hasTestId(page, 'dock-tile-sessions'))
  await clickTestId(page, 'dock-tile-sessions')
  await waitFor(`总览画出 ${probeTestId}`, () => hasTestId(page, probeTestId))
}

/**
 * 逐帧取样:每一帧记一次「最后一条助手消息的正文长度」与帧间隔,直到 `stop()`。装在点发送之前,
 * 收在发送键翻回「发送」之后 —— 取样窗口只盖流式那一段(门自己的等待不算进产品,壳 CLAUDE.md 判例)。
 */
async function startFrameSampler(page) {
  await page.evaluate(() => {
    const sampler = { samples: [], gaps: [], frames: 0, running: true, last: performance.now() }
    window.__nextChatSampler = sampler
    const lastAssistant = () => {
      const rows = document.querySelectorAll('[data-pane-on] [data-message-id][data-role="assistant"]')
      const row = rows[rows.length - 1]
      return row ? { id: row.getAttribute('data-message-id'), length: (row.textContent ?? '').length } : { id: null, length: 0 }
    }
    const tick = (now) => {
      if (!sampler.running) return
      sampler.frames += 1
      sampler.gaps.push(now - sampler.last)
      sampler.last = now
      sampler.samples.push(lastAssistant())
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function stopFrameSampler(page) {
  return page.evaluate(() => {
    const sampler = window.__nextChatSampler
    sampler.running = false
    const gaps = sampler.gaps.slice(1)
    return {
      frames: sampler.frames,
      samples: sampler.samples,
      maxGap: gaps.length ? Math.max(...gaps) : 0,
      longFrames: gaps.filter((gap) => gap >= 50).length,
    }
  })
}

async function main() {
  const run = createGateRun()
  const readings = {}
  try {
    process.stdout.write('\n[1/6] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-chat-gate-next-store-')
    const shellStore = await run.tempDir('next-chat-gate-shell-store-')
    const userDataDir = await run.tempDir('next-chat-gate-udd-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

    process.stdout.write('\n[2/6] 预建两条会话(独立起一台新后端,建完停掉;之后桌面自己拉起它那一台)\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const seededA = await seedSession(seeder.record, '甲 · 预建会话', 'seed-a')
    const seededB = await seedSession(seeder.record, '乙 · 预建会话', 'seed-b')
    check(Boolean(seededA && seededB), `预建了两条:${seededA} / ${seededB}`)
    await seeder.stop()

    process.stdout.write('\n[3/6] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)→ ① 两条出现在会话列表\n')
    const launchedAt = Date.now()
    const { page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    const probe = await waitFor('渲染层连上新后端(backend.status 一次往返)', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    check(probe.backend === 'next' && probe.rpcOk === true, `连上的是新后端(baseUrl=${probe.baseUrl})`, probe.error ?? '')
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    check(record.pid !== seeder.child.pid, `桌面自己拉起了新后端(pid ${record.pid})`)

    await waitFor('Dock 就位', () => page.evaluate(() => Boolean(document.querySelector('[data-testid^="dock-tile-"]'))))
    if (!(await rowsShown(page, [seededA, seededB]))) await ensureOverview(page, `session-row-${seededA}`)
    await waitFor('两条预建会话都画出来', () => rowsShown(page, [seededA, seededB]))
    readings.firstScreenMs = Date.now() - launchedAt
    check(true, `两条预建会话都在列表里(拉起窗 → 两行上屏 ${readings.firstScreenMs}ms)`)

    process.stdout.write('\n[4/6] ② 点开「甲」看到历史 → ③ 发 !stream,流式期间正文在长\n')
    const clickedAt = Date.now()
    await clickTestId(page, `session-row-${seededA}`)
    const history = await waitFor('甲的历史上屏', async () => {
      const tree = await readPaneMessages(page)
      const user = tree.find((m) => m.role === 'user' && m.text.includes('seed-a'))
      const reply = tree.find((m) => m.role === 'assistant' && m.text.includes('echo(1): seed-a'))
      return user && reply ? tree : undefined
    })
    readings.openHistoryMs = Date.now() - clickedAt
    check(history.length === 2, `历史两条(用户 seed-a + 回答 echo(1): seed-a),点开 → 上屏 ${readings.openHistoryMs}ms`)
    check((await composerMode(page)) === 'send', '闲时发送键是「发送」')

    await typeIntoComposer(page, `!stream ${STREAM_CHARS} ${STREAM_PACE_MS}`)
    await startFrameSampler(page)
    await clickComposerSend(page)
    await waitFor('发送键翻成「停止」(这一轮在跑)', async () => (await composerMode(page)) === 'stop', 10_000, 10)
    await waitFor('流式收尾:正文是那一串数字、发送键翻回「发送」', async () => {
      const tree = await readPaneMessages(page)
      const reply = tree.filter((m) => m.role === 'assistant').at(-1)
      return reply?.text.includes(STREAM_TEXT) && (await composerMode(page)) === 'send'
    }, 30_000, 20)
    const frames = await stopFrameSampler(page)
    // 只看这一轮那条回答(取样窗口开头那几帧,最后一条助手消息还是上一轮的那条)。
    const streamId = frames.samples.at(-1)?.id
    const lengths = frames.samples.filter((sample) => sample.id === streamId).map((sample) => sample.length)
    const grew = new Set(lengths.filter((n) => n > 0 && n < STREAM_CHARS))
    readings.stream = { frames: frames.frames, distinctLengths: grew.size, maxGapMs: Math.round(frames.maxGap), longFrames: frames.longFrames }
    const shrinks = lengths.filter((n, i) => i > 0 && n < lengths[i - 1]).length
    check(grew.size >= 8, `流式期间正文在长:这一轮的回答在取样里出现 ${grew.size} 种中间长度(共 ${frames.frames} 帧)`)
    check(shrinks === 0, '这一轮的回答逐帧单调不回缩', `回缩 ${shrinks} 次`)
    check(frames.longFrames === 0, `流式期间零个 ≥50ms 长帧(最长一帧 ${Math.round(frames.maxGap)}ms)`)
    const streamed = await lastAssistantOf(record, seededA)
    const ledgerText = streamed.parts.filter((p) => p.kind === 'text').map((p) => p.content).join('')
    check(ledgerText === STREAM_TEXT && streamed.status === 'completed', '账本里 part/end 的文字与屏上逐字相等,这一轮 completed')

    process.stdout.write('\n[5/6] ④ 总览上点「新会话」→ 新后端多一条、列表多一行 → 发 hi → echo(1): hi\n')
    const before = (await nextCall(record, 'session', 'list', {})).items.map((c) => c.id)
    await ensureOverview(page, 'expose-new-session')
    await clickTestId(page, 'expose-new-session')
    const createdId = await waitFor('新后端的会话列表里多出一条', async () => {
      const fresh = (await nextCall(record, 'session', 'list', {})).items.filter((c) => !before.includes(c.id))
      return fresh.length === 1 ? fresh[0].id : undefined
    })
    check(Boolean(createdId), `真的建出来一条:${createdId}(建之前 ${before.length} 条)`)
    await waitFor('列表里多了那一行', () => rowsShown(page, [createdId]))
    await waitFor('聊天区换成了新会话(空的)', async () => (await readPaneMessages(page)).length === 0)
    check(true, '列表多一行、聊天区进了新会话(0 条)')
    await typeIntoComposer(page, 'hi')
    await clickComposerSend(page)
    const echoed = await waitFor('回答上屏:echo(1): hi', async () => {
      const tree = await readPaneMessages(page)
      const reply = tree.filter((m) => m.role === 'assistant').at(-1)
      return reply?.text.includes('echo(1): hi') && (await composerMode(page)) === 'send' ? tree : undefined
    })
    check(echoed.filter((m) => m.role === 'user').length === 1, '新会话里一问一答,乐观条被认领(没有第二条自己的话)')
    check((await lastAssistantOf(record, createdId))?.status === 'completed', '账本里那一轮 completed')

    process.stdout.write('\n[6/6] ⑤ 发 !hang → 点停止 → 收成中止\n')
    await typeIntoComposer(page, '!hang')
    await clickComposerSend(page)
    await waitFor('挂起前吐的那两个字上屏、发送键是「停止」', async () => {
      const tree = await readPaneMessages(page)
      const reply = tree.filter((m) => m.role === 'assistant').at(-1)
      return reply?.text.includes('我想') && (await composerMode(page)) === 'stop'
    })
    await clickComposerSend(page)
    await waitFor('收尾:发送键翻回「发送」', async () => (await composerMode(page)) === 'send')
    const aborted = await lastAssistantOf(record, createdId)
    check(aborted?.status === 'aborted', `账本里那一轮 aborted(读到 ${aborted?.status})`)
    const tail = (await readPaneMessages(page)).filter((m) => m.role === 'assistant').at(-1)
    check(Boolean(tail?.text.includes('我想')), '中止之后那两个字留在屏上')

    check(pageErrors.length === 0, '页面没有未捕获的异常', pageErrors.slice(0, 3).join(' | '))
  } finally {
    await run.closeAll()
  }

  process.stdout.write(`\n[gate:next-chat] ${results.length}/${results.length} 条通过\n`)
  process.stdout.write(
    `[gate:next-chat] 读数:首屏 ${readings.firstScreenMs}ms(拉起窗 → 两行上屏)/ 点开 → 历史上屏 ${readings.openHistoryMs}ms;`
      + `流式 ${STREAM_CHARS} 字 × ${STREAM_PACE_MS}ms:${readings.stream?.frames} 帧、${readings.stream?.distinctLengths} 种中间长度、`
      + `最长一帧 ${readings.stream?.maxGapMs}ms、≥50ms 长帧 ${readings.stream?.longFrames} 个\n`,
  )
  process.stdout.write('[gate:next-chat] ok —— 列表第一页、打开、发一句、流式、新建、停止都走新后端\n')
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-chat] FAILED:${error?.stack ?? error}\n`)
  process.exit(1)
})
