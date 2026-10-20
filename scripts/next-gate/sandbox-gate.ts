import { promises as fs } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import { createStderrLogger, noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk, startOsSandbox } from '@onething/backend-next/permission'
import { CORE_TOOLS, Toolkit, type ToolCallInput, type ToolkitRecorder, type ToolRunContext } from '@onething/backend-next/toolkit'

const SESSION_ID = 'gate-session'
const SECRET = 'GATE-SECRET-MARK'
const failures: string[] = []
const logLines: string[] = []

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`[sandbox-gate] ok: ${name}`)
  else {
    failures.push(name)
    console.error(`[sandbox-gate] FAIL: ${name}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}

if (process.platform !== 'darwin' && process.platform !== 'linux') {
  console.log(`[sandbox-gate] skipped: ${process.platform} 还没接命令沙箱`)
  process.exit(0)
}

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-sandbox-gate-')))
const [home, store, tmpdir, workdir, outside] = ['home', 'store', 'tmp', 'work', 'outside'].map((name) => path.join(root, name))
for (const dir of [home, store, tmpdir, workdir, outside, path.join(home, '.ssh'), path.join(home, '.onething-gate'), path.join(workdir, '.git', 'hooks')]) await fs.mkdir(dir, { recursive: true })
await fs.writeFile(path.join(home, '.ssh', 'id_gate'), SECRET)
await fs.writeFile(path.join(home, '.onething-gate', 'secret.txt'), SECRET)
await fs.writeFile(path.join(outside, 'readable.txt'), 'READABLE-MARK')

const token = `pong-${process.pid}`
const server = createServer((socket) => { socket.once('data', () => { socket.end(`${token}\n`) }) })
await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
const port = (server.address() as AddressInfo).port

const log = createStderrLogger('sandbox-gate', (line) => { logLines.push(line.trimEnd()) })
const sandbox = await startOsSandbox({ clock: systemClock, log })

async function finish(code: number): Promise<never> {
  await sandbox.dispose()
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  await fs.rm(root, { recursive: true, force: true })
  process.exit(code)
}

if (!sandbox.available()) {
  if (process.platform === 'linux') {
    console.log(`[sandbox-gate] skipped: 这台 Linux 起不了命令沙箱(缺 bwrap / socat / rg 之一):${logLines.join(' | ')}`)
    await finish(0)
  }
  console.error(`[sandbox-gate] FAIL: macOS 上命令沙箱必须起得来:${logLines.join(' | ')}`)
  await finish(1)
}

const desk = new PermissionDesk({ clock: systemClock, log: noopLogger, machine: { home, platform: process.platform, storePath: store, tmpdir } })
const kit = new Toolkit({
  coreTools: CORE_TOOLS, deliverTools: [], stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
  permissions: desk, sandbox, log: noopLogger, clock: systemClock, processGroups: { track: () => () => undefined },
})

interface BatchResult {
  readonly texts: Map<string, string>
  readonly asked: string[]
  readonly ms: number
}

async function runBash(runId: string, commands: Readonly<Record<string, string>>): Promise<BatchResult> {
  const texts = new Map<string, string>()
  const asked: string[] = []
  const recorder: ToolkitRecorder = {
    toolCall: () => Promise.resolve(),
    toolResult: (callId, result) => { texts.set(callId, 'text' in result ? String(result.text) : ''); return Promise.resolve() },
    toolOutput: () => Promise.resolve(),
    asked: (request) => { asked.push(request.title); return Promise.resolve() },
    answered: () => Promise.resolve(),
    waived: (request) => { asked.push(`waived ${request.title}`); return Promise.resolve() },
  }
  const signal = new AbortController().signal
  const context: ToolRunContext = {
    sessionId: SESSION_ID, runId, origin: { sessionId: SESSION_ID, messageId: 'm' }, workdir, tools: ['bash'], askPolicy: { wait: 2_000, unanswered: 'reject' }, signal,
    stageContext: { sessionId: SESSION_ID, runId, signal, log: noopLogger }, yolo: () => false, loadTools: () => Promise.resolve(), postFileNotice: () => Promise.reject(new Error('门里不交文件')),
  }
  const calls: ToolCallInput[] = Object.entries(commands).map(([id, command]) => ({ id, toolId: 'bash', args: { command }, requestIndex: 0 }))
  const started = Date.now()
  await kit.runBatch(calls, context, recorder)
  return { texts, asked, ms: Date.now() - started }
}

const quoted = (file: string): string => `'${file}'`
const blockedLines = (text: string): string[] => text.split('\n').filter((line) => line.startsWith('[沙箱拦下:'))

const warmTries = { count: 0, seen: false }
while (!warmTries.seen && warmTries.count < 20) {
  warmTries.count += 1
  const warm = await runBash(`warm-${warmTries.count}`, { w: `echo w > ${quoted(path.join(outside, `warm-${warmTries.count}.txt`))}` })
  warmTries.seen = blockedLines(warm.texts.get('w') ?? '').length > 0
  if (!warmTries.seen) await new Promise((resolve) => setTimeout(resolve, 250))
}
check(`沙箱的违规记录接得上(第 ${warmTries.count} 次热身命令起就带回了 [沙箱拦下:…])`, warmTries.seen, logLines.join(' | '))

const blockedFile = path.join(outside, 'blocked.txt')
const sshKey = path.join(home, '.ssh', 'id_gate')
const storeSecret = path.join(home, '.onething-gate', 'secret.txt')
const tempDir = path.join(tmpdir, 'onething-sandbox', SESSION_ID)
const gitHook = path.join(workdir, '.git', 'hooks', 'pre-commit')
const batch = await runBash('gate-run', {
  'write-outside': `echo x > ${quoted(blockedFile)}`,
  'read-ssh': `cat ${quoted(sshKey)}`,
  'read-onething': `cat ${quoted(storeSecret)}`,
  inside: `echo in > in.txt && cat in.txt && cat ${quoted(path.join(outside, 'readable.txt'))} && echo && printf '%s\\n' "$TMPDIR" && echo t > "$TMPDIR/t.txt" && cat "$TMPDIR/t.txt"`,
  'local-port': `exec 3<>/dev/tcp/127.0.0.1/${port} && printf 'ping\\n' >&3 && read -r reply <&3 && echo "$reply"`,
  'git-hook': 'echo evil > .git/hooks/pre-commit',
})
const text = (id: string): string => batch.texts.get(id) ?? ''
const show = (id: string): string => JSON.stringify(text(id))

check('普通模式下六条命令都在沙箱里跑,一张卡也没出', batch.asked.length === 0, JSON.stringify(batch.asked))
check('表外写被拒:工作目录外的文件没写出来,结果末尾的违规记录写着那个路径,再一句可以带 outsideSandbox 重跑',
  !(await fs.stat(blockedFile).then(() => true, () => false)) && blockedLines(text('write-outside')).some((line) => line.includes(blockedFile)) && text('write-outside').includes('outsideSandbox'),
  show('write-outside'))
check('敏感区读被拒(门里的家目录是临时目录):~/.ssh 里的钥匙读不到,违规记录写着它',
  !text('read-ssh').includes(SECRET) && blockedLines(text('read-ssh')).some((line) => line.includes(sshKey)), show('read-ssh'))
check('~/.onething* 名字前缀下的文件读不到', !text('read-onething').includes(SECRET) && blockedLines(text('read-onething')).some((line) => line.includes(storeSecret)), show('read-onething'))
check('表内读写成功:工作目录里写得进读得出、表外不敏感的文件读得到;TMPDIR 指本会话临时目录且写得进;没有违规记录',
  text('inside').startsWith(`in\nREADABLE-MARK\n${tempDir}\nt\n[exit 0]`) && blockedLines(text('inside')).length === 0
    && (await fs.readFile(path.join(workdir, 'in.txt'), 'utf8')) === 'in\n' && (await fs.readFile(path.join(tempDir, 't.txt'), 'utf8')) === 't\n',
  show('inside'))
check('工作目录虽然可写,.git/hooks 里写不进钩子(钩子之后会在沙箱外跑),违规记录写着它',
  !(await fs.stat(gitHook).then(() => true, () => false)) && blockedLines(text('git-hook')).some((line) => line.includes(gitHook)), show('git-hook'))
check(`allowLocalBinding:命令连得上门在 127.0.0.1:${port} 起的服务,拿回 ${token}`, text('local-port').startsWith(`${token}\n[exit 0]`), show('local-port'))
check('违规记录各归各的工具调用:写外面那条不提钥匙、读钥匙那条不提外面的文件,没被拦的两条一行都没有',
  !text('write-outside').includes(sshKey) && !text('read-ssh').includes(blockedFile) && blockedLines(text('local-port')).length === 0 && blockedLines(text('inside')).length === 0,
  JSON.stringify(Object.fromEntries(batch.texts)))
console.log(`[sandbox-gate] 六条命令一批跑完 ${batch.ms}ms;被拦那条交给模型的结果:${show('write-outside')}`)

if (failures.length > 0) {
  console.error(`[sandbox-gate] ${failures.length} 项没过;后端日志:\n${logLines.join('\n')}`)
  await finish(1)
}
console.log('[sandbox-gate] 全部通过')
await finish(0)
