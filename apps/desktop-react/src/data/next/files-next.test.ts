import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { WorkspaceContract, WorkspaceDirEntry } from '@onething/contract/workspace'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { settleBackendKind } from '../../platform/backend-kind'
import { useNotifyStore } from '../../services/notify-store'
import { HomePathError } from '../files-backend'
import { canRenameFiles, canSaveFiles, classifyFileFailure, dirsQuery, renameMutation, resolveHomePath, useDirStates, useFilesSource } from '../files-source'
import { useViewerSource } from '../viewer-source'
import { failureText, NextFilesBackend, treeEntryOf, underHome, type NextFilesFeed } from './files-next'
import { connectNext, resetNextConnection } from './next-connection'
import { nextStream, type NextReadyListener, type NextSignalListener } from './next-stream'

/**
 * 「目录」瓦接新后端(S4-d):契约 `workspace` 的文件树那几条摆成文件面的旧形。组件一个字不改。
 *
 * 反证(拆掉即红,10-25 逐条试过):符号链接按 `kind` 原样认成目录 →「链接按文件画」红;错误码不放在原话前头 →
 * 「归档」那条红;订阅不按路径合一份 →「同一条路径只订一份」红;答了不叫一次 `onChange` →「订上之后补读一次」红;
 * 流重连不重订 / 不退旧 id →「接上之后重订」红;最后一个退订不 `unwatchDir` →「没人看了就退」红。
 */

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function dirEntry(name: string, patch: Partial<WorkspaceDirEntry> = {}): WorkspaceDirEntry {
  return { name, path: `/w/${name}`, kind: 'file', linkTarget: null, bytes: 3, modifiedMs: 10, ...patch }
}

/** 一台假的新后端:workspace 的那几条,每一发都记下来;答什么由 `state` 定。 */
function fakeWorkspace() {
  let nextId = 0
  const state = {
    listDir: { path: '/w', entries: [dirEntry('a.txt')], truncated: false } as unknown,
    stat: { path: '/w/a.txt', kind: 'file', bytes: 3, modifiedMs: 10 } as unknown,
    home: { path: '/Users/me' } as unknown,
    readFile: { path: '/w/a.txt', bytes: 3, modifiedMs: 10, binary: false, text: 'abc', truncated: false } as unknown,
    readImage: { path: '/w/p.png', mime: 'image/png', bytes: 4, modifiedMs: 10, data: 'iVBO' } as unknown,
    rename: { path: '/w/b.txt' } as unknown,
    watchDir: (input: { path: string }) => ({ watchId: `w${++nextId}`, path: input.path }) as unknown,
  }
  const calls: Record<string, unknown[]> = { listDir: [], stat: [], home: [], readFile: [], readImage: [], rename: [], watchDir: [], unwatchDir: [] }
  const answer = (name: string, input: unknown, value: unknown) => {
    calls[name].push(input)
    if (value instanceof Error) throw value
    return value
  }
  const workspace = {
    queries: {
      listDir: async (input: unknown) => answer('listDir', input, state.listDir),
      stat: async (input: unknown) => answer('stat', input, state.stat),
      home: async (input: unknown) => answer('home', input, state.home),
      readFile: async (input: unknown) => answer('readFile', input, state.readFile),
      readImage: async (input: unknown) => answer('readImage', input, state.readImage),
    },
    commands: {
      rename: async (input: unknown) => answer('rename', input, state.rename),
      watchDir: async (input: { path: string }) => answer('watchDir', input, state.watchDir(input)),
      unwatchDir: async (input: unknown) => answer('unwatchDir', input, { removed: true }),
    },
  } as unknown as ContractClient<WorkspaceContract>
  return { state, calls, workspace }
}

function fakeFeed() {
  const signals = new Map<string, Set<NextSignalListener>>()
  const readies = new Set<NextReadyListener>()
  const feed: NextFilesFeed = {
    onSignal(name, listener) {
      let set = signals.get(name)
      if (!set) {
        set = new Set()
        signals.set(name, set)
      }
      set.add(listener)
      return () => void set.delete(listener)
    },
    onReady(listener) {
      readies.add(listener)
      return () => void readies.delete(listener)
    },
  }
  return {
    feed,
    signal: (name: string, payload: unknown) => {
      for (const listener of [...(signals.get(name) ?? [])]) listener(payload)
    },
    ready: (first: boolean) => {
      for (const listener of [...readies]) listener({ first })
    },
    listeners: () => readies.size + [...signals.values()].reduce((sum, set) => sum + set.size, 0),
  }
}

function setup() {
  const backend = fakeWorkspace()
  const feed = fakeFeed()
  const revealed: string[] = []
  const files = new NextFilesBackend({
    workspace: async () => backend.workspace,
    stream: () => feed.feed,
    revealLocal: async (path) => (revealed.push(path), { ok: true }),
  })
  return { ...backend, feed, files, revealed }
}

describe('列一层与详情:契约摆成文件面那一形', () => {
  it('目录画成目录,别的(含符号链接)按文件画 —— 与旧面板同一条;字节数与修改时间读不到就缺席', () => {
    expect(treeEntryOf(dirEntry('src', { kind: 'directory' }))).toEqual({ name: 'src', path: '/w/src', type: 'directory', size: 3, mtimeMs: 10 })
    expect(treeEntryOf(dirEntry('link', { kind: 'symlink', linkTarget: 'directory' })).type).toBe('file')
    expect(treeEntryOf(dirEntry('gone', { kind: 'symlink', linkTarget: 'missing', bytes: null, modifiedMs: null }))).toEqual({ name: 'gone', path: '/w/gone', type: 'file' })
  })

  it('listDir / stat 照答;失败抛出、原话前头带错误码,归档按码分(敏感区与读不出算没权限,*_NOT_FOUND 算不在了)', async () => {
    const { files, state, calls } = setup()
    expect(await files.listDir('/w')).toEqual([{ name: 'a.txt', path: '/w/a.txt', type: 'file', size: 3, mtimeMs: 10 }])
    expect(calls.listDir).toEqual([{ path: '/w' }])
    expect(await files.stat('/w/a.txt')).toEqual({ path: '/w/a.txt', type: 'file', size: 3, mtimeMs: 10 })
    state.listDir = new ContractError('DIR_NOT_FOUND', '目录 /w 不存在')
    await expect(files.listDir('/w')).rejects.toThrow('DIR_NOT_FOUND: 目录 /w 不存在')
    expect(classifyFileFailure(failureText(new ContractError('DIR_NOT_FOUND', 'x')))).toBe('missing')
    expect(classifyFileFailure(failureText(new ContractError('PATH_NOT_FOUND', 'x')))).toBe('missing')
    expect(classifyFileFailure(failureText(new ContractError('DIR_UNREADABLE', 'x')))).toBe('denied')
    expect(classifyFileFailure(failureText(new ContractError('DIR_SENSITIVE', 'x')))).toBe('denied')
    expect(classifyFileFailure(failureText(new ContractError('NOT_A_DIR', 'x')))).toBe('failed')
    expect(classifyFileFailure('EACCES: permission denied, scandir')).toBe('denied')
  })
})

describe('家目录:`~` 由客户端拼', () => {
  it('问一次 home 就记住;~、~/x、~\\x 拼成绝对路径', async () => {
    const { files, calls } = setup()
    expect(await files.resolveHome('~')).toBe('/Users/me')
    expect(await files.resolveHome('~/notes/')).toBe('/Users/me/notes/')
    expect(await files.resolveHome('~\\a\\b')).toBe('/Users/me/a/b')
    expect(await files.homeDir()).toBe('/Users/me')
    expect(calls.home).toHaveLength(1)
    expect(underHome('/', '~/x')).toBe('/x')
  })

  it('问不到:resolveHome 抛 HomePathError(带原话),homeDir 答 null;失败不记住,下一次再问', async () => {
    const { files, state, calls } = setup()
    state.home = new ContractError('BOOM', '后端没答')
    await expect(files.resolveHome('~')).rejects.toBeInstanceOf(HomePathError)
    expect(await files.homeDir()).toBeNull()
    state.home = { path: '/h' }
    expect(await files.resolveHome('~/a')).toBe('/h/a')
    expect(calls.home).toHaveLength(3)
  })
})

describe('读文本、读图、定位、改名', () => {
  it('readFile:总字节数、二进制只交 isBinary;失败是返回值(原话带码)', async () => {
    const { files, state, calls } = setup()
    expect(await files.readText('/w/a.txt', 64)).toEqual({ ok: true, content: 'abc', size: 3, isBinary: false, mtimeMs: 10 })
    expect(calls.readFile).toEqual([{ path: '/w/a.txt', maxBytes: 64 }])
    state.readFile = { path: '/w/b', bytes: 9, modifiedMs: 1, binary: true, text: null, truncated: false }
    expect(await files.readText('/w/b', 64)).toMatchObject({ ok: true, content: '', isBinary: true, size: 9 })
    state.readFile = new ContractError('FILE_NOT_FOUND', '没有文件 /w/c')
    expect(await files.readText('/w/c', 64)).toEqual({ ok: false, error: 'FILE_NOT_FOUND: 没有文件 /w/c' })
  })

  it('图:readImage 交 data: 地址;svg 用 readFile 拼;后端不认 / 太大答 null(退回 file://);别的失败抛', async () => {
    const { files, state } = setup()
    expect(await files.pictureSource('/w/p.png')).toBe('data:image/png;base64,iVBO')
    state.readFile = { path: '/w/i.svg', bytes: 6, modifiedMs: 1, binary: false, text: '<svg/>', truncated: false }
    expect(await files.pictureSource('/w/i.svg')).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg/>')}`)
    state.readImage = new ContractError('NOT_AN_IMAGE', 'bmp')
    expect(await files.pictureSource('/w/p.bmp')).toBeNull()
    state.readImage = new ContractError('TOO_LARGE', 'big')
    expect(await files.pictureSource('/w/p.png')).toBeNull()
    state.readImage = new ContractError('FILE_NOT_FOUND', '没有文件')
    await expect(files.pictureSource('/w/p.png')).rejects.toThrow('FILE_NOT_FOUND: 没有文件')
  })

  it('定位是客户端自己的事,不问后端;客户端做不到就抛', async () => {
    const backend = fakeWorkspace()
    const files = new NextFilesBackend({
      workspace: async () => backend.workspace,
      stream: () => fakeFeed().feed,
      revealLocal: async () => ({ ok: false, reason: 'unsupported' }),
    })
    await expect(files.reveal('/w/a.txt')).rejects.toThrow('this client cannot reveal files')
    const ok = setup()
    await ok.files.reveal('/w/a.txt')
    expect(ok.revealed).toEqual(['/w/a.txt'])
  })

  it('改名:成了答新路径;撞名 / 名字不合法 / 敏感区 / 不在了换成一句人话(原话进 detail);表里没有的码退回原话', async () => {
    const { files, state, calls } = setup()
    expect(await files.rename('/w/a.txt', 'b.txt')).toEqual({ ok: true, path: '/w/b.txt' })
    expect(calls.rename).toEqual([{ path: '/w/a.txt', name: 'b.txt' }])
    state.rename = new ContractError('TARGET_EXISTS', '/w 里已经有 b.txt 了,不覆盖')
    const exists = await files.rename('/w/a.txt', 'b.txt')
    expect(exists).toMatchObject({ ok: false, detail: '/w 里已经有 b.txt 了,不覆盖' })
    expect(exists.ok === false && exists.error).toContain('b.txt')
    state.rename = new ContractError('RENAME_FAILED', 'a 改不了名:EACCES')
    expect(await files.rename('/w/a.txt', 'c')).toEqual({ ok: false, error: 'a 改不了名:EACCES', detail: undefined })
  })
})

describe('目录变了:watchDir / unwatchDir / workspace.dirChanged', () => {
  it('同一条路径只订一份;答了之后叫一次 onChange(补上订上之前那一小段);信号按答回来的路径分发', async () => {
    const { files, calls, feed } = setup()
    const seen: string[] = []
    const offA = files.watchDir('/w', () => seen.push('a'))
    const offB = files.watchDir('/w', () => seen.push('b'))
    await tick()
    expect(calls.watchDir).toEqual([{ path: '/w' }])
    expect(seen).toEqual(['a', 'b'])
    feed.signal('workspace.dirChanged', { path: '/w' })
    feed.signal('workspace.dirChanged', { path: '/elsewhere' })
    feed.signal('workspace.dirChanged', { nope: true })
    expect(seen).toEqual(['a', 'b', 'a', 'b'])
    offA()
    await tick()
    expect(calls.unwatchDir).toEqual([])
    offB()
    await tick()
    expect(calls.unwatchDir).toEqual([{ watchId: 'w1' }])
    feed.signal('workspace.dirChanged', { path: '/w' })
    expect(seen).toHaveLength(4)
  })

  it('流断过又接上(first: false):订着的全部重订、退掉旧的 id,再叫一次 onChange;第一次接上什么都不做', async () => {
    const { files, calls, feed } = setup()
    let changes = 0
    files.watchDir('/w', () => (changes += 1))
    await tick()
    feed.ready(true)
    await tick()
    expect(calls.watchDir).toHaveLength(1)
    feed.ready(false)
    await tick()
    expect(calls.watchDir).toEqual([{ path: '/w' }, { path: '/w' }])
    expect(calls.unwatchDir).toEqual([{ watchId: 'w1' }])
    expect(changes).toBe(2)
  })

  it('订不上(目录不在 …)不留监听,照样叫一次 onChange(那一层自己去说读不到);退订在答复之前到的,答复回来当场退掉', async () => {
    const { files, calls, state } = setup()
    let changes = 0
    state.watchDir = () => new ContractError('DIR_NOT_FOUND', 'gone')
    files.watchDir('/gone', () => (changes += 1))
    await tick()
    expect(changes).toBe(1)
    state.watchDir = (input) => ({ watchId: 'late', path: input.path })
    const off = files.watchDir('/w', () => (changes += 1))
    off()
    await tick()
    await tick()
    expect(calls.unwatchDir).toEqual([{ watchId: 'late' }])
    expect(changes).toBe(1)
  })

  it('dispose 退掉流上那两口与全部订阅', async () => {
    const { files, calls, feed } = setup()
    files.watchDir('/w', () => {})
    await tick()
    expect(feed.listeners()).toBe(2)
    files.dispose()
    await tick()
    expect(feed.listeners()).toBe(0)
    expect(calls.unwatchDir).toEqual([{ watchId: 'w1' }])
  })
})

describe('files-source / viewer-source 在新后端下(组件不改)', () => {
  afterEach(() => {
    cleanup()
    useFilesSource.getState().reset()
    useViewerSource.getState().reset()
    useNotifyStore.setState({ items: [] })
    settleBackendKind('legacy')
  })

  afterAll(() => {
    nextStream().close()
    resetNextConnection()
  })

  it('屏上那一层:listDir 读、watchDir 订;dirChanged 让那一层重读;改名就地换名、成了重读,撞名翻回并弹一条;旧后端那一套没有改名、有写回', async () => {
    expect([canRenameFiles(), canSaveFiles()]).toEqual([false, true])
    const encoder = new TextEncoder()
    let pushFrame: ((frame: unknown) => void) | undefined
    const hits: Array<{ path: string; body: unknown }> = []
    const answers: Record<string, unknown> = {
      'workspace/listDir': { path: '/w', entries: [dirEntry('a.txt', { path: '/w/a.txt' })], truncated: false },
      'workspace/watchDir': { watchId: 'w1', path: '/w' },
      'workspace/rename': { path: '/w/b.txt' },
      'workspace/home': { path: '/Users/me' },
    }
    const failures: Record<string, { code: string; message: string } | undefined> = {}
    const fetch: typeof globalThis.fetch = async (url, init) => {
      const path = String(url).replace(/^.*\/api\//, '')
      hits.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (path.startsWith('stream')) {
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => {
            pushFrame = (frame) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`))
            pushFrame({ kind: 'ready', pid: 1 })
          },
        })
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }
      const failure = failures[path]
      if (failure) return new Response(JSON.stringify({ error: failure }), { status: 409 })
      return new Response(JSON.stringify(answers[path] ?? null), { status: 200 })
    }
    connectNext({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch, follow: null })
    settleBackendKind('next')
    expect([canRenameFiles(), canSaveFiles()]).toEqual([true, false])
    expect(await resolveHomePath('~/notes')).toBe('/Users/me/notes')

    const view = renderHook(() => useDirStates(['/w']))
    await act(async () => {
      await dirsQuery.get('/w').ensure()
    })
    await waitFor(() => expect(hits.filter((hit) => hit.path === 'workspace/watchDir')).toHaveLength(1))
    await waitFor(() => expect(pushFrame).toBeDefined())
    expect(view.result.current['/w']?.entries.map((entry) => entry.name)).toEqual(['a.txt'])
    const lists = () => hits.filter((hit) => hit.path === 'workspace/listDir').length
    const before = lists()

    answers['workspace/listDir'] = { path: '/w', entries: [dirEntry('a.txt', { path: '/w/a.txt' }), dirEntry('new.txt', { path: '/w/new.txt' })], truncated: false }
    act(() => pushFrame!({ kind: 'signal', name: 'workspace.dirChanged', payload: { path: '/w' } }))
    await waitFor(() => expect(view.result.current['/w']?.entries.map((entry) => entry.name)).toEqual(['a.txt', 'new.txt']))
    expect(lists()).toBe(before + 1)

    answers['workspace/listDir'] = { path: '/w', entries: [dirEntry('b.txt', { path: '/w/b.txt' }), dirEntry('new.txt', { path: '/w/new.txt' })], truncated: false }
    let renamed: Promise<string | undefined> | undefined
    act(() => {
      renamed = renameMutation.run({ path: '/w/a.txt', name: 'b.txt' })
    })
    expect(view.result.current['/w']?.entries.map((entry) => entry.path)).toEqual(['/w/b.txt', '/w/new.txt'])
    await act(async () => {
      expect(await renamed).toBe('/w/b.txt')
    })
    expect(hits.find((hit) => hit.path === 'workspace/rename')?.body).toEqual({ path: '/w/a.txt', name: 'b.txt' })
    await waitFor(() => expect(lists()).toBeGreaterThanOrEqual(before + 2))

    failures['workspace/rename'] = { code: 'TARGET_EXISTS', message: '/w 里已经有 new.txt 了,不覆盖' }
    await act(async () => {
      expect(await renameMutation.run({ path: '/w/b.txt', name: 'new.txt' })).toBeUndefined()
    })
    expect(view.result.current['/w']?.entries.map((entry) => entry.path)).toEqual(['/w/b.txt', '/w/new.txt'])
    const notice = useNotifyStore.getState().items.find((item) => item.source === 'files.rename')
    expect(notice).toMatchObject({ level: 'error', detail: '/w 里已经有 new.txt 了,不覆盖' })
    expect(notice?.body).toContain('new.txt')

    view.unmount()
    await waitFor(() => expect(hits.filter((hit) => hit.path === 'workspace/unwatchDir').map((hit) => hit.body)).toEqual([{ watchId: 'w1' }]))
  })

  it('查看器:文本走 readFile;图走 readImage(这一拍 pending,回来是 data: 地址)', async () => {
    const answers: Record<string, unknown> = {
      'workspace/readFile': { path: '/w/a.ts', bytes: 5, modifiedMs: 7, binary: false, text: 'hello', truncated: false },
      'workspace/readImage': { path: '/w/p.png', mime: 'image/png', bytes: 4, modifiedMs: 7, data: 'iVBO' },
    }
    const fetch: typeof globalThis.fetch = async (url) => {
      const path = String(url).replace(/^.*\/api\//, '')
      return new Response(JSON.stringify(answers[path] ?? null), { status: 200 })
    }
    connectNext({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch, follow: null })
    settleBackendKind('next')
    await useViewerSource.getState().openFile('/w/a.ts')
    expect(useViewerSource.getState().instances['/w/a.ts']?.file).toMatchObject({ kind: 'code', content: 'hello', size: 5, mtimeMs: 7 })
    const opening = useViewerSource.getState().openFile('/w/p.png')
    expect(useViewerSource.getState().instances['/w/p.png']).toMatchObject({ file: null, pending: '/w/p.png' })
    await opening
    expect(useViewerSource.getState().instances['/w/p.png']).toMatchObject({ pending: null, file: { kind: 'image', src: 'data:image/png;base64,iVBO' } })
  })
})
