import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settleBackendKind } from '../../platform/backend-kind'
import { settleBackendContracts } from '../../platform/backend-capabilities'
import { t } from '../../i18n'
import { useNotifyStore } from '../../services/notify-store'
import { useToastHub } from '../../ui/Toast'
import { builtinCommands, executeCommand, findCommand, useCommandsSource } from '../commands-source'
import { resetSessionViewStates, saveSessionBranch } from '../session-view-state'
import { NextCommandsBackend, compactFailureText, nextBuiltinCommands, workdirFailureText } from './commands-next'

/**
 * 新后端的斜杠命令(S4-b 笔 9):表只有 `/new` `/cd` `/compact` 三条、每条自述 `requires` 并按契约清单筛;`/compact` 打
 * `historyCompact.compact`(压看着的那条分支,在飞时挂一句「正在压缩」、压完撤掉),`/cd` 打 `session.setWorkdir`;错误码换人话;
 * 插件那一半是空表、不是失败。
 */

function fakeClients() {
  const compacted: unknown[] = []
  const workdirs: unknown[] = []
  let compactError: unknown
  let workdirError: unknown
  let seenPending = false
  const backend = new NextCommandsBackend({
    historyCompact: async () =>
      ({
        commands: {
          compact: async (input: unknown) => {
            compacted.push(input)
            seenPending = useNotifyStore.getState().items.some((item) => item.title === t('command.nextCompacting'))
            if (compactError) throw compactError
            return { throughMessageId: 'r1', summary: '摘要', strategy: 'summary' }
          },
        },
      }) as never,
    session: async () =>
      ({
        commands: {
          setWorkdir: async (input: { workdir: string }) => {
            workdirs.push(input)
            if (workdirError) throw workdirError
            return { workdir: input.workdir }
          },
        },
      }) as never,
  })
  return {
    backend,
    compacted,
    workdirs,
    failCompact: (error: unknown) => (compactError = error),
    failWorkdir: (error: unknown) => (workdirError = error),
    sawPending: () => seenPending,
  }
}

describe('commands-next:表', () => {
  afterEach(() => {
    settleBackendKind('legacy')
    settleBackendContracts('all')
    useCommandsSource.getState().reset()
  })

  it('只有 /new /cd /compact 三条,名字与用法照抄注册表,每条自述要哪份契约', () => {
    expect(nextBuiltinCommands().map((entry) => [entry.name, entry.requires])).toEqual([
      ['/new', 'session'],
      ['/cd', 'session'],
      ['/compact', 'historyCompact'],
    ])
    expect(nextBuiltinCommands().find((entry) => entry.id === 'cd')?.argHint).toBe('<path>')
  })

  it('后端没挂那份契约就不列:没装压缩扩展时表里没有 /compact;旧后端那七条一条都不筛', () => {
    settleBackendKind('next')
    settleBackendContracts(['session', 'models'])
    expect(builtinCommands().map((entry) => entry.name)).toEqual(['/new', '/cd'])
    settleBackendContracts(['session', 'historyCompact'])
    expect(builtinCommands().map((entry) => entry.name)).toEqual(['/new', '/cd', '/compact'])
    settleBackendKind('legacy')
    settleBackendContracts('all')
    expect(builtinCommands().length).toBeGreaterThan(3)
  })

  it('插件那一半是空表(不是失败):抽屉里不会出「没找成」', async () => {
    settleBackendKind('next')
    await useCommandsSource.getState().ensurePluginCommands()
    expect(useCommandsSource.getState()).toMatchObject({ pluginStatus: 'ready', pluginCommands: [] })
  })
})

describe('commands-next:/compact', () => {
  beforeEach(() => {
    resetSessionViewStates()
    localStorage.clear()
    useNotifyStore.setState({ items: [] })
  })

  it('压看着的那条分支(本机记着的那条,没记过是根分支);在飞时挂一句「正在压缩」,压完撤掉、说压完了', async () => {
    const h = fakeClients()
    const done = await h.backend.compact('s1')
    expect(h.compacted).toEqual([{ sessionId: 's1' }])
    expect(h.sawPending()).toBe(true)
    // 撤的是屏上那条 toast(存档里那条照旧在,通知中心的事)。
    expect(useToastHub.getState().toasts.some((toast) => toast.title === t('command.nextCompacting'))).toBe(false)
    expect(done).toEqual({ kind: 'done', message: t('command.nextCompactDone') })
    saveSessionBranch('s1', 'b1')
    await h.backend.compact('s1')
    expect(h.compacted[1]).toEqual({ sessionId: 's1', branchId: 'b1' })
  })

  it('没压成按错误码说人话(在跑、没得压、刚有动静、压失败),撤掉在飞那一句', async () => {
    const h = fakeClients()
    h.failCompact({ code: 'NOTHING_TO_COMPACT', message: '最近 4 轮原样保留:…' })
    expect(await h.backend.compact('s1')).toEqual({ kind: 'failed', error: t('command.nextCompactNothing') })
    expect(useToastHub.getState().toasts.some((toast) => toast.title === t('command.nextCompacting'))).toBe(false)
    expect(compactFailureText({ code: 'SESSION_RUNNING' })).toBe(t('command.nextCompactRunning'))
    expect(compactFailureText({ code: 'COMPACT_STALE' })).toBe(t('command.nextCompactStale'))
    expect(compactFailureText({ code: 'COMPACT_FAILED' })).toBe(t('command.nextCompactFailed'))
    expect(compactFailureText(new Error('连不上后端'))).toBe('连不上后端')
  })

  it('经 executeCommand 走到的就是这一侧:新后端下 /compact、/cd 打新实现(不再发旧的命令总线信封);没有会话先说那一句', async () => {
    const compact = vi.spyOn(NextCommandsBackend.prototype, 'compact').mockResolvedValue({ kind: 'done', message: 'ok' })
    const changeWorkdir = vi.spyOn(NextCommandsBackend.prototype, 'changeWorkdir').mockResolvedValue({ kind: 'done', message: 'ok' })
    try {
      settleBackendKind('next')
      const ctx = { sessionId: 's1', startSession: async () => undefined }
      expect(await executeCommand(findCommand(builtinCommands(), 'compact')!, '', ctx)).toEqual({ kind: 'done', message: 'ok' })
      expect(compact).toHaveBeenCalledWith('s1')
      await executeCommand(findCommand(builtinCommands(), 'cd')!, '/w/x', ctx)
      expect(changeWorkdir).toHaveBeenCalledWith('s1', '/w/x')
      const noSession = await executeCommand(findCommand(builtinCommands(), 'compact')!, '', { ...ctx, sessionId: '' })
      expect(noSession).toEqual({ kind: 'failed', error: t('command.needsSession') })
      expect(compact).toHaveBeenCalledTimes(1)
    } finally {
      settleBackendKind('legacy')
      compact.mockRestore()
      changeWorkdir.mockRestore()
    }
  })
})

describe('commands-next:/cd', () => {
  it('打 session.setWorkdir,成了说换到了哪;没成按错误码说人话', async () => {
    const h = fakeClients()
    expect(await h.backend.changeWorkdir('s1', '/w/x')).toEqual({ kind: 'done', message: t('command.cdDone', { path: '/w/x' }) })
    expect(h.workdirs).toEqual([{ sessionId: 's1', workdir: '/w/x' }])
    h.failWorkdir({ code: 'WORKDIR_NOT_ABSOLUTE', message: '…' })
    expect(await h.backend.changeWorkdir('s1', 'x')).toEqual({ kind: 'failed', error: t('command.nextCdNotAbsolute') })
    expect(workdirFailureText({ code: 'CHAT_WITH_WORKDIR' })).toBe(t('command.nextCdChat'))
    expect(workdirFailureText({ code: 'WORKDIR_FOLLOWS_PROJECT' })).toBe(t('command.nextCdThread'))
    expect(workdirFailureText({ code: 'SESSION_RUNNING' })).toBe(t('command.nextCdRunning'))
    expect(workdirFailureText({ code: 'WORKDIR_NOT_FOUND' })).toBe(t('command.nextCdNotFound'))
  })
})
