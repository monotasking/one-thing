#!/usr/bin/env node
/**
 * 真机门 gate:computer-native:onething 自带的电脑操控驱动 onething-computer 在这台 Mac 上真跑一遍(第一期能看、第二期后台动手)。
 *
 * 编一份小程序到临时目录(不动 dist-electron),起它,按行发请求,逐条判:
 *   ① hello 的协议版本对;私有接口在不在照实打出来(只报不判)
 *   ② 两项权限照实打出来,记在谁名下(从终端跑时是这个终端)
 *   ③ apps 列得出访达
 *   ④ look 一个 app(缺省是此刻在前台的那个,一般就是跑这道门的终端;--app=<名字> 换一个):元素表非空;
 *      有屏幕录制权限时截图宽高为正、一像素几个点为正,截图存到临时目录给你看
 *   ⑤ 看完前后,前台 app 与真鼠标位置都没变(「看」不抢焦点、不动鼠标)
 *   ⑥ 坏请求答 bad_request、不认识的方法答 unknown_method、act 缺动作答 bad_request
 *   ⑦ 后台动手:起门自带的测试 app(onething-computer-testbed,窗口放在别的窗口后面),对它做每一种动作——
 *      按钮(AXPress)、填值、选字、输入、回车、⌘K、滑块加一(AXIncrement)、按坐标点画板、双击、右键、滚动(画板收到滚轮、长列表真的往下走再往上回来)、拖拽,
 *      以及 12-27 第一次实测踩到的四个坑:刚起来的 app 不先 apps 也看得到;往只认每次按键第一个字的「小键盘」(学计算器)里打一串字,
 *      每个字都进去;在后台拖着选文字视图里的字(没选上时驱动要交回「别自己切前台、改用 select」的那句话);⌘W 弹出「要存储吗?」的表单,
 *      结果里看得到这张表单,按它的「取消」——
 *      每一步看测试 app 自己记下的那一行对不对、驱动交回的核对结果对不对;做完之后前台 app 没换、测试 app 一次都没被激活、
 *      真鼠标没被挪到任何一个动作的位置上
 *   ⑧ 关掉 stdin 后 2 秒内退出
 * 没给辅助功能权限时 ④ ⑦ 判不了:打出要去系统设置里勾哪一项,退出码 2。不是 macOS 时 skipped,退出码 0。
 * 只碰门自己起的测试 app;对你在用的 app 只读(不点、不输入),不改任何设置。跑的时候别碰鼠标和键盘。
 *   ⑦ 第四期后半(都不换前台):windows 列得出测试 app 的窗口、look --window 按编号读那一扇、open 对开着的 app 只看不激活、
 *      zoom 截得出画板那一块且一像素的点数比整窗截图小(更清楚)、zoom 一块在窗口外答 outside_window
 *   ⑨ 只在带 --foreground 时跑(会把测试 app 切到前台、用真鼠标点一下,跑的时候别碰键鼠):画板收到那一下,
 *      之后你原来的前台 app 回来、真鼠标回到原处;你一直在动键鼠时它答 user_active
 * --no-act 只跑第一期那几条;--helper=<路径> 用别处编好的小程序(这时要 --testbed=<路径> 才跑 ⑦)。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { buildComputerHelper } from '../apps/desktop-react/scripts/build-computer-helper.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appFlag = process.argv.find((arg) => arg.startsWith('--app='))?.slice('--app='.length)
const helperFlag = process.argv.find((arg) => arg.startsWith('--helper='))?.slice('--helper='.length)
const testbedFlag = process.argv.find((arg) => arg.startsWith('--testbed='))?.slice('--testbed='.length)
const skipActs = process.argv.includes('--no-act')
const tryForeground = process.argv.includes('--foreground')

if (process.platform !== 'darwin') {
  console.log('[gate:computer-native] skipped:只在 macOS 上跑')
  process.exit(0)
}

const results = []
let lastFront = null
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail === '' ? '' : ` · ${detail}`}`)
}
const note = (line) => console.log(`  ${line}`)

const work = await mkdtemp(path.join(tmpdir(), 'onething-computer-gate-'))
let helper = helperFlag
let testbed = testbedFlag
if (helper === undefined) {
  const built = await buildComputerHelper({ outdir: work, repoRoot })
  if (!built.built) {
    console.log(`✗ 编不出 onething-computer(${built.reason})`)
    process.exit(1)
  }
  helper = built.path
  testbed ??= path.join(built.binDir, 'onething-computer-testbed')
}
console.log(`[gate:computer-native] 小程序:${helper}`)

const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'inherit'] })
const waiting = new Map()
let nextId = 1
const orphans = []
createInterface({ input: child.stdout }).on('line', (line) => {
  const message = JSON.parse(line)
  const entry = waiting.get(message.id)
  if (entry === undefined) { orphans.push(message); return }
  waiting.delete(message.id)
  entry(message)
})
const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })))

function ask(method, params = {}, timeoutMs = 15_000) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${method} ${timeoutMs}ms 没有回答`)) }, timeoutMs)
    waiting.set(id, (message) => { clearTimeout(timer); resolve(message) })
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`)
  })
}

let exitCode = 0
try {
  const hello = await ask('hello')
  check('① hello 协议版本是 4', hello.result?.protocol === 4, `macOS ${hello.result?.macos ?? '?'}`)
  check('① hello 说能动手、能在前台做一步', hello.result?.actions === true && hello.result?.foreground === true)
  note(`后台投递:${hello.result?.skyLight?.delivery === 'skylight' ? '系统私有接口 SLEventPostToPid' : '降级为公开接口 CGEvent.postToPid'};让窗口在后台成为 key:${hello.result?.skyLight?.postEventRecord ? '有' : '没有(键盘事件可能收不到)'};点击盖窗口内坐标:${hello.result?.skyLight?.windowLocation ? '有' : '没有(被挡着的窗口可能收不到点击)'};自然滚动:${hello.result?.skyLight?.naturalScrolling ? '开' : '关'}`)

  const permissions = (await ask('permissions')).result ?? {}
  check('② 权限查得出来', typeof permissions.accessibility === 'boolean' && typeof permissions.screenRecording === 'boolean', `辅助功能=${permissions.accessibility} 屏幕录制=${permissions.screenRecording} 记在「${permissions.grantee ?? '查不出'}」名下`)

  const apps = (await ask('apps')).result?.apps ?? []
  check('③ apps 列得出访达', apps.some((app) => app.bundleId === 'com.apple.finder' && app.running), `${apps.length} 个 app,运行中 ${apps.filter((app) => app.running).length} 个`)

  const before = (await ask('probe')).result ?? {}
  const target = appFlag ?? before.frontmost
  if (permissions.accessibility !== true) {
    console.log(`\n要先在 系统设置 → 隐私与安全性 → 辅助功能 里勾上「${permissions.grantee ?? '跑这道门的终端'}」,再跑一次。`)
    exitCode = 2
  } else {
    const started = Date.now()
    const look = await ask('look', { app: target, screenshot: true, maxLongEdge: 1568 })
    const took = Date.now() - started
    if (look.error) {
      check(`④ look ${target}`, false, `${look.error.code}:${look.error.message}`)
    } else {
      const elements = look.result.elements ?? []
      check(`④ look ${look.result.app?.name ?? target} 有元素表`, elements.length > 0, `${elements.length} 个元素,截掉 ${look.result.truncated ?? 0} 个,用时 ${took}ms`)
      for (const row of elements.slice(0, 8)) note(`${'  '.repeat(Math.min(row.depth, 6))}[${row.index}] ${row.role} ${row.label === '' ? '' : `"${row.label.slice(0, 60)}"`}${row.secure ? ' (密码框)' : ''}`)
      const shot = look.result.screenshot
      if (permissions.screenRecording === true) {
        check('④ 截图宽高与换算都对', shot !== undefined && shot.width > 0 && shot.height > 0 && shot.pointsPerPixel > 0, shot === undefined ? JSON.stringify(look.result.screenshotError ?? {}) : `${shot.width}×${shot.height},一像素 ${shot.pointsPerPixel.toFixed(3)} 点,原点 (${shot.origin.x}, ${shot.origin.y})`)
        if (shot !== undefined) {
          const file = path.join(work, 'look.jpg')
          await writeFile(file, Buffer.from(shot.data, 'base64'))
          note(`截图存在 ${file}`)
        }
        // 实时画面(第四期):操控画面开着时后端每秒约问 5 次 frame;连问 10 次,每次都要截到同一扇窗口,平均一次要够快。
        const windowId = look.result.window?.id
        const frames = []
        const framesStarted = Date.now()
        for (let i = 0; i < 10; i += 1) frames.push(await ask('frame', { app: target, ...(windowId === undefined ? {} : { window: windowId }), maxLongEdge: 960 }))
        const perFrame = Math.round((Date.now() - framesStarted) / frames.length)
        const good = frames.filter((one) => one.result?.screenshot?.width > 0 && one.result.window?.id === windowId && Math.max(one.result.screenshot.width, one.result.screenshot.height) <= 960)
        check('④ 实时画面 frame 连截 10 帧都是这扇窗口', good.length === frames.length, good.length === frames.length ? `平均每帧 ${perFrame}ms` : JSON.stringify(frames.find((one) => !good.includes(one))?.error ?? {}))
        check('④ 实时画面一帧够快(平均 150ms 以内,才撑得住每秒 5 帧)', perFrame <= 150, `平均每帧 ${perFrame}ms`)
      } else {
        note(`没有屏幕录制权限,截图那一条跳过:${look.result.screenshotError?.message ?? ''}`)
      }
    }
    const after = (await ask('probe')).result ?? {}
    check('⑤ 前台 app 没变', after.frontmost === before.frontmost, `${before.frontmost} → ${after.frontmost}`)
    lastFront = after.frontmost
    cursorCheck('⑤ 真鼠标没被挪动', before.cursor, after.cursor, [])
  }

  child.stdin.write('not json\n')
  await new Promise((resolve) => setTimeout(resolve, 300))
  check('⑥ 坏请求答 bad_request', orphans.some((message) => message.id === null && message.error?.code === 'bad_request'))
  check('⑥ 不认识的方法答 unknown_method', (await ask('frobnicate')).error?.code === 'unknown_method')
  check('⑥ act 缺动作答 bad_request', (await ask('act', { app: target })).error?.code === 'bad_request')

  if (permissions.accessibility === true && !skipActs) {
    if (testbed === undefined) note('⑦ 跳过:用 --helper 时要再给 --testbed=<测试 app 的路径>')
    else await actOnTestbed(testbed)
  }

  child.stdin.end()
  const exit = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve(null), 2000))])
  check('⑧ 关掉 stdin 后 2 秒内退出', exit !== null, exit === null ? '' : `退出码 ${exit.code}`)
} catch (err) {
  check('门本身跑完', false, err instanceof Error ? err.message : String(err))
} finally {
  if (child.exitCode === null) child.kill('SIGKILL')
}

/**
 * 真鼠标的判法:一点没动最好;动了的话,只要没落在任何一个动作的位置上(差 3 点以内算落上),就当是你的手碰了,
 * 照样通过并提醒一句。驱动真把鼠标挪过去的话,它会停在最后一个动作的位置上,这一条就红。
 */
function cursorCheck(name, before, after, targets) {
  const moved = Math.hypot((after?.x ?? 0) - (before?.x ?? 0), (after?.y ?? 0) - (before?.y ?? 0))
  const landed = targets.some((point) => Math.hypot((after?.x ?? 0) - point.x, (after?.y ?? 0) - point.y) <= 3)
  const detail = `(${before?.x?.toFixed(1)}, ${before?.y?.toFixed(1)}) → (${after?.x?.toFixed(1)}, ${after?.y?.toFixed(1)})`
  check(name, moved <= 1 || !landed, moved <= 1 ? detail : `${detail},动了 ${moved.toFixed(1)} 点${landed ? ',落在了动作的位置上' : ''}`)
  if (moved > 1 && !landed) note('鼠标动了但不在任何动作的位置上,多半是手碰了;想严格判就别碰鼠标再跑一次')
}


async function actOnTestbed(testbedPath) {
  const log = path.join(work, 'testbed.jsonl')
  const app = spawn(testbedPath, [], { stdio: 'ignore', env: { ...process.env, ONETHING_TESTBED_LOG: log } })
  const events = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
  try {
    let ready = false
    for (let i = 0; i < 50 && !ready; i++) {
      await sleep(100)
      ready = (await events()).some((row) => row.event === 'ready')
    }
    check('⑦ 测试 app 起来了', ready)
    if (!ready) return
    const name = 'onething-computer-testbed'
    // 坑 1:刚起来的 app 立刻 look,不先跑 apps。
    const early = await ask('look', { app: name, screenshot: false })
    check('⑦ 刚起来的 app 不先 apps 也看得到', early.error === undefined, early.error === undefined ? `${early.result?.elements?.length ?? 0} 个元素` : `${early.error.code}:${early.error.message}`)
    await sleepAndCheckWindows(name)
    await sleep(300)
    console.log('  开始对测试 app 动手,大约 10 秒;这段时间别碰鼠标和键盘,也别切换窗口')
    await sleep(1500)
    const before = (await ask('probe')).result ?? {}
    if (lastFront !== null && before.frontmost !== lastFront) note(`前台在测试 app 起来前后就换了:${lastFront} → ${before.frontmost}(还没动手)`)
    const targets = []
    let look = (await ask('look', { app: name, screenshot: false })).result
    if (look === undefined) { check('⑦ 看得到测试 app', false); return }
    const find = (state, role, label) => (state.elements ?? []).find((row) => row.role === role && (label === undefined || row.label.startsWith(label)))
    const center = (row) => ({ x: row.frame.x + row.frame.width / 2, y: row.frame.y + row.frame.height / 2 })
    /** 做一步:带上那一次 look 的快照编号;答回来的新界面接着用。 */
    const act = async (action) => {
      const answer = await ask('act', { app: name, snapshot: look.snapshot, action, screenshot: false })
      if (answer.result !== undefined) look = answer.result
      return answer
    }
    const since = async (count) => (await events()).slice(count)
    /** 前台 app 在哪一步换掉的:每一步前后都看一眼,换了就记下那一步和换成了谁(你自己点了别的窗口也会记在当时那一步上)。 */
    const frontChanges = []
    /** 弹表单那一步里测试 app 被标成激活的次数(已知例外,见那一步)。 */
    let sheetActivationsSeen = 0
    let front = before.frontmost
    const step = async (label, action, expect, effects = ['changed']) => {
      const count = (await events()).length
      const answer = await act(action)
      await sleep(250)
      const fresh = await since(count)
      const now = (await ask('probe')).result?.frontmost
      if (now !== front) { frontChanges.push(`${label}:${front} → ${now}`); front = now }
      const ok = answer.error === undefined && expect(fresh, answer.result) && effects.includes(answer.result?.effect?.kind)
      check(`⑦ ${label}`, ok, answer.error !== undefined ? `${answer.error.code}:${answer.error.message}` : `核对=${answer.result?.effect?.kind}${answer.result?.effect?.note ? `(${answer.result.effect.note})` : ''} · 走 ${answer.result?.method}${answer.result?.delivery ? `/${answer.result.delivery}` : ''} · 记下 ${fresh.map((row) => row.event).join(',') || '无'}`)
      return answer
    }
    const button = find(look, 'AXButton', '按一下')
    const field = find(look, 'AXTextField', '输入框')
    const slider = find(look, 'AXSlider', '音量')
    const pad = find(look, 'AXGroup', '画板')
    check('⑦ 元素表里有按钮、输入框、滑块、画板', [button, field, slider, pad].every((row) => row !== undefined))
    if ([button, field, slider, pad].some((row) => row === undefined)) return

    await step('按钮(AXPress)', { kind: 'click', target: { element: button.index }, button: 'left', count: 1 }, (rows) => rows.some((row) => row.event === 'button'))
    await step('填值', { kind: 'set_value', element: find(look, 'AXTextField', '输入框').index, value: '你好 onething' }, (_rows, state) => find(state, 'AXTextField', '输入框')?.label.includes('你好 onething') === true)
    await step('选字', { kind: 'select_text', element: find(look, 'AXTextField', '输入框').index, start: 0, end: 2 }, () => true)
    await step('点输入框(拿焦点)', { kind: 'click', target: { element: find(look, 'AXTextField', '输入框').index }, button: 'left', count: 1 }, () => true, ['changed', 'unchanged'])
    await step('输入', { kind: 'type', text: 'abc' }, (_rows, state) => find(state, 'AXTextField', '输入框')?.label.includes('abc') === true)
    await step('回车', { kind: 'key', keys: 'return' }, (rows) => rows.some((row) => row.event === 'submit'))
    await step('⌘K', { kind: 'key', keys: 'cmd+k' }, (rows) => rows.some((row) => row.event === 'menu-mark'))
    await step('滑块加一(AXIncrement)', { kind: 'secondary_action', element: find(look, 'AXSlider', '音量').index, action: 'increment' }, (rows) => rows.some((row) => row.event === 'slider' && row.value > 5))
    const padRow = find(look, 'AXGroup', '画板')
    const middle = center(padRow)
    const point = { x: Math.round(padRow.frame.x + 40), y: Math.round(padRow.frame.y + 30) }
    targets.push(center(button), middle, point)
    await step('按坐标点画板(被挡着也点得到)', { kind: 'click', target: point, button: 'left', count: 1 }, (rows) => rows.some((row) => row.event === 'mouse-down' && row.button === 'left' && Math.abs(row.x - 40) <= 2 && Math.abs(row.y - 30) <= 2))
    await step('双击画板', { kind: 'click', target: { element: find(look, 'AXGroup', '画板').index }, button: 'left', count: 2 }, (rows) => rows.some((row) => row.event === 'mouse-down' && row.clicks === 2))
    await step('右键画板', { kind: 'click', target: { element: find(look, 'AXGroup', '画板').index }, button: 'right', count: 1 }, (rows) => rows.some((row) => row.event === 'mouse-down' && row.button === 'right'))
    // 滚轮事件的正负号随「自然滚动」设置变,判不了方向:画板只判收到了滚轮;方向在长列表上看可见区域真的往下走了没有。
    await step('在画板上滚(收到滚轮事件)', { kind: 'scroll', target: { element: find(look, 'AXGroup', '画板').index }, direction: 'down', amount: 3 }, (rows) => rows.some((row) => row.event === 'scroll' && row.dy !== 0))
    const scrolled = (await events()).filter((row) => row.event === 'scroll').map((row) => row.dy)
    note(`画板收到的滚轮 dy:${scrolled.join(', ')}`)
    const listRow = find(look, 'AXScrollArea', '长列表')
    check('⑦ 元素表里有长列表', listRow !== undefined)
    if (listRow !== undefined) {
      targets.push(center(listRow))
      await step('在长列表上往下滚(可见区域往下走)', { kind: 'scroll', target: { element: listRow.index }, direction: 'down', amount: 3 }, (rows) => rows.some((row) => row.event === 'list-scrolled' && row.y > 0))
      const downY = (await events()).filter((row) => row.event === 'list-scrolled').at(-1)?.y ?? 0
      await step('再往上滚回去', { kind: 'scroll', target: { element: find(look, 'AXScrollArea', '长列表').index }, direction: 'up', amount: 3 }, (rows) => (rows.filter((row) => row.event === 'list-scrolled').at(-1)?.y ?? downY) < downY)
    }
    const from = { x: Math.round(padRow.frame.x + 30), y: Math.round(padRow.frame.y + 90) }
    const to = { x: Math.round(padRow.frame.x + 250), y: Math.round(padRow.frame.y + 90) }
    targets.push(from, to)
    await step('拖拽', { kind: 'drag', from, to }, (rows) => rows.some((row) => row.event === 'mouse-dragged') && rows.some((row) => row.event === 'mouse-up' && Math.abs(row.x - 250) <= 3), ['changed', 'unchanged', 'unverifiable'])
    // 坑 2:小键盘只认每次按键的第一个字;先点它拿焦点,再打一串。
    const keypad = find(look, 'AXGroup', '小键盘')
    check('⑦ 元素表里有小键盘', keypad !== undefined)
    if (keypad !== undefined) {
      targets.push(center(keypad))
      await step('点小键盘(拿焦点)', { kind: 'click', target: { element: keypad.index }, button: 'left', count: 1 }, (rows) => rows.some((row) => row.event === 'keypad-focused'), ['changed', 'unchanged'])
      await step('往小键盘里打 12+3(一个字一次按键)', { kind: 'type', text: '12+3' }, (rows) => rows.filter((row) => row.event === 'keypad').map((row) => row.first).join('') === '12+3', ['changed', 'unchanged', 'unverifiable'])
    }
    // 坑 3:后台拖着选文字视图里的字。没选上不算红,但驱动要交回那句「别自己切前台、改用 select」。
    const textView = find(look, 'AXTextArea', '文字视图')
    check('⑦ 元素表里有文字视图', textView !== undefined)
    if (textView !== undefined) {
      const start = { x: Math.round(textView.frame.x + 6), y: Math.round(textView.frame.y + 8) }
      const end = { x: Math.round(textView.frame.x + 120), y: Math.round(textView.frame.y + 8) }
      targets.push(start, end)
      const count = (await events()).length
      const answer = await act({ kind: 'drag', from: start, to: end })
      await sleep(250)
      const selected = (await since(count)).some((row) => row.event === 'text-selected' && row.length > 0)
      const guided = answer.result?.effect?.kind === 'unchanged' && /select/.test(answer.result?.effect?.note ?? '')
      check('⑦ 后台拖选文字:选上了,或交回了换方式的提示', answer.error === undefined && (selected || guided), selected ? '选上了' : guided ? `没选上,提示是:${answer.result.effect.note}` : JSON.stringify(answer.error ?? answer.result?.effect ?? {}))
      if (!selected) note('后台拖选在这台 Mac 上没生效:选字请用 select;要拖别的东西得让用户把 app 切到前台')
    }
    // 坑 4:⌘W 弹出「要存储吗?」的表单;结果里要看得到它,再按它的「取消」。
    // 先在「关窗口先问」关着时按一次:只按关闭钮、不弹表单,看这一步会不会把测试 app 激活;再勾上它按一次,看弹表单那一步会不会。
    const activations = async () => (await events()).filter((row) => row.event === 'activated').length
    const quietBefore = await activations()
    const refused = await step('⌘W(按窗口的关闭钮,app 拦下不关)', { kind: 'key', keys: 'cmd+w' }, (rows) => rows.some((row) => row.event === 'close-refused'), ['changed', 'unchanged', 'unverifiable'])
    check('⑦ 关闭钮按到了但 app 拦下时,提示说的是「app 没让关」', refused.result?.effect?.kind !== 'unchanged' || /没让关/.test(refused.result?.effect?.note ?? ''), refused.result?.effect?.note ?? '')
    await sleep(400)
    const quietActivated = (await activations()) > quietBefore
    check('⑦ 只按关闭钮不激活测试 app', !quietActivated)
    const toggle = find(look, 'AXCheckBox', '关窗口先问')
    if (toggle === undefined) { check('⑦ 元素表里有「关窗口先问」', false); return }
    await step('勾上「关窗口先问」', { kind: 'click', target: { element: toggle.index }, button: 'left', count: 1 }, (rows) => rows.some((row) => row.event === 'ask-on-close' && row.on === true))
    const sheetBefore = await activations()
    const closing = await step('⌘W(弹出要存储吗)', { kind: 'key', keys: 'cmd+w' }, (rows) => rows.some((row) => row.event === 'close-asked'))
    await sleep(400)
    const sheetRows = (await events()).filter((row) => row.event === 'activated' || row.event === 'still-active').slice(-4)
    const sheetActivations = (await activations()) - sheetBefore
    const frontAfterSheet = (await ask('probe')).result?.frontmost
    // 弹「要存储吗?」的表单时,AppKit 自己把这个 app 标成了激活(12-27 真机:0.3 秒后仍是激活,但系统的前台 app 没换)。
    // 这是 app 弹表单的行为,驱动按的只是关闭钮(上一步证明了只按关闭钮不激活);门把它记成已知的例外,只判「你的前台 app 没换」。
    check('⑦ 弹表单时你的前台 app 没换', frontAfterSheet === before.frontmost, `${before.frontmost} → ${frontAfterSheet}`)
    sheetActivationsSeen = sheetActivations
    if (sheetActivations > 0) note(`弹表单那一步测试 app 自己被标成了激活(已知例外,前台没换):${JSON.stringify(sheetRows)}`)
    const sheetRow = (closing.result?.elements ?? []).find((row) => row.role === 'AXSheet')
    check('⑦ 结果里看得到那张表单(AXSheet)', sheetRow !== undefined)
    const cancel = (closing.result?.elements ?? []).find((row) => row.role === 'AXButton' && row.label.startsWith('取消'))
    if (cancel !== undefined) await step('按表单的「取消」', { kind: 'click', target: { element: cancel.index }, button: 'left', count: 1 }, (rows) => rows.some((row) => row.event === 'close-answered' && row.answer === 'cancel'))
    else check('⑦ 表单里有「取消」', false)
    const outside = await ask('act', { app: name, snapshot: look.snapshot, action: { kind: 'click', target: { x: -5000, y: -5000 }, button: 'left', count: 1 } })
    check('⑦ 坐标在窗口外答 outside_window', outside.error?.code === 'outside_window')
    const stale = await ask('act', { app: name, snapshot: 999999, action: { kind: 'click', target: { element: 1 }, button: 'left', count: 1 } })
    check('⑦ 快照对不上答 stale_snapshot', stale.error?.code === 'stale_snapshot')

    const after = (await ask('probe')).result ?? {}
    check('⑦ 前台 app 没换', after.frontmost === before.frontmost, `${before.frontmost} → ${after.frontmost}`)
    for (const change of frontChanges) note(`前台换了,在这一步之后:${change}`)
    const totalActivations = (await events()).filter((row) => row.event === 'activated').length
    check('⑦ 测试 app 除了弹表单那一下都没被激活', totalActivations - sheetActivationsSeen <= 0, `一共 ${totalActivations} 次,弹表单那一步 ${sheetActivationsSeen} 次`)
    cursorCheck('⑦ 真鼠标没被挪到动作的位置上', before.cursor, after.cursor, targets)
    if (tryForeground) await foregroundOnTestbed(name)
  } finally {
    app.kill('SIGTERM')
  }
}

const failed = results.filter((one) => !one.ok)
console.log(`\n[gate:computer-native] ${results.length - failed.length}/${results.length} 通过${exitCode === 2 ? ',缺权限没判完' : ''}`)
process.exit(failed.length > 0 ? 1 : exitCode)

/** ⑦ 第四期后半那几条:windows、look --window、open(开着的 app 只看)、zoom。都不换前台。 */
async function sleepAndCheckWindows(name) {
  const frontBefore = (await ask('probe')).result?.frontmost
  const windows = (await ask('windows', { app: name })).result?.windows ?? []
  check('⑦ windows 列得出测试 app 的窗口', windows.length > 0 && typeof windows[0].id === 'number', `${windows.length} 扇`)
  if (windows.length === 0) return
  const picked = await ask('look', { app: name, window: windows[0].id, screenshot: true, maxLongEdge: 1568 })
  check('⑦ look --window 读的是那一扇', picked.result?.window?.id === windows[0].id, picked.error === undefined ? '' : `${picked.error.code}:${picked.error.message}`)
  const opened = await ask('open', { app: name, screenshot: false })
  check('⑦ open 对开着的 app 只看:元素表非空、没说新启动', (opened.result?.elements?.length ?? 0) > 0 && opened.result?.launched === false, opened.error === undefined ? '' : `${opened.error.code}:${opened.error.message}`)
  const pad = (picked.result?.elements ?? []).find((row) => row.role === 'AXGroup' && row.label.startsWith('画板'))
  const full = picked.result?.screenshot
  if (pad?.frame !== undefined && full !== undefined) {
    const zoom = await ask('zoom', { app: name, window: windows[0].id, region: { x: pad.frame.x, y: pad.frame.y, width: 120, height: 60 }, maxLongEdge: 1568 })
    const shot = zoom.result?.screenshot
    check('⑦ zoom 截得出画板那一块,而且比整窗截图清楚', shot !== undefined && shot.width > 0 && shot.pointsPerPixel <= full.pointsPerPixel && Math.abs(shot.origin.x - pad.frame.x) < 1, shot === undefined ? JSON.stringify(zoom.error ?? {}) : `${shot.width}×${shot.height},一像素 ${shot.pointsPerPixel.toFixed(3)} 点(整窗 ${full.pointsPerPixel.toFixed(3)})`)
    if (shot !== undefined) await writeFile(path.join(work, 'zoom.jpg'), Buffer.from(shot.data, 'base64'))
    const outside = await ask('zoom', { app: name, window: windows[0].id, region: { x: -5000, y: -5000, width: 50, height: 50 } })
    check('⑦ zoom 一块在窗口外答 outside_window', outside.error?.code === 'outside_window')
  } else {
    note('⑦ zoom 跳过:没有屏幕录制权限,或元素表里没有画板')
  }
  const frontAfter = (await ask('probe')).result?.frontmost
  check('⑦ windows / open / zoom 之后前台 app 没换', frontAfter === frontBefore, `${frontBefore} → ${frontAfter}`)
}

/** ⑨ 带 --foreground 才跑:前台点一下画板,之后前台 app 与真鼠标都还回来。 */
async function foregroundOnTestbed(name) {
  console.log('  ⑨ 要把测试 app 切到前台点一下画板;2 秒内别碰鼠标和键盘')
  await sleep(2000)
  const look = (await ask('look', { app: name, screenshot: false })).result
  const pad = (look?.elements ?? []).find((row) => row.role === 'AXGroup' && row.label.startsWith('画板'))
  if (look === undefined || pad === undefined) { check('⑨ 看得到画板', false); return }
  const before = (await ask('probe')).result ?? {}
  const log = path.join(work, 'testbed.jsonl')
  const count = (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).length
  const answer = await ask('act', { app: name, snapshot: look.snapshot, action: { kind: 'click', target: { element: pad.index }, button: 'left', count: 1 }, screenshot: false, foreground: true })
  await sleep(400)
  const rows = (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).slice(count).map((line) => JSON.parse(line))
  if (answer.error?.code === 'user_active') { note('⑨ 驱动说你在动键鼠,没有切前台;别碰键鼠再跑一次'); return }
  check('⑨ 前台点一下:画板收到了、走的是真输入', answer.error === undefined && answer.result?.method === 'foreground' && rows.some((row) => row.event === 'mouse-down'), answer.error === undefined ? `走 ${answer.result?.method}/${answer.result?.delivery}` : `${answer.error.code}:${answer.error.message}`)
  const after = (await ask('probe')).result ?? {}
  check('⑨ 你原来的前台 app 回来了', after.frontmost === before.frontmost, `${before.frontmost} → ${after.frontmost}`)
  const moved = Math.hypot((after.cursor?.x ?? 0) - (before.cursor?.x ?? 0), (after.cursor?.y ?? 0) - (before.cursor?.y ?? 0))
  check('⑨ 真鼠标回到原处', moved <= 3, `差 ${moved.toFixed(1)} 点`)
}
