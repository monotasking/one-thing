import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { CALL_TAIL_LINES, CallOutput } from '../toolkit-call-output.js'
import { ToolOutputs } from '../toolkit-outputs.js'

const OPENED_AT = 1_800_000_000_000

let root: string
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-call-output-')) })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

function outputsOf(logLimitBytes?: number): ToolOutputs {
  return new ToolOutputs({ sessionsDir: path.join(root, 'sessions'), clock: createManualClock(OPENED_AT), log: noopLogger, ...(logLimitBytes === undefined ? {} : { logLimitBytes }) })
}

function callOutput(outputs: ToolOutputs = outputsOf(), signals: SignalBus = new SignalBus()): CallOutput {
  const session = outputs.ofSession('s')
  return new CallOutput({ clock: systemClock, signals, sessionId: 's', runId: 'r', callId: 'c1', openLog: () => session.openLog(session.callLogFile('c1')) })
}

const logFile = (outputs: ToolOutputs): string => path.join(outputs.dirOf('s'), `live-c1-${OPENED_AT.toString(36)}.log`)

describe('一次调用的输出从一开始就进文件(task-model §2.5)', () => {
  it('文件里是终端排好的纯文字:颜色去掉,\\r 进度条只留最后的样子,清屏前那一屏推进文件不丢', async () => {
    const outputs = outputsOf()
    const output = callOutput(outputs)
    output.write('\u001b[32mone\u001b[0m\r\n')
    output.write('\rstep 1\rstep 2\rstep 3')
    output.write('\r\n')
    output.write('a1\r\na2\r\n')
    output.write('\u001b[2J\u001b[Hb1\r\n')
    await output.end('这句不写,因为有过输出')
    expect(await fs.readFile(logFile(outputs), 'utf8')).toBe('one\nstep 3\na1\na2\nb1\n')
  })

  it('实时输出照旧经 tool.output 信号出去,带会话、轮、调用三格', async () => {
    const signals = new SignalBus()
    const seen: unknown[] = []
    signals.on('tool.output', (payload) => { seen.push(payload) })
    const output = callOutput(outputsOf(), signals)
    output.write('hi\r\n')
    await output.discard()
    expect(seen).toEqual([{ sessionId: 's', runId: 'r', toolCallId: 'c1', seq: 1, text: 'hi\r\n' }])
  })

  it('tail 交最后二十行;按时结束的 discard 把文件删掉,一行没写过的不建文件', async () => {
    const outputs = outputsOf()
    const output = callOutput(outputs)
    for (let line = 1; line <= 30; line++) output.write(`${line}\r\n`)
    const tail = (await output.tail()).split('\n')
    expect(tail).toHaveLength(CALL_TAIL_LINES)
    expect([tail[0], tail.at(-1)]).toEqual(['11', '30'])
    await output.discard()
    await expect(fs.stat(logFile(outputs))).rejects.toThrow()
    await callOutput(outputs).discard()
    expect(await fs.readdir(outputs.dirOf('s'))).toEqual([])
  })

  it('一行都没写过的工具(MCP 那种)结束时把结果写进文件', async () => {
    const outputs = outputsOf()
    const output = callOutput(outputs)
    expect(output.file()).toBe(logFile(outputs))
    await output.end('答完了')
    expect(await fs.readFile(logFile(outputs), 'utf8')).toBe('答完了\n')
  })

  it('写满一段就换段:路径不变,新的一段第一行说它从第几行起、前一段在哪', async () => {
    const outputs = outputsOf(4_000)
    const output = callOutput(outputs)
    for (let n = 1000; n <= 1499; n++) output.write(`${n}\r\n`)
    await output.end('')
    const [firstLine, ...rest] = (await fs.readFile(logFile(outputs), 'utf8')).trimEnd().split('\n')
    const earlierFile = logFile(outputs).replace(/\.log$/, '.earlier.log')
    const start = Number(/^\[这一段从第 (\d+) 行起;/.exec(firstLine)?.[1])
    expect(firstLine).toBe(`[这一段从第 ${start} 行起;前面的在 ${earlierFile},再往前的没有留下]`)
    expect(start).toBe((await fs.readFile(earlierFile, 'utf8')).trimEnd().split('\n').length + 1)
    expect([rest[0], rest.at(-1)]).toEqual([String(1000 + start - 1), '1499'])
  })
})
