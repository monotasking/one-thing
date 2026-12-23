import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { segmentFirstLine } from '@onething/backend-next/handle'
import type { OutputLog } from '../toolkit-output-log.js'
import { OUTPUTS_KEPT_MS, OUTPUTS_SWEEP_INTERVAL_MS, ToolOutputs, type ToolOutputsOptions } from '../toolkit-outputs.js'

const START = Math.floor(Date.now() / 1000) * 1000
const MB = 1024 * 1024
const openLogOf = (outputs: ToolOutputs, number: number): OutputLog => {
  const session = outputs.ofSession('s1')
  return session.openLog(session.callLogFile(`call-${number}`))
}

let sessionsDir: string
let clock: ManualClock
beforeEach(async () => {
  sessionsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-outputs-'))
  clock = createManualClock(START)
})
afterEach(async () => { await fs.rm(sessionsDir, { recursive: true, force: true }) })

const outputsOf = (patch: Partial<ToolOutputsOptions> = {}): ToolOutputs => new ToolOutputs({ sessionsDir, clock, log: noopLogger, ...patch })
const exists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false)

describe('工具完整输出的存放', () => {
  it('存在会话目录的 outputs 下,逐字读得回来;调用 id 里路径不安全的字符换成 _,以 live- 开头的改名,不会盖掉调用日志;只有自己能进', async () => {
    const outputs = outputsOf()
    const file = await outputs.save('s1', '../odd/id', '原文\r\n第二行')
    expect(file).toBe(path.join(sessionsDir, 's1', 'outputs', '.._odd_id.log'))
    expect(await outputs.read('s1', '../odd/id')).toBe('原文\r\n第二行')
    expect(await outputs.read('s1', 'nope')).toBeNull()
    expect(path.basename(await outputs.save('s1', 'live-1-c1', 'x'))).toBe('call-live-1-c1.log')
    expect((await fs.stat(path.dirname(file))).mode & 0o777).toBe(0o700)
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600)
  })

  it('调用 id 重复(服务商重启后从头数的那种):旧文件一个字不动,新的另起一个名字;按 id 查答最近那份', async () => {
    const outputs = outputsOf()
    const files: string[] = []
    for (let i = 1; i <= 11; i++) files.push(await outputs.save('s1', 'call_0', `第 ${i} 份`))
    expect(new Set(files).size).toBe(11)
    expect(await fs.readFile(files[0], 'utf8')).toBe('第 1 份')
    expect(path.basename(files[10])).toBe('call_0~11.log')
    expect(await outputs.read('s1', 'call_0')).toBe('第 11 份')
  })

  it('owns 只认这个会话自己的目录,文件没了也认得;别的会话、靠符号链接指出去的都不算', async () => {
    const outputs = outputsOf()
    const mine = outputs.ofSession('s1')
    const file = await outputs.save('s1', 'c1', 'x')
    const other = await outputs.save('s2', 'c1', 'x')
    const link = path.join(outputs.dirOf('s1'), 'link.log')
    await fs.symlink(other, link)
    expect(await mine.owns(file)).toBe(true)
    expect(await mine.owns(path.join(outputs.dirOf('s1'), 'gone.log'))).toBe(true)
    expect(await mine.owns(other)).toBe(false)
    expect(await mine.owns(link)).toBe(false)
  })

  it('removeUnrecordedSession 把没有账本的会话目录一起去掉;有账本的只去掉 outputs', async () => {
    const outputs = outputsOf()
    await outputs.save('oneshot-1', 'c1', 'x')
    await outputs.save('s1', 'c1', 'x')
    await fs.writeFile(path.join(sessionsDir, 's1', 'ledger.jsonl'), '')
    await outputs.removeUnrecordedSession('oneshot-1')
    await outputs.removeUnrecordedSession('s1')
    await outputs.removeUnrecordedSession('never-saved')
    expect(await fs.readdir(sessionsDir)).toEqual(['s1'])
    expect(await fs.readdir(path.join(sessionsDir, 's1'))).toEqual(['ledger.jsonl'])
  })
})

describe('工具完整输出的清理', () => {
  it('7 天没读过的删掉;期间读过的从那次读起重新算;会话目录里 outputs 以外的文件不碰', async () => {
    const outputs = outputsOf()
    const forgotten = await outputs.save('s1', 'forgotten', 'x')
    const reread = await outputs.save('s1', 'reread', 'x')
    const ledger = path.join(sessionsDir, 's1', 'ledger.jsonl')
    await fs.writeFile(ledger, 'x')
    await fs.utimes(ledger, 1, 1)
    clock.advance(OUTPUTS_KEPT_MS - 1)
    await outputs.ofSession('s1').markRead(reread)
    await outputs.sweep()
    expect([await exists(forgotten), await exists(reread)]).toEqual([true, true])
    clock.advance(2)
    await outputs.sweep()
    expect([await exists(forgotten), await exists(reread), await exists(ledger)]).toEqual([false, true, true])
  })

  it('总量超了从最久没用的删起,删到不超为止,跨会话一起算', async () => {
    const outputs = outputsOf({ totalLimitBytes: 250 })
    const files: string[] = []
    for (const sessionId of ['s1', 's2', 's3', 's4']) {
      files.push(await outputs.save(sessionId, 'c1', 'x'.repeat(100)))
      clock.advance(1_000)
    }
    await outputs.ofSession('s1').markRead(files[0])
    await outputs.sweep()
    expect(await Promise.all(files.map(exists))).toEqual([true, false, false, true])
  })

  it('后端一直开着也会清:存新输出时离上次清理满 6 小时就再清一次', async () => {
    const outputs = outputsOf()
    const old = await outputs.save('s1', 'old', 'x')
    await outputs.dispose()
    clock.advance(OUTPUTS_KEPT_MS + OUTPUTS_SWEEP_INTERVAL_MS)
    await outputs.save('s2', 'new', 'x')
    await outputs.dispose()
    expect(await exists(old)).toBe(false)
  })

  it('正在写的后台日志不清,两段都不清;写完之后从写完那一刻算 7 天', async () => {
    const outputs = outputsOf({ totalLimitBytes: 1, logLimitBytes: 200 })
    const log = openLogOf(outputs, 1)
    log.write(`${'a'.repeat(79)}\n`.repeat(2))
    await waitFor(() => exists(log.files[1]))
    await log.flushed()
    for (const file of log.files) await fs.utimes(file, 1, 1)
    await outputs.sweep()
    expect(await Promise.all(log.files.map(exists))).toEqual([true, true])
    await log.end('')
    await waitFor(async () => (await fs.stat(log.file)).mtimeMs === START)
    const roomy = outputsOf()
    await roomy.sweep()
    expect(await exists(log.file)).toBe(true)
    clock.advance(OUTPUTS_KEPT_MS + 1)
    await roomy.sweep()
    expect(await Promise.all(log.files.map(exists))).toEqual([false, false])
  })
})

describe('后台日志', () => {
  it('写 60MB:盘上不超过 50MB,路径不变,当前段第一行指着前一段,两段接起来正好是最后那些行,一行不缺', async () => {
    const outputs = outputsOf()
    const log = openLogOf(outputs, 3)
    expect(log.file).toBe(path.join(outputs.dirOf('s1'), `live-call-3-${START.toString(36)}.log`))
    const lineCount = (60 * MB) / 64
    const lineOf = (number: number): string => `${String(number).padStart(63, '0')}\n`
    const perWrite = 4_096
    for (let from = 0; from < lineCount; from += perWrite) log.write(Array.from({ length: Math.min(perWrite, lineCount - from) }, (_, i) => lineOf(from + i)).join(''))
    await log.end('')
    const [current, earlier] = await Promise.all(log.files.map((file) => fs.readFile(file, 'utf8')))
    expect(current.length + earlier.length).toBeLessThanOrEqual(50 * MB)
    expect((await fs.readdir(outputs.dirOf('s1'))).sort()).toEqual([`live-call-3-${START.toString(36)}.earlier.log`, `live-call-3-${START.toString(36)}.log`])
    const firstLineEnd = current.indexOf('\n') + 1
    const currentLines = (current.length - firstLineEnd) / 64
    expect(current.slice(0, firstLineEnd)).toBe(`${segmentFirstLine(lineCount - currentLines + 1, log.files[1])}\n`)
    const kept = `${earlier.slice(earlier.indexOf('\n') + 1)}${current.slice(firstLineEnd)}`
    const keptLines = kept.length / 64
    expect(Number.isInteger(keptLines)).toBe(true)
    const complete = Array.from({ length: keptLines }, (_, i) => lineOf(lineCount - keptLines + i)).join('') === kept
    expect(complete).toBe(true)
  }, 30_000)

  it('一行比半个上限还长:从中间断开照写,不丢内容也不超上限', async () => {
    const log = openLogOf(outputsOf({ logLimitBytes: 400 }), 1)
    await log.end('y'.repeat(350))
    const [current, earlier] = await Promise.all(log.files.map((file) => fs.readFile(file, 'utf8')))
    expect(earlier + current).toBe(`${'y'.repeat(200)}${segmentFirstLine(1, log.files[1])}\n${'y'.repeat(150)}`)
  })

  it('写不了:不抛、不把后面的输出攒在内存里,end 照样结束', async () => {
    const blocked = path.join(sessionsDir, 'blocked')
    await fs.writeFile(blocked, '占着位置的文件')
    const log = openLogOf(outputsOf({ sessionsDir: blocked }), 1)
    log.write('x')
    await log.end('y')
    await log.closed
    expect(await fs.readFile(blocked, 'utf8')).toBe('占着位置的文件')
  })

  it('交给别的会话:两个名字一份内容,删掉原会话还在;正在写的日志换段后两边都跟着换', async () => {
    const outputs = outputsOf()
    const saved = await outputs.save('s1', 'c1', '原文')
    const given = await outputs.give(saved, 's2')
    expect(path.dirname(given)).toBe(outputs.dirOf('s2'))
    expect((await fs.stat(given)).ino).toBe((await fs.stat(saved)).ino)

    const writer = outputsOf({ logLimitBytes: 200 })
    const log = openLogOf(writer, 7)
    log.write(`${'a'.repeat(99)}\n`)
    const live = await writer.give(log.file, 's2')
    for (let i = 0; i < 4; i++) {
      log.write(`${String(i).repeat(99)}\n`)
      await log.flushed()
    }
    await log.end('最后一行\n')
    const [current, earlier, liveCurrent, liveEarlier] = await Promise.all(log.files.map((file) => fs.readFile(file, 'utf8')))
    expect(log.files[2]).toBe(live)
    expect([liveCurrent, liveEarlier]).toEqual([current, earlier])
    expect(current).toContain('最后一行')

    await outputs.removeSession('s1')
    expect(await fs.readFile(given, 'utf8')).toBe('原文')
    expect(await fs.readFile(live, 'utf8')).toBe(current)
  })

  it('清理按内容算:两个会话共有的一份只算一次大小,要删就两个名字一起删', async () => {
    const outputs = outputsOf({ totalLimitBytes: 15 })
    const shared = await outputs.save('s1', 'c1', 'x'.repeat(10))
    const given = await outputs.give(shared, 's2')
    await outputs.sweep()
    expect(await Promise.all([shared, given].map(exists))).toEqual([true, true])
    const newer = await outputs.save('s1', 'c2', 'y'.repeat(10))
    await fs.utimes(shared, START / 1000 - 60, START / 1000 - 60)
    await outputsOf({ totalLimitBytes: 15 }).sweep()
    expect(await Promise.all([shared, given, newer].map(exists))).toEqual([false, false, true])
  })
})

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 500 && !(await condition()); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(await condition()).toBe(true)
}
