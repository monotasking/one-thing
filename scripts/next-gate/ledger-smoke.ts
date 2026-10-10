// 账本冒烟(排期 S0-1 完成标志):用 bun 跑,`bun run next:ledger-smoke`。
//
// 两段:① 子进程写两万条记录后留着不退,父进程 kill -9 它,再重开那本账折一遍,断言 seq 与消息数对、打出读+折耗时;
// ② 子进程边写边被 kill -9(最后一行很可能写了一半),父进程重开:截掉残尾、seq 连续、还能再追加一条。
// 全程临时 store,结束删掉。
import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStderrLogger, noopLogger } from '@onething/backend-next/logging'
import { SessionLedger } from '@onething/backend-next/session'
import { Storage } from '@onething/backend-next/storage'

const self = fileURLToPath(import.meta.url)
const RECORDS = Number(process.env.LEDGER_SMOKE_RECORDS ?? 20_000)

async function child(root: string, count: number, holdAfter: boolean): Promise<void> {
  const storage = new Storage({ root, log: noopLogger })
  await storage.ensureLayout()
  const ledger = await SessionLedger.open(storage, 'smoke')
  await ledger.append({ type: 'session/created', data: { kind: 'chat', title: '冒烟' } })
  for (let i = 0; i < count; i++) {
    const kind = i % 4
    if (kind === 0) await ledger.append({ type: 'message/user', data: { id: `m${i}`, branchId: 'main', content: `第 ${i} 句`, attachments: [], source: 'user' } })
    else if (kind === 1) await ledger.append({ type: 'run/start', data: { runId: `r${i}`, branchId: 'main', userMessageId: `m${i - 1}`, providerId: 'fake', modelId: 'fake', environmentHash: 'e' } })
    else if (kind === 2) await ledger.append({ type: 'part/end', data: { runId: `r${i - 1}`, requestIndex: 0, partIndex: 0, kind: 'text', content: `回复 ${i}`, startedAt: i, endedAt: i + 1 } })
    else await ledger.append({ type: 'run/end', data: { runId: `r${i - 2}`, outcome: 'completed' } })
  }
  process.stdout.write(`done ${ledger.seq} ${ledger.byteLength}\n`)
  if (holdAfter) setInterval(() => {}, 60_000)
  else await ledger.close()
}

function run(args: string[], onLine: (line: string) => void): ReturnType<typeof spawn> {
  const proc = spawn(process.execPath, [self, ...args], { stdio: ['ignore', 'pipe', 'inherit'] })
  let buffer = ''
  proc.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      onLine(buffer.slice(0, newline))
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf('\n')
    }
  })
  return proc
}

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(`[ledger-smoke] ${message}`)
}

async function parent(): Promise<void> {
  const log = createStderrLogger('ledger-smoke')
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-ledger-smoke-'))
  try {
    // ① 写完再被硬杀
    const done = await new Promise<{ seq: number; length: number }>((resolve, reject) => {
      const proc = run(['--child', root, String(RECORDS), 'hold'], (line) => {
        const match = /^done (\d+) (\d+)$/.exec(line)
        if (match) {
          proc.kill('SIGKILL')
          resolve({ seq: Number(match[1]), length: Number(match[2]) })
        }
      })
      proc.on('exit', (code, signal) => { if (signal !== 'SIGKILL') reject(new Error(`子进程异常退出 code=${code} signal=${signal}`)) })
    })
    const storage = new Storage({ root, log: noopLogger })
    const t0 = performance.now()
    const reopened = await SessionLedger.open(storage, 'smoke')
    const folded = await reopened.fold()
    const ms = performance.now() - t0
    assert(reopened.seq === done.seq, `重开后 seq ${reopened.seq} ≠ 子进程报告的 ${done.seq}`)
    assert(reopened.byteLength === done.length, `重开后长度 ${reopened.byteLength} ≠ 子进程报告的 ${done.length}`)
    assert(folded.messages.length === Math.ceil(RECORDS / 4) + Math.floor((RECORDS + 2) / 4), `消息数 ${folded.messages.length} 不对`)
    await reopened.close()
    log.info('phase 1 ok', { records: done.seq, bytes: done.length, readAndFoldMs: Math.round(ms) })

    // ② 边写边被硬杀
    const root2 = path.join(root, 'second')
    await new Promise<void>((resolve) => {
      const proc = run(['--child', root2, String(RECORDS * 10), 'hold'], () => {})
      setTimeout(() => { proc.kill('SIGKILL') }, 400)
      proc.on('exit', () => resolve())
    })
    const storage2 = new Storage({ root: root2, log: noopLogger })
    const warnings: string[] = []
    const captured = new Storage({ root: root2, log: { ...noopLogger, warn: (msg) => { warnings.push(msg) }, child() { return this } } })
    const half = await SessionLedger.open(captured, 'smoke')
    const before = half.seq
    assert(before > 1, `边写边杀之后应该已有记录,实际 seq=${before}`)
    const records = await half.read()
    records.forEach((record, index) => assert(record.seq === index + 1, `seq 不连续:第 ${index + 1} 条是 ${record.seq}`))
    const appended = await half.append({ type: 'session/renamed', data: { title: '活下来了', by: 'user' } })
    assert(appended === before + 1, `重开后追加的 seq ${appended} ≠ ${before + 1}`)
    await half.close()
    void storage2
    log.info('phase 2 ok', { recordsSurvived: before, tailTruncated: warnings.includes('ledger tail truncated') })
    process.stdout.write('[ledger-smoke] ok\n')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--child') {
  await child(process.argv[3], Number(process.argv[4]), process.argv[5] === 'hold')
} else {
  await parent()
}
