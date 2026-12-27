#!/usr/bin/env node
/**
 * 真机门 gate:computer-native:onething 自带的电脑操控驱动 onething-computer 在这台 Mac 上真跑一遍(第一期:能看)。
 *
 * 编一份小程序到临时目录(不动 dist-electron),起它,按行发请求,逐条判:
 *   ① hello 的协议版本对;私有接口在不在照实打出来(只报不判)
 *   ② 两项权限照实打出来,记在谁名下(从终端跑时是这个终端)
 *   ③ apps 列得出访达
 *   ④ look 一个 app(缺省是此刻在前台的那个,一般就是跑这道门的终端;--app=<名字> 换一个):元素表非空;
 *      有屏幕录制权限时截图宽高为正、一像素几个点为正,截图存到临时目录给你看
 *   ⑤ 看完前后,前台 app 与真鼠标位置都没变(「看」不抢焦点、不动鼠标)
 *   ⑥ 坏请求答 bad_request、不认识的方法答 unknown_method、动作答 not_supported
 *   ⑦ 关掉 stdin 后 2 秒内退出
 * 没给辅助功能权限时 ④ 判不了:打出要去系统设置里勾哪一项,退出码 2。不是 macOS 时 skipped,退出码 0。
 * 只读:不点、不输入、不打开任何 app、不改任何设置。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { buildComputerHelper } from '../apps/desktop-react/scripts/build-computer-helper.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appFlag = process.argv.find((arg) => arg.startsWith('--app='))?.slice('--app='.length)
const helperFlag = process.argv.find((arg) => arg.startsWith('--helper='))?.slice('--helper='.length)

if (process.platform !== 'darwin') {
  console.log('[gate:computer-native] skipped:只在 macOS 上跑')
  process.exit(0)
}

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail === '' ? '' : ` · ${detail}`}`)
}
const note = (line) => console.log(`  ${line}`)

const work = await mkdtemp(path.join(tmpdir(), 'onething-computer-gate-'))
let helper = helperFlag
if (helper === undefined) {
  const built = await buildComputerHelper({ outdir: work, repoRoot })
  if (!built.built) {
    console.log(`✗ 编不出 onething-computer(${built.reason})`)
    process.exit(1)
  }
  helper = built.path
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
  check('① hello 协议版本是 1', hello.result?.protocol === 1, `macOS ${hello.result?.macos ?? '?'}`)
  note(`SkyLight:postToPid=${hello.result?.skyLight?.postToPid} postEventRecord=${hello.result?.skyLight?.postEventRecord}(只报不判,第二期才用)`)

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
      } else {
        note(`没有屏幕录制权限,截图那一条跳过:${look.result.screenshotError?.message ?? ''}`)
      }
    }
    const after = (await ask('probe')).result ?? {}
    check('⑤ 前台 app 没变', after.frontmost === before.frontmost, `${before.frontmost} → ${after.frontmost}`)
    check('⑤ 真鼠标没动', after.cursor?.x === before.cursor?.x && after.cursor?.y === before.cursor?.y, `(${before.cursor?.x}, ${before.cursor?.y}) → (${after.cursor?.x}, ${after.cursor?.y})`)
  }

  child.stdin.write('not json\n')
  await new Promise((resolve) => setTimeout(resolve, 300))
  check('⑥ 坏请求答 bad_request', orphans.some((message) => message.id === null && message.error?.code === 'bad_request'))
  check('⑥ 不认识的方法答 unknown_method', (await ask('frobnicate')).error?.code === 'unknown_method')
  check('⑥ 动作这一版答 not_supported', (await ask('act', { app: target })).error?.code === 'not_supported')

  child.stdin.end()
  const exit = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve(null), 2000))])
  check('⑦ 关掉 stdin 后 2 秒内退出', exit !== null, exit === null ? '' : `退出码 ${exit.code}`)
} catch (err) {
  check('门本身跑完', false, err instanceof Error ? err.message : String(err))
} finally {
  if (child.exitCode === null) child.kill('SIGKILL')
}

const failed = results.filter((one) => !one.ok)
console.log(`\n[gate:computer-native] ${results.length - failed.length}/${results.length} 通过${exitCode === 2 ? ',缺权限没判完' : ''}`)
process.exit(failed.length > 0 ? 1 : exitCode)
