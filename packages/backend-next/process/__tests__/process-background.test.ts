import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { SIGNAL_BATCH_MS, SignalBus } from '@onething/backend-next/signal'
import { BACKGROUND_OUTPUT_SIGNAL, BackgroundCommands, type BackgroundExit, type BackgroundLaunch, type BackgroundLog } from '../process.js'

let dir: string
let clock: ManualClock
let signals: SignalBus
let background: BackgroundCommands
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'process-background-'))
  clock = createManualClock(1_000_000)
  signals = new SignalBus()
  background = new BackgroundCommands({ clock, log: noopLogger, signals })
})
afterEach(async () => {
  await background.dispose()
  await fs.rm(dir, { recursive: true, force: true })
})

const logAt = (file: string): BackgroundLog => ({ file, remove: () => fs.rm(file, { force: true }) })

interface FakeCommand {
  readonly launch: BackgroundLaunch
  readonly kills: () => number
  exit(exit: BackgroundExit): void
}

function fakeCommand(sessionId: string, command: string, pid: number): FakeCommand {
  let resolve: (exit: BackgroundExit) => void = () => {}
  const exited = new Promise<BackgroundExit>((done) => { resolve = done })
  let kills = 0
  const launch: BackgroundLaunch = {
    sessionId, command, pid, exited,
    openLog: (number) => logAt(path.join(dir, sessionId, `bg-${number}.log`)),
    kill: () => { kills += 1; resolve({ exitCode: null, signal: 'SIGKILL' }) },
  }
  return { launch, kills: () => kills, exit: (exit) => { resolve(exit) } }
}

async function startWithFile(command: FakeCommand): Promise<ReturnType<BackgroundCommands['start']>> {
  const started = background.start(command.launch)
  await fs.mkdir(path.dirname(started.outputFile), { recursive: true })
  await fs.writeFile(started.outputFile, command.launch.command)
  return started
}

describe('后台命令登记表', () => {
  it('按会话从 1 编号,答编号与输出文件;list 按会话、编号排,可只列一个会话;条目带进程号、开始时间与状态', async () => {
    const changed: string[] = []
    background.onChanged((sessionId) => { changed.push(sessionId) })
    expect(background.start(fakeCommand('a', 'sleep 30', 101).launch)).toMatchObject({ number: 1, outputFile: path.join(dir, 'a', 'bg-1.log') })
    expect(background.start(fakeCommand('b', 'npm run dev', 201).launch).number).toBe(1)
    expect(background.start(fakeCommand('a', 'tail -f x', 102).launch).number).toBe(2)
    expect(changed).toEqual(['a', 'b', 'a'])
    expect(background.list().map((row) => `${row.sessionId}#${row.number}`)).toEqual(['a#1', 'a#2', 'b#1'])
    expect(background.list('a')[1]).toEqual({ sessionId: 'a', number: 2, command: 'tail -f x', pid: 102, outputFile: path.join(dir, 'a', 'bg-2.log'), startedAt: 1_000_000, status: 'running', exitCode: null, signal: null, endedAt: null })
    expect(background.list('nobody')).toEqual([])
  })

  it('facts 给环境:在跑的带按分钟取整的时长,退出的带退出码;退出时通知订阅者', async () => {
    const command = fakeCommand('a', 'make test', 101)
    background.start(command.launch)
    clock.advance(59_999)
    expect(background.facts('a')).toEqual([{ number: 1, command: 'make test', pid: 101, outputFile: path.join(dir, 'a', 'bg-1.log'), running: true, runningMinutes: 0, exitCode: null, signal: null }])
    clock.advance(3 * 60_000)
    expect(background.facts('a')[0].runningMinutes).toBe(3)
    const changed: string[] = []
    background.onChanged((sessionId) => { changed.push(sessionId) })
    command.exit({ exitCode: 3, signal: null })
    await waitFor(() => background.list('a')[0].status === 'exited')
    expect(changed).toEqual(['a'])
    expect(background.facts('a')[0]).toMatchObject({ running: false, runningMinutes: null, exitCode: 3, signal: null })
    expect(background.list('a')[0]).toMatchObject({ status: 'exited', exitCode: 3, endedAt: clock.now() })
  })

  it('output 约 16ms 一批发 background.output 信号(会话、编号、seq、text);命令退出时把攒着的发掉', async () => {
    const sent: unknown[] = []
    signals.on(BACKGROUND_OUTPUT_SIGNAL, (signal) => { sent.push(signal) })
    const command = fakeCommand('a', 'printf', 101)
    const started = background.start(command.launch)
    started.output('one\r\n')
    started.output('two')
    clock.advance(SIGNAL_BATCH_MS)
    started.output('\r\n')
    expect(sent).toEqual([{ sessionId: 'a', number: 1, seq: 1, text: 'one\r\ntwo' }])
    command.exit({ exitCode: 0, signal: null })
    await waitFor(() => background.list('a')[0].status === 'exited')
    expect(sent).toEqual([{ sessionId: 'a', number: 1, seq: 1, text: 'one\r\ntwo' }, { sessionId: 'a', number: 1, seq: 2, text: '\r\n' }])
  })

  it('stop:杀掉并等它退出,答 stopped true;已退出的答 stopped false、不再杀;没有这个编号抛 BACKGROUND_NOT_FOUND', async () => {
    const command = fakeCommand('a', 'sleep 30', 101)
    background.start(command.launch)
    expect(await background.stop('a', 1)).toMatchObject({ stopped: true, command: { status: 'exited', signal: 'SIGKILL' } })
    expect(await background.stop('a', 1)).toMatchObject({ stopped: false, command: { status: 'exited' } })
    expect(command.kills()).toBe(1)
    await expect(background.stop('a', 9)).rejects.toThrow(ContractError)
    await expect(background.stop('a', 9)).rejects.toMatchObject({ code: 'BACKGROUND_NOT_FOUND' })
  })

  it('clear:停掉在跑的,删掉全部条目与输出文件,答停了几条、删了几条;编号接着数;forgetSession 之后编号从 1 重来', async () => {
    const running = fakeCommand('a', 'sleep 30', 101)
    const done = fakeCommand('a', 'true', 102)
    const other = fakeCommand('b', 'sleep 30', 201)
    const first = await startWithFile(running)
    const second = await startWithFile(done)
    await startWithFile(other)
    done.exit({ exitCode: 0, signal: null })
    await waitFor(() => background.list('a')[1].status === 'exited')
    expect(await background.clear('a')).toEqual({ stopped: 1, removed: 2 })
    expect(running.kills()).toBe(1)
    expect(background.list('a')).toEqual([])
    await expect(fs.access(first.outputFile)).rejects.toThrow()
    await expect(fs.access(second.outputFile)).rejects.toThrow()
    expect(background.list('b')).toHaveLength(1)
    expect(background.start(fakeCommand('a', 'again', 103).launch).number).toBe(3)
    await background.forgetSession('a')
    expect(background.start(fakeCommand('a', 'fresh', 104).launch).number).toBe(1)
    expect(await background.clear('nobody')).toEqual({ stopped: 0, removed: 0 })
  })

  it('clear exitedOnly:只删已经退出的条目与输出文件,在跑的不停不删、编号不动;一条都不剩时整个会话清空', async () => {
    const running = fakeCommand('a', 'sleep 30', 101)
    const done = fakeCommand('a', 'true', 102)
    const first = await startWithFile(running)
    const second = await startWithFile(done)
    done.exit({ exitCode: 0, signal: null })
    await waitFor(() => background.list('a')[1].status === 'exited')
    const changes: string[] = []
    background.onChanged((sessionId) => { changes.push(sessionId) })
    expect(await background.clear('a', true)).toEqual({ stopped: 0, removed: 1 })
    expect(running.kills()).toBe(0)
    expect(background.list('a').map((row) => [row.number, row.status])).toEqual([[1, 'running']])
    await expect(fs.access(first.outputFile)).resolves.toBeUndefined()
    await expect(fs.access(second.outputFile)).rejects.toThrow()
    expect(changes).toEqual(['a'])
    expect(await background.clear('a', true)).toEqual({ stopped: 0, removed: 0 })
    running.exit({ exitCode: 1, signal: null })
    await waitFor(() => background.list('a')[0].status === 'exited')
    expect(await background.clear('a', true)).toEqual({ stopped: 0, removed: 1 })
    expect(background.list('a')).toEqual([])
    expect(background.start(fakeCommand('a', 'next', 103).launch).number).toBe(3)
  })

  it('dispose:杀掉全部在跑的,等它们退出', async () => {
    const commands = [fakeCommand('a', 'x', 1), fakeCommand('b', 'y', 2)]
    for (const command of commands) background.start(command.launch)
    await background.dispose()
    expect(commands.map((command) => command.kills())).toEqual([1, 1])
    expect(background.list().map((row) => row.status)).toEqual(['exited', 'exited'])
  })
})

async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}
