import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk } from '@onething/backend-next/permission'
import type { PermissionDecision } from '@onething/contract/session-records'
import { FakeSandbox } from '../../permission/__tests__/permission-sandbox-fake.js'
import { Toolkit, type ToolCallInput, type ToolkitRecorder, type ToolRunContext } from '../toolkit-runner.js'
import { CORE_TOOLS } from '../toolkit.js'
import { SANDBOX_STOPPED } from '../toolkit-call-sandbox.js'
import { OUTSIDE_SANDBOX_HINT } from '../tools/toolkit-tool-bash.js'

interface SandboxWorld {
  readonly home: string
  readonly workdir: string
  readonly tmpdir: string
  readonly desk: PermissionDesk
  readonly kit: Toolkit
}

async function withSandboxWorld(sandbox: FakeSandbox, test: (world: SandboxWorld) => Promise<void>): Promise<void> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-sandbox-')))
  try {
    const [home, store, tmpdir, workdir] = ['home', 'store', 'tmp', 'work'].map((name) => path.join(root, name))
    for (const dir of [home, store, tmpdir, workdir]) await fs.mkdir(dir)
    const desk = new PermissionDesk({ clock: systemClock, log: noopLogger, machine: { home, platform: process.platform, storePath: store, tmpdir } })
    const kit = new Toolkit({
      coreTools: CORE_TOOLS, deliverTools: [], stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
      permissions: desk, sandbox, log: noopLogger, clock: systemClock, processGroups: { track: () => () => undefined },
    })
    await test({ home, workdir, tmpdir, desk, kit })
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

const contextIn = (workdir: string, yolo = false): ToolRunContext => {
  const signal = new AbortController().signal
  return {
    sessionId: 's', runId: 'r', origin: { sessionId: 's', messageId: 'm' }, workdir, tools: ['bash'], askPolicy: { wait: 'forever', unanswered: 'reject' }, signal,
    stageContext: { sessionId: 's', runId: 'r', signal, log: noopLogger }, yolo: () => yolo, loadTools: () => Promise.resolve(), postFileNotice: () => Promise.reject(new Error('bash 不交文件')),
  }
}

const recording = (answer?: { readonly desk: PermissionDesk; readonly decision: PermissionDecision }) => {
  const results = new Map<string, { readonly text: string; readonly ok: boolean }>()
  const asked: string[] = []
  const waived: string[] = []
  const recorder: ToolkitRecorder = {
    toolCall: () => Promise.resolve(),
    toolResult: (callId, result, ok) => {
      results.set(callId, { text: 'text' in result ? String(result.text) : '', ok })
      return Promise.resolve()
    },
    toolOutput: () => Promise.resolve(),
    asked: (request) => {
      asked.push(request.title)
      answer?.desk.respond(request.sessionId, request.requestId, answer.decision)
      return Promise.resolve()
    },
    answered: () => Promise.resolve(),
    waived: (request) => {
      waived.push(request.requestId)
      return Promise.resolve()
    },
  }
  return { recorder, results, asked, waived }
}

const bash = (id: string, args: Record<string, unknown>): ToolCallInput => ({ id, toolId: 'bash', args, requestIndex: 0 })

describe('bash 与命令沙箱', () => {
  it('普通模式、本机有沙箱:命令包进沙箱跑,不问也不记 waived;包的规矩来自这个会话的表(可写含工作目录与本会话临时目录,敏感区与 ~/.onething* 读写都禁,工作目录的 .git/hooks 与 .git/config 禁写);commandId 是 runId:工具调用 id;TMPDIR 指本会话临时目录,跑之前已建好', async () => {
    const sandbox = new FakeSandbox()
    await withSandboxWorld(sandbox, async ({ home, workdir, tmpdir, kit }) => {
      const { recorder, results, asked, waived } = recording()
      await fs.mkdir(path.join(workdir, '.git'))
      await kit.runBatch([bash('c1', { command: 'printf %s "$TMPDIR"' })], contextIn(workdir), recorder)
      const tempDir = path.join(tmpdir, 'onething-sandbox', 's')
      expect([asked, waived]).toEqual([[], []])
      expect(results.get('c1')).toEqual({ text: `${tempDir}\n[exit 0]`, ok: true })
      expect((await fs.stat(tempDir)).isDirectory()).toBe(true)
      expect(sandbox.wraps).toHaveLength(1)
      const [wrap] = sandbox.wraps
      expect(wrap.commandId).toBe('r:c1')
      expect(wrap.command).toBe(`export TMPDIR='${tempDir}'\nprintf %s "$TMPDIR"`)
      expect(wrap.rules.allowWrite).toEqual(expect.arrayContaining([workdir, tempDir, path.join(home, '.npm')]))
      expect(wrap.rules.denyRead).toEqual(expect.arrayContaining([path.join(home, '.ssh'), path.join(home, '.onething*')]))
      expect(wrap.rules.denyWrite).toEqual(expect.arrayContaining([...wrap.rules.denyRead, path.join(workdir, '.git', 'hooks'), path.join(workdir, '.git', 'config')]))
      expect(sandbox.finishes).toEqual([{ commandId: 'r:c1', failed: false }])
    })
  })

  it('带 outsideSandbox:不包、问一次,卡的标题写着命令与理由;放行才跑,拒了不跑', async () => {
    const sandbox = new FakeSandbox()
    await withSandboxWorld(sandbox, async ({ workdir, desk, kit }) => {
      const allowing = recording({ desk, decision: 'allow' })
      await kit.runBatch([bash('c1', { command: 'echo out', outsideSandbox: true, reason: '要连 docker' })], contextIn(workdir), allowing.recorder)
      expect(allowing.asked).toEqual(['bash 出沙箱跑 echo out(理由:要连 docker)'])
      expect(allowing.results.get('c1')).toEqual({ text: 'out\n[exit 0]', ok: true })
      const denying = recording({ desk, decision: 'deny' })
      await kit.runBatch([bash('c2', { command: 'touch denied.txt', outsideSandbox: true })], contextIn(workdir), denying.recorder)
      expect(denying.asked).toEqual(['bash 出沙箱跑 touch denied.txt(理由:没有写)'])
      expect(denying.results.get('c2')).toEqual({ text: '用户没有放行(user)', ok: false })
      await expect(fs.stat(path.join(workdir, 'denied.txt'))).rejects.toThrow()
      expect(sandbox.wraps).toEqual([])
    })
  })

  it('沙箱不可用(本机没有,或跑着跑着停用了):普通模式每条 bash 都问、不包;恢复可用后又不问', async () => {
    const sandbox = new FakeSandbox(false)
    await withSandboxWorld(sandbox, async ({ workdir, desk, kit }) => {
      const first = recording({ desk, decision: 'allow' })
      await kit.runBatch([bash('c1', { command: 'echo one' }), bash('c2', { command: 'echo two' })], contextIn(workdir), first.recorder)
      expect(first.asked).toEqual(['bash {"command":"echo one"}', 'bash {"command":"echo two"}'])
      expect([first.results.get('c1')?.text, first.results.get('c2')?.text]).toEqual(['one\n[exit 0]', 'two\n[exit 0]'])
      expect(kit.sandboxAvailable()).toBe(false)
      sandbox.on = true
      const second = recording()
      await kit.runBatch([bash('c3', { command: 'echo three' })], contextIn(workdir), second.recorder)
      expect(second.asked).toEqual([])
      expect(sandbox.wraps.map((wrap) => wrap.commandId)).toEqual(['r:c3'])
    })
  })

  it('放行时沙箱还在、跑之前停了(比如并发的另一条把它弄坏):这条命令一个字都不跑,答工具错误说沙箱停了、再调会先问;再调一次真的问', async () => {
    const sandbox = new FakeSandbox()
    sandbox.stopsAfterChecks = 1
    await withSandboxWorld(sandbox, async ({ workdir, desk, kit }) => {
      const first = recording()
      await kit.runBatch([bash('c1', { command: 'touch ran.txt' })], contextIn(workdir), first.recorder)
      expect(first.asked).toEqual([])
      expect(first.results.get('c1')).toEqual({ text: `工具执行失败:${SANDBOX_STOPPED}`, ok: false })
      await expect(fs.stat(path.join(workdir, 'ran.txt'))).rejects.toThrow()
      expect(sandbox.wraps).toEqual([])
      const second = recording({ desk, decision: 'deny' })
      await kit.runBatch([bash('c2', { command: 'touch ran.txt' })], contextIn(workdir), second.recorder)
      expect(second.asked).toEqual(['bash {"command":"touch ran.txt"}'])
      await expect(fs.stat(path.join(workdir, 'ran.txt'))).rejects.toThrow()
    })
  })

  it('人放行的命令(出沙箱或本机没沙箱时)不包,哪怕跑的时候沙箱又能用了', async () => {
    const sandbox = new FakeSandbox(false)
    await withSandboxWorld(sandbox, async ({ workdir, desk, kit }) => {
      const recorder = recording({ desk, decision: 'allow' })
      const askedWhileOff = recorder.recorder.asked
      await kit.runBatch([bash('c1', { command: 'echo asked' })], contextIn(workdir), { ...recorder.recorder, asked: (request) => { sandbox.on = true; return askedWhileOff(request) } })
      expect(recorder.asked).toEqual(['bash {"command":"echo asked"}'])
      expect(recorder.results.get('c1')).toEqual({ text: 'asked\n[exit 0]', ok: true })
      expect(sandbox.wraps).toEqual([])
    })
  })

  it('被沙箱拦下的命令:结果末尾逐条带 [沙箱拦下:…],再一句可以带 outsideSandbox 与 reason 重跑;命令没成功时 finished 收到 failed', async () => {
    const sandbox = new FakeSandbox()
    sandbox.blocked.set('r:c1', ['bash(1) deny(1) file-write-create /elsewhere/x', 'cat(2) deny(1) file-read-data /home/.ssh/id_rsa'])
    await withSandboxWorld(sandbox, async ({ workdir, kit }) => {
      const { recorder, results } = recording()
      await kit.runBatch([bash('c1', { command: 'echo tried; exit 3' })], contextIn(workdir), recorder)
      expect(results.get('c1')).toEqual({
        text: `tried\n[exit 3]\n[沙箱拦下:bash(1) deny(1) file-write-create /elsewhere/x]\n[沙箱拦下:cat(2) deny(1) file-read-data /home/.ssh/id_rsa]\n${OUTSIDE_SANDBOX_HINT}`,
        ok: true,
      })
      expect(sandbox.finishes).toEqual([{ commandId: 'r:c1', failed: true }])
    })
  })

  it('YOLO:有沙箱也不包、都不问;普通命令不记 waived(普通模式下它本来就不问),带 outsideSandbox 的记 waived', async () => {
    const sandbox = new FakeSandbox()
    await withSandboxWorld(sandbox, async ({ workdir, kit }) => {
      const { recorder, results, asked, waived } = recording()
      await kit.runBatch([bash('c1', { command: 'echo plain' }), bash('c2', { command: 'echo outside', outsideSandbox: true, reason: '试' })], contextIn(workdir, true), recorder)
      expect([asked, waived]).toEqual([[], ['perm-r-c2']])
      expect([results.get('c1')?.text, results.get('c2')?.text]).toEqual(['plain\n[exit 0]', 'outside\n[exit 0]'])
      expect(sandbox.wraps).toEqual([])
    })
  })
})
