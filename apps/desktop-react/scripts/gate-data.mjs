#!/usr/bin/env node
/**
 * React 壳 D1 的验收门 —— **脚本级,拒人肉 QA**(方案 §4 P1 那一行门)。
 *
 * D0 的门(gate-connect.mjs)证的是「连得上」:一次真 RPC 往返 + 一条 SSE 到达。
 * D1 要证的是**屏幕上画的就是 core 里的那批会话**,所以这一条门只问三件事:
 *
 *  ① 脚本用发现文件里的 token 直接造两条会话(`sessions.create`),再往其中一条
 *     里塞一条用户消息(`sessions.addSystemMessage`)—— 全程绕开应用,数据是
 *     「别人写进 store 的」而不是应用自己造的;
 *  ② 拉起应用 → 打开 Dock 上那块「会话总览」→ 断言**渲染出来的会话集合**
 *     (id 与标题)与直接 HTTP `sessions.listMeta` 返回的**逐条相等**
 *     (集合相等,不是「包含」—— 多画一条假卡同样是红);
 *  ③ 对其中一条开 Quick Look → 断言首页消息的**正文出现在 DOM 里**。
 *
 * 跑法:`node scripts/gate-data.mjs`
 * (仓根先 `bun run server:build`,本目录先 `npm run app:build`)。
 * 可重复:每次一个全新的临时 store,跑完删干净。
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
// Electron 本体不在这个应用里重装一份 —— 理由见 gate-connect.mjs 顶部那段。
import electronBinary from 'electron'
import { openSidebar } from './lib/shell-entries.mjs'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(appRoot, '../..')
const serverEntry = path.join(repoRoot, 'dist/server/main.js')
const mainEntry = path.join(appRoot, 'dist-electron/main.cjs')

/** 两条会话的名字。刻意一中一英:标题是**数据**,不该被 i18n 碰。 */
const SESSION_NAMES = ['D1 门 · 甲会话', 'd1-gate-beta']
/** 塞进甲会话的那条用户消息的正文 —— ③ 就是在 DOM 里找这一句。 */
const MESSAGE_TEXT = 'D1 门:这一句必须出现在 Quick Look 里'

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function readDiscovery(store) {
  try {
    return JSON.parse(readFileSync(path.join(store, 'run', 'http.json'), 'utf-8'))
  } catch {
    return undefined
  }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function portConnects(host, port) {
  return new Promise(resolve => {
    const socket = connect({ host, port })
    const settle = value => {
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(500)
    socket.once('connect', () => settle(true))
    socket.once('timeout', () => settle(false))
    socket.once('error', () => settle(false))
  })
}

async function waitFor(label, predicate, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await predicate()
    if (last) return last
    await delay(150)
  }
  throw new Error(`超时(${timeoutMs}ms)等待:${label}\n最后一次读数:${JSON.stringify(last)}`)
}

function assert(condition, message) {
  if (!condition) throw new Error(`断言失败:${message}`)
  console.log(`  ✓ ${message}`)
}

/** 用发现文件里的 token 打一条真 RPC —— 这是脚本侧「别人写进 store」的那只手。 */
async function rpc(record, domain, method, payload = {}) {
  const response = await fetch(`http://${record.host}:${record.port}/api/rpc`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(record.token ? { authorization: `Bearer ${record.token}` } : {}),
    },
    body: JSON.stringify({ domain, method, payload }),
  })
  if (!response.ok) throw new Error(`rpc ${domain}.${method} HTTP ${response.status}`)
  const body = await response.json()
  // rpc 信封(@shared/ipc/rpc.ts):{ ok:true, data } | { ok:false, error }。
  if (!body || body.ok !== true) {
    throw new Error(`rpc ${domain}.${method} 失败:${JSON.stringify(body?.error ?? body)}`)
  }
  return body.data
}

/**
 * 点一个 testid。**用 element.click() 而不是 playwright 的 page.click** ——
 * 后者要先过一遍「可见 / 稳定 / 没被别的东西挡住」的可操作性判定,而这块壳上
 * Dock 有磁性放大动画、卡上的预览眼睛平时 opacity 为 0(占位常驻、hover 才显形),
 * 于是那套判定会一直重试到超时。这条门要证的是**数据**,不是命中测试;
 * element.click() 派发的仍是一次真事件、走的仍是 React 那个 onClick。
 */
async function clickTestId(page, testId) {
  const clicked = await page.evaluate(id => {
    const el = document.querySelector(`[data-testid="${id}"]`)
    if (!el) return false
    el.click()
    return true
  }, testId)
  if (!clicked) throw new Error(`点不到:[data-testid="${testId}"] 不在 DOM 里`)
}

const sortByTitle = rows => [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

async function main() {
  if (!existsSync(serverEntry)) {
    console.error(`[d1-gate] 找不到 ${path.relative(repoRoot, serverEntry)} —— 先在仓根跑 \`bun run server:build\``)
    process.exit(1)
  }
  if (!existsSync(mainEntry) || !existsSync(path.join(appRoot, 'dist/index.html'))) {
    console.error('[d1-gate] 找不到构建产物 —— 先跑 `npm run app:build`')
    process.exit(1)
  }

  const store = await mkdtemp(path.join(tmpdir(), 'd1-gate-'))
  let server
  let app
  try {
    console.log('\n[1/4] 起一台 core,并用 token 直接往 store 里写两条会话')
    server = spawn(process.execPath, [serverEntry], {
      cwd: repoRoot,
      env: { ...process.env, ONETHING_BACKEND_NEXT: '0', ONETHING_STORE_PATH: store, ONETHING_CREDENTIALS_KEYRING: 'file' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const serverErr = []
    server.stderr.on('data', chunk => serverErr.push(chunk.toString()))

    const record = await waitFor('core 写出发现文件', () => {
      const found = readDiscovery(store)
      return found && found.pid === server.pid ? found : undefined
    }).catch(error => {
      throw new Error(`${error.message}\nserver stderr:\n${serverErr.join('')}`)
    })
    assert(await portConnects(record.host, record.port), `core 端口 ${record.port} 可连`)

    const created = []
    for (const name of SESSION_NAMES) {
      const result = await rpc(record, 'sessions', 'create', { name })
      const id = result?.session?.id
      if (!id) throw new Error(`sessions.create 没给出会话 id:${JSON.stringify(result)}`)
      created.push({ id, name })
    }
    assert(created.length === 2, `建了两条会话:${created.map(s => s.id).join(', ')}`)

    const target = created[0]
    await rpc(record, 'sessions', 'addSystemMessage', {
      sessionId: target.id,
      message: {
        id: `d1-gate-${Date.now()}`,
        role: 'user',
        content: MESSAGE_TEXT,
        timestamp: Date.now(),
      },
    })
    const page1 = await rpc(record, 'sessions', 'getMessagesPage', {
      sessionId: target.id,
      limit: 20,
      anchor: 'tail',
    })
    assert(
      (page1.messages ?? []).some(m => m.content === MESSAGE_TEXT),
      'HTTP 侧确认那条消息真的落库了',
    )

    // 这一份是「事实」,应用画出来的必须与它逐条相等。
    const listed = await rpc(record, 'sessions', 'listMeta', {})
    const expected = sortByTitle((listed.sessions ?? []).map(s => ({ id: s.id, title: s.name })))
    assert(expected.length === 2, `listMeta 说 store 里有 ${expected.length} 条会话`)

    console.log('\n[2/4] 拉起应用,等它连上同一台 core')
    app = await electron.launch({
      executablePath: electronBinary,
      args: [mainEntry],
      env: { ...process.env, ONETHING_BACKEND_NEXT: '0', ONETHING_STORE_PATH: store, ONETHING_CREDENTIALS_KEYRING: 'file', ONETHING_REACT_DEV_SERVER_URL: '' },
    })
    const page = await app.firstWindow()
    const probe = await waitFor('渲染层完成一次 RPC 往返', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && value.rpcOk ? value : undefined
    })
    assert(probe.rpcOk === true, `连上了同一台 core(baseUrl=${probe.baseUrl})`)

    console.log('\n[3/4] 打开会话总览,断言渲染出的会话集合 = listMeta')
    /*
     * ── 「渲染出的集合」在树形列表里是什么(09-04 方向 A)────────────────────
     * 列表从卡网格变成了 `role="tree"`。09-04 下午分节可折叠之后层级下沉一级:
     * **节头 `aria-level="1"`**、顶层会话行 `aria-level="2"`、房间的子行
     * (`work` / `agent`)`aria-level="3"` 且**只在父行展开时才在 DOM 里**。
     * 所以「屏幕上的集合 = listMeta」这句话在一般情形下要先展开所有房间才成立。
     *
     * 这道门的种子是两条 `sessions.create` 出来的**普通会话**(没有 room、没有
     * 派工),于是屏幕上不存在可折叠的父行 —— 顶层可见集合就是全集。这一点不是
     * 靠注释保证的:下面顺带断言「每一条会话行都是 aria-level=2」,哪天种子里混进
     * 一条子会话,这一条会当场红(它是 3),提醒改门的人去展开房间
     * (点 `session-row-caret-*`)而不是悄悄放宽相等。
     * 行按 `[data-session-id]` 取:节头也是 `treeitem`,但它没有这一格。
     */
    // 按 data-testid 点,不按 aria-label —— 后者是翻译过的文案,会跟着系统语言变。
    await waitFor('Dock 上的「会话总览」瓦就位', () =>
      page.evaluate(() => Boolean(document.querySelector('[data-testid="app-sidebar"]'))),
    )
    await openSidebar(page)
    const rendered = await waitFor('总览画出会话行', async () => {
      const rows = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-session-id]')).map(el => ({
          id: el.getAttribute('data-session-id'),
          // 契约:行里**第一个 `<span>` 就是完整标题**(Highlight 不许把它切碎)。
          title: el.querySelector('span')?.textContent ?? '',
          role: el.getAttribute('role'),
          level: el.getAttribute('aria-level'),
        })),
      )
      return rows.length > 0 ? rows : undefined
    })
    assert(
      rendered.every(r => r.role === 'treeitem'),
      `每一行都是 role="treeitem"(树的项,不是按钮):${rendered.map(r => r.role).join(' / ')}`,
    )
    assert(
      rendered.every(r => r.level === '2'),
      `种子只有顶层会话,所以屏幕上没有折叠着的子行(层级:${rendered.map(r => r.level).join(' / ')})`,
    )
    const actual = sortByTitle(rendered.map(r => ({ id: r.id, title: r.title })))
    assert(
      JSON.stringify(actual) === JSON.stringify(expected),
      `渲染出的会话集合与 listMeta 逐条相等:${JSON.stringify(actual)}`,
    )

    console.log('\n[4/4] 进一条会话的 Quick Look,断言首页消息的正文出现')
    /*
     * ── 入口换了(09-12 方向 A 拍板 3)────────────────────────────────────
     * 行上那只眼睛退役了:悬停只剩一颗 ⋯,与右键弹**同一张表**,Quick Look 是
     * 表里的一行(`card.preview`)。所以这一步走用户真走的那条路 ——
     * 点 ⋯ → 点「Quick Look」。`Space` 那条键盘等价仍在(它在单测里),
     * 这里刻意走鼠标那条:门要证的是**入口还通着**。
     */
    await clickTestId(page, `session-row-menu-${target.id}`)
    await delay(350)
    const picked = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]'))
      // 两种语言各一句(`card.preview`:zh「预览」/ en「Quick Look」)。
      const hit = rows.find(el => /^(Quick Look|预览)$/.test((el.textContent ?? '').trim()))
      if (!hit) return rows.map(el => (el.textContent ?? '').trim())
      hit.click()
      return true
    })
    assert(
      picked === true,
      `行菜单里有 Quick Look 那一行(实有:${Array.isArray(picked) ? picked.join(' / ') : picked})`,
    )
    const shown = await waitFor('Quick Look 画出首页消息', async () => {
      const text = await page.evaluate(() => {
        const body = document.querySelector('[data-testid="quicklook-body"]')
        return body ? body.textContent : null
      })
      return text && text.includes('D1 门:这一句') ? text : undefined
    })
    assert(shown.includes(MESSAGE_TEXT), 'Quick Look 里出现了那条真消息的正文')

    await app.close()
    app = undefined
    console.log('\n[d1-gate] ok —— 会话集合与消息正文都来自 core')
  } finally {
    if (app) await app.close().catch(() => {})
    if (server && pidAlive(server.pid)) server.kill('SIGTERM')
    await delay(600)
    await rm(store, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error('\n[d1-gate] FAILED:', error?.stack || error)
  process.exit(1)
})
